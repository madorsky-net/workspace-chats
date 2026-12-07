'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const [codeExe, fixtureFile] = process.argv.slice(2);
const fixture = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(VSCODE_|ELECTRON_RUN_AS_NODE$)/i.test(key)));
env.CODEX_HOME = fixture.home;
env.WORKSPACE_CHATS_TEST_FIXTURE = path.resolve(fixtureFile);
const child = spawn(codeExe, [
  '--user-data-dir', path.join(fixture.dir, 'vscode'), '--extensions-dir', path.join(fixture.dir, 'extensions'),
  '--extensionDevelopmentPath', fixture.official, '--extensionTestsPath', path.join(__dirname, 'host.cjs'),
  '--folder-uri', pathToFileURL(fixture.folders[0]).href, '--skip-welcome', '--skip-release-notes',
  '--disable-workspace-trust', '--hidden-window', '--disable-gpu', '--in-process-gpu',
], { env, cwd: fixture.dir, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
const timer = setTimeout(() => { child.kill(); console.error('Isolated test host timed out.'); process.exitCode = 1; }, 150000);
child.on('error', (e) => { clearTimeout(timer); console.error(e.message); process.exitCode = 1; });
child.on('exit', (code) => {
  clearTimeout(timer);
  const result = path.join(fixture.dir, 'host-result.json');
  if (!fs.existsSync(result)) { console.error('VS Code exited without the test receipt.'); process.exitCode = 1; return; }
  const report = JSON.parse(fs.readFileSync(result, 'utf8'));
  console.log(JSON.stringify(report, null, 2));
  if (code || !report.passed) process.exitCode = 1;
});
