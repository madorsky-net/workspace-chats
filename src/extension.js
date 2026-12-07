'use strict';

const vscode = require('vscode');
const { randomUUID } = require('node:crypto');
const { Codex } = require('./rpc');
const { Activity } = require('./activity');
const { validId, plain, displayState, usageRows, states, sortChats } = require('./catalog');
const { editorType, usageHtml, ChatTree, openEditor, activeChat, newUri, sessionUri } = require('./views');

const stateKey = 'workspaceChats.organizer.v1';
const defaults = () => ({ groups: [], assignments: {}, pins: [], sort: 'updated', archived: false, seen: {} });

function workspaceScope() {
  const folders = vscode.workspace.workspaceFolders || [];
  if (!vscode.workspace.isTrusted) return { folders: [], message: 'Trust this workspace to browse its chats.' };
  if (!folders.length) return { folders: [], message: 'Open a folder to see its Codex chats.' };
  const wsl = process.platform === 'win32' && vscode.workspace.getConfiguration('chatgpt').get('runCodexInWindowsSubsystemForLinux');
  if (vscode.env.remoteName || wsl || folders.some((f) => f.uri.scheme !== 'file')) {
    return { folders: [], message: 'Workspace Chats supports local VS Code folders with local Codex.' };
  }
  return { folders: folders.map((f) => f.uri.fsPath) };
}

class Sidebar {
  constructor(context) {
    this.context = context;
    this.preferences = Object.assign(defaults(), context.workspaceState.get(stateKey));
    this.tree = new ChatTree(this);
    this.rows = new Map();
    this.epoch = 0;
    this.activity = new Activity();
    this.fallback = new Map();
    this.usageRows = [];
    this.reading = new Set();
    this.sessions = vscode.window.createTreeView('workspaceChats.sessions', {
      treeDataProvider: this.tree, dragAndDropController: this.tree, canSelectMany: true,
    });
    this.usageProvider = vscode.window.registerWebviewViewProvider('workspaceChats.usage', {
      resolveWebviewView: (view) => {
        this.usageView = view;
        view.webview.options = { enableScripts: false, localResourceRoots: [] };
        view.onDidDispose(() => { if (this.usageView === view) this.usageView = undefined; });
        view.onDidChangeVisibility(() => { if (view.visible) { this.renderUsage(); void this.refresh(); } });
        this.renderUsage();
        void this.refresh();
      },
    });
    const refreshVisible = () => { if (this.visible()) void this.refresh(); };
    const syncTab = () => { void this.recordActive(); };
    this.disposables = [
      this.sessions.onDidChangeVisibility(refreshVisible),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.changeScope()),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.changeScope()),
      vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('chatgpt.runCodexInWindowsSubsystemForLinux')) this.changeScope(); }),
      vscode.window.tabGroups.onDidChangeTabs(syncTab), vscode.window.tabGroups.onDidChangeTabGroups(syncTab),
      vscode.window.onDidChangeWindowState((s) => { if (s.focused) { syncTab(); refreshVisible(); } }),
    ];
    this.poll = setInterval(refreshVisible, 7000);
    this.changeScope();
  }

  visible() { return this.sessions.visible || this.usageView?.visible; }

  changeScope() {
    this.epoch++;
    this.client?.close();
    this.client = undefined;
    this.activity.close();
    this.fallback.clear();
    this.rows.clear();
    this.reading.clear();
    this.inFlight = undefined;
    this.usageFlight = undefined;
    this.usageUpdated = undefined;
    this.nextUsage = 0;
    this.scope = workspaceScope();
    this.usageRows = [{ label: this.scope.message || 'Loading account usage…' }];
    this.sessions.message = this.scope.message || 'Loading workspace chats…';
    this.sessions.description = undefined;
    this.renderUsage();
    this.tree.event.fire();
    if (this.visible()) void this.refresh();
  }

  backend() {
    if (this.client && !this.client.closed) return this.client;
    const official = vscode.extensions.getExtension('openai.chatgpt');
    if (!official) throw new Error('The official OpenAI Codex extension is required.');
    const client = new Codex(official.extensionPath, this.context.extension.packageJSON.version);
    const epoch = this.epoch;
    client.on('status', (id, status) => {
      if (epoch !== this.epoch || this.client !== client) return;
      const row = this.rows.get(id);
      if (row && status?.type) {
        row.status = status.type;
        row.flags = status.activeFlags || [];
        row.display = displayState(row, row.observation, this.preferences.seen[id]);
        this.tree.event.fire();
      }
    });
    client.on('limits', (result) => { if (epoch === this.epoch && this.client === client) this.applyUsage(result); });
    this.client = client;
    return client;
  }

  applyUsage(result) {
    const entries = usageRows(result);
    this.usageRows = entries.length ? entries : [{ label: 'No usage window reported by Codex' }];
    this.usageUpdated = new Date();
    this.renderUsage();
  }

  renderUsage() {
    if (!this.usageView?.visible) return;
    const html = usageHtml(this.usageRows);
    if (this.usageView.webview.html !== html) this.usageView.webview.html = html;
  }

  refreshUsage(force) {
    if (this.usageFlight || !force && Date.now() < this.nextUsage) return this.usageFlight;
    const epoch = this.epoch;
    this.nextUsage = Date.now() + 90000;
    const task = (async () => {
      try {
        const data = await this.backend().usage();
        if (epoch === this.epoch) this.applyUsage(data);
      } catch {
        if (epoch !== this.epoch) return;
        this.usageRows = [{ label: 'Usage unavailable', detail: 'Check Codex sign-in or refresh' }];
        this.usageUpdated = undefined;
        this.renderUsage();
      }
    })();
    this.usageFlight = task;
    void task.finally(() => { if (this.usageFlight === task) this.usageFlight = undefined; });
    return task;
  }

  async refresh(force = false) {
    if (!this.scope.folders.length || this.closed) return;
    this.renderUsage();
    const usage = this.refreshUsage(force);
    if (!this.inFlight) {
      const task = this.load(this.epoch).catch((error) => {
        if (this.inFlight === task) this.sessions.message = 'Could not refresh workspace chats. ' + error.message;
      });
      this.inFlight = task;
      void task.finally(() => { if (this.inFlight === task) this.inFlight = undefined; });
    }
    await Promise.all([this.inFlight, usage]);
  }

  async load(epoch) {
    const { folders } = this.scope;
    const client = this.backend();
    const showArchive = this.preferences.archived;
    const [active, archived] = await Promise.all([client.list(folders), showArchive ? client.list(folders, true) : []]);
    if (epoch !== this.epoch) return;
    const observations = this.activity.get(active);
    // A missing or newer SQLite schema still permits metadata-only results from the public API.
    const missing = active.filter((r) => !observations.has(r.id));
    let next = 0;
    const worker = async () => {
      while (next < missing.length && epoch === this.epoch) {
        const row = missing[next++];
        const cached = this.fallback.get(row.id);
        if (cached?.updated === row.updated && cached.until > Date.now()) {
          observations.set(row.id, cached.value);
          continue;
        }
        let value;
        try { value = await client.lastTurn(row.id); } catch { /* Status can be unavailable for a cold thread. */ }
        if (epoch !== this.epoch) return;
        observations.set(row.id, value);
        this.fallback.set(row.id, { updated: row.updated, value, until: Date.now() + 30000 });
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, missing.length) }, worker));
    if (epoch !== this.epoch || showArchive !== this.preferences.archived) return;
    const rows = new Map();
    for (const row of [...active, ...archived]) {
      row.observation = observations.get(row.id);
      row.display = displayState(row, row.observation, this.preferences.seen[row.id]);
      rows.set(row.id, row);
    }
    this.rows = rows;
    for (const id of this.fallback.keys()) if (!rows.has(id)) this.fallback.delete(id);
    this.sessions.description = String(active.length);
    this.sessions.message = active.length || showArchive || this.preferences.groups.length ? undefined : 'No Codex chats in this workspace yet.';
    this.tree.event.fire();
    await this.recordActive();
  }

  async save() {
    this.tree.event.fire();
    await this.context.workspaceState.update(stateKey, structuredClone(this.preferences));
  }

  async recordActive() {
    const id = activeChat();
    const row = this.rows.get(id);
    if (!row || row.archived || this.reading.has(id)) return;
    // The official editor owns the durable receipt and knows when it displayed a result.
    if (row.receipt || row.observation?.status !== 'completed' || !row.observation.turnId || this.preferences.seen[id] === row.observation.turnId) return;
    this.reading.add(id);
    const epoch = this.epoch;
    try {
      this.preferences.seen[id] = row.observation.turnId;
      await this.save();
      if (epoch === this.epoch && this.rows.has(id)) {
        const current = this.rows.get(id);
        current.display = displayState(current, current.observation, this.preferences.seen[id]);
        this.tree.event.fire();
      }
    } catch { /* A disposed workspace can no longer persist a local read marker. */ }
    finally { if (epoch === this.epoch) this.reading.delete(id); }
  }

  async member(id, archived) {
    if (!validId(id) || !this.scope.folders.length) return;
    const epoch = this.epoch;
    const [row] = await this.backend().list(this.scope.folders, archived, id);
    if (epoch === this.epoch) return row;
  }

  async open(node) {
    const row = await this.member(node?.id, false);
    if (!row) return;
    return openEditor(sessionUri(row.id));
  }

  async reopen(node) {
    const row = await this.member(node?.id, false);
    if (!row) return;
    const uri = sessionUri(row.id);
    const tab = vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) =>
      t.input?.viewType === editorType && t.input.uri?.toString() === uri.toString());
    if (tab && (tab.isDirty || !await vscode.window.tabGroups.close(tab, true))) return;
    return openEditor(uri);
  }

  newChat() {
    if (!this.scope.folders.length) throw new Error(this.scope.message);
    return openEditor(newUri());
  }

  async find() {
    const epoch = this.epoch;
    await this.refresh();
    const options = sortChats([...this.rows.values()].filter((r) => !r.archived), this.preferences)
      .map((r) => ({ label: r.title, description: states[r.display][0], id: r.id }));
    const selected = await vscode.window.showQuickPick(options, { title: 'Find a chat in this workspace', matchOnDescription: true });
    if (selected && epoch === this.epoch) return this.open(selected);
  }

  async groupName(id) {
    const epoch = this.epoch;
    const group = this.preferences.groups.find((g) => g.id === id);
    if (id && !group) return;
    const validate = (label) => {
      if (!plain(label, 60) || label.trim() !== plain(label, 60)) return 'Enter a group name of 1 to 60 characters.';
      if (this.preferences.groups.some((g) => g.id !== id && g.label.toLowerCase() === label.trim().toLowerCase())) return 'That group already exists.';
    };
    const input = await vscode.window.showInputBox({ title: id ? 'Rename group' : 'Create a workspace chat group',
      value: group?.label, validateInput: validate });
    if (input === undefined || epoch !== this.epoch || validate(input)) return;
    if (group) group.label = input.trim();
    else this.preferences.groups.push({ id: randomUUID(), label: input.trim() });
    await this.save();
    if (this.preferences.groups.length) this.sessions.message = undefined;
  }

  async removeGroup(node) {
    if (!this.preferences.groups.some((g) => g.id === node?.id)) return;
    this.preferences.groups = this.preferences.groups.filter((g) => g.id !== node.id);
    for (const [id, group] of Object.entries(this.preferences.assignments)) if (group === node.id) delete this.preferences.assignments[id];
    await this.save();
  }

  async move(node) {
    const epoch = this.epoch;
    if (!this.rows.has(node?.id)) return;
    const options = [{ label: 'Ungrouped', id: '' }, ...this.preferences.groups];
    const destination = await vscode.window.showQuickPick(options, { title: 'Move chat to group' });
    if (destination && epoch === this.epoch) await this.assignChats([node.id], destination.id || ':ungrouped');
  }

  async assignChats(ids, group) {
    if (group !== ':ungrouped' && !this.preferences.groups.some((g) => g.id === group)) return;
    for (const id of ids) {
      if (!validId(id) || this.rows.get(id)?.archived !== false) continue;
      if (group === ':ungrouped') delete this.preferences.assignments[id];
      else this.preferences.assignments[id] = group;
    }
    await this.save();
  }

  async mark(node, type) {
    const revision = this.rows.get(node?.id)?.receipt?.revision;
    if (!await this.member(node?.id, false)) return;
    if (!revision) throw new Error('Read status is unavailable for this chat. Refresh and try again.');
    try {
      await this.backend().request('thread/readState/update', { threadId: node.id, expectedRevision: revision, operation: { type } });
    } finally {
      await this.reloadAfterChange();
    }
  }

  async rename(node) {
    const previous = this.rows.get(node?.id);
    if (!previous || previous.archived) return;
    const epoch = this.epoch;
    const validate = (s) => !s.trim() || plain(s, 180) !== s.trim() ? 'Enter a single-line title of up to 180 characters.' : undefined;
    const name = await vscode.window.showInputBox({ title: 'Rename chat', value: previous.title, validateInput: validate });
    if (name === undefined || validate(name) || epoch !== this.epoch || !await this.member(node.id, false)) return;
    await this.backend().rename(node.id, name.trim());
    await this.reloadAfterChange();
  }

  async pin(node, pin) {
    if (!await this.member(node?.id, false)) return;
    this.preferences.pins = this.preferences.pins.filter((id) => id !== node.id);
    if (pin) this.preferences.pins.push(node.id);
    await this.save();
  }

  async sort() {
    const options = [{ label: 'Last updated', sort: 'updated' }, { label: 'Date created', sort: 'created' }, { label: 'Title', sort: 'title' }];
    const epoch = this.epoch;
    const selection = await vscode.window.showQuickPick(options, { title: 'Sort workspace chats' });
    if (selection && epoch === this.epoch) { this.preferences.sort = selection.sort; await this.save(); }
  }

  async reloadAfterChange() {
    await this.inFlight;
    await this.refresh();
  }

  async showArchive() {
    this.preferences.archived = !this.preferences.archived;
    await this.save();
    await this.reloadAfterChange();
  }

  async archive(node, archived) {
    const row = await this.member(node?.id, !archived);
    if (!row) return;
    const activity = this.activity.get([row]).get(row.id);
    if (archived && (row.status === 'active' || activity?.status === 'inProgress' && activity.owner !== 'gone')) {
      throw new Error('Finish or stop this chat in its Codex tab before archiving it.');
    }
    await this.backend().setArchived(row.id, archived);
    await this.reloadAfterChange();
  }

  dispose() {
    this.closed = true;
    this.epoch++;
    clearInterval(this.poll);
    for (const sub of [...this.disposables, this.sessions, this.tree, this.usageProvider]) sub.dispose();
    this.activity.close();
    this.client?.close();
    this.rows.clear();
  }
}

function activate(context) {
  const sidebar = new Sidebar(context);
  const handlers = {
    new: () => sidebar.newChat(), open: (n) => sidebar.open(n), find: () => sidebar.find(), refresh: () => sidebar.refresh(true),
    newGroup: () => sidebar.groupName(), renameGroup: (n) => n?.id && sidebar.groupName(n.id), removeGroup: (n) => sidebar.removeGroup(n),
    markRead: (n) => sidebar.mark(n, 'read'), markUnread: (n) => sidebar.mark(n, 'unread'),
    copyId: (n) => sidebar.rows.has(n?.id) && vscode.env.clipboard.writeText(n.id),
    reopen: (n) => sidebar.reopen(n), rename: (n) => sidebar.rename(n), move: (n) => sidebar.move(n), pin: (n) => sidebar.pin(n, true), unpin: (n) => sidebar.pin(n, false), sort: () => sidebar.sort(),
    showArchive: () => sidebar.showArchive(), archive: (n) => sidebar.archive(n, true), restore: (n) => sidebar.archive(n, false),
  };
  context.subscriptions.push(sidebar);
  for (const [name, handler] of Object.entries(handlers)) {
    context.subscriptions.push(vscode.commands.registerCommand('workspaceChats.' + name, async (...args) => {
      try { return await handler(...args); }
      catch (error) { void vscode.window.showWarningMessage('Workspace Chats: ' + error.message); }
    }));
  }
}
module.exports = { activate, Sidebar, workspaceScope };
