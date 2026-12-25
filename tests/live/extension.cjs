'use strict';

// Loaded only in the opt-in disposable VS Code window. Exercise the packaged commands.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vscode = require('vscode');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const run = process.env.WORKSPACE_CHATS_LIVE;
const signal = (name, value = true) => fs.writeFileSync(path.join(run, name), JSON.stringify(value));
const exists = name => fs.existsSync(path.join(run, name));

exports.activate = async () => {
  if (!run) return;
  const project = path.join(run, 'project');
  const command = (name, ...args) => vscode.commands.executeCommand(name, ...args);
  try {
    const folders = vscode.workspace.workspaceFolders;
    assert.equal(folders?.length, 1);
    assert.equal(path.relative(project, folders[0].uri.fsPath), '');
    assert.equal(fs.readdirSync(project).length, 0);
    const get = id => vscode.extensions.getExtension(id);
    const wc = get('madorsky-net.workspace-chats'), codex = get('openai.chatgpt'), claude = get('anthropic.claude-code');
    assert.ok(wc && codex && claude, 'Both providers and the VSIX must be installed');
    assert.equal(path.relative(path.join(run, 'extensions'), path.dirname(wc.extensionPath)), '');
    assert.equal(vscode.workspace.getConfiguration('workspaceChats').get('syncWorkspaceGroups'), false);
    signal('versions', [wc, codex, claude].map(e => e.id + '@' + e.packageJSON.version));
    await wc.activate();
    // As in host.cjs, observe the registered model, including on case-insensitive filesystems.
    let model;
    for (const mod of Object.values(require.cache)) {
      if (path.relative(path.join(wc.extensionPath, 'src/extension.js'), mod.filename)) continue;
      const prototype = mod.exports.Sidebar.prototype;
      const refresh = prototype.refresh;
      prototype.refresh = function (...args) { model = this; return refresh.apply(this, args); };
    }
    await command('workbench.view.explorer');
    await command('workspaceChats.sessions.focus');
    await command('workspaceChats.refresh');
    assert.ok(model && !model.rows.size && !model.sessions.claudeRows.size, 'Use a new empty test workspace');
    const grouped = exists('grouped');
    if (grouped) await model.groupName(undefined, 'Test group');
    const group = model.preferences.groups[0]?.id;
    if (grouped) assert.ok(group);
    if (grouped) await model.sessions.handleAction({ type: 'newGroupChat', id: group });
    else await command('workspaceChats.new');
    signal('ready');
    let opened = false, checked = false;
    for (let i = 0; i < 420 && !exists('done'); i++) {
      if (!opened && exists('claude')) {
        opened = true;
        await model.sessions.handleAction({ type: 'toolbar', command: 'newClaude' });
      }
      await model.refreshHistory();
      if (opened) await model.sessions.refreshClaude(true);
      if (!checked && exists('reselect')) {
        checked = true;
        const original = vscode.window.tabGroups.activeTabGroup.activeTab;
        const [thread] = model.rows.values();
        await command('workspaceChats.open', { id: thread.id });
        assert.ok(vscode.window.tabGroups.activeTabGroup.activeTab === original, 'Selecting the chat opened another editor');
        signal('reused');
      }
      const rows = [...model.rows.values(), ...model.sessions.claudeRows.values()];
      const result = rows.map(r => {
        assert.equal(path.relative(project, r.cwd), '');
        return { provider: r.provider || 'Codex', name: r.savedName || (r.named ? r.title : null),
          title: r.title, icon: model.sessions.sidebarEmoji(r), state: r.observation?.status || r.display, custom: !!r.custom,
          grouped: !!group && model.preferences.assignments[r.id] === group, linked: model.openIds.has(r.id) };
      });
      signal('report', result);
      await pause(1200);
    }
  } catch (error) {
    signal('failure', error.message.slice(0, 180));
  } finally {
    await command('workbench.action.closeWindow');
  }
};
