'use strict';

const vscode = require('vscode');
const { sessionStatus, sortChats, validId, compactTokens } = require('./catalog');

const editorType = 'chatgpt.conversationEditor';
function sessionUri(id) {
  if (!validId(id)) throw new Error('Invalid Codex session ID.');
  return vscode.Uri.from({ scheme: 'openai-codex', authority: 'route', path: '/local/' + id });
}
function openEditor(uri, column = vscode.ViewColumn.Active) {
  const existing = vscode.window.tabGroups.all.find((group) => group.tabs.some((tab) =>
    tab.input?.viewType === editorType && tab.input.uri?.toString() === uri.toString()));
  return vscode.commands.executeCommand('vscode.openWith', uri, editorType,
    { viewColumn: existing?.viewColumn ?? column, preview: false, preserveFocus: false });
}
function tabChatId(tab) {
  const uri = tab?.input?.uri;
  if (tab?.input?.viewType !== editorType || uri?.scheme !== 'openai-codex' || uri.authority !== 'route') return;
  const id = uri.path.match(/^\/local\/([^/]+)$/)?.[1];
  return validId(id) ? id : undefined;
}
function openChatIds(groups) {
  return new Set(groups.flatMap((group) => group.tabs.map(tabChatId)).filter(Boolean));
}
function activeChat(requireWindowFocus = true) {
  if (!requireWindowFocus || vscode.window.state.focused) return tabChatId(vscode.window.tabGroups.activeTabGroup.activeTab);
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
  if (p.groups.length) output.push({ kind: 'group', id: ':ungrouped', label: 'Ungrouped', count: ungrouped.length });
  else output.push(...sortChats(ungrouped, p).map((row) => ({ kind: 'chat', id: row.id })));
  if (p.archived) output.push({ kind: 'group', id: ':archived', label: 'Archived', count: rows.filter((r) => r.archived).length });
  if (model.chatNotice) output.unshift({ kind: 'notice', label: model.chatNotice });
  return output;
}

class ChatTree {
  constructor(model) {
    this.model = model;
    this.event = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.event.event;
  }
  getChildren(parent) { return treeNodes(this.model, parent); }

  getTreeItem(node, rows = this.model.rows) {
    if (node.kind === 'notice') {
      const item = new vscode.TreeItem(node.label);
      item.id = 'chat-notice';
      item.iconPath = new vscode.ThemeIcon('info');
      item.tooltip = node.label;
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
    const row = rows.get(node.id);
    if (!row) return new vscode.TreeItem('Chat list changed');
    if (row.provider === 'Claude') {
      const item = new vscode.TreeItem(row.title);
      const mins = Math.max(0, Math.floor((Date.now() / 1000 - row.updated) / 60));
      const age = mins < 1 ? 'now' : mins < 60 ? mins + 'm' : mins < 1440 ? Math.floor(mins / 60) + 'h' : Math.floor(mins / 1440) + 'd';
      item.description = (row.tokens == null ? '—' : compactTokens.format(row.tokens)) + ' · ' + age;
      item.tooltip = row.title + '\nResume in the Claude Code terminal';
      item.iconPath = this.model.icons.closed;
      return item;
    }
    const open = this.model.openIds.has(row.id);
    const status = sessionStatus(row, open);
    const pinned = this.model.preferences.pins.includes(row.id);
    const item = new vscode.TreeItem(row.title);
    item.id = 'chat/' + row.id;
    item.contextValue = row.archived ? 'archivedChat' : pinned ? 'pinnedChat' : 'chat';
    const minutes = Math.max(0, Math.floor((Date.now() / 1000 - row.updated) / 60));
    const age = minutes < 1 ? 'now' : minutes < 60 ? minutes + 'm' : minutes < 1440 ? Math.floor(minutes / 60) + 'h' : Math.floor(minutes / 1440) + 'd';
    const attention = status.mark !== 'open' && status.mark !== 'closed';
    const tokenLabel = row.tokens == null ? '—' : compactTokens.format(row.tokens);
    const tokenDetail = row.tokens == null ? 'No token total recorded' : tokenLabel + ' total tokens used by this chat';
    item.description = [tokenLabel, row.updated && age].filter(Boolean).join(' · ');
    const summary = [pinned && 'Pinned', attention && status.label, status.location].filter(Boolean).join(' · ');
    item.tooltip = [row.title, summary, tokenDetail, status.detail, row.cwd, row.updated ? 'Last activity: ' + new Date(row.updated * 1000).toLocaleString() : ''].filter(Boolean).join('\n');
    item.accessibilityInformation = { label: [row.title, summary, tokenDetail, status.detail].join(', ') };
    item.iconPath = this.model.icons[status.mark];
    if (!row.archived) item.command = { command: 'workspaceChats.open', title: 'Open Chat in Editor', arguments: [node] };
    return item;
  }
  dispose() { this.event.dispose(); }
}

module.exports = { ChatTree, treeNodes, activeChat, tabChatId, openChatIds, openEditor, sessionUri, editorType };
