using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using Cheren.Host;

namespace Cheren.Services;

/// <summary>A compiler message parsed from dotnet build output.</summary>
internal sealed record BuildMessage(string File, int Line, int Column, string Severity, string Code, string Message);

/// <summary>
/// Builds and runs the user's project with the dotnet CLI. Output lines go to the page as "run.output"
/// events; compiler errors and warnings (NUI diagnostics included) are parsed for the problems panel.
/// One run at a time.
/// </summary>
internal sealed partial class Runner
{
    private readonly Bridge _bridge;
    private readonly object _lock = new();
    private Process? _process;
    private CancellationTokenSource? _cts;

    public Runner(Bridge bridge) => _bridge = bridge;

    public bool Busy { get { lock (_lock) return _process != null; } }

    /// <summary>"build" or "run". Returns when the process exits: (exit code, messages).</summary>
    public async Task<object> StartAsync(string projectPath, string verb)
    {
        if (verb is not ("build" or "run")) throw new IdeException("errors.badRequest", "verb must be build or run", verb);
        if (!File.Exists(projectPath)) throw new IdeException("errors.notFound", "Not found: " + projectPath, projectPath);

        var psi = new ProcessStartInfo(DotnetExe())
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = Path.GetDirectoryName(projectPath)!,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        psi.ArgumentList.Add(verb);
        if (verb == "build")
        {
            // dotnet build takes the project as an argument (only dotnet run has --project).
            psi.ArgumentList.Add(projectPath);
            psi.ArgumentList.Add("-nologo");
            psi.ArgumentList.Add("-clp:NoSummary");
        }
        else
        {
            psi.ArgumentList.Add("--project");
            psi.ArgumentList.Add(projectPath);
        }
        // A multi-target project (<TargetFrameworks>) needs one: dotnet run refuses otherwise.
        if (PickFramework(projectPath) is { } tfm)
        {
            psi.ArgumentList.Add("-f");
            psi.ArgumentList.Add(tfm);
        }
        psi.Environment["DOTNET_CLI_UI_LANGUAGE"] = "en";   // stable text for the parser
        psi.Environment["NELIAN_FORMS_DEBUG"] = "1";

        Process p;
        lock (_lock)
        {
            if (_process != null) throw new IdeException("errors.runBusy", "A build or run is already in progress");
            p = new Process { StartInfo = psi, EnableRaisingEvents = true };
            _process = p;
            _cts = new CancellationTokenSource();
        }

        var messages = new List<BuildMessage>();
        void OnLine(string? line, string stream)
        {
            if (line == null) return;
            _bridge.Emit("run.output", new { stream, line });
            if (Parse(line) is { } m)
                lock (messages)
                    if (!messages.Contains(m)) messages.Add(m);
        }

        try
        {
            _bridge.Emit("run.state", new { state = verb == "run" ? "running" : "building", project = projectPath });
            p.OutputDataReceived += (_, e) => OnLine(e.Data, "out");
            p.ErrorDataReceived += (_, e) => OnLine(e.Data, "err");
            if (!p.Start()) throw new IdeException("errors.dotnetMissing", "Could not start dotnet");
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            await p.WaitForExitAsync();
            p.WaitForExit();   // flush redirected output
            int code = p.ExitCode;
            _bridge.Emit("run.state", new { state = "idle", exitCode = code });
            lock (messages) return new { exitCode = code, messages = messages.ToList() };
        }
        catch (System.ComponentModel.Win32Exception)
        {
            throw new IdeException("errors.dotnetMissing", "The dotnet SDK was not found on PATH");
        }
        finally
        {
            lock (_lock)
            {
                _process = null;
                _cts?.Dispose();
                _cts = null;
            }
            p.Dispose();
        }
    }

    /// <summary>dotnet on PATH, else the machine-wide install (just installed by Setup: this process's PATH is older).</summary>
    internal static string DotnetExe()
    {
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            try
            {
                string f = Path.Combine(dir.Trim().Trim('"'), OperatingSystem.IsWindows() ? "dotnet.exe" : "dotnet");
                if (File.Exists(f)) return f;
            }
            catch { }
        }
        if (OperatingSystem.IsWindows())
        {
            string pf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "dotnet", "dotnet.exe");
            if (File.Exists(pf)) return pf;
        }
        return "dotnet";
    }

    public bool Stop()
    {
        lock (_lock)
        {
            if (_process == null) return false;
            try { _process.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
            return true;
        }
    }

    // path(line,col): error CS0103: message [project]
    [GeneratedRegex(@"^\s*(?<file>.+?)\((?<line>\d+),(?<col>\d+)(?:,\d+,\d+)?\):\s+(?<sev>error|warning|info)\s+(?<code>[A-Z]+\d+):\s+(?<msg>.*?)(?:\s+\[[^\]]+\])?\s*$")]
    private static partial Regex MessageRegex();

    // path : error NU1101: message [project]   (restore and MSBuild errors have no line)
    [GeneratedRegex(@"^\s*(?<file>[^:(]?:?[^:(]+?)\s+:\s+(?<sev>error|warning)\s+(?<code>[A-Z]+\d+):\s+(?<msg>.*?)(?:\s+\[[^\]]+\])?\s*$")]
    private static partial Regex FileMessageRegex();

    /// <summary>
    /// For a project with &lt;TargetFrameworks&gt;: the one for this OS (on Windows a "-windows" one first, elsewhere
    /// one without it), else the first. Null for a single-target project.
    /// </summary>
    internal static string? PickFramework(string projectPath)
    {
        string xml;
        try { xml = File.ReadAllText(projectPath); } catch (IOException) { return null; }
        var m = System.Text.RegularExpressions.Regex.Match(xml, @"<TargetFrameworks>\s*([^<]+?)\s*</TargetFrameworks>", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        if (!m.Success) return null;
        var list = m.Groups[1].Value.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Where(t => !t.StartsWith('$')).ToList();
        if (list.Count == 0) return null;
        bool win = OperatingSystem.IsWindows();
        return list.FirstOrDefault(t => t.Contains("-windows", StringComparison.OrdinalIgnoreCase) == win) ?? list[0];
    }

    internal static BuildMessage? Parse(string line)
    {
        var m = MessageRegex().Match(line);
        if (m.Success)
            return new BuildMessage(m.Groups["file"].Value.Trim(), int.Parse(m.Groups["line"].Value), int.Parse(m.Groups["col"].Value),
                m.Groups["sev"].Value, m.Groups["code"].Value, m.Groups["msg"].Value);
        m = FileMessageRegex().Match(line);
        if (!m.Success) return null;
        return new BuildMessage(m.Groups["file"].Value.Trim(), 1, 1, m.Groups["sev"].Value, m.Groups["code"].Value, m.Groups["msg"].Value);
    }
}
