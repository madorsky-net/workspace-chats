'use strict';

const vscode = require('vscode');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');

exports.run = async () => {
  const dir = path.dirname(process.env.CODEX_HOME);
  const fixture = JSON.parse(fs.readFileSync(path.join(dir, 'fixture.json'), 'utf8'));
  const report = {};
  try {
    const progress = path.join(dir, 'cold-progress.json');
    fs.writeFileSync(progress, JSON.stringify({ stage: 'activating' }));
    const extension = vscode.extensions.getExtension('madorsky-net.workspace-chats');
    await extension.activate();
    const { pathKey } = require(path.join(extension.extensionPath, 'src/catalog.js'));
    assert.ok(vscode.workspace.workspaceFolders?.length, 'No workspace folder opened');
    assert.equal(pathKey(vscode.workspace.workspaceFolders[0].uri.fsPath), pathKey(fixture.folders[1]));
    assert.equal(pathKey(require('node:os').homedir()), pathKey(process.env.WORKSPACE_CHATS_TEST_HOME));
    assert.equal(vscode.workspace.getConfiguration('workspaceChats').inspect('enableLocalBridge').globalValue, true);
    assert.equal(pathKey(extension.extensionPath), pathKey(path.join(dir, 'extensions', path.basename(extension.extensionPath))));
    const { bridgeTarget } = require(path.join(extension.extensionPath, 'src/bridge.js'));
    fs.writeFileSync(progress, JSON.stringify({ stage: 'waiting for tab', trusted: vscode.workspace.isTrusted,
      correctTarget: pathKey(bridgeTarget(vscode)) === pathKey(fixture.folders[1]) }));
    const expected = fixture.ids[2];
    for (let i = 0; i < 240; i++) {
      const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      if (input?.viewType === 'chatgpt.conversationEditor' && input.uri.path.endsWith(expected)) {
        report.id = expected;
        report.focused = vscode.window.state.focused;
        break;
      }
      await pause(100);
    }
    assert.equal(report.id, expected, 'The requested conversation must be the active editor.');
  } catch (err) { report.error = err.stack; }
  fs.writeFileSync(path.join(dir, 'cold-result.json'), JSON.stringify(report));
  for (let i = 0; i < 300 && !fs.existsSync(path.join(dir, 'cold-finish')); i++) await pause(100);
};
