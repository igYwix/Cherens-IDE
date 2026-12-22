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
