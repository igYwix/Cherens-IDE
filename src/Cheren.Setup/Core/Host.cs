using System.Diagnostics;

namespace Cheren.Setup.Core
{
    /// <summary>Platform facts and default locations (Windows). Nothing here needs administrator rights.</summary>
    public static class Host
    {
        /// <summary>The platform folder on the updates branch. Only an x64 build is published; ARM runs it emulated.</summary>
        public const string Rid = "win-x64";

        public const string AppExe = "Cheren.exe";
        public const string SetupExe = "CherenSetup.exe";

        /// <summary>Cheren's settings (recent folders, layout); %AppData%\Cheren.</summary>
        public static string DataDir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Cheren");

        /// <summary>%LocalAppData%\Programs\Cheren (per user, no admin rights).</summary>
        public static string DefaultLocation =>
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Cheren");

        public static string NormalizeLocation(string path) =>
            Path.GetFullPath(path.Trim().Trim('"')).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);

        public static bool IsInstalled(string location) =>
            File.Exists(Path.Combine(location, AppExe)) && File.Exists(Path.Combine(location, "manifest.json"));

        /// <summary>An existing installation: the registered one, else the default folder.</summary>
        public static string? FindExisting()
        {
            var candidates = new List<string>();
            if (Integration.RegisteredLocation() is string reg) candidates.Add(reg);
            candidates.Add(DefaultLocation);
            return candidates.FirstOrDefault(IsInstalled);
        }

        /// <summary>Tries to create a file in <paramref name="dir"/> (or its nearest existing parent).</summary>
        public static bool CanWrite(string dir)
        {
            try
            {
                string probeDir = dir;
                while (!Directory.Exists(probeDir))
                {
                    string? parent = Path.GetDirectoryName(probeDir);
                    if (parent == null || parent == probeDir) return false;
                    probeDir = parent;
                }
                string probe = Path.Combine(probeDir, $".cheren-write-{Environment.ProcessId}");
                File.WriteAllText(probe, "");
                File.Delete(probe);
                return true;
            }
            catch { return false; }
        }

        public static bool IsElevated
        {
            get
            {
                using var id = System.Security.Principal.WindowsIdentity.GetCurrent();
                return new System.Security.Principal.WindowsPrincipal(id).IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
            }
        }

        /// <summary>Re-launches Setup with administrator rights (UAC). False if the user declined.</summary>
        public static bool RelaunchElevated(IEnumerable<string> args)
        {
            if (Environment.ProcessPath is not string exe) return false;
            try
            {
                Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true, Verb = "runas", Arguments = string.Join(' ', args.Select(Quote)) });
                return true;
            }
            catch { return false; }
        }

        public static string Quote(string a) =>
            a.Length > 0 && !a.Any(c => char.IsWhiteSpace(c) || c == '"') ? a : "\"" + a.Replace("\"", "\\\"") + "\"";

        /// <summary>Starts the installed Cheren, as the normal user when Setup runs elevated.</summary>
        public static void StartApp(string location)
        {
            string exe = Path.Combine(location, AppExe);
            if (IsElevated)
                Process.Start(new ProcessStartInfo("explorer.exe") { ArgumentList = { exe }, UseShellExecute = false });
            else
                Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true, WorkingDirectory = location });
        }

        /// <summary>Cheren processes running from <paramref name="location"/>.</summary>
        public static List<Process> RunningApps(string location)
        {
            string exe = Path.GetFullPath(Path.Combine(location, AppExe));
            var list = new List<Process>();
            foreach (var p in Process.GetProcessesByName("Cheren"))
            {
                try
                {
                    string? path = p.MainModule?.FileName;
                    if (path != null && string.Equals(Path.GetFullPath(path), exe, StringComparison.OrdinalIgnoreCase))
                    {
                        list.Add(p);
                        continue;
                    }
                }
                catch { }
                p.Dispose();
            }
            return list;
        }

        /// <summary>Test switch: no shortcuts, no Apps entry, no SDK installer (CHEREN_SETUP_TEST=1).</summary>
        public static bool TestMode => Environment.GetEnvironmentVariable("CHEREN_SETUP_TEST") == "1";
    }
}
