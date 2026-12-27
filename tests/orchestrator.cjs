'use strict';

// The regular packaged host has exited. Exercise a cold start through HTTP
// using only the installed VSIX and the desktop editor's own Node runtime.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { randomUUID } = require('node:crypto');

async function wait(read, message, ms = 15000) {
  for (const until = Date.now() + ms; Date.now() < until; ) {
    const result = read();
    if (result) return result;
    await pause(100);
  }
  throw new Error(message);
}

function prepare(editor, fixture) {
  const { dir, home, folders, official } = fixture;
  assert.equal(home, path.join(dir, 'codex-home'));
  const extensions = path.join(dir, 'extensions');
  const bus = path.join(dir, '.session-deck'), user = path.join(dir, 'cold', 'User');
  fs.mkdirSync(user, { recursive: true });
  fs.writeFileSync(path.join(user, 'settings.json'), JSON.stringify({
    'workspaceChats.enableLocalBridge': true, 'window.restoreWindows': 'none',
    'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false,
    'telemetry.telemetryLevel': 'off', 'update.mode': 'none', 'workbench.startupEditor': 'none',
  }));
  const claude = path.join(dir, 'claude-home');
  const isolated = { HOME: dir, USERPROFILE: dir, CODEX_HOME: home, CLAUDE_CONFIG_DIR: claude };
  const synthetic = randomUUID(), bucket = path.join(claude, 'projects', 'sample');
  fs.mkdirSync(bucket, { recursive: true });
  fs.writeFileSync(path.join(bucket, synthetic + '.jsonl'), [
    { type: 'user', message: { content: 'Review a synthetic task' } },
    { type: 'assistant', message: { id: 'sample', content: 'Ready for review', model: 'claude-opus-5-5',
      usage: { input_tokens: 25, output_tokens: 5 } } },
  ].map(e => JSON.stringify({ ...e, cwd: folders[0], sessionId: synthetic })).join('\n') + '\n');
  const config = { editor, bus, user, home: dir, scheme: 'vscode', port: 0, editorArgs: [
    '--user-data-dir', path.dirname(user), '--extensions-dir', extensions,
    '--extensionDevelopmentPath', official, '--extensionTestsPath', path.join(__dirname, 'orchestrator-host.cjs'),
    // Exercise a normal visible cold launch on macOS. Hidden workbenches can
    // stall during activation before the bridge gets a chance to register.
    ...(process.platform === 'darwin' ? [] : ['--hidden-window']),
    '--disable-workspace-trust', '--disable-gpu', '--in-process-gpu', '--skip-welcome', '--skip-release-notes',
  ] };
  return { config, isolated };
}

// Start inside a real VS Code extension host. Redirect provider storage, the
// bridge, and the editor launch to the disposable profile for this test.
async function begin(vscode, candidate, context, fixture) {
  const { start, options, probe, launch } = require(path.join(candidate.extensionPath, 'src/orchestrator.js'));
  const actual = options(vscode, context);
  assert.ok(fs.existsSync(actual.editor));
  assert.ok(actual.codex);
  assert.equal(actual.editorArgs[0], '--user-data-dir');
  assert.equal(actual.editorArgs[1], fs.realpathSync.native(path.join(fixture.dir, 'vscode')));
  assert.equal(actual.editorArgs[3], fs.realpathSync.native(path.join(fixture.dir, 'extensions')));
  const { config, isolated } = prepare(actual.editor, fixture);
  const check = addressCheck(probe, config.bus);
  await launch({ enabled: () => true, check, run: () => start(config, { ...process.env, ...isolated }), open: () => true });
  assert.equal(await probe(config.bus, address(config.bus), config), 'ready');
  assert.equal(await probe(config.bus, address(config.bus), { ...config, claude: 'updated' }), 'stale');
}

function addressCheck(probe, bus) {
  return async () => {
    if (!fs.existsSync(path.join(bus, 'server.port'))) return 'offline';
    return probe(bus, address(bus));
  };
}

function address(bus) {
  return 'http://127.0.0.1:' + fs.readFileSync(path.join(bus, 'server.port'), 'utf8');
}

async function run(fixture) {
  const { dir, ids } = fixture;
  const bus = path.join(dir, '.session-deck');
  const extensions = path.join(dir, 'extensions');
  const installed = fs.readdirSync(extensions).find(name => name.startsWith('madorsky-net.workspace-chats-'));
  const { probe, launch } = require(path.join(extensions, installed, 'src/orchestrator.js'));
  const url = address(bus);
  let token, post;
  try {
    const check = addressCheck(probe, bus);
    assert.equal(await check(), 'ready', 'The dashboard must survive VS Code shutdown');
    await launch({ enabled: () => true, check, open: () => true, run: () => assert.fail('Expected service reuse') });
    token = fs.readFileSync(path.join(bus, 'server.key'), 'utf8');
    post = (api, data = {}, origin = url) => fetch(url + '/api/' + api, { method: 'POST', signal: AbortSignal.timeout(65000),
      headers: { Origin: origin, 'X-Deck': token, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const html = await (await fetch(url)).text();
    assert.match(html, /Workspace Chat Orchestrator/);
    assert.ok(!html.includes(token));
    for (const asset of ['deck.js','shared.js','deck.css','ink-cyan.png']) {
      const response = await fetch(url + '/' + asset);
      assert.equal(response.status, 200);
      assert.ok((await response.arrayBuffer()).byteLength > 200);
    }
    assert.equal((await post('list', {}, 'https://example.invalid')).status, 403);
    assert.equal((await fetch(url + '/api/list', { method: 'POST', headers: { Origin: url }, body: '{}' })).status, 403);
    const state = await (await post('list')).json();
    assert.ok(state.rows, JSON.stringify(state.warnings || state.error));
    assert.equal(state.connected, 0);
    const sample = state.rows.find(r => r.provider === 'Claude');
    assert.equal(sample?.tokens, 30);
    assert.equal(sample.preview[1].text, 'Ready for review');
    const row = state.rows.find(r => r.id === ids[2]);
    assert.ok(row, 'Expected the neighboring chat. Warnings ' + JSON.stringify(state.warnings));
    assert.equal(row.provider, 'Codex');
    assert.equal((await post('open', { key: row.key, path: dir })).status, 400);
    const hide = action => post('visibility', { path: row.cwd, action }).then(r => r.json());
    assert.ok(!(await hide('hide')).rows.some(r => r.key === row.key));
    assert.equal((await post('open', { key: row.key })).status, 400);
    assert.ok((await hide('show')).rows.some(r => r.key === row.key));
    const started = Date.now();
    const result = process.env.WORKSPACE_CHATS_BROWSER_TEST === '1'
      ? await require('./browser/click.cjs').click(url, token, row)
      : await (await post('open', { key: row.key })).json();
    // Include the first host signal even when activation never completes.
    const progress = path.join(dir, 'cold-progress.json');
    const entered = fs.statSync(progress, { throwIfNoEntry: false })?.birthtimeMs;
    if (entered) console.log('Cold host entered after', Math.round(entered - started), 'ms. Handoff elapsed', Date.now() - started, 'ms.');
    const receipt = path.join(dir, 'cold-result.json');
    if (!fs.existsSync(receipt) && !result.ok) {
      const stage = fs.existsSync(progress) ? fs.readFileSync(progress, 'utf8') : 'No test host signal';
      const registrations = fs.readdirSync(bus).filter(name => name.endsWith('.window')).length;
      throw new Error(result.error + ' ' + stage + '. Window registrations: ' + registrations);
    }
    await wait(() => fs.existsSync(receipt), 'No native editor receipt. ' + JSON.stringify(result));
    const report = JSON.parse(fs.readFileSync(receipt, 'utf8'));
    assert.equal(report.error, undefined);
    assert.equal(report.id, row.id);
    assert.equal(result.ok, true, result.error);
    assert.equal(typeof result.focused, 'boolean');
    console.log('Packaged Orchestrator started, verified access, listed both providers and opened a real Codex tab in the closed workspace.', report);
  } finally {
    fs.writeFileSync(path.join(dir, 'cold-finish'), '');
    if (post) {
      assert.equal((await post('stop')).status, 200);
      await wait(() => !fs.existsSync(path.join(bus, 'server.key')), 'Orchestrator did not stop.');
    }
  }
}

module.exports = { run, begin };
