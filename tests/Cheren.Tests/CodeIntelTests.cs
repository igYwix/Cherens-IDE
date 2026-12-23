using System.Reflection;
using Cheren.Services;
using Xunit;

namespace Cheren.Tests;

public class CodeIntelTests
{
    // The Shell sample of the Nelian.Forms repository beside this one.
    private static readonly string Shell = Path.GetFullPath(typeof(CodeIntelTests).Assembly
        .GetCustomAttributes<AssemblyMetadataAttribute>().First(a => a.Key == "ShellSample").Value!);

    private static (string file, string text, int offset) At(string code)
    {
        string file = Path.Combine(Shell, "MainForm.cs");
        string text = File.ReadAllText(file);
        int i = text.LastIndexOf('}');
        i = text.LastIndexOf('}', i - 1);     // inside the class, after the last member
        string body = "\n    void __Probe() { " + code + " }\n";
        text = text.Insert(i, body);
        return (file, text, i + body.IndexOf('|') );
    }

    private static List<CodeIntel.Item> Complete(string code)
    {
        var (file, text, offset) = At(code);
        text = text.Remove(offset, 1);
        return new CodeIntel().Complete(file, text, offset);
    }

    [Fact]
    public void Application_members()
    {
        var items = Complete("Application.|");
        Assert.Contains(items, i => i.Label == "Exit" && i.Kind == "Method");
        Assert.Contains(items, i => i.Label == "OpenForms");
        Assert.Contains(items, i => i.Label == "Strings");
        Assert.DoesNotContain(items, i => i.Label == "if");
    }

    [Fact]
    public void Form_controls_from_the_schema()
    {
        var items = Complete("lbl|");
        var title = Assert.Single(items, i => i.Label == "lblTitle");
        Assert.Equal("Field", title.Kind);
        Assert.StartsWith("1", title.Sort);
        Assert.Contains(items, i => i.Label == "if" && i.Kind == "Keyword");
        Assert.Contains(Complete("lblTitle.|"), i => i.Label == "Text");
        Assert.Contains(Complete("nav.|"), i => i.Label == "SelectedItem");
    }

    [Fact]
    public void Unsaved_designer_controls_complete()
    {
        string schema = Path.Combine(Shell, "MainForm.pui.json");
        string json = File.ReadAllText(schema).Replace("\"controls\": [", "\"controls\": [ { \"id\": \"label1\", \"type\": \"Label\", \"text\": \"x\" },");
        Assert.Contains("label1", json);
        var (file, text, offset) = At("labe|");
        text = text.Remove(offset, 1);
        var items = new CodeIntel().Complete(file, text, offset, new Dictionary<string, string> { [schema] = json });
        Assert.Contains(items, i => i.Label == "label1");
    }

    // A form being written at that moment is waited for, not treated as empty.
    [Fact]
    public async Task A_locked_file_is_read_when_it_is_released()
    {
        string file = Path.GetTempFileName();
        try
        {
            File.WriteAllText(file, "form");
            var hold = new FileStream(file, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
            var read = Task.Run(() => CodeIntel.ReadShared(file));
            await Task.Delay(30);
            hold.Dispose();
            Assert.Equal("form", await read);
        }
        finally { File.Delete(file); }
        Assert.Null(CodeIntel.ReadShared(file));
    }

    [Fact]
    public void Live_diagnostics_follow_the_editor_text()
    {
        var (file, text, offset) = At("int x = |;");
        text = text.Remove(offset, 1);
        var broken = new CodeIntel().Diagnostics(file, text);
        Assert.Contains(broken, d => d.Severity == "error" && d.Code == "CS1525");
        var (_, ok, okOffset) = At("int x = 1; _ = x;|");
        ok = ok.Remove(okOffset, 1);
        Assert.DoesNotContain(new CodeIntel().Diagnostics(file, ok), d => d.Severity == "error");
        // A generated control field is known (no CS0103 for lblTitle).
        var (_, uses, uOffset) = At("lblTitle.Text = \"x\";|");
        uses = uses.Remove(uOffset, 1);
        Assert.DoesNotContain(new CodeIntel().Diagnostics(file, uses), d => d.Code == "CS0103");
    }

    private static List<CodeIntel.Place> Define(string code)
    {
        var (file, text, offset) = At(code);
        return new CodeIntel().Definition(file, text.Remove(offset, 1), offset);
    }

    [Fact]
    public void Definition_of_a_method_a_type_and_a_control()
    {
        var method = Assert.Single(Define("__Pro|be();"));
        Assert.EndsWith("MainForm.cs", method.Path);
        Assert.Equal("__Probe", method.Text.Split('\n')[method.Line - 1][(method.Column - 1)..(method.EndColumn - 1)]);

        Assert.Contains(Define("Main|Form f = null!;"), p => p.Path.EndsWith("MainForm.cs") && p.Control == null);
        Assert.NotEmpty(Define("MainForm| f = null!;"));   // caret right after the word

        // A generated field: the control in the form's schema.
        var control = Assert.Single(Define("lblTit|le.Text = \"x\";"));
        Assert.EndsWith("MainForm.pui.json", control.Path);
        Assert.Equal("lblTitle", control.Control);
        Assert.Contains("\"lblTitle\"", control.Text.Split('\n')[control.Line - 1]);

        Assert.Empty(Define("Application.Ex|it();"));   // the library's: no source
        Assert.Empty(Define("int x = 1|;"));
    }

    [Fact]
    public void Signature_help()
    {
        var (file, text, offset) = At("MessageBox.ShowAsync(this, |");
        text = text.Remove(offset, 1);
        var sig = new CodeIntel().Signatures(file, text, offset);
        Assert.NotNull(sig);
        Assert.Contains("activeParameter = 1", sig!.ToString());
    }

    // <Using Include="System.Drawing" /> in the project: Point and Color are known without a using in the file.
    [Fact]
    public void Usings_from_the_project_file()
    {
        string dir = Directory.CreateTempSubdirectory("cheren-usings").FullName;
        try
        {
            string csproj = Path.Combine(dir, "App.csproj"), file = Path.Combine(dir, "A.cs");
            const string code = "class A { Point p; List<int> l = new(); double d = Sqrt(4); Txt t = new(); }";
            string Project(string items) => $"<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><ImplicitUsings>enable</ImplicitUsings></PropertyGroup><ItemGroup>{items}</ItemGroup></Project>";
            File.WriteAllText(csproj, Project(""));
            File.WriteAllText(file, code);
            var intel = new CodeIntel();
            Assert.Contains(intel.Diagnostics(file, code), d => d.Code == "CS0246");

            // The same CodeIntel sees the edited project.
            File.WriteAllText(csproj, Project("<Using Include=\"System.Drawing\" /><Using Include=\"System.Math\" Static=\"true\" /><Using Include=\"System.Text.StringBuilder\" Alias=\"Txt\" />"));
            File.SetLastWriteTimeUtc(csproj, DateTime.UtcNow.AddSeconds(5));
            Assert.DoesNotContain(intel.Diagnostics(file, code), d => d.Severity == "error");

            Assert.DoesNotContain("System.Linq", CodeIntel.GlobalUsings(csproj = Rewrite(csproj, Project("<Using Remove=\"System.Linq\" />"))));
            Assert.Contains("System.Linq", CodeIntel.GlobalUsings(Rewrite(csproj, Project("<Using Remove=\"System.Linq\" Condition=\"'$(X)' == '1'\" />"))));
        }
        finally { Directory.Delete(dir, true); }

        static string Rewrite(string path, string text) { File.WriteAllText(path, text); return path; }
    }
}
