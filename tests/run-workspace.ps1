param(
    [string]$Node = 'node',
    [string]$Python = 'python',
    [string]$OutputDirectory = [IO.Path]::GetTempPath(),
    [string]$PackagePath
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$code = (Get-Command code.cmd -ErrorAction Stop).Source
$exe = Join-Path (Split-Path (Split-Path $code -Parent) -Parent) 'Code.exe'
$official = & $code --locate-extension openai.chatgpt
if ($LASTEXITCODE -or !$official -or !(Test-Path -LiteralPath $exe)) {
    throw 'Install VS Code and the official OpenAI Codex extension, then put the code CLI on PATH.'
}
$run = Join-Path $OutputDirectory ('workspace-chats-' + [guid]::NewGuid())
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
    $fixture = & $Node tests/fixture.cjs $run $official
    if ($LASTEXITCODE) { throw 'Could not create the test workspace.' }
    Write-Host "Disposable workspace and test receipt: $fixture"
    & $code --user-data-dir "$fixture/vscode" --extensions-dir "$fixture/extensions" --install-extension $vsix --do-not-include-pack-dependencies
    if ($LASTEXITCODE) { throw 'Isolated installation failed.' }
    & $Node tests/launch.cjs $exe "$fixture/fixture.json"
    if ($LASTEXITCODE) { throw 'Packaged VS Code checks failed.' }
} finally { Pop-Location }
