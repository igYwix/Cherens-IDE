using System.Text;
using Cheren.Host;
using Nelian.Forms.Design;

namespace Cheren.Services;

/// <summary>A form found in the workspace.</summary>
internal sealed record FormEntry(string Path, string Name, string? FormClass, string? CodePath, bool IsUserControl = false);

internal sealed record ProjectEntry(string Name, string Path, string Dir, List<FormEntry> Forms);

internal sealed record WorkspaceInfo(string Root, List<ProjectEntry> Projects, List<FormEntry> LooseForms);

/// <summary>
/// The folder the IDE works in. Every file access goes through here and must stay inside the root.
/// Watches *.pui.json and *.cs so edits made elsewhere (VS Code, git) reach the designer.
/// </summary>
internal sealed class Workspace : IDisposable
{
    private static readonly string[] Skip = { "bin", "obj", ".git", ".vs", ".idea", "node_modules", "packages", "artifacts" };

    private FileSystemWatcher? _watcher;
    private readonly Dictionary<string, Timer> _pending = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, DateTime> _ownWrites = new(StringComparer.OrdinalIgnoreCase);

    public string? Root { get; private set; }

    /// <summary>A file changed outside the IDE: (full path, exists).</summary>
    public event Action<string, bool>? ExternalChange;

    /// <summary>Entries were added, removed or renamed in a folder (the explorer tree refreshes it).</summary>
    public event Action<string>? TreeChanged;

    /// <summary>Opens a folder, a .csproj or a .sln/.slnx (its folder becomes the root).</summary>
    public WorkspaceInfo Open(string path)
    {
        path = Path.GetFullPath(path);
        string root = Directory.Exists(path) ? path
            : File.Exists(path) ? Path.GetDirectoryName(path)!
            : throw new IdeException("errors.notFound", "Not found: " + path, path);

        Root = root;
        Watch(root);
        return Scan();
    }

    public WorkspaceInfo Scan()
    {
        string root = RequireRoot();
        var projects = Enumerate(root, "*.csproj")
            .Select(p => new ProjectEntry(Path.GetFileNameWithoutExtension(p), p, Path.GetDirectoryName(p)!, new List<FormEntry>()))
            .OrderBy(p => p.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();
        var loose = new List<FormEntry>();

        foreach (var schema in Enumerate(root, "*.pui.json"))
        {
            var entry = Describe(schema);
            // The deepest project folder that contains the form owns it.
            var owner = projects.Where(p => schema.StartsWith(p.Dir + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                                .OrderByDescending(p => p.Dir.Length).FirstOrDefault();
            (owner?.Forms ?? loose).Add(entry);
        }
        foreach (var p in projects) p.Forms.Sort((a, b) => string.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase));
        return new WorkspaceInfo(root, projects, loose);
    }

    public static FormEntry Describe(string schemaPath)
    {
        string name = Path.GetFileName(schemaPath);
        name = name.Substring(0, name.Length - ".pui.json".Length);
        string? cls = null, code = null;
        bool uc = false;
        try
        {
            var summary = SchemaCheck.Run(File.ReadAllText(schemaPath));
            if (summary.FormClass.Length > 0)
            {
                cls = summary.FormClass;
                uc = summary.IsUserControl;
                string candidate = EventBinder.FindCodeFile(schemaPath, cls);
                code = File.Exists(candidate) ? candidate : null;
            }
        }
        catch (IOException) { }
        return new FormEntry(schemaPath, name, cls, code, uc);
    }

    public string Read(string path)
    {
        string full = Inside(path);
        if (!File.Exists(full)) throw new IdeException("errors.notFound", "Not found: " + path, path);
        return File.ReadAllText(full, Encoding.UTF8);
    }

    /// <summary>Atomic write (temp file + replace); keeps a UTF-8 BOM if the file had one.</summary>
    public void Write(string path, string text)
    {
        string full = Inside(path);
        bool bom = false;
        if (File.Exists(full))
        {
            using var f = File.OpenRead(full);
            Span<byte> head = stackalloc byte[3];
            bom = f.Read(head) == 3 && head[0] == 0xEF && head[1] == 0xBB && head[2] == 0xBF;
        }
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        string tmp = full + ".cheren-tmp";
        File.WriteAllText(tmp, text, new UTF8Encoding(bom));
        lock (_ownWrites) _ownWrites[full] = DateTime.UtcNow;
        File.Move(tmp, full, overwrite: true);
    }

    /// <summary>Marks a file as written by the IDE itself (e.g. stub insertion), so no "changed outside" event.</summary>
    public void Touched(string path)
    {
        lock (_ownWrites) _ownWrites[Path.GetFullPath(path)] = DateTime.UtcNow;
    }

    /// <summary>Full path, refused when it leaves the workspace.</summary>
    public string Inside(string path)
    {
        string root = RequireRoot();
        string full = Path.GetFullPath(Path.IsPathRooted(path) ? path : Path.Combine(root, path));
        string prefix = root.EndsWith(Path.DirectorySeparatorChar) ? root : root + Path.DirectorySeparatorChar;
        if (!full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) && !string.Equals(full, root, StringComparison.OrdinalIgnoreCase))
            throw new IdeException("errors.outsideWorkspace", "Outside the workspace: " + path, path);
        return full;
    }

    private string RequireRoot() => Root ?? throw new IdeException("errors.noWorkspace", "No folder is open");

    private static IEnumerable<string> Enumerate(string root, string pattern)
    {
        var stack = new Stack<string>();
        stack.Push(root);
        while (stack.Count > 0)
        {
            string dir = stack.Pop();
            IEnumerable<string> files, dirs;
            try
            {
                files = Directory.EnumerateFiles(dir, pattern);
                dirs = Directory.EnumerateDirectories(dir);
            }
            catch (UnauthorizedAccessException) { continue; }
            catch (IOException) { continue; }
            foreach (var f in files) yield return f;
            foreach (var d in dirs)
                if (Array.IndexOf(Skip, Path.GetFileName(d).ToLowerInvariant()) < 0 && !Path.GetFileName(d).StartsWith('.'))
                    stack.Push(d);
        }
    }

    private void Watch(string root)
    {
        _watcher?.Dispose();
        try
        {
            _watcher = new FileSystemWatcher(root)
            {
                IncludeSubdirectories = true,
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.DirectoryName | NotifyFilters.Size,
            };
            FileSystemEventHandler h = (_, e) => Changed(e.FullPath);
            FileSystemEventHandler tree = (_, e) => FolderChanged(e.FullPath);
            _watcher.Changed += h;
            _watcher.Created += h;
            _watcher.Deleted += h;
            _watcher.Created += tree;
            _watcher.Deleted += tree;
            _watcher.Renamed += (_, e) => { Changed(e.OldFullPath); Changed(e.FullPath); FolderChanged(e.OldFullPath); FolderChanged(e.FullPath); };
            _watcher.EnableRaisingEvents = true;
        }
        catch (Exception ex) { Log.Error("Workspace watch", ex); }
    }

    private void FolderChanged(string path)
    {
        if (path.EndsWith(".cheren-tmp", StringComparison.OrdinalIgnoreCase)) return;
        string? dir = Path.GetDirectoryName(path);
        if (dir == null || HiddenPath(dir)) return;
        string key = "tree|" + dir;
        lock (_pending)
        {
            if (_pending.TryGetValue(key, out var t)) t.Dispose();
            _pending[key] = new Timer(_ => { lock (_pending) _pending.Remove(key); TreeChanged?.Invoke(dir); }, null, 250, Timeout.Infinite);
        }
    }

    // ---------------------------------------------------------------- explorer tree

    /// <summary>Folders the tree does not show (build output, tools), like Solution Explorer.</summary>
    private static bool HiddenName(string name) =>
        Array.IndexOf(Skip, name.ToLowerInvariant()) >= 0 || name.EndsWith(".cheren-tmp", StringComparison.OrdinalIgnoreCase);

    private bool HiddenPath(string full)
    {
        string root = Root ?? "";
        if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase)) return true;
        foreach (var part in full.Substring(root.Length).Split(Path.DirectorySeparatorChar, StringSplitOptions.RemoveEmptyEntries))
            if (HiddenName(part)) return true;
        return false;
    }

    public sealed record Entry(string Name, string Path, bool Dir);

    /// <summary>One folder's entries: folders first, then files, by name.</summary>
    public List<Entry> List(string dir)
    {
        string full = Inside(dir);
        var list = new List<Entry>();
        try
        {
            foreach (var d in Directory.EnumerateDirectories(full))
            {
                string n = System.IO.Path.GetFileName(d);
                if (!HiddenName(n) && (File.GetAttributes(d) & FileAttributes.Hidden) == 0) list.Add(new Entry(n, d, true));
            }
            foreach (var f in Directory.EnumerateFiles(full))
            {
                string n = System.IO.Path.GetFileName(f);
                if (!HiddenName(n) && (File.GetAttributes(f) & FileAttributes.Hidden) == 0) list.Add(new Entry(n, f, false));
            }
        }
        catch (UnauthorizedAccessException) { }
        catch (IOException) { }
        return list.OrderBy(e => e.Dir ? 0 : 1).ThenBy(e => e.Name, StringComparer.OrdinalIgnoreCase).ToList();
    }

    private static string CheckName(string name)
    {
        name = name.Trim();
        if (name.Length == 0 || name is "." or ".." || name.IndexOfAny(System.IO.Path.GetInvalidFileNameChars()) >= 0 || name.IndexOfAny(new[] { '/', '\\', ':' }) >= 0)
            throw new IdeException("errors.badName", "Invalid name: " + name, name);
        return name;
    }

    public string NewFile(string dir, string name)
    {
        string full = Inside(System.IO.Path.Combine(Inside(dir), CheckName(name)));
        if (File.Exists(full) || Directory.Exists(full)) throw new IdeException("errors.exists", "Already exists: " + name, name);
        File.WriteAllText(full, "");
        return full;
    }

    public string NewFolder(string dir, string name)
    {
        string full = Inside(System.IO.Path.Combine(Inside(dir), CheckName(name)));
        if (File.Exists(full) || Directory.Exists(full)) throw new IdeException("errors.exists", "Already exists: " + name, name);
        Directory.CreateDirectory(full);
        return full;
    }

    public string Rename(string path, string name)
    {
        string from = Inside(path);
        if (string.Equals(from, RequireRoot(), StringComparison.OrdinalIgnoreCase)) throw new IdeException("errors.badName", "The workspace folder", path);
        string to = Inside(System.IO.Path.Combine(System.IO.Path.GetDirectoryName(from)!, CheckName(name)));
        if (string.Equals(from, to, StringComparison.Ordinal)) return to;
        bool caseOnly = string.Equals(from, to, StringComparison.OrdinalIgnoreCase);
        if (!caseOnly && (File.Exists(to) || Directory.Exists(to))) throw new IdeException("errors.exists", "Already exists: " + name, name);
        if (Directory.Exists(from)) Directory.Move(from, to); else File.Move(from, to);
        return to;
    }

    /// <summary>To the Recycle Bin on Windows (undo with Restore); refused elsewhere for now.</summary>
    public void Delete(string path)
    {
        string full = Inside(path);
        if (string.Equals(full, RequireRoot(), StringComparison.OrdinalIgnoreCase)) throw new IdeException("errors.badName", "The workspace folder", path);
        if (!OperatingSystem.IsWindows()) throw new IdeException("errors.noRecycleBin", "No Recycle Bin on this system", path);
        var ui = Microsoft.VisualBasic.FileIO.UIOption.OnlyErrorDialogs;
        var bin = Microsoft.VisualBasic.FileIO.RecycleOption.SendToRecycleBin;
        if (Directory.Exists(full)) Microsoft.VisualBasic.FileIO.FileSystem.DeleteDirectory(full, ui, bin);
        else Microsoft.VisualBasic.FileIO.FileSystem.DeleteFile(full, ui, bin);
    }

    private void Changed(string path)
    {
        if (!(path.EndsWith(".pui.json", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".cs", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".csproj", StringComparison.OrdinalIgnoreCase)
              || Path.GetFileName(path).Equals("strings.json", StringComparison.OrdinalIgnoreCase)))
            return;
        if (path.Contains(Path.DirectorySeparatorChar + "obj" + Path.DirectorySeparatorChar) || path.Contains(Path.DirectorySeparatorChar + "bin" + Path.DirectorySeparatorChar))
            return;

        lock (_pending)
        {
            if (_pending.TryGetValue(path, out var t)) t.Dispose();
            _pending[path] = new Timer(_ =>
            {
                lock (_pending) _pending.Remove(path);
                lock (_ownWrites)
                    if (_ownWrites.TryGetValue(path, out var at) && DateTime.UtcNow - at < TimeSpan.FromSeconds(2))
                        return;
                ExternalChange?.Invoke(path, File.Exists(path));
            }, null, 200, Timeout.Infinite);
        }
    }

    public void Dispose()
    {
        _watcher?.Dispose();
        lock (_pending) foreach (var t in _pending.Values) t.Dispose();
    }
}
