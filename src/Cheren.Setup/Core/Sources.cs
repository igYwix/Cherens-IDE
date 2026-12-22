using System.Net;
using System.Text.Json;

namespace Cheren.Setup.Core
{
    /// <summary>
    /// Where Cheren builds come from: the "updates" branch of github.com/igYwix/Cherens-IDE.
    ///   win-x64/manifest.json        { version, platform, files: [ { path, sha1, size } ] }
    ///   win-x64/files/&lt;path&gt;         every installed file, as is (git keeps unchanged files once)
    ///   CherenSetup.exe              the installer people download
    /// Files are read from raw.githubusercontent.com at the branch's current commit, so a manifest and its
    /// files always match even while a new version is being pushed. CHEREN_UPDATE_URL replaces the base
    /// (a folder laid out the same way, e.g. a local server while testing).
    /// </summary>
    public static class Sources
    {
        public const string Repo = "igYwix/Cherens-IDE";
        public const string Branch = "updates";

        public static readonly HttpClient Http = CreateClient();

        private static HttpClient CreateClient()
        {
            var c = new HttpClient(new SocketsHttpHandler
            {
                AutomaticDecompression = DecompressionMethods.All,
                ConnectTimeout = TimeSpan.FromSeconds(20),
            })
            {
                Timeout = Timeout.InfiniteTimeSpan,
            };
            c.DefaultRequestHeaders.UserAgent.ParseAdd("Cheren-Setup/1.0");
            return c;
        }

        /// <summary>Base URL (ends with '/') of the updates tree at its newest commit.</summary>
        public static async Task<string> ResolveBaseAsync(CancellationToken ct)
        {
            if (Environment.GetEnvironmentVariable("CHEREN_UPDATE_URL") is { Length: > 0 } custom)
                return custom.EndsWith('/') ? custom : custom + "/";
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, $"https://api.github.com/repos/{Repo}/commits/{Branch}");
                req.Headers.Accept.ParseAdd("application/vnd.github.sha");
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(TimeSpan.FromSeconds(15));
                using var res = await Http.SendAsync(req, timeout.Token);
                if (res.IsSuccessStatusCode)
                {
                    string sha = (await res.Content.ReadAsStringAsync(timeout.Token)).Trim();
                    if (sha.Length == 40 && sha.All(Uri.IsHexDigit))
                        return $"https://raw.githubusercontent.com/{Repo}/{sha}/";
                }
            }
            catch (Exception) when (!ct.IsCancellationRequested) { }
            // API limit or offline API: the branch itself (raw caches it for a few minutes).
            return $"https://raw.githubusercontent.com/{Repo}/{Branch}/";
        }

        public static string FileUrl(string baseUrl, string path) =>
            baseUrl + Host.Rid + "/files/" + string.Join('/', path.Split('/').Select(Uri.EscapeDataString));

        /// <summary>The newest manifest for this platform.</summary>
        public static async Task<RemoteRelease> GetLatestAsync(CancellationToken ct)
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(30));
            string baseUrl = await ResolveBaseAsync(timeout.Token);

            string? json;
            using (var res = await Http.GetAsync(baseUrl + Host.Rid + "/manifest.json", timeout.Token))
            {
                if (res.StatusCode == HttpStatusCode.NotFound)
                    throw new InstallerException(Strings.Get("Err.NoRelease", Host.Rid));
                res.EnsureSuccessStatusCode();
                json = await res.Content.ReadAsStringAsync(timeout.Token);
            }

            Manifest manifest;
            try { manifest = Manifest.Parse(json); }
            catch (Exception ex) { throw new InstallerException(Strings.Get("Err.BadManifest", ex.Message)); }
            if (manifest.Files.Count == 0)
                throw new InstallerException(Strings.Get("Err.BadManifest", "empty file list"));
            return new RemoteRelease(manifest, json, baseUrl);
        }
    }

    public sealed record RemoteRelease(Manifest Manifest, string Json, string BaseUrl);

    public sealed record ManifestFile(string Path, string Sha1, long Size);

    /// <summary>manifest.json: { version, platform, files: [ { path, sha1, size } ] }.</summary>
    public sealed class Manifest
    {
        public string Version { get; init; } = "";
        public List<ManifestFile> Files { get; init; } = new();

        public static Manifest Parse(string json)
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var files = new List<ManifestFile>();
            if (root.TryGetProperty("files", out var arr) && arr.ValueKind == JsonValueKind.Array)
            {
                foreach (var f in arr.EnumerateArray())
                {
                    string? path = f.TryGetProperty("path", out var p) ? p.GetString() : null;
                    string? sha = f.TryGetProperty("sha1", out var s) ? s.GetString() : null;
                    long size = f.TryGetProperty("size", out var z) && z.TryGetInt64(out long n) ? n : 0;
                    if (string.IsNullOrWhiteSpace(path) || string.IsNullOrWhiteSpace(sha)) continue;
                    path = path.Replace('\\', '/');
                    // Relative and inside the install folder: no root, no drive, no "..", no streams (":").
                    if (path.StartsWith('/') || path.Contains(':') || Path.IsPathRooted(path) || path.Split('/').Any(x => x is ".." or "." or ""))
                        throw new FormatException($"unsafe path '{path}'");
                    files.Add(new ManifestFile(path, sha, size));
                }
            }
            return new Manifest
            {
                Version = root.TryGetProperty("version", out var v) ? v.GetString() ?? "" : "",
                Files = files,
            };
        }

        public static Manifest? TryLoad(string file)
        {
            try { return File.Exists(file) ? Parse(File.ReadAllText(file)) : null; }
            catch { return null; }
        }
    }

    /// <summary>An error with a message that can be shown to the user as is.</summary>
    public sealed class InstallerException(string message) : Exception(message);
}
