using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;

namespace Cheren.Setup.Core
{
    /// <summary>Start menu / desktop shortcuts and the "Installed apps" entry (per user, HKCU).</summary>
    public static class Integration
    {
        public const string AppName = "Cheren's IDE";
        private const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\CherenIDE";

        public sealed record Options(bool DesktopShortcut, bool MenuShortcut);

        public static byte[] Resource(string name)
        {
            using var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name)
                ?? throw new InvalidOperationException($"Missing resource {name}");
            using var ms = new MemoryStream();
            s.CopyTo(ms);
            return ms.ToArray();
        }

        public static void Apply(string location, string version, Options o)
        {
            string exe = Path.Combine(location, Host.AppExe);
            if (o.DesktopShortcut) CreateShortcut(DesktopLink, exe, location);
            else TryDelete(DesktopLink);
            if (o.MenuShortcut) CreateShortcut(StartMenuLink, exe, location);
            else TryDelete(StartMenuLink);

            long sizeKb = 0;
            try { sizeKb = new DirectoryInfo(location).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length) / 1024; } catch { }

            using var key = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(UninstallKey);
            string setup = Path.Combine(location, Host.SetupExe);
            key.SetValue("DisplayName", AppName);
            key.SetValue("DisplayVersion", version);
            key.SetValue("Publisher", "Nelian");
            key.SetValue("DisplayIcon", exe + ",0");
            key.SetValue("InstallLocation", location);
            key.SetValue("UninstallString", $"\"{setup}\" --uninstall");
            key.SetValue("QuietUninstallString", $"\"{setup}\" --uninstall --quiet");
            key.SetValue("ModifyPath", $"\"{setup}\" --maintain");
            key.SetValue("URLInfoAbout", "https://github.com/" + Sources.Repo);
            key.SetValue("NoRepair", 1, Microsoft.Win32.RegistryValueKind.DWord);
            key.SetValue("EstimatedSize", (int)Math.Min(int.MaxValue, sizeKb), Microsoft.Win32.RegistryValueKind.DWord);
            key.SetValue("InstallDate", DateTime.Now.ToString("yyyyMMdd"));
        }

        /// <summary>After an update: shortcuts only where they exist (one the user deleted does not come back).</summary>
        public static void Refresh(string location, string version) =>
            Apply(location, version, new Options(File.Exists(DesktopLink), File.Exists(StartMenuLink)));

        public static void Remove(string location)
        {
            TryDelete(DesktopLink);
            TryDelete(StartMenuLink);
            try { Microsoft.Win32.Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false); } catch { }
        }

        private static void TryDelete(string file)
        {
            try { if (File.Exists(file)) File.Delete(file); } catch { }
        }

        private static string DesktopLink => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppName + ".lnk");
        private static string StartMenuLink => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppName + ".lnk");

        public static string? RegisteredLocation()
        {
            try
            {
                using var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(UninstallKey);
                return key?.GetValue("InstallLocation") as string;
            }
            catch { return null; }
        }

        private static void CreateShortcut(string linkPath, string target, string workDir)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(linkPath)!);
            var link = (IShellLinkW)new ShellLink();
            link.SetPath(target);
            link.SetWorkingDirectory(workDir);
            link.SetIconLocation(target, 0);
            link.SetDescription("Visual designer for Nelian.Forms");
            ((IPersistFile)link).Save(linkPath, true);
            Marshal.ReleaseComObject(link);
        }

        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        private class ShellLink { }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
        private interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch, IntPtr pfd, int fFlags);
            void GetIDList(out IntPtr ppidl);
            void SetIDList(IntPtr pidl);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cch);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cch);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cch);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
            void GetHotkey(out short pwHotkey);
            void SetHotkey(short wHotkey);
            void GetShowCmd(out int piShowCmd);
            void SetShowCmd(int iShowCmd);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cch, out int piIcon);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
            void Resolve(IntPtr hwnd, int fFlags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
        }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010b-0000-0000-C000-000000000046")]
        private interface IPersistFile
        {
            void GetClassID(out Guid pClassID);
            [PreserveSig] int IsDirty();
            void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
            void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
            void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
            void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
        }

    }
}
