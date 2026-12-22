using System.Text.Json;
using System.Text.Json.Serialization;

namespace Cheren.Host;

/// <summary>An error the front end can translate: <see cref="Code"/> is an i18n key (errors.*), args fill it in.</summary>
internal sealed class IdeException : Exception
{
    public string Code { get; }
    public object[] Args { get; }

    public IdeException(string code, string message, params object[] args) : base(message)
    {
        Code = code;
        Args = args;
    }
}

/// <summary>
/// Request/response between the page and C#.
/// Page -> C#: { id, m: "ws.open", p: {...} }.  C# -> page: { id, ok: true, r } or { id, ok: false, err: { code, msg, args } },
/// and pushed events { ev: "build.output", data }.
/// Handlers run on the thread pool; replies go back on the UI thread.
/// </summary>
internal sealed class Bridge
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    private readonly Dictionary<string, Func<JsonElement, Task<object?>>> _methods = new(StringComparer.Ordinal);
    private readonly Action<string> _send;

    public Bridge(Action<string> send) => _send = send;

    public void On(string method, Func<JsonElement, Task<object?>> handler) => _methods[method] = handler;

    public void On(string method, Func<JsonElement, object?> handler) => _methods[method] = p => Task.FromResult(handler(p));

    /// <summary>Pushes an event to the page.</summary>
    public void Emit(string ev, object? data) => Post(JsonSerializer.Serialize(new { ev, data }, Json));

    public void Receive(string raw)
    {
        int id = 0;
        string? method = null;
        JsonElement p = default;
        try
        {
            using var doc = JsonDocument.Parse(raw);
            var r = doc.RootElement;
            id = r.TryGetProperty("id", out var i) ? i.GetInt32() : 0;
            method = r.TryGetProperty("m", out var m) ? m.GetString() : null;
            p = r.TryGetProperty("p", out var pp) ? pp.Clone() : default;
        }
        catch (Exception ex)
        {
            Log.Error("Bridge: bad message", ex);
            return;
        }

        if (method == null || !_methods.TryGetValue(method, out var handler))
        {
            Reply(id, null, new IdeException("errors.unknownMethod", "Unknown method " + method, method ?? ""));
            return;
        }

        _ = Task.Run(async () =>
        {
            try { Reply(id, await handler(p), null); }
            catch (Exception ex)
            {
                if (ex is not IdeException) Log.Error("Bridge: " + method, ex);
                Reply(id, null, ex);
            }
        });
    }

    private void Reply(int id, object? result, Exception? error)
    {
        if (id == 0) return;
        string json;
        if (error == null)
            json = JsonSerializer.Serialize(new { id, ok = true, r = result }, Json);
        else
        {
            var ide = error as IdeException;
            json = JsonSerializer.Serialize(new
            {
                id,
                ok = false,
                err = new { code = ide?.Code ?? "errors.internal", msg = error.Message, args = ide?.Args ?? Array.Empty<object>() },
            }, Json);
        }
        Post(json);
    }

    private void Post(string json) => Ui.Post(() => _send(json));
}

internal static class JsonArgs
{
    public static string Str(this JsonElement p, string name) =>
        p.ValueKind == JsonValueKind.Object && p.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String
            ? v.GetString()!
            : throw new IdeException("errors.badRequest", $"Missing '{name}'", name);

    public static string? OptStr(this JsonElement p, string name) =>
        p.ValueKind == JsonValueKind.Object && p.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    public static int OptInt(this JsonElement p, string name, int fallback = 0) =>
        p.ValueKind == JsonValueKind.Object && p.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : fallback;

    public static bool OptBool(this JsonElement p, string name) =>
        p.ValueKind == JsonValueKind.Object && p.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;
}
