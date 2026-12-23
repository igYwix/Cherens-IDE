using Cheren.Host;
using System.Diagnostics;
using System.Net;
using System.Text.Json;

namespace Cheren.Services;

/// <summary>
/// Automatic updates for installed copies. Cheren Setup installs Cheren with a manifest.json and a copy of itself
/// (CherenSetup.exe); a newer manifest on the "updates" branch of github.com/igYwix/Cherens-IDE means an update.
/// Updating = starting Setup with --update --dir &lt;here&gt; --wait &lt;pid&gt; and closing; Setup replaces only the files
/// whose SHA-1 changed and starts Cheren again. A development build (no manifest/Setup beside it) never updates.
/// </summary>
internal static class Updates
{
    public const string Repo = "igYwix/Cherens-IDE";
    public const string Branch = "updates";
    public const string Rid = "win-x64";
    public const string SetupExe = "CherenSetup.exe";

    private static readonly HttpClient Http = CreateClient();

    private static HttpClient CreateClient()
    {
        var c = new HttpClient(new SocketsHttpHandler { AutomaticDecompression = DecompressionMethods.All, ConnectTimeout = TimeSpan.FromSeconds(15) })
        {
            Timeout = TimeSpan.FromSeconds(30),
        };
        c.DefaultRequestHeaders.UserAgent.ParseAdd("Cheren/" + (typeof(Updates).Assembly.GetName().Version?.ToString(3) ?? "0"));
        return c;
    }

    public static string InstallDir => Path.GetFullPath(AppContext.BaseDirectory).TrimEnd('\\', '/');

    public static bool Installed =>
        OperatingSystem.IsWindows() && File.Exists(Path.Combine(InstallDir, "manifest.json")) && File.Exists(Path.Combine(InstallDir, SetupExe));

    /// <summary>The installed version (manifest.json), else the assembly's.</summary>
    public static string CurrentVersion
    {
        get
        {
            try
            {
                string f = Path.Combine(InstallDir, "manifest.json");
                if (File.Exists(f))
                {
                    using var doc = JsonDocument.Parse(File.ReadAllText(f));
                    if (doc.RootElement.TryGetProperty("version", out var v) && v.GetString() is { Length: > 0 } s) return s;
                }
            }
            catch { }
            return typeof(Updates).Assembly.GetName().Version?.ToString(3) ?? "0.0.0";
        }
    }

    /// <summary>{ installed, current, latest, available }; latest is null when the server could not be reached.</summary>
    public static async Task<object> CheckAsync()
    {
        string current = CurrentVersion;
        if (!Installed) return new { installed = false, current, latest = (string?)null, available = false };
        string? latest = null;
        try
        {
            string baseUrl = await ResolveBaseAsync();
            string json = await Http.GetStringAsync(baseUrl + Rid + "/manifest.json");
            using var doc = JsonDocument.Parse(json);
            latest = doc.RootElement.GetProperty("version").GetString();
        }
        catch (Exception ex) { Log.Info("update check: " + ex.Message); }
        return new { installed = true, current, latest, available = latest != null && IsNewer(latest, current) };
    }

    /// <summary>updates.md (what changed in each version; ships with every update), or null.</summary>
    public static string? Notes()
    {
        try { return File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "updates.md")); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return null; }
    }

    public static bool IsNewer(string latest, string current) =>
        Version.TryParse(latest, out var a) && Version.TryParse(current, out var b) ? a > b : !string.Equals(latest, current, StringComparison.OrdinalIgnoreCase);

    /// <summary>The branch's newest commit (so the manifest is never a stale cached copy); the branch name if the API says no.</summary>
    private static async Task<string> ResolveBaseAsync()
    {
        if (Environment.GetEnvironmentVariable("CHEREN_UPDATE_URL") is { Length: > 0 } custom)
            return custom.EndsWith('/') ? custom : custom + "/";
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, $"https://api.github.com/repos/{Repo}/commits/{Branch}");
            req.Headers.Accept.ParseAdd("application/vnd.github.sha");
            using var res = await Http.SendAsync(req);
            if (res.IsSuccessStatusCode)
            {
                string sha = (await res.Content.ReadAsStringAsync()).Trim();
                if (sha.Length == 40 && sha.All(Uri.IsHexDigit)) return $"https://raw.githubusercontent.com/{Repo}/{sha}/";
            }
        }
        catch { }
        return $"https://raw.githubusercontent.com/{Repo}/{Branch}/";
    }

    /// <summary>Leftovers of the last update (a file in use is renamed to *.old and replaced).</summary>
    public static void Cleanup()
    {
        if (!Installed) return;
        try
        {
            foreach (var f in Directory.EnumerateFiles(InstallDir, "*.old", SearchOption.AllDirectories))
                try { File.Delete(f); } catch { }
        }
        catch { }
    }

    /// <summary>Starts Setup in update mode; the caller closes Cheren right after (Setup waits for this process).</summary>
    public static void Start()
    {
        if (!Installed) throw new IdeException("errors.notInstalled", "This copy of Cheren was not installed with Cheren Setup");
        var psi = new ProcessStartInfo(Path.Combine(InstallDir, SetupExe)) { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() };
        foreach (var a in new[] { "--update", "--dir", InstallDir, "--wait", Environment.ProcessId.ToString() }) psi.ArgumentList.Add(a);
        Process.Start(psi);
    }
}
