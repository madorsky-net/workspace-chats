'use strict';

const crypto = require('node:crypto');
const vscode = require('vscode');
const { states, sortChats, validId } = require('./catalog');

const editorType = 'chatgpt.conversationEditor';
function sessionUri(id) {
  if (!validId(id)) throw new Error('Invalid Codex session ID.');
  return vscode.Uri.from({ scheme: 'openai-codex', authority: 'route', path: '/local/' + id });
}
function newUri() {
  // Codex registers a single new-panel route. A distinct query keeps two
  // consecutive blank drafts in separate, non-preview editor tabs.
  return vscode.Uri.from({ scheme: 'openai-codex', authority: 'route', path: '/extension/panel/new', query: 'draft=' + crypto.randomUUID() });
}
function openEditor(uri) {
  const existing = vscode.window.tabGroups.all.find((group) => group.tabs.some((tab) =>
    tab.input?.viewType === editorType && tab.input.uri?.toString() === uri.toString()));
  return vscode.commands.executeCommand('vscode.openWith', uri, editorType,
    { viewColumn: existing?.viewColumn ?? vscode.ViewColumn.Active, preview: false, preserveFocus: false });
}
function activeChat() {
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
  const uri = tab?.input?.uri;
  if (!vscode.window.state.focused || tab?.input?.viewType !== editorType || uri?.scheme !== 'openai-codex' || uri.authority !== 'route') return;
  const id = uri.path.match(/^\/local\/([^/]+)$/)?.[1];
  return validId(id) ? id : undefined;
}

function treeNodes(model, parent) {
  const p = model.preferences;
  const rows = [...model.rows.values()];
  if (parent?.kind === 'group') {
    const members = rows.filter((row) => parent.id === ':archived' ? row.archived :
      !row.archived && (parent.id === ':ungrouped' ? !p.groups.some((g) => g.id === p.assignments[row.id]) :
        p.assignments[row.id] === parent.id));
    return sortChats(members, p).map((row) => ({ kind: 'chat', id: row.id }));
  }
  if (parent) return [];
  const active = rows.filter((row) => !row.archived);
  const output = p.groups.map((g) => ({ kind: 'group', id: g.id, label: g.label,
    count: active.filter((r) => p.assignments[r.id] === g.id).length }));
  const ungrouped = active.filter((row) => !p.groups.some((g) => g.id === p.assignments[row.id]));
  if (p.groups.length && ungrouped.length) output.push({ kind: 'group', id: ':ungrouped', label: 'Ungrouped', count: ungrouped.length });
  else output.push(...sortChats(ungrouped, p).map((row) => ({ kind: 'chat', id: row.id })));
  if (p.archived) output.push({ kind: 'group', id: ':archived', label: 'Archived', count: rows.filter((r) => r.archived).length });
  return output;
}

class ChatTree {
  constructor(model, usage) {
    this.model = model;
    this.usage = usage;
    this.event = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.event.event;
  }
  getChildren(parent) { return this.usage ? (parent ? [] : this.model.usageRows) : treeNodes(this.model, parent); }
  getTreeItem(node) {
    if (this.usage) {
      const item = new vscode.TreeItem(node.label);
      item.description = node.detail;
      item.tooltip = [node.label, node.detail, this.model.usageUpdated && 'Updated ' + this.model.usageUpdated.toLocaleTimeString()].filter(Boolean).join('\n');
      item.iconPath = new vscode.ThemeIcon(node.percent === undefined ? 'info' : 'dashboard');
      return item;
    }
    if (node.kind === 'group') {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);
      item.id = 'group/' + node.id;
      item.contextValue = node.id.startsWith(':') ? 'systemGroup' : 'customGroup';
      item.iconPath = new vscode.ThemeIcon(node.id === ':archived' ? 'archive' : 'folder');
      item.description = String(node.count);
      return item;
    }
    const row = this.model.rows.get(node.id);
    if (!row) return new vscode.TreeItem('Chat list changed');
    const [status, icon, color] = states[row.display];
    const pinned = this.model.preferences.pins.includes(row.id);
    const label = row.display === 'question' && row.receipt?.firstUnread?.type === 'turn' ? status + ' · unseen result' : status;
    const item = new vscode.TreeItem(row.title);
    item.id = 'chat/' + row.id;
    item.contextValue = row.archived ? 'archivedChat' : pinned ? 'pinnedChat' : 'chat';
    item.description = (pinned ? 'Pinned · ' : '') + label;
    item.tooltip = [row.title, label, row.cwd, row.updated ? new Date(row.updated * 1000).toLocaleString() : ''].filter(Boolean).join('\n');
    item.accessibilityInformation = { label: row.title + ', ' + item.description };
    item.iconPath = new vscode.ThemeIcon(icon, new vscode.ThemeColor(color));
    if (!row.archived) item.command = { command: 'workspaceChats.open', title: 'Open Chat in Editor', arguments: [node] };
    return item;
  }
  dispose() { this.event.dispose(); }
}

module.exports = { ChatTree, treeNodes, activeChat, openEditor, newUri, sessionUri, editorType };
