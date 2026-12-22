using System.Diagnostics;
using System.Security.Cryptography;

namespace Cheren.Setup.Core
{
    /// <summary>Progress report: overall 0..1, a status line and an optional detail line.</summary>
    public readonly record struct Report(double Value, string Status, string? Detail = null);

    /// <summary>Install / update / repair / uninstall. UI free; reports through <see cref="IProgress{T}"/>.</summary>
    public sealed class Engine(IProgress<Report> progress)
    {
        private const string ManifestFile = "manifest.json";

        private void Report(double v, string key, string? detail = null) =>
            progress.Report(new Report(Math.Clamp(v, 0, 1), Strings.Get(key), detail));

        // ------------------------------------------------------------------ install / update

        /// <summary>
        /// Brings <paramref name="location"/> to the newest published Cheren. Only files whose SHA-1 differs are
        /// downloaded; files the new version no longer ships are removed.
        /// </summary>
        /// <param name="integration">Shortcut choices for a fresh install; null keeps what exists (update).</param>
        /// <param name="installSdk">Install the .NET 8 SDK first.</param>
        /// <param name="waitPid">Cheren process to wait for before touching files.</param>
        public async Task<string> InstallAsync(string location, Integration.Options? integration, bool installSdk, int? waitPid, bool force, CancellationToken ct)
        {
            string temp = Directory.CreateTempSubdirectory("cheren-setup-").FullName;
            double start = 0;
            try
            {
                if (installSdk && !Host.TestMode)
                {
                    await Dotnet.InstallSdkAsync(progress, 0.01, 0.45, ct);
                    start = 0.45;
                }

                Report(start + 0.01, "Step.Checking");
                var release = await Sources.GetLatestAsync(ct);
                var remote = release.Manifest;
                var local = Manifest.TryLoad(Path.Combine(location, ManifestFile));

                Report(start + 0.03, "Step.Comparing");
                var needed = await Task.Run(() => remote.Files.Where(f =>
                {
                    ct.ThrowIfCancellationRequested();
                    string target = Inside(location, f.Path);
                    return force || !File.Exists(target) || !Sha1(target).Equals(f.Sha1, StringComparison.OrdinalIgnoreCase);
                }).ToList(), ct);

                string staged = Path.Combine(temp, "files");
                if (needed.Count > 0)
                    await FetchAsync(release, needed, staged, start + 0.05, 0.8, ct);

                // From here on the install is changed; cancelling is no longer offered (the UI locks at 0.8).
                await WaitForAppAsync(location, waitPid, ct);
                ct.ThrowIfCancellationRequested();

                if (!Host.CanWrite(location)) throw new NoAccessException(location);
                Directory.CreateDirectory(location);
                CleanupOld(location);

                for (int i = 0; i < needed.Count; i++)
                {
                    var f = needed[i];
                    Report(0.82 + 0.12 * i / Math.Max(1, needed.Count), "Step.Copying", f.Path);
                    await ReplaceFileAsync(Inside(staged, f.Path), Inside(location, f.Path));
                }

                // Files the previous version had and this one no longer ships.
                if (local != null)
                {
                    var keep = new HashSet<string>(remote.Files.Select(f => f.Path), StringComparer.OrdinalIgnoreCase);
                    foreach (var old in local.Files.Where(f => !keep.Contains(f.Path)))
                    {
                        try { File.Delete(Inside(location, old.Path)); } catch { }
                        // and the folders that held only those files (a dropped language folder)
                        for (var dir = Path.GetDirectoryName(Inside(location, old.Path)); dir != null && dir.Length > location.Length; dir = Path.GetDirectoryName(dir))
                            try { if (!Directory.EnumerateFileSystemEntries(dir).Any()) Directory.Delete(dir); else break; } catch { break; }
                    }
                }

                Report(0.95, "Step.Shortcuts");
                await File.WriteAllTextAsync(Path.Combine(location, ManifestFile), release.Json, CancellationToken.None);
                if (!Host.TestMode)
                {
                    if (integration != null) Integration.Apply(location, remote.Version, integration);
                    else Integration.Refresh(location, remote.Version);
                }

                Report(1, needed.Count == 0 ? "Step.UpToDate" : "Step.Finishing");
                return remote.Version;
            }
            catch (HttpRequestException ex)
            {
                throw new InstallerException(Strings.Get("Err.Network", ex.Message));
            }
            finally
            {
                try { if (Directory.Exists(temp)) Directory.Delete(temp, true); } catch { }
            }
        }

        /// <summary>Downloads every needed file into <paramref name="dir"/> (four at a time), each checked against its SHA-1.</summary>
        private async Task FetchAsync(RemoteRelease release, List<ManifestFile> needed, string dir, double from, double to, CancellationToken ct)
        {
            long total = Math.Max(1, needed.Sum(f => Math.Max(f.Size, 1)));
            long done = 0;
            int count = 0;
            var sw = Stopwatch.StartNew();
            Report(from, "Step.Downloading");

            await Parallel.ForEachAsync(needed, new ParallelOptions { MaxDegreeOfParallelism = 4, CancellationToken = ct }, async (f, token) =>
            {
                string dest = Inside(dir, f.Path);
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                for (int attempt = 1; ; attempt++)
                {
                    try
                    {
                        using (var res = await Sources.Http.GetAsync(Sources.FileUrl(release.BaseUrl, f.Path), HttpCompletionOption.ResponseHeadersRead, token))
                        {
                            res.EnsureSuccessStatusCode();
                            await using var input = await res.Content.ReadAsStreamAsync(token);
                            await using var output = new FileStream(dest, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16, true);
                            await input.CopyToAsync(output, token);
                        }
                        if (!Sha1(dest).Equals(f.Sha1, StringComparison.OrdinalIgnoreCase))
                            throw new InstallerException(Strings.Get("Err.Hash", f.Path));
                        break;
                    }
                    catch (Exception) when (attempt < 3 && !token.IsCancellationRequested)
                    {
                        await Task.Delay(500 * attempt, token);
                    }
                }

                long now = Interlocked.Add(ref done, Math.Max(f.Size, 1));
                int n = Interlocked.Increment(ref count);
                lock (sw)
                {
                    if (sw.ElapsedMilliseconds > 100 || n == needed.Count)
                    {
                        sw.Restart();
                        progress.Report(new Report(from + (to - from) * now / total, Strings.Get("Step.Downloading"),
                            Strings.Get("Files", n, needed.Count) + "  ·  " + Strings.Get("Bytes", Size(now), Size(total))));
                    }
                }
            });
        }

        /// <summary>Waits for Cheren (the process that started us, or any copy running from this folder).</summary>
        private async Task WaitForAppAsync(string location, int? pid, CancellationToken ct)
        {
            var deadline = DateTime.UtcNow.AddSeconds(60);
            if (pid is int id)
            {
                try
                {
                    using var p = Process.GetProcessById(id);
                    Report(0.80, "Step.WaitingApp");
                    using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    cts.CancelAfter(TimeSpan.FromSeconds(60));
                    await p.WaitForExitAsync(cts.Token);
                }
                catch (ArgumentException) { }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested) { }
            }
            while (true)
            {
                var running = Host.RunningApps(location);
                if (running.Count == 0) return;
                foreach (var p in running) p.Dispose();
                if (DateTime.UtcNow > deadline) throw new InstallerException(Strings.Get("Err.Running"));
                Report(0.80, "Step.WaitingApp");
                await Task.Delay(500, ct);
            }
        }

        /// <summary><paramref name="dir"/>/<paramref name="relative"/>, refusing anything that would land outside it (the manifest is downloaded).</summary>
        private static string Inside(string dir, string relative)
        {
            string root = Path.GetFullPath(dir).TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
            string full = Path.GetFullPath(Path.Combine(root, relative));
            if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                throw new InstallerException(Strings.Get("Err.Hash", relative));
            return full;
        }

        /// <summary>Replaces a file, coping with briefly locked files and with this Setup replacing itself.</summary>
        private static async Task ReplaceFileAsync(string src, string dst)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(dst)!);
            string staged = dst + ".new";
            for (int attempt = 0; ; attempt++)
            {
                try
                {
                    File.Copy(src, staged, true);
                    try { File.Move(staged, dst, true); }
                    catch (Exception e) when ((e is IOException || e is UnauthorizedAccessException) && File.Exists(dst))
                    {
                        // A running file can still be renamed on Windows; the leftover goes next time.
                        string old = dst + ".old";
                        if (File.Exists(old)) File.Delete(old);
                        File.Move(dst, old);
                        File.Move(staged, dst);
                    }
                    return;
                }
                catch (Exception ex) when ((ex is IOException || ex is UnauthorizedAccessException) && attempt < 20)
                {
                    await Task.Delay(250);
                }
                catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
                {
                    try { File.Delete(staged); } catch { }
                    throw new InstallerException(Strings.Get("Err.Locked", Path.GetFileName(dst)));
                }
            }
        }

        private static void CleanupOld(string dir)
        {
            try
            {
                foreach (var f in Directory.EnumerateFiles(dir, "*.old", SearchOption.AllDirectories)) try { File.Delete(f); } catch { }
                foreach (var f in Directory.EnumerateFiles(dir, "*.new", SearchOption.AllDirectories)) try { File.Delete(f); } catch { }
            }
            catch { }
        }

        /// <summary>One download with progress (the .NET SDK installer).</summary>
        public static async Task DownloadAsync(string url, string dest, IProgress<Report> progress, string statusKey, double from, double to, CancellationToken ct)
        {
            progress.Report(new Report(from, Strings.Get(statusKey)));
            using var res = await Sources.Http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, ct);
            res.EnsureSuccessStatusCode();
            long total = res.Content.Headers.ContentLength ?? -1;
            await using var input = await res.Content.ReadAsStreamAsync(ct);
            await using var output = new FileStream(dest, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16, true);
            var buffer = new byte[1 << 16];
            long read = 0;
            var sw = Stopwatch.StartNew();
            using var idle = CancellationTokenSource.CreateLinkedTokenSource(ct);
            while (true)
            {
                idle.CancelAfter(TimeSpan.FromSeconds(60));
                int n;
                try { n = await input.ReadAsync(buffer, idle.Token); }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested) { throw new HttpRequestException("timeout"); }
                if (n == 0) break;
                await output.WriteAsync(buffer.AsMemory(0, n), ct);
                read += n;
                if (sw.ElapsedMilliseconds > 100)
                {
                    sw.Restart();
                    double frac = total > 0 ? (double)read / total : 0.5;
                    progress.Report(new Report(from + (to - from) * frac, Strings.Get(statusKey), total > 0 ? Strings.Get("Bytes", Size(read), Size(total)) : Size(read)));
                }
            }
        }

        private static string Size(long bytes) => bytes >= 1 << 20 ? $"{bytes / 1048576.0:0.0} MB" : $"{bytes / 1024.0:0} KB";

        public static string Sha1(string file)
        {
            using var s = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            return Convert.ToHexString(SHA1.HashData(s));
        }

        // ------------------------------------------------------------------ uninstall

        public async Task UninstallAsync(string location, bool removeData, CancellationToken ct)
        {
            await WaitForAppAsync(location, null, ct);
            if (!Host.CanWrite(location)) throw new NoAccessException(location);

            Report(0.1, "Step.Removing");
            if (!Host.TestMode) Integration.Remove(location);

            string? self = Environment.ProcessPath;
            bool selfInside = self != null && Path.GetFullPath(self).StartsWith(Path.GetFullPath(location) + "\\", StringComparison.OrdinalIgnoreCase);

            await Task.Run(() =>
            {
                var all = Directory.Exists(location) ? Directory.GetFiles(location, "*", SearchOption.AllDirectories) : Array.Empty<string>();
                for (int i = 0; i < all.Length; i++)
                {
                    if (selfInside && string.Equals(all[i], self, StringComparison.OrdinalIgnoreCase)) continue;
                    try { File.Delete(all[i]); } catch { }
                    if (i % 20 == 0)
                        progress.Report(new Report(0.1 + 0.6 * i / Math.Max(1, all.Length), Strings.Get("Step.Removing"), Path.GetFileName(all[i])));
                }
                if (removeData && Directory.Exists(Host.DataDir))
                {
                    progress.Report(new Report(0.75, Strings.Get("Step.Removing"), Host.DataDir));
                    try { Directory.Delete(Host.DataDir, true); } catch { }
                }
                if (selfInside) ScheduleCleanup(location);
                else try { Directory.Delete(location, true); } catch { }
            }, CancellationToken.None);

            Report(1, "Step.Finishing");
        }

        /// <summary>A running exe cannot delete itself; cmd removes the folder after we exit.</summary>
        private static void ScheduleCleanup(string location)
        {
            Process.Start(new ProcessStartInfo("cmd.exe")
            {
                Arguments = $"/c ping 127.0.0.1 -n 4 >nul & rmdir /s /q \"{location}\"",
                CreateNoWindow = true,
                UseShellExecute = false,
                WorkingDirectory = Path.GetTempPath(),
            });
        }
    }

    /// <summary>The target folder needs more rights than this process has.</summary>
    public sealed class NoAccessException(string dir) : Exception(Strings.Get("Err.NoAccess", dir))
    {
        public string Directory { get; } = dir;
    }
}
