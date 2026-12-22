using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text.Json.Nodes;
using Cheren.Services;
using Photino.NET;

namespace Cheren.Host;

/// <summary>The single IDE window.</summary>
internal static class IdeWindow
{
    private const uint Background = 0x1F1F1F;   // keep in sync with --bg in wwwroot/css/ide.css

    public static bool Debug { get; } =
        Environment.GetEnvironmentVariable("CHEREN_DEBUG") == "1" ||
        Assembly.GetEntryAssembly()?.GetCustomAttribute<DebuggableAttribute>()?.IsJITOptimizerDisabled == true;

    public static void Run(string[] args)
    {
        Log.Init(Settings.DataDir);
        var settings = new Settings(Settings.DataDir);
        if (Environment.GetEnvironmentVariable("CHEREN_WWW") is { Length: > 0 } www && Directory.Exists(www))
            AppScheme.DevFolder = www;

        if (OperatingSystem.IsWindows())
        {
            Native.EnableDpiAwareness();
            Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "FF" + Background.ToString("X6"));
        }

        var (w, h) = WindowSize(settings);
        PhotinoWindow? window = null;
        var bridge = new Bridge(json => window?.SendWebMessage(json));
        var services = new IdeServices(bridge, settings, (title, start) => PickFolder(window, title, start), (title, start, filters) => PickFile(window, title, start, filters));
        services.Register();

        window = new PhotinoWindow { LogVerbosity = 0 }
            .SetTitle("Cheren's IDE")
            .SetIconFile(Path.Combine(AppContext.BaseDirectory, "cheren.ico"))
            .SetUseOsDefaultSize(false)
            .SetUseOsDefaultLocation(false)
            .SetSize(w, h)
            .SetMinSize(Scale(960), Scale(600))
            .SetResizable(true)
            // The page draws its own, translated menus (the browser's would be in the OS language).
            .SetContextMenuEnabled(false)
            .SetDevToolsEnabled(Debug)
            .SetZoom(100)
            .Center()
            .RegisterCustomSchemeHandler(AppScheme.Scheme, (object _, string _, string url, out string contentType) => AppScheme.Handle(url, out contentType)!);

        if (settings.Get("maximized")?.GetValue<bool>() == true)
            window.SetMaximized(true);

        if (OperatingSystem.IsWindows())
        {
            // CHEREN_WEBVIEW_DATA: a second (test) copy next to an open Cheren; one profile cannot run with two argument sets.
            string data = Environment.GetEnvironmentVariable("CHEREN_WEBVIEW_DATA") is { Length: > 0 } own ? own
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Cheren", "WebView2");
            Directory.CreateDirectory(data);
            window.SetTemporaryFilesPath(data);
        }

        window.RegisterWindowCreatedHandler((_, _) =>
        {
            Ui.Attach(window);
            if (OperatingSystem.IsWindows())
                Native.DarkTitleBar(window.WindowHandle, Background);
        });
        window.RegisterWebMessageReceivedHandler((_, msg) => bridge.Receive(msg));
        window.RegisterWindowClosingHandler((_, _) =>
        {
            // Unsaved forms: let the page ask (Save all / Don't save / Cancel); it calls app.quit.
            if (services.Dirty && !services.Quitting)
            {
                bridge.Emit("app.closeRequested", null);
                return true;
            }
            SaveWindow(window, settings);
            return false;
        });
        services.Close = () => window.Close();

        // A folder or project on the command line opens on start.
        string? open = args.FirstOrDefault(a => !a.StartsWith('-'));
        string url = AppScheme.Origin + "/index.html" + (open != null ? "?open=" + Uri.EscapeDataString(Path.GetFullPath(open)) : "");
        window.Load(new Uri(url));
        window.WaitForClose();

        services.Dispose();
        Ui.Detach();
    }

    private static Task<string?> PickFolder(PhotinoWindow? window, string title, string? start)
    {
        var tcs = new TaskCompletionSource<string?>();
        Ui.Post(() =>
        {
            try
            {
                var r = window?.ShowOpenFolder(title, start ?? Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), false);
                tcs.SetResult(r is { Length: > 0 } ? r[0] : null);
            }
            catch (Exception ex) { tcs.SetException(ex); }
        });
        return tcs.Task;
    }

    private static Task<string?> PickFile(PhotinoWindow? window, string title, string? start, (string Name, string[] Extensions)[] filters)
    {
        var tcs = new TaskCompletionSource<string?>();
        Ui.Post(() =>
        {
            try
            {
                var r = window?.ShowOpenFile(title, start, false, filters);
                tcs.SetResult(r is { Length: > 0 } ? r[0] : null);
            }
            catch (Exception ex) { tcs.SetException(ex); }
        });
        return tcs.Task;
    }

    private static (int W, int H) WindowSize(Settings s)
    {
        int w = s.Get("windowWidth")?.GetValue<int>() ?? Scale(1440);
        int h = s.Get("windowHeight")?.GetValue<int>() ?? Scale(900);
        return (Math.Max(w, Scale(960)), Math.Max(h, Scale(600)));
    }

    private static void SaveWindow(PhotinoWindow w, Settings s)
    {
        try
        {
            s.Set("maximized", w.Maximized);
            if (!w.Maximized && !w.Minimized)
            {
                s.Set("windowWidth", w.Width);
                s.Set("windowHeight", w.Height);
            }
        }
        catch (Exception ex) { Log.Error("Save window", ex); }
    }

    private static int Scale(int dip) => OperatingSystem.IsWindows() ? (int)Math.Round(dip * Native.SystemScale()) : dip;

    [SupportedOSPlatform("windows")]
    private static class Native
    {
        public static void EnableDpiAwareness()
        {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
        }

        public static double SystemScale()
        {
            try { uint d = GetDpiForSystem(); return d == 0 ? 1 : d / 96.0; }
            catch (EntryPointNotFoundException) { return 1; }
        }

        public static void DarkTitleBar(IntPtr hwnd, uint rgb)
        {
            int on = 1;
            DwmSetWindowAttribute(hwnd, 20, ref on, sizeof(int));
            int bgr = (int)(((rgb & 0xFF) << 16) | (rgb & 0xFF00) | ((rgb >> 16) & 0xFF));
            DwmSetWindowAttribute(hwnd, 35, ref bgr, sizeof(int));
        }

        [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
        [DllImport("user32.dll")] private static extern uint GetDpiForSystem();
        [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    }
}
