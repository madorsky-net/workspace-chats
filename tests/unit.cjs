'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { Codex, executableAt } = require('../src/rpc');
const { Activity, reconcileWriter } = require('../src/activity');
const { usageHtml } = require('../src/usage');
const { pathKey, workspaceChat, validId, plain, displayState, sessionStatus, sortChats, usageRows } = require('../src/catalog');

for (const [platform, arch, binary] of [
  ['darwin', 'arm64', 'macos-aarch64/codex'],
  ['darwin', 'x64', 'macos-x86_64/codex'],
  ['linux', 'arm64', 'linux-aarch64/codex'],
  ['linux', 'x64', 'linux-x86_64/codex'],
  ['win32', 'arm64', 'windows-aarch64/codex.exe'],
  ['win32', 'x64', 'windows-x86_64/codex.exe'],
]) {
  test(`find the bundled Codex executable on ${platform} ${arch}`, t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-extension-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const file = path.join(root, 'bin', binary);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    assert.throws(() => executableAt(root, { platform, arch }), /no bundled Codex executable/);
    fs.writeFileSync(file, '');
    assert.equal(executableAt(root, { platform, arch }), file);
  });
}

test('orchestrator opens only when enabled and starts the bundled dashboard only when needed', async () => {
  const { launch } = require('../src/orchestrator');
  const events = [];
  let enabled = false;
  const states = ['offline', 'offline', 'ready', 'ready'];
  const options = { enabled: () => enabled, check: () => states.shift(), wait: () => {},
    run: () => events.push('start'), open: url => events.push(url) };
  await launch(options);
  assert.equal(states.length, 4);
  enabled = true;
  await launch(options);
  await launch(options);
  assert.deepEqual(events, ['start', 'http://127.0.0.1:47631', 'http://127.0.0.1:47631']);
  await assert.rejects(launch({ ...options, check: () => 'occupied' }), /port 47631/);
  await launch({ ...options, check: () => { enabled = false; return 'ready'; } });
  assert.equal(events.length, 3);
  enabled = true;
  states.push('stale', 'ready');
  await launch({ ...options, shutdown: () => events.push('stop') });
  assert.deepEqual(events.slice(-3), ['stop', 'start', 'http://127.0.0.1:47631']);
});

test('orchestrator reports launch failure and startup timeout without opening a browser', async () => {
  const { launch } = require('../src/orchestrator');
  const options = { enabled: () => true, check: () => 'offline', wait: () => {}, open: () => assert.fail() };
  await assert.rejects(launch({ ...options, run: () => { throw new Error('launch failed'); } }), /launch failed/);
  await assert.rejects(launch({ ...options, run: () => {} }), /did not start/);
});

test('bridge reveals the current view before selecting the editor and respects a visible view', async () => {
  const { openAndConfirm } = require('../src/bridge');
  for (const provider of ['Claude', 'Codex']) {
    const req = { provider, id: randomUUID(), expires: Date.now() + 10000 };
    const calls = [];
    const api = { extensions: { getExtension: () => ({}) }, window: { state: { focused: true } },
      commands: { executeCommand: async (name, options) => {
        if (name === 'claude-vscode.editor.open') return calls.push('editor');
        calls.push([name, options]);
      } }, ViewColumn: { Active: -1 } };
    const sidebar = { sessions: { visible: false }, preferences: {},
      activeLastChat: () => provider === 'Claude' ? 'claude:' + req.id : req.id };
    const open = () => openAndConfirm(api, sidebar, req, async () => calls.push('editor'), () => true);
    assert.equal(await open(), 'ok');
    assert.deepEqual(calls.splice(0), [['workspaceChats.sessions.focus', { preserveFocus: true }], 'editor']);
    sidebar.sessions.visible = true;
    assert.equal(await open(), 'ok');
    assert.deepEqual(calls, ['editor']);
    sidebar.sessions.visible = false;
    const dispatch = api.commands.executeCommand;
    api.commands.executeCommand = async (name, ...args) => {
      if (name === 'workspaceChats.sessions.focus') throw new Error('View unavailable');
      return dispatch(name, ...args);
    };
    assert.equal(await open(), 'ok');
    assert.deepEqual(calls, ['editor', 'editor']);
  }
});

test('a handoff needs a focused matching editor and clears Claude unread only on confirmation', async () => {
  const { openAndConfirm } = require('../src/bridge');
  const req = { provider: 'Claude', id: randomUUID(), expires: Date.now() + 10000 };
  const key = 'claude:' + req.id, seen = [];
  const api = { extensions: { getExtension: () => ({ activate: async () => {} }) }, window: { state: { focused: false } },
    commands: { executeCommand: async () => {} }, ViewColumn: { Active: -1 } };
  const sidebar = { sessions: { changeClaude: async id => seen.push(id) },
    preferences: { claude: { [key]: { unread: true } } }, activeLastChat: () => key };
  const open = () => openAndConfirm(api, sidebar, req, async () => {}, () => true, async () => {});
  assert.equal(await open(), 'unfocused');
  api.window.state.focused = true;
  sidebar.activeLastChat = () => 'other';
  assert.equal(await open(), 'unconfirmed');
  assert.deepEqual(seen, []);
  sidebar.activeLastChat = () => key;
  assert.equal(await open(), 'ok');
  assert.deepEqual(seen, [key]);
  req.provider = 'Codex';
  assert.equal(await open(), 'unconfirmed');
  sidebar.activeLastChat = () => req.id;
  assert.equal(await open(), 'ok');
});

test('launcher distinguishes early exit from an unresponsive service', async () => {
  const { launch } = require('../src/orchestrator');
  const opts = { enabled: () => true, check: () => 'offline', wait: () => {}, run: () => ({ failed: true }), open: () => assert.fail() };
  await assert.rejects(launch(opts), /exited during startup/);
  await assert.rejects(launch({ ...opts, check: () => 'unresponsive' }), /not responding/);
});

test('local bridge requires user opt-in, targets one trusted window and stops on disable', async t => {
  const { localBridge } = require('../src/bridge');
  const spec = require('../src/settings').properties['workspaceChats.enableLocalBridge'];
  assert.equal(spec.default, false);
  assert.equal(spec.scope, 'machine');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-'));
  const calls = [], id = randomUUID(), folder = 'C:\\Project';
  let enabled, onChange, trust, tick, selected;
  const configuration = { inspect: () => ({ workspaceValue: true, globalValue: enabled }) };
  const workspace = { isTrusted: true, getConfiguration: () => configuration,
    workspaceFolders: [{ uri: { scheme: 'file', fsPath: folder } }],
    onDidChangeConfiguration: fn => { onChange = () => fn({ affectsConfiguration: () => true }); return { dispose() {} }; },
    onDidGrantWorkspaceTrust: fn => { trust = fn; return { dispose() {} }; },
    onDidChangeWorkspaceFolders: () => ({ dispose() {} }) };
  const api = { workspace, env: {}, window: { state: { focused: true } }, ViewColumn: { Active: -1 },
    extensions: { getExtension: () => true }, commands: { executeCommand: (...args) => { selected = 'claude:' + args[1]; calls.push(args); } } };
  const sidebar = { activeLastChat: () => selected, bridgeObserved: Date.now(), preferences: {}, refreshHistory: async () => {}, rows: new Map([[id, { id, display: 'approval', title: 'private' }]]),
    openIds: new Set([id]), sessions: { visible: true, claudeTabs: () => new Map() } };
  const run = t.mock.method(global, 'setInterval', fn => { tick = fn; return undefined; });
  fs.writeFileSync(path.join(dir, 'online'), '');
  const bridge = localBridge(api, sidebar, value => { selected = value; calls.push(value); }, dir, 'win32');
  t.after(() => { bridge.dispose(); fs.rmSync(dir, { recursive: true, force: true }); });
  assert.equal(run.mock.callCount(), 0);
  enabled = true;
  workspace.isTrusted = false;
  onChange();
  workspace.isTrusted = true;
  api.env.remoteName = 'ssh';
  onChange();
  assert.equal(run.mock.callCount(), 0);
  delete api.env.remoteName;
  trust();
  const files = () => fs.readdirSync(dir).filter(p => p.endsWith('.window'));
  const until = async fn => {
    for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 10)); }
    assert.fail('Bridge state did not change');
  };
  await until(() => files().length === 1);
  const file = path.join(dir, files()[0]);
  const data = fs.readFileSync(file, 'utf8');
  assert.ok(!data.includes('private'));
  assert.equal(JSON.parse(data).states[id], 'approval');
  const request = file.replace(/\.window$/, '.request');
  async function send(extra) {
    const nonce = randomUUID();
    fs.writeFileSync(request, JSON.stringify({ target: folder, provider: 'Codex', id, nonce,
      expires: Date.now() + 10000, ...extra }));
    for (let i = 0; i < 20 && fs.existsSync(request); i++) {
      await new Promise(r => setTimeout(r, 10));
      await tick();
    }
    assert.ok(!fs.existsSync(request));
    if (!extra.target && extra.expires !== 0 && !extra.nonce && !extra.id && extra.provider !== 'shell')
      await until(() => fs.existsSync(path.join(dir, nonce + '.reply')));
  }
  for (const invalid of [{ target: 'other' }, { expires: 0 }, { provider: 'shell' }, { id: '../bad' }, { nonce: '../bad' }])
    await send(invalid);
  assert.deepEqual(calls, []);
  await send({});
  await send({ provider: 'Claude' });
  assert.deepEqual(calls, [id, ['claude-vscode.editor.open', id, undefined, -1]]);
  enabled = false;
  onChange();
  await until(() => !files().length);
  await tick();
  assert.equal(files().length, 0);
  enabled = true;
  workspace.workspaceFolders = undefined;
  onChange();
  await until(() => files().length === 1);
  const [empty] = require('../src/dashboard/routing').windows(dir);
  assert.equal(empty.target, 'No folder');
  assert.deepEqual(empty.roots, []);
});

// Serves settings.json values by scope, like VS Code's own configuration.
function settingsFixture(t, scopes) {
  const old = { workspace: vs.workspace, ConfigurationTarget: vs.ConfigurationTarget, window: vs.window };
  t.after(() => Object.assign(vs, old));
  const f = { scopes, warnings: [], writes: [], failing: new Set() };
  const { properties } = require('../src/settings');
  vs.window = { ...old.window, showWarningMessage: m => f.warnings.push(m) };
  vs.ConfigurationTarget = { Global: 'globalValue', Workspace: 'workspaceValue', WorkspaceFolder: 'workspaceFolderValue' };
  f.folder = { toString: () => 'file:///sample' };
  vs.workspace = { workspaceFile: scopes.workspaceFolderValue && {}, workspaceFolders: [{ uri: f.folder }],
    getConfiguration: (section, uri) => {
      const full = key => section ? section + '.' + key : key;
      const inspect = key => ({ defaultValue: properties[full(key)]?.default, globalValue: scopes.globalValue[full(key)],
        workspaceValue: scopes.workspaceValue?.[full(key)], workspaceFolderValue: uri ? scopes.workspaceFolderValue?.[full(key)] : undefined });
      return { inspect,
        get: key => { const v = inspect(key); return v.workspaceFolderValue ?? v.workspaceValue ?? v.globalValue ?? v.defaultValue; },
        update: async (key, value, target) => {
          if (target === 'workspaceFolderValue') assert.equal(uri, f.folder);
          if (f.failing.has(target) || f.failing.has(full(key))) throw Error('read-only');
          // VS Code refuses to write a setting that package.json does not declare.
          assert.ok(value === undefined || properties[full(key)], full(key) + ' is declared');
          f.writes.push([target, full(key), value]);
          if (value === undefined) delete scopes[target][full(key)];
          else scopes[target][full(key)] = value;
        } };
    } };
  const memento = () => { const data = new Map(); return { data, get: k => data.get(k),
    update: async (k, v) => { if (v === undefined) data.delete(k); else data.set(k, v); } }; };
  f.synced = [];
  f.context = { globalState: Object.assign(memento(), { setKeysForSync: keys => { f.synced = keys; } }), workspaceState: memento() };
  return f;
}
const firstMarker = 'settingsMigratedFromCodexChats', providerMarker = 'settingsMigratedToProviderNames';

test('settings copy once per scope, keep the old keys for older versions and never return after a reset', async t => {
  const { migrateSettings } = require('../src/extension');
  const globalValue = { 'codexChats.enableClaude': true, 'codexChats.chatRowWrapWidth': 300, 'codexChats.autoUseCodexReset': true };
  const workspaceValue = { 'codexChats.chatRowWrapWidth': 320, 'workspaceChats.chatRowWrapWidth': 400 };
  const workspaceFolderValue = { 'codexChats.autoTitleEmoji': true, 'codexChats.chatRowWrapWidth': 280 };
  const f = settingsFixture(t, { globalValue, workspaceValue, workspaceFolderValue }), { context, warnings } = f;
  await migrateSettings(context);
  // New keys get the old values, straight from 0.20.86 too. The old keys stay.
  assert.deepEqual(globalValue, { 'codexChats.enableClaude': true, 'codexChats.chatRowWrapWidth': 300, 'codexChats.autoUseCodexReset': true,
    'workspaceChats.claude.enabled': true, 'workspaceChats.chatRowWrapWidth': 300 });
  assert.equal(workspaceValue['workspaceChats.chatRowWrapWidth'], 400, 'a newer choice wins');
  assert.equal(workspaceValue['codexChats.chatRowWrapWidth'], 320);
  // Folder scope copies only resource settings.
  assert.deepEqual(workspaceFolderValue, { 'codexChats.autoTitleEmoji': true, 'codexChats.chatRowWrapWidth': 280, 'workspaceChats.autoTitleEmoji': true });
  assert.deepEqual([...context.globalState.data.keys()], [firstMarker, providerMarker]);
  assert.deepEqual([...context.workspaceState.data.keys()].sort(),
    [firstMarker, firstMarker + ':file:///sample', providerMarker, providerMarker + ':file:///sample']);
  assert.deepEqual(f.synced, [firstMarker], 'a machine that does not sync settings still makes its own copy');
  // Reset after migration: the old value does not come back.
  delete globalValue['workspaceChats.chatRowWrapWidth'];
  delete workspaceFolderValue['workspaceChats.autoTitleEmoji'];
  await migrateSettings(context);
  assert.equal(globalValue['workspaceChats.chatRowWrapWidth'], undefined);
  assert.equal(workspaceFolderValue['workspaceChats.autoTitleEmoji'], undefined);
  assert.deepEqual(warnings, []);
});

test('provider settings keep every saved choice when they move to their new names', async t => {
  const { migrateSettings, providerSelection } = require('../src/extension');
  const { renamed, readSetting } = require('../src/settings');
  // Every value differs from its default, or repeats it on purpose to override User settings.
  const saved = { enableCodex: false, syncWorkspaceGroups: true, autoRefreshTabTitle: true, enableClaude: true };
  const globalValue = Object.fromEntries(Object.entries(saved).map(([k, v]) => ['workspaceChats.' + k, v]));
  const workspaceValue = { 'workspaceChats.enableCodex': true, 'workspaceChats.enableClaude': false };
  const before = structuredClone({ globalValue, workspaceValue });
  // Reset after the first rename, so this older value must not return.
  globalValue['codexChats.autoTitleEmoji'] = true;
  delete globalValue['workspaceChats.autoRefreshTabTitle'];
  globalValue['codexChats.autoRefreshTabTitle'] = true;
  const f = settingsFixture(t, { globalValue, workspaceValue });
  await f.context.globalState.update(firstMarker, true);
  await f.context.workspaceState.update(firstMarker, true);
  await migrateSettings(f.context);
  for (const [name, old] of Object.entries(renamed)) {
    if (old === 'autoUseCodexReset') continue;
    assert.equal(globalValue['workspaceChats.' + name], old === 'autoRefreshTabTitle' ? undefined : saved[old], name);
    assert.equal(workspaceValue['workspaceChats.' + name], before.workspaceValue['workspaceChats.' + old], name);
  }
  assert.equal(globalValue['workspaceChats.autoTitleEmoji'], undefined);
  assert.equal(globalValue['workspaceChats.enableClaude'], true, 'older versions keep working');
  const chosen = providerSelection({ get: readSetting }, true, true);
  assert.deepEqual([chosen.codex, chosen.claude], [true, false]);
  assert.deepEqual(f.warnings, []);
  f.writes.length = 0;
  await migrateSettings(f.context);
  assert.deepEqual(f.writes, []);
});

test('retired startup settings stay undeclared and are never migrated', async t => {
  const { migrateSettings, properties } = require('../src/settings');
  const name = 'reopenRestoredChatsOnStartup';
  const globalValue = { ['codexChats.' + name]: 'always' };
  const workspaceValue = { ['workspaceChats.' + name]: 'onTimeout' };
  const f = settingsFixture(t, { globalValue, workspaceValue });
  assert.equal(properties['workspaceChats.codex.' + name], undefined);
  assert.equal(properties['workspaceChats.' + name], undefined);
  await migrateSettings(f.context);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.warnings, []);
});

test('a failed settings copy keeps the earlier choices in force and tries again', async t => {
  const { migrateSettings } = require('../src/extension');
  const { readSetting, userSetting } = require('../src/settings');
  const globalValue = { 'workspaceChats.enableClaude': true, 'workspaceChats.enableCodex': false, 'workspaceChats.autoUseCodexReset': true };
  const workspaceValue = { 'workspaceChats.enableCodex': true };
  const f = settingsFixture(t, { globalValue, workspaceValue });
  f.failing.add('globalValue');
  await migrateSettings(f.context);
  assert.equal(f.warnings.length, 1);
  assert.deepEqual([...f.context.globalState.data], [[providerMarker, []]]);
  assert.deepEqual([readSetting('claude.enabled'), readSetting('codex.enabled'), readSetting('codex.syncGroups')], [true, true, false]);
  assert.equal(readSetting('codex.autoUseReset'), false, 'automatic use never relies on the earlier name');
  assert.deepEqual([userSetting('codex.enabled'), userSetting('claude.enabled')], [false, true], 'first-time setup shows the choices in force');
  globalValue['workspaceChats.claude.enabled'] = false; // A new choice wins at once.
  assert.equal(readSetting('claude.enabled'), false);
  f.failing.clear();
  await migrateSettings(f.context);
  assert.deepEqual([globalValue['workspaceChats.claude.enabled'], globalValue['workspaceChats.codex.enabled']], [false, false]);
  assert.equal(globalValue['workspaceChats.codex.autoUseReset'], true);
  assert.equal(f.warnings.length, 1);
  delete workspaceValue['workspaceChats.codex.enabled'];
  assert.equal(readSetting('codex.enabled'), false, 'earlier names stop counting after the copy');
});

test('a partly finished settings copy never repeats the settings it finished', async t => {
  const { migrateSettings } = require('../src/extension');
  const { readSetting } = require('../src/settings');
  const claude = 'workspaceChats.claude.enabled', codex = 'workspaceChats.codex.enabled';
  // Straight from 0.20.86 as well: the first copy is still due and shares the list.
  const globalValue = { 'workspaceChats.enableClaude': true, 'codexChats.enableCodex': false, 'codexChats.chatRowWrapWidth': 300 };
  const f = settingsFixture(t, { globalValue });
  f.failing.add(codex);
  await migrateSettings(f.context);
  assert.deepEqual([globalValue[claude], globalValue[codex], readSetting('codex.enabled')], [true, undefined, false]);
  assert.deepEqual([...f.context.globalState.data], [[providerMarker, ['chatRowWrapWidth', 'claude.enabled']]]);
  // Both finished settings are reset before the next start.
  delete globalValue[claude];
  delete globalValue['workspaceChats.chatRowWrapWidth'];
  assert.equal(readSetting('claude.enabled'), false);
  f.failing.clear();
  await migrateSettings(f.context);
  assert.deepEqual([globalValue[claude], globalValue['workspaceChats.chatRowWrapWidth'], globalValue[codex]], [undefined, undefined, false]);
  assert.deepEqual([...f.context.globalState.data], [[providerMarker, true], [firstMarker, true]]);
});

test('a remote window reads earlier settings but leaves the copy to a local window', async t => {
  const { migrateSettings } = require('../src/extension');
  const { readSetting } = require('../src/settings');
  const globalValue = { 'workspaceChats.enableClaude': true, 'workspaceChats.autoUseCodexReset': true };
  const f = settingsFixture(t, { globalValue });
  const env = vs.env;
  t.after(() => { vs.env = env; });
  vs.env = { ...env, remoteName: 'ssh-remote' };
  await migrateSettings(f.context);
  assert.deepEqual([f.writes, f.warnings, [...f.context.globalState.data]], [[], [], []]);
  assert.deepEqual([readSetting('claude.enabled'), readSetting('codex.autoUseReset')], [true, false]);
  vs.env = env;
  await migrateSettings(f.context);
  assert.deepEqual([globalValue['workspaceChats.claude.enabled'], globalValue['workspaceChats.codex.autoUseReset']], [true, true]);
});

test('automatic reset use moves only an explicit User choice and cannot return after opting out', async t => {
  const { migrateSettings } = require('../src/extension');
  const key = 'workspaceChats.codex.autoUseReset', old = 'workspaceChats.autoUseCodexReset';
  const run = async (globalValue, workspaceValue = {}) => {
    const f = settingsFixture(t, { globalValue, workspaceValue });
    await migrateSettings(f.context);
    return f;
  };
  for (const value of [true, false]) {
    const globalValue = { [old]: value };
    await run(globalValue);
    assert.deepEqual(globalValue, { [key]: value }, 'moved, so a rollback cannot turn it back on');
  }
  const global = {}, workspace = { [old]: true };
  await run(global, workspace);
  assert.deepEqual([global, workspace], [{}, { [old]: true }], 'a workspace cannot opt in');
  const both = { [old]: true, [key]: false };
  await run(both);
  assert.deepEqual(both, { [key]: false });
  // The old entry could not be removed. A later Reset still means off.
  const stuck = { [old]: true };
  const f = settingsFixture(t, { globalValue: stuck });
  f.failing.add(old);
  await migrateSettings(f.context);
  assert.deepEqual([stuck[key], f.warnings.length], [true, 1]);
  delete stuck[key];
  f.failing.clear();
  await migrateSettings(f.context);
  assert.deepEqual(stuck, {});
  // Settings Sync skips machine settings only while they are declared.
  const { properties } = require('../src/settings');
  assert.equal(properties[old].scope, 'machine');
  assert.ok(properties[old].deprecationMessage);
});

test('the Settings editor groups each setting once by provider, and no code reads an earlier name', () => {
  const { renamed, properties } = require('../src/settings');
  const sections = require('../package.json').contributes.configuration;
  assert.deepEqual(sections.map(s => s.title), ['General', 'Codex', 'Claude']);
  for (const { title, properties: listed } of sections) for (const [key, spec] of Object.entries(listed)) {
    assert.match(key, /^workspaceChats\./);
    if (spec.deprecationMessage) continue;
    const prefix = /^workspaceChats\.(codex|claude)\./.exec(key)?.[1];
    assert.equal(prefix ?? 'general', title.toLowerCase(), key);
    // Every provider setting that had an earlier name is in the table.
    if (prefix && key !== 'workspaceChats.claude.syncGroups') assert.ok(renamed[key.slice('workspaceChats.'.length)], key);
  }
  assert.deepEqual(Object.values(renamed).filter(old => properties['workspaceChats.' + old]), ['autoUseCodexReset']);
  const root = path.join(__dirname, '..');
  const files = ['src', 'media', 'tests/live'].flatMap(dir => fs.readdirSync(path.join(root, dir)).map(name => path.join(root, dir, name)))
    .concat(path.join(__dirname, 'host.cjs')).filter(file => /\.c?js$/.test(file) && path.basename(file) !== 'settings.js');
  const stale = new RegExp("(?<!codex\\.)\\b(" + Object.values(renamed).join('|') + ")\\b");
  for (const file of files) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), stale, path.basename(file));
});

test('Claude groups are read without writing the profile', t => {
  const { readGroups } = require('../src/claudeGroups');
  assert.equal(require('../src/settings').properties['workspaceChats.experimentalDirectClaudeGroupMoves'], undefined);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'groups-'));
  const db = new DatabaseSync(path.join(dir, 'state.vscdb'));
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
  const sid = randomUUID();
  const groups = [{ id: randomUUID(), name: 'Project', collapsed: false, sessionIds: [sid] }];
  const value = Buffer.from(JSON.stringify({ ['sessionGroups:' + fs.realpathSync(dir).replace(/^[A-Z]:/, d => d.toLowerCase())]: groups, other: 1 }));
  db.prepare('INSERT INTO ItemTable VALUES (?,?)').run('Anthropic.claude-code', value);
  assert.deepEqual(readGroups(path.join(dir, 'workspace-chats'), dir), groups);
  assert.deepEqual(Buffer.from(db.prepare('SELECT value FROM ItemTable').get().value), value);
});

test('Claude picker plans choose the linked group, an unambiguous name or a new group', () => {
  const { pickerPlan, landedGroup, landedOnTarget } = require('../src/claudePicker');
  const sid = randomUUID();
  const native = [{ id: 'a', name: 'Alpha', sessionIds: [sid] }, { id: 'b', name: 'Beta', sessionIds: [] }];
  assert.deepEqual(pickerPlan(native, { label: 'Renamed', nativeClaudeId: 'b' }), { position: 1, id: 'b', name: 'Beta' });
  assert.deepEqual(pickerPlan(native, { label: 'beta' }), { position: 1, id: 'b', name: 'Beta' });
  assert.deepEqual(pickerPlan(native, { label: 'Gamma' }), { position: 2, create: 'Gamma', name: 'Gamma' });
  assert.deepEqual(pickerPlan(undefined, { label: 'Gamma' }), { position: 0, create: 'Gamma', name: 'Gamma' });
  assert.equal(pickerPlan([...native, { id: 'c', name: 'BETA', sessionIds: [] }], { label: 'Beta' }), undefined);
  assert.equal(landedGroup(native, sid).id, 'a');
  assert.equal(landedOnTarget(native[0], { id: 'b', name: 'Beta' }), false);
  assert.equal(landedOnTarget({ id: 'new', name: 'gamma' }, { create: 'Gamma', name: 'Gamma' }), true);
});

test('Claude picker driving closes other quick inputs, preserves the clipboard and stops when no picker opens', async () => {
  const { driveGroupPicker, PICKER } = require('../src/claudePicker');
  const wait = () => new Promise(resolve => setImmediate(resolve));
  const harness = (settleEarly) => {
    const calls = [];
    let clip = 'user text', finish;
    const execute = command => {
      calls.push(command);
      if (command !== PICKER) return Promise.resolve();
      return settleEarly ? Promise.resolve() : new Promise(resolve => { finish = resolve; });
    };
    const clipboard = { readText: async () => clip, writeText: async text => { calls.push('clipboard:' + text); clip = text; } };
    return { calls, execute, clipboard, finish: () => finish?.(), clip: () => clip };
  };
  const existing = harness(false);
  const pending = driveGroupPicker({ ...existing, wait, plan: { position: 2, id: 'b', name: 'Beta' } });
  await wait(); await wait(); await wait(); await wait();
  existing.finish();
  const result = await pending;
  assert.equal(result.opened, true);
  assert.deepEqual(existing.calls, ['workbench.action.closeQuickOpen', PICKER, 'workbench.action.quickOpenSelectNext',
    'workbench.action.quickOpenSelectNext', 'workbench.action.acceptSelectedQuickOpenItem']);
  const created = harness(false);
  const making = driveGroupPicker({ ...created, wait, plan: { position: 1, create: 'Gamma', name: 'Gamma' } });
  for (let i = 0; i < 10; i++) await wait();
  created.finish();
  await making;
  assert.deepEqual(created.calls.slice(2), ['workbench.action.quickOpenSelectNext', 'workbench.action.acceptSelectedQuickOpenItem',
    'clipboard:Gamma', 'editor.action.clipboardPasteAction', 'clipboard:user text', 'workbench.action.acceptSelectedQuickOpenItem']);
  assert.equal(created.calls.includes('editor.action.selectAll'), false);
  assert.equal(created.clip(), 'user text');
  const refused = harness(true);
  const refusal = await driveGroupPicker({ ...refused, wait, plan: { position: 1, id: 'b', name: 'Beta' } });
  assert.deepEqual([refusal.opened, refusal.retry], [false, true]);
  assert.deepEqual(refused.calls, ['workbench.action.closeQuickOpen', PICKER]);
  let clock = 0;
  const dismissed = harness(false);
  const closing = driveGroupPicker({ ...dismissed, now: () => clock, plan: { position: 1, id: 'b', name: 'Beta' },
    wait: async () => { clock += 400; dismissed.finish(); await new Promise(resolve => setImmediate(resolve)); } });
  const cancel = await closing;
  assert.deepEqual([cancel.opened, cancel.retry], [false, false]);
  assert.deepEqual(dismissed.calls, ['workbench.action.closeQuickOpen', PICKER]);
});

test('Claude rename box gets a manual title by paste, keeps the clipboard and stops when refused', async () => {
  const { driveRenameBox, RENAME } = require('../src/claudePicker');
  const wait = () => new Promise(resolve => setImmediate(resolve));
  const harness = (settleEarly) => {
    const calls = [];
    let clip = 'user text', finish;
    const execute = command => {
      calls.push(command);
      if (command !== RENAME) return Promise.resolve();
      return settleEarly ? Promise.resolve() : new Promise(resolve => { finish = resolve; });
    };
    const clipboard = { readText: async () => clip, writeText: async text => { calls.push('clipboard:' + text); clip = text; } };
    return { calls, execute, clipboard, finish: () => finish?.(), clip: () => clip };
  };
  const box = harness(false);
  const renaming = driveRenameBox({ ...box, wait, title: '🧪 Fix tests' });
  for (let i = 0; i < 10; i++) await wait();
  box.finish();
  assert.equal((await renaming).opened, true);
  assert.deepEqual(box.calls, ['workbench.action.closeQuickOpen', RENAME, 'clipboard:🧪 Fix tests',
    'editor.action.clipboardPasteAction', 'clipboard:user text', 'workbench.action.acceptSelectedQuickOpenItem']);
  assert.equal(box.calls.includes('editor.action.selectAll'), false);
  assert.equal(box.clip(), 'user text');
  const refused = harness(true);
  const refusal = await driveRenameBox({ ...refused, wait, title: '🧪 Fix tests' });
  assert.deepEqual([refusal.opened, refusal.retry], [false, true]);
  assert.deepEqual(refused.calls, ['workbench.action.closeQuickOpen', RENAME]);
});

test('Claude gets a sidebar emoji only after naming, without touching the name', t => {
  const { SidebarView } = require('../src/sidebar');
  const view = Object.create(SidebarView.prototype);
  const id = 'claude:' + ids[0];
  let emoji = true;
  const original = vs.workspace;
  t.after(() => { vs.workspace = original; });
  vs.workspace = { getConfiguration: () => ({ get: key => key === 'autoTitleEmoji' ? emoji : '🧪 Otherwise' }) };
  view.model = { scope: { folders: [project] }, preferences: { claude: {} } };
  view.claudeScope = view.model.scope;
  view.claudeEnabled = () => true;
  const row = { id, provider: 'Claude', sessionId: ids[0], cwd: project, title: 'Fix tests', named: true };
  view.claudeRows = new Map([[id, row]]);
  const icon = () => view.sidebarEmoji(view.claudeRow(id));
  assert.equal(icon(), '🧪');
  assert.equal(view.claudeRow(id).title, 'Fix tests');
  view.claudeRows.set(id, { ...row, named: false });
  assert.equal(icon(), undefined);
  view.claudeRows.set(id, { ...row, title: '🐛 Fix tests' });
  assert.equal(icon(), undefined);
  view.claudeRows.set(id, row);
  emoji = false;
  assert.equal(icon(), undefined);
});

test('Claude moves show progress in the row, run in order and confirm the intended group', async t => {
  const { SidebarView } = require('../src/sidebar');
  const view = Object.create(SidebarView.prototype);
  const target = { id: 'work', label: 'Work' };
  view.model = { preferences: { groups: [target] }, scope: {} };
  const rows = new Map(['claude:1', 'claude:2'].map(id => [id, { id, title: id, archived: false }]));
  view.claudeRow = id => rows.get(id);
  const seen = [];
  view.renderProviders = () => {}; view.renderChats = () => seen.push(JSON.stringify([...(view.pendingClaudeMoves ?? new Map())]));
  const order = [];
  view.runClaudeMoves = async ids => { order.push(ids); await new Promise(r => setImmediate(r)); };
  const info = [];
  const originalWindow = vs.window;
  t.after(() => { vs.window = originalWindow; });
  vs.window = { ...originalWindow, showInformationMessage: message => info.push(message) };
  const first = view.moveClaudeChats(['claude:1'], 'work');
  const second = view.moveClaudeChats(['claude:2', 'claude:1'], 'work');
  assert.deepEqual([...view.pendingClaudeMoves.keys()], ['claude:1', 'claude:2']);
  assert.equal(view.pendingClaudeMoves.get('claude:1').label, 'Work');
  await Promise.all([first, second]);
  assert.deepEqual(order, [['claude:1'], ['claude:2']]);
  assert.equal(view.pendingClaudeMoves.size, 0);
  // Ungrouping goes through Claude's holding group, shown as Ungrouped.
  const ungrouping = view.moveClaudeChats(['claude:1'], ':ungrouped');
  assert.equal(view.pendingClaudeMoves.get('claude:1').label, 'Ungrouped');
  await ungrouping;
  assert.equal(view.ungroupTarget.label, 'Ungrouped (Claude)');
  assert.deepEqual(order.at(-1), ['claude:1']);
  assert.deepEqual(info, []);
});

test('Claude chats in “Ungrouped (Claude)” show as ungrouped and that group never appears in the sidebar', () => {
  const { importGroups } = require('../src/claudeGroups');
  const { pickerPlan } = require('../src/claudePicker');
  const a = randomUUID(), b = randomUUID();
  const rows = new Map([['claude:' + a, {}], ['claude:' + b, {}]]);
  const work = { id: randomUUID(), name: 'Work', sessionIds: [a] };
  const hold = { id: randomUUID(), name: 'Ungrouped (Claude)', sessionIds: [b] };
  const prefs = { groups: [], assignments: {} };
  importGroups(prefs, rows, [work, hold]);
  assert.deepEqual(prefs.groups.map(g => g.label), ['Work']);
  assert.equal(prefs.assignments['claude:' + b], undefined);
  // Ungrouping the Work chat: its native move lands it in the holding group.
  importGroups(prefs, rows, [{ ...work, sessionIds: [] }, { ...hold, sessionIds: [b, a] }]);
  assert.deepEqual(prefs.assignments, {});
  assert.deepEqual(prefs.claudeMembership, {});
  // An imported group of that name from an earlier build is dropped.
  const stale = { groups: [{ id: 'old', label: 'Ungrouped (Claude)', nativeClaudeId: hold.id, fromClaude: true }], assignments: { ['claude:' + b]: 'old' }, claudeMembership: { ['claude:' + b]: hold.id } };
  importGroups(stale, rows, [hold]);
  assert.deepEqual([stale.groups, stale.assignments], [[], {}]);
  // The picker reuses the existing holding group, or creates it once.
  assert.deepEqual(pickerPlan([work, hold], { label: 'Ungrouped (Claude)' }), { position: 1, id: hold.id, name: 'Ungrouped (Claude)' });
  assert.deepEqual(pickerPlan([work], { label: 'Ungrouped (Claude)' }), { position: 1, create: 'Ungrouped (Claude)', name: 'Ungrouped (Claude)' });
});

test('Claude Code decides about a chat once it has archived it', () => {
  const { followClaudeArchive } = require('../src/sidebar');
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
  const rows = new Map([a, b, c].map(s => ['claude:' + s, { sessionId: s }]));
  const saved = { ['claude:' + a]: { archived: true }, ['claude:' + b]: { archived: true }, ['claude:' + c]: { archived: false, restoredHere: true } };
  assert.equal(followClaudeArchive(saved, rows, new Set([a, c])), true);
  assert.deepEqual(saved, { ['claude:' + a]: { archived: false }, ['claude:' + b]: { archived: true }, ['claude:' + c]: { archived: false, restoredHere: true } });
  assert.equal(followClaudeArchive(saved, rows, new Set([a, c])), false);
  assert.equal(followClaudeArchive(saved, rows, new Set()), true); // Unarchived in Claude Code.
  assert.deepEqual(saved['claude:' + c], { archived: false });
  assert.equal(followClaudeArchive(undefined, rows, new Set([a])), false);
});

test('Deleting a Claude group does not keep it here for a chat waiting to be archived', () => {
  const { importGroups } = require('../src/claudeGroups');
  const a = randomUUID(), rows = new Map([['claude:' + a, {}]]);
  const work = { id: randomUUID(), name: 'Work', sessionIds: [a] };
  const prefs = { groups: [], assignments: {} };
  importGroups(prefs, rows, [work]);
  const hold = { id: randomUUID(), name: 'Archived (Claude)', sessionIds: [a] };
  importGroups(prefs, rows, [{ ...work, sessionIds: [] }, hold]);
  importGroups(prefs, rows, [hold]);
  assert.deepEqual(prefs.groups, []);
});

test('Claude shortened labels follow saved IDs and reject ambiguous or inferred tabs', t => {
  const { readPanels, matchPanels } = require('../src/claudeGroups');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'panels-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const title = 'Check sample charts in the monthly report';
  const tab = { input: { viewType: 'claudeVSCodePanel' }, label: title.slice(0, 24) + '…' };
  const sessionId = randomUUID(), id = 'claude:' + sessionId;
  const rows = new Map([[id, { sessionId, title }]]);
  assert.equal(matchPanels(rows, [tab]).get(tab), id);
  rows.set('other', { sessionId: randomUUID(), title });
  assert.equal(matchPanels(rows, [tab]).size, 0);
  const db = new DatabaseSync(path.join(dir, 'state.vscdb'));
  db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
  const binding = { title: tab.label, sessionId };
  db.prepare('INSERT INTO ItemTable VALUES (?,?)').run('Anthropic.claude-code',
    Buffer.from(JSON.stringify({ panelTabSessions: [binding] })));
  db.close();
  const saved = readPanels(path.join(dir, 'workspace-chats'));
  assert.equal(matchPanels(rows, [tab], saved).get(tab), id);
  assert.equal(matchPanels(rows, [tab, { ...tab }], saved).size, 0);
  assert.equal(matchPanels(rows, [tab], [{ ...binding, inferred: true }]).size, 0);
  assert.equal(matchPanels(rows, [tab], [{ ...binding, sessionId: randomUUID() }]).size, 0);
});

test('Claude activity does not require a matching editor title', () => {
  for (const [display, mark] of [['running', 'working'], ['waiting', 'waiting']]) {
    const row = { provider: 'Claude', display, observation: { owner: 'present' } };
    assert.equal(sessionStatus(row, false).mark, mark);
    assert.equal(sessionStatus(row, true).mark, mark);
  }
});

test('Claude profile group import isolates folders, repairs local drift and tracks native changes', t => {
  const { readGroups, importGroups } = require('../src/claudeGroups');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'group-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const storage = path.join(dir, 'workspace-chats');
  const db = new DatabaseSync(path.join(dir, 'state.vscdb'));
  db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
  const sid = randomUUID(), chat = 'claude:' + sid, other = randomUUID();
  const group = { id: randomUUID(), name: 'Planning', sessionIds: [sid, other] };
  const root = fs.realpathSync(dir);
  const key = process.platform === 'win32' ? root.toLowerCase() : root;
  db.prepare('INSERT INTO ItemTable VALUES (?,?)').run('Anthropic.claude-code',
    Buffer.from(JSON.stringify({ ['sessionGroups:' + key]: [group] })));
  db.close();
  assert.equal(readGroups(storage, os.tmpdir()), undefined);
  assert.deepEqual(readGroups(storage, os.tmpdir(), []), []);
  assert.equal(readGroups(path.join(dir, 'missing', 'extension'), dir, []), undefined);
  const data = readGroups(storage, dir);
  assert.deepEqual(data, [group]);
  const prefs = { groups: [{ id: 'shared', label: 'Work' }], assignments: { [other]: 'shared' } };
  const rows = new Map([[chat, {}]]);
  const sync = groups => importGroups(prefs, rows, groups);
  assert.ok(sync(data));
  assert.equal(prefs.assignments[chat], prefs.groups[1].id);
  assert.equal(prefs.assignments[other], 'shared');
  assert.equal(prefs.assignments['claude:' + other], undefined);
  prefs.assignments[chat] = 'shared';
  assert.ok(sync(data)); // reconcile a local-only move made by an older build
  assert.equal(prefs.assignments[chat], prefs.groups[1].id);
  assert.equal(sync(data), false);
  assert.ok(sync([{ ...group, name: 'QA' }]));
  assert.equal(prefs.groups[1].label, 'QA');
  assert.ok(sync([{ ...group, sessionIds: [] }, { ...group, id: randomUUID(), name: 'work' }]));
  assert.equal(prefs.groups.length, 2);
  assert.equal(prefs.assignments[chat], 'shared');
  assert.equal(sync(undefined), false);
  assert.ok(sync([]));
  assert.equal(prefs.assignments[chat], undefined);
  assert.deepEqual(prefs.groups, [{ id: 'shared', label: 'Work' }]);
});

test('Claude CLI limits use only labeled usage, with a separate reset per window', () => {
  const { parseUsage, meters } = require('../src/claudeUsage');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = +new Date(2026, 11, 30, 22);
  const rows = parseUsage('Crrent session\x1b[32m██ 12% used Resets 1am (' + tz + ')' +
    'Current week (all models) 33% used Resets Jan 2, 2:30pm (' + tz + ')' +
    'Current week (Fable) 75% left Last 24h 99% used', now);
  assert.deepEqual(rows.map(r=>r.used), [12,33,25]);
  assert.equal(rows[0].reset, +new Date(2026,11,31,1));
  assert.equal(rows[1].reset, +new Date(2027,0,2,14,30));
  assert.match(meters(rows), />12%<.*>33%<.*>25%</);
  assert.doesNotMatch(meters(rows), /left/);
  assert.deepEqual(parseUsage('Usage credits are off. 40% used'), []);
});

test('Claude limits parse when headings carry a promotional multiplier', () => {
  const { parseUsage } = require('../src/claudeUsage');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = +new Date(2026, 11, 30, 22);
  const reset = ' used Resets 1am (' + tz + ')';
  const rows = parseUsage('Current session · 2x\x1b[32m▌X▌ ┃X 7%' + reset +
    'Current week (all models) · Up to 1.5x ██ 42%' + reset +
    'Current week (Fable) ██ 100%' + reset, now);
  assert.deepEqual(rows.map(({ label, used }) => [label, used]),
    [['5-hour limit', 7], ['Weekly limit', 42], ['Fable weekly', 100]]);
  assert.ok(rows.every(row => row.reset === +new Date(2026, 11, 31, 1)));
  assert.equal(parseUsage('Current session · 2x 100% used')[0].used, 100);
  // A partly drawn row must not take the next row's percentage.
  for (const badge of ['', ' · 2x']) {
    assert.deepEqual(parseUsage('Current session' + badge + ' Current week (all models)' + badge + ' 42% used')
      .map(({ label, used }) => [label, used]), [['Weekly limit', 42]]);
  }
  assert.deepEqual(parseUsage('Current session · 2x Last 24h 99% used'), []);
});

test('Claude limits keep a reset that includes its year', () => {
  const { parseUsage } = require('../src/claudeUsage');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = +new Date(2026, 11, 28, 2, 26);
  const reset = (date, at = now) => parseUsage('Current session · 2x 65% used Resets 3:20am (' + tz + ') · 54m of 5h' +
    'Current week (all models) · 2x ▌X 1% used Resets ' + date + ' (' + tz + ') Up to 2x usage until Jan 3', at)
    .find(row => row.label === 'Weekly limit').reset;
  assert.equal(reset('Jan 4, 2027, 2am'), +new Date(2027, 0, 4, 2));
  assert.equal(reset('Jan 4, 2027, 1:59pm'), +new Date(2027, 0, 4, 13, 59));
  assert.equal(reset('Jan 4, 2am'), +new Date(2027, 0, 4, 2));
  assert.equal(reset('Jan 4, 2am', +new Date(2027, 0, 1)), +new Date(2027, 0, 4, 2));
  // An explicit year is never moved to make a stale or distant date fit.
  assert.equal(reset('Jan 4, 2026, 2am'), undefined);
  assert.equal(reset('Jan 4, 2028, 2am'), undefined);
});

test('Claude currency meters preserve the cap and zero remaining without extrapolating from tokens', () => {
  const { parseUsage, meters } = require('../src/claudeUsage');
  for (const text of ['Usage credits $0/$0', 'Usage credits $30', 'Extra usage $20/€80']) assert.deepEqual(parseUsage(text), []);
  for (const [spent, percent, warn] of [[0, 0, false], [100, 40, false], [225, 90, true], [250, 100, true], [260, 100, true]]) {
    const html = meters(parseUsage('Usage credits $' + spent + ' / $250'));
    assert.equal(html.replace(/<[^>]+>/g, ''), 'Usage credits$' + spent + ' / $250');
    assert.ok(html.includes('value="' + percent + '"'));
    assert.equal(html.includes('class="near-limit"'), warn);
    assert.doesNotMatch(html, /%|left|Near limit|Limit reached/);
  }
  assert.ok(meters(parseUsage('Extra usage $3.25 of $150')).includes('>$3.25 / $150<'));
});

test('Codex balances without an allowance appear only in details', () => {
  const { detailsHtml } = require('../src/usageDetails');
  for (const balance of ['0', '12.50', undefined]) {
    const limits = { rateLimits: { credits: { balance, hasCredits: true, unlimited: false } } };
    assert.equal(detailsHtml({ limits, checked: Date.now() }).includes('12.50 credits'), balance === '12.50');
    assert.doesNotMatch(usageHtml(usageRows(limits)), /credits|progress/);
  }
});

const project = path.resolve('project'), neighbor = project + '-old';
const ids = [randomUUID(), randomUUID(), randomUUID()];
const input = (id = ids[0], cwd = project) => ({ id, cwd, name: 'Session', updatedAt: 200, createdAt: 100,
  status: { type: 'notLoaded' } });
const root = new Set([pathKey(project)]);
const row = () => workspaceChat(input(), { revision: '1', firstUnread: null }, root, false);
const vs = { Uri: { file: path => ({ fsPath: path }) }, ViewColumn: { Active: -1 }, window: {}, workspace: { getConfiguration: () => ({ get: key => key === 'claude.syncGroups' }) }, env: {} };
const resolver = Module._load;
let Sidebar, workspaceScope, treeNodes, openChatIds, markerImages;
try {
  Module._load = function (request, parent, ...rest) {
    return request === 'vscode' ? vs : resolver.call(this, request, parent, ...rest);
  };
  ({ Sidebar, workspaceScope } = require('../src/extension'));
  ({ treeNodes, openChatIds } = require('../src/views'));
  ({ markerImages } = require('../src/markers'));
} finally { Module._load = resolver; }

test('Explorer sends the selected local file to Codex without falling back to the active editor', async () => {
  const { commands, menus } = require('../package.json').contributes;
  const command = 'workspaceChats.addToCodexChat';
  assert.equal(commands.find(c => c.command === command).title, 'Codex: Add to Chat');
  assert.equal(menus['explorer/context'].find(c => c.command === command).group, '5_chat@3');
  const selected = { scheme: 'file', fsPath: path.join(project, 'dist', 'index.html') };
  const sidebar = Object.create(Sidebar.prototype);
  sidebar.providers = { codex: true };
  sidebar.sessions = { visible: true };
  const previous = vs.commands, calls = [];
  vs.commands = { executeCommand: (...args) => calls.push(args) };
  try {
    await sidebar.addToCodexChat(selected);
    assert.deepEqual(calls.splice(0), [
      ['chatgpt.addFileToThread', selected], ['workspaceChats.sessions.focus', { preserveFocus: true }],
    ]);
    vs.commands.executeCommand = async name => {
      if (name === 'chatgpt.addFileToThread') throw new Error('attachment failed');
      calls.push(name);
    };
    await assert.rejects(sidebar.addToCodexChat(selected), /attachment failed/);
    assert.deepEqual(calls.splice(0), ['workspaceChats.sessions.focus']);
    vs.commands.executeCommand = (...args) => calls.push(args);
    sidebar.sessions.visible = false;
    await sidebar.addToCodexChat(selected);
    await sidebar.addToCodexChat(undefined);
    await sidebar.addToCodexChat({ scheme: 'untitled' });
    sidebar.providers.codex = false;
    await sidebar.addToCodexChat(selected);
    assert.deepEqual(calls, [['chatgpt.addFileToThread', selected]]);
  } finally { vs.commands = previous; }
});

test('provider selection respects settings and installed extensions independently', () => {
  const { providerSelection } = require('../src/extension');
  const options = values => ({ get: (key, fallback) => values[key] ?? fallback });
  const defaults = providerSelection(options({}), true, true);
  assert.equal(defaults.codex, true);
  assert.equal(defaults.claude, false);
  for (const codex of [true, false]) for (const claude of [true, false]) {
    const settings = options({ 'codex.enabled': codex, 'claude.enabled': claude });
    for (const installed of [true, false]) {
      const mode = providerSelection(settings, installed, !installed);
      assert.equal(mode.codex, codex && installed);
      assert.equal(mode.claude, claude && !installed);
      assert.equal(mode.missingCodex, codex && !installed);
      assert.equal(mode.missingClaude, claude && installed);
    }
    const both = providerSelection(settings, true, true);
    assert.equal(both.codex, codex);
    assert.equal(both.claude, claude);
  }
});

test('Claude-only bypasses Codex usage, history, pending archives, group sync and new drafts', async () => {
  const model = Object.create(Sidebar.prototype);
  const calls = [];
  model.providers = { codex: false, claude: true };
  model.scope = { folders: [project] };
  model.startupPhase = 'ready';
  model.sessions = { renderUsage() {}, refreshClaude: () => calls.push('refresh'), handleAction: m => calls.push(m) };
  model.refreshUsage = model.load = model.sectionsEnabled = () => assert.fail('Codex path called');
  await model.refresh(true);
  await model.refreshHistory();
  await model.syncGroups();
  await model.newChat();
  await model.newChat('group');
  assert.deepEqual(calls, ['refresh', { type: 'toolbar', command: 'newClaude' }, { type: 'newGroupClaude', id: 'group' }]);
  assert.throws(() => model.backend(), /Enable Codex/);
});

test('Claude usage accepts a redraw but requires the built-in command description', () => {
  const { usageSuggested } = require('../src/claudeUsage');
  assert.ok(usageSuggested('/usage Show session cost, plan usage'));
  assert.ok(usageSuggested('/usage>/usage\x1b[0mXShow session cost, plan usage, and activity'));
  assert.ok(!usageSuggested('/usage Trust this folder?'));
  assert.ok(!usageSuggested('/usage-custom Show session cost, plan usage'));
});

test('Claude usage reuses a successful folder in empty windows without changing history scope', async t => {
  const usage = require('../src/claudeUsage');
  const { SidebarView } = require('../src/sidebar');
  const read = usage.readUsage;
  t.after(() => { usage.readUsage = read; });
  const calls = [];
  let saved;
  usage.readUsage = async (_, cwd) => { calls.push(cwd); return [{ label: 'Weekly limit', used: 21 }]; };
  const view = Object.assign(Object.create(SidebarView.prototype), {
    ready: true, renderProviders() {}, model: { providers: { claude: true }, scope: { folders: [project] },
      context: { globalState: { get: () => saved, update: async (_, value) => { saved = value; } } } }
  });
  Object.defineProperty(view, 'visible', { value: true });
  await view.checkClaudeUsage(true);
  view.model.scope = { noFolder: true, folders: [os.homedir()] };
  await view.checkClaudeUsage(true);
  assert.deepEqual(calls, [project, project]);
  assert.deepEqual(view.model.scope.folders, [os.homedir()]);
});

test('empty window recovers a newer Claude report before retry, without shared in-memory state', async t => {
  const usage = require('../src/claudeUsage');
  const { SidebarView } = require('../src/sidebar');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-share-'));
  const original = usage.readUsage;
  const auth = usage.readAccount;
  usage.readAccount = async () => ({ label: 'demo@example.invalid', identity: 'demo' });
  t.after(() => { usage.readAccount = auth; });
  t.after(() => { usage.readUsage = original; fs.rmSync(dir, { recursive: true, force: true }); });
  const calls = [];
  usage.readUsage = async (_, cwd) => {
    calls.push(cwd);
    return cwd === project ? [{ label: 'Weekly limit', used: 22, reset: Date.now() + 3600000, secret: 'excluded' }] : [];
  };
  function windowFor(scope) {
    const model = { providers: { claude: true }, scope, context: {
      globalStorageUri: { fsPath: dir }, globalState: { get: () => undefined, update: async () => {} }
    } };
    const view = Object.assign(Object.create(SidebarView.prototype), { ready: true, renderProviders() {}, model });
    Object.defineProperty(view, 'visible', { value: true });
    return view;
  }
  const root = { noFolder: true, folders: [os.homedir()] };
  const empty = windowFor(root);
  await empty.checkClaudeUsage();
  assert.deepEqual(empty.accountWindows, []);
  const folder = windowFor({ folders: [project] });
  await folder.checkClaudeUsage();
  for (const view of [empty, windowFor(root)]) {
    await view.checkClaudeUsage();
    assert.equal(view.checkedClaude, folder.checkedClaude);
    assert.equal(view.accountWindows[0].used, 22);
    assert.equal(view.accountWindows[0].secret, undefined);
  }
  assert.deepEqual(calls, [os.homedir(), project]);
  assert.equal(usage.readSnapshot(path.join(dir, 'demo'), folder.checkedClaude + 89999).rows[0].used, 22);
  assert.equal(usage.readSnapshot(path.join(dir, 'demo'), folder.checkedClaude + 90000), undefined);
  const next = windowFor({ folders: [project] });
  await next.checkClaudeUsage();
  assert.equal(calls.length, 2);
  await next.checkClaudeUsage(true);
  assert.equal(calls.length, 3);
  usage.readAccount = async () => ({ label: 'other@example.invalid', identity: 'other' });
  await empty.checkClaudeUsage(true);
  assert.deepEqual(empty.accountWindows, []);
  assert.equal(empty.checkedClaude, undefined);
  const release = usage.claimProbe(dir);
  assert.equal(usage.claimProbe(dir), undefined);
  release();
  usage.claimProbe(dir)();
  await usage.shareSnapshot(dir, Date.now(), [{ label: 'Weekly limit', used: 22, reset: Date.now() - 1 }]);
  assert.equal(usage.readSnapshot(dir), undefined);
});

test('inline group creation validates names, inserts first and acknowledges the temporary row', async () => {
  const { SidebarView } = require('../src/sidebar');
  const model = Object.assign(Object.create(Sidebar.prototype), {
    preferences: { groups: [{ id: 'old', label: 'Existing' }] }, save: async () => {}, syncGroups: async () => {}
  });
  const results = [];
  const view = Object.assign(Object.create(SidebarView.prototype), { model,
    view: { webview: { postMessage: msg => results.push(msg) } } });
  for (const name of [' ', 'existing', 'New group']) await view.handleAction({ type: 'createGroup', id: ':create', name });
  assert.deepEqual(results.map(r => !!r.error), [true, true, false]);
  assert.equal(results[2].id, ':create');
  assert.deepEqual(model.preferences.groups.map(g => g.label), ['New group', 'Existing']);
});

test('no-folder Claude history reads only the home transcript bucket and exact cwd', async t => {
  const { loadClaude } = require('../src/claude');
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-claude-'));
  t.after(() => fs.rmSync(config, { recursive: true, force: true }));
  const home = os.homedir();
  const dir = path.join(config, 'projects', home.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  for (const [sessionId, cwd] of [[ids[0], home], [ids[1], path.join(home, 'other')]]) {
    const message = { id: 'test', usage: { output_tokens: 8 } };
    fs.writeFileSync(path.join(dir, sessionId + '.jsonl'), JSON.stringify({ type: 'assistant', sessionId, cwd, message }));
  }
  const { rows } = await loadClaude([home], new Map(), config);
  assert.deepEqual([...rows.keys()], ['claude:' + ids[0]]);
});

test('Claude totals isolate workspaces and count repeated assistant messages once', async t => {
  const { loadClaude } = require('../src/claude');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-claude-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  for (const [sessionId, cwd] of [[ids[0], project], [ids[1], neighbor]]) {
    const event = { sessionId, cwd, type: 'assistant', message: { id: 'same', usage: { output_tokens: 100, cache_read_input_tokens: 20 } } };
    const lines = [event, event, { type: 'ai-title', sessionId, aiTitle: 'Test workspace' }];
    fs.writeFileSync(path.join(dir, sessionId + '.jsonl'), lines.map(x => JSON.stringify(x)).join('\n') + '\n{');
  }
  const cache = new Map();
  const { rows } = await loadClaude([project], cache, home);
  assert.equal(rows.size, 1);
  const row = rows.get('claude:' + ids[0]);
  assert.equal(row.tokens, 120);
  assert.equal(row.title, 'Test workspace');
  const sessions = path.join(home, 'sessions');
  fs.mkdirSync(sessions);
  const live = path.join(sessions, process.pid + '.json');
  for (const [status, expected] of [['busy', 'running'], ['waiting', 'waiting'], ['idle', 'idle']]) {
    fs.writeFileSync(live, JSON.stringify({ pid: process.pid, sessionId: ids[0], cwd: project, status }));
    const current = (await loadClaude([project], cache, home)).rows.get(row.id);
    assert.equal(current.display, expected);
    if (status === 'waiting') assert.equal(sessionStatus(current, true).mark, 'waiting');
  }
  fs.writeFileSync(live, JSON.stringify({ pid: process.pid, sessionId: ids[0], cwd: neighbor, status: 'busy' }));
  assert.equal((await loadClaude([project], cache, home)).rows.get(row.id).display, 'unknown');
  fs.unlinkSync(live);
  assert.equal((await loadClaude([project], cache, home)).rows.get(row.id).display, 'unknown');
  assert.equal((await loadClaude([], cache, home)).rows.size, 0);
  assert.equal(cache.size, 0);
});

test('Claude row selection resumes the exact session in the native editor only', async t => {
  const { SidebarView } = require('../src/sidebar');
  const view = Object.create(SidebarView.prototype);
  const calls = [], row = { cwd: project, sessionId: ids[0], provider: 'Claude', title: 'Fix tests', named: true };
  const action = { type: 'openClaude', id: 'claude:' + ids[0] };
  const saved = { commands: vs.commands, extensions: vs.extensions, workspace: vs.workspace };
  vs.workspace = { getConfiguration: () => ({ get: key => key === 'autoTitleEmoji' ? true : '🧪 Otherwise' }) };
  view.renameClaude = () => calls.push('unexpected rename');
  t.after(() => Object.assign(vs, saved));
  view.model = { scope: { folders: [project] } };
  view.claudeScope = view.model.scope;
  view.model.preferences = {};
  view.claudeRows = new Map([[action.id, row]]);
  vs.commands = { executeCommand: (...args) => calls.push(args) };
  vs.extensions = { getExtension: () => undefined };
  view.claudeEnabled = () => false;
  await view.handleAction(action);
  view.claudeEnabled = () => true;
  await view.handleAction({ ...action, id: 'unknown' });
  assert.deepEqual(calls, []);
  await view.handleAction(action);
  assert.deepEqual(calls.pop(), ['workbench.extensions.search', '@id:anthropic.claude-code']);
  vs.extensions.getExtension = () => ({ activate: async () => {} });
  await view.handleAction(action);
  assert.deepEqual(calls.pop(), ['claude-vscode.editor.open', row.sessionId, undefined, vs.ViewColumn.Active]);
  assert.equal(view.sidebarEmoji(view.claudeRow(action.id)), '🧪');
  assert.equal(view.claudeRow(action.id).title, 'Fix tests');
  vs.extensions.getExtension = () => ({ activate: async () => { view.model.scope.folders = [neighbor]; } });
  await view.handleAction(action);
  assert.deepEqual(calls, []);
  view.model.scope.folders = [project];
  vs.extensions.getExtension = () => ({ activate: async () => {} });
  vs.commands.executeCommand = async () => { throw Error('unsupported'); };
  await assert.rejects(view.handleAction(action), /Session History/);
});

test('Claude organization survives refresh and never enters the Codex section queue', async t => {
  const { Sidebar } = require('../src/extension');
  const { SidebarView } = require('../src/sidebar');
  const model = Object.create(Sidebar.prototype);
  const view = model.sessions = Object.create(SidebarView.prototype);
  const id = 'claude:' + ids[0];
  view.model = model;
  view.claudeScope = model.scope = { folders: [project] };
  view.claudeEnabled = () => true;
  const row = { id, provider: 'Claude', sessionId: ids[0], cwd: project, title: 'Fix tests' };
  view.claudeRows = new Map([[id, row]]);
  const original = vs.workspace;
  t.after(() => { vs.workspace = original; });
  vs.workspace = { getConfiguration: () => ({ get: key => key === 'autoTitleEmoji' || key === 'claude.syncGroups' ? true : '🧪 Otherwise' }) };
  const originalWindow = vs.window;
  t.after(() => { vs.window = originalWindow; });
  const moves = [];
  view.moveClaudeChats = async (...args) => moves.push(args);
  model.preferences = { pins: [], groups: [{ id: 'work', label: 'Work' }], sectionMoves: {}, assignments: {} };
  model.rows = new Map([[ids[0], { archived: false }]]);
  let sync = 0;
  model.syncGroups = async () => { sync++; };
  model.save = async () => { model.preferences = structuredClone(model.preferences); };
  const action = command => view.handleAction({ type: 'rowCommand', command, id });
  assert.equal(view.claudeRow(id).title, 'Fix tests');
  await view.handleAction({ type: 'move', ids: [id, ids[0]], group: 'work' });
  assert.deepEqual(moves, [[[id], 'work']]);
  assert.equal(model.preferences.assignments[id], undefined);
  const { importGroups } = require('../src/claudeGroups');
  const native = { id: randomUUID(), name: 'Work', sessionIds: [row.sessionId] };
  importGroups(model.preferences, view.claudeRows, [native]);
  assert.deepEqual(model.preferences.assignments, { [id]: 'work', [ids[0]]: 'work' });
  assert.deepEqual(Object.keys(model.preferences.sectionMoves), [ids[0]]);
  await action('pin');
  assert.deepEqual(model.preferences.pins, [id]);
  await action('markUnread');
  assert.equal(view.claudeRow(id).display, 'unread');
  await action('markRead');
  assert.equal(view.claudeRow(id).display, undefined);
  await view.changeClaude(id, { title: 'Manual title' }); // Saved by an earlier version.
  await view.handleAction({ type: 'archive', id });
  view.claudeRows.set(id, { ...row, title: 'Updated elsewhere' });
  assert.equal(view.claudeRow(id).archived, true);
  await model.assignChats([id], ':ungrouped');
  assert.equal(model.preferences.assignments[id], 'work');
  await action('restore');
  assert.equal(view.claudeRow(id).archived, false);
  assert.equal(view.claudeRow(id).title, 'Manual title');
  await action('unpin');
  await model.assignChats([id], ':ungrouped');
  assert.equal(sync, 1);
  assert.equal(model.preferences.assignments[id], 'work');
  importGroups(model.preferences, view.claudeRows, []);
  assert.equal(model.preferences.assignments[id], undefined);
  assert.deepEqual(model.preferences.pins, []);
  model.scope = { folders: [neighbor] };
  assert.equal(view.claudeRow(id), undefined);
  assert.equal(row.title, 'Fix tests');
});

test('Claude group drafts require a new session and an unambiguous matching editor', async t => {
  const { SidebarView } = require('../src/sidebar');
  const view = Object.create(SidebarView.prototype);
  const tab = { label: 'Project work', input: { viewType: 'claudeVSCodePanel' } };
  const previous = vs.window.tabGroups;
  t.after(() => { vs.window.tabGroups = previous; });
  vs.window.tabGroups = { all: [{ tabs: [tab] }] };
  const scope = { folders: [project] };
  const calls = [];
  view.model = { scope, preferences: { groups: [{ id: 'work' }], assignments: {} },
    assignChats: async (...args) => calls.push(args) };
  const id = 'claude:' + ids[0];
  view.groupDrafts = new Map([[tab, { scope, group: 'work', known: new Set(), start: 100 }]]);
  view.claudeRows = new Map([[id, { id, title: tab.label, created: 80 }]]);
  await view.assignClaudeDrafts();
  view.claudeRows.set(id, { id, title: tab.label, created: 120 });
  view.claudeRows.set('duplicate', { title: tab.label });
  await view.assignClaudeDrafts();
  assert.deepEqual(calls, []);
  view.claudeRows.delete('duplicate');
  await view.assignClaudeDrafts();
  assert.deepEqual(calls, [[[id], 'work']]);
  assert.equal(view.groupDrafts.size, 0);
});

test('Claude create uses the official extension only when the user enables it', async () => {
  const { SidebarView } = require('../src/sidebar');
  const view = Object.create(SidebarView.prototype);
  const calls = [];
  view.model = { scope: {} };
  const previousCommands = vs.commands, previousExtensions = vs.extensions;
  vs.commands = { executeCommand: (...args) => calls.push(args) };
  try {
    view.claudeEnabled = () => false;
    await view.handleAction({ type: 'toolbar', command: 'newClaude' });
    assert.deepEqual(calls, []);
    view.claudeEnabled = () => true;
    vs.extensions = { getExtension: () => undefined };
    await view.handleAction({ type: 'toolbar', command: 'newClaude' });
    assert.deepEqual(calls.pop(), ['workbench.extensions.search', '@id:anthropic.claude-code']);
    vs.extensions.getExtension = id => ({ activate: async () => calls.push([id]) });
    await view.handleAction({ type: 'toolbar', command: 'newClaude' });
    assert.deepEqual(calls, [['anthropic.claude-code'], ['claude-vscode.editor.open', undefined, undefined, vs.ViewColumn.Active]]);
  } finally { vs.commands = previousCommands; vs.extensions = previousExtensions; }
});

test('exact normalized roots, Windows namespaced drive and UNC, POSIX case and neighboring folders', () => {
  assert.equal(pathKey('\\\\?\\D:\\Case\\Dir\\', 'win32'), pathKey('d:/case/DIR', 'win32'));
  assert.equal(pathKey('\\\\?\\UNC\\srv\\Share\\Proj', 'win32'), pathKey('\\\\srv\\share\\proj', 'win32'));
  assert.notEqual(pathKey('/Case', 'linux'), pathKey('/case', 'linux'));
  assert.equal(pathKey('relative', 'win32'), '');
  for (const other of [neighbor, path.join(project, 'child'), path.dirname(project)]) assert.equal(workspaceChat(input(ids[0], other), null, root, false), undefined);
  assert.equal(workspaceChat(input(), null, new Set(), false), undefined);
  assert.equal(workspaceChat(input('../secret'), null, root, false), undefined);
  assert.equal(workspaceChat(input(), null, root, false).id, ids[0]);
  assert.equal(validId(undefined), false);
  assert.equal(plain('  A\nB\u202eC '), 'A B C');
});

test('a failed Codex usage refresh clears the previous account from the footer', async () => {
  const sidebar = Object.assign(Object.create(Sidebar.prototype), {
    epoch: 1, accountLabel: 'previous@example.invalid', resetLimits: { accountId: 'old' },
    backend: () => ({
      usage: async () => { throw new Error('Usage unavailable'); },
      accountLabel: async () => undefined,
    }),
    renderUsage() { this.footer = usageHtml(this.usageRows, this.accountLabel); },
  });
  await sidebar.refreshUsage(true);
  assert.equal(sidebar.accountLabel, undefined);
  assert.equal(sidebar.resetLimits, undefined);
  assert.match(sidebar.footer, /Usage unavailable/);
  assert.match(sidebar.footer, />Codex<\/span>/);
  assert.doesNotMatch(sidebar.footer, /previous@example/);
});

test('an open usage report picks up new daily totals during the normal allowance poll', async () => {
  let calls = 0;
  const check = { limits: {}, checked: 1 };
  const activity = { dailyUsageBuckets: [{ startDate: '2026-12-08', tokens: 100 }] };
  const sidebar = Object.assign(Object.create(Sidebar.prototype), {
    details: check, epoch: 1, context: { globalState: { get() {}, async update() {} } },
    backend: () => ({ usage: async () => ({accountId:'sample'}), accountLabel: async () => undefined,
      tokenUsage: async () => { calls++; return activity; } }),
    renderUsage() {}, sessions: { renderDetails() {} },
  });
  await sidebar.refreshUsage(true);
  assert.equal(check.activity, activity);
  assert.ok(check.checked > 1);
  sidebar.details = undefined;
  await sidebar.refreshUsage(true);
  assert.equal(calls, 1);
});

test('last viewed chat survives file tabs and ignores stale membership results', async () => {
  const state = new Map();
  const sidebar = Object.assign(Object.create(Sidebar.prototype), {
    context: { workspaceState: { get: key => state.get(key), update: (key, value) => state.set(key, value) } },
    rows: new Map([[ids[1], { id: ids[1], archived: false }]]),
    scope: { folders: [project] }, epoch: 1,
  });
  let finish;
  sidebar.member = () => new Promise(resolve => { finish = resolve; });
  const pending = sidebar.rememberChat(ids[0]);
  await sidebar.rememberChat(ids[1]);
  await sidebar.rememberChat(undefined);
  finish({ id: ids[0], archived: false });
  await pending;
  assert.deepEqual([...state.values()], [ids[1]]);
  sidebar.rows.set(ids[2], { id: ids[2], archived: true });
  await sidebar.rememberChat(ids[2]);
  assert.deepEqual([...state.values()], [ids[1]]);
});

test('the last viewed Claude chat is remembered and restored ahead of an older Codex chat', async t => {
  const claudeId = 'claude:' + ids[1];
  const savedWorkspace = vs.workspace, savedTabs = vs.window.tabGroups;
  t.after(() => { vs.workspace = savedWorkspace; vs.window.tabGroups = savedTabs; });
  vs.workspace = { getConfiguration: () => ({ get: () => true }) };
  const claudeTab = { input: { viewType: 'mainThreadWebview-claudeVSCodePanel' } }, other = { input: {} };
  const group = { activeTab: other };
  vs.window.tabGroups = { all: [group], activeTabGroup: group };
  const state = new Map([['workspaceChats.lastViewedChat', ids[0]]]);
  const opened = [];
  const rows = new Map([[claudeId, { id: claudeId, archived: false }]]);
  const sessions = { claudeScope: undefined, claudeRow: id => rows.get(id),
    claudeTabs: () => new Map(group.activeTab === claudeTab ? [[claudeTab, claudeId]] : []),
    refreshClaude: async () => { sessions.claudeScope = sidebar.scope; },
    handleAction: async message => { opened.push(message); group.activeTab = claudeTab; } };
  const sidebar = Object.assign(Object.create(Sidebar.prototype), {
    scope: { folders: [project] }, preferences: {}, epoch: 1, startupPhase: 'loading', sessions,
    providers: { codex: true, claude: true }, rows: new Map(),
    context: { workspaceState: { get: key => state.get(key), update: async (key, value) => { if (value === undefined) state.delete(key); else state.set(key, value); } } },
    member: async () => { throw Error('Codex lookup must not run for a Claude chat'); }, recordActive() {},
    refreshHistory: async () => { throw Error('Claude restore must not wait for Codex history'); },
  });
  // Selecting the Claude tab records it as the last viewed chat.
  group.activeTab = claudeTab;
  await sidebar.rememberChat(sidebar.activeLastChat());
  assert.equal(state.get('workspaceChats.lastViewedChat'), claudeId);
  // After a reload with the native tab already active, nothing reopens.
  sessions.claudeScope = undefined;
  await sidebar.restoreLastChat();
  assert.deepEqual(opened, []);
  // With another editor active, the Claude chat reopens in its native tab.
  sidebar.lastCandidate = undefined;
  group.activeTab = other; sessions.claudeScope = undefined;
  await sidebar.restoreLastChat();
  assert.deepEqual(opened, [{ type: 'openClaude', id: claudeId }]);
  assert.equal(state.get('workspaceChats.lastViewedChat'), claudeId);
  // A deleted or archived Claude chat is forgotten instead of restored.
  rows.set(claudeId, { id: claudeId, archived: true });
  group.activeTab = other; sessions.claudeScope = undefined;
  await sidebar.restoreLastChat();
  assert.equal(opened.length, 1);
  assert.equal(state.has('workspaceChats.lastViewedChat'), false);
  // Archived Claude chats are not remembered.
  sidebar.lastCandidate = undefined; group.activeTab = claudeTab;
  await sidebar.rememberChat(claudeId);
  assert.equal(state.has('workspaceChats.lastViewedChat'), false);
});

test('startup skips a missing chat and yields to a newly selected editor during lookup', async (t) => {
  const group = { activeTab: {} };
  const savedWorkspace = vs.workspace;
  vs.workspace = { getConfiguration: () => ({ get: () => true }) };
  t.after(() => { vs.workspace = savedWorkspace; });
  const warnings = t.mock.method(console, 'warn', () => {});
  const savedTabs = vs.window.tabGroups;
  vs.window.tabGroups = { all: [group], activeTabGroup: group };
  t.after(() => { vs.window.tabGroups = savedTabs; });
  let saved = ids[0], finish;
  const sidebar = Object.assign(Object.create(Sidebar.prototype), {
    scope: { folders: [project] }, preferences: {}, epoch: 1, startupPhase: 'ready',
    context: { workspaceState: { get: () => saved, update: (_, value) => { saved = value; } } },
    member: () => new Promise(resolve => { finish = resolve; }), recordActive() {},
  });
  const restore = sidebar.restoreLastChat();
  group.activeTab = {};
  finish({ id: ids[0] });
  await restore;
  assert.equal(saved, ids[0]);
  const missing = sidebar.restoreLastChat();
  finish(undefined);
  await missing;
  assert.equal(saved, undefined);
  assert.equal(warnings.mock.callCount(), 0);
});

test('last-chat restore respects the setting and waits for native startup before opening the saved chat', async t => {
  const saved = { workspace: vs.workspace, window: vs.window, commands: vs.commands, Uri: vs.Uri };
  t.after(() => Object.assign(vs, saved));
  const group = { tabs: [] };
  vs.window = { tabGroups: { all: [group], activeTabGroup: group } };
  vs.Uri = { from: uri => uri };
  for (const enabled of [true, false]) for (const ready of [true, false]) {
    const opened = [];
    vs.commands = { executeCommand: (command, uri) => opened.push([command, uri.path]) };
    vs.workspace = { getConfiguration: () => ({ get: key => key === 'restoreLastChatOnStartup' && enabled }) };
    let release;
    const sidebar = Object.assign(Object.create(Sidebar.prototype), {
      scope: { folders: [project] }, preferences: {}, epoch: 1, startupPhase: 'ready',
      nativeStartup: new Promise(resolve => { release = resolve; }),
      context: { workspaceState: { get: () => ids[0] } },
      member: async () => ({ id: ids[0] }), recordActive() {},
    });
    const task = sidebar.restoreLastChat();
    await Promise.resolve();
    assert.deepEqual(opened, []);
    release(ready);
    await task;
    assert.deepEqual(opened, enabled && ready ? [['vscode.openWith', '/local/' + ids[0]]] : []);
  }
});

test('startup restoration waits for history and yields when VS Code restores an editor into an empty group', async t => {
  const group = { activeTab: undefined };
  const savedWorkspace = vs.workspace, savedTabs = vs.window.tabGroups;
  vs.workspace = { getConfiguration: () => ({ get: () => true }) };
  vs.window.tabGroups = { all: [group], activeTabGroup: group };
  t.after(() => { vs.workspace = savedWorkspace; vs.window.tabGroups = savedTabs; });
  for (const outcome of ['ready', 'failed', 'selected']) {
    let release, lookups = 0;
    group.activeTab = undefined;
    const sidebar = Object.assign(Object.create(Sidebar.prototype), {
      scope: { folders: [project] }, preferences: {}, epoch: 1, startupPhase: 'loading',
      context: { workspaceState: { get: () => ids[0], update() {} } },
      refreshHistory: () => new Promise(resolve => { release = resolve; }),
      member: async () => { lookups++; }, recordActive() {},
    });
    const task = sidebar.restoreLastChat();
    assert.equal(lookups, 0);
    if (outcome === 'selected') group.activeTab = {};
    sidebar.startupPhase = outcome === 'failed' ? 'error' : 'ready';
    release(); await task;
    assert.equal(lookups, outcome === 'ready' ? 1 : 0);
  }
});

test('both new-chat buttons wait for startup and stop if history fails or the workspace changes', async () => {
  for (const group of [undefined, 'demo-group']) {
    let release;
    const sidebar = Object.assign(Object.create(Sidebar.prototype), {
      scope: { folders: [project] }, startupPhase: 'loading', epoch: 1,
      refresh: () => new Promise(resolve => { release = resolve; }),
    });
    const pending = sidebar.newChat(group);
    sidebar.startupPhase = 'error';
    sidebar.startupMessage = 'History unavailable';
    release();
    await assert.rejects(pending, /History unavailable/);
    const retry = sidebar.newChat(group);
    sidebar.epoch++;
    release();
    assert.equal(await retry, undefined);
  }
});

test('native Codex drafts only link one fresh unassigned chat to the active editor', async t => {
  const { tabChatId } = require('../src/views');
  const original = vs.window;
  t.after(() => { vs.window = original; });
  const group = { tabs: [] };
  vs.window = { tabGroups: { activeTabGroup: group, all: [group] }, showWarningMessage() {} };
  const draft = { groupId: 'team', start: 100 };
  const row = { id: ids[0], created: 101 };
  for (const reason of ['several', 'old', 'other tab', 'moved', 'assigned', 'open', 'removed', 'eligible']) {
    const tab = {};
    group.tabs = [tab];
    group.activeTab = reason === 'other tab' ? {} : tab;
    const m = Object.assign(Object.create(Sidebar.prototype), {
      nativeDrafts: new Map([[tab, draft]]), newTitleTabs: new Set(), openIds: new Set(),
      preferences: { groups: reason === 'removed' ? [] : [{ id: 'team' }], assignments: {}, sectionMoves: {} },
      save: async () => {}, rememberChat() {},
    });
    const rows = [{ ...row }];
    if (reason === 'several') rows.push({ id: ids[1], created: 102 });
    if (reason === 'old') rows[0].created = 99;
    if (reason === 'moved') rows[0].sectionId = 'existing';
    if (reason === 'assigned') m.preferences.assignments[row.id] = 'other';
    if (reason === 'open') m.openIds.add(row.id);
    await m.matchNativeDraft(tab, draft, rows, { [row.id]: { local: true } });
    assert.equal(m.nativeDrafts.size, 0);
    assert.equal(tabChatId(tab), ['eligible', 'removed'].includes(reason) ? row.id : undefined, reason);
    assert.equal(m.preferences.assignments[row.id], reason === 'eligible' ? 'team' : reason === 'assigned' ? 'other' : undefined);
    assert.deepEqual(m.preferences.sectionMoves, reason === 'eligible' ? { [row.id]: {} } : {});
  }
});

test('native drafts ignore threads started while another editor was selected and expire when closed', () => {
  const { tabGroups } = vs.window;
  const tab = {}, group = { tabs: [tab], activeTab: {} };
  const draft = { start: 100 }, m = Object.assign(Object.create(Sidebar.prototype), { nativeDrafts: new Map([[tab, draft]]) });
  try {
    vs.window.tabGroups = { all: [group], activeTabGroup: group };
    m.syncNativeDrafts();
    assert.equal(draft.start, undefined);
    group.activeTab = tab;
    m.syncNativeDrafts();
    assert.ok(draft.start > 100);
    group.tabs = [];
    m.syncNativeDrafts();
    assert.equal(m.nativeDrafts.size, 0);
  } finally { vs.window.tabGroups = tabGroups; }
});

test('trusted empty windows use home, while remote, virtual, untrusted and WSL windows stay blocked', () => {
  vs.workspace.isTrusted = false; vs.workspace.workspaceFolders = [];
  assert.deepEqual(workspaceScope().folders, []);
  vs.workspace.isTrusted = true;
  vs.workspace.getConfiguration = () => ({ get: () => false });
  assert.deepEqual(workspaceScope(), { folders: [os.homedir()], noFolder: true });
  vs.workspace.workspaceFolders = undefined;
  assert.deepEqual(workspaceScope(false).folders, [os.homedir()]);
  vs.env.remoteName = 'ssh-remote';
  assert.deepEqual(workspaceScope().folders, []);
  vs.env.remoteName = undefined;
  vs.workspace.workspaceFolders = [{ uri: { scheme: 'file', fsPath: project } }];
  vs.workspace.getConfiguration = () => ({ get: () => false });
  vs.env.remoteName = 'ssh-remote';
  assert.deepEqual(workspaceScope().folders, []);
  vs.env.remoteName = undefined;
  vs.workspace.workspaceFolders.push({ uri: { scheme: 'memfs' } });
  assert.deepEqual(workspaceScope().folders, []);
  vs.workspace.workspaceFolders.pop();
  assert.deepEqual(workspaceScope().folders, [project]);
  if (process.platform === 'win32') {
    vs.workspace.getConfiguration = () => ({ get: () => true });
    assert.deepEqual(workspaceScope().folders, []);
  }
});

test('Codex previews yield to provider names and sidebar emoji rules use the chat folder', t => {
  const { SidebarView } = require('../src/sidebar');
  const view = Object.create(SidebarView.prototype);
  const workspace = vs.workspace;
  t.after(() => { vs.workspace = workspace; });
  const second = { fsPath: neighbor };
  vs.workspace = { workspaceFolders: [{ uri: second }], getConfiguration: (_, uri) => ({
    get: key => key === 'autoTitleEmoji' || (uri === second ? '📚 Otherwise' : '🔑 Otherwise'),
  }) };
  for (const originator of ['workspace_chats', 'codex_vscode']) {
    const preview = 'Please review the sample configuration and explain which option handles our integration tests.';
    const raw = { ...input(), name: null, preview, originator };
    const chat = workspaceChat(raw, undefined, root, false);
    assert.ok(chat.title.endsWith('…') && Array.from(chat.title).length <= 54);
    assert.equal(chat.savedName, null);
    const link = { ...raw, preview: 'Check https://example.invalid/?key=private for details' };
    assert.equal(workspaceChat(link, undefined, root, false).title, 'Check … for details');
    assert.equal(view.sidebarEmoji(chat), undefined);
    const name = 'Review the test configuration';
    const named = workspaceChat({ ...raw, name }, undefined, root, false);
    assert.equal(view.sidebarEmoji(named), '🔑');
    assert.equal(view.sidebarEmoji({ ...named, cwd: path.toNamespacedPath(neighbor) }), '📚');
    assert.equal(named.title, name);
    assert.equal(named.savedName, name);
  }
});

test('empty-window Codex history includes exact home and explicit projectless IDs only', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-window-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, '.codex-global-state.json');
  const client = Object.assign(Object.create(Codex.prototype), { noFolder: true, codexHome: home });
  const child = path.join(home, 'unrelated');
  client.request = async (_, p) => {
    assert.equal(p.currentAccountOnly, true);
    return { data: [input(ids[0], home), input(ids[1], project), input(ids[2], child)] };
  };
  fs.writeFileSync(file, JSON.stringify({ 'projectless-thread-ids': [ids[1], 'invalid'] }));
  assert.deepEqual((await client.list([home])).map(r => r.id), ids.slice(0, 2));
  assert.deepEqual(await client.list([home], false, ids[2]), []);
  assert.equal((await client.list([home], true, ids[1]))[0].archived, true);
  client.noFolder = false;
  assert.deepEqual((await client.list([home])).map(r => r.id), [ids[0]]);
  client.noFolder = true;
  fs.writeFileSync(file, '{');
  assert.deepEqual((await client.list([home])).map(r => r.id), [ids[0]]);
});

test('a mapped drive includes its UNC history alongside Claude without a custom group', { skip: process.platform !== 'win32' }, async t => {
  const drive = 'Z:\\demo', share = '\\\\files.example.invalid\\projects\\demo';
  const stored = path.toNamespacedPath(share);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mapped-workspace-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const client = Object.assign(Object.create(Codex.prototype), { codexHome: home });
  const db = new DatabaseSync(path.join(home, 'state_5.sqlite'));
  db.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, archived INTEGER, cwd TEXT)');
  const insert = db.prepare('INSERT INTO threads VALUES (?, ?, ?)');
  insert.run(ids[0], 0, stored.toUpperCase());
  insert.run(ids[1], 0, share);
  insert.run(ids[2], 0, stored + '-old');
  const hidden = randomUUID(), moved = randomUUID(), archived = randomUUID();
  insert.run(hidden, 0, stored);
  insert.run(moved, 0, stored);
  insert.run(archived, 1, stored);
  db.close();
  const model = { rows: new Map(), preferences: { groups: [], assignments: {}, pins: [], sort: 'updated' } };
  assert.deepEqual(treeNodes(model), []);
  const claude = 'claude:' + ids[2];
  model.rows.set(claude, { id: claude, provider: 'Claude', updated: 100 });
  let online = true;
  t.mock.method(fs.promises, 'realpath', async folder => {
    assert.equal(folder, drive);
    if (!online) throw new Error('Unavailable');
    return share;
  });
  client.request = async (method, params) => {
    assert.equal(method, 'thread/list');
    assert.equal(params.currentAccountOnly, true);
    if (params.includedThreadIds) {
      assert.equal(params.cwd, undefined);
      assert.equal(params.useStateDbOnly, true);
      if (params.archived) {
        assert.deepEqual(params.includedThreadIds, [archived]);
        return { data: [input(archived, share)] };
      }
      assert.deepEqual(params.includedThreadIds.sort(), [ids[0], hidden, moved].sort());
      // The account cannot see hidden, and moved now belongs to a different folder.
      return { data: [input(ids[0], share), input(moved, share + '-old'), input(ids[2], share)] };
    }
    assert.deepEqual(params.cwd, online ? [drive, share] : [drive]);
    return { data: params.archived ? [] : [input(ids[1], drive), input(ids[2], share + '-old')] };
  };
  for (const chat of await client.list([drive])) {
    assert.equal(chat.cwd, drive);
    model.rows.set(chat.id, chat);
  }
  const [group] = treeNodes(model);
  assert.deepEqual(group, { kind: 'group', id: ':ungrouped', label: 'Ungrouped', count: 3 });
  assert.deepEqual(treeNodes(model, group).map(n => n.id).sort(), [ids[0], ids[1], claude].sort());
  model.preferences.groups.push({ id: 'planned', label: 'Planned' });
  assert.deepEqual(treeNodes(model, group).map(n => n.id).sort(), [ids[0], ids[1], claude].sort());
  assert.equal((await client.list([drive], true, archived))[0].archived, true);
  online = false;
  assert.deepEqual((await client.list([drive])).map(r => r.id), [ids[1]]);
});

test('network history recovers multiple ID batches and retains folder results without an index', { skip: process.platform !== 'win32' }, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'unc-batches-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const share = '\\\\files.example.invalid\\projects\\demo';
  t.mock.method(fs.promises, 'realpath', async folder => folder);
  const client = Object.assign(Object.create(Codex.prototype), { codexHome: home });
  const calls = [];
  client.request = async (_, { cwd, includedThreadIds: batch, cursor, currentAccountOnly }) => {
    assert.equal(currentAccountOnly, true);
    if (cwd) return { data: [input(ids[0], share)] };
    calls.push([batch.length, cursor]);
    const start = Number(cursor);
    return { data: batch.slice(start, start + 60).map(id => input(id, share)),
      nextCursor: start + 60 < batch.length ? String(start + 60) : null };
  };
  assert.deepEqual((await client.list([share])).map(row => row.id), [ids[0]]);
  const extra = Array.from({ length: 101 }, () => randomUUID());
  const db = new DatabaseSync(path.join(home, 'state_5.sqlite'));
  db.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, archived INTEGER, cwd TEXT)');
  const insert = db.prepare('INSERT INTO threads VALUES (?, 0, ?)');
  for (const id of extra) insert.run(id, path.toNamespacedPath(share));
  db.close();
  assert.deepEqual((await client.list([share])).map(row => row.id).sort(), [ids[0], ...extra].sort());
  assert.deepEqual(calls, [[100, null], [100, '60'], [1, null]]);
});

test('every history page is scoped to the account and the roots, foreign rows are rejected independently', async () => {
  let call = 0;
  const client = Object.create(Codex.prototype);
  client.request = async (method, p) => {
    assert.equal(method, 'thread/list');
    assert.deepEqual(p.cwd, [project]);
    assert.equal(p.currentAccountOnly, true);
    assert.equal(p.archived, false);
    assert.equal(p.cursor, call ? 'next' : null);
    call++;
    return p.cursor ? { data: [input(ids[1])], nextCursor: null } :
      { data: [input(ids[0]), input(ids[2], neighbor)], nextCursor: 'next', readStates: { [ids[0]]: { firstUnread: { type: 'turn' } } } };
  };
  const data = await client.list([project]);
  assert.deepEqual(data.map((r) => r.id), ids.slice(0, 2));
  assert.equal(data[0].receipt.firstUnread.type, 'turn');
  assert.equal(call, 2);
  assert.deepEqual(await client.list([]), []);
  assert.deepEqual(await client.list([project], false, 'bad'), []);
  client.request = async () => ({ data: [], nextCursor: 'same' });
  await assert.rejects(client.list([project]), /repeated history page/);
});

test('latest-turn fallback loads no transcript items and treats cold unfinished turns as unconfirmed', async () => {
  const client = Object.create(Codex.prototype);
  client.request = async (method, p) => {
    assert.equal(method, 'thread/turns/list'); assert.equal(p.itemsView, 'notLoaded'); assert.equal(p.limit, 1);
    return { data: [{ id: ids[1], status: 'interrupted', completedAt: null }] };
  };
  assert.equal((await client.lastTurn(ids[0])).status, 'unconfirmed');
  assert.throws(() => Codex.prototype.request.call({}, 'turn/start', {}), /Unsupported/);
  assert.throws(() => Codex.prototype.request.call({}, 'thread/resume', {}), /Unsupported/);
});

test('busy, waiting, unseen, manually unread, done, failed and stopped have distinct truthful states', () => {
  const chat = row();
  const state = (props, turn, seen) => displayState({ ...chat, ...props }, turn, seen);
  assert.equal(state({ status: 'active', flags: ['waitingOnApproval'] }), 'approval');
  assert.equal(state({ status: 'active', flags: ['waitingOnUserInput'] }), 'waiting');
  assert.equal(state({ status: 'active' }), 'running');
  assert.equal(state({}, { status: 'inProgress', owner: 'present' }), 'running');
  assert.equal(state({}, { status: 'inProgress', owner: 'unknown' }), 'recorded');
  assert.equal(state({}, { status: 'inProgress', owner: 'gone' }), 'stopped');
  assert.equal(state({ status: 'idle', flags: ['waitingOnUserInput'] }, { status: 'completed' }), 'finished');
  assert.equal(state({}, { status: 'failed' }), 'failed');
  assert.equal(state({}, { status: 'interrupted' }), 'stopped');
  assert.equal(state({}, { status: 'unconfirmed' }), 'unknown');
  assert.equal(state({ receipt: { firstUnread: { type: 'turn' } } }, { status: 'completed' }), 'unseen');
  assert.equal(state({ receipt: { firstUnread: { type: 'threadStart' } } }), 'unread');
  assert.equal(state({}, { status: 'completed', turnId: 'z' }), 'finished');
  assert.equal(state({ receipt: null }, { status: 'completed', turnId: 'z' }), 'finished');
  assert.equal(state({ receipt: null }, { status: 'completed', turnId: 'z' }, 'y'), 'unseen');
  assert.equal(state({ archived: true, status: 'active' }), 'archived');
});

test('Claude session priority, gray open and empty closed markers, and tab membership across editor groups', () => {
  const sample = (display, open = false, props = {}) => sessionStatus({ ...row(), display, ...props }, open);
  for (const state of ['idle','finished','failed','stopped','unknown','recorded','archived']) {
    assert.equal(sample(state, true).mark, 'open');
    assert.equal(sample(state).mark, 'closed');
  }
  for (const state of ['unread','unseen']) for (const open of [false,true]) assert.equal(sample(state, open).mark, 'unread');
  const receipt = { firstUnread: { type: 'turn' } };
  assert.equal(sample('failed', false, { receipt }).mark, 'unread');
  assert.equal(sample('running', true, { receipt }).mark, 'working');
  assert.equal(sample('approval', true, { receipt }).mark, 'waiting');
  assert.equal(sample('waiting', false, { receipt }).mark, 'waiting');
  assert.equal(sample('running', false, { observation: { owner: 'present' } }).mark, 'workingElsewhere');
  assert.equal(sample('waiting', false, { observation: { owner: 'present' } }).mark, 'waitingElsewhere');
  const tab = (id, opts = {}) => ({ input: { viewType: 'chatgpt.conversationEditor', uri: { scheme: 'openai-codex', authority: 'route', path: '/local/' + id }, ...opts } });
  const groups = [{ tabs: [tab(ids[0]), tab(ids[2], { viewType: 'something.else' })] }, { tabs: [tab(ids[1]), tab(ids[0]), tab('draft')] }];
  assert.deepEqual([...openChatIds(groups)].sort(), ids.slice(0,2).sort());
  groups[0].tabs = []; assert.ok(openChatIds(groups).has(ids[0]));
  groups[1].tabs.pop(); groups[1].tabs.pop(); assert.ok(!openChatIds(groups).has(ids[0]));
  const modern = markerImages(true, false, false), classic = markerImages(false, false, false);
  assert.equal(modern.closed, '');
  assert.equal((modern.working.match(/<circle/g) || []).length, 3);
  assert.equal((classic.working.match(/<circle/g) || []).length, 1);
  assert.match(modern.waiting, /#609dff/);
  assert.match(modern.unread, /#d97757/);
});

test('Claude and Codex show the same countdown and day-first local tooltip in both views', () => {
  const { resetHtml } = require('../src/usage');
  const { meters } = require('../src/claudeUsage');
  const { detailsHtml } = require('../src/usageDetails');
  const reset = +new Date(2026, 11, 13, 19, 30, 45);
  const now = reset - 7200000;
  const time = resetHtml(reset, now);
  assert.match(time, /aria-description="Sun, 13 Dec, 7:30 PM">in 2h 0m<\/time>/);
  const limits = { rateLimits: { primary: { windowDurationMins: 300, usedPercent: 42, resetsAt: reset / 1000 } } };
  for (const html of [usageHtml(usageRows(limits), '', true, now), detailsHtml({ limits, checked: now }, now),
    meters([{ label: 'Weekly limit', used: 42, reset }], now)]) {
    assert.ok(html.includes(time));
    assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /Sun,|7:30|13 Dec/);
  }
  assert.match(resetHtml(+new Date(2026, 11, 14), now), /Mon, 14 Dec, 12:00 AM/);
  assert.match(resetHtml(+new Date(2026, 8, 1, 12), now), /Tue, 1 Sep, 12:00 PM/);
  assert.equal(resetHtml(undefined, now), '');
});

test('usage renders only the account windows actually returned', () => {
  const window = (m, pct) => ({ windowDurationMins: m, usedPercent: pct, resetsAt: 1890000000 });
  const rows = usageRows({ rateLimitsByLimitId: { codex: { primary: window(10080, 37) } } });
  assert.equal(rows.length, 1); assert.equal(rows[0].label, 'Weekly limit'); assert.equal(rows[0].resetAt, 1890000000000);
  assert.match(usageHtml(rows, 'demo@example.invalid', true, Date.now(), Date.now()), /demo@example.invalid.*Checked .*View details/);
  const html = usageHtml(rows, 'a<&b', true, rows[0].resetAt - (4 * 24 + 4) * 3600000);
  assert.match(html, /<progress max="100" value="37"/);
  assert.equal(html.split('37%').length, 2);
  assert.match(html, /in 4d 4h/);
  assert.match(html, /a&lt;&amp;b/);
  assert.doesNotMatch(html, /<script|src=/);
  const both = usageRows({ rateLimits: { primary: window(300, 0), secondary: window(10080, 100) } });
  const two = usageHtml(both, '', true, rows[0].resetAt - 87 * 60000);
  assert.equal((two.match(/<progress /g) || []).length, 2);
  assert.match(two, /in 1h 27m/);
  assert.doesNotMatch(usageHtml([{ label: 'Usage unavailable' }], '', false), /<progress |<footer>/);
  assert.equal(usageRows({ rateLimits: { secondary: window(60, 12) } })[0].label, '1-hour limit');
  assert.deepEqual(usageRows({}), []);
});

test('read-on-open persists the selected result, respects manual unread and protects background tabs', async () => {
  const model = Object.create(Sidebar.prototype);
  vs.workspace.getConfiguration = () => ({ get: () => false });
  model.epoch = 1;
  model.reading = new Map();
  model.preferences = { seen: {} };
  model.tree = { event: { fire() {} } };
  const selected = (id) => {
    vs.window.tabGroups = { activeTabGroup: { activeTab: { input: { viewType: 'chatgpt.conversationEditor',
      uri: { scheme: 'openai-codex', authority: 'route', path: '/local/' + id } } } } };
  };
  vs.window.state = { focused: true };
  const unread = (revision, type = 'turn') => ({ revision, firstUnread: { type, turnId: revision } });
  const server = new Map(ids.slice(0, 2).map((id) => [id, unread('one')]));
  model.rows = new Map([...server].map(([id, receipt]) => [id, { ...row(), id, receipt, observation: { status: 'completed', turnId: 'one' } }]));
  model.member = async (id) => ({ ...model.rows.get(id), receipt: server.get(id) });
  const writes = [];
  model.backend = () => ({ updateReadState: async (id, revision, type) => {
    assert.equal(server.get(id).revision, revision);
    assert.equal(type, 'read');
    writes.push(id);
    const receipt = { revision: revision + '-read', firstUnread: null };
    server.set(id, receipt);
    return receipt;
  } });
  selected(ids[0]);
  await model.recordActive();
  assert.deepEqual(writes, [ids[0]]);
  assert.equal(model.rows.get(ids[0]).display, 'finished');
  assert.ok(server.get(ids[1]).firstUnread);
  const manual = unread('manual', 'threadStart');
  server.set(ids[0], manual); model.rows.get(ids[0]).receipt = manual;
  await model.recordActive();
  assert.ok(server.get(ids[0]).firstUnread);
  await model.recordActive(model.rows.get(ids[0]));
  assert.equal(server.get(ids[0]).firstUnread, null);
  vs.window.state.focused = false;
  selected(ids[1]); await model.recordActive();
  assert.ok(server.get(ids[1]).firstUnread);
  vs.window.state.focused = true;
  const newer = unread('newer');
  server.set(ids[1], newer);
  await model.recordActive();
  assert.equal(server.get(ids[1]), newer, 'A change since the displayed revision is never acknowledged blindly');
  await model.recordActive();
  assert.equal(server.get(ids[1]), newer, 'Polling must not retry a conflicting revision');
  selected(ids[0]); await model.recordActive();
  selected(ids[1]); await model.recordActive();
  assert.equal(server.get(ids[1]).firstUnread, null);
  server.set(ids[1], unread('two'));
  Object.assign(model.rows.get(ids[1]), { receipt: server.get(ids[1]), observation: { status: 'completed', turnId: 'two' } });
  await model.recordActive();
  assert.equal(server.get(ids[1]).firstUnread, null, 'A new completion in the focused conversation is seen');
});

test('topic emojis follow the main subject and skip existing prefixes', () => {
  const { topicEmoji } = require('../src/titleEmoji');
  for (const [title, emoji] of [
    ['Investigate SSO', '🔒️'], ['Investigate a load balancer spike', '🧱'], ['Explore design options', '🏗️'],
    ['Investigate a crash', '🐛'], ['Add a dialog', '✨'], ['Deploy the release', '🚀'],
    ['Add structured logging', '🔊'], ['Configure the linter', '🧑‍💻'], ['Rename a customer-facing label', '💬'],
    ['Update the README', '📝'], ['Plan the next sprint', '📈'],
  ]) assert.equal(topicEmoji(title), emoji);
  assert.equal(topicEmoji('PAS - Follow up', 'check DNS records'), '🧱');
  for (const name of ['🧑🏽‍🚒  PAS - SSO', '🐛 ✨  PAS - Release', '🔒 Auth', 'New chat', null]) {
    assert.equal(topicEmoji(name), undefined);
  }
  assert.equal(topicEmoji('1. Read docs'), '📝');
  assert.equal(topicEmoji('Unclear subject'), '🏗️');
});

test('editable topic rules control sidebar matching and optional fallback', () => {
  const { topicEmoji } = require('../src/titleEmoji');
  const rules = 'Use 🧪 for tests, QA and coverage\r\n📚 Documentation and guides\n🧑🏽‍💻 Otherwise';
  assert.equal(topicEmoji('Test coverage', '', rules), '🧪');
  assert.equal(topicEmoji('Check files', 'update the README', rules), '📚');
  assert.equal(topicEmoji('📚 Manual topic', 'tests', rules), undefined);
  assert.equal(topicEmoji('PAS - Something else', '', rules), '🧑🏽‍💻');
  assert.equal(topicEmoji('Something else', '', '🧪 Tests'), undefined);
  assert.equal(topicEmoji('Something else', '', ''), undefined);
  assert.equal(topicEmoji('Coverage', '', 'wrong line\n🌈 Coverage\n🧪 Coverage'), '🌈');
});

test('thread token totals come only from listed IDs, including archives, and tolerate missing data', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-chat-tokens-'));
  const activity = new Activity(dir);
  try {
    const chats = [{id: ids[0], archived: true}, {id: ids[1]}];
    assert.equal(activity.tokenTotals(chats).size, 0);
    const db = new DatabaseSync(path.join(dir, 'state_5.sqlite'));
    try {
      db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY, tokens_used INTEGER DEFAULT 0)');
      const insert = db.prepare('INSERT INTO threads VALUES(?,?)');
      insert.run(ids[0], 10532); insert.run(ids[1], 0); insert.run(ids[2], 800000);
      assert.deepEqual([...activity.tokenTotals(chats)], [[ids[0], 10532]]);
      db.prepare('UPDATE threads SET tokens_used=? WHERE id=?').run(22500,ids[0]);
      assert.equal(activity.tokenTotals(chats).get(ids[0]), 22500);
    } finally { db.close(); }
  } finally { activity.close(); fs.rmSync(dir, {recursive: true, force: true}); }
});

test('read-only activity lookup keeps unanswered questions for tab safety without overriding live or read state', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-chats-test-'));
  const file = path.join(dir, 'thread_history_1.sqlite');
  const db = new DatabaseSync(file);
  const history = new Activity(dir);
  try {
    db.exec('CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,rollout_ordinal INTEGER,status TEXT); CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_type TEXT,rollout_ordinal INTEGER,item_json TEXT)');
    const add = db.prepare('INSERT INTO thread_items VALUES (?,?,?,?,?)');
    db.prepare('INSERT INTO thread_turns VALUES (?,?,?,?)').run(ids[0], ids[1], 1, 'completed');
    add.run(ids[0], ids[1], 'agentMessage', 3, JSON.stringify({ text: 'private', questions: [{}] }));
    const a = history.get([{ id: ids[0] }, { id: 'bad' }, { id: ids[2], archived: true }]);
    assert.deepEqual([...a.keys()], [ids[0]]);
    assert.deepEqual(a.get(ids[0]), { turnId: ids[1], status: 'completed', pendingQuestion: true, owner: undefined });
    assert.throws(() => history.db.exec('CREATE TABLE forbidden (id INTEGER)'), /readonly|read.only/i);
    assert.equal(displayState(row(), { ...a.get(ids[0]), status: 'inProgress', owner: 'present' }), 'running');
    add.run(ids[0], ids[1], 'userMessage', 4, '{}');
    assert.equal(history.get([{ id: ids[0] }]).get(ids[0]).pendingQuestion, false);
    const marker = (chat, open) => sessionStatus({ ...chat, display: displayState(chat, a.get(ids[0])) }, open).mark;
    const unread = { ...row(), receipt: { firstUnread: { type: 'turn' } } };
    assert.equal(marker(unread, false), 'unread');
    assert.equal(marker(row(), true), 'open');
    assert.equal(marker(row(), false), 'closed');
    assert.equal(marker({ ...unread, status: 'active', flags: [] }, true), 'working');
    for (const flag of ['waitingOnUserInput', 'waitingOnApproval']) {
      assert.equal(marker({ ...unread, status: 'active', flags: [flag] }, true), 'waiting');
    }
  } finally { history.close(); db.close(); fs.unlinkSync(file); fs.rmdirSync(dir); }
});

function sectionFixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'section-'));
  const db = new DatabaseSync(path.join(home, 'state_5.sqlite'));
  t.after(() => { db.close(); fs.rmSync(home, { recursive: true }); });
  db.exec('CREATE TABLE thread_sections(id, name, appearance); CREATE TABLE threads(thread_section_id, archived); CREATE TABLE projects(metadata)');
  const name = 'Chats | Sample | Plans';
  const group = { id: 'plans', label: 'Plans', sectionId: ids[0], sectionName: name };
  const data = [{ id: ids[0], name: name + ' (2)' }, { id: ids[1], name }];
  for (const s of data) db.prepare('INSERT INTO thread_sections VALUES (?, ?, NULL)').run(s.id, s.name);
  const model = Object.create(Sidebar.prototype);
  const client = { codexHome: home, list: async () => [], request: async method => {
    assert.equal(method, 'threadSection/list');
    return { data };
  } };
  model.preferences = { groups: [group], sectionWorkspace: 'Sample', sectionSync: true,
    assignments: { ['claude:' + ids[2]]: group.id }, sectionMoves: {} };
  model.scope = { folders: [home] };
  model.backend = () => client;
  model.save = async () => { model.saved = structuredClone(model.preferences); };
  return { client, group, db, model, data };
}

function upgradeFixture(t) {
  const { client, db, model, data } = sectionFixture(t);
  model.preferences.groups = [];
  const saved = new Map();
  const storage = { get: key => saved.get(key), update: async (key, value) => saved.set(key, structuredClone(value)) };
  model.context = { globalState: storage, globalStorageUri: { fsPath: path.join(client.codexHome, 'profile') } };
  const deleted = [];
  const add = (name, appearance = null) => {
    const id = randomUUID();
    data.push({ id, name, appearance });
    db.prepare('INSERT INTO thread_sections VALUES (?, ?, ?)').run(id, name, appearance && JSON.stringify(appearance));
    return id;
  };
  client.list = async () => assert.fail('An upgrade without groups should not read chat history');
  client.request = async (method, params) => {
    if (method === 'threadSection/list') return { data };
    assert.equal(method, 'threadSection/delete');
    deleted.push(params.sectionId);
    data.splice(data.findIndex(s => s.id === params.sectionId), 1);
    db.prepare('DELETE FROM thread_sections WHERE id=?').run(params.sectionId);
  };
  return { storage, client, model, db, add, deleted };
}

test('first enabled upgrade sync checks exact old names across workspaces once, even without groups', async t => {
  const { initializeSectionUpgrade, upgradePending } = require('../src/sections');
  const { storage, model, db, add, deleted } = upgradeFixture(t);
  await storage.update('workspaceChats.setupComplete', true);
  await initializeSectionUpgrade(storage);
  const target = add('Chats | Another workspace | Retired');
  const other = add('Chats | No folder | Notes');
  for (const name of ['Pinned', 'Chats | Project', 'Chats | X | ', 'Chats |  X | Plans', 'chats | X | Plans',
    'Chats | X | A | B', 'Chats | X | A\n', 'Chats | X | ' + 'A'.repeat(61)]) add(name);
  add('Chats | Project | Customized', { color: 'red' });
  const withChat = add('Chats | Another workspace | In use');
  const archived = add('Chats | Another workspace | Archived');
  const project = add('Chats | Another workspace | Project');
  const page = add('Chats | Another workspace | Page');
  db.prepare('INSERT INTO threads VALUES (?, 0), (?, 1)').run(withChat, archived);
  db.prepare('INSERT INTO projects VALUES (?)').run(JSON.stringify({ sectionId: project }));
  fs.writeFileSync(path.join(model.scope.folders[0], '.codex-global-state.json'), JSON.stringify({
    owner: { 'sidebar-custom-sections-v3': { desktop: { sections: [{ id: page, items: ['page'] }] } } },
  }));
  model.preferences.sectionSync = false;
  await model.syncGroups();
  assert.ok(upgradePending(storage));
  model.preferences.sectionSync = true;
  await model.syncGroups();
  assert.equal(model.sectionWarning, undefined);
  assert.deepEqual(deleted, [target, other], 'preserves both names in a collision and all nonempty sections');
  assert.equal(upgradePending(storage), false);
  add('Chats | Another workspace | Later');
  db.exec('DELETE FROM threads');
  await initializeSectionUpgrade(storage, model.preferences);
  await model.syncGroups();
  // Reopen a different workspace with a link removed by the first window.
  model.preferences.groups = [{ id: 'old', sectionId: target, label: 'Retired' }];
  await model.syncGroups();
  assert.deepEqual(model.saved.groups, [{ id: 'old', label: 'Retired' }]);
  assert.deepEqual(deleted, [target, other]);
});

test('a stale pending upgrade in another window cannot remove a section created after cleanup', async t => {
  const { initializeSectionUpgrade } = require('../src/sections');
  const { storage, model, add, deleted } = upgradeFixture(t);
  await initializeSectionUpgrade(storage, model.preferences);
  const original = add('Chats | Sample | Retired');
  await model.syncGroups();
  assert.deepEqual(deleted, [original]);
  add('Chats | Sample | Added later');
  // A second host still sees the pre-cleanup profile state.
  const stale = new Map([['workspaceChats.emptySectionsV1', 'pending']]);
  model.context.globalState = { get: key => stale.get(key), update: async (key, value) => stale.set(key, value) };
  await model.syncGroups();
  assert.equal(model.sectionWarning, undefined);
  assert.deepEqual(deleted, [original]);
});

test('a failed upgrade snapshot write cannot authorize a new scan on retry', async t => {
  const { initializeSectionUpgrade, syncSections } = require('../src/sections');
  const { storage, model, client, add, deleted } = upgradeFixture(t);
  await initializeSectionUpgrade(storage, model.preferences);
  add('Chats | Sample | Retired');
  const update = storage.update;
  storage.update = async (key, value) => {
    await update(key, value);
    throw Error('storage unavailable');
  };
  await assert.rejects(syncSections({ client, storage, profileDir: model.context.globalStorageUri.fsPath,
    prefs: model.preferences, current: () => true, persist: model.save }), /storage unavailable/);
  storage.update = update;
  add('Chats | Sample | Added later');
  await model.syncGroups();
  assert.deepEqual(deleted, []);
  // A restart sees only the last persisted value.
  model.context.globalState = { get: () => 'pending', update };
  await model.syncGroups();
  assert.deepEqual(deleted, []);
});

test('fresh installations do not run the name-based cleanup on first use or later startups', async t => {
  const { initializeSectionUpgrade, upgradePending } = require('../src/sections');
  const { storage, model, add, deleted } = upgradeFixture(t);
  add('Chats | Sample | Personal');
  await initializeSectionUpgrade(storage);
  await storage.update('workspaceChats.setupComplete', true);
  await initializeSectionUpgrade(storage, model.preferences);
  await model.syncGroups();
  assert.equal(upgradePending(storage), false);
  assert.deepEqual(deleted, []);
});

test('upgrade resumes only its snapshot and rechecks names and membership after interruption', async t => {
  const { initializeSectionUpgrade, upgradePending } = require('../src/sections');
  const { storage, model, db, client, add, deleted } = upgradeFixture(t);
  await initializeSectionUpgrade(storage, model.preferences);
  const first = add('Chats | Sample | First');
  const occupied = add('Chats | Sample | Second');
  const renamed = add('Chats | Sample | Third');
  const last = add('Chats | Sample | Fourth');
  const request = client.request;
  client.request = async (method, params) => {
    const result = await request(method, params);
    if (method === 'threadSection/delete' && params.sectionId === first) {
      db.prepare('INSERT INTO threads VALUES (?, 0)').run(occupied);
      db.prepare('UPDATE thread_sections SET name=? WHERE id=?').run('Manual rename', renamed);
      model.preferences.sectionSync = false;
    }
    return result;
  };
  await model.syncGroups();
  assert.deepEqual(deleted, [first]);
  assert.ok(upgradePending(storage));
  add('Chats | Sample | Later');
  model.preferences.sectionSync = true;
  await model.syncGroups();
  assert.deepEqual(deleted, [first, last]);
  assert.equal(upgradePending(storage), false);
});

test('an unavailable upgrade deletion does not block ordinary sync or expand the retry list', async t => {
  const { initializeSectionUpgrade, syncSections } = require('../src/sections');
  const { storage, model, client, add, deleted } = upgradeFixture(t);
  const target = add('Chats | Sample | Retired');
  const prefs = model.preferences;
  await initializeSectionUpgrade(storage, prefs);
  prefs.groups.push({ id: 'plans', label: 'Plans', sectionId: ids[0], sectionName: 'Chats | Sample | Plans' });
  client.list = async () => [{ id: ids[2], sectionId: ids[0] }];
  const sync = () => syncSections({ client, prefs, namespace: 'Sample', current: () => true, persist: model.save,
    storage, profileDir: model.context.globalStorageUri.fsPath });
  const request = client.request;
  client.request = async (method, params) => {
    if (method === 'threadSection/delete') throw Error('busy');
    return request(method, params);
  };
  await assert.rejects(sync(), /busy/);
  assert.equal(model.saved.assignments[ids[2]], 'plans');
  client.request = request;
  add('Chats | Sample | Later');
  await sync();
  assert.deepEqual(deleted, [target]);
});

test('linked section cleanup protects archived chats, desktop items, renames and unreadable state', async t => {
  const { client, group, db, model, data } = sectionFixture(t);
  const { sectionEmpty } = require('../src/sections');
  const check = () => sectionEmpty(data[0], client.codexHome);
  assert.ok(check());
  db.prepare('INSERT INTO threads VALUES (?, 1)').run(group.sectionId);
  assert.equal(check(), false);
  db.exec('DELETE FROM threads');
  db.prepare('INSERT INTO projects VALUES (?)').run(JSON.stringify({ section: group.sectionId }));
  assert.equal(check(), false);
  db.exec('DELETE FROM projects');
  const state = path.join(client.codexHome, '.codex-global-state.json');
  fs.writeFileSync(state, JSON.stringify({ owner: { 'sidebar-custom-sections-v3': { sample: {
    sections: [{ id: group.sectionId, items: ['page'] }] } } } }));
  assert.equal(check(), false);
  fs.writeFileSync(state, '{');
  assert.equal(check(), false);
  fs.unlinkSync(state);
  assert.ok(check());
  data[0].name = 'Personal';
  db.prepare('UPDATE thread_sections SET name=? WHERE id=?').run(data[0].name, group.sectionId);
  await model.syncGroups();
  assert.equal(group.sectionId, ids[0]);
  assert.equal(model.sectionWarning, undefined);
  db.exec('DROP TABLE projects');
  assert.equal(check(), false);
});

test('deleting the final group saves the link through disabled sync, missing accounts and retries', async t => {
  const { client, model, group, data } = sectionFixture(t);
  const previous = vs.window.showWarningMessage;
  t.after(() => { vs.window.showWarningMessage = previous; });
  vs.window.showWarningMessage = () => {};
  model.preferences.sectionSync = false;
  const calls = [];
  let available = false;
  client.request = async (method, params) => {
    calls.push(method);
    if (method === 'threadSection/list') return { data: available ? data : data.slice(1) };
    assert.equal(method, 'threadSection/delete');
    assert.deepEqual(params, { sectionId: ids[0] });
    if (calls.length === 3) throw Error('busy');
  };
  await model.removeGroup(group);
  assert.deepEqual(calls, []);
  assert.deepEqual(model.saved.sectionCleanup, { [ids[0]]: group.sectionName });
  model.preferences = structuredClone(model.saved);
  model.preferences.sectionSync = true;
  await model.syncGroups();
  assert.deepEqual(calls, ['threadSection/list']);
  available = true;
  await model.syncGroups();
  assert.equal(model.sectionWarning, 'busy');
  assert.ok(model.preferences.sectionCleanup[ids[0]]);
  await model.syncGroups();
  assert.equal(model.sectionWarning, undefined);
  assert.deepEqual(model.saved.sectionCleanup, {});
  await model.syncGroups();
  assert.equal(calls.length, 5);
});

test('desktop moves empty a linked section without removing the local group or its Claude chat', async t => {
  const { client, model, group, data } = sectionFixture(t);
  model.preferences.assignments[ids[2]] = group.id;
  client.list = async () => [{ id: ids[2], sectionId: ids[1] }];
  const deleted = [];
  client.request = async (method, params) => {
    if (method === 'threadSection/list') return { data };
    assert.equal(method, 'threadSection/delete');
    deleted.push(params.sectionId);
  };
  await model.syncGroups();
  assert.deepEqual(deleted, [ids[0]]);
  assert.deepEqual(model.saved.groups, [{ id: group.id, label: group.label }]);
  assert.deepEqual(model.saved.assignments, { ['claude:' + ids[2]]: group.id });
});

test('workspace groups survive storage, ignore cancelled input and keep chats after group removal', async () => {
  const m = Object.create(Sidebar.prototype);
  const p = m.preferences = { groups: [], assignments: {}, sectionMoves: {}, archived: false, pins: [], seen: {}, sort: 'updated' };
  m.epoch = 1; m.sessions = {}; m.tree = { event: { fire() {} } };
  const written = []; m.context = { workspaceState: { update: async (_key, value) => written.push(value) } };
  m.rows = new Map(ids.map((id, i) => [id, { ...row(), id, title: ['C','A','B'][i], updated: i, created: 3-i, archived: i === 2 }]));
  m.member = async (id) => m.rows.get(id);
  vs.window.showInputBox = async () => undefined;
  await m.groupName(); assert.equal(p.groups.length, 0);
  vs.window.showInputBox = async () => 'Repairs'; await m.groupName();
  const group = p.groups[0]; assert.match(group.id, /^[a-f0-9-]+$/);
  vs.window.showQuickPick = async (choices) => choices[1];
  await m.move({ id: ids[0] });
  assert.equal(p.assignments[ids[0]], group.id);
  assert.deepEqual(treeNodes(m, { kind: 'group', id: group.id }).map((r) => r.id), [ids[0]]);
  assert.deepEqual(treeNodes(m, { kind: 'group', id: ':ungrouped' }).map((r) => r.id), [ids[1]]);
  await m.pin({ id: ids[0] }, true);
  assert.equal(sortChats([...m.rows.values()], p)[0].id, ids[0]);
  vs.window.showInputBox = async () => 'Appliances'; await m.groupName(group.id);
  assert.equal(group.label, 'Appliances');
  assert.equal(written.at(-1).groups[0].label, 'Appliances');
  assert.deepEqual(written.at(-1).assignments, { [ids[0]]: group.id });
  await m.removeGroup({ id: group.id });
  assert.equal(p.groups.length, 0);
  assert.equal(Object.keys(p.assignments).length, 0);
  assert.deepEqual(treeNodes(m), [{ kind: 'group', id: ':ungrouped', label: 'Ungrouped', count: 2 }]);
  assert.deepEqual(treeNodes(m, treeNodes(m)[0]).map(n => n.id), ids.slice(0, 2));
  const emptyWindow = { ...m, scope: { noFolder: true } };
  assert.deepEqual(treeNodes(emptyWindow), [{ kind: 'group', id: ':ungrouped', label: 'Ungrouped', count: 2 }]);
  assert.equal(treeNodes(emptyWindow, treeNodes(emptyWindow)[0]).length, 2);
  p.archived = true;
  assert.equal(treeNodes(m).at(-1).id, ':archived');
  assert.deepEqual(treeNodes(m, { kind: 'group', id: ':archived' }).map((r) => r.id), [ids[2]]);
  assert.equal(written[0].groups[0].label, 'Repairs');
});

test('Linked group removal verifies moves, survives refresh and restores reused groups', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remove-'));
  const db = new DatabaseSync(path.join(dir, 'state.vscdb'));
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
  const key = 'sessionGroups:' + fs.realpathSync(dir).replace(/^[A-Z]:/, d => d.toLowerCase());
  const save = groups => db.prepare('INSERT OR REPLACE INTO ItemTable VALUES (?,?)').run('Anthropic.claude-code', Buffer.from(JSON.stringify({ [key]: groups })));
  save([{ id: ids[1], name: 'Claude work', collapsed: false, sessionIds: [ids[0]] }]);
  const m = Object.create(Sidebar.prototype);
  m.claudeLocal = () => false;
  m.scope = { folders: [dir] };
  m.context = { globalStorageUri: { fsPath: path.join(dir, 'workspace-chats') } };
  m.preferences = { groups: [{ id: 'local', label: 'Claude work', nativeClaudeId: ids[1] }], assignments: { ['claude:' + ids[0]]: 'local' }, sectionMoves: {} };
  let saved = 0, synced = 0;
  m.save = async () => { saved++; }; m.syncGroups = async () => { synced++; };
  const original = vs.window;
  t.after(() => { vs.window = original; });
  const warnings = [];
  let accept = false, moves = 0, complete = false;
  vs.window = { ...original, showInformationMessage: async (_, options, action) => accept ? action : undefined,
    showWarningMessage: async message => warnings.push(message) };
  const chat = 'claude:' + ids[0];
  const empty = { id: ids[1], name: 'Claude work', sessionIds: [] };
  m.sessions = { claudeEnabled: () => true, claudeRow: () => ({ archived: false }),
    moveClaudeChats: async (chats, dest) => {
      assert.deepEqual(chats, [chat]);
      assert.equal(dest, ':ungrouped');
      moves++;
      if (complete) save([empty, { id: ids[2], name: 'Ungrouped (Claude)', sessionIds: [ids[0]] }]);
    } };
  const remove = () => m.removeGroup({ id: 'local' });
  await remove();
  assert.equal(moves, 0);
  accept = true;
  await remove();
  assert.equal(warnings.length, 1);
  assert.equal(m.preferences.assignments[chat], 'local');
  assert.equal(saved + synced, 0);
  complete = true;
  await remove();
  assert.equal(moves, 2);
  assert.deepEqual(m.preferences.groups, []);
  assert.deepEqual(m.preferences.assignments, {});
  const { importGroups } = require('../src/claudeGroups');
  const prefs = structuredClone(m.preferences);
  assert.equal(importGroups(prefs, new Map(), [empty]), false);
  assert.deepEqual(prefs.groups, []);
  importGroups(prefs, new Map([[chat, {}]]), [{ ...empty, sessionIds: [ids[0]] }]);
  assert.equal(prefs.groups.length, 1);
  assert.deepEqual(prefs.hiddenClaudeGroups, []);
  m.preferences.groups.push({ id: 'local', nativeClaudeId: ids[1] });
  save([empty]);
  await remove();
  assert.equal(moves, 2);
  assert.deepEqual(m.preferences.groups, []);
  importGroups(m.preferences, new Map(), [{ ...empty, id: 'replacement' }]);
  assert.equal(m.preferences.groups[0].nativeClaudeId, 'replacement');
});

test('chat rows end with the provider only when both providers are enabled', t => {
  const { SidebarView } = require('../src/sidebar');
  const original = vs.window;
  t.after(() => { vs.window = original; });
  vs.window = { tabGroups: { all: [] } };
  const chat = row();
  const model = Object.assign(Object.create(Sidebar.prototype), {
    preferences: { groups: [], assignments: {}, pins: [] }, scope: { folders: [project] },
    providers: { codex: true, claude: true }, hasChatSnapshot: true, openIds: new Set(),
    rows: new Map([[chat.id, chat]]),
    tree: { getTreeItem: node => ({ label: node.label || chat.title, description: node.count ?? '12K · 2d', iconPath: 'icon' }) },
  });
  let html;
  const view = Object.assign(Object.create(SidebarView.prototype), {
    model, ready: true, view: { visible: true }, renderTitleRefresh() {}, publish: (_, value) => { html = value; },
    codexMark: '<img alt="Codex">', claudeMark: '<img alt="Claude">',
  });
  for (const provider of ['Codex', 'Claude']) {
    chat.provider = provider;
    model.providers = { codex: true, claude: true };
    view.renderChats();
    assert.ok(html.includes('<span class="chat-summary">12K · 2d</span><img alt="' + provider + '"></span>'));
    model.providers = { codex: provider === 'Codex', claude: provider === 'Claude' };
    view.renderChats();
    assert.ok(html.includes('<span class="meta">12K · 2d</span>'));
  }
});

test('Codex archive and restore project one busy row across refreshes and roll back on failure', async t => {
  const { SidebarView } = require('../src/sidebar');
  const original = vs.window;
  t.after(() => { vs.window = original; });
  vs.window = { tabGroups: { all: [] } };
  const chat = row(), id = chat.id;
  const preferences = { groups: [{ id: 'g', label: 'Planning' }], assignments: { [id]: 'g' }, pins: [id], archived: true };
  let html, writes = 0;
  const model = Object.assign(Object.create(Sidebar.prototype), {
    preferences, scope: { folders: [project] }, providers: { codex: true }, hasChatSnapshot: true,
    rows: new Map([[id, chat]]), openIds: new Set(), member: async () => model.rows.get(id),
    activity: { writerOwners: async () => ({}), writer: () => 'gone', get: () => new Map() },
    tree: { event: { fire: () => view.renderChats() }, getTreeItem: node => ({
      label: node.label || chat.title, description: node.count, iconPath: 'icon',
    }) },
    refreshHistory: async () => {},
  });
  const view = model.sessions = Object.assign(Object.create(SidebarView.prototype), {
    model, ready: true, view: { visible: true }, renderTitleRefresh() {}, publish: (_, value) => { html = value; },
  });
  for (const archived of [true, false]) {
    const target = archived ? ':archived' : 'g', source = archived ? 'g' : ':archived';
    const write = Promise.withResolvers();
    model.backend = () => ({ setArchived: () => { writes++; return write.promise; } });
    const pending = model.archive(chat, archived);
    assert.equal(model.rows.get(id).archived, !archived);
    assert.equal(view.title, archived ? '0 chats' : '1 chat');
    assert.ok(html.includes('data-group="' + target + '"'));
    assert.match(html, /data-commands=""[^>]*aria-busy="true"/);
    assert.match(html, archived ? /Moving to Archived…/ : /Moving to Planning…/);
    assert.doesNotMatch(html, /data-movable|data-action="restore"|data-action="archive"/);
    model.rows = new Map([[id, { ...model.rows.get(id), updated: 500 }]]);
    view.renderChats();
    assert.ok(html.includes('data-group="' + target + '"'));
    await view.handleAction({ type: 'rowCommand', command: 'unpin', id });
    await new Promise(resolve => setImmediate(resolve));
    write.reject(new Error('Provider unavailable'));
    await assert.rejects(pending, archived ? /Could not archive.*Provider unavailable/ : /Could not restore.*Provider unavailable/);
    assert.ok(html.includes('data-group="' + source + '"'));
    assert.match(html, /chat-pin/);
    assert.doesNotMatch(html, /aria-busy/);
    assert.equal(model.rows.get(id).updated, 500);
    model.backend = () => ({ setArchived: async () => { writes++; } });
    await Promise.all([model.archive(chat, archived), model.archive(chat, archived)]);
    assert.equal(model.rows.get(id).archived, archived);
    assert.ok(html.includes('data-group="' + target + '"'));
    assert.doesNotMatch(html, /aria-busy/);
    if (archived) assert.match(html, /data-commands="rename unpin restore"/);
  }
  assert.equal(writes, 4);
  preferences.archived = false;
  const hidden = model.archive(chat, true);
  assert.doesNotMatch(html, /data-kind="chat"/);
  await hidden;
  assert.equal(model.rows.has(id), false);
});

test('Unpin in Archived only removes the local pin for each provider', async () => {
  const { SidebarView } = require('../src/sidebar');
  const id = ids[0], claude = 'claude:' + ids[1], other = ids[2];
  const saved = [];
  const model = Object.assign(Object.create(Sidebar.prototype), {
    rows: new Map([[id, { id, archived: true }]]), preferences: { pins: [id, claude, other] },
    tree: { event: { fire() {} } }, context: { workspaceState: { update: async (_, value) => saved.push(value) } },
    backend: () => assert.fail('unpin is local'),
  });
  const row = { id: claude, archived: true, nativeArchived: true };
  const view = model.sessions = Object.assign(Object.create(SidebarView.prototype), {
    model, claudeRow: key => key === claude ? row : undefined,
    changeClaude: () => assert.fail('must not change Claude archive state'),
  });
  await model.pin({ id }, false);
  await view.claudeCommand(row, 'unpin');
  await view.claudeCommand(row, 'pin');
  await model.pin({ id: other }, false);
  assert.deepEqual(saved, [{ pins: [claude, other] }, { pins: [other] }]);
  assert.equal(model.rows.get(id).archived, true);
  assert.equal(row.archived, true);
});

test('a workspace switch drops in-flight membership checks before opening or archiving', async () => {
  const m = Object.create(Sidebar.prototype); m.scope = { folders: [project] }; m.epoch = 0;
  let resume, mutations = 0;
  m.backend = () => ({ list: () => new Promise((done) => { resume = done; }), setArchived: () => mutations++ });
  const operation = m.archive({ id: ids[0] }, true);
  m.epoch++; resume([row()]);
  await operation; assert.equal(mutations, 0);
  assert.equal(await m.member('bad'), undefined);
});

test('archive protects an unopened chat even when Windows cannot identify its lock owner', async () => {
  const sidebar = Object.create(Sidebar.prototype);
  const chat = row();
  sidebar.rows = new Map([[chat.id, chat]]);
  sidebar.member = async () => chat;
  sidebar.tree = { event: { fire() {} } };
  sidebar.activity = { writerOwners: async () => ({}), writer: () => 'present' };
  const originalTabs = vs.window.tabGroups;
  vs.window.tabGroups = { all: [] };
  try {
    await assert.rejects(sidebar.archive(chat, true), /locked by another process.*Archive it.*or close it/);
    assert.ok(chat.externalWriter);
  } finally { vs.window.tabGroups = originalTabs; }
});

test('a freshly opened idle editor cannot revive a stored turn from an earlier writer', () => {
  const chat = row(), turn = { status: 'inProgress', owner: 'present', startedAt: 100 };
  assert.equal(displayState(chat, reconcileWriter(turn, { startedAt: 101 })), 'stopped');
  assert.equal(displayState(chat, reconcileWriter(turn, { startedAt: 100 })), 'running');
  assert.equal(displayState({ ...chat, status: 'active' }, reconcileWriter(turn, { startedAt: 101 })), 'running');
});

test('a declined archive on an already-closed locally held chat offers its native editor immediately', async () => {
  const chat = row(), sidebar = Object.create(Sidebar.prototype);
  sidebar.member = async () => chat;
  sidebar.activity = { writerOwners: async () => ({ [chat.id]: { local: true } }), writer: () => 'present', get: () => new Map() };
  const original = vs.window;
  let choice, opened, attempts = 0;
  sidebar.backend = () => ({ setArchived: async () => { attempts++; throw Object.assign(new Error(), { code: -32600 }); } });
  sidebar.open = async node => { opened = node.id; };
  vs.window = {
    tabGroups: { all: [], onDidChangeTabs: () => ({ dispose() {} }) },
    showWarningMessage: async (message, action) => {
      assert.ok(message.includes(chat.title) && message.includes('this VS Code window'));
      assert.equal(action, 'Open in Codex editor'); return choice;
    },
  };
  try {
    await sidebar.archive(chat, true);
    assert.equal(opened, undefined);
    choice = 'Open in Codex editor';
    await sidebar.archive(chat, true);
    assert.equal(opened, chat.id);
    assert.equal(attempts, 2);
    assert.equal(chat.externalWriter, undefined);
    assert.equal(sidebar.archiveJobs.size, 0);
  } finally { vs.window = original; }
});

test('a persisted archive intent cancels on reopen or changed activity and tolerates an unknown lock', async () => {
  const chat = row(), original = vs.window;
  let writes = 0;
  const m = Object.assign(Object.create(Sidebar.prototype), {
    epoch: 1, openIds: new Set(), preferences: {}, save: async () => {}, member: async () => chat,
    activity: { writer: () => 'unknown' }, backend: () => ({lastTurn: async () => undefined, setArchived: async () => writes++}),
  });
  vs.window = {tabGroups: {all: []}, showInformationMessage: () => {}};
  const reload = () => { m.preferences = JSON.parse(JSON.stringify({pendingArchives: {[chat.id]: {updated: chat.updated}}})); };
  const run = () => m.retryPendingArchives(new Map([[chat.id, chat]]), 1, Object.entries(m.preferences.pendingArchives));
  try {
    reload(); await run(); assert.ok(m.preferences.pendingArchives[chat.id]);
    m.openIds.add(chat.id); await run(); assert.equal(m.preferences.pendingArchives[chat.id], undefined);
    m.openIds.clear(); reload(); chat.updated++; await run(); assert.equal(m.preferences.pendingArchives[chat.id], undefined);
    assert.equal(writes, 0);
    reload(); m.activity.writer = () => 'gone'; await run(); await run(); assert.equal(writes, 1);
  } finally { vs.window = original; }
});

test('a queued archive with a cold index survives a late refresh and cancels on a genuinely new turn', async t => {
  const chat = row();
  const original = vs.window;
  vs.window = { tabGroups: { all: [] }, showInformationMessage() {} };
  t.after(() => { vs.window = original; });
  let writer = 'present', turnId = ids[1], archives = 0;
  const backend = { lastTurn: async () => ({turnId, status: 'completed'}), setArchived: async () => archives++ };
  const m = Object.assign(Object.create(Sidebar.prototype), {
    epoch: 1, openIds: new Set(), preferences: {}, member: async () => chat, save: async () => {},
    activity: {get: () => new Map(), writer: () => writer}, backend: () => backend,
  });
  const rows = new Map([[chat.id, chat]]);
  const snapshot = () => Object.entries(m.preferences.pendingArchives || {});
  const older = snapshot();
  assert.ok(await m.queueArchive(chat, 1));
  await m.retryPendingArchives(new Map(), 1, older);
  chat.observation = {turnId};
  chat.updated++;
  await m.retryPendingArchives(rows, 1, snapshot());
  assert.equal(m.preferences.pendingArchives[chat.id].turn, turnId);
  assert.equal(archives, 0);
  turnId = ids[2]; chat.observation = {turnId};
  await m.retryPendingArchives(rows, 1, snapshot());
  assert.equal(m.preferences.pendingArchives[chat.id], undefined);
  assert.equal(archives, 0);
  assert.ok(await m.queueArchive(chat, 1));
  writer = 'gone';
  await m.retryPendingArchives(rows, 1, snapshot());
  assert.equal(archives, 1);
});

test('a known local writer can accept an archive even after the editor tab was closed', async () => {
  const sidebar = Object.create(Sidebar.prototype), chat = row();
  const original = vs.window;
  let archives = 0;
  sidebar.member = async () => chat;
  sidebar.activity = { writerOwners: async () => ({ [chat.id]: { local: true } }),
    writer: () => 'present', get: () => new Map() };
  sidebar.backend = () => ({ setArchived: async () => { archives++; } });
  sidebar.refreshHistory = async () => {};
  vs.window = { tabGroups: { all: [] } };
  try {
    await sidebar.archive(chat, true);
    assert.equal(archives, 1);
    assert.equal(sidebar.archiveJobs.size, 0);
    assert.equal(chat.externalWriter, undefined);
  } finally { vs.window = original; }
});

test('the title prompt waits for completion, offers once, and never reopens after dismissal or a new turn', async () => {
  const original = vs.window;
  try {
    for (const accept of [false, true]) {
      const chat = { ...row(), savedName: '🧪 Review sample tests', observation: { status: 'inProgress', turnId: 'first' } };
      const tab = { label: 'Codex', group: { viewColumn: 1 }, input: { viewType: 'chatgpt.conversationEditor',
        uri: { scheme: 'openai-codex', authority: 'route', path: '/local/' + chat.id } } };
      let prompts = 0;
      vs.window = {
        tabGroups: { activeTabGroup: { activeTab: tab }, close: () => assert.fail('Unexpected editor close') },
        showInformationMessage: async (_, action) => { prompts++; return accept ? action : undefined; },
      };
      const m = Object.assign(Object.create(Sidebar.prototype), { rows: new Map([[chat.id, chat]]), offeredTitles: new Set(),
        newTitleTabs: new Set([chat.id]), archiveJobs: new Map(), member: async () => chat,
        activity: { get: () => new Map([[chat.id, { status: 'inProgress', turnId: 'second' }]]) } });
      await m.offerTabTitle(); assert.equal(prompts, 0);
      chat.observation.status = 'completed';
      await m.offerTabTitle(); await m.offerTabTitle(); assert.equal(prompts, 1);
      assert.equal(m.titleRefreshTarget().id, chat.id, 'The sidebar action survives a missed notification');
      vs.window.tabGroups.activeTabGroup.activeTab = undefined;
      assert.equal(m.titleRefreshTarget(), undefined);
      vs.window.tabGroups.activeTabGroup.activeTab = tab;
      assert.equal(m.titleRefreshTarget().turnId, 'first', 'Returning to the stale tab restores the action');
      const name = chat.savedName;
      chat.savedName = undefined;
      assert.equal(m.titleRefreshTarget(), undefined, 'Only provider names should trigger a tab refresh');
      tab.label = chat.savedName = name;
      assert.equal(m.titleRefreshTarget(), undefined);
    }
  } finally { vs.window = original; }
});

test('automatic caption refresh checks the saved title, focused editor and first completed turn again before reopening once', async () => {
  const original = { window: vs.window, workspace: vs.workspace, commands: vs.commands, Uri: vs.Uri };
  const chat = { ...row(), savedName: undefined, title: 'First message', observation: { status: 'completed', turnId: 'first' } };
  const tab = { label: 'Codex', group: { viewColumn: 2 }, input: { viewType: 'chatgpt.conversationEditor',
    uri: { scheme: 'openai-codex', authority: 'route', path: '/local/' + chat.id } } };
  const activeTabGroup = { activeTab: tab };
  let closes = 0, opens = 0, onlyTurn = false, switchAway = false;
  try {
    vs.workspace = { getConfiguration: () => ({ get: () => true }) };
    vs.window = { state: { focused: true }, tabGroups: { all: [], activeTabGroup, close: async (editor) => {
      assert.equal(editor, tab); closes++; return true;
    } }, showInformationMessage: () => { throw Error('Unexpected notification'); } };
    vs.Uri = { from: (uri) => uri };
    vs.commands = { executeCommand: async (command, uri, type, options) => {
      assert.equal(command, 'vscode.openWith'); assert.equal(uri.path, tab.input.uri.path);
      assert.equal(type, tab.input.viewType); assert.equal(options.viewColumn, 2); opens++;
    } };
    const m = Object.assign(Object.create(Sidebar.prototype), { rows: new Map([[chat.id, chat]]), offeredTitles: new Set(),
      newTitleTabs: new Set([chat.id]), archiveJobs: new Map(), member: async () => chat,
      activity: { get: () => new Map([[chat.id, chat.observation]]) },
      backend: () => ({ isOnlyCompletedTurn: async () => {
        if (switchAway) activeTabGroup.activeTab = undefined;
        return onlyTurn;
      } }) });
    await m.offerTabTitle();
    chat.savedName = 'Review sample tests';
    await m.offerTabTitle();
    onlyTurn = true;
    vs.window.state.focused = false; await m.offerTabTitle();
    vs.window.state.focused = true; switchAway = true; await m.offerTabTitle();
    activeTabGroup.activeTab = tab; switchAway = false;
    chat.observation.status = 'inProgress'; await m.offerTabTitle();
    chat.observation.status = 'completed';
    assert.equal(closes, 0);
    await Promise.all([m.offerTabTitle(), m.offerTabTitle()]);
    await m.offerTabTitle();
    assert.equal(closes, 1); assert.equal(opens, 1);
  } finally { Object.assign(vs, original); }
});

test('only available banked resets with a valid deadline in the next 24 hours warn', () => {
  const { availableReset, resetExpiry, detailsHtml } = require('../src/usageDetails');
  const now = Date.UTC(2026, 11, 7);
  const credit = { id: 'first', resetType: 'codexRateLimits', status: 'available', expiresAt: now / 1000 + 86400 };
  const limits = { accountId: 'sample', rateLimits: { primary: { usedPercent: 88, resetsAt: now / 1000 + 60 } },
    rateLimitResetCredits: { availableCount: 1, credits: [credit] } };
  const warning = (data, at = now) => resetExpiry(availableReset(data, at), at).warning;
  assert.equal(resetExpiry(credit, now - 5000).delay, 5000);
  assert.equal(warning(limits, now - 1), undefined);
  assert.equal(warning(limits).remaining, '24h');
  assert.equal(warning(limits, now + 86400000 - 3660000).remaining, '1h 1m');
  assert.equal(warning(limits, now + 86400000 - 60000).remaining, '1m');
  assert.equal(warning(limits, now + 86400000 - 1).remaining, '<1m');
  assert.equal(warning(limits, now + 86400000), undefined);
  const html = detailsHtml({ limits, checked: now }, now);
  assert.ok(html.includes(warning(limits).deadline));
  assert.match(html, /reset-warning.*Banked reset expires in 24h.*Use one reset.*Account activity/);
  assert.doesNotMatch(detailsHtml({ limits, checked: now }, now - 1), /reset-warning/);
  assert.doesNotMatch(detailsHtml({ limits, checked: now }, now + 86400000), /reset-warning|redeem-reset|1 reset available/);
  assert.equal(warning({ ...limits, accountId: null }), undefined);
  assert.equal(warning({ ...limits, rateLimitResetCredits: undefined }), undefined);
  for (const item of [null, { ...credit, id: '' }, { ...credit, status: 'redeemed' }, { ...credit, resetType: 'other' },
    ...[null, undefined, NaN, Infinity, String(credit.expiresAt)].map(expiresAt => ({ ...credit, expiresAt }))]) {
    limits.rateLimitResetCredits.credits = [item];
    assert.equal(warning(limits), undefined);
  }
});

test('the sidebar keeps credits through meter updates, ticks through expiry and clears after redemption', t => {
  const { SidebarView } = require('../src/sidebar');
  const now = Date.UTC(2026, 11, 7);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const credit = { id: 'soon', resetType: 'codexRateLimits', status: 'available', expiresAt: now / 1000 + 30 };
  const later = { ...credit, id: 'later', expiresAt: credit.expiresAt + 3700 };
  const limits = { accountId: 'sample', rateLimitResetCredits: { availableCount: 2, credits: [later, credit] } };
  const model = Object.assign(Object.create(Sidebar.prototype), {
    scope: { folders: ['project'] }, context: { globalState: { get() {}, update() {} } }, details: { limits, checked: now },
  });
  let warning, report;
  model.sessions = Object.assign(Object.create(SidebarView.prototype), {
    ready: true, view: { visible: true }, model,
    publish(type, html, data) {
      if (type === 'usage') warning = data.warning;
      if (type === 'details') report = html;
    },
  });
  model.applyUsage(limits);
  model.applyUsage({ rateLimits: {} }, true);
  assert.equal(warning.remaining, '<1m');
  assert.equal(warning.label, 'Reset expires in <1m');
  model.autoResetEnabled = () => true;
  model.renderUsage();
  assert.equal(warning.label, 'Reset expires in <1m (auto)');
  assert.match(warning.description, /Auto-use is on for the final 10 minutes/);
  t.mock.timers.tick(30000);
  assert.equal(warning.remaining, '1h 1m');
  assert.equal(warning.label, 'Reset expires in 1h 1m (auto)');
  model.autoResetEnabled = () => false;
  model.renderUsage();
  assert.equal(warning.label, 'Reset expires in 1h 1m');
  assert.doesNotMatch(warning.description, /Auto-use/);
  assert.match(report, /Banked reset expires in 1h 1m.*1 reset available/);
  t.mock.timers.tick(40001);
  assert.equal(warning.remaining, '1h');
  model.applyUsage({ accountId: 'sample', rateLimitResetCredits: { availableCount: 0, credits: [] } });
  assert.equal(warning, undefined);
  model.sessions.dispose();
});

test('usage details show remaining allowance, daily activity, pacing, and eligible reset credits', () => {
  const { detailsHtml, availableReset, dashboard } = require('../src/usageDetails');
  const now = Date.UTC(2026, 11, 7);
  const credit = { id: 'reset-1', status: 'available', resetType: 'codexRateLimits', expiresAt: now / 1000 + 3600 };
  const limits = { accountId: 'demo', rateLimits: { primary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: now / 1000 + 3 * 86400 } },
    rateLimitResetCredits: { availableCount: 1, credits: [credit] } };
  const html = detailsHtml({ limits, checked: now, activity: { summary: { lifetimeTokens: 1234 }, dailyUsageBuckets: [{startDate:'2026-12-06', tokens: 12}] } }, now);
  assert.match(html, /40% used/);
  assert.match(html, /<progress max="100" value="40" aria-label="Weekly limit used"/);
  assert.match(html, /20 percentage points per day/);
  assert.match(html, /Tokens on 2026-12-06/); assert.match(html, /Use one reset/);
  assert.equal(dashboard, 'https://chatgpt.com/settings/usage?tab=overview');
  const lifetime = 2468100000;
  const account = detailsHtml({ activity: { summary: { lifetimeTokens: lifetime } }, checked: now }, now);
  assert.ok(account.includes('<span>Lifetime tokens</span>'));
  assert.ok(account.includes('aria-description="2.5B tokens">2.5B</b>'));
  assert.equal(availableReset(limits, now + 3600000), undefined);
  assert.equal(availableReset({ ...limits, accountId: null }, now), undefined);
  assert.doesNotMatch(detailsHtml({ checked: now, limits: null }), /id="redeem-reset"/);
});

test('usage dates follow the current cycle through today and preserve unreported days', () => {
  const { detailsHtml } = require('../src/usageDetails');
  const local = (day, hour) => +new Date(2026, 11, day, hour);
  const weekly = (reset) => ({ usedPercent: 20, windowDurationMins: 10080, resetsAt: reset / 1000 });
  const five = (reset) => ({ usedPercent: 5, windowDurationMins: 300, resetsAt: reset / 1000 });
  const chart = (now, primary, secondary, period = 'cycle') => detailsHtml({ limits: { rateLimits: { primary, secondary } }, checked: now, period,
    activity: { dailyUsageBuckets: [{startDate:'2026-12-02',tokens:99999},{startDate:'2026-12-04',tokens:0},
      {startDate:'2026-12-06',tokens:123},{startDate:'2026-12-08',tokens:99999}] } }, now);
  const dates = (html) => [...html.matchAll(/<time datetime="([^"]+)"/g)].map((m) => m[1]);
  const reset = local(10, 20);
  const week = chart(local(7, 15), five(local(7, 18)), weekly(reset));
  assert.deepEqual(dates(week), [3,4,5,6,7].map((n) => '2026-12-0' + n));
  assert.match(week, /Mon, Dec 7/);
  assert.match(week, /value="0" aria-label="Tokens on 2026-12-04"/);
  assert.match(week, /Pending/);
  assert.match(week, /No report/);
  assert.match(week, /Latest reported day: Sun, Dec 6/);
  assert.match(week, /Mon, Dec 7 · today/);
  assert.doesNotMatch(week, /99,999/);
  assert.equal(dates(chart(local(3, 21), weekly(reset))).length, 1);
  assert.equal(dates(chart(local(10, 19), weekly(reset))).length, 7);
  assert.equal(dates(chart(local(10, 21), weekly(local(17, 20)))).length, 1);
  const recent = chart(local(10, 21), weekly(local(17, 20)), undefined, 'recent');
  assert.equal(dates(recent).length, 7);
  assert.match(recent, /value="recent" selected/);
  assert.match(recent, /Tokens on 2026-12-06/);
  assert.equal(dates(chart(local(7, 1), five(local(7, 3)))).length, 2);
  assert.match(chart(local(7, 15), weekly(local(6, 20))), /value="recent" selected/);
  const month = chart(local(7, 15), undefined, undefined, 'month');
  const detailDates = dates(month.split('<details id="monthly-totals">')[1]);
  const expectedDates = Array.from({ length: 30 }, (_, i) =>
    new Date(Date.UTC(2026, 10, 8 + i)).toISOString().slice(0, 10));
  assert.deepEqual(detailDates, expectedDates);
  const recentDates = dates(chart(local(7, 15), undefined, undefined, 'recent'));
  assert.deepEqual(recentDates, expectedDates.slice(-7));
  assert.match(month, /aria-label="Daily totals, oldest first"/);
  assert.equal((month.match(/<g data-tooltip="/g) || []).length, 30);
  assert.match(month, /Dec 4: 0 tokens"><circle/);
  assert.match(month, /Dec 7: Pending"><path class="missing-bar"/);
  assert.match(month, /<span>100K<\/span><span>75K<\/span><span>50K<\/span><span>25K<\/span><span>0<\/span>/);
  assert.equal((month.match(/class="chart-gridline"/g) || []).length, 4);
  assert.match(month, /class="chart-gridline" d="M0 48h300"/);
  assert.match(month, /value="month" selected/);
  assert.equal((month.match(/class="peak-bar"/g) || []).length, 1);
  assert.match(month, /<figcaption class="peak-label">Peak /);
  assert.match(month, /class="peak-line" d="M0 ([\d.]+)h300"/);
  const peakY = Number(month.match(/class="peak-line" d="M0 ([\d.]+)/)[1]);
  assert.equal(peakY, Number(month.match(/class="peak-bar" x="[\d.]+" y="([\d.]+)"/)[1]));
  assert.match(month, /Dec 2: 100K tokens \(30-day peak\)"><rect class="peak-bar"/);
  const tiedMonth = chart(local(8, 15), undefined, undefined, 'month');
  assert.equal((tiedMonth.match(/class="peak-bar"/g) || []).length, 2);
  assert.doesNotMatch(chart(local(1, 15), undefined, undefined, 'month'), /class="peak-(bar|line|label)"/);
  assert.match(month, /aria-description="100K tokens">100K<\/span>/);
  assert.doesNotMatch(month, /<title>|99,999/);
  assert.doesNotMatch(month, /value="cycle"/);
});

test('intraday allowance starts again on account, window or local date changes', () => {
  const { dailyAllowance, detailsHtml } = require('../src/usageDetails');
  const now = +new Date(2026, 11, 8, 12), reset = now + 2 * 86400000;
  const limits = { accountId: 'fixture', rateLimits: { secondary: { windowDurationMins: 10080, resetsAt: reset / 1000, usedPercent: 46 } } };
  const rows = usageRows(limits);
  const baseline = dailyAllowance(null, limits, rows, now);
  rows[0].percent += 4;
  assert.equal(dailyAllowance(baseline, limits, rows, now + 90000), baseline);
  limits.rateLimits.secondary.usedPercent = 50;
  assert.match(detailsHtml({ limits, baseline, checked: now }, now + 90000), /4 percentage points used/);
  for (const other of [{account:'other'}, {reset:reset+1000}, {at:now-86400000}, {percent:80}]) {
    assert.equal(dailyAllowance({...baseline,...other}, limits, rows, now).percent, 50);
  }
  assert.equal(dailyAllowance(baseline, {}, rows, now), undefined);
});

test('daily tokens use the same compact notation in rows, hovers and accessible labels', () => {
  const { detailsHtml } = require('../src/usageDetails');
  const now = +new Date(2026, 11, 7, 12);
  const cases = [[0, '0'], [999, '999'], [1000, '1K'], [10532, '10.5K'], [999999, '1M'], [2412345, '2.4M'], [1234567890, '1.2B']];
  const activity = { summary: { peakDailyTokens: 1234567890 }, dailyUsageBuckets: cases.map(([tokens], i) => ({ startDate: '2026-12-0' + (i + 1), tokens })) };
  const html = detailsHtml({ activity, checked: now }, now);
  for (const [value, short] of cases) {
    assert.ok(html.includes('value="' + value + '"'));
    assert.ok(html.includes('aria-description="' + short + ' tokens">' + short + '</span>'));
    assert.ok(html.includes('aria-valuetext="' + short + ' tokens"'));
  }
  assert.ok(html.includes('>1.2B</b>'));
});

function resetFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banked-reset-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const credit = { id: 'credit-0', status: 'available', resetType: 'codexRateLimits', expiresAt: Math.floor(Date.now() / 1000) + 300 };
  const limits = { accountId: 'test-account', rateLimitResetCredits: { availableCount: 1, credits: [credit] } };
  const calls = [];
  const client = { usage: async () => limits,
    consumeReset: async (...args) => { calls.push(args); return { outcome: 'reset' }; } };
  return { dir, credit, client, limits, calls, accountId: limits.accountId, automatic: true, enabled: () => true, current: () => true };
}

test('automatic reset requires explicit User opt-in, a supported workspace and enabled Codex', t => {
  const setting = require('../src/settings').properties['workspaceChats.codex.autoUseReset'];
  assert.equal(setting.default, false);
  assert.equal(setting.scope, 'machine');
  const config = vs.workspace.getConfiguration;
  t.after(() => { vs.workspace.getConfiguration = config; });
  const values = { workspaceValue: true, defaultValue: true };
  vs.workspace.getConfiguration = () => ({ inspect: key => key === 'codex.autoUseReset' ? values : undefined });
  const model = Object.assign(Object.create(Sidebar.prototype), { scope: { folders: ['local'] }, providers: { codex: true } });
  assert.equal(model.autoResetEnabled(), false);
  values.globalValue = true;
  assert.equal(model.autoResetEnabled(), true);
  model.providers.codex = false;
  assert.equal(model.autoResetEnabled(), false);
  model.providers.codex = true;
  model.scope.folders = [];
  assert.equal(model.autoResetEnabled(), false);
});

test('automatic use starts at ten minutes even when hidden and never repeats after refresh', async t => {
  const { resetDelay } = require('../src/autoReset');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 7) });
  const { dir, credit, client, limits, calls } = resetFixture(t);
  const original = vs.window;
  const messages = [];
  vs.window = { showInformationMessage: text => messages.push(text) };
  t.after(() => { vs.window = original; });
  const model = Object.assign(Object.create(Sidebar.prototype), { epoch: 1, context: { globalStorageUri: { fsPath: dir } },
    sessions: { visible: false }, autoResetEnabled: () => true, backend: () => client, refreshUsage() {} });
  credit.expiresAt += 301;
  assert.equal(resetDelay(credit), 1000);
  assert.equal(resetDelay(credit, credit.expiresAt * 1000), undefined);
  model.scheduleReset(limits);
  t.mock.timers.tick(999);
  assert.equal(calls.length, 0);
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], credit.id);
  assert.equal(messages.length, 1);
  model.scheduleReset(limits);
  assert.equal(model.autoTimer, undefined);
  model.scheduleReset({ ...limits, rateLimitResetCredits: { availableCount: 1, credits: [{ ...credit, expiresAt: null }] } });
  assert.equal(model.autoTimer, undefined);
});

test('automatic use fails closed on stale identity, timing, configuration, storage and missing credits', async t => {
  const { useReset } = require('../src/autoReset');
  const f = resetFixture(t);
  const { credit, limits, client } = f;
  for (const alt of [{ id: 'different' }, { expiresAt: credit.expiresAt + 1 }, { expiresAt: null },
    { expiresAt: 1 }, { id: '' }, { status: 'redeemed' }, { resetType: 'other' }]) {
    const candidate = { ...credit, ...alt };
    client.usage = async () => ({ ...limits, rateLimitResetCredits: { availableCount: 1, credits: [candidate] } });
    await useReset(f);
  }
  client.usage = async () => ({ ...limits, accountId: 'another-account' });
  await useReset(f);
  client.usage = async () => limits;
  await useReset({ ...f, enabled: () => false });
  await useReset({ ...f, current: () => false });
  assert.equal((await useReset({ ...f, dir: undefined })).unverified, true);
  credit.expiresAt += 400;
  await useReset(f);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(fs.readdirSync(f.dir), []);
});

test('ten hosts competing for ten credits send one specific request even with a lost response', async t => {
  const { fork } = require('node:child_process');
  const { once } = require('node:events');
  const { useReset } = require('../src/autoReset');
  const f = resetFixture(t);
  const credits = Array.from({ length: 10 }, (_, i) => ({ ...f.credit, id: 'credit-' + i, expiresAt: f.credit.expiresAt + Math.max(0, i - 1) }));
  const results = [];
  const hosts = credits.map(() => {
    const child = fork(path.join(__dirname, 'reset-worker.cjs'), [], { execArgv: [], windowsHide: true });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    child.on('message', msg => { if (msg !== 'ready') results.push(msg); });
    return { child, ready: once(child, 'message'), exit: once(child, 'exit') };
  });
  await Promise.all(hosts.map(h => h.ready));
  hosts.forEach(({ child }, i) => child.send({ dir: f.dir, limits: { ...f.limits, rateLimitResetCredits: {
    availableCount: credits.length, credits: i % 2 ? credits : [...credits].reverse(),
  } } }));
  for (const [code] of await Promise.all(hosts.map(h => h.exit))) assert.equal(code, 0);
  const requests = results.filter(r => r.id);
  assert.deepEqual(requests.map(r => r.id), ['credit-0']);
  assert.ok(validId(requests[0].key));
  assert.equal(results.filter(r => r.skipped).length, 9);
  assert.equal(results.filter(r => r.notice?.includes('could not be confirmed')).length, 1);
  assert.equal((await useReset(f)).skipped, true, 'a restarted host must not retry');
  assert.equal(f.calls.length, 0);
});

test('manual and automatic attempts share a guard that survives expiry and permits a separate future window', async t => {
  const { useReset } = require('../src/autoReset');
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 7) });
  const f = resetFixture(t);
  await Promise.all([useReset({ ...f, automatic: false }), useReset(f)]);
  assert.equal(f.calls.length, 1);
  t.mock.timers.tick(301000);
  const next = { ...f.credit, id: 'second', expiresAt: f.credit.expiresAt + 599 };
  f.limits.rateLimitResetCredits.credits = [next];
  assert.equal((await useReset({ ...f, credit: next })).skipped, true);
  next.id = 'separate';
  next.expiresAt = f.credit.expiresAt + 600;
  assert.equal((await useReset({ ...f, credit: next })).applied, true);
  assert.deepEqual(f.calls.map(x => x[0]), ['credit-0', 'separate']);
});

test('reset redemption requires confirmation and rechecks the same account and credit', async () => {
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;
  const credit = { id: 'fixture-credit', title: 'Full reset', resetType: 'codexRateLimits', status: 'available', expiresAt };
  const later = { ...credit, id: 'later', expiresAt: expiresAt + 7 * 86400 };
  const limits = { accountId: 'fixture', rateLimitResetCredits: { availableCount: 2, credits: [later, credit] } };
  const model = Object.create(Sidebar.prototype);
  model.details = { limits }; model.sessions = { renderDetails() {} };
  let fresh = limits, calls = [], notice;
  model.backend = () => ({ usage: async () => fresh, consumeReset: async (...args) => { calls.push(args); return { outcome: 'reset' }; } });
  model.loadDetails = async (value) => { notice = value; };
  const old = vs.window.showWarningMessage;
  try {
    vs.window.showWarningMessage = async (_, {detail}) => {
      const stamp = new Date(expiresAt * 1000).toLocaleString(undefined, {
        weekday:'long', day:'numeric', month:'long', year:'numeric', hour:'numeric', minute:'2-digit', timeZoneName:'short',
      });
      assert.ok(detail.includes('Full reset') && detail.includes(stamp));
      return undefined;
    };
    await model.redeemReset(); assert.equal(calls.length, 0);
    vs.window.showWarningMessage = async () => 'Use one reset';
    fresh = { ...limits, accountId: 'changed' };
    await model.redeemReset(); assert.equal(calls.length, 0);
    fresh = { ...limits, rateLimitResetCredits: { availableCount: 1, credits: [later] } };
    await model.redeemReset(); assert.equal(calls.length, 0);
    fresh = limits;
    await Promise.all([model.redeemReset(),model.redeemReset()]);
    assert.equal(calls.length, 1); assert.equal(calls[0][0], credit.id);
    assert.ok(validId(calls[0][1])); assert.equal(notice, 'Reset applied.');
  } finally { vs.window.showWarningMessage = old; }
});

test('a stalled Codex activation cannot block the reader or make history wait a second time', async t => {
  const extensions = vs.extensions;
  t.after(() => { vs.extensions = extensions; });
  let calls = 0;
  vs.extensions = { getExtension: () => ({ activate() { calls++; return new Promise(() => {}); } }) };
  const sidebar = Object.assign(Object.create(Sidebar.prototype), {
    startupPhase: 'loading', scope: { folders: [project] }, preferences: {}, epoch: 1,
    nativeLog: () => ({ scheme: 'file', fsPath: path.join(os.tmpdir(), randomUUID()) }),
    backend: () => { throw Error('reached the independent reader'); },
  });
  sidebar.nativeStartup = sidebar.waitForNative(10);
  assert.equal(await sidebar.nativeStartup, true);
  await assert.rejects(sidebar.load(1), /reached the independent reader/);
  assert.equal(calls, 1);
});

test('Windows startup prioritizes only enabled Codex restores, independently of Claude', t => {
  const workspace = vs.workspace;
  t.after(() => { vs.workspace = workspace; });
  for (const codex of [false, true]) for (const claude of [false, true]) {
    for (const restore of [false, true]) for (const open of [false, true]) {
      vs.workspace = { getConfiguration: () => ({ get: key => key === 'restoreLastChatOnStartup' && restore }) };
      const pending = Promise.resolve(true);
      const sidebar = Object.assign(Object.create(Sidebar.prototype), {
        providers: { claude, codex }, scope: { folders: [project] }, epoch: 1,
        context: { workspaceState: { get: () => ids[0] } },
        openIds: new Set(open ? [ids[0]] : []), waitForNative: () => pending,
      });
      sidebar.configureNativeStartup();
      const priority = process.platform === 'win32' && codex && (open || restore);
      assert.equal(sidebar.nativeStartup, priority ? pending : undefined, JSON.stringify({ codex, claude, restore, open }));
    }
  }
});

test('changing folders preserves an in-progress native wait until Codex is disabled', () => {
  const pending = Promise.resolve(true);
  const sidebar = Object.assign(Object.create(Sidebar.prototype), {
    providers: { codex: true }, scope: { folders: [neighbor] }, epoch: 2, nativeStartup: pending,
  });
  sidebar.configureNativeStartup();
  assert.equal(sidebar.nativeStartup, pending);
  sidebar.providers.codex = false;
  sidebar.configureNativeStartup();
  assert.equal(sidebar.nativeStartup, undefined);
});

test('a pending native startup holds the observer and disposal cancels its launch', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-startup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const platform = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform];
  const folder = path.join(root, 'bin', platform + '-' + (process.arch === 'arm64' ? 'aarch64' : 'x86_64'));
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, process.platform === 'win32' ? 'codex.exe' : 'codex'), '');
  let ready;
  const extensions = vs.extensions;
  t.after(() => { vs.extensions = extensions; });
  vs.extensions = { getExtension: () => ({ extensionPath: root }) };
  const sidebar = Object.assign(Object.create(Sidebar.prototype), {
    nativeStartup: new Promise(resolve => { ready = resolve; }),
    context: { extension: { packageJSON: { version: 'test' } } },
  });
  const client = sidebar.backend();
  assert.equal(sidebar.backend(), client);
  const usage = client.usage(), history = client.list([root]);
  assert.equal(client.child, undefined);
  client.close();
  ready();
  await Promise.all([usage, history].map(job => assert.rejects(job, /Workspace Chats closed/)));
  assert.equal(client.child, undefined);
});

test('only a new native initialize reply after a fatal error permits last-chat restore', async t => {
  const { waitForNativeStartup } = require('../src/startupRecovery');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-startup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'Codex.log');
  const end = Date.now(), start = end - 10000;
  const stamp = ms => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 23).replace('T', ' ');
  const append = (message, time = start + 1) => fs.appendFileSync(file, stamp(time) + ' ' + message + '\r\n');
  const spawn = '[info] [CodexMcpConnection] Spawning codex app-server';
  const init = '[info] [CodexMcpConnection] Initialize received id=1';
  const fatal = '[error] [CodexMcpConnection] Codex process fatal error errorMessage="Codex app-server process exited unexpectedly (code=2 (0x2), signal=null)" exitCode=2';
  const ready = () => waitForNativeStartup(file, start, () => true, end);
  assert.equal(await ready(), true, 'missing log falls back after the deadline');
  append(fatal, start - 1);
  append('[warning] Shared app-server unavailable: IOException');
  append(spawn);
  append(init.replace('id=1', 'id=10'));
  assert.equal(await ready(), true, 'slow startup still permits last-chat restore after the deadline');
  append(init);
  assert.equal(await ready(), true);
  append(fatal);
  assert.equal(await ready(), false);
  append(spawn);
  append(init.replace('id=1', 'id=10'));
  assert.equal(await ready(), false, 'a spawn after a fatal error still needs a fresh initialize reply');
  append(init, end + 1);
  assert.equal(await ready(), false);
  append(init);
  assert.equal(await ready(), true);
  append(fatal);
  assert.equal(await ready(), false, 'a second failure supersedes the initialize reply');
});

test('Claude advisor and main costs stay separate across efforts and cache writes', () => {
  const { claudeSamples, summarize } = require('../src/chatUsage');
  const { chatHover } = require('../src/chatHover');
  const model = 'claude-fable-5-2';
  const step = { type: 'advisor_message', model, input_tokens: 90000, output_tokens: 10000 };
  const usage = summarize([
    ...claudeSamples({ effort: 'high', message: { model, usage: {
      input_tokens: 100000, output_tokens: 50000, cache_read_input_tokens: 200000,
      cache_creation_input_tokens: 250000, cache_creation: { ephemeral_1h_input_tokens: 150000 },
      iterations: [{ type: 'message', input_tokens: 100000 }, step, step],
    } } }),
    ...claudeSamples({ perTurnEffort: 'medium', message: { model, usage: { input_tokens: 190000, output_tokens: 10000 } } }),
  ]);
  assert.equal(usage.tokens, 1000000);
  assert.equal(usage.groups.length, 2);
  assert.equal(usage.groups[1].calls, 2);
  assert.equal(require('../src/chatUsage').costUsd(usage).toFixed(2), '10.40');
  const hover = chatHover({ usage }, 'USD');
  assert.equal(hover.price, '$10.4');
  assert.equal(hover.html.match(/<progress /g).length, 3);
  assert.match(hover.html, /Main<\/div><span class="token-share">80%<\/span><span class="token-price">\$8.2/);
  assert.match(hover.text, /Fable 5.2 · Main, 80%.*High In 550K Out 50K, 60%/);
  assert.match(hover.text, /Medium In 190K Out 10K, 20%/);
  assert.match(hover.text, /Advisor, 2 calls In 180K Out 20K, 20%/);
  assert.equal(chatHover({ usage }, 'AUD').price, '$15.9');
  assert.doesNotMatch(chatHover({ usage }, 'None').html, /\$|Cost|Exchange rate/);
});

test('Codex uses cumulative deltas once and separates models without adding reasoning twice', async t => {
  const { readCodex } = require('../src/chatUsage');
  const { chatHover } = require('../src/chatHover');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = randomUUID();
  const file = path.join(dir, id + '.jsonl');
  const usage = (input, output) => ({ type: 'event_msg', payload: { type: 'token_count', info: {
    total_token_usage: { input_tokens: input, cached_input_tokens: 100000, output_tokens: output,
      total_tokens: input + output, reasoning_output_tokens: 1000 },
  } } });
  const events = [
    { type: 'session_meta', payload: { id } },
    { type: 'turn_context', payload: { model: 'gpt-6.2-astra', effort: 'high' } },
    usage(200000, 10000), usage(200000, 10000),
    { type: 'turn_context', payload: { model: 'gpt-6.2-sol', effort: 'low' } },
    usage(280000, 20000),
  ];
  fs.writeFileSync(file, events.map(event => JSON.stringify(event)).join('\n'));
  const summary = await readCodex(file, id);
  assert.equal(summary.tokens, 300000);
  fs.writeFileSync(file + '.zst', require('node:zlib').zstdCompressSync(fs.readFileSync(file)));
  assert.deepEqual(await readCodex(file + '.zst', id), summary);
  assert.equal(require('../src/chatUsage').costUsd(summary).toFixed(2), '1.50');
  assert.equal(summary.groups[1].input, 80000);
  const mixed = chatHover({ usage: summary }, 'USD');
  assert.equal(mixed.html.match(/<progress /g).length, 2);
  assert.equal(mixed.html.match(/class="token-share"/g).length, 2);
  assert.equal(mixed.html.match(/class="token-model"/g).length, 2);
  assert.equal(await readCodex(file, randomUUID()), undefined);
  events[3] = { type: 'turn_context', payload: { model: '<unknown>' } };
  events.splice(4, 1);
  fs.writeFileSync(file, events.map(event => JSON.stringify(event)).join('\n'));
  const hover = chatHover({ usage: await readCodex(file, id) }, 'USD');
  assert.equal(hover.price, '');
  assert.match(hover.html, /Cost unavailable/);
  assert.match(hover.html, /&lt;unknown&gt;/);
});

test('ruble and yen estimates round only for display and keep compact thousands', () => {
  const { claudeSamples, summarize } = require('../src/chatUsage');
  const { chatHover } = require('../src/chatHover');
  const model = 'claude-opus-5-5';
  const usage = summarize(claudeSamples({ effort: 'high', message: { model, usage: { input_tokens: 250000, output_tokens: 0 } } }));
  for (const [currency, symbol] of [['RUB', '₽'], ['JPY', '¥']]) {
    const hover = rate => chatHover({ usage }, currency, { quotes: { [currency]: { rate, date: '2026-12-15' } } });
    assert.equal(hover(100.1).price, symbol + '100');
    assert.equal(hover(100.6).price, symbol + '101');
    assert.ok(hover(100.1).text.includes('High In 250K · Out 0'));
    assert.doesNotMatch(hover(100.1).html, /progress|100%|Token share/);
    assert.equal(hover(100.1).html.split(symbol + '100').length, 2);
    assert.ok(!hover(100.1).html.includes(symbol + '100.1'));
    assert.equal(hover(.9).price, '<' + symbol + '1');
    assert.equal(hover(999.6).price, symbol + '1.0K');
    assert.equal(hover(1230).price, symbol + '1.2K');
  }
});

test('daily feeds reprice saved usage, persist separately and skip requests when disabled', async t => {
  const { DailyRates } = require('../src/dailyRates');
  const { claudeSamples, summarize } = require('../src/chatUsage');
  const { chatHover } = require('../src/chatHover');
  const usage = summarize(claudeSamples({ message: { model: 'claude-opus-5-5',
    usage: { input_tokens: 1000000, output_tokens: 0 } } }));
  const saved = new Map();
  const storage = { get: key => saved.get(key), update: (key, value) => saved.set(key, value) };
  const calls = [];
  let price = 15;
  let offline = false;
  const request = async url => {
    calls.push(url);
    if (url.includes('models.dev')) {
      const cost = { input: price, output: 20, cache_read: .1, cache_write: 5 };
      return { anthropic: { models: { 'claude-opus-5-5': { cost } } }, openai: { models: { 'gpt-example': { cost } } } };
    }
    if (offline) throw new Error('offline');
    return ['AUD','CAD','CNY','EUR','GBP','JPY','RUB'].map(quote =>
      ({ base: 'USD', quote, rate: quote === 'RUB' ? 80 : 7, date: '2026-12-15' }));
  };
  const rates = new DailyRates(storage, () => {}, request);
  t.after(() => rates.dispose());
  await rates.configure('None');
  assert.equal(calls.length, 0);
  assert.equal(chatHover({ usage }, 'USD', rates).price, '$4.0');
  await Promise.all([rates.configure('RUB'), rates.configure('CNY')]);
  assert.equal(calls.length, 2);
  assert.equal(chatHover({ usage }, 'RUB', rates).price, '₽1.2K');
  assert.match(chatHover({ usage }, 'CNY', rates).html, /CNY ¥105\.0/);
  assert.match(chatHover({ usage }, 'JPY', rates).html, /JPY ¥105<\/strong>/);
  rates.configure('None');
  const reopened = new DailyRates(storage, () => {}, request);
  t.after(() => reopened.dispose());
  await reopened.configure('RUB');
  assert.equal(calls.length, 2);
  assert.equal(chatHover({ usage }, 'RUB', reopened).price, '₽1.2K');
  reopened.dispose();
  for (const record of saved.values()) record.updated -= 86400001;
  price = 25;
  offline = true;
  await reopened.configure('RUB');
  assert.equal(calls.length, 4);
  assert.equal(chatHover({ usage }, 'RUB', reopened).price, '₽2.0K');
  reopened.dispose();
  await reopened.configure('CNY');
  assert.equal(calls.length, 5);
  assert.match(calls.at(-1), /frankfurter/);
});

test('disabling pricing cancels active requests and ignores late results', async () => {
  const { DailyRates } = require('../src/dailyRates');
  const signals = [];
  const rates = new DailyRates({ get: () => undefined }, () => assert.fail('late render'), async (_, signal) => {
    signals.push(signal);
    return {};
  });
  const pending = rates.configure('USD');
  rates.configure('None');
  await pending;
  assert.equal(signals.length, 2);
  assert.ok(signals.every(signal => signal.aborted));
  assert.equal(rates.timer, undefined);
});

test('dragging groups persists both directions without changing membership or system groups', async () => {
  const m = Object.create(Sidebar.prototype);
  const groups = ['a','b','c'].map(id => ({ id }));
  m.preferences = { groups, assignments: { chat:'b' } };
  const saved = [];
  m.save = async () => saved.push(groups.map(g => g.id).join(''));
  await m.reorderGroup('a','c',true);
  await m.reorderGroup('a','b',false);
  await m.reorderGroup('a','b',false);
  await m.reorderGroup('a',':archived',true);
  await m.reorderGroup(':ungrouped','a',false);
  await m.reorderGroup('a','a',true);
  assert.deepEqual(saved, ['bca','abc']);
  assert.equal(m.preferences.assignments.chat,'b');
});

test('group archive confirms once, rechecks membership, skips busy chats and continues after failures', async t => {
  const m = Object.create(Sidebar.prototype);
  const old = vs.window, location = vs.ProgressLocation;
  t.after(() => { vs.window = old; vs.ProgressLocation = location; });
  vs.ProgressLocation = { Notification: 1 };
  const messages = [], changes = [], synced = [];
  let confirm = false;
  vs.window = { tabGroups:{ all:[] },
    showWarningMessage: async (msg, opts, action) => {
      messages.push(msg);
      if (confirm && opts?.modal) { m.preferences.assignments.moved = 'other'; return action; }
    },
    withProgress: (_,work) => work({ report() {} },{}),
    showInformationMessage: msg => messages.push(msg)
  };
  m.providers = {codex:true};
  m.rows = new Map(['busy','open','locked','failed','ok','moved'].map(id => [id, {
    id, open:id==='open', externalWriter:id==='locked', display:id==='busy'?'waiting':'finished'
  }]));
  m.sessions = { claudeRows:new Map([['claude',{}]]), claudeTabs:()=>new Map(),
    claudeRow:id=>id==='claude'?{id}:undefined, changeClaude:async(id,opts)=>changes.push([id,opts.archived]), syncClaudeArchive:ids=>synced.push(ids) };
  m.preferences = { groups:[{id:'g',label:'Planning'}], assignments:Object.fromEntries([...m.rows.keys(),'claude'].map(id=>[id,'g'])) };
  m.member = async id => m.rows.get(id);
  m.activity = { writerOwners:async()=>({}),writer:()=> 'gone', get:()=>new Map() };
  m.backend = () => ({setArchived:async(id,value)=>{ if(id==='failed') throw Error('busy'); changes.push([id,value]); }});
  m.reloadAfterChange = async () => {};
  await m.archiveGroup('g');
  assert.deepEqual(changes,[]);
  confirm = true;
  await m.archiveGroup('g');
  assert.match(messages[0],/7 chats in “Planning”\?/);
  assert.deepEqual(synced,[['claude']]); // One batch, so Claude chats move together.
  assert.deepEqual(changes,[['ok',true],['claude',true]]);
  assert.match(messages.at(-1),/Archived 2 of 7 chats. Skipped 4.*Could not archive 1/);
  assert.equal(m.preferences.groups.length,1);
});

test('history status waits for both providers in either order and separates errors from empty', () => {
  const { historyState } = require('../src/sidebar');
  const scope = { folders:[project] };
  const model = { scope, providers:{codex:true,claude:true}, preferences:{groups:[]}, startupPhase:'loading' };
  const state = (current,failed=false,rows=false) => historyState(model,current,failed,rows);
  assert.equal(state().text,'Loading Codex and Claude chats…');
  assert.equal(state(scope,false,true).text,'Loading Codex chats…');
  model.hasChatSnapshot = true;
  model.startupPhase = 'ready';
  assert.equal(state(undefined,false,true).text,'Loading Claude chats…');
  assert.equal(state({...scope}).kind,'loading');
  assert.equal(state(scope).kind,'empty');
  assert.equal(state(scope,false,true),undefined);
  assert.equal(state(scope,true).kind,'error');
  assert.equal(state(scope,true,true).kind,'error');
  model.chatNotice = 'Failed';
  assert.equal(state(scope).kind,'error');
  model.providers.codex = false;
  assert.equal(state().kind,'loading');
  scope.noFolder = true;
  assert.match(state(scope).text,/without a folder/);
  model.preferences.groups.push({id:'saved'});
  assert.equal(state(scope),undefined);
  model.providers.claude = false;
  assert.equal(state(),undefined);
});

test('Claude discovery retains known chats on read failure but clears them after confirmed removal', async t => {
  const { loadClaude } = require('../src/claude');
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'discovery-'));
  t.after(() => fs.rmSync(home,{recursive:true,force:true}));
  const dir = path.join(home,'projects',path.resolve(project).replace(/[^a-zA-Z0-9]/g,'-'));
  fs.mkdirSync(dir,{recursive:true});
  const file = path.join(dir,ids[0]+'.jsonl');
  fs.writeFileSync(file,'null\n'+JSON.stringify({sessionId:ids[0],cwd:project,type:'user',message:{content:'Test'}}));
  const cache = new Map();
  const scan = () => loadClaude([project],cache,home);
  assert.equal((await scan()).rows.size,1);
  fs.renameSync(dir,dir+'-saved');
  fs.writeFileSync(dir,'blocked');
  const result = await scan();
  assert.equal(result.failed,true);
  assert.equal(result.rows.size,1);
  fs.unlinkSync(dir);
  const cleared = await scan();
  assert.equal(cleared.failed,false);
  assert.equal(cleared.rows.size,0);
});

test('native archive ids classify known sessions without importing other projects or mutating Claude', t => {
  const { readArchived, readGroups } = require('../src/claudeGroups');
  const { SidebarView } = require('../src/sidebar');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-scope-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  const storage = path.join(root,'workspace-chats');
  const db = new DatabaseSync(path.join(root,'state.vscdb'));
  db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
  const data = { hiddenSessionIds:[ids[0],ids[1],'remote:other'],
    ['sessionGroups:'+root+path.sep]:[{id:'team-A',name:'Planning',sessionIds:[ids[0]]}] };
  db.prepare('INSERT INTO ItemTable VALUES (?,?)').run('Anthropic.Claude-Code',JSON.stringify(data));
  db.close();
  assert.equal(readGroups(storage,root)[0].id,'team-A');
  const scope = {folders:[root]}, id='claude:'+ids[0];
  const view = Object.assign(Object.create(SidebarView.prototype),{
    model:{scope,preferences:{},providers:{claude:true}},claudeScope:scope,
    claudeRows:new Map([[id,{id,sessionId:ids[0],cwd:root,title:'Example',display:'finished'}]]),
    nativeArchive:readArchived(storage)
  });
  assert.equal(view.claudeRow(id).display,'archived');
  assert.equal(view.claudeRow('claude:'+ids[1]),undefined);
  view.nativeArchive = new Set();
  assert.equal(view.claudeRow(id).display,'finished');
  assert.deepEqual(view.model.preferences,{});
});

test('an open native Claude panel can be selected before its transcript appears', () => {
  const { includeOpenPanels, matchPanels } = require('../src/claudeGroups');
  const tab = {label:'Review plan',input:{viewType:'claudeVSCodePanel'}};
  const panel = {title:tab.label,sessionId:ids[0]};
  const rows = new Map();
  includeOpenPanels(rows,[tab,{...tab}],[panel],project);
  includeOpenPanels(rows,[tab],[{...panel,inferred:true}],project);
  includeOpenPanels(rows,[tab],[panel,{...panel,sessionId:ids[1]}],project);
  assert.equal(rows.size,0);
  includeOpenPanels(rows,[tab],[panel],project);
  const id='claude:'+ids[0];
  assert.equal(matchPanels(rows,[tab],[panel]).get(tab),id);
  assert.equal(rows.get(id).panelOnly,true);
  rows.set(id,{sessionId:ids[0],title:'Saved title'});
  includeOpenPanels(rows,[tab],[panel],project);
  assert.equal(rows.get(id).title,'Saved title');
});

test('native Claude group and archive counts include forks and exclude unrelated sessions', async t => {
  const { loadClaude } = require('../src/claude');
  const { readGroups, readArchived, importGroups } = require('../src/claudeGroups');
  const { SidebarView } = require('../src/sidebar');
  const { treeNodes } = require('../src/views');
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'fork-history-'));
  t.after(() => fs.rmSync(home,{recursive:true,force:true}));
  const dir = path.join(home,'projects',home.replace(/[^a-zA-Z0-9]/g,'-'));
  fs.mkdirSync(dir,{recursive:true});
  const sessions = Array.from({length:12},()=>randomUUID());
  const file = id => path.join(dir,id+'.jsonl');
  for (const [i, sessionId] of sessions.entries()) {
    const event = { sessionId, type:'user', cwd:i>=9 ? os.tmpdir() : home, message:{content:'Sample '+i} };
    if (i>=9) event.forkedFrom = {sessionId:i===10 ? randomUUID() : sessions[0],messageUuid:randomUUID()};
    const events = [event];
    if (i===11) events.push({sessionId,type:'user',cwd:os.tmpdir(),message:{content:'Other workspace'}});
    fs.writeFileSync(file(sessionId),events.map(e=>JSON.stringify(e)).join('\n'));
  }
  const db = new DatabaseSync(path.join(home,'state.vscdb'));
  db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)');
  db.prepare('INSERT INTO ItemTable VALUES (?,?)').run('anthropic.claude-code',JSON.stringify({
    ['sessionGroups:'+home]:[{id:'sample',name:'Planning',sessionIds:sessions.slice(0,6)}],
    hiddenSessionIds:sessions.slice(7)
  }));
  db.close();
  const cache = new Map(), storage=path.join(home,'workspace-chats');
  const {rows} = await loadClaude([home],cache,home);
  assert.equal(rows.size,10);
  const preferences={groups:[],assignments:{},pins:[],archived:true,sort:'updated'};
  importGroups(preferences,rows,readGroups(storage,home));
  const scope={folders:[home]};
  const view = Object.assign(Object.create(SidebarView.prototype),{
    model:{scope,preferences,providers:{claude:true}},claudeScope:scope,
    claudeRows:rows,nativeArchive:readArchived(storage)
  });
  const model={preferences,rows:new Map([...rows.keys()].map(id=>[id,view.claudeRow(id)]))};
  assert.deepEqual(treeNodes(model).map(g=>[g.label,g.count]),[['Planning',6],['Ungrouped',1],['Archived',3]]);
  assert.equal(view.claudeRow('claude:'+sessions[9]).archived,true);
  fs.unlinkSync(file(sessions[0]));
  assert.equal((await loadClaude([home],cache,home)).rows.has('claude:'+sessions[9]),false);
  fs.appendFileSync(file(sessions[9]),'\n'+JSON.stringify({sessionId:sessions[9],type:'user',cwd:home,message:{content:'Local'}}));
  assert.equal((await loadClaude([home],cache,home)).rows.has('claude:'+sessions[9]),true);
});

test('manual Claude refresh during discovery runs one follow-up scan in the same workspace', async () => {
  const { SidebarView } = require('../src/sidebar');
  const scope = { folders: ['demo'] };
  let release, scans = 0;
  const view = Object.assign(Object.create(SidebarView.prototype), {
    model: { scope, providers: { claude: true } },
    async scanClaude() {
      if (++scans === 1) await new Promise(resolve => { release = resolve; });
      this.claudeFlight = undefined;
    }
  });
  const first = view.refreshClaude();
  const next = view.refreshClaude(true);
  const again = view.refreshClaude(true);
  await view.refreshClaude();
  assert.equal(scans, 1);
  release();
  await Promise.all([first, next, again]);
  assert.equal(scans, 2);
  scans = 0;
  const stale = view.refreshClaude();
  const queued = view.refreshClaude(true);
  view.model.scope = { folders: ['other'] };
  release();
  await Promise.all([stale, queued]);
  assert.equal(scans, 1);
});

test('Claude archive check distinguishes unavailable, unmatched and hidden archives without revealing identities', () => {
  const { SidebarView } = require('../src/sidebar');
  const scope = { folders: ['private-path'] };
  const view = Object.assign(Object.create(SidebarView.prototype), {
    model: { scope, providers: { claude: true }, preferences: { archiveVisibilityChosen: true } },
    claudeScope: scope, nativeArchive: new Set(['private-id']), claudeRows: new Map()
  });
  assert.match(view.archiveReport(), /1 in this profile · 0 matched/);
  view.claudeRows.set('private-id', { sessionId: 'private-id', title: 'private-title' });
  assert.match(view.archiveReport(), /1 matched.*Turn on Show archived chats/);
  view.model.preferences.archived = true;
  assert.match(view.archiveReport(), /expand Archived/);
  assert.doesNotMatch(view.archiveReport(), /private/);
  view.archiveUnavailable = true;
  assert.match(view.archiveReport(), /unavailable/);
});

test('renaming an archived Codex chat restores it only for the rename and reports a failed return to the archive', async () => {
  const run = async failing => {
    const calls = [];
    const client = Object.assign(Object.create(Codex.prototype), { ready: Promise.resolve(), request: async (method, params) => {
      calls.push([method, params.name]);
      if (failing.includes(method)) throw new Error(method + ' declined');
    } });
    const error = await client.renameArchived('sample', 'New title').then(() => undefined, e => e.message);
    return { calls: calls.map(c => c[0]), error };
  };
  const all = ['thread/unarchive', 'thread/name/set', 'thread/archive'];
  assert.deepEqual(await run([]), { calls: all, error: undefined });
  assert.deepEqual(await run(['thread/unarchive']), { calls: all.slice(0, 1), error: 'thread/unarchive declined' });
  assert.deepEqual(await run(['thread/name/set']), { calls: all, error: 'thread/name/set declined' });
  assert.match((await run(['thread/archive'])).error, /was renamed.*regular list/);
  assert.match((await run(['thread/name/set', 'thread/archive'])).error, /could not rename.*regular list/);
});

test('an archived rename blocks other archive changes and refreshes the list after a failure', async () => {
  const { Sidebar } = require('../src/extension');
  const id = randomUUID();
  let finish, fail, reloads = 0;
  const model = Object.assign(Object.create(Sidebar.prototype), {
    epoch: 1, rows: new Map([[id, { id, archived: true }]]), preferences: {}, archiveJobs: new Map(),
    member: async (_, archived) => archived && { id }, reloadAfterChange: async () => { reloads++; },
    backend: () => ({ rename: () => assert.fail('archived chats need the archive-aware rename'),
      renameArchived: () => new Promise((resolve, reject) => { finish = resolve; fail = reject; }) }),
  });
  let job = model.rename(id, 'New title');
  await new Promise(setImmediate);
  assert.equal(model.archiveJobs.has(id), true);
  await assert.rejects(model.rename(id, 'Second title'), /Wait for the current archive change/);
  finish(); await job;
  assert.equal(model.archiveJobs.size, 0);
  assert.equal(reloads, 1);
  job = model.rename(id, 'New title');
  await new Promise(setImmediate);
  fail(new Error('declined'));
  await assert.rejects(job, /declined/);
  assert.equal(model.archiveJobs.size, 0);
  assert.equal(reloads, 2);
});

const titleFixture = t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-claude-title-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(home, 'sessions'));
  const file = path.join(dir, ids[0] + '.jsonl');
  // No final newline, as after an interrupted write.
  fs.writeFileSync(file, JSON.stringify({ type: 'user', sessionId: ids[0], cwd: project, message: { content: 'Sample prompt' } }));
  return { home, file, live: path.join(home, 'sessions', process.pid + '.json') };
};

test('a closed Claude chat gets a native title record, and a chat in use is never written', async t => {
  const { loadClaude, saveTitle } = require('../src/claude');
  const { home, file, live } = titleFixture(t);
  const before = fs.readFileSync(file, 'utf8');
  for (const record of [JSON.stringify({ sessionId: ids[0] }), '{']) {
    fs.writeFileSync(live, record);
    await assert.rejects(saveTitle([file], ids[0], 'New title', home), /using this chat/);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  fs.writeFileSync(live, JSON.stringify({ sessionId: ids[1] }));
  await saveTitle([file], ids[0], 'New "title" 🧪', home);
  await saveTitle([file], ids[0], 'Latest title', home);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  assert.equal(lines[0], before);
  assert.deepEqual(lines.slice(1, 3).map(JSON.parse), ['New "title" 🧪', 'Latest title'].map(customTitle =>
    ({ type: 'custom-title', sessionId: ids[0], customTitle })));
  assert.equal(lines[3], '');
  assert.equal((await loadClaude([project], new Map(), home)).rows.get('claude:' + ids[0]).title, 'Latest title');
  const missing = file + '.missing';
  await assert.rejects(saveTitle([missing], ids[0], 'Title', home));
  assert.equal(fs.existsSync(missing), false);
  await assert.rejects(saveTitle([], ids[0], 'Title', home), /no saved/);
});

test('a Claude title saved by an earlier version yields to a later rename in Claude Code', () => {
  const { followClaudeTitles } = require('../src/claude');
  const saved = { a: { title: 'Local', archived: true } };
  const rows = custom => new Map([['a', { custom }]]);
  assert.equal(followClaudeTitles(saved, rows('Old')), true);
  assert.equal(followClaudeTitles(saved, rows('Old')), false);
  assert.equal(saved.a.title, 'Local');
  assert.equal(followClaudeTitles(saved, rows('Renamed in Claude')), true);
  assert.deepEqual(saved.a, { archived: true });
  assert.equal(followClaudeTitles(undefined, rows('Old')), false);
});

test('Claude renames use the native box for an open tab and the transcript otherwise, then drop the local title', async t => {
  const { loadClaude } = require('../src/claude');
  const { SidebarView } = require('../src/sidebar');
  const { home, file } = titleFixture(t);
  const saved = { workspace: vs.workspace, config: process.env.CLAUDE_CONFIG_DIR };
  process.env.CLAUDE_CONFIG_DIR = home;
  t.after(() => {
    vs.workspace = saved.workspace;
    if (saved.config === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved.config;
  });
  vs.workspace = { getConfiguration: () => ({ get: () => false }) };
  const id = 'claude:' + ids[0], wait = async () => {};
  const view = Object.create(SidebarView.prototype);
  let saves = 0, tabs = new Map(), boxes = [];
  view.model = { scope: { folders: [project] }, save: async () => { saves++; },
    preferences: { claude: { [id]: { title: 'Local', titleBase: '', archived: true } } } };
  view.claudeScope = view.model.scope;
  view.claudeEnabled = () => true;
  view.claudeTabs = () => tabs;
  view.renderChats = () => {};
  view.claudeCache = new Map();
  view.refreshClaude = async () => { view.claudeRows = (await loadClaude([project], view.claudeCache)).rows; };
  await view.refreshClaude();
  await view.renameClaude(id, 'Closed title', wait);
  assert.equal(view.claudeRow(id).title, 'Closed title');
  assert.deepEqual(view.model.preferences.claude[id], { archived: true });
  assert.equal(saves, 1);
  tabs = new Map([[{}, id]]);
  const size = fs.statSync(file).size;
  view.renameClaudeTab = async (...args) => { boxes.push(args.slice(0, 3)); };
  await assert.rejects(view.renameClaude(id, 'Open title', wait), /did not confirm/);
  assert.equal(fs.statSync(file).size, size, 'an open chat is left to Claude Code');
  view.renameClaudeTab = async (_, sessionId, customTitle) =>
    fs.appendFileSync(file, JSON.stringify({ type: 'custom-title', sessionId, customTitle }) + '\n');
  await view.renameClaude(id, 'Open title', wait);
  assert.equal(view.claudeRow(id).title, 'Open title');
  assert.deepEqual(boxes, [[id, ids[0], 'Open title']]);
});

test('an automatic Archived group lists Codex archives, even when Claude finishes after Codex', async () => {
  const { Sidebar } = require('../src/extension');
  const { SidebarView } = require('../src/sidebar');
  const setup = (preferences, late) => {
    const scope = { folders: [project] }, session = ids[2], id = 'claude:' + session;
    const listed = [];
    const model = Object.assign(Object.create(Sidebar.prototype), {
      epoch: 1, scope, preferences: { groups: [], assignments: {}, pins: [], seen: {}, ...preferences }, startupPhase: 'ready',
      providers: { codex: true, claude: true }, rows: new Map(), openIds: new Set(), fallback: new Map(), newTitleTabs: new Set(),
      tree: { event: { fire() {} } }, recordActive: async () => {}, updateTabTitleOffer() {}, syncGroups: async () => {},
      activity: { get: () => new Map([[ids[0], {}]]), writerOwners: async () => ({}), tokenTotals: () => new Map(), loadUsage() {}, writer: () => 'gone' },
    });
    const view = model.sessions = Object.assign(Object.create(SidebarView.prototype), { model, claudeRows: new Map([[id, { id, sessionId: session }]]),
      claudeScope: scope, nativeArchive: late ? undefined : new Set([session]) });
    model.backend = () => ({ list: async (folders, archived = false) => {
      listed.push(archived);
      if (!archived && late) view.nativeArchive = new Set([session]);
      return [{ id: ids[archived ? 1 : 0], archived, updated: 1, created: 0 }];
    } });
    return { model, view, listed };
  };
  const settle = async model => { do await new Promise(setImmediate); while (model.inFlight); };
  for (const late of [false, true]) {
    const { model, listed } = setup({}, late);
    await model.refreshHistory();
    await settle(model);
    assert.deepEqual([...model.rows.keys()], [ids[0], ids[1]], late ? 'Claude finished last' : 'Claude finished first');
    assert.equal(listed.filter(Boolean).length, 1, 'Codex archives are requested once');
    await model.listArchive();
    assert.equal(listed.filter(Boolean).length, 1);
  }
  // Claude can also finish once Codex is completely done.
  const after = setup({}, false);
  after.view.nativeArchive = new Set();
  await after.model.refreshHistory();
  await settle(after.model);
  assert.deepEqual([...after.model.rows.keys()], [ids[0]]);
  after.view.nativeArchive = new Set([ids[2]]);
  await after.model.listArchive();
  assert.deepEqual([...after.model.rows.keys()], [ids[0], ids[1]]);
  const hidden = setup({ archived: false, archiveVisibilityChosen: true }, false);
  await hidden.model.refreshHistory();
  await settle(hidden.model);
  assert.deepEqual(hidden.listed, [false], 'a hidden archive stays hidden for both providers');
  assert.equal(hidden.view.archiveShown(), false);
});

test('First Provider defaults to Codex and tells the sidebar when Claude comes first', t => {
  const { SidebarView } = require('../src/sidebar');
  const original = vs.workspace;
  t.after(() => { vs.workspace = original; });
  const setting = require('../src/settings').properties['workspaceChats.firstProvider'];
  assert.deepEqual([setting.default, setting.enum], ['codex', ['codex', 'claude']]);
  let value = setting.default;
  vs.workspace = { getConfiguration: () => ({ get: key => key === 'firstProvider' ? value : undefined }) };
  const scope = { folders: [project] }, sent = [];
  const view = Object.assign(Object.create(SidebarView.prototype), { model: { scope, preferences: {}, providers: { codex: true, claude: true } }, claudeScope: scope,
    claudeRows: new Map(), claudeEnabled: () => true, codexMark: '', claudeMark: '', publish: (type, html, data) => sent.push(data.claudeFirst) });
  view.renderProviders();
  value = 'claude';
  view.renderProviders();
  assert.deepEqual(sent, [false, true]);
});

function claudeSyncFixture(t) {
  const { SidebarView } = require('../src/sidebar');
  const { workspace, window, ProgressLocation } = vs;
  t.after(() => Object.assign(vs, { workspace, window, ProgressLocation }));
  vs.ProgressLocation = { Notification: 15 };
  const f = { on: false, answers: [], shown: [], moves: [], native: [], failed: false };
  vs.workspace = { getConfiguration: () => ({ get: key => key === 'claude.syncGroups' ? f.on : undefined }) };
  const ask = async message => { f.shown.push(message); return f.answers.shift(); };
  vs.window = { ...window, state: { focused: true }, showInformationMessage: ask, showWarningMessage: ask,
    withProgress: (_, run) => run({ report() {} }, f.token = { isCancellationRequested: false }) };
  vs.commands ??= {};
  const { executeCommand } = vs.commands;
  vs.commands.executeCommand = async () => {};
  t.after(() => { vs.commands.executeCommand = executeCommand; });
  const m = f.model = Object.create(Sidebar.prototype);
  m.scope = { folders: [project] };
  m.providers = { codex: true, claude: true };
  m.rows = new Map();
  m.save = async () => {}; m.syncGroups = async () => {}; m.refresh = async () => f.view.refreshClaude(true);
  m.context = { globalStorageUri: undefined };
  const view = f.view = m.sessions = Object.create(SidebarView.prototype);
  const chats = f.chats = ids.slice(0, 3).map(id => 'claude:' + id);
  Object.assign(view, { model: m, claudeScope: m.scope, claudeCache: new Map(),
    claudeRows: new Map(chats.map((id, i) => [id, { id, sessionId: ids[i], cwd: project, title: 'Chat ' + i, display: 'finished' }])),
    renderChats() {}, renderProviders() {} });
  Object.defineProperty(view, 'visible', { value: true });
  view.refreshClaude = async () => { view.claudeFailed = f.failed; view.followClaudeGroups(); };
  view.claudeGroupsNow = () => ({ native: f.busy ? undefined : f.native, busy: !!f.busy });
  // Stands in for Claude's picker: moves the chat in Claude's own list.
  view.moveClaudeChat = async (row, target) => {
    const { recordMove } = require('../src/claudeGroups');
    f.moves.push([row.id, target.label]);
    f.native = f.native.map(g => ({ ...g, sessionIds: g.sessionIds.filter(s => s !== row.sessionId) }));
    let group = f.native.find(g => g.name === target.label);
    if (!group) f.native.push(group = { id: 'native-' + target.label, name: target.label, sessionIds: [] });
    group.sessionIds.push(row.sessionId);
    recordMove(m.preferences, row.id, row.sessionId, f.native);
    f.afterMove?.();
  };
  m.preferences = { groups: [{ id: 'a', label: 'Alpha', nativeClaudeId: 'A' }, { id: 'b', label: 'Beta' }],
    assignments: { [chats[0]]: 'a', [chats[1]]: 'a' }, claudeMembership: { [chats[0]]: 'A', [chats[1]]: 'A' }, sectionMoves: {}, pins: [] };
  f.native = [{ id: 'A', name: 'Alpha', sessionIds: [ids[0], ids[1]] }];
  return f;
}

test('Claude group sync defaults to off and keeps moves and removals local', async t => {
  const setting = require('../src/settings').properties['workspaceChats.claude.syncGroups'];
  assert.equal(setting.default, false);
  const f = claudeSyncFixture(t), { model: m, view, chats } = f;
  f.on = undefined; // No saved preference or registered default.
  view.moveClaudeChats = async () => assert.fail('No Claude picker while sync is off');
  await view.claudeSyncChanged();
  assert.equal(m.preferences.claudeLocalGroups, true);
  await m.assignChats([chats[0], chats[2]], 'b');
  await m.assignChats([chats[1]], ':ungrouped');
  // Claude Code's groups change meanwhile. Refreshes leave the local groups alone.
  f.native.push({ id: 'C', name: 'Gamma', sessionIds: [] });
  await view.refreshClaude();
  assert.deepEqual(m.preferences.assignments, { [chats[0]]: 'b', [chats[2]]: 'b' });
  assert.deepEqual(m.preferences.groups.map(g => g.label), ['Alpha', 'Beta']);
  await m.assignChats([chats[1]], 'a');
  // A new Claude chat started with + on a group is placed locally too.
  const tab = {}, fresh = 'claude:' + randomUUID();
  const { tabGroups } = vs.window;
  t.after(() => { vs.window.tabGroups = tabGroups; });
  vs.window.tabGroups = { all: [{ tabs: [tab] }] };
  view.claudeRows.set(fresh, { id: fresh, sessionId: fresh.slice(7), cwd: project, title: 'New', display: 'running', created: 200 });
  view.claudeTabs = () => new Map([[tab, fresh]]);
  view.groupDrafts = new Map([[tab, { scope: m.scope, group: 'b', known: new Set(chats), start: 100 }]]);
  await view.assignClaudeDrafts();
  assert.equal(m.preferences.assignments[fresh], 'b');
  view.claudeRows.delete(fresh);
  await m.removeGroup({ id: 'a' });
  assert.deepEqual(m.preferences.groups.map(g => g.label), ['Beta']);
  assert.deepEqual(m.preferences.hiddenClaudeGroups, ['A']);
  assert.deepEqual(view.unsyncedClaude(f.native), chats);
});

test('One-time Claude sync moves only chats changed here and can stop and continue', async t => {
  const f = claudeSyncFixture(t), { model: m, view, chats } = f;
  await view.claudeSyncChanged();
  await view.syncClaudeNow();
  assert.deepEqual(f.shown.splice(0), ['No Claude group changes to sync.']);
  // Moved only in Claude Code: not ours to undo.
  f.native = [{ id: 'A', name: 'Alpha', sessionIds: [ids[0]] }, { id: 'C', name: 'Gamma', sessionIds: [ids[1]] }];
  await m.assignChats([chats[0]], ':ungrouped');
  await m.assignChats([chats[2]], 'b');
  assert.deepEqual(view.unsyncedClaude(f.native), [chats[0], chats[2]]);
  f.busy = true;
  await view.syncClaudeNow();
  assert.match(f.shown.at(-1), /could not be read/);
  f.busy = false;
  await view.syncClaudeNow(); // dismissed
  assert.deepEqual(f.moves, []);
  f.answers = ['Sync'];
  f.afterMove = () => { f.token.isCancellationRequested = true; };
  await view.syncClaudeNow();
  assert.deepEqual(f.moves.splice(0), [[chats[0], 'Ungrouped (Claude)']]);
  assert.match(f.shown.at(-1), /stopped\. Chats left to sync: 1/);
  f.afterMove = undefined;
  view.claudeRows.get(chats[2]).display = 'running';
  await view.syncClaudeNow();
  assert.match(f.shown.at(-1), /Finish the running Claude turns/);
  view.claudeRows.get(chats[2]).display = 'finished';
  vs.window.state.focused = false;
  f.answers = ['Sync'];
  await view.syncClaudeNow();
  assert.match(f.shown.at(-1), /lost focus.*left to sync: 1/);
  assert.deepEqual(f.moves, []);
  vs.window.state.focused = true;
  f.answers = ['Sync'];
  await view.syncClaudeNow();
  assert.deepEqual(f.moves, [[chats[2], 'Beta']]);
  assert.equal(f.shown.at(-1), 'Claude Code now has your groups.');
  assert.equal(m.preferences.groups[1].nativeClaudeId, 'native-Beta');
  assert.equal(m.preferences.claudeLocalGroups, true, 'the setting is still off');
  assert.deepEqual([view.pendingClaudeMoves.size, view.syncingClaude], [0, false]);
});

test('Turning Claude sync back on keeps local groups until the user chooses', async t => {
  const settle = () => new Promise(r => setImmediate(r));
  for (const choice of [undefined, 'Update Claude Code', 'Use Claude Code’s Groups']) {
    const f = claudeSyncFixture(t), { model: m, view, chats } = f;
    await view.claudeSyncChanged();
    await m.assignChats([chats[0], chats[2]], 'b'); // chats[2] never had a Claude group
    f.on = true;
    f.failed = true;
    await view.claudeSyncChanged();
    assert.equal(f.shown.length, 0, 'an incomplete scan decides nothing');
    f.failed = false;
    f.busy = true;
    await view.refreshClaude();
    assert.equal(f.shown.length, 0, 'an unreadable list decides nothing');
    f.busy = false;
    f.answers = [choice, 'Sync'];
    await view.refreshClaude();
    await settle(); await settle();
    assert.match(f.shown[0], /^2 Claude chats have a different group/);
    await view.refreshClaude();
    assert.equal(f.shown.filter(x => /different group/.test(x)).length, 1);
    const use = choice?.startsWith('Use');
    assert.deepEqual([m.preferences.assignments[chats[0]], m.preferences.assignments[chats[2]]], use ? ['a', undefined] : ['b', 'b']);
    assert.deepEqual(f.moves, choice?.startsWith('Update') ? [[chats[0], 'Beta'], [chats[2], 'Beta']] : []);
    assert.equal(!!m.preferences.claudeLocalGroups, !choice);
  }
  // Without local changes, sync resumes silently and picks up Claude's own moves.
  const f = claudeSyncFixture(t);
  await f.view.claudeSyncChanged();
  f.native = [{ id: 'A', name: 'Alpha', sessionIds: [ids[0]] }, { id: 'C', name: 'Gamma', sessionIds: [ids[1]] }];
  f.on = true;
  await f.view.claudeSyncChanged();
  assert.deepEqual(f.shown, []);
  assert.equal(f.model.preferences.claudeLocalGroups, undefined);
  assert.equal(f.model.preferences.groups.find(g => g.id === f.model.preferences.assignments[f.chats[1]]).label, 'Gamma');
});

test('Moves already queued when Claude sync is turned off finish locally', async t => {
  const f = claudeSyncFixture(t), { model: m, view, chats } = f;
  f.on = true;
  const moved = m.assignChats([chats[0], chats[1]], 'b');
  f.on = false;
  await moved;
  assert.deepEqual(f.moves, []);
  assert.deepEqual([m.preferences.assignments[chats[0]], m.preferences.assignments[chats[1]]], ['b', 'b']);
});

test('First-use Orchestrator opt-in respects the User setting and trusted local scope', async t => {
  const { workspace, ConfigurationTarget, env } = vs;
  t.after(() => Object.assign(vs, { workspace, ConfigurationTarget, env }));
  const { properties } = require('../src/settings');
  const { SidebarView } = require('../src/sidebar');
  vs.ConfigurationTarget = { Global: 1 };
  for (const [existing, choice, remote, expected, isTrusted = true] of [
    [undefined, false, false, []],
    [undefined, true, false, [true]],
    [true, true, false, []],
    [true, false, false, [false]],
    [true, undefined, false, []],
    [undefined, 'true', false, []],
    [undefined, true, true, []],
    [undefined, true, false, [], false],
  ]) {
    let done = false, setup;
    const writes = [];
    vs.env = { remoteName: remote ? 'ssh-remote' : undefined };
    vs.workspace = { isTrusted, workspaceFolders: [{ uri: { scheme: 'file', fsPath: project } }],
      getConfiguration: () => ({
        inspect: key => ({ defaultValue: properties['workspaceChats.' + key].default, globalValue: key === 'enableLocalBridge' ? existing : undefined }),
        update: async (key, value, target) => {
          assert.equal(key, 'enableLocalBridge');
          assert.equal(target, vs.ConfigurationTarget.Global);
          writes.push(value);
        },
      }) };
    const model = Object.assign(Object.create(Sidebar.prototype), {
      scope: { folders: [project] }, providers: { codexInstalled: true },
      context: { globalState: { get: () => done, update: async () => { done = true; } } },
      sessions: { renderFirstUse() {} }, refresh: async () => {},
    });
    SidebarView.prototype.renderFirstUse.call({ model, publish: (_, html, data) => { setup = data; } });
    assert.equal(setup.orchestrator, remote || !isTrusted ? undefined : existing ?? false);
    const message = { type: 'saveFirstUse', codex: true, claude: false, sections: false, emoji: false };
    await SidebarView.prototype.handleAction.call({ model }, { ...message, orchestrator: choice });
    assert.ok(done);
    await SidebarView.prototype.handleAction.call({ model }, { ...message, orchestrator: !choice });
    assert.deepEqual(writes, expected);
  }
});

test('First-use setup can leave unregistered Claude sync off and retry an opt-in', async t => {
  const { workspace, ConfigurationTarget, window } = vs;
  t.after(() => Object.assign(vs, { workspace, ConfigurationTarget, window }));
  const { properties } = require('../src/settings');
  const writes = [], warnings = [];
  vs.ConfigurationTarget = { Global: 1 };
  vs.window = { showWarningMessage: message => warnings.push(message) };
  vs.workspace = { getConfiguration: () => ({
    inspect: key => key === 'claude.syncGroups' ? undefined : { defaultValue: properties['workspaceChats.' + key].default },
    update: async (key, value) => writes.push([key, value]),
  }) };
  const m = Object.create(Sidebar.prototype);
  const globalState = { get() {}, update: async (key, value) => writes.push([key, value]) };
  Object.assign(m, { scope: { folders: [project] }, context: { globalState },
    sessions: { renderFirstUse() {} }, refresh: async () => {} });
  await m.saveFirstUse(false, false, true, true, true);
  assert.deepEqual(writes, []);
  assert.match(warnings[0], /reload/i);
  await m.saveFirstUse(false, false, true, true, false);
  assert.deepEqual(writes, [['claude.enabled', true], ['workspaceChats.setupComplete', true]]);
  assert.equal(warnings.length, 1);
});

test('First-use setup saves the Claude sync choice before enabling Claude', async t => {
  const { workspace, ConfigurationTarget } = vs;
  t.after(() => Object.assign(vs, { workspace, ConfigurationTarget }));
  vs.ConfigurationTarget = { Global: 1 };
  const { properties } = require('../src/settings');
  const { SidebarView } = require('../src/sidebar');
  for (const [claude, saved, sync, expected] of [
    [true, undefined, false, [['claude.enabled', true]]],
    [true, undefined, true, [['claude.syncGroups', true], ['claude.enabled', true]]],
    [true, true, true, [['claude.enabled', true]]],
    [true, true, false, [['claude.syncGroups', false], ['claude.enabled', true]]],
    [false, false, true, []],
  ]) {
    const writes = [];
    vs.workspace = { getConfiguration: () => ({
      inspect: key => ({ defaultValue: properties['workspaceChats.' + key].default, globalValue: key === 'claude.syncGroups' ? saved : undefined }),
      update: async (key, value) => writes.push([key, value]),
    }) };
    const m = Object.create(Sidebar.prototype);
    Object.assign(m, { scope: { folders: [project] }, context: { globalState: { get() {}, update: async () => {} } }, sessions: { renderFirstUse() {} }, refresh: async () => {} });
    m.providers = { codexInstalled: true, claudeInstalled: true };
    let setup;
    SidebarView.prototype.renderFirstUse.call({ model: m, publish: (_, html, data) => { setup = data; } });
    assert.equal(setup.sections, false);
    assert.equal(setup.claudeGroups, saved ?? false);
    await m.saveFirstUse(false, false, true, claude, sync);
    assert.deepEqual(writes, expected);
  }
});

test('Archiving a Claude chat moves it to the archive group without extra interface while sync is on', async t => {
  const f = claudeSyncFixture(t), { model: m, view, chats } = f;
  const { ARCHIVED, awaitingArchive, importGroups } = require('../src/claudeGroups');
  f.on = true;
  const see = () => { view.claudeAwaiting = awaitingArchive(f.native); importGroups(m.preferences, view.claudeRows, f.native); };
  const settle = async () => { await view.claudeMoveQueue; see(); };
  const move = view.moveClaudeChat;
  view.moveClaudeChat = async (...args) => { await move(...args); see(); };
  view.nativeArchive = new Set();
  see();
  await view.archiveClaude(chats[0], true);
  await settle();
  assert.deepEqual(f.moves.splice(0), [[chats[0], ARCHIVED]]);
  assert.deepEqual(f.shown, []);
  assert.deepEqual(m.preferences.groups.map(g => g.label), ['Alpha', 'Beta']); // The archive group stays hidden.
  assert.equal(m.preferences.assignments[chats[0]], 'a');
  assert.deepEqual(view.unsyncedArchive(), []);
  await view.archiveClaude(chats[0], false); // Otherwise Claude would archive it with the group.
  await settle();
  assert.deepEqual(f.moves.splice(0), [[chats[0], 'Alpha']]);
  assert.deepEqual(view.unsyncedArchive(), []);
  // Restored while the archive move was running: it goes back once that move ends.
  const plain = view.moveClaudeChat;
  view.moveClaudeChat = async (...args) => { view.moveClaudeChat = plain; await view.archiveClaude(chats[0], false); await plain(...args); };
  await view.archiveClaude(chats[0], true);
  await view.claudeMoveQueue;
  await settle();
  assert.deepEqual(f.moves.splice(0), [[chats[0], ARCHIVED], [chats[0], 'Alpha']]);
  assert.deepEqual(view.unsyncedArchive(), []);
  // Already archived in Claude Code: a local restore moves nothing.
  view.nativeArchive.add(ids[1]);
  await view.archiveClaude(chats[1], false);
  await settle();
  assert.deepEqual(f.moves, []);
  // A running turn is never interrupted, and lost focus leaves the chat for a later sync.
  view.claudeRows.get(chats[0]).display = 'running';
  await view.archiveClaude(chats[0], true);
  await settle();
  view.claudeRows.get(chats[0]).display = 'finished';
  vs.window.state.focused = false;
  await view.archiveClaude(chats[2], true);
  await settle();
  assert.deepEqual(f.moves, []);
  assert.match(f.shown.pop(), /lost focus/);
  assert.deepEqual(view.unsyncedArchive(), [chats[0], chats[2]]);
});

test('Claude restores retain their destination while the session is still in the archive group', async t => {
  const { ARCHIVED, awaitingArchive } = require('../src/claudeGroups');
  const { followClaudeArchive } = require('../src/sidebar');
  for (const restoredInClaude of [true, false]) {
    const f = claudeSyncFixture(t), { model: m, view, chats: [id] } = f;
    f.on = true;
    view.nativeArchive = new Set();
    const now = view.claudeGroupsNow;
    view.claudeGroupsNow = () => { view.claudeAwaiting = awaitingArchive(f.native); return now(); };
    await view.refreshClaude();
    await view.archiveClaude(id, true);
    await view.claudeMoveQueue;
    await view.refreshClaude();
    assert.deepEqual(f.moves.splice(0), [[id, ARCHIVED]]);
    if (restoredInClaude) {
      view.nativeArchive.add(ids[0]);
      followClaudeArchive(m.preferences.claude, view.claudeRows, view.nativeArchive);
      assert.equal(view.claudeRow(id).archived, true);
      assert.deepEqual(view.unsyncedArchive(), []);
      view.nativeArchive.clear();
      followClaudeArchive(m.preferences.claude, view.claudeRows, view.nativeArchive);
      assert.equal(view.claudeRow(id).archived, false);
    } else {
      f.on = false;
      await view.claudeSyncChanged();
      await view.archiveClaude(id, false);
      f.on = true;
      f.answers = ['Use Claude Code’s Groups'];
      await view.offerClaudeSync(1);
      assert.equal(m.preferences.claudeLocalGroups, undefined);
    }
    assert.equal(m.preferences.assignments[id], 'a');
    assert.deepEqual(view.unsyncedArchive(), [id]);
    f.answers = ['Sync'];
    await view.syncClaudeNow();
    assert.deepEqual(f.moves, [[id, 'Alpha']]);
    assert.deepEqual(view.unsyncedArchive(), []);
  }
});

test('Claude chats archived by earlier versions move once from the sync menu, with sync on or off', async t => {
  for (const on of [true, false]) {
    const f = claudeSyncFixture(t), { model: m, view, chats } = f;
    const { ARCHIVED, awaitingArchive } = require('../src/claudeGroups');
    f.on = on;
    const now = view.claudeGroupsNow;
    view.claudeGroupsNow = () => { view.claudeAwaiting = awaitingArchive(f.native); return now(); };
    m.preferences.claude = { [chats[0]]: { archived: true }, [chats[1]]: { archived: true }, [chats[2]]: { unread: true } };
    if (!on) m.preferences.claudeLocalGroups = true;
    assert.deepEqual(view.unsyncedArchive(), []); // Nothing is known before Claude is read.
    view.nativeArchive = new Set([ids[1]]);
    await view.refreshClaude();
    assert.deepEqual(view.unsyncedArchive(), [chats[0]]);
    assert.deepEqual([f.moves, f.shown], [[], []]); // An upgrade neither moves nor asks.
    f.answers = ['Sync'];
    await view.syncClaudeNow();
    assert.deepEqual(f.moves, [[chats[0], ARCHIVED]]);
    assert.deepEqual(view.unsyncedArchive(), []);
    await view.syncClaudeNow();
    assert.match(f.shown.at(-1), on ? /already sync/ : /No Claude group changes/);
    // With sync off, archiving and restoring stay here until the next sync.
    if (on) continue;
    await view.archiveClaude(chats[0], false);
    await view.archiveClaude(chats[2], true);
    await view.claudeMoveQueue;
    assert.equal(f.moves.length, 1);
    f.answers = ['Sync'];
    await view.syncClaudeNow();
    assert.deepEqual(f.moves.slice(1).sort(), [[chats[0], 'Alpha'], [chats[2], ARCHIVED]].sort());
  }
});

test('Orchestrator requires trusted local opt-in on all desktop hosts', () => {
  const { bridgeTarget } = require('../src/bridge');
  const root = { scheme: 'file', fsPath: '/Project' };
  const api = { workspace: { isTrusted: true, workspaceFolders: [{ uri: root }],
    getConfiguration: () => ({ inspect: () => ({ globalValue: true }) }) }, env: {} };
  for (const host of ['win32','linux','darwin']) {
    assert.equal(bridgeTarget(api, host), root.fsPath);
    assert.equal(bridgeTarget({ ...api, env: { remoteName: 'ssh-remote' } }, host), undefined);
    assert.equal(bridgeTarget({ ...api, workspace: { ...api.workspace, isTrusted: false } }, host), undefined);
  }
  assert.equal(bridgeTarget(api, 'web'), undefined);
});

test('Orchestrator routes only matching roots and prefers a matching tab over a focused neighbor', () => {
  const { choose } = require('../src/dashboard/routing');
  const folder = path.join(os.tmpdir(), 'Work');
  const row = { provider: 'Claude', cwd: folder, id: randomUUID() };
  const unrelated = { target: folder + '-old', roots: [], claudeTabs: [row.id] };
  const multi = { target: folder + '.code-workspace', roots: [folder], claudeTabs: [row.id] };
  assert.equal(choose(row, [unrelated, { target: folder, roots: [folder] }, multi]), multi);
  assert.equal(choose(row, [unrelated]), undefined);
  if (process.platform !== 'win32') assert.equal(choose({ ...row, cwd: folder.toLowerCase() }, [multi]), undefined);
});

test('No folder routes to the owning empty window without opening a home project', () => {
  const { choose } = require('../src/dashboard/routing');
  const { bridgeTarget } = require('../src/bridge');
  const workspace = { isTrusted: true, getConfiguration: () => ({ inspect: () => ({ globalValue: true }) }) };
  assert.equal(bridgeTarget({ workspace, env: {} }), 'No folder');
  assert.equal(bridgeTarget({ workspace, env: { remoteName: 'ssh' } }), undefined);
  workspace.workspaceFile = { scheme: 'untitled' };
  assert.equal(bridgeTarget({ workspace, env: {} }), undefined);
  const id = randomUUID(), cwd = os.homedir();
  const project = { target: cwd, roots: [cwd], tabs: [id] };
  const empty = { target: 'No folder', roots: [], tabs: [id], claudeTabs: [id] };
  for (const provider of ['Codex','Claude']) {
    const row = { id, cwd, provider, noFolder: true };
    assert.equal(choose(row, [project]), undefined);
    assert.equal(choose(row, [project, { target: 'No folder', roots: [] }, empty]), empty);
    assert.equal(choose({ ...row, noFolder: false }, [empty, project]), project);
  }
});

test('Orchestrator previews and persists path globs with exceptions and logical scopes', t => {
  const { visibility, category } = require('../src/dashboard/profile');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'Temp');
  const rows = ['', 'job', 'job/deep', '../Temp2', '../work/build-1', '../work/build-10',
    '../Documents/Codex/2026-12-31/sample'].map((part, i) =>
    ({ provider: i % 2 ? 'Claude' : 'Codex', cwd: path.join(root, part), noFolder: i === 6 }));
  const state = update => visibility(dir, rows, update);
  const patterns = root.replaceAll('/', '\\') + '\\**\n**/bu*ld-?\n**/Codex/**';
  const expected = [rows[0], rows[3], rows[5], rows[6]];
  assert.equal(state({ action: 'preview', patterns: root.toUpperCase() + '/**' }).rows.includes(rows[1]),
    process.platform !== 'win32');
  assert.deepEqual(state({ action: 'preview', patterns }).rows, expected);
  assert.deepEqual(state().rows, rows);
  assert.throws(() => state({ action: 'patterns', patterns: 'a**b' }), /whole path/);
  state({ action: 'patterns', patterns });
  assert.deepEqual(state().rows, expected);
  assert.equal(state().workspaces.at(-1).path, 'No folder');
  state({ action: 'show', path: rows[1].cwd });
  rows.push({ cwd: path.join(root, 'future'), provider: 'Claude' });
  assert.deepEqual(state().rows, [rows[0], rows[1], ...expected.slice(1)]);
  assert.equal(state({ action: 'hide', path: 'No folder' }).rows.includes(rows[6]), false);
  assert.equal(category('D:\\Temp\\claude\\s\\123\\scratchpad\\one'), 'scratch');
  assert.equal(category('/work/claude/s/123/scratchpad-old'), 'local');
});

test('Orchestrator workspace group exclusions apply to new folders and permit individual restores', t => {
  const { visibility } = require('../src/dashboard/profile');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'visibility-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rows = [{ provider: 'Codex', cwd: path.join(dir, 'Documents/Codex/2026-12-01/project') }];
  assert.equal(visibility(dir, rows, { group: 'codex', action: 'hide' }).rows.length, 0);
  rows.push({ ...rows[0], cwd: rows[0].cwd + '-new', status: 'Archived' });
  assert.deepEqual(visibility(dir, rows, { path: rows[0].cwd, action: 'show' }).rows, [rows[0]]);
  assert.equal(visibility(dir, rows, { group: 'codex', action: 'show' }).rows.length, 2);
  assert.throws(() => visibility(dir, rows, { path: dir, action: 'hide' }), /listed/);
});

test('Dashboard history excludes injected context, tool results and files outside Codex storage', t => {
  const { excerpt, rollout } = require('../src/dashboard/sessions');
  assert.equal(excerpt('user', '# AGENTS.md instructions for /project'), undefined);
  assert.equal(excerpt('assistant', [{ type: 'tool_result', content: 'private' }]), undefined);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollout-')), id = randomUUID();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, id + '.jsonl');
  fs.writeFileSync(file, '');
  assert.equal(rollout(dir, file, id), undefined);
  fs.mkdirSync(path.join(dir, 'sessions'));
  const safe = path.join(dir, 'sessions', id + '.jsonl');
  fs.writeFileSync(safe + '.zst', '');
  assert.equal(rollout(dir, safe, id), fs.realpathSync.native(safe + '.zst'));
  assert.equal(rollout(dir, safe, randomUUID()), undefined);
});

test('independent windows share dismissals, with one more reminder strictly below one hour', { timeout: 10000 }, async t => {
  const { reminder, dismiss, watch } = require('../src/resetReminder');
  const { detailsHtml, resetExpiry } = require('../src/usageDetails');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-reminders-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const expiry = Math.ceil(Date.now() / 1000) * 1000 + 86400000;
  const credit = { id: 'sample-offer', resetType: 'codexRateLimits', status: 'available', expiresAt: expiry / 1000 };
  const limits = { accountId: 'sample-user', rateLimitResetCredits: { availableCount: 1, credits: [credit] } };
  const read = (left, provider = 'codex', account = limits.accountId, offer = credit) =>
    reminder(provider, account, offer, expiry - left, dir);
  assert.equal(read(86400001), undefined);
  const first = read(86400000);
  const html = left => detailsHtml({ limits, reminder: read(left), autoReset: true }, expiry - left);
  assert.match(html(86400000), /dismiss-reset/);
  const observed = new Promise(resolve => {
    const stop = watch(read(7200000), resolve);
    t.after(stop);
  });
  const worker = require('node:child_process').spawnSync(process.execPath, ['-e',
    "require('./src/resetReminder').dismiss(JSON.parse(process.argv[1]))", JSON.stringify(first)],
    { cwd: path.resolve(__dirname, '..'), windowsHide: true });
  assert.equal(worker.status, 0, worker.stderr.toString());
  await observed;
  dismiss(first);
  assert.equal(read(3600000).hidden, true);
  assert.equal(read(3600000).nextPhase, 1);
  assert.doesNotMatch(html(3600000), /reset-warning|dismiss-reset/);
  assert.match(html(3600000), /Auto-use is on.*Use one reset/);
  assert.equal(resetExpiry(credit, expiry - 3600000).delay, 1);
  const final = read(3599999);
  assert.notEqual(first.key, final.key);
  assert.equal(final.hidden, false);
  assert.match(html(3599999), /reset-warning/);
  dismiss(final);
  assert.equal(read(1).hidden, true);
  assert.equal(read(1).nextPhase, 1);
  assert.equal(read(0), undefined);
  assert.equal(read(1, 'claude').hidden, false);
  assert.equal(read(1, 'codex', 'other').hidden, false);
  assert.equal(read(1, 'codex', limits.accountId, { ...credit, id: 'new' }).hidden, false);
  assert.doesNotMatch(fs.readdirSync(dir).join(), /sample/);
});
