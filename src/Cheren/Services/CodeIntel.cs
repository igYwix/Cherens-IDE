using System.Collections.Concurrent;
using System.Collections.Immutable;
using System.ComponentModel;
using System.Reflection;
using System.Runtime.Loader;
using System.Text.Json;
using System.Xml.Linq;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Diagnostics;
using Microsoft.CodeAnalysis.Text;

namespace Cheren.Services;

/// <summary>
/// IntelliSense for the code editor. Builds a Roslyn compilation of the project around the open file
/// (its .cs files, the project's package and framework references, implicit usings) and runs the
/// project's own Nelian.Forms generator on its *.pui.json, so generated control fields (label1...)
/// and the whole Nelian.Forms API complete like in Visual Studio.
/// </summary>
internal sealed class CodeIntel
{
    private sealed record Project(string Dir, ImmutableArray<MetadataReference> Refs, ISourceGenerator[] Generators, string GlobalUsings, DateTime Stamp);

    private readonly ConcurrentDictionary<string, Project> _projects = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, MetadataReference> RefCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConcurrentDictionary<string, ISourceGenerator[]> GenCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly CSharpParseOptions Parse = new(LanguageVersion.Latest);

    public sealed record Item(string Label, string Kind, string? Detail, string? Doc, string Sort);
    public sealed record Signature(string Label, string? Doc, string[] Parameters, string?[] ParamDocs);

    /// <summary>Completions at offset in file (text = the editor's unsaved content). unsavedForms: path → json.</summary>
    public List<Item> Complete(string file, string text, int offset, IReadOnlyDictionary<string, string>? unsavedForms = null)
    {
        var (model, tree) = Model(file, text, unsavedForms);
        offset = Math.Clamp(offset, 0, text.Length);
        int start = offset;
        while (start > 0 && (char.IsLetterOrDigit(text[start - 1]) || text[start - 1] == '_')) start--;

        var root = tree.GetRoot();
        // Inside a comment or string: nothing.
        var trivia = root.FindTrivia(Math.Max(0, start - 1));
        if (trivia.IsKind(SyntaxKind.SingleLineCommentTrivia) || trivia.IsKind(SyntaxKind.MultiLineCommentTrivia) || trivia.IsKind(SyntaxKind.SingleLineDocumentationCommentTrivia)) return new();
        var tokAt = root.FindToken(Math.Max(0, start - 1));
        if (tokAt.Span.Contains(Math.Max(0, start - 1)) && (tokAt.IsKind(SyntaxKind.StringLiteralToken) || tokAt.IsKind(SyntaxKind.InterpolatedStringTextToken) || tokAt.IsKind(SyntaxKind.CharacterLiteralToken)) && tokAt.Span.End > start - 1 && tokAt.SpanStart < start) return new();

        int p = start - 1;
        while (p >= 0 && char.IsWhiteSpace(text[p])) p--;
        var symbols = new List<ISymbol>();
        bool member = false;
        if (p >= 0 && text[p] == '.')
        {
            member = true;
            var dot = root.FindToken(p);
            switch (dot.Parent)
            {
                case MemberAccessExpressionSyntax ma:
                    symbols.AddRange(MembersOf(model, ma.Expression, start));
                    break;
                case QualifiedNameSyntax qn:
                    symbols.AddRange(MembersOf(model, qn.Left, start));
                    break;
                case MemberBindingExpressionSyntax mb when mb.Parent?.Parent is ConditionalAccessExpressionSyntax ca:
                    if (model.GetTypeInfo(ca.Expression).Type is { } t) symbols.AddRange(Instance(model, Unwrap(t), start));
                    break;
                default:
                    if (dot.Parent?.Parent is ConditionalAccessExpressionSyntax ca2 && model.GetTypeInfo(ca2.Expression).Type is { } t2)
                        symbols.AddRange(Instance(model, Unwrap(t2), start));
                    break;
            }
        }
        else
        {
            symbols.AddRange(model.LookupSymbols(start).Where(s => s.CanBeReferencedByName || s is INamespaceSymbol));
        }

        var container = model.GetEnclosingSymbol(start)?.ContainingType;
        var items = new List<Item>();
        foreach (var g in symbols.Where(Visible).GroupBy(s => s.Name))
        {
            var s = g.First();
            int overloads = g.Count(x => x is IMethodSymbol) - 1;
            string detail = s.ToDisplayString(SymbolDisplayFormat.MinimallyQualifiedFormat.WithMemberOptions(
                SymbolDisplayMemberOptions.IncludeParameters | SymbolDisplayMemberOptions.IncludeType | SymbolDisplayMemberOptions.IncludeContainingType)
                .WithParameterOptions(SymbolDisplayParameterOptions.IncludeType | SymbolDisplayParameterOptions.IncludeName));
            if (overloads > 0) detail += $" (+{overloads})";
            // Locals, parameters and the form's own members first.
            string rank = s is ILocalSymbol or IParameterSymbol or IRangeVariableSymbol ? "0"
                : container != null && SymbolEqualityComparer.Default.Equals(s.ContainingType, container) ? "1"
                : s is INamespaceSymbol or ITypeSymbol ? "3" : "2";
            items.Add(new Item(s.Name, KindOf(s), detail, Summary(s), rank + s.Name));
        }
        if (!member)
            foreach (var k in Keywords) items.Add(new Item(k, "Keyword", null, null, "4" + k));
        return items;
    }

    public sealed record Problem(string Severity, string Code, string Message, int Line, int Column, int EndLine, int EndColumn);

    /// <summary>The compiler's errors and warnings for this file as it is in the editor (no build needed).</summary>
    public List<Problem> Diagnostics(string file, string text, IReadOnlyDictionary<string, string>? unsavedForms = null)
    {
        var (model, tree) = Model(file, text, unsavedForms);
        var list = new List<Problem>();
        foreach (var d in model.Compilation.GetDiagnostics())
        {
            if (d.Severity < DiagnosticSeverity.Warning || d.IsSuppressed) continue;
            if (d.Location.SourceTree != tree) continue;
            var span = d.Location.GetLineSpan();
            list.Add(new Problem(d.Severity == DiagnosticSeverity.Error ? "error" : "warning", d.Id, d.GetMessage(System.Globalization.CultureInfo.CurrentUICulture),
                span.StartLinePosition.Line + 1, span.StartLinePosition.Character + 1, span.EndLinePosition.Line + 1, span.EndLinePosition.Character + 1));
            if (list.Count >= 200) break;
        }
        return list;
    }

    /// <summary>Signature help for the call around offset.</summary>
    public object? Signatures(string file, string text, int offset, IReadOnlyDictionary<string, string>? unsavedForms = null)
    {
        var (model, tree) = Model(file, text, unsavedForms);
        var token = tree.GetRoot().FindToken(Math.Clamp(offset - 1, 0, Math.Max(0, text.Length - 1)));
        foreach (var node in token.Parent?.AncestorsAndSelf() ?? Enumerable.Empty<SyntaxNode>())
        {
            ArgumentListSyntax? args = null;
            IEnumerable<IMethodSymbol> methods = Enumerable.Empty<IMethodSymbol>();
            if (node is InvocationExpressionSyntax inv) { args = inv.ArgumentList; methods = model.GetMemberGroup(inv.Expression).OfType<IMethodSymbol>(); }
            else if (node is BaseObjectCreationExpressionSyntax oc && oc.ArgumentList != null)
            {
                args = oc.ArgumentList;
                methods = (model.GetTypeInfo(oc).Type as INamedTypeSymbol)?.InstanceConstructors.Where(c => model.IsAccessible(offset, c)) ?? methods;
            }
            if (args == null || offset <= args.OpenParenToken.SpanStart || (!args.CloseParenToken.IsMissing && offset > args.CloseParenToken.SpanStart)) continue;
            var list = methods.ToList();
            if (list.Count == 0) return null;
            int active = args.Arguments.GetSeparators().Count(s => s.SpanStart < offset);
            var chosen = model.GetSymbolInfo(node).Symbol as IMethodSymbol;
            int activeSig = Math.Max(0, chosen == null ? list.FindIndex(m => m.Parameters.Length > active) : list.FindIndex(m => SymbolEqualityComparer.Default.Equals(m, chosen)));
            var sigs = list.Select(m =>
            {
                var ps = m.Parameters.Select(x => x.ToDisplayString(SymbolDisplayFormat.MinimallyQualifiedFormat)).ToArray();
                string name = m.MethodKind == MethodKind.Constructor ? m.ContainingType.Name : m.Name;
                string ret = m.MethodKind == MethodKind.Constructor ? "" : m.ReturnType.ToDisplayString(SymbolDisplayFormat.MinimallyQualifiedFormat) + " ";
                var xml = Xml(m);
                var pd = m.Parameters.Select(x => xml?.Descendants("param").FirstOrDefault(e => (string?)e.Attribute("name") == x.Name) is { } e ? Clean(e) : null).ToArray();
                return new Signature($"{ret}{name}({string.Join(", ", ps)})", Summary(m), ps, pd);
            }).ToList();
            return new { signatures = sigs, activeSignature = activeSig, activeParameter = active };
        }
        return null;
    }

    /// <summary>Where a name is declared. Control: the id to select when Path is a form's schema. Text: the file's contents.</summary>
    public sealed record Place(string Path, int Line, int Column, int EndColumn, string? Control, string Text);

    /// <summary>Go to definition: the project's own declarations; a control field leads to its form's schema. Library symbols: none.</summary>
    public List<Place> Definition(string file, string text, int offset, IReadOnlyDictionary<string, string>? unsavedForms = null)
    {
        var (model, tree) = Model(file, text, unsavedForms);
        var root = tree.GetRoot();
        offset = Math.Clamp(offset, 0, text.Length);
        var token = root.FindToken(offset);
        if (!token.IsKind(SyntaxKind.IdentifierToken) && offset > 0) token = root.FindToken(offset - 1);   // just after the word
        if (!token.IsKind(SyntaxKind.IdentifierToken) || token.Parent is not { } node || !token.Span.IntersectsWith(offset)) return new();

        var info = model.GetSymbolInfo(node);
        var symbol = info.Symbol ?? info.CandidateSymbols.FirstOrDefault() ?? model.GetDeclaredSymbol(node);
        if (symbol is IAliasSymbol alias) symbol = alias.Target;
        if (symbol is IMethodSymbol { ReducedFrom: { } reduced }) symbol = reduced;
        if (symbol is null or INamespaceSymbol) return new();
        symbol = symbol.OriginalDefinition;

        var places = Written(symbol);
        if (places.Count > 0 || !symbol.Locations.Any(l => l.IsInSource) || symbol.ContainingType is not { } owner) return places;
        // Generated from a form: the control in its schema, else (InvokeHandler, a user control's constructor) the form's class.
        return symbol is IFieldSymbol && ControlPlace(file, owner.ToDisplayString(), symbol.Name, unsavedForms) is { } c ? new() { c } : Written(owner);
    }

    /// <summary>The symbol's declarations in files on disk (not generated ones).</summary>
    private static List<Place> Written(ISymbol symbol)
    {
        var list = new List<Place>();
        foreach (var l in symbol.Locations)
        {
            if (l.SourceTree is not { } t || !Path.IsPathFullyQualified(t.FilePath) || !File.Exists(t.FilePath)) continue;
            var span = l.GetLineSpan();
            list.Add(new Place(t.FilePath, span.StartLinePosition.Line + 1, span.StartLinePosition.Character + 1, span.EndLinePosition.Character + 1, null, t.ToString()));
        }
        return list;
    }

    private static Place? ControlPlace(string file, string formClass, string id, IReadOnlyDictionary<string, string>? unsavedForms)
    {
        string dir = FindProjectDir(Path.GetFullPath(file)) ?? Path.GetDirectoryName(Path.GetFullPath(file))!;
        foreach (var f in SourceFiles(dir, "*.pui.json"))
        {
            string? json = unsavedForms != null && unsavedForms.TryGetValue(f, out var u) ? u : ReadShared(f);
            if (json == null) continue;
            try
            {
                using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true });
                if (!Named(doc.RootElement, "form", formClass) && !Named(doc.RootElement, "userControl", formClass)) continue;
            }
            catch (JsonException) { continue; }
            var m = System.Text.RegularExpressions.Regex.Match(json, "\"id\"\\s*:\\s*\"(" + System.Text.RegularExpressions.Regex.Escape(id) + ")\"");
            var at = SourceText.From(json).Lines.GetLinePosition(m.Success ? m.Groups[1].Index : 0);
            return new Place(f, at.Line + 1, at.Character + 1, at.Character + 1 + (m.Success ? id.Length : 0), id, json);
        }
        return null;

        static bool Named(JsonElement e, string key, string name) =>
            e.ValueKind == JsonValueKind.Object && e.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.String && v.GetString() == name;
    }

    // ------------------------------------------------------------------ compilation

    private (SemanticModel, SyntaxTree) Model(string file, string text, IReadOnlyDictionary<string, string>? unsavedForms)
    {
        file = Path.GetFullPath(file);
        string dir = FindProjectDir(file) ?? Path.GetDirectoryName(file)!;
        var proj = Load(dir);
        var trees = new List<SyntaxTree>();
        SyntaxTree? mine = null;
        foreach (var cs in SourceFiles(dir, "*.cs"))
        {
            if (string.Equals(cs, file, StringComparison.OrdinalIgnoreCase)) continue;
            if (ReadShared(cs) is { } code) trees.Add(CSharpSyntaxTree.ParseText(SourceText.From(code), Parse, cs));
        }
        mine = CSharpSyntaxTree.ParseText(SourceText.From(text), Parse, file);
        trees.Add(mine);
        if (proj.GlobalUsings.Length > 0)
            trees.Add(CSharpSyntaxTree.ParseText(proj.GlobalUsings, Parse, "GlobalUsings.g.cs"));

        var compilation = CSharpCompilation.Create("CherenIntel", trees, proj.Refs,
            new CSharpCompilationOptions(OutputKind.WindowsApplication, nullableContextOptions: NullableContextOptions.Enable));

        if (proj.Generators.Length > 0)
        {
            var forms = SourceFiles(dir, "*.pui.json").Select(f => (AdditionalText)new Additional(f,
                unsavedForms != null && unsavedForms.TryGetValue(f, out var json) ? json : null)).ToImmutableArray();
            if (unsavedForms != null)
                foreach (var (path, json) in unsavedForms)
                    if (!forms.Any(a => string.Equals(a.Path, path, StringComparison.OrdinalIgnoreCase)) && path.StartsWith(dir, StringComparison.OrdinalIgnoreCase))
                        forms = forms.Add(new Additional(path, json));
            try
            {
                GeneratorDriver driver = CSharpGeneratorDriver.Create(proj.Generators, forms, Parse);
                driver.RunGeneratorsAndUpdateCompilation(compilation, out var updated, out _);
                compilation = (CSharpCompilation)updated;
            }
            catch (Exception) { /* a broken generator must not break the editor */ }
        }
        return (compilation.GetSemanticModel(mine), mine);
    }

    private Project Load(string dir)
    {
        string assets = Path.Combine(dir, "obj", "project.assets.json");
        var csproj = Directory.EnumerateFiles(dir, "*.csproj").FirstOrDefault();
        var stamp = File.Exists(assets) ? File.GetLastWriteTimeUtc(assets) : DateTime.MinValue;
        if (csproj != null && File.GetLastWriteTimeUtc(csproj) is var edited && edited > stamp) stamp = edited;
        if (_projects.TryGetValue(dir, out var p) && p.Stamp == stamp) return p;

        var refs = new List<MetadataReference>();
        var gens = new List<ISourceGenerator>();
        string? tfm = null;

        if (File.Exists(assets))
        {
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(assets));
                var r = doc.RootElement;
                var folders = r.GetProperty("packageFolders").EnumerateObject().Select(f => f.Name).ToList();
                var target = r.GetProperty("targets").EnumerateObject().First();
                tfm = target.Name.Split('/')[0];
                foreach (var lib in target.Value.EnumerateObject())
                {
                    if (!lib.Value.TryGetProperty("type", out var type) || type.GetString() != "package") continue;
                    string libPath = r.GetProperty("libraries").GetProperty(lib.Name).GetProperty("path").GetString()!;
                    string? baseDir = folders.Select(f => Path.Combine(f, libPath)).FirstOrDefault(Directory.Exists);
                    if (baseDir == null) continue;
                    if (lib.Value.TryGetProperty("compile", out var compile))
                        foreach (var c in compile.EnumerateObject())
                            if (c.Name.EndsWith(".dll", StringComparison.OrdinalIgnoreCase)) AddRef(refs, Path.Combine(baseDir, c.Name));
                    string analyzers = Path.Combine(baseDir, "analyzers", "dotnet", "cs");
                    if (Directory.Exists(analyzers))
                        foreach (var dll in Directory.EnumerateFiles(analyzers, "*.dll"))
                            gens.AddRange(GeneratorsIn(dll));
                }
            }
            catch (Exception) { refs.Clear(); gens.Clear(); }
        }

        // Nothing restored yet: Cheren's own Nelian.Forms and generator.
        if (!refs.Any(x => x.Display?.EndsWith("Nelian.Forms.dll", StringComparison.OrdinalIgnoreCase) == true))
            AddRef(refs, typeof(Nelian.Forms.Form).Assembly.Location);
        if (gens.Count == 0)
        {
            string own = Path.Combine(AppContext.BaseDirectory, "Nelian.Forms.Generator.dll");
            if (File.Exists(own)) gens.AddRange(GeneratorsIn(own));
        }

        // A library that is both a package and part of .NET (Microsoft.Win32.Registry...): the higher version wins, as in a build.
        var packaged = refs.Where(x => x.Display != null).GroupBy(x => Path.GetFileName(x.Display!), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.ToList(), StringComparer.OrdinalIgnoreCase);
        foreach (var f in FrameworkRefs(tfm))
        {
            if (packaged.TryGetValue(Path.GetFileName(f), out var same))
            {
                if (same.Any(x => VersionOf(x.Display!) > VersionOf(f))) continue;
                same.ForEach(x => refs.Remove(x));
            }
            AddRef(refs, f);
        }

        p = new Project(dir, refs.ToImmutableArray(), gens.ToArray(), csproj == null ? "" : GlobalUsings(csproj), stamp);
        _projects[dir] = p;
        return p;
    }

    private static readonly string[] SdkUsings =
        { "System", "System.Collections.Generic", "System.IO", "System.Linq", "System.Net.Http", "System.Threading", "System.Threading.Tasks" };

    /// <summary>
    /// The project's global usings as C#: the SDK's (ImplicitUsings) and its own &lt;Using Include="..." /&gt; items, also from
    /// the Directory.Build.props above it. Conditions are not evaluated: conditional items are added but never removed.
    /// </summary>
    internal static string GlobalUsings(string csproj)
    {
        var files = new List<string> { csproj };
        for (var d = Directory.GetParent(csproj); d != null; d = d.Parent)
            if (Path.Combine(d.FullName, "Directory.Build.props") is var props && File.Exists(props)) { files.Insert(0, props); break; }

        bool sdk = false;
        var own = new List<(string name, string line)>();
        var removed = new HashSet<string>();
        foreach (var file in files)
        {
            XDocument doc;
            try { doc = XDocument.Load(file); } catch (Exception e) when (e is IOException or System.Xml.XmlException or UnauthorizedAccessException) { continue; }
            foreach (var e in doc.Descendants())
            {
                if (e.Name.LocalName == "ImplicitUsings")
                    sdk = e.Value.Trim().ToLowerInvariant() is "enable" or "true";
                if (e.Name.LocalName != "Using") continue;
                bool conditional = e.AncestorsAndSelf().Any(a => a.Attribute("Condition") != null);
                foreach (var name in Names(e, "Remove"))
                {
                    if (conditional) continue;
                    own.RemoveAll(u => u.name == name);
                    removed.Add(name);
                }
                foreach (var name in Names(e, "Include"))
                {
                    string? alias = (string?)e.Attribute("Alias") ?? (string?)e.Elements().FirstOrDefault(x => x.Name.LocalName == "Alias");
                    bool isStatic = string.Equals((string?)e.Attribute("Static") ?? (string?)e.Elements().FirstOrDefault(x => x.Name.LocalName == "Static"), "true", StringComparison.OrdinalIgnoreCase);
                    own.Add((name, "global using " + (isStatic ? "static " : "") + (string.IsNullOrEmpty(alias) ? "" : alias + " = ") + "global::" + name + ";\n"));
                }
            }
        }
        var lines = (sdk ? SdkUsings.Where(u => !removed.Contains(u)).Select(u => $"global using global::{u};\n") : Array.Empty<string>()).Concat(own.Select(u => u.line));
        return string.Concat(lines.Distinct());

        static IEnumerable<string> Names(XElement e, string attribute) =>
            ((string?)e.Attribute(attribute) ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Where(n => !n.Contains('$') && !n.Contains('@'));
    }

    private static Version VersionOf(string dll)
    {
        try { return AssemblyName.GetAssemblyName(dll).Version ?? new Version(); }
        catch (Exception e) when (e is IOException or BadImageFormatException) { return new Version(); }
    }

    private static void AddRef(List<MetadataReference> refs, string dll)
    {
        if (!File.Exists(dll)) return;
        refs.Add(RefCache.GetOrAdd(dll, d =>
        {
            string xml = Path.ChangeExtension(d, ".xml");
            return MetadataReference.CreateFromFile(d, documentation: File.Exists(xml) ? new XmlDocs(xml) : null);
        }));
    }

    /// <summary>Reference assemblies (with docs) from the SDK's targeting pack; the running runtime's otherwise.</summary>
    private static IEnumerable<string> FrameworkRefs(string? tfm)
    {
        string runtimeDir = Path.GetDirectoryName(typeof(object).Assembly.Location)!;   // dotnet/shared/Microsoft.NETCore.App/8.0.x
        string dotnet = Path.GetFullPath(Path.Combine(runtimeDir, "..", "..", ".."));
        string packs = Path.Combine(dotnet, "packs", "Microsoft.NETCore.App.Ref");
        tfm ??= "net" + Environment.Version.ToString(2);
        string major = tfm.StartsWith("net") ? tfm[3..].Split('.')[0] : "";
        if (Directory.Exists(packs))
        {
            var pack = Directory.EnumerateDirectories(packs)
                .Where(d => Path.GetFileName(d).StartsWith(major + ".", StringComparison.Ordinal))
                .OrderByDescending(d => Version.TryParse(Path.GetFileName(d).Split('-')[0], out var v) ? v : new Version())
                .Select(d => Path.Combine(d, "ref", tfm.Split('-')[0]))
                .FirstOrDefault(Directory.Exists);
            if (pack != null) return Directory.EnumerateFiles(pack, "*.dll");
        }
        return (AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES") as string ?? "").Split(Path.PathSeparator)
            .Where(f => Path.GetFileName(f).StartsWith("System.") || Path.GetFileName(f) is "mscorlib.dll" or "netstandard.dll" or "Microsoft.CSharp.dll" or "Microsoft.Win32.Primitives.dll");
    }

    private sealed class GenContext(string name) : AssemblyLoadContext(name)
    {
        // Roslyn comes from Cheren itself.
        protected override Assembly? Load(AssemblyName assemblyName) => null;
    }

    private static ISourceGenerator[] GeneratorsIn(string dll) => GenCache.GetOrAdd(dll, d =>
    {
        try
        {
            var asm = new GenContext(d).LoadFromAssemblyPath(d);
            var list = new List<ISourceGenerator>();
            foreach (var t in asm.GetTypes())
            {
                if (t.IsAbstract || t.GetCustomAttribute<GeneratorAttribute>() == null) continue;
                var o = Activator.CreateInstance(t);
                if (o is IIncrementalGenerator inc) list.Add(inc.AsSourceGenerator());
                else if (o is ISourceGenerator g) list.Add(g);
            }
            return list.ToArray();
        }
        catch (Exception) { return Array.Empty<ISourceGenerator>(); }
    });

    /// <summary>Reads a ref assembly's XML docs on first use (Workspaces' provider is not referenced).</summary>
    private sealed class XmlDocs(string path) : DocumentationProvider
    {
        private Dictionary<string, string>? _map;
        protected override string? GetDocumentationForSymbol(string documentationMemberID, System.Globalization.CultureInfo preferredCulture, CancellationToken cancellationToken = default)
        {
            if (_map == null)
            {
                var map = new Dictionary<string, string>(StringComparer.Ordinal);
                try
                {
                    foreach (var m in XDocument.Load(path).Descendants("member"))
                        if ((string?)m.Attribute("name") is { } n) map[n] = m.ToString();
                }
                catch (Exception) { }
                _map = map;
            }
            return _map.TryGetValue(documentationMemberID, out var x) ? x : null;
        }
        public override bool Equals(object? obj) => obj is XmlDocs o && o._path == _path;
        public override int GetHashCode() => _path.GetHashCode();
        private string _path => path;
    }

    private sealed class Additional(string path, string? text) : AdditionalText
    {
        public override string Path => path;
        public override SourceText? GetText(CancellationToken cancellationToken = default)
        {
            return (text ?? ReadShared(path)) is { } s ? SourceText.From(s) : null;
        }
    }

    /// <summary>
    /// A file's text, or null. Doesn't block a save replacing the file, and waits out one in progress:
    /// a form that fails to read would lose all its controls.
    /// </summary>
    internal static string? ReadShared(string path)
    {
        for (int attempt = 0; ; attempt++)
        {
            try
            {
                using var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                using var r = new StreamReader(f);
                return r.ReadToEnd();
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                if (attempt == 5 || !File.Exists(path)) return null;
                Thread.Sleep(20);
            }
        }
    }

    internal static string? FindProjectDir(string file)
    {
        for (var d = new DirectoryInfo(Path.GetDirectoryName(file)!); d != null; d = d.Parent)
            if (d.EnumerateFiles("*.csproj").Any()) return d.FullName;
        return null;
    }

    private static IEnumerable<string> SourceFiles(string dir, string pattern)
    {
        var stack = new Stack<string>();
        stack.Push(dir);
        while (stack.Count > 0)
        {
            string d = stack.Pop();
            IEnumerable<string> files, dirs;
            try { files = Directory.EnumerateFiles(d, pattern).ToList(); dirs = Directory.EnumerateDirectories(d).ToList(); }
            catch (Exception) { continue; }
            foreach (var f in files) yield return f;
            foreach (var sub in dirs)
            {
                string n = Path.GetFileName(sub);
                if (n is "bin" or "obj" or "packages" or "node_modules" || n.StartsWith('.')) continue;
                // A nested project is its own compilation.
                if (Directory.EnumerateFiles(sub, "*.csproj").Any()) continue;
                stack.Push(sub);
            }
        }
    }

    // ------------------------------------------------------------------ symbols

    private static IEnumerable<ISymbol> MembersOf(SemanticModel model, ExpressionSyntax left, int position)
    {
        var info = model.GetSymbolInfo(left);
        var sym = info.Symbol ?? info.CandidateSymbols.FirstOrDefault();
        var type = model.GetTypeInfo(left).Type;
        switch (sym)
        {
            case INamespaceSymbol ns:
                return ns.GetMembers().Where(m => model.IsAccessible(position, m));
            case INamedTypeSymbol t when left is not InvocationExpressionSyntax && (type == null || SymbolEqualityComparer.Default.Equals(type, t)):
                // "Color Color": a name that is both a type and a member of that type offers both.
                var statics = model.LookupStaticMembers(position, t).AsEnumerable();
                return statics.Concat(model.LookupNamespacesAndTypes(position, t));
        }
        if (type == null || type.TypeKind == TypeKind.Error) return Enumerable.Empty<ISymbol>();
        return Instance(model, Unwrap(type), position);
    }

    private static IEnumerable<ISymbol> Instance(SemanticModel model, ITypeSymbol type, int position) =>
        model.LookupSymbols(position, type, includeReducedExtensionMethods: true).Where(s => !s.IsStatic || s is IMethodSymbol { MethodKind: MethodKind.ReducedExtension });

    private static ITypeSymbol Unwrap(ITypeSymbol t) =>
        t is INamedTypeSymbol { OriginalDefinition.SpecialType: SpecialType.System_Nullable_T } n ? n.TypeArguments[0] : t;

    private static bool Visible(ISymbol s)
    {
        if (s.IsImplicitlyDeclared && s is not INamespaceSymbol) return false;
        if (s is IMethodSymbol m && m.MethodKind is not (MethodKind.Ordinary or MethodKind.ReducedExtension or MethodKind.LocalFunction)) return false;
        if (s.Name.Length == 0 || s.Name.StartsWith('<') || s.Name.StartsWith("__")) return false;
        foreach (var a in s.GetAttributes())
            if (a.AttributeClass?.Name == nameof(EditorBrowsableAttribute) && a.ConstructorArguments.Length == 1 && a.ConstructorArguments[0].Value is int v && v == (int)EditorBrowsableState.Never)
                return false;
        return true;
    }

    private static string KindOf(ISymbol s) => s switch
    {
        IMethodSymbol => "Method",
        IPropertySymbol => "Property",
        IFieldSymbol f => f.ContainingType?.TypeKind == TypeKind.Enum ? "EnumMember" : f.IsConst ? "Constant" : "Field",
        IEventSymbol => "Event",
        ILocalSymbol or IParameterSymbol or IRangeVariableSymbol => "Variable",
        INamespaceSymbol => "Module",
        ITypeParameterSymbol => "TypeParameter",
        INamedTypeSymbol t => t.TypeKind switch
        {
            TypeKind.Interface => "Interface",
            TypeKind.Enum => "Enum",
            TypeKind.Struct => "Struct",
            TypeKind.Delegate => "Function",
            _ => "Class",
        },
        _ => "Text",
    };

    private static XElement? Xml(ISymbol s)
    {
        string? x = s.GetDocumentationCommentXml(expandIncludes: false);
        if (string.IsNullOrWhiteSpace(x)) return null;
        try { return XElement.Parse(x.Trim().StartsWith("<member") ? x : "<member>" + x + "</member>"); } catch (Exception) { return null; }
    }

    private static string? Summary(ISymbol s)
    {
        var e = Xml(s)?.Element("summary");
        return e == null ? null : Clean(e);
    }

    private static string Clean(XElement e)
    {
        var parts = e.Nodes().Select(n => n switch
        {
            XText t => t.Value,
            XElement { Name.LocalName: "see" or "seealso" } r => ((string?)r.Attribute("cref") ?? (string?)r.Attribute("langword") ?? r.Value).Split(':').Last().Split('.').Last(),
            XElement { Name.LocalName: "paramref" or "typeparamref" } r => (string?)r.Attribute("name") ?? "",
            XElement x => x.Value,
            _ => "",
        });
        return System.Text.RegularExpressions.Regex.Replace(string.Concat(parts), @"\s+", " ").Trim();
    }

    private static readonly string[] Keywords =
    {
        "abstract", "as", "async", "await", "base", "bool", "break", "byte", "case", "catch", "char", "class", "const", "continue",
        "decimal", "default", "delegate", "do", "double", "else", "enum", "event", "false", "finally", "float", "for", "foreach",
        "if", "in", "int", "interface", "internal", "is", "lock", "long", "nameof", "namespace", "new", "null", "object", "out",
        "override", "params", "partial", "private", "protected", "public", "readonly", "record", "ref", "return", "sealed",
        "static", "string", "struct", "switch", "this", "throw", "true", "try", "typeof", "uint", "ulong", "using", "var",
        "virtual", "void", "when", "while", "yield",
    };
}
