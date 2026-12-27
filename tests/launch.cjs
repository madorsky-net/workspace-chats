'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const [codeExe, fixtureFile, phase] = process.argv.slice(2);
const fixture = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(VSCODE_|ELECTRON_RUN_AS_NODE$)/i.test(key)));
env.CODEX_HOME = fixture.home;
env.WORKSPACE_CHATS_TEST_FIXTURE = path.resolve(fixtureFile);
async function run() {
  if (path.resolve(fixture.home) !== path.resolve(fixture.dir, 'codex-home')) throw new Error('Expected an isolated Codex home');
  if (phase) {
    if (['migration-seed', 'migration-check'].includes(phase)) env.WORKSPACE_CHATS_MIGRATION = phase;
    else if (['startup-seed', 'startup-check'].includes(phase)) env.WORKSPACE_CHATS_STARTUP = phase;
    else throw new Error('Unknown test phase');
    return runHost();
  }
  // Changing HOME under a logged-in macOS desktop can block VS Code activation.
  // Only the disposable GitHub Mac can use its real home. Refuse an existing bridge.
  const hostedMac = process.platform === 'darwin' && env.GITHUB_ACTIONS === 'true' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted';
  const bridgeHome = hostedMac ? require('node:os').homedir() : fixture.dir;
  if (hostedMac) fs.mkdirSync(path.join(bridgeHome, '.session-deck'), { mode: 0o700 });
  else env.HOME = env.USERPROFILE = fixture.dir;
  env.WORKSPACE_CHATS_TEST_HOME = bridgeHome;
  env.CLAUDE_CONFIG_DIR = path.join(fixture.dir, 'claude-home');
  let release, watcher;
  try {
    if (process.platform === 'win32') {
      process.env.CODEX_HOME = fixture.home;
      const { executableAt } = require('../src/rpc');
      release = await require('./local-writer.cjs').resumeFixtureThread(executableAt(fixture.official), fixture, fixture.ids[0]);
      env.WORKSPACE_CHATS_TEST_EXTERNAL_WRITER = fixture.ids[0];
      watcher = setInterval(() => {
        if (fs.existsSync(path.join(fixture.dir, 'release-writer'))) {
          clearInterval(watcher);
          void release();
        }
      }, 100);
    }
    await runHost();
    if (!process.exitCode) await require('./orchestrator.cjs').run(fixture, bridgeHome);
  } finally {
    clearInterval(watcher);
    if (release) await release();
  }
}

async function runHost() {
  const child = spawn(codeExe, [
    '--user-data-dir', path.join(fixture.dir, 'vscode'), '--extensions-dir', path.join(fixture.dir, 'extensions'),
    '--extensionDevelopmentPath', fixture.official,
    ...(phase === 'migration-seed' ? ['--extensionDevelopmentPath', path.join(__dirname, 'legacy-fixture'),
      '--disable-extension', 'madorsky-net.workspace-chats'] : []),
    ...(phase ? ['--extensionDevelopmentPath', path.join(__dirname, phase.split('-')[0] + '-driver')] :
      ['--extensionTestsPath', path.join(__dirname, 'host.cjs')]),
    '--folder-uri', pathToFileURL(fixture.folders[0]).href, '--skip-welcome', '--skip-release-notes',
    '--disable-workspace-trust', '--hidden-window', '--disable-gpu', '--in-process-gpu',
  ], { env, cwd: fixture.dir, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let diagnostic = '';
  child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-4096); });
  const timer = setTimeout(() => {
    console.error('Isolated test host timed out.');
    process.exitCode = 1;
    child.kill('SIGKILL');
    child.stderr.destroy();
  }, 300000);
  try {
    const [code, signal] = await once(child, 'exit');
    const result = path.join(fixture.dir, (phase || 'host') + '-result.json');
    if (!fs.existsSync(result)) throw new Error('VS Code exited without the test receipt (' + (signal || code) + '). ' + diagnostic);
    const report = JSON.parse(fs.readFileSync(result, 'utf8'));
    console.log(JSON.stringify(report, null, 2));
    if (code !== 0 || !report.passed) process.exitCode = 1;
  } finally { clearTimeout(timer); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
