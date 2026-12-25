'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { Codex } = require('../src/rpc');
const { listSections } = require('../src/sections');

exports.run = async () => {
  const fixture = JSON.parse(fs.readFileSync(process.env.WORKSPACE_CHATS_TEST_FIXTURE));
  const phase = process.env.WORKSPACE_CHATS_MIGRATION;
  const report = { passed: false, checks: [] };
  const expectedFile = path.join(fixture.dir, 'expected-group.json');
  const id = fixture.ids[0];
  const name = 'Chats | project | Design reviews';
  let client;
  try {
    assert.equal(process.env.CODEX_HOME, path.join(fixture.dir, 'codex-home'));
    client = new Codex(fixture.official, '0.20.0');
    await client.ready;
    if (phase === 'migration-seed') {
      const legacy = await vscode.extensions.getExtension('local-workspace-tools.workspace-chats').activate();
      const { section } = await client.request('threadSection/create', { name });
      await client.request('thread/section/move', { threadId: id, sectionId: section.id });
      const group = { id: 'design', label: 'Design reviews', sectionId: section.id, sectionName: name };
      await legacy.update('workspaceChats.organizer.v1', { groups: [group], assignments: { [id]: group.id }, pins: [id] });
      await legacy.update('workspaceChats.lastViewedChat', id);
      const other = await client.request('threadSection/create', { name: 'Chats | Other | Active' });
      await client.request('thread/section/move', { threadId: fixture.ids[2], sectionId: other.section.id });
      await client.request('threadSection/create', { name: 'Personal notes' });
      const sectionIds = [...(await listSections(client)).keys()].sort();
      await client.request('threadSection/create', { name: 'Chats | Other | Old group' });
      await client.request('threadSection/create', { name: 'Chats | project | Retired' });
      fs.writeFileSync(expectedFile, JSON.stringify({ group, sectionIds }));
      report.checks.push('Seeded a legacy VS Code memento linked to a real disposable Codex section');
    } else {
      const { group, sectionIds } = JSON.parse(fs.readFileSync(expectedFile));
      const ext = vscode.extensions.getExtension('madorsky-net.workspace-chats');
      await ext.activate();
      let sidebar;
      const entry = require(path.join(ext.extensionPath, 'src/extension.js'));
      const models = Object.values(require.cache).filter(m => m.exports?.Sidebar && m.filename.toLowerCase() ===
        path.join(ext.extensionPath, 'src/extension.js').toLowerCase());
      for (const model of new Set([entry.Sidebar, ...models.map(m => m.exports.Sidebar)])) {
        const original = model.prototype.refresh;
        model.prototype.refresh = function (...args) { sidebar = this; return original.apply(this, args); };
      }
      await vscode.commands.executeCommand('workspaceChats.sessions.focus');
      await vscode.commands.executeCommand('workspaceChats.refresh');
      assert.deepEqual(sidebar.preferences.groups, [group]);
      assert.deepEqual(sidebar.preferences.pins, [id]);
      assert.equal(sidebar.context.workspaceState.get('workspaceChats.lastViewedChat'), id);
      assert.equal(sidebar.sectionsEnabled(), true);
      await sidebar.syncGroups();
      const node = sidebar.tree.getChildren().find(n => n.id === group.id);
      assert.ok(node);
      assert.deepEqual(sidebar.tree.getChildren(node).map(n => n.id), [id]);
      assert.equal((await client.list([fixture.folders[0]], false, id))[0].sectionId, group.sectionId);
      assert.deepEqual([...(await listSections(client)).keys()].sort(), sectionIds);
      assert.ok((await client.list([fixture.folders[1]]))[0].sectionId);
      const later = await client.request('threadSection/create', { name: 'Chats | project | Added later' });
      await sidebar.syncGroups();
      assert.ok((await listSections(client)).has(later.section.id));
      report.checks.push('Upgrade removed only old empty sections once and preserved other projects and later sections');
      report.checks.push('Migrated group, membership, pin and last chat survived the publisher change');
      await sidebar.groupName(group.id, 'Review queue');
      assert.equal((await listSections(client)).get(group.sectionId).name, 'Chats | project | Review queue');
      report.checks.push('Renaming the migrated group updated the same native section');
    }
    report.passed = true;
  } catch (error) {
    report.error = String(error.stack || error);
    throw error;
  } finally {
    client?.close();
    fs.writeFileSync(path.join(fixture.dir, phase + '-result.json'), JSON.stringify(report, null, 2));
  }
};
