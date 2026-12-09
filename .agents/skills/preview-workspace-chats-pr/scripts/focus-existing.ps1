param([Parameter(Mandatory)][string]$ProfileDir)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
$windows = [Windows.Automation.AutomationElement]::RootElement.FindAll(
  [Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition)
foreach ($window in $windows) {
  if ($window.Current.Name -notmatch 'Workspace Chats PR preview\s*[-—]\s*project$') { continue }
  $proc = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $window.Current.ProcessId)
  if ($proc.Name -ne 'Code.exe' -or !$proc.CommandLine -or
      $proc.CommandLine.Replace('/','\').IndexOf($ProfileDir, [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
  Add-Type -Name ReviewWindow -Namespace WorkspaceChats -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool SetForegroundWindow(System.IntPtr hWnd);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool ShowWindowAsync(System.IntPtr hWnd, int command);
"@
  $handle = [IntPtr]$window.Current.NativeWindowHandle
  [void][WorkspaceChats.ReviewWindow]::ShowWindowAsync($handle, 9)
  [void][WorkspaceChats.ReviewWindow]::SetForegroundWindow($handle)
  exit 0
}
exit 2