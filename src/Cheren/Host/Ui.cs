using System.Collections.Concurrent;
using Photino.NET;

namespace Cheren.Host;

/// <summary>UI-thread dispatcher for the IDE window (same pattern as Nelian.Forms' UiDispatcher).</summary>
internal static class Ui
{
    private static PhotinoWindow? _window;
    private static readonly ConcurrentQueue<Action> Queue = new();
    private static int _scheduled;

    public static void Attach(PhotinoWindow window)
    {
        _window = window;
        if (!Queue.IsEmpty) Schedule();
    }

    public static void Detach() => _window = null;

    public static void Post(Action action)
    {
        Queue.Enqueue(action);
        if (_window != null) Schedule();
    }

    private static void Schedule()
    {
        if (Interlocked.Exchange(ref _scheduled, 1) == 1) return;
        ThreadPool.UnsafeQueueUserWorkItem(_ =>
        {
            var w = _window;
            if (w == null) { Interlocked.Exchange(ref _scheduled, 0); return; }
            try { w.Invoke(Drain); }
            catch { Interlocked.Exchange(ref _scheduled, 0); }
        }, null);
    }

    private static void Drain()
    {
        Interlocked.Exchange(ref _scheduled, 0);
        int budget = 512;
        while (budget-- > 0 && Queue.TryDequeue(out var a))
        {
            try { a(); }
            catch (Exception ex) { Log.Error("UI dispatch", ex); }
        }
        if (!Queue.IsEmpty) Schedule();
    }
}

/// <summary>Minimal log: stderr + %AppData%/Cheren/cheren.log (last run only).</summary>
internal static class Log
{
    private static readonly object Lock = new();
    private static StreamWriter? _file;

    public static void Init(string dir)
    {
        try
        {
            Directory.CreateDirectory(dir);
            _file = new StreamWriter(Path.Combine(dir, "cheren.log"), append: false) { AutoFlush = true };
        }
        catch { }
    }

    public static void Info(string msg) => Write("INFO", msg);

    public static void Error(string what, Exception ex) => Write("ERROR", what + ": " + ex);

    private static void Write(string level, string msg)
    {
        string line = $"{DateTime.Now:HH:mm:ss.fff} {level} {msg}";
        lock (Lock)
        {
            Console.Error.WriteLine(line);
            try { _file?.WriteLine(line); } catch { }
        }
    }
}
