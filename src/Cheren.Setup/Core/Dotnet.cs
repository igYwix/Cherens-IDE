using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;

namespace Cheren.Setup.Core
{
    /// <summary>
    /// Cheren needs a .NET SDK (8 or newer) to build and run projects, and the .NET 8 runtime to run itself
    /// (and the net8.0 apps it creates). When either is missing, Setup installs the .NET 8 SDK with
    /// Microsoft's own installer (signature checked), which asks for administrator permission itself.
    /// </summary>
    public static class Dotnet
    {
        /// <summary>Microsoft's evergreen link to the newest .NET 8 SDK installer.</summary>
        private const string SdkInstallerUrl = "https://aka.ms/dotnet/8.0/dotnet-sdk-win-x64.exe";

        public sealed record Status(bool HasSdk, bool HasRuntime8, string? Sdks)
        {
            public bool Ready => HasSdk && HasRuntime8;
        }

        /// <summary>dotnet.exe: on PATH, else the default machine-wide folder.</summary>
        public static string? Exe()
        {
            foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries))
            {
                try
                {
                    string f = Path.Combine(dir.Trim().Trim('"'), "dotnet.exe");
                    if (File.Exists(f)) return f;
                }
                catch { }
            }
            string pf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "dotnet", "dotnet.exe");
            return File.Exists(pf) ? pf : null;
        }

        public static Status Check()
        {
            string? exe = Exe();
            if (exe == null) return new Status(false, false, null);
            string sdks = Run(exe, "--list-sdks");
            string runtimes = Run(exe, "--list-runtimes");
            bool hasSdk = sdks.Split('\n').Any(l => int.TryParse(l.Trim().Split('.')[0], out int major) && major >= 8);
            bool hasRt = runtimes.Split('\n').Any(l => l.TrimStart().StartsWith("Microsoft.NETCore.App 8.", StringComparison.Ordinal));
            string list = string.Join(", ", sdks.Split('\n').Select(l => l.Trim().Split(' ')[0]).Where(s => s.Length > 0));
            return new Status(hasSdk, hasRt, list.Length > 0 ? list : null);
        }

        private static string Run(string exe, string args)
        {
            try
            {
                var psi = new ProcessStartInfo(exe, args) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
                psi.Environment["DOTNET_CLI_UI_LANGUAGE"] = "en";
                using var p = Process.Start(psi)!;
                string o = p.StandardOutput.ReadToEnd();
                p.WaitForExit(20_000);
                return o;
            }
            catch { return ""; }
        }

        /// <summary>Downloads, verifies and runs Microsoft's .NET 8 SDK installer; then refreshes this process's PATH.</summary>
        public static async Task InstallSdkAsync(IProgress<Report> progress, double from, double to, CancellationToken ct)
        {
            string temp = Directory.CreateTempSubdirectory("cheren-dotnet-").FullName;
            string file = Path.Combine(temp, "dotnet-sdk-8-win-x64.exe");
            try
            {
                await Engine.DownloadAsync(SdkInstallerUrl, file, progress, "Step.SdkDownloading", from, from + (to - from) * 0.7, ct);

                progress.Report(new Report(from + (to - from) * 0.72, Strings.Get("Step.SdkVerifying")));
                if (!IsSignedByMicrosoft(file))
                    throw new InstallerException(Strings.Get("Err.SdkSignature"));

                progress.Report(new Report(from + (to - from) * 0.75, Strings.Get("Step.SdkInstalling"), Strings.Get("Step.SdkInstallingDetail")));
                using var p = Process.Start(new ProcessStartInfo(file) { UseShellExecute = true, Arguments = "/install /passive /norestart" })
                    ?? throw new InstallerException(Strings.Get("Err.SdkFailed", "start"));
                await p.WaitForExitAsync(ct);
                // 3010 / 1641: installed, a restart is wanted. 1602: the user said no to UAC or cancelled.
                if (p.ExitCode == 1602 || p.ExitCode == 1223)
                    throw new InstallerException(Strings.Get("Err.SdkCanceled"));
                if (p.ExitCode is not (0 or 3010 or 1641))
                    throw new InstallerException(Strings.Get("Err.SdkFailed", p.ExitCode));

                RefreshPath();
                if (!Check().Ready)
                    throw new InstallerException(Strings.Get("Err.SdkFailed", "not found after install"));
            }
            finally
            {
                try { Directory.Delete(temp, true); } catch { }
            }
        }

        /// <summary>The installer adds dotnet to the machine PATH; Cheren started from here must see it too.</summary>
        private static void RefreshPath()
        {
            string machine = Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.Machine) ?? "";
            string user = Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.User) ?? "";
            Environment.SetEnvironmentVariable("PATH", machine + ";" + user);
        }

        // ------------------------------------------------------------------ Authenticode

        /// <summary>A valid Authenticode signature (WinVerifyTrust) whose signer is Microsoft Corporation.</summary>
        public static bool IsSignedByMicrosoft(string file)
        {
            if (VerifyTrust(file) != 0) return false;
            try
            {
#pragma warning disable SYSLIB0057
                using var cert = new X509Certificate2(X509Certificate.CreateFromSignedFile(file));
#pragma warning restore SYSLIB0057
                return cert.Subject.Contains("O=Microsoft Corporation", StringComparison.Ordinal);
            }
            catch { return false; }
        }

        private static int VerifyTrust(string file)
        {
            var fileInfo = new WINTRUST_FILE_INFO { cbStruct = (uint)Marshal.SizeOf<WINTRUST_FILE_INFO>(), pcwszFilePath = file };
            IntPtr pFile = Marshal.AllocHGlobal(Marshal.SizeOf<WINTRUST_FILE_INFO>());
            Marshal.StructureToPtr(fileInfo, pFile, false);
            var data = new WINTRUST_DATA
            {
                cbStruct = (uint)Marshal.SizeOf<WINTRUST_DATA>(),
                dwUIChoice = 2,            // WTD_UI_NONE
                fdwRevocationChecks = 0,   // WTD_REVOKE_NONE
                dwUnionChoice = 1,         // WTD_CHOICE_FILE
                pFile = pFile,
                dwStateAction = 0,
                dwProvFlags = 0,
            };
            try
            {
                var action = new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE"); // WINTRUST_ACTION_GENERIC_VERIFY_V2
                return WinVerifyTrust(IntPtr.Zero, ref action, ref data);
            }
            finally
            {
                Marshal.DestroyStructure<WINTRUST_FILE_INFO>(pFile);
                Marshal.FreeHGlobal(pFile);
            }
        }

        [DllImport("wintrust.dll", CharSet = CharSet.Unicode)]
        private static extern int WinVerifyTrust(IntPtr hwnd, ref Guid action, ref WINTRUST_DATA data);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct WINTRUST_FILE_INFO
        {
            public uint cbStruct;
            [MarshalAs(UnmanagedType.LPWStr)] public string pcwszFilePath;
            public IntPtr hFile;
            public IntPtr pgKnownSubject;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct WINTRUST_DATA
        {
            public uint cbStruct;
            public IntPtr pPolicyCallbackData;
            public IntPtr pSIPClientData;
            public uint dwUIChoice;
            public uint fdwRevocationChecks;
            public uint dwUnionChoice;
            public IntPtr pFile;
            public uint dwStateAction;
            public IntPtr hWVTStateData;
            public IntPtr pwszURLReference;
            public uint dwProvFlags;
            public uint dwUIContext;
            public IntPtr pSignatureSettings;
        }
    }
}
