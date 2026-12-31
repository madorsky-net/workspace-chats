'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

exports.run = async function () {
  const fixture = JSON.parse(fs.readFileSync(process.env.WORKSPACE_CHATS_TEST_FIXTURE, 'utf8'));
  const report = { vscode: vscode.version, checks: [] };
  const save = () => fs.writeFileSync(path.join(fixture.dir, 'host-result.json'), JSON.stringify(report, null, 2));
  const pass = (label) => { report.checks.push(label); save(); };
  const command = (name, ...args) => vscode.commands.executeCommand('workspaceChats.' + name, ...args);
  const wait = async (fn, label) => {
    for (let i = 0; i < 120; i++) { if (await fn()) return; await pause(100); }
    throw new Error(label);
  };
  try {
    if (process.env.WORKSPACE_CHATS_EXPECTED_VSCODE) {
      assert.equal(vscode.version, process.env.WORKSPACE_CHATS_EXPECTED_VSCODE, 'Running the selected VS Code host');
    }
    const official = vscode.extensions.getExtension('openai.chatgpt');
    const candidate = vscode.extensions.getExtension('madorsky-net.workspace-chats');
    assert.ok(official && candidate, 'Both packaged extensions are registered');
    assert.equal(path.dirname(candidate.extensionPath).toLowerCase(), path.join(fixture.dir, 'extensions').toLowerCase());
    assert.equal(process.env.CODEX_HOME, fixture.home);
    report.codex = official.packageJSON.version;
    pass('Installed VSIX discovered in isolated extension directory');
    // Observe the actual registered tree model while all commands use real VS Code and Codex.
    const { Sidebar } = require(path.join(candidate.extensionPath, 'src/extension.js'));
    await candidate.activate();
    const modules = Object.values(require.cache).filter((m) => m.filename.toLowerCase().endsWith(('workspace-chats-' + candidate.packageJSON.version) + path.sep + 'src' + path.sep + 'extension.js'));
    // VS Code and the test runner can cache the same module under different Windows drive casing.
    assert.ok(require(path.join(candidate.extensionPath, 'src/extension.js')).workspaceScope().folders.length);
    save();
    let sidebar;
    for (const proto of new Set([Sidebar.prototype, ...modules.map((m) => m.exports.Sidebar.prototype)])) {
      const refresh = proto.refresh;
      proto.refresh = function (...args) { sidebar = this; return refresh.apply(this, args); };
    }
    await vscode.commands.executeCommand('workspaceChats.sessions.focus');
    await command('refresh');
    assert.equal(typeof process.getBuiltinModule('node:sqlite')?.DatabaseSync, 'function');
    await wait(() => sidebar?.rows.size === 2, 'Expected exactly two chats from the open fixture workspace');
    assert.equal(sidebar.startupPhase, 'ready');
    assert.equal(sidebar.preferences.sort, 'updated', 'A fresh workspace should use Last updated');
    assert.ok(official.isActive);
    assert.deepEqual([...sidebar.rows.keys()].sort(), fixture.ids.slice(0, 2).sort());
    assert.equal(sidebar.sessions.title, '2 chats');
    pass('Real folder-scoped history omitted the neighboring project');
    const held = process.env.WORKSPACE_CHATS_TEST_EXTERNAL_WRITER;
    if (held) {
      assert.equal(held, fixture.ids[0]);
      assert.equal(sidebar.openIds.has(held), false);
      assert.equal(sidebar.rows.get(held).externalWriter, undefined);
      assert.equal(sidebar.activity.writer(held), 'present');
      await assert.rejects(sidebar.archive({ id: held }, true), /locked by another process.*Archive it.*or close it/);
      assert.ok(sidebar.rows.get(held).externalWriter);
      assert.equal(sidebar.openIds.has(held), false);
      assert.equal((await sidebar.backend().list([fixture.folders[0]], false, held))[0]?.id, held);
      fs.writeFileSync(path.join(fixture.dir, 'release-writer'), '');
      await wait(() => sidebar.activity.writer(held) === 'gone', 'External writer must release the test chat');
      await command('refresh');
      await wait(() => !sidebar.rows.get(held).externalWriter, 'Lock badge should clear after release');
      pass('Archive detected a second Codex process on a never-opened chat, preserved the chat and cleared its lock badge after release');
    }
    // Publish a receipt only in the disposable fixture as if a result just finished.
    assert.equal(path.resolve(fixture.home), path.resolve(fixture.dir, 'codex-home'));
    const { DatabaseSync } = require('node:sqlite');
    const { randomUUID } = require('node:crypto');
    const sampleDb = new DatabaseSync(path.join(fixture.home, 'state_5.sqlite'));
    try {
      for (const id of fixture.ids.slice(0, 2)) {
        const file = sampleDb.prepare('SELECT rollout_path FROM threads WHERE id=?').get(id).rollout_path;
        const relative = path.relative(fs.realpathSync.native(fixture.home), fs.realpathSync.native(file));
        assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
        const events = fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
        const turn = events.find((e) => e.payload?.type === 'task_complete').payload.turn_id;
        sampleDb.prepare('INSERT OR REPLACE INTO thread_read_receipts (thread_id,first_unread_turn,revision,last_published_turn) VALUES (?,?,?,?)')
          .run(id, turn, randomUUID(), turn);
      }
      await command('refresh');
      assert.equal(sidebar.rows.get(fixture.ids[0]).display, 'unseen');
    } finally { sampleDb.close(); }
    const viewList = candidate.packageJSON.contributes.views['workspace-chats'];
    assert.deepEqual(viewList.map((v) => v.id), ['workspaceChats.sessions']);
    await wait(() => sidebar.sessions.ready, 'Compact sidebar must start');
    const reset = Math.floor(Date.now() / 1000) + 7200;
    const footer = () => JSON.parse(sidebar.sessions.last.usage);
    sidebar.applyUsage({ rateLimits: { primary: { windowDurationMins: 10080, usedPercent: 31, resetsAt: reset } } });
    assert.match(footer().html, /<progress max="100" value="31"/);
    assert.match(footer().html, /in [12]h/);
    sidebar.applyUsage({ rateLimits: { primary: { windowDurationMins: 300, usedPercent: 14 }, secondary: { windowDurationMins: 10080, usedPercent: 31 } } });
    assert.equal((footer().html.match(/<progress /g) || []).length, 2);
    const setting = vscode.workspace.getConfiguration('workspaceChats');
    assert.equal(setting.inspect('usagePosition').globalValue, undefined);
    assert.equal(footer().top, true, 'Usage should precede the chat list in a fresh profile');
    await setting.update('usagePosition', 'bottom', vscode.ConfigurationTarget.Global);
    await wait(() => !footer().top, 'Usage should follow the chat list');
    await setting.update('usagePosition', undefined, vscode.ConfigurationTarget.Global);
    await wait(() => footer().top, 'Resetting the setting should return usage to the top');
    assert.equal(candidate.packageJSON.displayName, 'Workspace Chats for Codex and Claude');
    assert.ok(candidate.packageJSON.keywords.includes('codex'));
    assert.ok(candidate.packageJSON.keywords.includes('claude'));
    assert.equal(candidate.packageJSON.extensionDependencies?.length || 0, 0);
    assert.match(sidebar.sessions.view.webview.html,
      /<summary>Codex usage <span class="reset-warning" hidden><a id="reset-warning" href="command:workspaceChats\.usageDetails"><\/a><button class="dismiss-reset"[^>]*>&times;<\/button><\/span><\/summary>/);
    const rowCommand = (name, id) => sidebar.sessions.handleAction({ type: 'rowCommand', command: name, id });
    await rowCommand('pin', fixture.ids[2]);
    assert.ok(!sidebar.preferences.pins.includes(fixture.ids[2]), 'Menu ignores chats outside the current project');
    await rowCommand('pin', fixture.ids[0]);
    assert.ok(sidebar.preferences.pins.includes(fixture.ids[0]));
    await rowCommand('unpin', fixture.ids[0]);
    assert.ok(!sidebar.preferences.pins.includes(fixture.ids[0]));
    await sidebar.backend().accountLabel();
    pass('Usage Position switched between top and bottom in VS Code, and the packaged account-label request succeeded');
    const roots = sidebar.tree.getChildren();
    assert.deepEqual(roots, [{ kind: 'group', id: ':ungrouped', label: 'Ungrouped', count: 2 }]);
    assert.deepEqual(sidebar.tree.getChildren(roots[0]).map(n => n.id).sort(), fixture.ids.slice(0, 2).sort());
    const alias = path.join(fixture.dir, 'project-alias');
    fs.symlinkSync(fixture.folders[0], alias, process.platform === 'win32' ? 'junction' : 'dir');
    const aliased = await sidebar.backend().list([alias]);
    assert.deepEqual(aliased.map(r => r.id).sort(), fixture.ids.slice(0, 2).sort());
    assert.ok(aliased.every(r => r.cwd === alias));
    pass('Ungrouped shows both Codex chats before group creation and folder aliases return the same two chats');
    const item = sidebar.tree.getTreeItem({ kind: 'chat', id: fixture.ids[0] });
    assert.equal(item.iconPath, sidebar.icons.unread);
    assert.match(item.tooltip, /reply you haven’t read/);
    assert.doesNotMatch(item.description, /Unread|Working|Needs input|Open|Closed/);
    assert.match(item.accessibilityInformation.label, /Unread/);
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes('workspaceChats.usageDetails') && commands.includes('workspaceChats.statusKey'));
    pass('Usage footer shows one or two real progress bars and leaves the chat tree free of usage text');
    pass('The unread reply icon has a plain-language tooltip and the status key is available');
    const tabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input?.viewType === 'chatgpt.conversationEditor');
    // A recent Codex runtime imports our synthetic JSONL files into paginated history
    // asynchronously. Its import writes the seed name, so finish it before testing title edits.
    await command('open', { id: fixture.ids[0] });
    {
      const { localBridge } = require(path.join(candidate.extensionPath, 'src/bridge.js'));
      const { sessionUri, openEditor } = require(path.join(candidate.extensionPath, 'src/views.js'));
      const dir = path.join(fixture.dir, 'bridge');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'online'), '');
      assert.equal(setting.get('enableLocalBridge'), false);
      const menu = () => JSON.parse(sidebar.sessions.last.providers).orchestrator;
      assert.equal(menu(), false);
      assert.match(sidebar.sessions.view.webview.html, /class="tools-menu">\s*<button data-command="openOrchestrator" hidden>/);
      const bridge = localBridge(vscode, sidebar, id => openEditor(sessionUri(id)), dir);
      try {
        await setting.update('enableLocalBridge', true, vscode.ConfigurationTarget.Global);
        await wait(menu, 'Open Orchestrator did not appear on opt-in');
        const registration = () => fs.readdirSync(dir).find(file => file.endsWith('.window'));
        await wait(registration, 'Window did not register');
        const file = path.join(dir, registration());
        const { target } = JSON.parse(fs.readFileSync(file, 'utf8'));
        const nonce = randomUUID();
        fs.writeFileSync(file.replace(/\.window$/, '.request'), JSON.stringify({
          nonce, target, expires: Date.now() + 15000, provider: 'Codex', id: fixture.ids[0] }));
        const reply = path.join(dir, nonce + '.reply');
        await wait(() => fs.existsSync(reply), 'No bridge reply');
        const ack = fs.readFileSync(reply, 'utf8');
        assert.equal(ack, vscode.window.state.focused ? 'ok' : 'unfocused');
        if (ack === 'ok') assert.equal(sidebar.activeLastChat(), fixture.ids[0]);
        await wait(() => tabs().some(tab => tab.input.uri.path.endsWith(fixture.ids[0])), 'Missing native chat');
        await setting.update('enableLocalBridge', undefined, vscode.ConfigurationTarget.Global);
        await wait(() => !menu(), 'Open Orchestrator did not hide on reset');
        pass('Open Orchestrator comes first and follows the live User setting');
        await wait(() => !registration(), 'Window did not disconnect');
        pass('Packaged local bridge registered on opt-in, opened the native Codex tab and disconnected on reset');
      } finally { bridge.dispose(); }
    }
    const catalog = new DatabaseSync(path.join(fixture.home, 'state_5.sqlite'), { readOnly: true });
    try {
      if (catalog.prepare("SELECT 1 FROM sqlite_master WHERE name='rollout_migration_state'").get()) {
        const last = catalog.prepare('SELECT created_at, id FROM threads ORDER BY created_at DESC, id DESC LIMIT 1').get();
        const imported = catalog.prepare(`SELECT 1 FROM rollout_migration_state WHERE migration_id='legacy_to_paginated_v1'
          AND (last_checked_thread_created_at, last_checked_thread_id) >= (?, ?)`);
        const until = Date.now() + 90000;
        while (!imported.get(last.created_at, last.id) && Date.now() < until) await pause(250);
        assert.ok(imported.get(last.created_at, last.id), 'Codex imported all seed rollouts before title edits');
      }
    } finally { catalog.close(); }
    await command('refresh');
    assert.equal(setting.get('autoTitleEmoji'), false);
    assert.equal(setting.get('claude.syncGroups'), false);
    assert.equal(sidebar.sectionsEnabled(), false);
    await sidebar.backend().rename(fixture.ids[0], 'PAS - Review SSO configuration');
    await sidebar.backend().rename(fixture.ids[1], 'Review the load balancer spike');
    await command('refresh');
    assert.equal(sidebar.rows.get(fixture.ids[1]).savedName, 'Review the load balancer spike');
    await command('open', { id: fixture.ids[0] });
    assert.equal((await sidebar.backend().list([fixture.folders[0]], false, fixture.ids[0]))[0].savedName, 'PAS - Review SSO configuration');
    assert.equal(JSON.parse(sidebar.sessions.last.firstUse).orchestrator, false);
    assert.match(sidebar.sessions.view.webview.html, /id="setup-orchestrator"[^>]+>Enable Workspace Chat Orchestrator/);
    await sidebar.sessions.handleAction({ type: 'saveFirstUse', codex: true, claude: false, emoji: true, sections: true, orchestrator: true });
    await wait(() => JSON.parse(sidebar.sessions.last.providers).orchestrator, 'First-use opt-in did not reveal Open Orchestrator');
    assert.equal(vscode.workspace.getConfiguration('workspaceChats').inspect('enableLocalBridge').globalValue, true);
    // Keep this choice for the cold launch in the neighboring workspace.
    pass('First-time setup offers the Orchestrator unchecked and saves an explicit opt-in to User settings');
    assert.equal(sidebar.context.globalState.get('workspaceChats.setupComplete'), true);
    assert.equal(sidebar.sectionsEnabled(), true);
    pass('Fresh profiles start with sidebar emojis and group sync off for both providers');
    await command('open', { id: fixture.ids[0] });
    const savedReceipt = async (id) => (await sidebar.backend().list(fixture.folders.slice(0, 1), false, id))[0].receipt;
    await wait(async () => !(await savedReceipt(fixture.ids[0])).firstUnread, 'Opening the selected chat should acknowledge its saved result');
    const { Codex } = require(path.join(candidate.extensionPath, 'src/rpc.js'));
    const independent = new Codex(official.extensionPath, candidate.packageJSON.version);
    try {
      assert.equal(vscode.workspace.getConfiguration('workspaceChats').get('autoTitleEmoji'), true, 'First-use choice enables automatic title emojis');
      const records = await independent.list([fixture.folders[0]]);
      const sampleTurn = await independent.lastTurn(fixture.ids[0]);
      assert.ok(sampleTurn?.turnId);
      assert.equal(await independent.isOnlyCompletedTurn(fixture.ids[0], sampleTurn.turnId), true);
      assert.equal(await independent.isOnlyCompletedTurn(fixture.ids[0], randomUUID()), false);
      pass('Packaged automatic refresh guard verified a single completed fixture turn through the real Codex server');
      const icon = () => sidebar.sessions.sidebarEmoji(sidebar.rows.get(fixture.ids[0]));
      const original = 'PAS - Review SSO configuration';
      assert.equal(icon(), '🔒️');
      assert.equal(records.find((r) => r.id === fixture.ids[0]).savedName, original);
      assert.equal(records.find((r) => r.id === fixture.ids[1]).title, 'Review the load balancer spike');
      await setting.update('titleEmojiRules', '🛡️ Security and access\n🛠️ Otherwise', vscode.ConfigurationTarget.Global);
      await command('open', { id: fixture.ids[0] });
      const changed = await independent.list([fixture.folders[0]]);
      assert.equal(icon(), '🛡️');
      assert.equal(changed.find((r) => r.id === fixture.ids[0]).savedName, original);
      assert.equal(changed.find((r) => r.id === fixture.ids[1]).title, 'Review the load balancer spike');
      const scoped = vscode.workspace.getConfiguration('workspaceChats', vscode.workspace.workspaceFolders[0].uri);
      const workspace = vscode.ConfigurationTarget.Workspace;
      const savedTitle = async () => (await independent.list([fixture.folders[0]], false, fixture.ids[0]))[0].savedName;
      await scoped.update('autoTitleEmoji', false, workspace);
      await scoped.update('titleEmojiRules', '🔑 Security and access', workspace);
      await command('open', { id: fixture.ids[0] });
      assert.equal(icon(), undefined);
      assert.equal(await savedTitle(), original);
      await scoped.update('autoTitleEmoji', undefined, workspace);
      await command('open', { id: fixture.ids[0] });
      assert.equal(icon(), '🔑');
      assert.equal(await savedTitle(), original);
      await scoped.update('titleEmojiRules', undefined, workspace);
      await command('open', { id: fixture.ids[0] });
      assert.equal(icon(), '🛡️');
      assert.equal(await savedTitle(), original);
      await setting.update('titleEmojiRules', undefined, vscode.ConfigurationTarget.Global);
      pass('Workspace rules and opt-out override User settings and removing the overrides restores inheritance');
    } finally { independent.close(); }
    pass('A second Codex server verified the original titles after changing sidebar emoji rules');
    assert.equal((await savedReceipt(fixture.ids[1])).firstUnread.type, 'turn');
    await command('markUnread', { id: fixture.ids[0] });
    await command('refresh');
    assert.equal((await savedReceipt(fixture.ids[0])).firstUnread.type, 'threadStart');
    const marked = sidebar.tree.getTreeItem({ kind: 'chat', id: fixture.ids[0] });
    assert.equal(marked.iconPath, sidebar.icons.unread);
    assert.match(marked.tooltip, /Unread · Open\n/);
    assert.doesNotMatch(marked.tooltip, /manually marked unread/);
    pass('Opening a chat acknowledged its durable receipt, preserved the background receipt and respected a manual unread mark');
    await command('open', { id: fixture.ids[1] });
    await command('open', { id: fixture.ids[0] });
    await wait(async () => !(await savedReceipt(fixture.ids[0])).firstUnread, 'Revisiting a manually marked chat should clear its unread state');
    const route = (id) => '/local/' + id;
    await wait(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri?.path === route(fixture.ids[0]), 'Existing chat should regain focus');
    assert.equal(tabs().filter((t) => t.input.uri.path === route(fixture.ids[0])).length, 1);
    assert.ok(tabs().some((t) => t.input.uri.path === route(fixture.ids[1]) && !t.isPreview));
    const before = tabs().length;
    await command('open', { id: fixture.ids[2] });
    await command('archive', { id: fixture.ids[2] });
    assert.equal(tabs().length, before);
    assert.ok((await sidebar.backend().list([fixture.folders[1]])).some((r) => r.id === fixture.ids[2]));
    pass('Existing chats opened in separate permanent tabs, refocused without duplication and rejected a foreign chat');
    await command('pin', { id: fixture.ids[0] });
    assert.ok(sidebar.preferences.pins.includes(fixture.ids[0]));
    assert.equal(sidebar.tree.getTreeItem({ kind: 'chat', id: fixture.ids[0] }).contextValue, 'pinnedChat');
    await command('unpin', { id: fixture.ids[0] });
    assert.ok(!sidebar.preferences.pins.includes(fixture.ids[0]));
    pass('Workspace pins persisted and updated row actions');
    const group = { id: 'fixture-group', label: 'Sample group' };
    const sections = async () => (await sidebar.backend().request('threadSection/list', {})).data;
    const collisionName = 'Chats | project | Sample group';
    const { section: foreign } = await sidebar.backend().request('threadSection/create', { name: collisionName });
    sidebar.preferences.groups.push(group);
    await sidebar.syncGroups();
    assert.equal(group.sectionId, undefined);
    await sidebar.sessions.handleAction({ type: 'move', ids: [fixture.ids[0]], group: group.id });
    assert.equal(sidebar.preferences.assignments[fixture.ids[0]], group.id);
    assert.ok(group.sectionId && group.sectionId !== foreign.id);
    assert.equal((await sections()).find(s => s.id === group.sectionId).name, collisionName + ' (2)');
    assert.equal((await sidebar.backend().list([fixture.folders[0]], false, fixture.ids[0]))[0].sectionId, group.sectionId);
    await sidebar.configureSections('Sandbox', true);
    assert.equal((await sections()).find(s => s.id === group.sectionId).name, 'Chats | Sandbox | Sample group');
    assert.equal((await sections()).find(s => s.id === foreign.id).name, collisionName);
    await sidebar.backend().request('thread/section/move', { threadId: fixture.ids[1], sectionId: group.sectionId });
    await sidebar.syncGroups();
    assert.equal(sidebar.preferences.assignments[fixture.ids[1]], group.id);
    await sidebar.backend().request('thread/section/move', { threadId: fixture.ids[1], sectionId: foreign.id });
    await sidebar.syncGroups();
    assert.equal(sidebar.preferences.assignments[fixture.ids[1]], undefined);
    pass('Native sections preserve existing names, retain identity on rename and import desktop moves');
    await sidebar.save();
    assert.equal(sidebar.context.workspaceState.get('workspaceChats.organizer.v1').groups[0].label, group.label);
    const groupNode = sidebar.tree.getChildren().find((n) => n.id === group.id);
    assert.deepEqual(sidebar.tree.getChildren(groupNode).map((n) => n.id), [fixture.ids[0]]);
    const firstSection = group.sectionId;
    await sidebar.sessions.handleAction({ type: 'move', ids: [fixture.ids[0]], group: ':ungrouped' });
    assert.equal(group.sectionId, undefined);
    assert.ok(!(await sections()).some(s => s.id === firstSection));
    await sidebar.sessions.handleAction({ type: 'move', ids: [fixture.ids[0]], group: group.id });
    const secondSection = group.sectionId;
    assert.ok(secondSection && secondSection !== firstSection);
    await sidebar.backend().request('thread/section/move', { threadId: fixture.ids[2], sectionId: secondSection });
    await command('removeGroup', { id: group.id });
    assert.ok(sidebar.rows.has(fixture.ids[0]));
    assert.ok((await sections()).some(s => s.id === secondSection), 'Another workspace still has a chat here');
    assert.equal((await sidebar.backend().list([fixture.folders[0]], false, fixture.ids[0]))[0].sectionId, null);
    await sidebar.backend().request('thread/section/move', { threadId: fixture.ids[2], sectionId: null });
    await sidebar.syncGroups();
    assert.ok(!(await sections()).some(s => s.id === secondSection));
    assert.ok((await sections()).some(s => s.id === foreign.id));
    pass('Empty groups link on demand, and cleanup preserves other workspaces and same-name sections');
    pass('The sidebar grouped the selected chat and saved its group in isolated workspace storage');
    await command('markUnread', {id: fixture.ids[0]});
    assert.equal(sidebar.rows.get(fixture.ids[0]).receipt.firstUnread.type, 'threadStart');
    await command('markRead', {id: fixture.ids[0]});
    assert.ok(!sidebar.rows.get(fixture.ids[0]).receipt.firstUnread);
    await assert.rejects(sidebar.rename(fixture.ids[1], '  '), /single-line title/);
    await sidebar.rename(fixture.ids[1], 'Renamed fixture chat');
    await wait(async () => {
      await sidebar.refreshHistory();
      return sidebar.rows.get(fixture.ids[1])?.title === 'Renamed fixture chat';
    }, 'The renamed fixture must appear in the folder-scoped Codex history');
    await command('reopen', {id: fixture.ids[1]});
    await wait(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri?.path === route(fixture.ids[1]), 'Recovery should reopen the same thread');
    pass('The drop handler, persisted Codex rename, and reopen worked on synthetic threads');
    const closeTab = tabs().find((t) => t.input.uri.path === route(fixture.ids[1]));
    await vscode.window.tabGroups.close(closeTab);
    await wait(() => !sidebar.openIds.has(fixture.ids[1]) && sidebar.openIds.has(fixture.ids[0]), 'Tab close should update membership immediately');
    const closedItem = sidebar.tree.getTreeItem({ kind: 'chat', id: fixture.ids[1] });
    assert.equal(closedItem.iconPath, sidebar.icons.closed);
    assert.match(closedItem.tooltip, /Closed\n/);
    assert.equal(closedItem.description.split(' · ')[0], '—');
    const openItem = sidebar.tree.getTreeItem({ kind: 'chat', id: fixture.ids[0] });
    assert.equal(openItem.iconPath, sidebar.icons.open);
    assert.equal(openItem.description.split(' · ')[0], '10.5K');
    assert.match(openItem.accessibilityInformation.label, /Open, /);
    assert.ok(openItem.tooltip.includes('10.5K total tokens'));
    assert.ok(openItem.accessibilityInformation.label.includes('10.5K total tokens'));
    await wait(() => sidebar.rows.get(fixture.ids[0])?.usage?.tokens === 10532, 'Usage should load from the local rollout');
    assert.equal(setting.get('apiCostCurrency'), 'None');
    // Keep the disposable workflow independent of public rate services.
    sidebar.rates.request = async () => { throw new Error('Offline fixture'); };
    await setting.update('apiCostCurrency', 'USD', vscode.ConfigurationTarget.Global);
    await wait(() => JSON.parse(sidebar.sessions.last.chats).html.includes('Cost unavailable'),
      'A historical chat without a model must not acquire an invented price');
    await setting.update('apiCostCurrency', undefined, vscode.ConfigurationTarget.Global);
    await wait(() => !JSON.parse(sidebar.sessions.last.chats).html.includes('Cost unavailable'), 'Reset should hide prices');
    pass('Changing the API currency refreshed the packaged chat hover and preserved unpriced usage');
    pass('Idle rows show a compact count or dash and expose tab state and token units on hover and to screen readers');
    pass('Closing one actual Codex tab removed its idle dot, keeping the other open tab’s gray dot');
    let releaseWriter, tabListener;
    try {
      if (process.platform === 'win32' && sidebar.activity.writer(fixture.ids[1]) !== 'present') {
        releaseWriter = await require('./local-writer.cjs').resumeFixtureThread(sidebar.backend().executable, fixture, fixture.ids[1]);
        tabListener = vscode.window.tabGroups.onDidChangeTabs(event => {
          if (event.closed.some(t => t.input?.uri?.path === route(fixture.ids[1]))) setTimeout(releaseWriter, 8000);
        });
      }
      if (process.platform === 'win32') assert.equal(sidebar.activity.writer(fixture.ids[1]), 'present');
      await command('open', { id: fixture.ids[1] });
      await wait(() => sidebar.openIds.has(fixture.ids[1]), 'Archive starts with the target editor open');
      await rowCommand('pin', fixture.ids[1]);
      await sidebar.sessions.handleAction({ type: 'archive', id: fixture.ids[1] });
      await wait(() => !sidebar.rows.has(fixture.ids[1]), 'Archiving should close the editor and wait for its writer to release');
    } finally {
      tabListener?.dispose();
      if (releaseWriter) await releaseWriter();
    }
    await command('showArchive');
    assert.equal(sidebar.rows.get(fixture.ids[1])?.display, 'archived');
    assert.ok(!tabs().some(t => t.input.uri.path === route(fixture.ids[1])));
    assert.ok(tabs().some(t => t.input.uri.path === route(fixture.ids[0])));
    const archiveReader = new Codex(official.extensionPath, candidate.packageJSON.version);
    try { assert.equal((await archiveReader.list([fixture.folders[0]], true, fixture.ids[1]))[0]?.id, fixture.ids[1]); }
    finally { archiveReader.close(); }
    assert.ok(sidebar.tree.getChildren().some((g) => g.id === ':archived'));
    assert.ok(sidebar.preferences.pins.includes(fixture.ids[1]));
    await rowCommand('unpin', fixture.ids[1]);
    assert.equal(sidebar.rows.get(fixture.ids[1]).archived, true);
    assert.ok(!sidebar.context.workspaceState.get('workspaceChats.organizer.v1').pins.includes(fixture.ids[1]));
    await sidebar.rename(fixture.ids[1], 'Archived sample');
    assert.equal(sidebar.rows.get(fixture.ids[1])?.archived, true);
    assert.equal(sidebar.rows.get(fixture.ids[1])?.title, 'Archived sample');
    await sidebar.sessions.handleAction({ type: 'restore', id: fixture.ids[1] });
    assert.equal(sidebar.rows.get(fixture.ids[1])?.title, 'Archived sample');
    assert.equal(sidebar.rows.get(fixture.ids[1])?.archived, false);
    assert.ok(!sidebar.preferences.pins.includes(fixture.ids[1]));
    pass('Unpin in Archived persisted without restoring the chat and survived a later restore');
    pass('Archiving an open chat closed its editor, kept the neighboring chat open, and round-tripped the official archive');
    const scopes = await sidebar.backend().list(fixture.folders);
    assert.deepEqual(scopes.map((r) => r.id).sort(), fixture.ids.slice().sort());
    pass('Multi-root query returned both open roots');
    const client = sidebar.backend();
    if (process.platform === 'win32') {
      // Use only the disposable neighboring project. The share need not exist.
      const share = '\\\\localhost\\workspace-chats-' + randomUUID() + '\\demo';
      const index = new DatabaseSync(path.join(fixture.home, 'state_5.sqlite'));
      const neighbor = fixture.ids[2];
      const original = index.prepare('SELECT cwd FROM threads WHERE id=?').get(neighbor).cwd;
      const move = index.prepare('UPDATE threads SET cwd=? WHERE id=?');
      try {
        move.run(path.toNamespacedPath(share), neighbor);
        assert.deepEqual((await client.list([share])).map(row => row.id), [neighbor]);
        assert.equal((await client.list([share], false, neighbor))[0].cwd, share);
      } finally {
        move.run(original, neighbor);
        index.close();
      }
      pass('The packaged reader recovers extended UNC history through current-account Codex queries');
    }
    const defaults = await client.modelDefaults();
    const model = defaults.models.find((entry) => entry.supportedReasoningEfforts.length > 1);
    assert.ok(model);
    const effort = model.supportedReasoningEfforts.find((option) => option.reasoningEffort !== model.defaultReasoningEffort).reasoningEffort;
    await client.saveModelDefaults(model.model, effort, defaults.version);
    const reader = new Codex(official.extensionPath, candidate.packageJSON.version);
    try {
      const saved = await reader.modelDefaults();
      assert.equal(saved.model, model.model);
      assert.equal(saved.effort, effort);
    } finally { reader.close(); }
    pass('Codex supplied the model catalog and a second process read both new-chat defaults from the disposable user config');
    const visible = async (rpc) => (await rpc.request('model/list', { includeHidden: false })).data.map((m) => m.model);
    const baseline = await client.modelDefaults();
    const shortlist = ['gpt-6.2-sol', 'gpt-6.2-astra'];
    await client.saveModelDefaults(shortlist[0], 'medium', baseline.version, { defaults: baseline, selected: shortlist });
    const filtered = new Codex(official.extensionPath, candidate.packageJSON.version);
    try {
      const settings = await filtered.modelDefaults();
      assert.deepEqual((await visible(filtered)).sort(), shortlist.slice().sort());
      assert.deepEqual(settings.enabled.slice().sort(), shortlist.slice().sort());
      assert.deepEqual(settings.models.map((m) => m.model).sort(), baseline.models.map((m) => m.model).sort());
      const cache = path.join(process.env.CODEX_HOME, 'models_cache.json');
      const beforeCache = fs.existsSync(cache) ? fs.readFileSync(cache) : undefined;
      const sample = { ...settings.catalog.models.find(m => m.slug === shortlist[0]), slug: 'fixture-new-model', display_name: 'Fixture new model' };
      try {
        fs.writeFileSync(cache, JSON.stringify({ models: [sample] }));
        const refreshed = await filtered.modelDefaults(true);
        assert.ok(refreshed.models.some(m => m.model === sample.slug));
        assert.deepEqual(refreshed.enabled, settings.enabled);
        assert.equal(refreshed.model, settings.model);
        assert.equal(refreshed.version, settings.version);
        assert.deepEqual((await visible(filtered)).sort(), shortlist.slice().sort());
        await filtered.saveModelDefaults(shortlist[0], 'medium', refreshed.version, { defaults: refreshed, selected: [...shortlist, sample.slug] });
        const updated = new Codex(official.extensionPath, candidate.packageJSON.version);
        try {
          const saved = await updated.modelDefaults();
          assert.deepEqual((await visible(updated)).sort(), [...shortlist, sample.slug].sort());
          await updated.saveModelDefaults(shortlist[1], 'high', saved.version, { defaults: saved, selected: saved.models.map(m => m.model) });
        } finally { updated.close(); }
      } finally {
        if (beforeCache) fs.writeFileSync(cache, beforeCache);
        else fs.rmSync(cache, { force: true });
      }
    } finally { filtered.close(); }
    const restored = new Codex(official.extensionPath, candidate.packageJSON.version);
    try {
      const settings = await restored.modelDefaults();
      assert.equal(settings.catalog, undefined);
      assert.deepEqual((await visible(restored)).sort(), baseline.models.map((m) => m.model).sort());
    } finally { restored.close(); }
    pass('Native model/list shows only the two checked models after restart; selecting all restores the original catalog');
    await sidebar.groupName(undefined, 'Design reviews');
    const draftGroup = sidebar.preferences.groups.find((g) => g.label === 'Design reviews');
    await sidebar.groupName(draftGroup.id, 'Design backlog');
    assert.equal(draftGroup.label, 'Design backlog');
    // Single-folder windows use Codex's new conversation route. Editor identity
    // must stay distinct even before either user has sent a message.
    await sidebar.newChat(draftGroup.id);
    await command('new');
    const panels = tabs().filter(t => t.input.uri.path === '/extension/panel/new');
    assert.equal(panels.length, 2);
    assert.notEqual(panels[0].input.uri.query, panels[1].input.uri.query);
    assert.ok(panels.every(t => !t.isPreview && sidebar.nativeDrafts.has(t)));
    assert.ok(await vscode.window.tabGroups.close(panels, true));
    await wait(() => !sidebar.nativeDrafts.size, 'Forget unsent chats on tab close');
    pass('Group and toolbar open independent native new-chat editors without pre-creating a thread');
    // Exercise the explicit-folder path without an interactive folder picker.
    const folderDraft = group => sidebar.newFolderDraft(official.extensionPath, fixture.folders[0], group);
    const groupedDraft = await folderDraft(draftGroup.id);
    await wait(() => tabs().some((t) => t.input.uri.path === route(groupedDraft)), 'Open the exact grouped conversation');
    assert.equal(sidebar.context.workspaceState.get('workspaceChats.organizer.v1').assignments[groupedDraft], draftGroup.id);
    const state = new DatabaseSync(path.join(fixture.home, 'state_5.sqlite'), { readOnly: true });
    try {
      const draft = state.prepare('SELECT model, reasoning_effort, name, thread_section_id FROM threads WHERE id=?').get(groupedDraft);
      assert.equal(draft.model, shortlist[1]);
      assert.equal(draft.reasoning_effort, 'high');
      assert.equal(draft.name, null);
      assert.equal(draft.thread_section_id, draftGroup.sectionId);
    } finally { state.close(); }
    assert.equal(sidebar.preferences.sectionMoves[groupedDraft], undefined);
    assert.equal(await sidebar.newChat('missing'), undefined);
    pass('A group draft opened in its own native editor with its exact session ID saved to the renamed group');
    const legacyId = fixture.ids[1];
    await setting.update('autoTitleEmoji', false, vscode.ConfigurationTarget.Workspace);
    await client.rename(legacyId, '🌐 New chat');
    const legacyDb = new DatabaseSync(path.join(fixture.home, 'state_5.sqlite'));
    try {
      legacyDb.prepare('UPDATE threads SET originator=?, preview=? WHERE id=?')
        .run('workspace_chats', 'Check the demo router', legacyId);
    } finally { legacyDb.close(); }
    await sidebar.refresh();
    assert.equal((await client.list([fixture.folders[0]], false, legacyId))[0]?.savedName, '🌐 New chat');
    pass('Grouping and refresh leave even legacy saved names untouched');
    const first = await folderDraft();
    const second = await folderDraft();
    assert.ok(first && second && first !== second);
    const opened = tabs().find(t => t.input.uri.path === route(second));
    assert.ok(opened && !opened.isPreview && tabs().some(t => t.input.uri.path === route(first)));
    const opening = 'Could you review the demo toolbar?';
    const previewDb = new DatabaseSync(path.join(fixture.home, 'state_5.sqlite'));
    try { previewDb.prepare('UPDATE threads SET has_user_event=1, preview=? WHERE id=?').run(opening, second); }
    finally { previewDb.close(); }
    await command('refresh');
    await wait(() => sidebar.rows.get(second)?.title === opening, 'Show a temporary first message');
    assert.ok(!(await client.list([fixture.folders[0]], false, second))[0].savedName);
    const title = 'Review the demo toolbar';
    await client.rename(second, title);
    // Seed the same history visibility flag Codex records after the first message.
    const db = new DatabaseSync(path.join(fixture.home, 'state_5.sqlite'));
    try { db.prepare('UPDATE threads SET has_user_event=1, preview=? WHERE id=?').run(title, second); }
    finally { db.close(); }
    await command('refresh');
    await wait(() => sidebar.rows.get(second)?.title === title && sidebar.editorChatId === second, 'Follow the named toolbar conversation');
    assert.ok(sidebar.openIds.has(second));
    assert.equal(sidebar.preferences.assignments[second], undefined);
    const tabEvents = [];
    const observer = vscode.window.tabGroups.onDidChangeTabs(e => tabEvents.push(...e.opened, ...e.closed));
    try {
      await sidebar.sessions.handleAction({ type: 'open', id: second });
      assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab.input.uri.toString(), opened.input.uri.toString());
      assert.equal(tabs().filter(t => t.input.uri.path === route(second)).length, 1);
      assert.ok(!tabEvents.some(t => t.input?.uri?.path === route(second)));
    } finally { observer.dispose(); }
    pass('Two explicit-folder drafts have permanent thread IDs and reuse the original editor after a rename');
    const sampleId = fixture.ids[0];
    await command('open', { id: sampleId });
    await wait(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri?.path === route(sampleId), 'Focus the completed sample');
    const caption = 'Check the sample build';
    await client.rename(sampleId, caption);
    await command('refresh');
    // Use the existing completed fixture to exercise the same native reopen as a newly titled chat.
    sidebar.newTitleTabs.add(sampleId);
    // The refresh command can join a history read started before the rename.
    let target;
    await wait(async () => {
      await sidebar.refreshHistory();
      target = sidebar.titleRefreshTarget();
      return target?.id === sampleId && target.title === caption;
    }, 'The completed sample should offer its new saved caption for tab refresh');
    await sidebar.refreshTabTitle(target);
    await wait(() => tabs().some(t => t.input.uri.path === route(sampleId) && t.label === caption),
      'The native editor should display the new saved title after reopening');
    assert.equal(tabs().filter(t => t.input.uri.path === route(sampleId)).length, 1);
    pass('The packaged extension reopened the completed fixture in a single native editor showing the updated saved caption');
    if (process.platform === 'win32') {
      const held = fixture.ids[1];
      const releaseLocal = await require('./local-writer.cjs').resumeFixtureThread(sidebar.backend().executable, fixture, held);
      const offer = sidebar.offerNativeArchive;
      const offered = [];
      sidebar.offerNativeArchive = async row => { offered.push(row.id); };
      try {
        await command('open', { id: held });
        await wait(() => sidebar.openIds.has(held), 'The idle chat must have an open editor before archiving');
        await sidebar.archive({ id: held }, true);
        assert.equal(sidebar.activity.writer(held), 'present');
        assert.equal(sidebar.openIds.has(held), false);
        assert.equal(sidebar.archiveJobs.has(held), false);
        await sidebar.archive({ id: held }, true);
        assert.deepEqual(offered, [held, held]);
        assert.ok((await sidebar.backend().list([fixture.folders[0]], false, held))[0]);
        assert.ok(await sidebar.queueArchive(await sidebar.member(held, false), sidebar.epoch));
        assert.equal(sidebar.preferences.pendingArchives[held].turn, (await client.lastTurn(held)).turnId);
        await sidebar.refreshHistory();
        assert.ok(sidebar.context.workspaceState.get('workspaceChats.organizer.v1').pendingArchives[held]);
      } finally { sidebar.offerNativeArchive = offer; await releaseLocal(); }
      await sidebar.refreshHistory();
      assert.ok((await sidebar.backend().list([fixture.folders[0]], true, held))[0]);
      assert.equal(sidebar.preferences.pendingArchives[held], undefined);
      await sidebar.archive({ id: held }, false);
      pass('A requested archive survived a locked refresh and succeeded automatically after the actual Codex writer released it');
    }
    // Keep the real first turn running while a provider title replaces the preview.
    // Only the inference endpoint is simulated. The thread, writer and editor are real.
    const { once } = require('node:events');
    let awaitingReply = false;
    const modelServer = require('node:http').createServer((req, res) => {
      req.resume();
      if (req.method !== 'POST' || req.url !== '/v1/responses') { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.flushHeaders();
      awaitingReply = true;
    });
    const configFile = path.join(fixture.home, 'config.toml');
    const config = fs.readFileSync(configFile, 'utf8');
    let releaseTurn;
    try {
      modelServer.listen(0, '127.0.0.1');
      await once(modelServer, 'listening');
      fs.writeFileSync(configFile, 'model_provider="fixture"\n' + config +
        '\n[model_providers.fixture]\nname="Fixture"\nwire_api="responses"\nbase_url="http://127.0.0.1:' +
        modelServer.address().port + '/v1"\n');
      // thread/list defaults to the provider selected when its app server started.
      client.close();
      const fixtureClient = sidebar.backend();
      await setting.update('autoTitleEmoji', true, vscode.ConfigurationTarget.Workspace);
      const id = await folderDraft(draftGroup.id);
      const editor = tabs().find(t => t.input.uri.path === route(id));
      assert.ok(editor);
      releaseTurn = await require('./local-writer.cjs').resumeFixtureThread(fixtureClient.executable,
        { ...fixture, ids: [id] }, id, 'Could you fix the sample crash?');
      await wait(() => awaitingReply, 'The real Codex turn must reach the loopback model');
      await wait(async () => {
        await sidebar.refreshHistory();
        return sidebar.rows.get(id)?.title === 'Could you fix the sample crash?';
      }, 'Show a preview while the model is answering');
      const saved = async () => (await fixtureClient.list([fixture.folders[0]], false, id))[0]?.savedName;
      assert.ok(!(await saved()));
      await fixtureClient.rename(id, 'Fix the sample crash');
      await wait(async () => {
        await sidebar.refreshHistory();
        return sidebar.rows.get(id)?.title === 'Fix the sample crash';
      }, 'Adopt the external title even if an earlier refresh was in progress');
      assert.equal(sidebar.sessions.sidebarEmoji(sidebar.rows.get(id)), '🐛');
      assert.equal(await saved(), 'Fix the sample crash');
      assert.ok(tabs().includes(editor));
      assert.equal(sidebar.preferences.assignments[id], draftGroup.id);
      pass('A grouped chat adopted an external title during a running turn and kept its editor and group');
    } finally {
      try { await releaseTurn?.(); }
      finally {
        fs.writeFileSync(configFile, config);
        modelServer.closeAllConnections();
        modelServer.close();
      }
    }
    await require('./orchestrator.cjs').begin(vscode, candidate, sidebar.context, fixture);
    pass('The packaged extension started the bundled dashboard using this VS Code runtime');
    report.passed = true;
    save();
  } catch (e) {
    report.error = String(e?.stack || e);
    save();
    throw e;
  }
};
