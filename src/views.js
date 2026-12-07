'use strict';

const crypto = require('node:crypto');
const vscode = require('vscode');
const { states, sortChats, validId, resetCountdown } = require('./catalog');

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
  if (p.groups.length) output.push({ kind: 'group', id: ':ungrouped', label: 'Ungrouped', count: ungrouped.length });
  else output.push(...sortChats(ungrouped, p).map((row) => ({ kind: 'chat', id: row.id })));
  if (p.archived) output.push({ kind: 'group', id: ':archived', label: 'Archived', count: rows.filter((r) => r.archived).length });
  return output;
}

class ChatTree {
  constructor(model) {
    this.model = model;
    this.mime = 'application/vnd.code.tree.workspacechats.sessions';
    this.dragMimeTypes = [this.mime];
    this.dropMimeTypes = [this.mime];
    this.event = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.event.event;
  }
  getChildren(parent) { return treeNodes(this.model, parent); }

  handleDrag(nodes, transfer) {
    const ids = nodes.filter((n) => n.kind === 'chat' && this.model.rows.get(n.id)?.archived === false).map((n) => n.id);
    if (ids.length) transfer.set(this.mime, new vscode.DataTransferItem(ids));
  }

  async handleDrop(target, transfer, token) {
    const ids = transfer.get(this.mime)?.value;
    if (!Array.isArray(ids) || token.isCancellationRequested) return;
    let group = target?.id;
    if (target?.kind === 'chat') {
      if (this.model.rows.get(target.id)?.archived !== false) return;
      group = this.model.preferences.assignments[target.id];
    }
    await this.model.assignChats(ids, group ?? ':ungrouped');
  }

  getTreeItem(node) {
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
    const minutes = Math.max(0, Math.floor((Date.now() / 1000 - row.updated) / 60));
    const age = minutes < 1 ? 'now' : minutes < 60 ? minutes + 'm' : minutes < 1440 ? Math.floor(minutes / 60) + 'h' : Math.floor(minutes / 1440) + 'd';
    item.description = [pinned && 'Pinned', label, row.updated && age].filter(Boolean).join(' · ');
    item.tooltip = [row.title, label, row.cwd, row.updated ? new Date(row.updated * 1000).toLocaleString() : ''].filter(Boolean).join('\n');
    item.accessibilityInformation = { label: row.title + ', ' + item.description };
    item.iconPath = new vscode.ThemeIcon(icon, new vscode.ThemeColor(color));
    if (!row.archived) item.command = { command: 'workspaceChats.open', title: 'Open Chat in Editor', arguments: [node] };
    return item;
  }
  dispose() { this.event.dispose(); }
}

// Only fixed markup and escaped labels are rendered. The footer has no scripts or local resource access.
function usageHtml(rows, now = Date.now()) {
  const escape = (v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const content = rows.map((row) => {
    if (row.percent === undefined) return '<p>' + escape([row.label, row.detail].filter(Boolean).join(' · ')) + '</p>';
    const reset = row.resetAt ? new Date(row.resetAt).toLocaleString() : '';
    const label = escape(row.label);
    return '<div class="row"><span>' + label + '</span><progress aria-label="' + label + ' used" max="100" value="' + row.percent + '"></progress><span>' + row.percent +
      '%</span><span class="time" title="' + escape(reset && 'Resets ' + reset) + '">' + (reset ? resetCountdown(row.resetAt, now) : '') + '</span></div>';
  }).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
    body{margin:0;padding:4px 12px;color:var(--vscode-foreground);font:var(--vscode-font-size) var(--vscode-font-family)}
    .row{display:grid;grid-template-columns:auto minmax(12px,1fr) auto auto;gap:8px;align-items:center;min-height:23px;font-variant-numeric:tabular-nums}
    progress{width:100%;height:4px;appearance:none} progress::-webkit-progress-bar{background:var(--vscode-scrollbarSlider-background);border-radius:3px}
    progress::-webkit-progress-value{background:var(--vscode-progressBar-background);border-radius:3px}.time,p{color:var(--vscode-descriptionForeground)}
    @media(forced-colors:active){progress{appearance:auto}}
    </style></head><body>${content}</body></html>`;
}

module.exports = { usageHtml, ChatTree, treeNodes, activeChat, openEditor, newUri, sessionUri, editorType };
