using System.Text.Json;
using System.Text.Json.Nodes;
using Cheren.Host;
using Nelian.Forms.Design;

namespace Cheren.Services;

/// <summary>Every method the front end can call. Thin: the logic lives in Nelian.Forms.Design and the services.</summary>
internal sealed class IdeServices
{
    private readonly Bridge _bridge;
    private readonly Settings _settings;
    private readonly Workspace _workspace = new();
    private readonly CodeIntel _intel = new();
    private readonly Runner _runner;
    private readonly Func<string, string?, Task<string?>> _pickFolder;
    private readonly Func<string, string?, (string Name, string[] Extensions)[], Task<string?>>? _pickFile;

    public IdeServices(Bridge bridge, Settings settings, Func<string, string?, Task<string?>> pickFolder,
        Func<string, string?, (string Name, string[] Extensions)[], Task<string?>>? pickFile = null)
    {
        _bridge = bridge;
        _settings = settings;
        _pickFolder = pickFolder;
        _pickFile = pickFile;
        _runner = new Runner(bridge);
        _workspace.ExternalChange += (path, exists) => _bridge.Emit("ws.changed", new { path, exists });
        _workspace.TreeChanged += dir => _bridge.Emit("ws.tree", new { dir });
    }

    public Workspace Workspace => _workspace;

    /// <summary>The page has unsaved changes (closing the window asks first).</summary>
    public volatile bool Dirty;

    /// <summary>Set by app.quit: the page has asked the user; close for real.</summary>
    public volatile bool Quitting;

    /// <summary>Closes the window (set by IdeWindow).</summary>
    public Action? Close;

    public void Register()
    {
        var b = _bridge;

        b.On("app.info", _ => new
        {
            version = typeof(IdeServices).Assembly.GetName().Version?.ToString(3),
            os = OperatingSystem.IsWindows() ? "win" : OperatingSystem.IsMacOS() ? "mac" : "linux",
            settings = _settings.All(),
            catalog = SchemaCheck.Describe(),
            formsVersion = ProjectScaffold.CurrentVersion,
            documents = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
            defaultSource = ProjectScaffold.DefaultSource(),
            editors = EditorLauncher.Known,
        });

        b.On("app.setDirty", p => { Dirty = p.OptBool("dirty"); return true; });
        b.On("app.quit", _ => { Quitting = true; Ui.Post(() => Close?.Invoke()); return true; });

        // Updates (installed copies only): check the updates branch; start Setup and close (the page has asked to save).
        _ = Task.Run(Updates.Cleanup);
        b.On("update.check", async _ => await Updates.CheckAsync());
        b.On("update.start", _ =>
        {
            Updates.Start();
            Quitting = true;
            Ui.Post(() => Close?.Invoke());
            return true;
        });

        b.On("update.notes", _ => Updates.Notes());

        b.On("clip.read", _ => Clipboard.ReadText());

        b.On("settings.set", p =>
        {
            string key = p.Str("key");
            _settings.Set(key, p.TryGetProperty("value", out var v) ? JsonNode.Parse(v.GetRawText()) : null);
            return true;
        });

        // ---------------------------------------------------------------- workspace
        b.On("ws.pick", async p => await _pickFolder(p.OptStr("title") ?? "Cheren", _workspace.Root));

        b.On("ws.open", p =>
        {
            var info = _workspace.Open(p.Str("path"));
            AppScheme.WorkspaceRoot = info.Root;
            _settings.AddRecent(info.Root);
            return info;
        });

        b.On("ws.scan", _ => _workspace.Scan());

        // Properties grid "…" of an image property: pick a picture, copy it into the project's assets folder.
        b.On("asset.pickImage", async p =>
        {
            string dir = _workspace.Inside(p.Str("dir"));
            if (_pickFile == null) return null;
            string? file = await _pickFile(p.OptStr("title") ?? "Cheren", Path.Combine(dir, "assets") is var a && Directory.Exists(a) ? a : dir, Assets.ImageFilter);
            return file == null ? null : Assets.Import(dir, file, _workspace.Touched);
        });

        b.On("fonts.list", _ => Nelian.Forms.InstalledFonts.Families());
        b.On("ws.read", p => _workspace.Read(p.Str("path")));
        // Design-time texts for "@key" values: strings.json in the project root, { "en": { "Main.Home": "Home" }, "tr": {...} }
        // (an app whose strings live in code can export them there; the designer shows them instead of the keys).
        b.On("ws.strings", _ =>
        {
            if (_workspace.Root is not { } root) return (object?)null;
            string f = Path.Combine(root, "strings.json");
            if (!File.Exists(f)) return null;
            try { return System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(f)); }
            catch (System.Text.Json.JsonException) { return null; }
        });
        b.On("ws.write", p => { _workspace.Write(p.Str("path"), p.Str("text")); return true; });

        // A new app (folder, .csproj, Program.cs, MainForm); the page then opens the folder.
        b.On("ws.newProject", p =>
        {
            string name = p.Str("name");
            if (ProjectScaffold.Validate(name) != null) throw new IdeException("errors.projectName", "Invalid project name", name);
            try
            {
                var r = ProjectScaffold.Create(new ProjectScaffold.Options(p.Str("parent"), name, null, p.OptStr("source")));
                return new { dir = r.Directory, project = r.ProjectPath, schema = r.SchemaPath, warnings = r.Warnings };
            }
            catch (IOException ex) { throw new IdeException("errors.projectExists", ex.Message, Path.Combine(p.Str("parent"), name)); }
            catch (UnauthorizedAccessException ex) { throw new IdeException("errors.notWritable", ex.Message, p.Str("parent")); }
        });

        b.On("ws.newUserControl", p =>
        {
            string dir = _workspace.Inside(p.Str("dir"));
            string full = p.Str("className");
            try
            {
                var r = FormScaffold.CreateUserControl(dir, full);
                _workspace.Touched(r.SchemaPath);
                _workspace.Touched(r.CodePath);
                return Workspace.Describe(r.SchemaPath);
            }
            catch (IOException ex) { throw new IdeException("errors.exists", ex.Message, full); }
        });

        b.On("ws.newForm", p =>
        {
            string dir = _workspace.Inside(p.Str("dir"));
            string full = p.Str("formClass");
            try
            {
                var r = FormScaffold.Create(dir, full, p.OptStr("title"));
                _workspace.Touched(r.SchemaPath);
                _workspace.Touched(r.CodePath);
                return Workspace.Describe(r.SchemaPath);
            }
            catch (IOException ex) { throw new IdeException("errors.exists", ex.Message, full); }
        });

        // ---------------------------------------------------------------- forms
        b.On("form.check", p =>
        {
            // The project's user controls (name -> full name) so forms may place them.
            Dictionary<string, string>? ucs = null;
            if (p.TryGetProperty("userControls", out var u) && u.ValueKind == JsonValueKind.Object)
            {
                ucs = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (var e in u.EnumerateObject()) ucs[e.Name] = e.Value.GetString() ?? "";
            }
            return SchemaCheck.Run(p.Str("text"), ucs);
        });

        b.On("form.suggestHandler", p => EventBinder.SuggestHandler(p.Str("text"), p.Str("control"), p.Str("event")));

        // The double-click: the page has already bound the event in its document and saved it;
        // this adds the stub (if missing) and opens the editor there.
        // A project created without a package source can't restore Nelian.Forms (NU1101): add one.
        b.On("project.addSource", p =>
        {
            string project = _workspace.Inside(p.Str("project"));
            string dir = Directory.Exists(project) ? project : Path.GetDirectoryName(project)!;
            if (File.Exists(Path.Combine(dir, "nuget.config")))
                throw new IdeException("errors.nugetConfigExists", "nuget.config already exists", Path.Combine(dir, "nuget.config"));
            ProjectScaffold.WriteNugetConfig(dir, p.Str("source"));
            return true;
        });

        b.On("form.stub", p =>
        {
            string schema = _workspace.Inside(p.Str("schema"));
            string? code = p.OptStr("code");
            try
            {
                var r = EventBinder.Bind(schema, p.Str("control"), p.Str("event"), p.Str("handler"), code == null ? null : _workspace.Inside(code), p.OptBool("async"));
                _workspace.Touched(r.CodePath);
                string? editor = p.OptBool("open") ? EditorLauncher.Open(r.CodePath, r.Line, r.Column, EditorSetting()) : null;
                return new { r.CodePath, r.Line, r.Column, r.StubCreated, r.FileCreated, r.SchemaChanged, editor };
            }
            catch (InvalidOperationException ex) { throw new IdeException("errors.bind", ex.Message, ex.Message); }
        });

        // Live handler check (no build): methods of the form class in the code folder.
        b.On("form.codeInfo", p =>
        {
            string schema = _workspace.Inside(p.Str("schema"));
            return CodeInspector.MethodsInFolder(Path.GetDirectoryName(schema)!, p.Str("formClass"));
        });

        // IntelliSense: unsaved forms (path → json) so controls added in the designer complete before saving.
        b.On("code.complete", async p =>
        {
            var (file, text, offset, forms) = IntelArgs(p);
            return (object?)await Task.Run(() => _intel.Complete(file, text, offset, forms));
        });
        b.On("code.diagnostics", async p =>
        {
            var (file, text, _, forms) = IntelArgs(p);
            return (object?)await Task.Run(() => _intel.Diagnostics(file, text, forms));
        });
        b.On("code.definition", async p =>
        {
            var (file, text, offset, forms) = IntelArgs(p);
            return (object?)await Task.Run(() => _intel.Definition(file, text, offset, forms));
        });
        b.On("code.signature", async p =>
        {
            var (file, text, offset, forms) = IntelArgs(p);
            return await Task.Run(() => _intel.Signatures(file, text, offset, forms));
        });

        b.On("form.findHandler", p =>
        {
            var r = StubWriter.Find(_workspace.Inside(p.Str("code")), p.Str("formClass"), p.Str("handler"));
            return r == null ? null : new { r.Path, r.Line, r.Column };
        });

        // ---------------------------------------------------------------- explorer tree
        b.On("ws.list", p => _workspace.List(p.Str("dir")));
        b.On("ws.newFile", p => _workspace.NewFile(p.Str("dir"), p.Str("name")));
        b.On("ws.newFolder", p => _workspace.NewFolder(p.Str("dir"), p.Str("name")));
        b.On("ws.rename", p => _workspace.Rename(p.Str("path"), p.Str("name")));
        b.On("ws.delete", p => { _workspace.Delete(p.Str("path")); return true; });
        b.On("ws.reveal", p =>
        {
            string full = _workspace.Inside(p.Str("path"));
            if (OperatingSystem.IsWindows())
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("explorer.exe") { ArgumentList = { File.Exists(full) ? "/select," + full : full } });
            else
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(OperatingSystem.IsMacOS() ? "open" : "xdg-open") { ArgumentList = { Directory.Exists(full) ? full : Path.GetDirectoryName(full)! } });
            return true;
        });

        b.On("editor.open", p =>
        {
            string file = _workspace.Inside(p.Str("file"));
            return EditorLauncher.Open(file, Math.Max(1, p.OptInt("line", 1)), Math.Max(1, p.OptInt("column", 1)), EditorSetting())
                ?? throw new IdeException("errors.noEditor", "No editor found");
        });

        // ---------------------------------------------------------------- build / run
        b.On("run.start", async p => await _runner.StartAsync(_workspace.Inside(p.Str("project")), p.OptStr("verb") ?? "run"));
        b.On("run.stop", _ => _runner.Stop());
    }

    private string? EditorSetting() => _settings.Get("editor")?.GetValueKind() == JsonValueKind.String
        ? _settings.Get("editor")!.GetValue<string>() is { Length: > 0 } e && e != "auto" ? e : null
        : null;

    private (string, string, int, Dictionary<string, string>?) IntelArgs(JsonElement p)
    {
        Dictionary<string, string>? forms = null;
        if (p.TryGetProperty("forms", out var f) && f.ValueKind == JsonValueKind.Object)
        {
            forms = new(StringComparer.OrdinalIgnoreCase);
            foreach (var e in f.EnumerateObject()) forms[_workspace.Inside(e.Name)] = e.Value.GetString() ?? "";
        }
        return (_workspace.Inside(p.Str("path")), p.Str("text"), p.OptInt("offset"), forms);
    }

    public void Dispose()
    {
        _runner.Stop();
        _workspace.Dispose();
    }
}
