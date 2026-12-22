using System.Runtime.InteropServices;
using System.Runtime.Versioning;

namespace Cheren.Host;

/// <summary>Clipboard text for the page's Paste command (the web API would ask for permission).</summary>
internal static class Clipboard
{
    /// <returns>The text, or null if the clipboard has none or this OS is not supported (the page falls back).</returns>
    public static string? ReadText() => OperatingSystem.IsWindows() ? Win.Read() : null;

    [SupportedOSPlatform("windows")]
    private static class Win
    {
        private const uint CF_UNICODETEXT = 13;

        public static string? Read()
        {
            for (int i = 0; i < 10; i++)
            {
                if (OpenClipboard(IntPtr.Zero)) break;
                if (i == 9) return null;
                Thread.Sleep(20);   // another app holds it
            }
            try
            {
                IntPtr h = GetClipboardData(CF_UNICODETEXT);
                if (h == IntPtr.Zero) return null;
                IntPtr p = GlobalLock(h);
                if (p == IntPtr.Zero) return null;
                try { return Marshal.PtrToStringUni(p); }
                finally { GlobalUnlock(h); }
            }
            finally { CloseClipboard(); }
        }

        [DllImport("user32.dll", SetLastError = true)] private static extern bool OpenClipboard(IntPtr owner);
        [DllImport("user32.dll")] private static extern bool CloseClipboard();
        [DllImport("user32.dll")] private static extern IntPtr GetClipboardData(uint format);
        [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr h);
        [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr h);
    }
}
