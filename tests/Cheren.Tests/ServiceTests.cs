using Cheren.Host;
using Cheren.Services;
using Xunit;

namespace Cheren.Tests;

public sealed class Temp : IDisposable
{
    public string Dir { get; } = Path.Combine(Path.GetTempPath(), "cheren-test-" + Guid.NewGuid().ToString("N")[..8]);
    public Temp() => Directory.CreateDirectory(Dir);
    public string P(params string[] parts) => Path.Combine(new[] { Dir }.Concat(parts).ToArray());
    public void Dispose() { try { Directory.Delete(Dir, true); } catch { } }
}

public class WorkspaceTests
{
    [Fact]
    public void FindsProjectsAndForms_SkipsBinObj()
    {
        using var t = new Temp();
        Directory.CreateDirectory(t.P("App", "Forms"));
        Directory.CreateDirectory(t.P("App", "obj"));
        File.WriteAllText(t.P("App", "App.csproj"), "<Project />");
        File.WriteAllText(t.P("App", "Forms", "Main.pui.json"), "{ \"form\": \"App.Main\", \"controls\": [] }");
        File.WriteAllText(t.P("App", "Forms", "Main.cs"), "namespace App; public partial class Main { }");
        File.WriteAllText(t.P("App", "obj", "Junk.pui.json"), "{}");
        File.WriteAllText(t.P("Loose.pui.json"), "{ \"form\": \"X.Loose\" }");

        using var ws = new Workspace();
        var info = ws.Open(t.Dir);
        var proj = Assert.Single(info.Projects);
        var form = Assert.Single(proj.Forms);
        Assert.Equal("Main", form.Name);
        Assert.Equal("App.Main", form.FormClass);
        Assert.EndsWith("Main.cs", form.CodePath);
        Assert.Equal("Loose", Assert.Single(info.LooseForms).Name);
    }

    [Fact]
    public void RefusesPathsOutsideTheRoot()
    {
        using var t = new Temp();
        using var ws = new Workspace();
        ws.Open(t.Dir);
        var ex = Assert.Throws<IdeException>(() => ws.Read(t.P("..", "secret.txt")));
        Assert.Equal("errors.outsideWorkspace", ex.Code);
        Assert.Throws<IdeException>(() => ws.Write(Path.GetTempPath() + "x.txt", "x"));
        Assert.Throws<IdeException>(() => new Workspace().Read("a.txt"));
    }

    [Fact]
    public void WriteKeepsBom()
    {
        using var t = new Temp();
        using var ws = new Workspace();
        ws.Open(t.Dir);
        File.WriteAllBytes(t.P("a.cs"), new byte[] { 0xEF, 0xBB, 0xBF, (byte)'x' });
        ws.Write("a.cs", "yz");
        Assert.Equal(new byte[] { 0xEF, 0xBB, 0xBF, (byte)'y', (byte)'z' }, File.ReadAllBytes(t.P("a.cs")));
        ws.Write("new.txt", "q");
        Assert.Equal(new byte[] { (byte)'q' }, File.ReadAllBytes(t.P("new.txt")));
    }

    [Fact]
    public async Task ReportsOutsideEdits_ButNotItsOwn()
    {
        using var t = new Temp();
        using var ws = new Workspace();
        ws.Open(t.Dir);
        var seen = new List<string>();
        ws.ExternalChange += (p, _) => { lock (seen) seen.Add(Path.GetFileName(p)); };
        ws.Write("own.pui.json", "{}");
        File.WriteAllText(t.P("other.pui.json"), "{}");
        await Task.Delay(800);
        lock (seen)
        {
            Assert.Contains("other.pui.json", seen);
            Assert.DoesNotContain("own.pui.json", seen);
        }
    }
}

public class HostTests
{
    [Theory]
    [InlineData("http://localhost/", "index.html")]
    [InlineData("http://localhost/js/doc.mjs?v=2", "js/doc.mjs")]
    [InlineData("app://localhost/../../etc/passwd", "etc/passwd")]
    [InlineData("http://localhost/a/%2e%2e/b.css", "a/b.css")]
    public void SchemePaths_StayInsideTheRoot(string url, string expected) => Assert.Equal(expected, AppScheme.PathOf(url));

    [Fact]
    public void ServesTheFormsRuntime_AndEmbeddedFiles()
    {
        using var css = AppScheme.Handle("http://localhost/nf/runtime.css", out var type);
        Assert.NotNull(css);
        Assert.Equal("text/css", type);
        using var js = AppScheme.Handle("http://localhost/js/doc.mjs", out type);
        Assert.NotNull(js);
        Assert.Equal("text/javascript", type);
        Assert.Null(AppScheme.Handle("http://localhost/nope.js", out _));
    }

    [Theory]
    [InlineData(@"E:\app\LoginForm.pui.json(12,7): warning NUI002: x is bound to 'OnGo' [E:\app\App.csproj]", "NUI002", 12, 7, "warning")]
    [InlineData(@"E:\app\LoginForm.cs(3,5,3,9): error CS0103: The name 'y' does not exist", "CS0103", 3, 5, "error")]
    public void ParsesCompilerMessages(string line, string code, int l, int c, string sev)
    {
        var m = Runner.Parse(line)!;
        Assert.Equal((code, l, c, sev), (m.Code, m.Line, m.Column, m.Severity));
        Assert.DoesNotContain("[", m.Message);
    }

    [Fact]
    public void MultiTarget_PicksTheFrameworkForThisOS()
    {
        string f = Path.Combine(Path.GetTempPath(), "cheren-tfm-" + Guid.NewGuid().ToString("N") + ".csproj");
        try
        {
            File.WriteAllText(f, "<Project><PropertyGroup><TargetFrameworks>net8.0;net8.0-windows10.0.19041.0</TargetFrameworks></PropertyGroup></Project>");
            Assert.Equal(OperatingSystem.IsWindows() ? "net8.0-windows10.0.19041.0" : "net8.0", Runner.PickFramework(f));
            File.WriteAllText(f, "<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>");
            Assert.Null(Runner.PickFramework(f));
        }
        finally { File.Delete(f); }
    }

    [Fact]
    public void RestoreErrors_WithoutALine_AreMessages()
    {
        var m = Runner.Parse(@"C:\work\app\app.csproj : error NU1101: Unable to find package Nelian.Forms. No packages exist with this id in source(s): nuget.org [C:\work\app\app.csproj]")!;
        Assert.Equal("NU1101", m.Code);
        Assert.Equal("error", m.Severity);
        Assert.Equal(@"C:\work\app\app.csproj", m.File);
        Assert.StartsWith("Unable to find package Nelian.Forms", m.Message);
    }

    [Fact]
    public void OtherLines_AreNotMessages() => Assert.Null(Runner.Parse("  Restore complete (0.4s)"));
}

public class SettingsTests
{
    [Fact]
    public void PersistsAndKeepsRecentUnique()
    {
        using var t = new Temp();
        var s = new Settings(t.Dir);
        Assert.Contains(s.Language, new[] { "tr", "en" });
        s.Set("language", System.Text.Json.Nodes.JsonValue.Create("tr"));
        s.AddRecent(t.Dir);
        s.AddRecent(t.Dir.ToUpperInvariant());
        var again = new Settings(t.Dir);
        Assert.Equal("tr", again.Language);
        Assert.Single(again.Get("recent")!.AsArray());
    }
}

public class AssetTests
{
    [Fact]
    public void Import_CopiesIntoAssets_ReusesSameFile_RenamesDifferentOne()
    {
        using var t = new Temp();
        Directory.CreateDirectory(t.P("App"));
        Directory.CreateDirectory(t.P("Pics"));
        File.WriteAllBytes(t.P("Pics", "logo.png"), new byte[] { 1, 2, 3 });
        var touched = new List<string>();

        Assert.Equal("assets/logo.png", Assets.Import(t.P("App"), t.P("Pics", "logo.png"), touched.Add));
        Assert.True(File.Exists(t.P("App", "assets", "logo.png")));
        Assert.Single(touched);
        // the same picture again: no second copy
        Assert.Equal("assets/logo.png", Assets.Import(t.P("App"), t.P("Pics", "logo.png")));
        // another picture with that name: logo-2.png
        Directory.CreateDirectory(t.P("Other"));
        File.WriteAllBytes(t.P("Other", "logo.png"), new byte[] { 9 });
        Assert.Equal("assets/logo-2.png", Assets.Import(t.P("App"), t.P("Other", "logo.png")));
        // a file already in the project is used where it is
        Directory.CreateDirectory(t.P("App", "img"));
        File.WriteAllBytes(t.P("App", "img", "a.png"), new byte[] { 4 });
        Assert.Equal("img/a.png", Assets.Import(t.P("App"), t.P("App", "img", "a.png")));
        Assert.Throws<IdeException>(() => Assets.Import(t.P("App"), t.P("missing.png")));
    }
}

public class UpdateTests
{
    [Theory]
    [InlineData("0.8.1", "0.8.0", true)]
    [InlineData("0.10.0", "0.9.0", true)]
    [InlineData("0.8.0", "0.8.0", false)]
    [InlineData("0.7.9", "0.8.0", false)]
    public void IsNewer_ComparesVersions(string latest, string current, bool newer) =>
        Assert.Equal(newer, Updates.IsNewer(latest, current));

    [Fact]
    public void DevelopmentBuild_IsNotInstalled() => Assert.False(Updates.Installed);
}
