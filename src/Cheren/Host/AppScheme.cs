using System.Reflection;

namespace Cheren.Host;

/// <summary>
/// Serves the IDE's own files (embedded wwwroot) and the Nelian.Forms page runtime without a server or port.
/// Windows: WebView2 refuses top-level navigation to a custom scheme, so Photino's handler intercepts
/// http://localhost/ instead (the same trick Photino.Blazor uses). macOS/Linux: app://localhost/. In a Debug build, CHEREN_WWW=&lt;folder&gt; serves files from disk instead
/// (edit and press Ctrl+R without rebuilding).
/// </summary>
internal static class AppScheme
{
    public static readonly string Scheme = OperatingSystem.IsWindows() ? "http" : "app";
    public static readonly string Origin = Scheme + "://localhost";

    private static readonly Assembly Self = typeof(AppScheme).Assembly;
    private static readonly Assembly FormsRuntime = typeof(Nelian.Forms.Form).Assembly;
    private static readonly Dictionary<string, string> Resources = Self.GetManifestResourceNames()
        .Where(n => n.StartsWith("www/", StringComparison.Ordinal))
        .ToDictionary(n => n.Substring(4).Replace('\\', '/'), n => n, StringComparer.OrdinalIgnoreCase);

    public static string? DevFolder { get; set; }

    /// <summary>The open folder; /ws/... serves its files (PictureBox images in the canvas).</summary>
    public static volatile string? WorkspaceRoot;

    public static Stream? Handle(string url, out string contentType)
    {
        string path = PathOf(url);
        contentType = Mime(path);

        // The Nelian.Forms runtime, so the canvas renders exactly what the app will.
        if (path is "nf/runtime.js" or "nf/runtime.css")
            return FormsRuntime.GetManifestResourceStream("Nelian.Forms." + path.Substring(3));

        if (path.StartsWith("ws/", StringComparison.Ordinal) && WorkspaceRoot is { } ws)
        {
            string root = Path.GetFullPath(ws);
            string full = Path.GetFullPath(Path.Combine(root, path.Substring(3)));
            if (full.StartsWith(root, StringComparison.OrdinalIgnoreCase) && File.Exists(full))
                return new FileStream(full, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            contentType = "text/plain";
            return null;
        }

        if (DevFolder != null)
        {
            string full = Path.GetFullPath(Path.Combine(DevFolder, path));
            if (full.StartsWith(Path.GetFullPath(DevFolder), StringComparison.OrdinalIgnoreCase) && File.Exists(full))
                return new MemoryStream(File.ReadAllBytes(full));
        }

        if (Resources.TryGetValue(path, out var name))
            return Self.GetManifestResourceStream(name);

        Log.Info("app:// 404 " + url);
        contentType = "text/plain";
        return null;
    }

    internal static string PathOf(string url)
    {
        string p = url;
        int scheme = p.IndexOf("://", StringComparison.Ordinal);
        if (scheme >= 0) p = p.Substring(scheme + 3);
        int slash = p.IndexOf('/');
        p = slash >= 0 ? p.Substring(slash + 1) : "";
        int q = p.IndexOfAny(new[] { '?', '#' });
        if (q >= 0) p = p.Substring(0, q);
        p = Uri.UnescapeDataString(p).Replace('\\', '/');
        if (p.Length == 0) p = "index.html";
        // No climbing out of the root.
        var parts = p.Split('/', StringSplitOptions.RemoveEmptyEntries).Where(s => s != "." && s != "..");
        return string.Join('/', parts);
    }

    private static string Mime(string path) => Path.GetExtension(path).ToLowerInvariant() switch
    {
        ".html" => "text/html",
        ".js" or ".mjs" => "text/javascript",
        ".css" => "text/css",
        ".json" => "application/json",
        ".svg" => "image/svg+xml",
        ".png" => "image/png",
        ".jpg" or ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".woff2" => "font/woff2",
        ".ico" => "image/x-icon",
        _ => "application/octet-stream",
    };
}
