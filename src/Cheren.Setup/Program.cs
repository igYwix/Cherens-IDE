using Avalonia;
using Cheren.Setup.Core;

[assembly: System.Runtime.Versioning.SupportedOSPlatform("windows")]

namespace Cheren.Setup
{
    public enum Mode { Auto, Install, Maintain, Update, Uninstall }

    /// <summary>
    /// Command line:
    ///   (none)                       install, or the maintenance page when Cheren is already installed
    ///   --update --dir D [--wait PID] [--no-launch]
    ///                                update D (Cheren starts this when a new version is out), then start Cheren again
    ///   --maintain [--dir D]         update / repair / uninstall page
    ///   --uninstall [--dir D] [--quiet]
    ///   --install --dir D [--desktop] [--menu] [--sdk]
    ///                                install without the first page (used after elevation)
    /// </summary>
    public sealed class Options
    {
        public Mode Mode { get; set; } = Mode.Auto;
        public string? Dir { get; set; }
        public int? WaitPid { get; set; }
        public bool NoLaunch { get; set; }
        public bool Quiet { get; set; }
        public bool Desktop { get; set; }
        public bool Menu { get; set; }
        public bool Sdk { get; set; }
        public bool Elevated { get; set; }

        public static Options Parse(string[] args)
        {
            var o = new Options();
            for (int i = 0; i < args.Length; i++)
            {
                string? Next() => i + 1 < args.Length ? args[++i] : null;
                switch (args[i].ToLowerInvariant())
                {
                    case "--update": o.Mode = Mode.Update; break;
                    case "--maintain": o.Mode = Mode.Maintain; break;
                    case "--uninstall": o.Mode = Mode.Uninstall; break;
                    case "--install": o.Mode = Mode.Install; break;
                    case "--dir": o.Dir = Next(); break;
                    case "--wait": if (int.TryParse(Next(), out int pid)) o.WaitPid = pid; break;
                    case "--no-launch": o.NoLaunch = true; break;
                    case "--quiet": o.Quiet = true; break;
                    case "--desktop": o.Desktop = true; break;
                    case "--menu": o.Menu = true; break;
                    case "--sdk": o.Sdk = true; break;
                    case "--elevated": o.Elevated = true; break;
                }
            }
            return o;
        }

        /// <summary>The install this copy of Setup sits in (CherenSetup.exe inside the Cheren folder), if any.</summary>
        public static string? OwnLocation()
        {
            string? self = Environment.ProcessPath;
            if (self == null) return null;
            string dir = Host.NormalizeLocation(Path.GetDirectoryName(self)!);
            return Host.IsInstalled(dir) ? dir : null;
        }
    }

    internal static class Program
    {
        public static Options Options { get; private set; } = new();

        [STAThread]
        public static int Main(string[] args)
        {
            Options = Options.Parse(args);
            BuildAvaloniaApp().StartWithClassicDesktopLifetime(args);
            return 0;
        }

        public static AppBuilder BuildAvaloniaApp() =>
            AppBuilder.Configure<App>().UsePlatformDetect().LogToTrace();
    }
}
