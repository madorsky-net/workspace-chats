'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const vscode = require('vscode');

const phase = process.env.WORKSPACE_CHATS_STARTUP;
const command = vscode.commands.executeCommand;
const groups = vscode.window.tabGroups;
const route = tab => tab?.input?.uri?.path;
const snapshot = () => groups.all.flatMap(group => group.tabs.map(tab => ({
  column: group.viewColumn, path: route(tab), title: tab.label, selected: tab === groups.activeTabGroup.activeTab,
})));

async function check(fixture, context) {
  const candidate = vscode.extensions.getExtension('madorsky-net.workspace-chats');
  assert.equal(path.relative(path.join(fixture.dir, 'extensions'), path.dirname(candidate.extensionPath)), '');
  assert.equal(process.env.CODEX_HOME, fixture.home);
  const saved = path.join(fixture.dir, 'layout.json');
  const routes = fixture.ids.map(id => '/local/' + id);
  const changes = [];
  const listener = groups.onDidChangeTabs(event => {
    for (const tab of [...event.closed, ...event.opened]) if (routes.includes(route(tab))) changes.push(route(tab));
  });
  try {
    await candidate.activate();
    if (phase === 'startup-seed') {
      await command('workbench.view.explorer');
      await command('workspaceChats.sessions.focus');
      await command('workspaceChats.refresh');
      for (const id of fixture.ids) await command('workspaceChats.open', { id });
      await delay(5000);
      const layout = snapshot();
      assert.equal(layout.length, 4);
      assert.deepEqual(layout.map(t => t.path), routes);
      assert.ok(layout[3].selected);
      for (const [i, tab] of layout.entries()) assert.ok(tab.title && !tab.title.includes(fixture.ids[i]), tab.title);
      fs.writeFileSync(saved, JSON.stringify(layout));
      return 'Saved four named native editors';
    }
    const expected = JSON.parse(fs.readFileSync(saved));
    // Do not select background tabs before Codex has had time to report panel timeouts.
    await delay(65000);
    const log = vscode.Uri.joinPath(context.logUri, '..', 'openai.chatgpt', 'Codex.log').fsPath;
    const timeouts = fs.existsSync(log)
      ? fs.readFileSync(log, 'utf8').split('\n').filter(line => line.includes('reason=renderer_ready_timeout') && line.includes('role=panel')).length
      : 0;
    assert.deepEqual(changes, [], 'No restored editor should close or reopen');
    assert.deepEqual(snapshot(), expected, 'Preserve titles, groups, order and selection');
    for (const [i, tab] of expected.entries()) {
      await command('workbench.action.openEditorAtIndex' + (i + 1));
      await delay(1000);
      assert.equal(route(groups.activeTabGroup.activeTab), tab.path);
      assert.equal(groups.activeTabGroup.activeTab.label, tab.title);
    }
    return { restored: expected.length, seconds: 65, nativePanelTimeoutsObserved: timeouts };
  } finally { listener.dispose(); }
}

exports.activate = context => {
  if (!phase) return;
  const fixture = JSON.parse(fs.readFileSync(process.env.WORKSPACE_CHATS_TEST_FIXTURE));
  const save = report => fs.writeFileSync(path.join(fixture.dir, phase + '-result.json'), JSON.stringify(report));
  check(fixture, context).then(result => save({ passed: true, result }), error => save({ passed: false, error: error.stack }))
    .finally(() => command('workbench.action.quit'));
};
