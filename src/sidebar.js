'use strict';

const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { escapeHtml: esc, checkedTime, usageHtml } = require('./usage');

const { availableReset, resetExpiry, detailsHtml, dashboard } = require('./usageDetails');
const { sortChats, sortOptions, compactTokens, plain, pathKey } = require('./catalog');
const { Codex } = require('./rpc');
const reminders = require('./resetReminder');
const claudeUsage = require('./claudeUsage');
const { pickerPlan, landedGroup, landedOnTarget, driveGroupPicker, driveRenameBox } = require('./claudePicker');
const { UNGROUPED, ARCHIVED, awaitingArchive, syncOn, localClaude, localGroup, needsSync, recordMove, readGroups, importGroups, readPanels, matchPanels, readArchived, includeOpenPanels } = require('./claudeGroups');
const { loadClaude, saveTitle, followClaudeTitles } = require('./claude');
const { treeNodes } = require('./views');
const { topicEmoji } = require('./titleEmoji');
const { bridgeWorkspace, bridgeTarget } = require('./bridge');
const { openOrchestrator } = require('./orchestrator');
const { userSetting } = require('./settings');

const toolbarActions = [
  ['new', 'New chat', 'M8 2v12M2 8h12'],
  ['newClaude', 'New Claude chat', 'M4 3v8M0 7h8m1 6 3-8 3 8m-5-3h4'],
  ['newGroup', 'Create group', 'M1.5 12.5v-10h4l2 2h6v3M8 12h7m-3.5-3.5v7'],
];
const archivePath = 'M1.5 2.5h13v3h-13zM3 5.5v7.8h10V5.5M6.3 8h3.4';
const folderPath = 'M1.5 4h5l1.5 2h6v7h-13z';
const refreshPath = 'M13.5 2v4h-4M13 6a5.5 5.5 0 1 0 .3 4';
const renamePath = 'm2 10.7-.6 3.9 3.9-.7 8-8a1.5 1.5 0 0 0-3-3zM9.3 3.7l3 3';
const moreActions = [
  ['sort', 'Sort chats', 'M3.5 2v11m-2.5-3 2.5 3 2.5-3M7 3h7M7 6.5h5M7 10h3'],
  ['showArchive', 'Show archived chats', archivePath],
  ['refresh', 'Refresh chats and usage', refreshPath],
  ['modelDefaults', 'Model configuration', 'M2 4h5m4 0h3M2 12h2m4 0h6M7 2v4h4V2zM4 10v4h4v-4z'],
  ['sectionSettings', 'Codex sections', folderPath],
  ['syncClaudeGroups', 'Sync Claude groups now', 'M2 6h11l-3-3M14 10H3l3 3'],
  ['statusKey', 'Chat status key', 'M14 8a6 6 0 1 1-12 0 6 6 0 0 1 12 0zM8 7.5v3.5M8 5v.2'],
  ['settings', 'Settings', 'M2 4h6m3 0h3M2 12h2m3 0h7M8 2v4h3V2zM4 10v4h3v-4z'],
];
const compactActions = toolbarActions.filter(([id]) => id === 'newGroup');
const toolbarCommands = new Set([...toolbarActions, ...moreActions].map(([id]) => id));
const actionIcon = (path) => `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
const toolsHtml = toolbarActions.map(([id, label, path]) =>
  `<button data-command="${id}"${id === 'newClaude' ? ' hidden' : ''} aria-label="${label}" data-tooltip>${actionIcon(path)}</button>`).join('');

const actionButtons = (actions) => '<span class="row-actions">' + actions.map(([action, label, path, badge = '']) =>
  '<button type="button" data-action="' + action + '" aria-label="' + label +
  '"><svg viewBox="0 0 16 16" aria-hidden="true">' + path + '</svg>' + badge + '</button>').join('') + '</span>';
const renameIcon = `<path d="${renamePath}"/>`;
const groupActions = actionButtons([['newGroupChat', 'New chat in group', '<path d="M8 2v12M2 8h12"/>'], ['rename', 'Rename group', renameIcon]]);
const claudeGroupActions = actionButtons([['newGroupClaude', 'New Claude chat in group', '<path d="M8 2v12M2 8h12"/>'], ['rename', 'Rename group', renameIcon]]);
const providerGroupActions = (codex, claude, claudeFirst) => {
  const add = [['newGroupChat', 'New Codex chat in group', '<path d="M8 2v12M2 8h12"/>', codex],
    ['newGroupClaude', 'New Claude chat in group', '<path d="M8 2v12M2 8h12"/>', claude]];
  return actionButtons([...(claudeFirst ? add.reverse() : add), ['rename', 'Rename group', renameIcon]]);
};
const renameAction = ['rename', 'Rename session', renameIcon];
const lockedActions = actionButtons([renameAction]);
const cancelPath = 'M3 3l10 10M13 3L3 13';
const pendingActions = actionButtons([renameAction, ['cancelArchive', 'Cancel pending archive', `<path d="${cancelPath}"/>`]]);
const rowActions = actionButtons([
  renameAction,
  ['archive', 'Archive session', `<path d="${archivePath}"/>`],
]);

const restorePath = 'M2 6h12v8H2zM1 6h14M8 10V1M5 4l3-3 3 3';
const archiveActions = label => actionButtons([renameAction, ['restore', label, `<path d="${restorePath}"/>`]]);
const archivedActions = archiveActions('Unarchive chat');
const nativeArchivedActions = archiveActions('Restore in Workspace Chats');

const chatCommands = ['rename', 'move', 'markUnread', 'markRead', 'copyId', 'reopen'];
const menuIcons = {
  archiveGroup: archivePath, archive: archivePath, cancelArchive: cancelPath, restore: restorePath,
  rename: renamePath, renameGroup: renamePath,
  move: folderPath, pin: 'm6 2 6 3-2 1-1 4 1 2-7-3 2-1 2-4zM6 10l-3 4',
  unpin: 'M2 2l12 12M8 2l4 2-2 2M6 7l-2 2 6 3M6 10l-3 4',
  markUnread: 'M8 3a5 5 0 1 0 .01 0zM8 6a2 2 0 1 0 .01 0z',
  markRead: 'M8 3a5 5 0 1 0 .01 0z', copyId: 'M6 6h8v8H6zM3 10H2V2h8v1',
  reopen: refreshPath, removeGroup: 'M2 4h5l1 2h6v7H2zM6 9h4',
};

function rowCommands(model, id, chat = model.rows.get(id)) {
  if (!chat) return id === ':ungrouped' ? ['archiveGroup'] :
    model.preferences.groups.some(g => g.id === id) ? ['renameGroup', 'archiveGroup', 'removeGroup'] : [];
  if (chat.panelOnly) return [];
  if (model.archivePreviews?.has(id)) return [];
  if (chat.archived) return model.preferences.pins.includes(id) ? ['rename', 'unpin', 'restore'] : ['rename', 'restore'];
  const commands = [...chatCommands];
  commands.splice(2, 0, model.preferences.pins.includes(id) ? 'unpin' : 'pin');
  if (model.preferences.pendingArchives?.[id]) commands.unshift('cancelArchive');
  else if (!chat.externalWriter) commands.unshift('archive');
  return commands;
}

const filters = [
  ['', [['active', 'Active']]],
  ['Status', [['waiting', 'Needs input'], ['working', 'Working'], ['completed', 'Completed']]],
  ['Tabs', [['open', 'Open'], ['closed', 'Closed']]],
];
const filterFields = filters.map(([legend, choices]) => '<fieldset>' + (legend ? '<legend>' + legend + '</legend>' : '') +
  choices.map(([key, label]) => '<label><input class="sidebar-checkbox" type="checkbox" value="' + key + '"><span>' + label +
    '</span><small>0</small></label>').join('') + '</fieldset>').join('');

// A completed Codex snapshot says nothing about an outstanding Claude scan.
function historyState(model, claudeScope, claudeFailed, hasRows) {
  const { scope, providers, preferences } = model;
  if (!scope.folders.length || (!providers.codex && !providers.claude)) return;
  const pending = [];
  const errors = [];
  if (providers.codex) {
    if (model.chatNotice && model.startupPhase !== 'loading') errors.push('Could not refresh Codex chats.');
    else if (!model.hasChatSnapshot || model.startupPhase === 'loading') pending.push('Codex');
  }
  if (providers.claude) {
    if (claudeScope !== scope) pending.push('Claude');
    else if (claudeFailed) errors.push('Some Claude chats could not be read.');
  }
  if (pending.length) return { kind: 'loading', text: 'Loading ' + pending.join(' and ') + ' chats…' };
  if (errors.length) return { kind: 'error', text: errors.join(' ') };
  if (!hasRows && !preferences.groups.length && !preferences.archived) {
    return { kind: 'empty', text: scope.noFolder ? 'No chats without a folder yet' : 'No chats in this workspace yet' };
  }
}

// Once Claude Code archives a chat, its archive decides. Unarchiving there then
// brings the chat back here. A local restore lasts until Claude Code agrees.
function followClaudeArchive(saved, rows, archive) {
  let changed = false;
  for (const [id, row] of rows) {
    const local = saved?.[id];
    const native = archive.has(row.sessionId);
    if (local?.restoredHere && !native) { delete local.restoredHere; changed = true; }
    // Remember the restore destination if Claude unarchives the session but
    // leaves it in the archive group. The next sync can then move it back.
    if (local?.archived && native && !local.restoredHere) { local.archived = false; changed = true; }
  }
  return changed;
}

class SidebarView {
  constructor(model, extensionUri) {
    this.model = model;
    this.claudeRows = new Map();
    this.claudeCache = new Map();
    this.groupDrafts = new Map();
    this.media = vscode.Uri.joinPath(extensionUri, 'media');
    this.title = 'Workspace Chats';
  }

  set title(value) { this.countTitle = value; if (this.view) this.view.title = value; }
  get title() { return this.countTitle; }
  get visible() { return !!this.view?.visible; }

  resolveWebviewView(view) {
    this.view = view;
    view.title = this.title;
    this.ready = false;
    const web = view.webview;
    web.options = { enableScripts: true, localResourceRoots: [this.media], enableCommandUris: ['workspaceChats.usageDetails'] };
    const listeners = [
      web.onDidReceiveMessage((message) => {
        if (view !== this.view || !message) return;
        if (message.type === 'ready') {
          this.ready = true;
          this.last = {};
          this.renderStartup();
          if (this.model.startupPhase === 'loading' || this.claudeEnabled()) void this.model.refresh();
          this.renderDetails();
          this.renderChats();
          this.renderUsage();
          if (this.searchPending) this.focusSearch();
          if (this.groupPending) this.createGroup();
          if (this.defaultsPending) this.openModelDefaults();
        } else {
          void this.handleAction(message).catch((error) => vscode.window.showWarningMessage(error.message));
        }
      }),
      view.onDidChangeVisibility(() => {
        this.renderUsage();
        if (view.visible) {
          this.renderStartup();
          this.renderDetails();
          if (this.searchPending) this.focusSearch();
          if (this.groupPending) this.createGroup();
          if (this.defaultsPending) this.openModelDefaults();
          void this.model.refresh();
        }
      }),
    ];
    view.onDidDispose(() => {
      for (const listener of listeners) listener.dispose();
      if (this.view === view) {
        this.stopReminder?.();
        clearTimeout(this.resetTimer);
        this.view = undefined;
        this.ready = false;
      }
    });
    const rowMenu = this.model.context.extension.packageJSON.contributes.commands
      .filter(entry => Object.hasOwn(menuIcons, entry.command.split('.')[1]))
      .map(entry => {
        const id = entry.command.split('.')[1];
        return `<button type="button" role="menuitem" data-row-command="${id}">${actionIcon(menuIcons[id])}<span>${esc(entry.title)}</span></button>`;
      }).join('');
    const nonce = randomBytes(18).toString('base64');
    const asset = (name) => esc(web.asWebviewUri(vscode.Uri.joinPath(this.media, name)).toString());
    web.html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src ${web.cspSource}; script-src 'nonce-${nonce}'">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="${asset('sidebar.css')}"></head><body data-startup="loading">
      <div id="startup"><span role="status" id="startup-message">Loading workspace chats…</span><button type="button" id="startup-retry" hidden>Retry</button></div>
      <div id="browse">
        <div class="browse-tools">
          ${toolsHtml}
          <details id="more-tools"><summary data-tooltip aria-label="More actions"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h1m4.5 0h1M13 8h1"/></svg></summary>
            <div class="tools-menu">
              <button data-command="openOrchestrator" hidden>${actionIcon('M1.5 2.5h13v9h-13zM1.5 5.5h13M8 11.5v2M5 13.5h6')}<span>Open Orchestrator</span></button>
              ${[...compactActions, ...moreActions].map(([id, label, path]) =>
              `<button data-command="${id}"${id === 'showArchive' ? ' role="checkbox" aria-checked="false"' : id === 'syncClaudeGroups' ? ' hidden' : ''}>${actionIcon(path)}<span>${label}</span>${id === 'showArchive' ? '<span class="sidebar-checkbox" aria-hidden="true"></span>' : ''}</button>`).join('')}</div></details>
          <div id="search-box"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4.5"/><path d="m10 10 4 4"/></svg>
            <input id="query" type="text" autocomplete="off" spellcheck="false" aria-label="Search chats" placeholder="Search chats">
            <button id="clear-search" aria-label="Clear search" data-tooltip>×</button></div>
          <button id="filters-button" aria-label="Filter chats" data-tooltip aria-expanded="false" aria-controls="filter-panel">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 2.5h13L10 8v4.5L6.5 14V8z"/></svg></button>
        </div>
        <div id="row-menu" class="tools-menu" role="menu" aria-label="Actions" hidden>${rowMenu}</div>
        <div id="filter-panel" role="group" aria-label="Chat filters" hidden>${filterFields}<button id="reset-filters" disabled>Clear filters</button></div>
      </div>
      <form id="first-use" hidden aria-labelledby="first-use-title">
        <strong id="first-use-title">Which chats do you use?</strong>
        <label><input id="setup-codex" class="sidebar-checkbox" type="checkbox">Codex</label>
        <label><input id="setup-claude" class="sidebar-checkbox" type="checkbox">Claude Code</label>
        <label><input id="setup-emoji" class="sidebar-checkbox" type="checkbox">Show topic emojis in the sidebar</label>
        <label><input id="setup-sections" class="sidebar-checkbox" type="checkbox">Sync groups to sections in the Codex app</label>
        <label><input id="setup-claude-groups" class="sidebar-checkbox" type="checkbox">Sync groups with Claude Code</label>
        <div id="setup-orchestrator-option" hidden>
          <label><input id="setup-orchestrator" class="sidebar-checkbox" type="checkbox" aria-describedby="setup-orchestrator-hint">Enable Workspace Chat Orchestrator</label>
          <div id="setup-orchestrator-hint">View and open chats across all your workspaces from a local browser dashboard.</div>
        </div>
        <button type="submit">Save choices</button>
      </form>
      <div id="provider-help" hidden>
        <span id="provider-hint"></span>
        <button data-provider="codex" hidden>Find Codex</button>
        <button data-provider="claude" hidden>Find Claude Code</button>
        <button data-provider="settings">Settings</button>
      </div>
      <div id="history-state" role="status" hidden>
        <span id="history-message"></span>
        <div id="history-hint" hidden>Use + above to start a chat.</div>
        <button id="history-retry" type="button" hidden>Retry</button>
      </div>
      <div id="no-matches" role="status" hidden>No matching chats</div>
      <div id="chats" role="tree" tabindex="0" aria-label="Workspace chats" aria-multiselectable="true"></div>
      <details id="usage" open><summary>Codex usage <span class="reset-warning" hidden><a id="reset-warning" href="command:workspaceChats.usageDetails"></a><button class="dismiss-reset" aria-label="Dismiss reset reminder">&times;</button></span></summary><div id="meters"></div></details>
      <dialog id="section-dialog" aria-labelledby="section-title">
        <form id="section-form">
          <h2 id="section-title">Codex sections</h2>
          <label><input id="section-enabled" type="checkbox" class="sidebar-checkbox"><span>Sync workspace groups</span></label>
          <label for="section-workspace">Workspace name</label>
          <input id="section-workspace" maxlength="80" pattern="[^|]*" aria-description="Workspace name without a pipe">
          <output id="section-preview" for="section-workspace"></output>
          <div class="model-actions"><button type="button" id="cancel-section">Cancel</button><button>Save</button></div>
        </form>
      </dialog>
      <dialog id="model-dialog" aria-labelledby="model-title">
        <form id="model-form">
          <h2 id="model-title">Model configuration</h2>
          <label>Default model<select id="model-choice" required></select></label>
          <label>Reasoning effort<select id="effort-choice" required></select></label>
          <fieldset id="model-list"><legend>Models shown in chat</legend><div id="model-checks"></div></fieldset>
          <p id="model-message" role="status"></p>
          <div class="model-actions"><button type="button" id="refresh-models" disabled>Refresh available models</button><button type="button" id="cancel-model">Close</button><button id="save-model" disabled>Save</button></div>
        </form>
      </dialog>
      <details id="claude-usage" hidden open><summary>Claude usage</summary><div id="claude-meters"></div>
        <footer><span id="claude-account"></span><span class="usage-checked" id="claude-checked"></span><button id="claude-details">View details</button></footer></details>
      <dialog id="claude-dialog" aria-labelledby="claude-title">
        <header><h2 id="claude-title">Claude usage</h2><button id="close-claude" aria-label="Close Claude usage" autofocus>×</button></header>
        <div id="claude-report"><div id="claude-limits"></div>
          <h3>Workspace activity</h3><p id="claude-total"></p>
          <p>Recorded Claude sessions in this workspace. These tokens do not determine your plan limits.</p>
          <p id="claude-status" role="status"></p></div>
        <div class="usage-actions"><a href="https://claude.ai/settings/usage">Open usage online ↗</a><button id="refresh-claude">Refresh</button></div>
      </dialog>
      <dialog id="usage-dialog" aria-labelledby="usage-title">
        <header><h2 id="usage-title">Usage details</h2><button id="close-usage" aria-label="Close usage details" autofocus>×</button></header>
        <div id="usage-report"></div>
        <div class="usage-actions"><a href="${dashboard}">Open usage online ↗</a><button id="refresh-usage">Refresh</button></div>
      </dialog>
      <div id="drag-preview" hidden aria-hidden="true"><strong></strong><span></span></div>
      <div id="action-tip" role="tooltip" hidden></div>
      <script nonce="${nonce}" src="${asset('sidebar.js')}"></script></body></html>`;
    void this.model.refresh();
  }

  createGroup() {
    this.groupPending = !this.ready || !this.visible;
    if (this.groupPending) return vscode.commands.executeCommand('workspaceChats.sessions.focus');
    return this.view.webview.postMessage({ type: 'createGroup' });
  }

  focusSearch() {
    this.searchPending = !this.ready || !this.visible;
    if (!this.searchPending) void this.view.webview.postMessage({ type: 'focusSearch' });
  }

  archivedByClaude(row) {
    return !!this.nativeArchive?.has(row.sessionId) && !this.model.preferences.claude?.[row.id]?.restoredHere;
  }

  // Claude Code archives reveal the Archived group until the user shows or hides it.
  autoArchive() {
    const { preferences, providers, scope } = this.model;
    return !!providers.claude && this.claudeScope === scope && !preferences.archiveVisibilityChosen && !preferences.archived &&
      [...this.claudeRows.values()].some(row => this.archivedByClaude(row));
  }

  archiveShown() { return !!this.model.preferences.archived || this.autoArchive(); }

  claudeRow(id) {
    const row = this.claudeRows?.get(id);
    if (!row || !this.claudeEnabled() || this.claudeScope !== this.model.scope ||
        !this.model.scope.folders.includes(row.cwd)) return;
    const local = this.model.preferences.claude?.[id];
    const nativeArchived = this.archivedByClaude(row);
    const archived = nativeArchived || !!local?.archived;
    return { ...row, title: local?.title || row.title,
      completed: row.display === 'finished' && !archived, archived, nativeArchived,
      display: archived ? 'archived' :
        ['waiting', 'running'].includes(row.display) ? row.display : local?.unread ? 'unread' : row.display };
  }

  sidebarEmoji(row, byFolder = new Map()) {
    if (!row?.cwd || row.panelOnly || !(row.provider === 'Claude' ? row.named : row.savedName)) return;
    if (!byFolder.has(row.cwd)) {
      const cwd = pathKey(row.cwd);
      const folder = vscode.workspace.workspaceFolders?.find(f => pathKey(f.uri.fsPath) === cwd);
      const settings = vscode.workspace.getConfiguration('workspaceChats', folder?.uri ?? vscode.Uri.file(row.cwd));
      byFolder.set(row.cwd, settings.get('autoTitleEmoji') ? settings.get('titleEmojiRules') : '');
    }
    const rules = byFolder.get(row.cwd);
    if (rules) return topicEmoji(row.title, row.topic, rules);
  }

  // Claude Code owns the title. An open tab is renamed through Claude's own box,
  // which also tells its running process. Other chats get the saved title record.
  async renameClaude(id, title, wait = ms => new Promise(resolve => setTimeout(resolve, ms))) {
    const row = this.claudeRow(id), scope = this.model.scope;
    if (!row || row.panelOnly) throw new Error('This Claude chat is no longer available.');
    const current = () => {
      if (scope !== this.model.scope || !this.claudeRow(id)) throw new Error('The workspace changed. Reopen the chat list and try again.');
    };
    const inTab = [...this.claudeTabs(true).values()].includes(id);
    if (inTab) {
      const run = () => { current(); return this.renameClaudeTab(id, row.sessionId, title, wait); };
      const job = (this.claudeMoveQueue ?? Promise.resolve()).then(run, run);
      this.claudeMoveQueue = job.catch(() => {});
      await job;
    } else {
      const files = [...this.claudeCache].filter(([, entry]) => entry.row?.id === id).map(([file]) => file);
      await saveTitle(files, row.sessionId, title);
    }
    for (let n = 0; n < 12; n++) {
      await this.refreshClaude(true);
      current();
      if (this.claudeRows.get(id).custom === title) {
        const local = this.model.preferences.claude?.[id];
        if (local?.title) {
          delete local.title;
          delete local.titleBase;
          await this.model.save();
        }
        this.renderChats();
        return;
      }
      await wait(250);
    }
    throw new Error('Claude Code did not confirm the new title. Check the chat in Claude Code and try again.');
  }

  async renameClaudeTab(id, sessionId, title, wait) {
    const active = () => vscode.window.state.focused &&
      this.claudeTabs(true).get(vscode.window.tabGroups.activeTabGroup.activeTab) === id;
    if (!active()) {
      await vscode.commands.executeCommand('claude-vscode.editor.open', sessionId, undefined, vscode.ViewColumn.Active);
      for (let n = 0; n < 40 && !active(); n++) await wait(150);
      await wait(400);
    }
    const failed = 'Claude Code did not open its rename box. Select the chat’s tab and try again.';
    const drive = () => {
      if (!active()) throw new Error(failed);
      return driveRenameBox({ title, wait, clipboard: vscode.env.clipboard,
        execute: (command, ...args) => vscode.commands.executeCommand(command, ...args) });
    };
    let box = await drive();
    if (!box.opened && box.retry) { await wait(1200); box = await drive(); }
    if (!box.opened) throw new Error(failed);
    await Promise.race([box.command, wait(3000)]);
    if (vscode.window.state.focused) await vscode.commands.executeCommand('workspaceChats.sessions.focus').then(undefined, () => {});
  }

  async changeClaude(id, changes) {
    const row = this.claudeRow(id);
    if (!row || row.panelOnly || row.archived && changes.archived !== false) {
      throw new Error('This Claude chat is no longer available.');
    }
    // Claude Code's unarchive menu targets its own selection, not a session ID.
    // Keep a local restore only until the native archive has caught up.
    if (row.nativeArchived && changes.archived === false) changes = { ...changes, restoredHere: true };
    if (changes.archived === true) changes = { ...changes, restoredHere: false };
    const local = this.model.preferences.claude ??= {};
    local[id] = { ...local[id], ...changes };
    await this.model.save();
  }

  async archiveClaude(id, archived) {
    await this.changeClaude(id, { archived });
    this.syncClaudeArchive([id]);
  }

  // Claude Code cannot archive a chosen session for another extension. While
  // groups sync, archived chats move to one group the user can archive there.
  // Restored chats leave it again, or Claude would archive them with the group.
  syncClaudeArchive(ids) {
    if (this.claudeLocal()) return;
    const unsynced = this.unsyncedArchive().filter(id => ids.includes(id));
    void this.moveClaudeChats(unsynced.filter(id => this.claudeRow(id).archived), ':archived');
    for (const id of unsynced.filter(id => !this.claudeRow(id).archived)) {
      void this.moveClaudeChats([id], localGroup(this.model.preferences, id)?.id ?? ':ungrouped');
    }
  }

  // Chats whose archive state here differs from their place in Claude Code.
  // Lists nothing until both Claude's archive and its groups have been read.
  unsyncedArchive() {
    if (!this.nativeArchive || !this.claudeAwaiting) return [];
    return [...this.claudeRows.keys()].filter(id => {
      const row = this.claudeRow(id);
      const local = this.model.preferences.claude?.[id]?.archived;
      if (!row || row.panelOnly || row.nativeArchived || local === undefined) return false;
      return local !== this.claudeAwaiting.has(row.sessionId);
    });
  }

  // Only attach a new session when the tab we opened and its saved title
  // match uniquely. Never assign the next unrelated transcript by recency.
  claudeTabs(refresh = false) {
    if (refresh) this.claudePanels = readPanels(this.model.context?.storageUri?.fsPath);
    return matchPanels(this.claudeRows, vscode.window.tabGroups.all.flatMap(g => g.tabs), this.claudePanels);
  }

  async assignClaudeDrafts() {
    if (!this.groupDrafts.size) return;
    const tabs = vscode.window.tabGroups.all.flatMap(g => g.tabs);
    for (const [tab, draft] of this.groupDrafts) {
      if (!tabs.includes(tab) || draft.scope !== this.model.scope ||
          !this.model.preferences.groups.some(g => g.id === draft.group)) {
        this.groupDrafts.delete(tab);
        continue;
      }
      const row = this.claudeRows.get(this.claudeTabs().get(tab));
      if (!row) continue;
      if (draft.known.has(row.id) || row.created < draft.start) continue;
      this.groupDrafts.delete(tab);
      if (!this.model.preferences.assignments[row.id]) {
        // The picker can stay open while the first turn runs. Keep status polling alive.
        void this.model.assignChats([row.id], draft.group).catch(() =>
          vscode.window.showWarningMessage('Choose a group in Claude Code for the new session.'));
      }
    }
  }

  // Moves run one at a time because each one needs the editor and the picker.
  // Rows show the pending move from this map, so refreshes keep the indicator.
  // Ungrouping moves the chat into Claude's "Ungrouped (Claude)" group, which
  // the sidebar lists under Ungrouped. Claude Code has no other way to ungroup.
  moveClaudeChats(ids, destination) {
    const target = destination === ':ungrouped' ? this.ungroupTarget ??= { label: UNGROUPED, shown: 'Ungrouped' } :
      destination === ':archived' ? this.archiveTarget ??= { label: ARCHIVED } :
      this.model.preferences.groups.find(g => g.id === destination);
    if (!target) return Promise.resolve();
    this.pendingClaudeMoves ??= new Map();
    const archived = target === this.archiveTarget;
    const queued = [...new Set(ids)].filter(id => this.claudeRow(id)?.archived === archived && !this.pendingClaudeMoves.has(id));
    if (!queued.length) return Promise.resolve();
    for (const id of queued) this.pendingClaudeMoves.set(id, { label: target.shown ?? target.label, waiting: true });
    this.renderChats();
    const run = () => this.runClaudeMoves(queued, target).finally(() => {
      for (const id of queued) this.pendingClaudeMoves.delete(id);
      this.renderChats();
      // A chat archived or restored while it moved belongs in another group now.
      this.syncClaudeArchive(queued.filter(id => { const row = this.claudeRow(id); return row && row.archived !== archived; }));
      this.renderProviders(); // Unfinished archive moves can be synced from the menu.
    });
    this.claudeMoveQueue = (this.claudeMoveQueue ?? Promise.resolve()).then(run, run);
    return this.claudeMoveQueue;
  }

  async runClaudeMoves(ids, target) {
    const archived = !!target && target === this.archiveTarget;
    const scope = this.model.scope;
    const live = () => scope === this.model.scope && this.claudeEnabled() &&
      (target === this.ungroupTarget || archived || this.model.preferences.groups.includes(target));
    const shown = target.shown ?? target.label;
    const progress = { location: vscode.ProgressLocation.Notification, title: 'Moving to “' + shown + '”', cancellable: archived };
    const failures = [];
    await vscode.window.withProgress({ location: { viewId: 'workspaceChats.sessions' } }, () =>
      vscode.window.withProgress(progress, async (report, token) => {
        for (const [n, id] of ids.entries()) {
          const row = this.claudeRow(id);
          if (token?.isCancellationRequested) break;
          if (!live() || !row || row.archived !== archived) continue;
          // Opening a chat must not interrupt its turn.
          if (archived && ['running', 'waiting'].includes(this.claudeRows.get(id)?.display)) continue;
          if (this.claudeLocal()) { // Sync was turned off while this move waited.
            if (archived) break;
            await this.model.assignChats([id], target === this.ungroupTarget ? ':ungrouped' : target.id);
            continue;
          }
          if (archived && !vscode.window.state.focused) {
            failures.push('VS Code lost focus. Return to this window and choose … → Sync Claude groups now.');
            break;
          }
          this.pendingClaudeMoves.set(id, { label: shown });
          this.renderChats();
          const count = ids.length > 1 ? ' (' + (n + 1) + ' of ' + ids.length + ')' : '';
          report.report({ message: 'Keep this window focused. Claude Code is moving “' + row.title + '”' + count + '.' });
          try {
            const outcome = await this.moveClaudeChat(row, target, live, message => report.report({ message }));
            if (outcome) failures.push(outcome);
          } catch (error) {
            failures.push('“' + row.title + '”: ' + error.message);
          }
        }
      }));
    // The move started from the sidebar. Return there once the editor work is done.
    if (live() && vscode.window.state.focused) await vscode.commands.executeCommand('workspaceChats.sessions.focus').then(undefined, () => {});
    if (failures.length) void vscode.window.showWarningMessage(failures.length === 1 ? failures[0] : 'Some Claude group moves did not finish. ' + failures.join(' '));
  }

  claudeLocal() {
    return localClaude(this.model.preferences, vscode.workspace.getConfiguration('workspaceChats'));
  }

  // Claude keeps a saved list once it has had a group. If one was seen before and
  // is missing now, the profile is busy and nothing can be concluded from it.
  claudeGroupsNow() {
    const native = readGroups(this.model.context?.globalStorageUri?.fsPath, this.model.scope.folders[0]);
    if (native) this.claudeAwaiting = awaitingArchive(native);
    return { native, busy: !native && Object.keys(this.model.preferences.claudeMembership || {}).length > 0 };
  }

  unsyncedClaude(native) {
    return [...this.claudeRows.keys()].filter(id => {
      const row = this.claudeRow(id);
      return row && !row.archived && needsSync(this.model.preferences, id, row.sessionId, native);
    });
  }

  // With sync on, only archive moves can be left over.
  unsyncedNow(native) {
    return [...new Set([...(this.claudeLocal() ? this.unsyncedClaude(native) : []), ...this.unsyncedArchive()])];
  }

  async claudeSyncChanged() {
    this.syncOffered = undefined;
    const prefs = this.model.preferences;
    // Record this before any move, so turning sync back on cannot undo one.
    if (this.claudeEnabled() && !syncOn(vscode.workspace.getConfiguration('workspaceChats')) && !prefs.claudeLocalGroups) {
      prefs.claudeLocalGroups = true;
      await this.model.save();
    }
    this.renderProviders();
    await this.model.refresh();
  }

  // Applies Claude's groups while sync is on. Returns whether preferences changed.
  followClaudeGroups() {
    const prefs = this.model.preferences;
    const { native, busy } = this.claudeGroupsNow();
    if (!syncOn(vscode.workspace.getConfiguration('workspaceChats'))) {
      if (prefs.claudeLocalGroups) return false;
      return prefs.claudeLocalGroups = true;
    }
    if (prefs.claudeLocalGroups) {
      // An unread chat could hold a local move, so wait for a complete scan.
      if (this.syncingClaude || this.claudeFailed || busy) return false;
      const count = this.unsyncedClaude(native).length;
      if (count) {
        void this.offerClaudeSync(count).catch(error => vscode.window.showWarningMessage(error.message));
        return false;
      }
      delete prefs.claudeLocalGroups;
      importGroups(prefs, this.claudeRows, native);
      return true;
    }
    return importGroups(prefs, this.claudeRows, native);
  }

  // Sync was turned back on, but chats were moved here in the meantime.
  async offerClaudeSync(count) {
    const scope = this.model.scope;
    if (this.syncOffered === scope || !this.visible) return;
    this.syncOffered = scope;
    const update = 'Update Claude Code', use = 'Use Claude Code’s Groups';
    const choice = await vscode.window.showInformationMessage((count === 1 ? '1 Claude chat has' : count + ' Claude chats have') +
      ' a different group in Claude Code. Your groups here stay unchanged until you choose.', update, use);
    if (scope !== this.model.scope || !this.claudeEnabled() || !syncOn(vscode.workspace.getConfiguration('workspaceChats'))) return;
    if (choice === update) return this.syncClaudeNow();
    if (choice !== use || this.syncingClaude) return;
    const { native, busy } = this.claudeGroupsNow();
    if (busy) {
      this.syncOffered = undefined; // Ask again after a later refresh.
      return void vscode.window.showWarningMessage('Claude groups could not be read. Try again.');
    }
    // Clear these first. The import keeps local groups of chats Claude never grouped.
    const prefs = this.model.preferences;
    const waiting = awaitingArchive(native);
    for (const id of this.unsyncedClaude(native)) {
      // The archive group is temporary and cannot supply a restore destination.
      if (!waiting.has(this.claudeRows.get(id).sessionId)) delete prefs.assignments[id];
    }
    delete prefs.claudeLocalGroups;
    await this.model.save();
    await this.refreshClaude(true);
  }

  // Applies groups changed here to Claude Code once, through its own picker.
  async syncClaudeNow() {
    if (!this.claudeEnabled() || this.syncingClaude) return;
    const scope = this.model.scope;
    const current = () => scope === this.model.scope && this.claudeEnabled();
    this.syncOffered = scope;
    this.syncingClaude = true;
    let ids = [];
    try {
      await this.refreshClaude(true);
      if (!current()) return;
      const { native, busy: unread } = this.claudeGroupsNow();
      if (unread) return void vscode.window.showWarningMessage('Claude groups could not be read. Try again.');
      const all = this.unsyncedNow(native);
      // Moving opens a chat, which must not interrupt a turn.
      ids = all.filter(id => !['running', 'waiting'].includes(this.claudeRows.get(id)?.display));
      const busy = all.length - ids.length;
      if (!all.length) return void vscode.window.showInformationMessage(
        this.claudeLocal() ? 'No Claude group changes to sync.' : 'Claude groups already sync automatically.');
      if (!ids.length) return void vscode.window.showInformationMessage('Finish the running Claude turns first, then sync again.');
      const action = 'Sync';
      const choice = await vscode.window.showInformationMessage('Update the groups of ' + ids.length + (ids.length === 1 ? ' chat' : ' chats') + ' in Claude Code?',
        { modal: true, detail: 'Each chat opens briefly while Claude Code moves it. Keep this window focused. Ungrouped chats go to “' + UNGROUPED + '”.' +
          (ids.some(id => this.claudeRow(id).archived) ? ' Archived chats go to “' + ARCHIVED + '”.' : '') +
          (busy ? ' Chats with a running turn are skipped: ' + busy + '.' : '') }, action);
      if (choice !== action || !current()) return;
      this.pendingClaudeMoves ??= new Map();
      ids = ids.filter(id => !this.pendingClaudeMoves.has(id));
      for (const id of ids) this.pendingClaudeMoves.set(id, { label: 'Claude Code', waiting: true });
      this.renderChats();
      const run = () => this.runClaudeSync(ids, current);
      const job = (this.claudeMoveQueue ?? Promise.resolve()).then(run, run);
      this.claudeMoveQueue = job.catch(() => {});
      await job;
    } finally {
      for (const id of ids) this.pendingClaudeMoves?.delete(id);
      this.syncingClaude = false;
      this.renderChats();
    }
    // With the setting on, a complete sync resumes automatic updates.
    if (current()) await this.refreshClaude(true);
  }

  async runClaudeSync(ids, current) {
    const failures = [];
    let stopped = false;
    const progress = { location: vscode.ProgressLocation.Notification, title: 'Syncing Claude groups', cancellable: true };
    await vscode.window.withProgress(progress, async (report, token) => {
      for (const [n, id] of ids.entries()) {
        if (token.isCancellationRequested || !current()) { stopped = true; break; }
        if (!vscode.window.state.focused) {
          failures.push('VS Code lost focus. Return to this window and sync again.');
          break;
        }
        const row = this.claudeRow(id);
        const prefs = this.model.preferences;
        // The chat may have moved again, or been archived, while it waited.
        const { native, busy } = this.claudeGroupsNow();
        if (!row || (!busy && !this.unsyncedNow(native).includes(id))) continue;
        const group = localGroup(prefs, id);
        const target = row.archived ? this.archiveTarget ??= { label: ARCHIVED } :
          group ?? (this.ungroupTarget ??= { label: UNGROUPED, shown: 'Ungrouped' });
        const live = () => current() && !token.isCancellationRequested && localGroup(this.model.preferences, id) === group &&
          this.claudeRow(id)?.archived === row.archived;
        this.pendingClaudeMoves.set(id, { label: target.shown ?? target.label });
        this.renderChats();
        const say = message => report.report({ message });
        say('Keep this window focused. Moving “' + row.title + '” (' + (n + 1) + ' of ' + ids.length + ').');
        try {
          const outcome = await this.moveClaudeChat(row, target, live, say);
          if (outcome) failures.push(outcome);
        } catch (error) {
          failures.push('“' + row.title + '”: ' + error.message);
        }
        this.pendingClaudeMoves.delete(id);
      }
    });
    if (!current()) return;
    if (vscode.window.state.focused) await vscode.commands.executeCommand('workspaceChats.sessions.focus').then(undefined, () => {});
    const left = this.unsyncedNow(this.claudeGroupsNow().native).length;
    if (failures.length) {
      void vscode.window.showWarningMessage(failures.slice(0, 3).join(' ') + (failures.length > 3 ? ' And ' + (failures.length - 3) + ' more.' : '') +
        (left ? ' Chats left to sync: ' + left + '.' : ''));
    } else {
      void vscode.window.showInformationMessage(left ? 'Claude group sync ' + (stopped ? 'stopped' : 'finished') + '. Chats left to sync: ' + left + '.' :
        'Claude Code now has your groups.');
    }
  }

  // Returns a short failure description, or nothing when Claude confirmed the move.
  async moveClaudeChat(row, target, live, say) {
    const storage = this.model.context?.globalStorageUri?.fsPath;
    const folder = this.model.scope.folders[0];
    const read = () => readGroups(storage, folder);
    const confirm = async () => {
      const native = read();
      if (!native) return;
      this.claudeAwaiting = awaitingArchive(native);
      if (this.claudeLocal()) {
        const prefs = this.model.preferences;
        recordMove(prefs, row.id, row.sessionId, native);
        // Sync was turned off during an ordinary move. Keep its result here too.
        if (!this.syncingClaude && target !== this.archiveTarget && landedOnTarget(landedGroup(native, row.sessionId), plan)) {
          if (target === this.ungroupTarget) delete prefs.assignments[row.id];
          else prefs.assignments[row.id] = target.id;
        }
        await this.model.save();
      } else if (importGroups(this.model.preferences, this.claudeRows, native)) await this.model.save();
    };
    // A picker position is safe only after a successful read. A new workspace
    // can have no saved list yet, but a busy database is not an empty list.
    const knownGroups = target.nativeClaudeId || Object.keys(this.model.preferences.claudeMembership ?? {}).length;
    const before = readGroups(storage, folder, knownGroups ? undefined : []);
    const plan = before && pickerPlan(before, target);
    if (!before || !plan) return '“' + row.title + '”: Claude groups could not be read. Choose the group in Claude Code.';
    if (landedOnTarget(landedGroup(before, row.sessionId), plan)) { await confirm(); return; }
    if (!vscode.window.state.focused) return '“' + row.title + '”: VS Code lost focus. Try again with this window active.';
    const id = row.id;
    const tabs = () => [...this.claudeTabs(true)].filter(([, session]) => session === id).map(([tab]) => tab);
    const known = new Set(vscode.window.tabGroups.all.flatMap(g => g.tabs));
    const previous = vscode.window.tabGroups.activeTabGroup.activeTab;
    const active = () => this.claudeTabs(true).get(vscode.window.tabGroups.activeTabGroup.activeTab) === id;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    let opened;
    try {
      if (!active()) await this.openClaude(id, row.archived);
      for (let n = 0; n < 40 && live() && !active(); n++) await wait(150);
      if (!live()) return;
      if (!active()) return '“' + row.title + '”: its Claude tab did not open.';
      opened = tabs().find(tab => !known.has(tab));
      // Claude refuses a tab that is still connecting. Retry once after it settles.
      const drive = () => driveGroupPicker({ plan, wait, clipboard: vscode.env.clipboard,
        execute: (command, ...args) => vscode.commands.executeCommand(command, ...args) });
      await wait(400);
      let picker = await drive();
      if (!picker.opened && picker.retry && live() && active()) { await wait(1200); picker = await drive(); }
      if (!picker.opened) {
        return picker.retry ? '“' + row.title + '”: Claude Code did not open its group picker.' :
          '“' + row.title + '” stayed in its group because the Claude Code picker was closed.';
      }
      let finished = false;
      void picker.command.then(() => { finished = true; });
      for (let n = 0, idle = 0; n < 32; n++) {
        const group = landedGroup(read(), row.sessionId);
        if (landedOnTarget(group, plan)) { await confirm(); return; }
        if (group && group.id !== landedGroup(before, row.sessionId)?.id) {
          await confirm();
          return '“' + row.title + '” moved to “' + group.name + '” instead.';
        }
        // Claude finished without a change: the picker was cancelled.
        if (finished && ++idle > 6) return '“' + row.title + '” stayed in its group because the Claude Code picker was closed.';
        if (n === 12 && !finished) {
          // The picker opened late. Leave it to the user instead of guessing.
          say('Choose “' + target.label + '” in Claude Code’s picker for “' + row.title + '”.');
          await Promise.race([picker.command, wait(60000)]);
        }
        await wait(250);
      }
      return '“' + row.title + '”: Claude Code did not confirm the move.';
    } finally {
      // A tab opened only for the move closes again, which returns focus to the previous editor.
      if (opened && !opened.isDirty && vscode.window.tabGroups.all.some(g => g.tabs.includes(opened))) {
        await vscode.window.tabGroups.close(opened, true).then(undefined, () => {});
      } else if (previous && previous !== vscode.window.tabGroups.activeTabGroup.activeTab && previous.input?.uri &&
          vscode.window.tabGroups.all.some(g => g.tabs.includes(previous))) {
        await vscode.window.showTextDocument(previous.input.uri, { viewColumn: previous.group.viewColumn, preview: false })
          .then(undefined, () => {});
      }
    }
  }

  async claudeCommand(row, command) {
    const { id } = row;
    if (!rowCommands(this.model, id, row).includes(command)) return;
    switch (command) {
      case 'reopen': {
        const tabs = [...this.claudeTabs(true)].filter(([, session]) => session === id).map(([tab]) => tab);
        if (tabs.length === 1) {
          const tab = tabs[0];
          if (tab.isDirty || ['running', 'waiting'].includes(row.display)) throw new Error('Finish the current Claude turn and save any draft before reopening.');
          const choice = await vscode.window.showWarningMessage('Reopen this Claude tab? Copy any unsent draft first.', { modal: true }, 'Reopen');
          const current = this.claudeRow(id);
          if (choice !== 'Reopen' || !current || current.archived || ['running', 'waiting'].includes(current.display) ||
              this.claudeTabs(true).get(tab) !== id ||
              tab.isDirty || !await vscode.window.tabGroups.close(tab, true)) return;
        }
        return this.handleAction({ type: 'openClaude', id });
      }
      case 'rename': return this.beginRename(id);
      case 'move': return this.model.move({ id });
      case 'pin': case 'unpin': return this.model.pin({ id }, command === 'pin');
      case 'markRead': case 'markUnread': return this.changeClaude(id, { unread: command === 'markUnread' });
      case 'archive': case 'restore': return this.archiveClaude(id, command === 'archive');
      case 'copyId': return vscode.env.clipboard.writeText(row.sessionId);
    }
  }

  beginRename(id) {
    const chat = this.claudeRow(id) || this.model.rows.get(id);
    if ((chat && !chat.panelOnly) || this.model.preferences.groups.some((g) => g.id === id)) {
      return this.view?.webview.postMessage({ type: 'beginRename', id });
    }
  }

  async handleAction(message) {
    if (message.type === 'toolbar' && message.command === 'openOrchestrator') {
      if (bridgeTarget(vscode)) return openOrchestrator(vscode, this.model.context);
      return;
    }
    if (this.model.archivePreviews?.has(message.id)) return;
    if (message.type === 'findProvider') {
      const id = message.provider === 'claude' ? 'anthropic.claude-code' : message.provider === 'codex' ? 'openai.chatgpt' : undefined;
      if (id) return vscode.commands.executeCommand('workbench.extensions.search', '@id:' + id);
      return;
    }
    if (this.model.providers?.codex === false && ['saveSections', 'saveModel', 'loadModels', 'redeemReset'].includes(message.type)) return;
    if (message.type === 'refreshClaudeUsage') return this.checkClaudeUsage(true, true);
    if (message.type === 'toolbar' && message.command === 'refresh') void this.checkClaudeUsage(true);
    if (message.type === 'saveFirstUse') return this.model.saveFirstUse(message.emoji, message.sections, message.codex, message.claude, message.claudeGroups, message.orchestrator);
    if (message.type === 'usagePeriod' && ['recent', 'month', 'cycle'].includes(message.period)) {
      this.usagePeriod = message.period;
      return this.renderDetails();
    }
    if (message.type === 'toolbar' && message.command === 'settings') {
      return vscode.commands.executeCommand('workbench.action.openSettings', '@ext:' + this.model.context.extension.id);
    }
    if (message.type === 'newGroupClaude' || (message.type === 'toolbar' && message.command === 'newClaude')) {
      const grouped = message.type === 'newGroupClaude';
      if (grouped && !this.model.preferences.groups.some(g => g.id === message.id)) return;
      if (!this.claudeEnabled()) return;
      const claude = vscode.extensions.getExtension('anthropic.claude-code');
      if (!claude) {
        return vscode.commands.executeCommand('workbench.extensions.search', '@id:anthropic.claude-code');
      }
      const scope = this.model.scope;
      await claude.activate();
      if (!this.claudeEnabled() || scope !== this.model.scope) return;
      const open = () => vscode.commands.executeCommand('claude-vscode.editor.open', undefined, undefined, vscode.ViewColumn.Active);
      if (!grouped) return open();
      const draft = { group: message.id, known: new Set(this.claudeRows.keys()), scope, start: Date.now() / 1000 };
      // Native tab events can arrive after the command resolves.
      let notify, timeout;
      const opened = new Promise(resolve => { notify = resolve; });
      const listener = vscode.window.tabGroups.onDidChangeTabs(event => {
        const tab = event.opened.find(t => t.input?.viewType?.endsWith('claudeVSCodePanel'));
        if (tab) notify(tab);
      });
      try {
        await open();
        timeout = setTimeout(notify, 5000);
        const tab = await opened;
        if (scope !== this.model.scope || !this.claudeEnabled()) return;
        if (tab) this.groupDrafts.set(tab, draft);
        else throw new Error('Could not identify the new Claude tab. Drag the saved conversation into its group.');
      } finally {
        clearTimeout(timeout);
        listener.dispose();
      }
      return;
    }
    if (message.type === 'openClaude' && this.claudeEnabled()) return this.openClaude(message.id);
    if (message.type === 'retryStartup') return this.model.refresh(true);
    if (message.type === 'refreshTabTitle') return this.model.refreshTabTitle(message);
    if (message.type === 'reorderGroup') return this.model.reorderGroup(message.id, message.target, message.after);
    if (message.type === 'rowCommand') {
      const claude = this.claudeRow(message.id);
      if (claude) return this.claudeCommand(claude, message.command);
      if (rowCommands(this.model, message.id).includes(message.command)) {
        return vscode.commands.executeCommand('workspaceChats.' + message.command, { id: message.id });
      }
      return;
    }
    if (message.type === 'saveSections') return this.model.configureSections(message.name, message.enabled);
    if (message.type === 'toolbar' && message.command === 'sectionSettings') {
      if (!this.model.scope.folders.length) throw new Error(this.model.scope.message);
      const p = this.model.preferences;
      return this.view?.webview.postMessage({ type: 'sectionSettings', name: p.sectionWorkspace || '',
        fallback: this.model.sectionDefaults(), group: p.groups[0]?.label || 'WIP', enabled: this.model.sectionsEnabled() });
    }
    if (message.type === 'loadModels' || message.type === 'saveModel') return this.handleModels(message);
    if (message.type === 'toolbar' && toolbarCommands.has(message.command)) {
      return vscode.commands.executeCommand('workspaceChats.' + message.command);
    }
    if (message.type === 'closeDetails') return this.model.closeDetails();
    if (message.type === 'refreshDetails' && this.model.details && !this.model.detailsBusy) return this.model.loadDetails();
    if (message.type === 'dismissReset') {
      const now = Date.now();
      for (const limits of [this.model.resetLimits, this.model.details?.limits]) {
        const item = reminders.reminder('codex', limits?.accountId, availableReset(limits, now), now);
        if (!item || item.key !== message.key) continue;
        reminders.dismiss(item);
        this.renderUsage();
        this.renderDetails();
        break;
      }
      return;
    }
    if (message.type === 'redeemReset') return this.model.redeemReset();
    if (message.type === 'newGroupChat' && typeof message.id === 'string') return this.model.newChat(message.id);
    if (message.type === 'saveRename' || message.type === 'saveGroupRename' || message.type === 'createGroup') {
      const web = this.view?.webview;
      let error;
      try {
        if (message.type === 'createGroup') {
          if (typeof message.name !== 'string') throw new Error('Enter a group name.');
          await this.model.groupName(undefined, message.name);
        } else if (message.type === 'saveGroupRename') {
          if (!this.model.preferences.groups.some((g) => g.id === message.id) || typeof message.name !== 'string') throw new Error('Invalid group.');
          await this.model.groupName(message.id, message.name);
        } else if (this.claudeRow(message.id)) {
          const name = message.name;
          if (typeof name !== 'string' || !name.trim() || plain(name) !== name.trim()) {
            throw new Error('Enter a single-line title of up to 180 characters, with one space between words.');
          }
          await this.renameClaude(message.id, name.trim());
        } else await this.model.rename(message.id, message.name);
      }
      catch (cause) { error = cause.message; }
      return web?.postMessage({ type: 'renameResult', id: message.id, error });
    }
    if (message.type === 'restore') {
      return this.handleAction({ type: 'rowCommand', command: 'restore', id: message.id });
    }
    if (message.type === 'archive' && this.claudeRow(message.id)) return this.archiveClaude(message.id, true);
    if (message.type === 'cancelArchive' && this.model.preferences.pendingArchives?.[message.id]) {
      await this.model.cancelArchive(message.id);
    } else if (message.type === 'archive' && this.model.rows.get(message.id)?.archived === false) {
      await vscode.commands.executeCommand('workspaceChats.' + message.type, { id: message.id });
    } else if (message.type === 'open' && this.model.rows.has(message.id)) {
      await vscode.commands.executeCommand('workspaceChats.open', { id: message.id });
    } else if (message.type === 'move' && Array.isArray(message.ids) && typeof message.group === 'string') {
      await this.model.assignChats(message.ids, message.group);
    }
  }

  // Only a move into the archive group opens an archived chat.
  async openClaude(id, archived = false) {
    const row = this.claudeRow(id);
    if (!row || row.archived !== archived) return;
    if (row.panelOnly && ![...this.claudeTabs(true).values()].includes(row.id)) return;
    const extension = vscode.extensions.getExtension('anthropic.claude-code');
    if (!extension) return vscode.commands.executeCommand('workbench.extensions.search', '@id:anthropic.claude-code');
    try {
      await extension.activate();
      const current = this.claudeRow(id);
      if (current?.sessionId !== row.sessionId || current.archived !== archived) return;
      await vscode.commands.executeCommand('claude-vscode.editor.open', row.sessionId, undefined, vscode.ViewColumn.Active);
    } catch {
      throw new Error('Could not open this conversation in Claude Code. Update Claude Code or select the chat from its Session History.');
    }
    if (!archived && this.model.preferences.claude?.[id]?.unread) await this.changeClaude(id, { unread: false });
  }

  openModelDefaults() {
    this.defaultsPending = !this.ready || !this.visible;
    if (!this.defaultsPending) void this.view.webview.postMessage({ type: 'openModelDefaults' });
  }

  async handleModels(message) {
    const view = this.view;
    const reply = (data) => view?.webview.postMessage({ type: 'modelOptions', request: message.request, ...data });
    try {
      if (!this.model.scope.folders.length) throw new Error(this.model.scope.message);
      if (message.type === 'loadModels') {
        this.modelSelection = undefined;
        this.modelRequest = message.request;
        const client = this.model.backend();
        // Model visibility is read at server startup. A fresh reader also sees edits from other local clients.
        const reader = new Codex(vscode.extensions.getExtension('openai.chatgpt').extensionPath, this.model.context.extension.packageJSON.version);
        let defaults;
        try { defaults = await reader.modelDefaults(message.refresh === true); } finally { reader.close(); }
        if (view !== this.view || client.closed || this.modelRequest !== message.request) return;
        const models = defaults.models.map((m) => ({ id: m.model, label: m.displayName || m.model,
          defaultEffort: m.defaultReasoningEffort, efforts: m.supportedReasoningEfforts.map((e) => e.reasoningEffort) }));
        for (const m of models) if (!m.efforts.length && m.defaultEffort) m.efforts.push(m.defaultEffort);
        if (!models.length) throw new Error('Codex has no available models for this provider.');
        this.modelSelection = { client, models, request: message.request, defaults };
        return reply({ models, enabled: defaults.enabled, editable: defaults.editable,
          current: defaults.model || defaults.models.find((m) => m.isDefault)?.model, effort: defaults.effort });
      }
      const state = this.modelSelection;
      const choice = state?.models.find((m) => m.id === message.model);
      if (!state || state.client.closed || state.request !== message.request || !choice?.efforts.includes(message.effort)) {
        throw new Error('Reopen the settings to load the available models and efforts.');
      }
      const selected = message.enabled;
      if (!Array.isArray(selected) || !selected.includes(choice.id)) throw new Error('Keep the default model in the list.');
      const changed = state.defaults.expanded || state.defaults.enabled.length !== selected.length || selected.some((id) => !state.defaults.enabled.includes(id));
      this.modelSelection = undefined;
      const result = await state.client.saveModelDefaults(choice.id, message.effort, state.defaults.version,
        changed ? { defaults: state.defaults, selected } : undefined);
      return reply({ saved: true, message: result.overriddenMetadata ? 'Saved. A higher-priority configuration overrides these defaults.' :
        changed ? 'Saved. Reload the VS Code window to update the chat picker.' : 'Saved ' + choice.label + ' · ' + message.effort + ' for new chats.' });
    } catch (error) { return reply({ error: error.message }); }
  }

  publish(type, html, extra = {}) {
    if (!this.ready || !this.visible) return;
    const message = { type, html, ...extra };
    const key = JSON.stringify(message);
    if (key === this.last[type]) return;
    this.last[type] = key;
    void this.view.webview.postMessage(message);
  }

  renderDetails() {
    if (!this.ready || !this.visible) return;
    const details = this.model.details;
    const now = Date.now();
    const limits = details?.limits;
    const reminder = reminders.reminder('codex', limits?.accountId, availableReset(limits, now), now);
    this.publish('details', details ? detailsHtml({ ...details, busy: this.model.detailsBusy, period: this.usagePeriod,
      reminder, autoReset: this.model.autoResetEnabled?.() }, now) : '', {
      open: !!details, busy: !!(details?.loading || this.model.detailsBusy),
    });
  }

  renderUsage() {
    this.stopReminder?.();
    this.stopReminder = undefined;
    clearTimeout(this.resetTimer);
    if (!this.ready || !this.visible) return;
    const { scope, usageRows, accountLabel, resetLimits } = this.model;
    const enabled = scope.folders.length > 0;
    const now = Date.now();
    const credit = enabled && availableReset(resetLimits, now);
    const item = reminders.reminder('codex', resetLimits?.accountId, credit, now);
    const { warning, delay } = resetExpiry(credit, now);
    this.stopReminder = reminders.watch(item, () => {
      this.renderUsage();
      this.renderDetails();
    });
    if (warning) {
      const auto = this.model.autoResetEnabled?.();
      warning.key = item.key;
      warning.label = 'Reset expires in ' + warning.remaining + (auto ? ' (auto)' : '');
      warning.description = warning.deadline + (auto ? '. Auto-use is on for the final 10 minutes' : '') + '. View usage details';
    }
    this.publish('usage', usageHtml(enabled ? usageRows : [{ label: scope.message }], accountLabel, enabled, now, this.model.usageChecked),
      { warning: item?.hidden ? undefined : warning, top: vscode.workspace.getConfiguration('workspaceChats').get('usagePosition') === 'top' });
    if (delay) {
      this.resetTimer = setTimeout(() => {
        this.renderUsage();
        if (this.model.details) this.renderDetails();
      }, item?.hidden ? item.nextPhase : delay);
    }
  }

  renderFirstUse() {
    const settings = vscode.workspace.getConfiguration('workspaceChats');
    const { codexInstalled, claudeInstalled } = this.model.providers;
    const suggestClaude = !codexInstalled &&
      settings.inspect('claude.enabled')?.globalValue === undefined && settings.inspect('codex.enabled')?.globalValue === undefined;
    this.publish('firstUse', '', { show: !this.model.context.globalState.get('workspaceChats.setupComplete'),
      codex: !suggestClaude && userSetting('codex.enabled'), claude: (suggestClaude && claudeInstalled) || userSetting('claude.enabled'),
      orchestrator: bridgeWorkspace(vscode) ? !!bridgeTarget(vscode) : undefined,
      emoji: userSetting('autoTitleEmoji'), sections: userSetting('codex.syncGroups'), claudeGroups: userSetting('claude.syncGroups') });
  }

  claudeEnabled() {
    return this.model.providers.claude;
  }

  showClaudeDetails() {
    if (!this.claudeEnabled()) return;
    if (this.ready && this.visible) return this.view.webview.postMessage({ type: 'openClaudeDetails' });
    this.claudeDetailsPending = true;
  }

  codexProviderMark() {
    if (this.codexMark === undefined) {
      const extension = vscode.extensions.getExtension('openai.chatgpt');
      try {
        const svg = fs.readFileSync(path.join(extension.extensionPath, 'resources', 'blossom-black.svg'));
        this.codexMark = '<img class="provider-mark" alt="Codex" data-tooltip="Codex" src="data:image/svg+xml;base64,' + svg.toString('base64') + '">';
      } catch {
        this.codexMark = '<span class="provider-name">Codex</span>';
      }
    }
    return this.codexMark;
  }

  archiveReport() {
    if (!this.claudeEnabled()) return 'Claude is disabled in Workspace Chats.';
    if (this.claudeScope !== this.model.scope || this.archiveUnavailable || !this.nativeArchive) {
      return 'Claude archive unavailable. Could not read the Claude Code archive in this VS Code profile.';
    }
    const matches = [...this.claudeRows.values()].filter(row => this.nativeArchive.has(row.sessionId)).length;
    const visible = this.model.preferences.archived || (!this.model.preferences.archiveVisibilityChosen && matches > 0);
    const status = this.claudeFailed ? 'Some transcripts could not be read.' :
      matches && !visible ? 'Turn on Show archived chats in the More menu.' :
      matches ? 'Clear search and expand Archived to see the matches.' :
      'Only local chats matching this workspace can appear.';
    return `Claude archive · ${this.nativeArchive.size} in this profile · ${matches} matched in this workspace · ${this.claudeRows.size} local chats. ${status}`;
  }

  async refreshClaude(force = false) {
    const scope = this.model.scope;
    if (!this.claudeEnabled() || !scope.folders.length) {
      this.claudeCache = new Map();
      this.claudeRows.clear();
      this.nativeArchive = undefined;
      this.claudeAwaiting = undefined;
      this.claudeScope = undefined;
      this.claudeFailed = false;
      this.groupDrafts.clear();
      this.claudeFlight = undefined;
      return;
    }
    // Coalesce manual refreshes behind the current scan so an archive change
    // that arrives during discovery gets a fresh profile read.
    if (this.claudeFlight === scope) {
      if (!force) return;
      return this.queuedClaude ??= this.claudeTask.then(() => {
        if (scope === this.model.scope && this.claudeEnabled()) return this.refreshClaude(true);
      });
    }
    this.claudeFlight = scope;
    this.queuedClaude = undefined;
    return this.claudeTask = this.scanClaude(scope, this.claudeCache);
  }

  async scanClaude(scope, cache) {
    try {
      let result;
      try { result = await loadClaude(scope.folders, cache); }
      catch {
        if (scope !== this.model.scope || cache !== this.claudeCache || !this.claudeEnabled()) return;
        if (this.claudeScope !== scope) {
          this.claudeRows.clear();
          this.claudeAwaiting = undefined;
        }
        this.claudeScope = scope;
        this.archiveUnavailable = true;
        this.claudeFailed = true;
        this.renderStartup();
        this.renderChats();
        return;
      }
      const { rows, failed } = result;
      if (scope !== this.model.scope || cache !== this.claudeCache || !this.claudeEnabled()) return;
      const finished = [...rows.values()].filter(row => row.display === 'finished' &&
        ['running', 'waiting'].includes(this.claudeRows.get(row.id)?.display) &&
        !this.model.preferences.claude?.[row.id]?.archived);
      this.claudePanels = readPanels(this.model.context?.storageUri?.fsPath);
      includeOpenPanels(rows, vscode.window.tabGroups.all.flatMap(g => g.tabs), this.claudePanels, scope.folders[0]);
      const storage = this.model.context?.globalStorageUri?.fsPath;
      let savedArchive = readArchived(storage);
      if (storage && !savedArchive) {
        await new Promise(resolve => setTimeout(resolve, 250));
        if (scope !== this.model.scope || cache !== this.claudeCache || !this.claudeEnabled()) return;
        savedArchive = readArchived(storage);
      }
      this.claudeRows = rows;
      if (this.claudeScope !== scope) this.claudeAwaiting = undefined;
      this.archiveUnavailable = !savedArchive;
      this.nativeArchive = savedArchive ?? (this.claudeScope === scope ? this.nativeArchive : undefined);
      this.claudeScope = scope;
      this.claudeFailed = failed;
      let changed = this.followClaudeGroups();
      if (savedArchive) {
        this.claudeAwaiting ??= new Set(); // A readable profile without a saved list has no groups.
        if (followClaudeArchive(this.model.preferences.claude, rows, savedArchive)) changed = true;
      }
      if (followClaudeTitles(this.model.preferences.claude, rows)) changed = true;
      if (changed) await this.model.save();
      if (scope !== this.model.scope || !this.claudeEnabled()) return;
      if (this.groupDrafts.size) await this.assignClaudeDrafts();
      for (const row of finished) {
        const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
        if (!vscode.window.state.focused || !tab?.input?.viewType?.endsWith('claudeVSCodePanel') || this.claudeTabs().get(tab) !== row.id) {
          void this.changeClaude(row.id, { unread: true }).catch(() => {});
        }
      }
      void this.checkClaudeUsage();
      if (this.model.startupPhase === 'loading') this.renderStartup();
      else this.renderProviders();
      this.renderChats();
      void this.model.listArchive?.();
    } finally {
      if (cache === this.claudeCache && scope === this.claudeFlight) this.claudeFlight = undefined;
    }
  }

  claudeProviderMark() {
    if (this.claudeMark === undefined) {
      try {
        const extension = vscode.extensions.getExtension('anthropic.claude-code');
        const svg = fs.readFileSync(path.join(extension.extensionPath, 'resources', 'claude-logo.svg'));
        this.claudeMark = '<img class="claude-mark" alt="Claude" data-tooltip="Claude" src="data:image/svg+xml;base64,' + svg.toString('base64') + '">';
      } catch { this.claudeMark = '<span class="provider-name">Claude</span>'; }
    }
    return this.claudeMark;
  }

  async checkClaudeUsage(force = false, interactive = false) {
    const scope = this.model.scope;
    const storage = this.model.context.globalState;
    const key = 'workspaceChats.lastClaudeUsageFolder';
    const saved = storage.get(key);
    // Claude account limits are not project-specific. Never accept a folder trust dialog.
    let cwd = scope.noFolder && typeof saved === 'string' && path.isAbsolute(saved) ? saved : scope.folders[0];
    if (!this.claudeEnabled() || !cwd || !scope.folders.length || !this.visible || !this.ready || this.usageCheck) return;
    if (this.authFlight) return;
    if (force || Date.now() - (this.lastAuth || 0) >= claudeUsage.refreshInterval) {
      this.authFlight = true;
      let account;
      try { account = await claudeUsage.readAccount(vscode, cwd); }
      finally { this.authFlight = false; }
      if (scope !== this.model.scope || !this.claudeEnabled() || !this.visible || !this.ready) return;
      if (this.claudeAccount?.identity !== account?.identity) {
        this.accountWindows = this.checkedClaude = this.lastAttempt = undefined;
      }
      this.claudeAccount = account;
      this.lastAuth = Date.now();
    }
    const root = this.model.context.globalStorageUri?.fsPath;
    const dir = root && this.claudeAccount ? path.join(root, this.claudeAccount.identity) : undefined;
    const adopt = () => {
      const snapshot = claudeUsage.readSnapshot(dir);
      if (!snapshot || snapshot.checked < (this.checkedClaude || 0)) return false;
      this.accountWindows = snapshot.rows;
      this.checkedClaude = snapshot.checked;
      return true;
    };
    const expired = this.accountWindows?.some(row => row.reset && row.reset <= Date.now());
    const interval = expired || !this.accountWindows?.length ? 60000 : claudeUsage.refreshInterval;
    if (!force && adopt()) { this.renderProviders(); return; }
    if (!force && Date.now() - (this.lastAttempt || 0) < interval) return;
    const release = force ? () => {} : claudeUsage.claimProbe(dir);
    if (!release) return; // Another window is checking. Pick up its result on the next poll.
    const check = this.usageCheck = new AbortController();
    this.lastAttempt = Date.now();
    this.renderProviders();
    try {
      if (interactive && scope.noFolder && !this.accountWindows?.length) {
        const selected = await vscode.window.showOpenDialog({
          title: 'Choose a folder already trusted by Claude Code for account limits only',
          openLabel: 'Check Claude usage', canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
          defaultUri: vscode.Uri.file(cwd)
        });
        if (!selected?.length || selected[0].scheme !== 'file' || check.signal.aborted || scope !== this.model.scope) return;
        cwd = selected[0].fsPath;
      }
      let rows;
      try { rows = await claudeUsage.readUsage(vscode, cwd, check.signal); }
      catch { rows = []; }
      if (check.signal.aborted || scope !== this.model.scope) return;
      if (!rows.length && adopt()) return;
      this.accountWindows = rows;
      this.checkedClaude = rows.length ? Date.now() : undefined;
      if (rows.length) {
        if (cwd !== saved) void storage.update(key, cwd).then(undefined, () => {});
        await claudeUsage.shareSnapshot(dir, this.checkedClaude, rows);
      }
    } finally {
      release();
      if (check === this.usageCheck) {
        this.usageCheck = undefined;
        this.renderProviders();
      }
    }
  }

  claudeFirst() {
    return vscode.workspace.getConfiguration('workspaceChats').get('firstProvider') === 'claude';
  }

  renderProviders() {
    const claude = this.claudeEnabled();
    const rows = this.claudeScope === this.model.scope ? [...this.claudeRows.values()] : [];
    const totals = rows.map(row => row.tokens).filter(Number.isFinite);
    let total = totals.length ? compactTokens.format(totals.reduce((a,b) => a+b, 0)) + ' workspace tokens' : 'No recorded workspace tokens';
    if (this.claudeFailed || totals.length < rows.length) total += ' (partial)';
    if (!claude) {
      this.usageCheck?.abort();
      this.claudeAccount = this.lastAuth = this.usageCheck = this.lastAttempt = this.accountWindows = this.checkedClaude = undefined;
    }
    const windows = this.accountWindows || [];
    const status = this.usageCheck ? 'Checking limits…' : this.checkedClaude ?
      checkedTime(this.checkedClaude) :
      'Plan limits unavailable';
    this.publish('providers', claudeUsage.meters(windows), { ...this.model.providers, claudeSync: claude && (this.claudeLocal() || this.unsyncedArchive().length > 0), total, status, account: this.claudeAccount?.label || 'Claude',
      orchestrator: !!bridgeTarget(vscode),
      claudeFirst: this.claudeFirst(), noFolder: !!this.model.scope.noFolder, checking: !!this.usageCheck, codexMark: claude && this.model.providers.codex && this.codexProviderMark(), claudeMark: claude && this.model.providers.codex && this.claudeProviderMark() });
  }

  renderStartup() {
    this.renderProviders();
    this.renderRowLayout();
    this.renderFirstUse();
    // Only relax the presentation gate. Codex actions still await its own startup.
    const partial = this.model.startupPhase === 'loading' && this.claudeEnabled() && this.claudeScope === this.model.scope;
    this.publish('startup', '', { phase: partial ? 'ready' : this.model.startupPhase, message: this.model.startupMessage ||
      (this.model.providers.codex && !this.model.providers.claude ? 'Loading Codex…' : 'Loading Codex and Claude chats…') });
    if (this.claudeDetailsPending && this.ready && this.visible) {
      this.claudeDetailsPending = false;
      this.showClaudeDetails();
    }
  }

  renderRowLayout() {
    const width = vscode.workspace.getConfiguration('workspaceChats').get('chatRowWrapWidth');
    this.publish('rowLayout', '', { width: Number.isSafeInteger(width) && width >= 0 ? width : 350 });
  }

  renderChats() {
    const rows = new Map(this.model.rows);
    for (const [id, preview] of this.model.archivePreviews ?? []) rows.set(id, preview);
    const state = historyState(this.model, this.claudeScope, this.claudeFailed, true);
    if (state) this.title = 'Workspace Chats';
    else if (this.model.hasChatSnapshot) {
      let count = [...rows.values()].filter(row => !row.archived).length;
      if (this.claudeScope === this.model.scope && this.claudeEnabled()) {
        for (const [id, row] of this.claudeRows) {
          if (!this.model.preferences.claude?.[id]?.archived && !this.archivedByClaude(row)) count++;
        }
      }
      const title = count + (count === 1 ? ' chat' : ' chats');
      if (this.title !== title) this.title = title;
    }
    if (!this.ready || !this.visible) return;
    this.renderTitleRefresh();
    const tree = this.model.tree;
    const { codex, claude: showClaude } = this.model.providers;
    const providerMark = showClaude && codex ? this.codexProviderMark() : '';
    const autoArchive = this.autoArchive();
    const archived = this.archiveShown();
    if (showClaude && this.claudeScope === this.model.scope) {
      const matches = this.claudeTabs();
      for (const id of this.claudeRows.keys()) {
        const row = this.claudeRow(id);
        if (row && (!row.archived || archived)) rows.set(id, row);
      }
      for (const group of vscode.window.tabGroups.all) {
        for (const tab of group.tabs) {
          if (!tab.input?.viewType?.endsWith('claudeVSCodePanel')) continue;
          const row = rows.get(matches.get(tab));
          if (row) {
            row.open = true;
            row.active = group.isActive && tab.isActive;
          }
        }
      }
    }
    const groupButtons = providerMark ? providerGroupActions(providerMark, this.claudeProviderMark(), this.claudeFirst()) :
      codex ? groupActions : showClaude ? claudeGroupActions : actionButtons([['rename', 'Rename group', renameIcon]]);
    const children = parent => treeNodes({ rows, scope: this.model.scope, preferences: { ...this.model.preferences, archived } }, parent);
    const ranks = new Map(sortChats([...rows.values()], this.model.preferences).map((r, i) => [r.id, i]));
    const emojiRules = new Map();
    const render = (node, group = '') => {
      const item = tree.getTreeItem(node, rows);
      if (node.kind === 'notice') return '<div class="notice">' + esc(item.label) + '</div>';
      const isGroup = node.kind === 'group';
      const chat = rows.get(node.id);
      const claude = chat?.provider === 'Claude';
      let facets = '';
      if (!isGroup && chat) {
        const state = chat.display;
        const waiting = ['waiting', 'approval'].includes(state);
        let status = '';
        if (waiting) status = 'waiting';
        else if (state === 'running') status = 'working';
        else if (state === 'finished' || state === 'unseen' || chat.completed || chat.observation?.status === 'completed') status = 'completed';
        facets = (state === 'unread' || state === 'unseen' ? ' data-unread' : '') +
          ' data-status="' + status + '" data-tab="' + (chat.open || this.model.openIds.has(node.id) ? 'open' : 'closed') +
          '" data-rank="' + ranks.get(node.id) + '"';
      }
      const id = esc(node.id);
      const pin = !isGroup && this.model.preferences.pins.includes(node.id)
        ? `<svg class="chat-pin" data-tooltip="Pinned chat" aria-hidden="true" viewBox="0 0 16 16"><path d="${menuIcons.pin}"/></svg>` : '';
      const writer = chat?.externalWriter;
      const pending = !!this.model.preferences.pendingArchives?.[node.id];
      const archiveHint = pending ? 'Archive queued until Codex releases the chat.' : '';
      const commands = rowCommands(this.model, node.id, chat).join(' ');
      const icon = isGroup ? `<span class="caret"></span><svg class="group-icon" aria-hidden="true" viewBox="0 0 16 16"><path fill="none" stroke="currentColor" d="${node.id === ':archived' ? archivePath : folderPath}"/></svg>` :
        '<img width="16" height="16" alt="" src="' + esc(item.iconPath.toString(true)) + '">';
      const preview = this.model.archivePreviews?.get(node.id);
      const moving = preview ? { label: preview.archived ? 'Archived' :
        this.model.preferences.groups.find(g => g.id === group)?.label ?? 'Ungrouped' } :
        !isGroup && this.pendingClaudeMoves?.get(node.id);
      const movingText = moving && (moving.waiting ? 'Waiting to move to ' : 'Moving to ') + moving.label + '…';
      const lockText = writer?.name ?'Locked by another process (' + writer.name + ', PID ' + writer.pid + ').' : writer ? 'Locked by another process.' : '';
      // Rename and search read the label text. Keep decoration out of it.
      const emoji = this.sidebarEmoji(chat, emojiRules);
      let title = '<span class="label"' + (emoji ? ' data-emoji="' + esc(emoji) + '"' : '') + '>' + esc(item.label) + '</span>';
      if (writer) title = '<span class="locked-title">' + title + '<span class="chat-lock" data-tooltip="' + esc(lockText) +
        '" aria-hidden="true"><svg viewBox="0 0 16 16"><rect x="3" y="7" width="10" height="7.5" rx="1.5"/>' +
        '<path d="M5 7V5a3 3 0 0 1 6 0v2M8 10v1.5"/></svg></span></span>';
      const hover = item.chatHover;
      const tip = hover ? '<template><div>' + esc(hover.title) + '</div><div>' + esc(hover.summary) +
        '</div>' + hover.html + '<div class="chat-footer">' + esc([hover.footer, archiveHint].filter(Boolean).join('\n')) +
        '</div></template>' : '';
      const mark = chat && providerMark && !moving ? (claude ? this.claudeProviderMark() : providerMark) : '';
      const summary = pin + esc(item.description);
      const row = '<div role="treeitem" tabindex="-1" aria-selected="false" aria-level="' + (group ? 2 : 1) +
        '" data-kind="' + node.kind + '" data-id="' + id + '" data-group="' + esc(group) +
        '"' + facets + ' data-commands="' + (moving ? '' : commands) + '" data-tooltip="' + esc([movingText || item.tooltip || item.label, archiveHint].filter(Boolean).join('\n')) +
        '" aria-label="' + esc([item.accessibilityInformation?.label || item.label, movingText, lockText, archiveHint].filter(Boolean).join(', ')) + '"' +
        (preview ? ' aria-busy="true"' : isGroup ? ' aria-expanded="true"' + (item.contextValue === 'customGroup' ? ' data-reorder' : '') : chat?.archived ? '' : chat?.panelOnly ? ' data-claude="true"' : moving ? ' data-claude="true" data-claude-moving aria-busy="true"' :
          claude ? ' data-claude="true" data-movable="true"' : ' data-movable="true"') +
        '>' + (moving ? '' : tip) + icon + title + '<span class="meta">' + (moving ? '<span class="move-spinner" aria-hidden="true"></span>' + esc(movingText) :
        mark ? '<span class="chat-summary">' + summary + '</span>' + mark : summary) + '</span>' +
        (moving ? '' : item.contextValue === 'customGroup' ? groupButtons : chat && !chat.panelOnly ?
          (chat.archived ? (chat.nativeArchived ? nativeArchivedActions : archivedActions) : pending ? pendingActions : writer ? lockedActions : rowActions) : '') + '</div>';
      return isGroup ? '<div class="chat-group" role="presentation">' + row + '<div role="group">' +
        children(node).map((child) => render(child, node.id)).join('') + '</div></div>' : row;
    };
    const active = [...rows.values()].find(row => row.provider === 'Claude' && row.active && !row.archived)?.id ?? this.model.editorChatId;
    const { sort } = this.model.preferences;
    // A phone driving the native app reports the same origin as a desktop chat.
    // Seed on first display so old history and restores don't move the viewport.
    if (this.desktopScope !== this.model.scope) {
      this.desktopScope = this.model.scope;
      this.desktopSince = undefined;
      this.desktopIds = new Set();
    }
    let arrival;
    if (codex && this.model.hasChatSnapshot) {
      for (const row of this.model.rows.values()) {
        if (!row.desktop || this.desktopIds.has(row.id)) continue;
        this.desktopIds.add(row.id);
        if (!row.archived && row.created >= this.desktopSince && !this.model.openIds.has(row.id) &&
            (!arrival || row.created > arrival.created)) arrival = row;
      }
      this.desktopSince ??= Math.floor(Date.now() / 1000);
    }
    this.publish('chats', children().map((node) => render(node)).join(''), {
      desktopArrival: arrival?.id,
      history: state || historyState(this.model, this.claudeScope, this.claudeFailed, rows.size),
      title: this.title, activeChatId: rows.has(active) ? active : null,
      sortLabel: (sortOptions.find((option) => option.sort === sort) || sortOptions[0]).label,
      showArchived: archived, autoArchive,
    });
  }

  dispose() { this.stopReminder?.(); clearTimeout(this.resetTimer); this.usageCheck?.abort(); this.view = undefined; this.ready = false; }

  renderTitleRefresh() {
    if (this.ready && this.visible) this.publish('titleRefresh', '', { target: this.model.titleRefreshTarget() ?? null });
  }
}

module.exports = { SidebarView, historyState, followClaudeArchive };
