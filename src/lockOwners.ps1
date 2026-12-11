# Inspect only the writer-lock files supplied by the sidebar. Restart Manager's
# resource query identifies holders without releasing locks or stopping apps.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using FILETIME = System.Runtime.InteropServices.ComTypes.FILETIME;
using System.Text;

public static class ChatLockOwners {
    [StructLayout(LayoutKind.Sequential)]
    public struct Identity { public int pid; public FILETIME start; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Info {
        public Identity process;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string app;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string service;
        public uint type, status, session;
        [MarshalAs(UnmanagedType.Bool)] public bool restartable;
    }

    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmStartSession(out uint session, uint flags, StringBuilder key);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmRegisterResources(uint session, uint count, string[] files, uint apps, IntPtr processes, uint services, IntPtr names);
    [DllImport("rstrtmgr.dll")]
    static extern int RmGetList(uint session, out uint needed, ref uint count, [In, Out] Info[] entries, ref uint reason);
    [DllImport("rstrtmgr.dll")]
    static extern int RmEndSession(uint session);

    public static int SoleHolder(string file) {
        uint session;
        if (RmStartSession(out session, 0, new StringBuilder(33)) != 0) return 0;
        try {
            if (RmRegisterResources(session, 1, new string[]{file}, 0, IntPtr.Zero, 0, IntPtr.Zero) != 0) return 0;
            uint needed, count = 1, reason = 0;
            var entries = new Info[1];
            if (RmGetList(session, out needed, ref count, entries, ref reason) != 0 || count != 1) return 0;
            var identity = entries[0].process;
            long start = ((long)identity.start.dwHighDateTime << 32) | (uint)identity.start.dwLowDateTime;
            using (var process = System.Diagnostics.Process.GetProcessById(identity.pid))
                return process.StartTime.ToFileTimeUtc() == start ? identity.pid : 0;
        } finally { RmEndSession(session); }
    }
}
'@

function Get-WriterOwner($holder, $hostPid) {
    if (!$holder) { return }
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$holder" -Property Name,ProcessId,ParentProcessId,CreationDate
    $leaf = $process
    if (!$leaf) { return }
    $startedAt = ([DateTimeOffset]$leaf.CreationDate).ToUnixTimeSeconds()
    $recognized = $false
    while ($process) {
        if ($process.ProcessId -eq $hostPid) { return @{ pid = $holder; name = $leaf.Name; local = $true; startedAt = $startedAt } }
        # The official extension spawns its server in the extension host. An
        # editor host, terminal or desktop app above a different writer identifies
        # another client. Don't infer ownership from an inaccessible ancestry.
        if ($process.ProcessId -ne $holder -and $process.Name -match '^(Code( - Insiders)?|Codex|ChatGPT|WindowsTerminal|pwsh|powershell|cmd|explorer)\.exe$') {
            $recognized = $true
        }
        $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($process.ParentProcessId)" -Property Name,ProcessId,ParentProcessId,CreationDate
        if (!$parent -or $parent.CreationDate -gt $process.CreationDate -or $parent.ProcessId -eq $process.ProcessId) { break }
        $process = $parent
    }
    if ($recognized) { return @{ pid = $holder; name = $leaf.Name; startedAt = $startedAt } }
}

[Console]::WriteLine('ready')
while ($null -ne ($line = [Console]::ReadLine())) {
    $owners = @{}
    try {
        $request = $line | ConvertFrom-Json
        $byPid = @{}
        foreach ($id in $request.ids) {
            if ($id -notmatch '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') { continue }
            $file = [IO.Path]::Combine($request.directory, "$id.lock")
            try {
                $holder = [ChatLockOwners]::SoleHolder($file)
                if (!$holder) { continue }
                if (!$byPid.ContainsKey($holder)) { $byPid[$holder] = Get-WriterOwner $holder $request.hostPid }
                if ($byPid[$holder]) { $owners[$id] = $byPid[$holder] }
            } catch { continue }
        }
    } catch { }
    [Console]::WriteLine((ConvertTo-Json -Compress -InputObject $owners))
}
