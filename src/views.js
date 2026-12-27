'use strict';

const vscode = require('vscode');
const { sessionStatus, sortChats, validId, compactTokens } = require('./catalog');

const { chatHover } = require('./chatHover');

const editorType = 'chatgpt.conversationEditor';
// A native new-chat editor keeps its original route even after the first turn.
// Only remember a match for the lifetime of that particular editor tab.
const nativeChats = new WeakMap();
function bindNativeChat(tab, id) { nativeChats.set(tab, id); }
function sessionUri(id) {
  if (!validId(id)) throw new Error('Invalid Codex session ID.');
  return vscode.Uri.from({ scheme: 'openai-codex', authority: 'route', path: '/local/' + id });
}
function openEditor(uri, column = vscode.ViewColumn.Active) {
  const id = uri.path.match(/^\/local\/([^/]+)$/)?.[1];
  const native = id && vscode.window.tabGroups.all.flatMap(g => g.tabs).find(t => nativeChats.get(t) === id);
  if (native) {
    uri = native.input.uri;
    column = native.group.viewColumn;
  }
  const existing = vscode.window.tabGroups.all.find((group) => group.tabs.some((tab) =>
    tab.input?.viewType === editorType && tab.input.uri?.toString() === uri.toString()));
  return vscode.commands.executeCommand('vscode.openWith', uri, editorType,
    { viewColumn: existing?.viewColumn ?? column, preview: false, preserveFocus: false });
}
function tabChatId(tab) {
  if (nativeChats.has(tab)) return nativeChats.get(tab);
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
  if (p.groups.length || ungrouped.length) output.push({ kind: 'group', id: ':ungrouped', label: 'Ungrouped', count: ungrouped.length });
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
    const open = row.open || this.model.openIds.has(row.id);
    const status = sessionStatus(row, open);
    if (row.provider === 'Claude') {
      status.detail = row.nativeArchived ? 'Archived in Claude Code. Restoring here only changes Workspace Chats.' :
        row.panelOnly ? 'Open in Claude Code. Local transcript unavailable.' :
        row.archiveStep === 'waiting' ? 'Archived in Workspace Chats. Waiting in “Archived (Claude)” in Claude Code.' :
        row.archiveStep ? 'Archived in Workspace Chats only. Not archived in Claude Code.' :
        row.archived ? 'Archived in Workspace Chats' :
        status.detail.replace('Codex', 'Claude Code');
    }
    const pinned = this.model.preferences.pins.includes(row.id);
    const item = new vscode.TreeItem(row.title);
    item.id = 'chat/' + row.id;
    item.contextValue = row.archived ? 'archivedChat' : pinned ? 'pinnedChat' : 'chat';
    const minutes = Math.max(0, Math.floor((Date.now() / 1000 - row.updated) / 60));
    const age = minutes < 1 ? 'now' : minutes < 60 ? minutes + 'm' : minutes < 1440 ? Math.floor(minutes / 60) + 'h' : Math.floor(minutes / 1440) + 'd';
    const attention = status.mark !== 'open' && status.mark !== 'closed';
    const tokenLabel = row.tokens == null ? '—' : compactTokens.format(row.tokens);
    const tokenDetail = row.tokens == null ? 'No token total recorded' : tokenLabel + ' total tokens used by this chat';
    const currency = vscode.workspace.getConfiguration('workspaceChats').get('apiCostCurrency');
    const hover = chatHover(row, currency, this.model.rates);
    item.description = [tokenLabel, hover.price, row.updated && age].filter(Boolean).join(' · ');
    const summary = [pinned && 'Pinned', attention && status.label, status.location].filter(Boolean).join(' · ');
    const workspace = row.cwd && 'Workspace: ' + row.cwd;
    const updated = row.updated ? 'Last activity: ' + new Date(row.updated * 1000).toLocaleString() : '';
    item.tooltip = [row.title, summary, tokenDetail, status.detail, workspace, updated].filter(Boolean).join('\n');
    if (hover.html) item.chatHover = { title: row.title, summary, html: hover.html,
      footer: [status.detail, workspace, updated].filter(Boolean).join('\n') };
    item.accessibilityInformation = { label: [row.title, summary, tokenDetail, hover.text, status.detail].filter(Boolean).join(', ') };
    item.iconPath = this.model.icons[status.mark];
    if (!row.archived && row.provider !== 'Claude') item.command = { command: 'workspaceChats.open', title: 'Open Chat in Editor', arguments: [node] };
    return item;
  }
  dispose() { this.event.dispose(); }
}

module.exports = { ChatTree, treeNodes, activeChat, tabChatId, bindNativeChat, openChatIds, openEditor, sessionUri, editorType };
