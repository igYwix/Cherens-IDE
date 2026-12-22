using Cheren.Host;

namespace Cheren.Services;

/// <summary>Images picked in the Properties grid go into the project's assets folder (copied to the output by the project file).</summary>
internal static class Assets
{
    public static readonly (string Name, string[] Extensions)[] ImageFilter =
    {
        ("Images", new[] { "*.png", "*.jpg", "*.jpeg", "*.gif", "*.bmp", "*.webp", "*.svg", "*.ico" }),
        ("All files", new[] { "*.*" }),
    };

    /// <summary>
    /// The path a form uses for <paramref name="file"/>, relative to the project folder ("assets/logo.png").
    /// A file already inside the project is used where it is; any other is copied into assets/ (same name;
    /// an existing different file of that name gets a -2, -3... copy, an identical one is reused).
    /// </summary>
    public static string Import(string projectDir, string file, Action<string>? touched = null)
    {
        projectDir = Path.GetFullPath(projectDir);
        file = Path.GetFullPath(file);
        if (!File.Exists(file)) throw new IdeException("errors.notFound", "No file " + file, file);
        string prefix = projectDir.EndsWith(Path.DirectorySeparatorChar) ? projectDir : projectDir + Path.DirectorySeparatorChar;
        if (file.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            return Path.GetRelativePath(projectDir, file).Replace('\\', '/');

        string assets = Path.Combine(projectDir, "assets");
        Directory.CreateDirectory(assets);
        string stem = Path.GetFileNameWithoutExtension(file), ext = Path.GetExtension(file);
        for (int i = 1; ; i++)
        {
            string name = i == 1 ? stem + ext : $"{stem}-{i}{ext}";
            string target = Path.Combine(assets, name);
            if (File.Exists(target))
            {
                if (!SameBytes(file, target)) continue;
            }
            else
            {
                touched?.Invoke(target);
                File.Copy(file, target);
            }
            return "assets/" + name;
        }
    }

    private static bool SameBytes(string a, string b)
    {
        var fa = new FileInfo(a);
        var fb = new FileInfo(b);
        if (fa.Length != fb.Length) return false;
        return File.ReadAllBytes(a).AsSpan().SequenceEqual(File.ReadAllBytes(b));
    }
}
