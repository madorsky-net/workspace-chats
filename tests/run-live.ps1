param(
    [switch]$Live,
    [switch]$Grouped,
    [string]$Node = 'node',
    [string]$Python = 'python',
    [string]$OutputDirectory = [IO.Path]::GetTempPath()
)
$ErrorActionPreference = 'Stop'
if (!$Live -or $env:CI) { throw 'Local only. Use -Live to send two prompts using your signed-in providers.' }
$code = (Get-Command code.cmd -ErrorAction Stop).Source
$exe = Join-Path (Split-Path (Split-Path $code -Parent) -Parent) 'Code.exe'
$codex = & $code --locate-extension openai.chatgpt
$claude = & $code --locate-extension anthropic.claude-code
if (!$codex -or !$claude) { throw 'Install and sign in to both official VS Code extensions.' }
$run = Join-Path $OutputDirectory ('workspace-chats-live-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path "$run/project" | Out-Null
if ($Grouped) { New-Item -ItemType File "$run/grouped" | Out-Null }
$vsix = Join-Path $run 'workspace-chats.vsix'
& $Python "$PSScriptRoot/../tools/package.py" $vsix
if ($LASTEXITCODE) { throw 'Packaging failed.' }
& $code --user-data-dir "$run/profile" --extensions-dir "$run/extensions" --install-extension $vsix --do-not-include-pack-dependencies
if ($LASTEXITCODE) { throw 'Isolated installation failed.' }
Write-Host "Disposable live project and results: $run"
& $Node "$PSScriptRoot/live/run.cjs" $run $exe $codex $claude
if ($LASTEXITCODE) { throw 'Live provider verification failed.' }
