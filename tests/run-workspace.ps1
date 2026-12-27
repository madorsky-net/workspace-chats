param(
    [string]$Node = 'node',
    [string]$Python = 'python',
    [string]$OutputDirectory = [IO.Path]::GetTempPath(),
    [string]$PackagePath,
    [switch]$MigrationOnly,
    [switch]$StartupOnly
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$code = $env:WORKSPACE_CHATS_CODE_CLI
$exe = $env:WORKSPACE_CHATS_CODE_EXE
if (!$code -and !$exe) {
    $code = (Get-Command code.cmd -ErrorAction Stop).Source
    $exe = Join-Path (Split-Path (Split-Path $code -Parent) -Parent) 'Code.exe'
}
if (!$code -or !$exe) { throw 'Specify both the VS Code CLI and executable.' }
if ($env:OS -ne 'Windows_NT' -and $Python -eq 'python') { $Python = 'python3' }
$official = & $code --locate-extension openai.chatgpt
if ($LASTEXITCODE -or !$official -or !(Test-Path -LiteralPath $exe)) {
    throw 'Install VS Code and the official OpenAI Codex extension, then put the code CLI on PATH.'
}
# VS Code puts its IPC socket under the profile. macOS limits its path to 103 bytes.
if ($IsMacOS -and !$PSBoundParameters.ContainsKey('OutputDirectory')) {
    $run = Join-Path '/private/tmp' ('wc-' + [guid]::NewGuid().ToString('N'))
} else {
    $run = Join-Path $OutputDirectory ('workspace-chats-' + [guid]::NewGuid())
}
New-Item -ItemType Directory -Path $run | Out-Null
$version = (Get-Content -Raw (Join-Path $repo 'package.json') | ConvertFrom-Json).version
$vsix = Join-Path $run "workspace-chats-$version.vsix"
Push-Location $repo
try {
    & $Node --test tests/unit.cjs tests/writer.cjs
    if ($LASTEXITCODE) { throw 'Unit or writer-lock checks failed.' }
    if ($PackagePath) {
        $vsix = (Resolve-Path -LiteralPath $PackagePath).Path
    } else {
        & $Python tools/package.py $vsix
        if ($LASTEXITCODE) { throw 'Packaging failed.' }
    }
    $scenario = if ($StartupOnly) { 'startup' } else { 'default' }
    $fixture = & $Node tests/fixture.cjs $run $official $scenario
    if ($LASTEXITCODE) { throw 'Could not create the test workspace.' }
    Write-Host "Disposable workspace and test receipt: $fixture"
    & $code --user-data-dir "$fixture/vscode" --extensions-dir "$fixture/extensions" --install-extension $vsix --do-not-include-pack-dependencies
    if ($LASTEXITCODE) { throw 'Isolated installation failed.' }
    if ($StartupOnly) {
        & $Node tests/launch.cjs $exe "$fixture/fixture.json" startup-seed
        if ($LASTEXITCODE) { throw 'Could not save the four chat editors.' }
        & $Node tests/launch.cjs $exe "$fixture/fixture.json" startup-check
    } elseif ($MigrationOnly) {
        & $Node tests/launch.cjs $exe "$fixture/fixture.json" migration-seed
        if ($LASTEXITCODE) { throw 'Could not seed the disposable legacy profile.' }
        $store = Join-Path $fixture 'vscode/User/workspaceStorage'
        foreach ($expected in 'ready', 'copied', 'nothing to copy') {
            [string[]]$arguments = @()
            if ($expected -ne 'ready') { $arguments += '--apply' }
            $result = & $Python tools/migrate_local_install.py $store @arguments
            if ($LASTEXITCODE -or "$result" -notmatch " $expected$") { throw "Expected migration result '$expected', got '$result'." }
            Write-Host $result
        }
        & $Node tests/launch.cjs $exe "$fixture/fixture.json" migration-check
    } else {
        & $Node tests/launch.cjs $exe "$fixture/fixture.json"
    }
    if ($LASTEXITCODE) { throw 'Packaged VS Code checks failed.' }
} finally { Pop-Location }
