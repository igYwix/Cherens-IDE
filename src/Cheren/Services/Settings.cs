using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Cheren.Host;

namespace Cheren.Services;

/// <summary>
/// IDE settings in %AppData%/Cheren/settings.json (~/.config/Cheren on Linux/macOS). A loose JSON object:
/// the front end owns most keys (layout, panel sizes); C# reads language, editor, recent and window.
/// </summary>
internal sealed class Settings
{
    private readonly string _path;
    private readonly object _lock = new();
    private JsonObject _data;

    public Settings(string dir)
    {
        Directory.CreateDirectory(dir);
        _path = Path.Combine(dir, "settings.json");
        _data = Load(_path);
        if (_data["language"] is null)
            _data["language"] = DefaultLanguage();
    }

    /// <summary>%AppData%\Cheren, or CHEREN_DATA (a test copy that must not touch the user's settings and recent list).</summary>
    public static string DataDir => Environment.GetEnvironmentVariable("CHEREN_DATA") is { Length: > 0 } d ? d
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Cheren");

    /// <summary>"tr" when the system UI language is Turkish, otherwise "en".</summary>
    public static string DefaultLanguage() =>
        CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "tr" ? "tr" : "en";

    public string Language => Get("language")?.GetValue<string>() is "tr" ? "tr" : "en";

    public JsonNode? Get(string key)
    {
        lock (_lock) return _data[key]?.DeepClone();
    }

    public JsonObject All()
    {
        lock (_lock) return (JsonObject)_data.DeepClone();
    }

    public void Set(string key, JsonNode? value)
    {
        lock (_lock)
        {
            _data[key] = value?.DeepClone();
            Save();
        }
    }

    /// <summary>Most recent first, at most 10, existing paths only.</summary>
    public void AddRecent(string path)
    {
        lock (_lock)
        {
            var list = (_data["recent"] as JsonArray)?.Select(n => n?.GetValue<string>()).Where(p => p != null && !string.Equals(p, path, StringComparison.OrdinalIgnoreCase)).ToList() ?? new();
            list.Insert(0, path);
            _data["recent"] = new JsonArray(list.Where(p => Directory.Exists(p) || File.Exists(p)).Take(10).Select(p => (JsonNode)JsonValue.Create(p)!).ToArray());
            Save();
        }
    }

    private void Save()
    {
        try
        {
            string tmp = _path + ".tmp";
            File.WriteAllText(tmp, _data.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
            File.Move(tmp, _path, overwrite: true);
        }
        catch (Exception ex) { Log.Error("Settings save", ex); }
    }

    private static JsonObject Load(string path)
    {
        try
        {
            if (File.Exists(path) && JsonNode.Parse(File.ReadAllText(path)) is JsonObject o) return o;
        }
        catch (Exception ex) { Log.Error("Settings load (starting fresh)", ex); }
        return new JsonObject();
    }
}
