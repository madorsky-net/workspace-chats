'use strict';

const vscode = require('vscode');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { syncSections, queueSectionCleanup, initializeSectionUpgrade, upgradePending } = require('./sections');
const { Codex } = require('./rpc');
const { SidebarView } = require('./sidebar');
const { availableReset, dailyAllowance } = require('./usageDetails');
const { resetDelay, useReset } = require('./autoReset');
const { placeholderTitle } = require('./titleEmoji');
const { DailyRates } = require('./dailyRates');
const { Activity, reconcileWriter } = require('./activity');
const { validId, plain, displayState, usageRows, sortOptions } = require('./catalog');
const { editorType, ChatTree, openEditor, activeChat, tabChatId, bindNativeChat, openChatIds, sessionUri } = require('./views');
const { loadMarkers, showStatusKey } = require('./markers');

const stateKey = 'workspaceChats.organizer.v1';
const lastChatKey = 'workspaceChats.lastViewedChat';
const { startupPanelTimeout } = require('./startupRecovery');
const archiveReleaseWaitMs = 20000;
const defaults = () => ({ groups: [], assignments: {}, pins: [], sort: 'updated', archived: false, seen: {} });

function providerSelection(settings, codexInstalled, claudeInstalled) {
  const codex = settings.get('enableCodex', true);
  const claude = settings.get('enableClaude', false);
  return { codex: codex && codexInstalled, claude: claude && claudeInstalled,
    codexInstalled, claudeInstalled, missingCodex: codex && !codexInstalled, missingClaude: claude && !claudeInstalled };
}

function providers() {
  return providerSelection(vscode.workspace.getConfiguration('workspaceChats'),
    !!vscode.extensions.getExtension('openai.chatgpt'), !!vscode.extensions.getExtension('anthropic.claude-code'));
}

function workspaceScope(useCodex = true) {
  const folders = vscode.workspace.workspaceFolders || [];
  if (!vscode.workspace.isTrusted) return { folders: [], message: 'Trust this workspace to browse its chats.' };
  const wsl = useCodex && process.platform === 'win32' && vscode.workspace.getConfiguration('chatgpt').get('runCodexInWindowsSubsystemForLinux');
  if (vscode.env.remoteName || wsl || folders.some((f) => f.uri.scheme !== 'file')) {
    return { folders: [], message: 'Workspace Chats requires local folders and local providers.' };
  }
  if (!folders.length) {
    const home = require('node:os').homedir();
    if (!home || !path.isAbsolute(home) || home === path.parse(home).root)
      return { folders: [], message: 'Could not identify your local home folder.' };
    return { folders: [home], noFolder: true };
  }
  return { folders: folders.map((f) => f.uri.fsPath) };
}

class Sidebar {
  constructor(context) {
    this.context = context;
    this.preferences = Object.assign(defaults(), context.workspaceState.get(stateKey));
    this.preferences.sectionMoves ??= Object.fromEntries(Object.keys(this.preferences.assignments).filter(validId)
      .map(id => [id, { migrate: true }]));
    this.tree = new ChatTree(this);
    this.icons = loadMarkers();
    this.openIds = openChatIds(vscode.window.tabGroups.all);
    this.editorChatId = activeChat(false);
    this.rows = new Map();
    this.epoch = 0;
    this.activity = new Activity();
    this.fallback = new Map();
    this.usageRows = [];
    this.reading = new Map();
    this.sessions = new SidebarView(this, context.extensionUri);
    this.rates = new DailyRates(context.globalState, () => this.sessions.renderChats());
    const configureRates = () => this.rates.configure(vscode.workspace.getConfiguration('workspaceChats').get('apiCostCurrency'));
    void configureRates();
    const refreshVisible = () => {
      if (this.sessions.visible || this.newTitleTabs?.has(activeChat(false))) void this.refresh();
      else {
        if (this.autoResetEnabled()) void this.refreshUsage(false);
        if (this.nativeDrafts?.size || (this.scope?.folders.length && Object.keys(this.preferences.pendingArchives || {}).length)) {
          void this.refreshHistory();
        }
      }
    };
    const syncTab = () => {
      if (!this.providers.codex) {
        if (this.providers.claude) {
          this.tree.event.fire();
          void this.rememberChat(this.activeLastChat());
        }
        return;
      }
      const ids = openChatIds(vscode.window.tabGroups.all);
      this.syncNativeDrafts();
      for (const id of ids) if (this.preferences.pendingArchives?.[id]) void this.cancelArchive(id);
      const active = activeChat(false);
      for (const id of this.openIds) if (!ids.has(id)) this.newTitleTabs.delete(id);
      if (this.sessions.claudeRows.size || active !== this.editorChatId || ids.size !== this.openIds.size || [...ids].some((id) => !this.openIds.has(id))) {
        this.editorChatId = active;
        this.openIds = ids;
        this.tree.event.fire();
      }
      void this.recordActive();
      void this.rememberChat(this.activeLastChat());
      this.updateTabTitleOffer();
    };
    const syncLook = () => { this.icons = loadMarkers(); this.tree.event.fire(); };
    this.disposables = [
      this.rates,
      vscode.window.registerWebviewViewProvider('workspaceChats.sessions', this.sessions),
      this.tree.onDidChangeTreeData(() => this.sessions.renderChats()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.changeScope()),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.changeScope()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('workspaceChats.apiCostCurrency')) void configureRates();
        if (e.affectsConfiguration('chatgpt.runCodexInWindowsSubsystemForLinux') ||
            e.affectsConfiguration('workspaceChats.enableCodex') || e.affectsConfiguration('workspaceChats.enableClaude')) {
          this.changeScope();
          return;
        }
        if (e.affectsConfiguration('workspaceChats.syncWorkspaceGroups') || e.affectsConfiguration('workspaceChats.autoTitleEmoji')) {
          this.sessions.renderFirstUse();
          refreshVisible();
        }

        if (e.affectsConfiguration('workspaceChats.autoTitleEmoji') || e.affectsConfiguration('workspaceChats.titleEmojiRules') ||
          e.affectsConfiguration('workspaceChats.apiCostCurrency')) this.sessions.renderChats();
        if (e.affectsConfiguration('workspaceChats.usagePosition')) this.renderUsage();
        if (e.affectsConfiguration('workspaceChats.autoUseCodexReset')) {
          this.scheduleReset(this.resetLimits);
          this.renderUsage();
          this.sessions.renderDetails();
          if (this.autoResetEnabled()) void this.refreshUsage(true);
        }
        if (e.affectsConfiguration('workspaceChats.firstProvider')) {
          this.sessions.renderProviders();
          this.sessions.renderChats();
        }
        if (e.affectsConfiguration('workspaceChats.chatRowWrapWidth')) this.sessions.renderRowLayout();
        if (e.affectsConfiguration('claudeCode.newLook')) syncLook();
      }),
      vscode.extensions.onDidChange(() => {
        const next = providers();
        if (next.codexInstalled !== this.providers.codexInstalled || next.claudeInstalled !== this.providers.claudeInstalled) this.changeScope();
      }),
      vscode.window.onDidChangeActiveColorTheme(syncLook),
      vscode.window.tabGroups.onDidChangeTabs(syncTab), vscode.window.tabGroups.onDidChangeTabGroups(syncTab),
      vscode.window.onDidChangeWindowState((s) => { syncTab(); if (s.focused) refreshVisible(); }),
    ];
    this.poll = setInterval(refreshVisible, 7000);
    this.changeScope();
    const restored = vscode.window.tabGroups.all.flatMap(group => group.tabs.filter(tabChatId));
    if (this.providers.codex) void this.startEditors(restored);
    else if (this.providers.claude) void this.restoreLastChat();
  }

  // The active editor's chat: a Codex editor, or a Claude tab matched by its saved session ID.
  activeLastChat() {
    const codex = activeChat(false);
    if (codex || !this.providers?.claude) return codex;
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (tab?.input?.viewType?.endsWith('claudeVSCodePanel')) return this.sessions.claudeTabs(true).get(tab);
  }

  // Claude history loads separately from Codex. Wait for this workspace's rows.
  async claudeReady() {
    for (let n = 0; n < 40 && this.sessions.claudeScope !== this.scope; n++) {
      await this.sessions.refreshClaude();
      if (this.sessions.claudeScope !== this.scope) await new Promise(resolve => setTimeout(resolve, 150));
    }
    return this.sessions.claudeScope === this.scope;
  }

  async rememberChat(id) {
    if (!id || this.restoringChat || !this.scope?.folders.length || this.lastCandidate === id) return;
    this.lastCandidate = id;
    const epoch = this.epoch;
    try {
      const row = id.startsWith('claude:') ? this.sessions?.claudeRow(id) : this.rows.get(id) ?? await this.member(id, false);
      if (row && !row.archived && epoch === this.epoch && this.lastCandidate === id &&
          this.context.workspaceState.get(lastChatKey) !== id) {
        await this.context.workspaceState.update(lastChatKey, id);
      }
    } catch {
      if (this.lastCandidate === id && this.epoch === epoch) this.lastCandidate = undefined;
    }
  }

  async startEditors(restored) {
    const epoch = this.epoch;
    await this.restoreLastChat();
    const mode = () => vscode.workspace.getConfiguration('workspaceChats').get('reopenRestoredChatsOnStartup');
    const enabled = () => !this.closed && this.epoch === epoch && this.scope.folders.length &&
      ['always', 'onTimeout'].includes(mode());
    if (!restored.length || !enabled()) return;
    if (this.startupPhase === 'loading') await this.refreshHistory();
    if (this.startupPhase !== 'ready' || !enabled()) return;
    if (mode() === 'onTimeout') {
      const log = vscode.Uri.joinPath(this.context.logUri, '..', 'openai.chatgpt', 'Codex.log');
      const since = Date.now() - process.uptime() * 1000;
      if (log.scheme !== 'file' || !await startupPanelTimeout(log.fsPath, since, enabled)) return;
    }
    if (!enabled()) return;
    this.restoringChat = true;
    try {
      // VS Code can replace a Tab object while restoring its editor group.
      // Resolve the startup conversations against the current layout once.
      const ids = new Set(restored.map(tabChatId));
      const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs.filter(tab => ids.has(tabChatId(tab))));
      for (const tab of tabs) {
        if (!enabled()) break;
        try { await this.recreateRestoredTab(tab); }
        catch (error) { console.warn('Workspace Chats could not reopen a restored editor.', error); }
      }
    } finally {
      this.restoringChat = false;
      if (enabled()) {
        await this.rememberChat(activeChat(false));
        void this.recordActive();
      }
    }
  }

  async recreateRestoredTab(tab) {
    const groups = vscode.window.tabGroups;
    const group = groups.all.find(g => g.tabs.includes(tab));
    const eligible = () => {
      const row = this.rows.get(tabChatId(tab));
      return group?.tabs.includes(tab) && row && !row.archived && !tab.isDirty && !tab.isPinned &&
        !['running', 'approval', 'question', 'waiting', 'recorded'].includes(row.display);
    };
    if (!eligible()) return;
    const uri = tab.input.uri;
    let guard;
    try {
      // Closing the sole tab of a split can remove its editor group. Keep it alive during the swap.
      if (groups.all.length > 1 && group.tabs.length === 1) {
        const license = vscode.Uri.joinPath(this.context.extensionUri, 'LICENSE.txt');
        await vscode.commands.executeCommand('vscode.open', license, { viewColumn: group.viewColumn,
          background: true, preserveFocus: true, preview: false });
        guard = group.tabs.find(t => t.input?.uri?.toString() === license.toString());
        if (!guard || !eligible()) return;
      }
      const background = group.activeTab !== tab;
      const preview = tab.isPreview;
      const column = group.viewColumn;
      if (!await groups.close(tab, true)) return;
      await vscode.commands.executeCommand('vscode.openWith', uri, editorType, {
        viewColumn: column, background, preserveFocus: true, preview });
    } finally {
      if (guard && !guard.isDirty && group.tabs.includes(guard)) await groups.close(guard, true);
    }
  }

  async restoreLastChat() {
    const id = this.context.workspaceState.get(lastChatKey);
    const settings = vscode.workspace.getConfiguration('workspaceChats');
    const claude = typeof id === 'string' && id.startsWith('claude:');
    if (!this.scope.folders.length || !(claude ? this.providers?.claude && validId(id.slice(7)) : this.providers?.codex !== false && validId(id)) ||
        this.preferences.pendingArchives?.[id] || !settings.get('restoreLastChatOnStartup') || activeChat(false) === id) {
      return this.rememberChat(this.activeLastChat());
    }
    const initialTab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const epoch = this.epoch;
    const shouldRestore = () => epoch === this.epoch && !this.closed && (claude || this.startupPhase === 'ready') &&
      initialTab === vscode.window.tabGroups.activeTabGroup.activeTab && this.activeLastChat() !== id &&
      vscode.workspace.getConfiguration('workspaceChats').get('restoreLastChatOnStartup');
    this.restoringChat = true;
    try {
      if (claude) {
        // VS Code may already have restored this chat's native tab as the active editor.
        if (!await this.claudeReady() || !shouldRestore()) return;
        const row = this.sessions.claudeRow(id);
        if (!row || row.archived) await this.context.workspaceState.update(lastChatKey, undefined);
        else await this.sessions.handleAction({ type: 'openClaude', id });
        return;
      }
      if (this.startupPhase === 'loading') await this.refreshHistory();
      if (!shouldRestore()) return;
      const row = await this.member(id, false);
      if (!shouldRestore()) return;
      if (!row) {
        await this.context.workspaceState.update(lastChatKey, undefined);
      } else {
        await openEditor(sessionUri(id));
      }
    } catch (error) {
      console.warn('Workspace Chats could not restore the last viewed chat.', error);
      return;
    } finally {
      this.restoringChat = false;
      if (epoch === this.epoch) await this.rememberChat(this.activeLastChat());
    }
    void this.recordActive();
  }

  changeScope() {
    this.epoch++;
    this.archiveJobs = new Map();
    this.archivePreviews = new Map();
    this.newTitleTabs = new Set();
    this.nativeDrafts = new Map();
    this.offeredTitles = new Set();
    this.lastCandidate = undefined;
    this.client?.close();
    this.client = undefined;
    this.activity.close();
    this.fallback.clear();
    this.rows.clear();
    this.reading.clear();
    this.hasChatSnapshot = false;
    this.activeId = undefined;
    this.activeTurn = undefined;
    this.inFlight = undefined;
    this.usageFlight = undefined;
    this.nextUsage = 0;
    this.accountLabel = this.usageChecked = this.resetLimits = undefined;
    this.scheduleReset();
    this.closeDetails();
    this.providers = providers();
    const { codex, claude } = this.providers;
    void vscode.commands.executeCommand('setContext', 'workspaceChats.codexEnabled', codex);
    this.scope = workspaceScope(codex);
    this.openIds = codex ? openChatIds(vscode.window.tabGroups.all) : new Set();
    this.editorChatId = codex ? activeChat(false) : undefined;
    this.hasChatSnapshot = !codex && !!this.scope.folders.length;
    this.startupPhase = !this.scope.folders.length ? 'unavailable' : codex ? 'loading' : 'ready';
    if (!claude) void this.sessions.refreshClaude();
    this.startupMessage = this.scope.message;
    this.sectionWarning = undefined;
    this.usageRows = [{ label: 'Loading usage…' }];
    this.chatNotice = this.scope.message || (codex ? 'Loading workspace chats…' : undefined);
    this.sessions.title = 'Workspace Chats';
    this.sessions.renderStartup();
    this.renderUsage();
    this.tree.event.fire();
    if (upgradePending(this.context.globalState)) void this.syncGroups();
    if (this.sessions.visible) void this.refresh();
    else if (this.autoResetEnabled()) void this.refreshUsage(true);
  }

  backend() {
    if (this.providers?.codex === false) throw new Error('Enable Codex in Workspace Chats settings and install the OpenAI Codex extension.');
    if (this.client && !this.client.closed) return this.client;
    const official = vscode.extensions.getExtension('openai.chatgpt');
    if (!official) throw new Error('The official OpenAI Codex extension is required.');
    const client = new Codex(official.extensionPath, this.context.extension.packageJSON.version);
    client.noFolder = this.scope?.noFolder;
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
    client.on('titleOrTurnUpdated', (id) => {
      if (epoch === this.epoch && this.client === client && this.newTitleTabs.has(id) && activeChat(false) === id) void this.refresh();
    });
    // Live meter notifications omit account and banked reset information.
    client.on('limits', (result) => { if (epoch === this.epoch && this.client === client) this.applyUsage(result, true); });
    this.client = client;
    return client;
  }

  applyUsage(result, metersOnly = false) {
    if (!metersOnly) {
      this.resetLimits = result;
      this.scheduleReset(result);
    }
    const entries = usageRows(result);
    this.usageChecked = entries.length ? Date.now() : undefined;
    if (result?.accountId) {
      const key = 'workspaceChats.dailyAllowance';
      const previous = this.allowanceBaseline ?? this.context.globalState.get(key);
      this.allowanceBaseline = dailyAllowance(previous, result, entries, Date.now());
      if (previous !== this.allowanceBaseline) void this.context.globalState.update(key, this.allowanceBaseline);
    }
    this.usageRows = entries.length ? entries : [{ label: 'No usage data', detail: 'Codex did not report an account limit.' }];
    this.renderUsage();
  }

  renderUsage() {
    this.sessions.renderUsage();
  }

  async usageDetails() {
    if (this.providers?.codex === false) {
      await vscode.commands.executeCommand('workspaceChats.sessions.focus');
      return this.sessions.showClaudeDetails();
    }
    if (!this.scope.folders.length) throw new Error(this.scope.message);
    await vscode.commands.executeCommand('workspaceChats.sessions.focus');
    if (!this.detailsBusy) await this.loadDetails();
  }

  closeDetails() {
    this.details = undefined;
    this.sessions.renderDetails();
  }

  async loadDetails(notice) {
    const details = { loading: true };
    this.details = details;
    this.sessions.renderDetails();
    try {
      const client = this.backend();
      const [limits, activity] = await Promise.all([client.usage().catch(() => null), client.tokenUsage().catch(() => null)]);
      if (this.details !== details) return;
      Object.assign(details, { limits, activity, notice });
      if (limits) this.applyUsage(limits);
      else {
        this.resetLimits = undefined;
        this.scheduleReset();
        this.renderUsage();
      }
      details.baseline = this.allowanceBaseline;
    } finally {
      if (this.details === details) {
        details.loading = false;
        details.checked = Date.now();
        this.sessions.renderDetails();
      }
    }
  }

  autoResetEnabled() {
    return !this.closed && this.providers?.codex === true && !!this.scope?.folders.length &&
      vscode.workspace.getConfiguration('workspaceChats').inspect('autoUseCodexReset')?.globalValue === true;
  }

  scheduleReset(limits) {
    clearTimeout(this.autoTimer);
    this.autoTimer = undefined;
    if (!limits || !this.autoResetEnabled() || this.autoRunning) return;
    const credit = availableReset(limits);
    const delay = resetDelay(credit);
    // Regular account checks will pick up more distant deadlines.
    if (delay === undefined || delay > 86400000 || typeof limits.accountId !== 'string' || !limits.accountId.trim()) return;
    if (this.lastAttempt?.account === limits.accountId && this.lastAttempt.expiry === credit.expiresAt) return;
    this.autoTimer = setTimeout(() => this.autoUseReset(limits.accountId, credit), delay);
  }

  async autoUseReset(accountId, credit) {
    if (!this.autoResetEnabled() || this.detailsBusy || this.autoRunning || resetDelay(credit) !== 0) return;
    const epoch = this.epoch;
    const timer = this.autoTimer;
    this.autoRunning = true;
    let refresh = false;
    try {
      const result = await useReset({
        client: this.backend(), accountId, credit, automatic: true, dir: this.context.globalStorageUri?.fsPath,
        enabled: () => this.autoResetEnabled(),
        current: () => this.epoch === epoch && this.autoTimer === timer && !this.detailsBusy,
      });
      if (!result || this.epoch !== epoch) return;
      // A failed read or unavailable storage sent nothing. Allow the next
      // ordinary poll to retry verification, without a tight refresh loop.
      if (!result.unverified) {
        this.lastAttempt = { account: accountId, expiry: credit.expiresAt };
        refresh = true;
      }
      if (!result.skipped) {
        const message = 'Workspace Chats · Automatic Codex reset — ' + result.notice;
        if (result.applied) void vscode.window.showInformationMessage(message);
        else void vscode.window.showWarningMessage(message);
      }
    } catch {
      void vscode.window.showWarningMessage('Workspace Chats could not verify the automatic Codex reset. Check usage online.');
    } finally {
      this.autoRunning = false;
      if (refresh && epoch === this.epoch && this.autoResetEnabled()) void this.refreshUsage(true);
    }
  }

  async redeemReset() {
    const details = this.details;
    const credit = availableReset(details?.limits);
    if (!credit || this.detailsBusy) return;
    this.detailsBusy = true;
    this.sessions.renderDetails();
    try {
      const ok = 'Use one reset';
      const name = plain(credit.title, 100) || 'Codex rate-limit reset';
      const expiry = credit.expiresAt == null ? 'This credit has no expiry date.' :
        'This credit expires on ' + new Date(credit.expiresAt * 1000).toLocaleString(undefined, {
          weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
        }) + '.';
      const answer = await vscode.window.showWarningMessage('Use one banked Codex reset?', {
        modal: true, detail: name + '. ' + expiry + '\n\nUsing it restores eligible Codex allowances to 100% and restarts their refresh schedules.',
      }, ok);
      if (answer !== ok || this.details !== details) return;
      const result = await useReset({
        client: this.backend(), accountId: details.limits.accountId, credit, dir: this.context?.globalStorageUri?.fsPath,
        enabled: () => this.autoResetEnabled(), current: () => this.details === details,
      });
      if (this.details === details) await this.loadDetails(result?.notice);
    } catch {
      if (this.details === details) await this.loadDetails('Could not verify this reset. Check usage online.');
    } finally {
      this.detailsBusy = false;
      this.sessions.renderDetails();
    }
  }

  refreshUsage(force) {
    if (this.usageFlight || !force && Date.now() < this.nextUsage) return this.usageFlight;
    const epoch = this.epoch;
    this.nextUsage = Date.now() + 90000;
    const task = (async () => {
      const details = this.details && !this.details.loading && !this.detailsBusy ? this.details : undefined;
      try {
        const client = this.backend();
        const [data, account, activity] = await Promise.all([
          client.usage(), client.accountLabel().catch(() => undefined),
          details ? client.tokenUsage().catch(() => null) : null,
        ]);
        if (epoch === this.epoch) this.accountLabel = plain(account);
        if (epoch === this.epoch) this.applyUsage(data);
        if (details && this.details === details && !this.detailsBusy) {
          Object.assign(details, { limits: data, activity, checked: Date.now(), baseline: this.allowanceBaseline });
          this.sessions.renderDetails();
        }
      } catch {
        if (epoch !== this.epoch) return;
        this.accountLabel = this.usageChecked = this.resetLimits = undefined;
        this.scheduleReset();
        this.usageRows = [{ label: 'Usage unavailable', detail: 'Check Codex sign-in or refresh' }];
        this.renderUsage();
        if (details && this.details === details && !this.detailsBusy) {
          Object.assign(details, { limits: null, activity: null, baseline: undefined, checked: Date.now() });
          this.sessions.renderDetails();
        }
      }
    })();
    this.usageFlight = task;
    void task.finally(() => { if (this.usageFlight === task) this.usageFlight = undefined; });
    return task;
  }

  async refresh(force = false) {
    if (!this.scope.folders.length || this.closed) return;
    if (this.startupPhase === 'error') {
      if (!force) return;
      this.startupPhase = 'loading';
      this.startupMessage = undefined;
      this.sessions.renderStartup();
    }
    this.renderUsage();
    const claude = this.sessions?.refreshClaude?.(force);
    if (this.providers?.codex === false) return claude;
    const usage = this.refreshUsage(force);
    await Promise.all([this.refreshHistory(), usage, force ? claude : undefined]);
  }

  refreshHistory() {
    if (this.providers?.codex === false) return Promise.resolve();
    if (!this.inFlight) {
      const task = this.load(this.epoch).catch((error) => {
        if (this.inFlight === task) {
          this.chatNotice = 'Could not refresh workspace chats. ' + error.message;
          if (this.startupPhase === 'loading') {
            this.startupPhase = this.providers?.claude ? 'ready' : 'error';
            this.startupMessage = 'Could not load Codex chats. ' + error.message;
            this.sessions.renderStartup();
          }
          this.tree.event.fire();
        }
      });
      this.inFlight = task;
      void task.finally(() => { if (this.inFlight === task) this.inFlight = undefined; });
    }
    return this.inFlight;
  }

  async load(epoch) {
    const { folders } = this.scope;
    const pendingArchives = Object.entries(this.preferences.pendingArchives || {});
    if (this.startupPhase === 'loading') {
      const official = vscode.extensions.getExtension('openai.chatgpt');
      if (!official) throw new Error('The official OpenAI Codex extension is required.');
      await official.activate();
      if (epoch !== this.epoch) return;
    }
    const client = this.backend();
    const chosen = this.preferences.archived, showArchive = this.sessions.archiveShown();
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
    if (epoch !== this.epoch || chosen !== this.preferences.archived) return;
    const rows = new Map();
    const listed = [...active, ...archived];
    const inspect = new Set(this.openIds);
    const draftTab = this.nativeDrafts?.size ? vscode.window.tabGroups.activeTabGroup.activeTab : undefined;
    const draft = this.nativeDrafts?.get(draftTab);
    const candidates = draft ? active.filter(row => row.nativeEditor && row.created >= draft.start &&
      !this.rows.has(row.id) && !this.openIds.has(row.id)) : [];
    if (candidates.length === 1) inspect.add(candidates[0].id);
    for (const row of active) {
      if (this.rows.get(row.id)?.externalWriter || observations.get(row.id)?.owner === 'present') inspect.add(row.id);
    }
    const writers = await this.activity.writerOwners(active, inspect);
    if (epoch !== this.epoch || chosen !== this.preferences.archived) return;
    const totals = this.activity.tokenTotals(listed);
    for (const row of listed) {
      const writer = writers[row.id];
      const previousOwner = this.rows.get(row.id)?.externalWriter;
      if (writer && !writer.local) row.externalWriter = writer;
      else if (!writer && previousOwner && !this.openIds.has(row.id) && this.activity.writer(row.id) === 'present') {
        row.externalWriter = previousOwner;
      }
      row.tokens = totals.get(row.id);
      row.observation = reconcileWriter(observations.get(row.id), writer);
      row.display = displayState(row, row.observation, this.preferences.seen[row.id]);
      rows.set(row.id, row);
    }
    this.activity.loadUsage(rows, () => {
      if (this.epoch !== epoch) return;
      for (const row of this.rows.values()) row.usage = this.activity.usageCache.get(row.id)?.usage;
      this.tree.event.fire();
    });
    this.rows = rows;
    if (draft && candidates.length && this.nativeDrafts.get(draftTab) === draft) {
      await this.matchNativeDraft(draftTab, draft, candidates, writers);
      if (epoch !== this.epoch) return;
    }
    this.archiveListed = showArchive;
    if (this.startupPhase === 'loading') {
      this.startupPhase = 'ready';
      this.sessions.renderStartup();
    }
    this.hasChatSnapshot = true;
    void this.listArchive();
    for (const id of this.fallback.keys()) if (!rows.has(id)) this.fallback.delete(id);
    this.chatNotice = undefined;
    this.tree.event.fire();
    void this.recordActive();
    this.updateTabTitleOffer();
    await this.retryPendingArchives(rows, epoch, pendingArchives);
    await this.syncGroups();
  }

  sectionDefaults() {
    if (this.scope.noFolder) return 'No folder';
    const folders = this.scope.folders;
    return folders.length === 1 ? path.basename(folders[0]) : vscode.workspace.name || 'Workspace';
  }

  async configureSections(name, enabled) {
    if (!this.scope.folders.length) throw new Error(this.scope.message);
    if (typeof name !== 'string' || name.trim() !== plain(name, 80) || name.includes('|') || typeof enabled !== 'boolean') {
      throw new Error('Use a workspace name of up to 80 characters without a pipe.');
    }
    this.preferences.sectionWorkspace = name.trim();
    this.preferences.sectionSync = enabled;
    await this.save();
    await this.syncGroups();
  }

  sectionsEnabled() {
    return this.preferences.sectionSync ?? vscode.workspace.getConfiguration('workspaceChats').get('syncWorkspaceGroups');
  }

  async saveFirstUse(emoji, sections, codex, claude) {
    if (!this.scope.folders.length || this.context.globalState.get('workspaceChats.setupComplete') ||
        typeof emoji !== 'boolean' || typeof sections !== 'boolean') return;
    const settings = vscode.workspace.getConfiguration('workspaceChats');
    if (typeof codex !== 'boolean' || typeof claude !== 'boolean' || !(codex || claude)) return;
    const choices = [['enableCodex', codex], ['enableClaude', claude], ['autoTitleEmoji', emoji]];
    if (codex) choices.push(['syncWorkspaceGroups', sections]);
    for (const [key, value] of choices) {
      const current = settings.inspect(key);
      if (value !== (current.globalValue ?? current.defaultValue)) {
        await settings.update(key, value, vscode.ConfigurationTarget.Global);
      }
    }
    await this.context.globalState.update('workspaceChats.setupComplete', true);
    this.sessions.renderFirstUse();
    await this.refresh();
  }

  async syncGroups(draft) {
    const prefs = this.preferences;
    const storage = this.context?.globalState;
    if (this.providers?.codex === false || !this.scope?.folders.length || !this.sectionsEnabled() ||
        (!upgradePending(storage) && !prefs.groups.some(g => g.sectionId) && !Object.keys(prefs.sectionMoves || {}).length &&
          !Object.keys(prefs.sectionCleanup || {}).length)) return;
    const epoch = this.epoch;
    const current = () => this.epoch === epoch && this.sectionsEnabled();
    const task = (this.sectionTask ?? Promise.resolve()).then(async () => {
      if (!current()) return;
      try {
        await syncSections({ client: this.backend(), prefs, folders: this.scope.folders, draft, storage,
          profileDir: this.context?.globalStorageUri?.fsPath,
          namespace: prefs.sectionWorkspace || this.sectionDefaults(), current, persist: () => this.save() });
        this.sectionWarning = undefined;
      } catch (error) {
        if (current() && this.sectionWarning !== error.message) {
          this.sectionWarning = error.message;
          void vscode.window.showWarningMessage('Workspace Chats section sync: ' + error.message);
        }
      }
    });
    this.sectionTask = task;
    try { await task; } finally { if (this.sectionTask === task) this.sectionTask = undefined; }
  }

  async save() {
    this.tree.event.fire();
    await this.context.workspaceState.update(stateKey, structuredClone(this.preferences));
  }

  async recordActive(opened) {
    if (this.restoringChat && !opened) return;
    // An explicit Open selects an editor tab. Passive changes also require a focused window.
    const id = activeChat(!opened);
    if (opened && id !== opened.id) return;
    const row = opened ?? this.rows.get(id);
    const observation = this.rows.get(id)?.observation;
    const turn = observation?.status === 'completed' ? observation.turnId : undefined;
    const entered = !!opened || this.activeId !== id;
    const completedHere = turn && turn !== this.activeTurn && row?.receipt?.firstUnread?.type !== 'threadStart';
    this.activeId = row ? id : undefined;
    this.activeTurn = turn;
    if (!row || row.archived || !entered && !completedHere) return;
    if (row.receipt ? !row.receipt.firstUnread : !turn || this.preferences.seen[id] === turn) return;
    const key = id + '/' + (row.receipt?.revision ?? turn);
    const pending = this.reading.get(key);
    if (pending) return pending;
    const task = this.readVisible(id, row.receipt?.revision, turn, !!opened);
    this.reading.set(key, task);
    try { await task; }
    finally { if (this.reading.get(key) === task) this.reading.delete(key); }
  }

  async readVisible(id, revision, turn, explicit) {
    const epoch = this.epoch;
    try {
      const member = await this.member(id, false);
      if (!member || epoch !== this.epoch || activeChat(!explicit) !== id) return;
      let receipt = member.receipt;
      // A concurrent completion or unread mark has its own revision and needs a fresh look.
      if (receipt?.firstUnread && receipt.revision === revision) {
        try { receipt = await this.backend().updateReadState(id, revision, 'read'); }
        catch { receipt = (await this.member(id, false))?.receipt; }
      } else if (!receipt && !revision && turn) {
        this.preferences.seen[id] = turn;
        await this.save();
      }
      // A list request started before this write may still be publishing its older snapshot.
      if (this.inFlight) await this.inFlight;
      if (epoch !== this.epoch) return;
      const current = this.rows.get(id);
      if (!current || current.receipt?.revision !== revision) return;
      if (receipt) current.receipt = receipt;
      current.display = displayState(current, current.observation, this.preferences.seen[id]);
      this.tree.event.fire();
    } catch { /* A disconnected server leaves the last confirmed read state in the list. */ }
  }

  async member(id, archived) {
    if (this.providers?.codex === false) return;
    if (!validId(id) || !this.scope.folders.length) return;
    const epoch = this.epoch;
    const [row] = await this.backend().list(this.scope.folders, archived, id);
    if (epoch === this.epoch) return row;
  }

  async open(node) {
    const row = await this.member(node?.id, false);
    if (!row) return;
    await openEditor(sessionUri(row.id));
    await this.recordActive(row);
  }

  async reopen(node) {
    const row = await this.member(node?.id, false);
    if (!row) return;
    const uri = sessionUri(row.id);
    const tab = vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) =>
      tabChatId(t) === row.id);
    if (tab && (tab.isDirty || !await vscode.window.tabGroups.close(tab, true))) return;
    await openEditor(uri);
    await this.recordActive(row);
  }

  titleRefreshTarget() {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const id = tabChatId(tab);
    const row = this.rows.get(id);
    const title = row?.savedName;
    if (!title || this.closed || row.archived || row.externalWriter || tab.isDirty ||
        this.archiveJobs.has(id) || placeholderTitle(title) ||
        row.observation?.status !== 'completed' || row.observation.pendingQuestion || row.status === 'active') return;
    if (!this.newTitleTabs.has(id) && tab.label !== 'Codex') return;
    if (tab.label === title || tab.label.endsWith('…') && title.startsWith(tab.label.slice(0, -1))) return;
    return { id, title, turnId: row.observation.turnId, column: tab.group.viewColumn };
  }

  updateTabTitleOffer() {
    this.sessions.renderTitleRefresh();
    void this.offerTabTitle().catch(error => vscode.window.showWarningMessage('Workspace Chats: ' + error.message));
  }

  async offerTabTitle() {
    const target = this.titleRefreshTarget();
    if (!target || this.offeredTitles.has(target.id)) return;
    const { id, title } = target;
    if (this.newTitleTabs.has(id) && vscode.workspace.getConfiguration('workspaceChats').get('autoRefreshTabTitle')) {
      if (this.rows.get(id)?.savedName === title && vscode.window.state.focused) await this.refreshTabTitle(target, true);
      return;
    }
    this.offeredTitles.add(id);
    const action = 'Refresh tab title';
    const choice = await vscode.window.showInformationMessage('Chat title: “' + title +
      '”. Refreshing reopens this editor. Copy any unsent text first.', action);
    if (choice === action) await this.refreshTabTitle(target);
  }

  async refreshTabTitle({ id, title, turnId, column }, automatic = false) {
    const epoch = this.epoch;
    const originalTab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const sameTab = () => {
      const target = this.titleRefreshTarget();
      if (epoch !== this.epoch || target?.id !== id || target?.turnId !== turnId || target?.column !== column) return false;
      return !automatic || (vscode.window.state.focused && this.newTitleTabs.has(id) &&
        vscode.window.tabGroups.activeTabGroup.activeTab === originalTab && this.rows.get(id)?.savedName === title &&
        vscode.workspace.getConfiguration('workspaceChats').get('autoRefreshTabTitle'));
    };
    if (!id || this.refreshingTitle || !sameTab()) return;
    this.refreshingTitle = true;
    try {
      const current = await this.member(id, false);
      if (!current || !sameTab() || current.status === 'active') return;
      if (automatic && (current.savedName !== title || !await this.backend().isOnlyCompletedTurn(id, turnId))) return;
      const observation = this.activity.get([current]).get(id) ?? await this.backend().lastTurn(id);
      if (!sameTab() || observation?.status !== 'completed' || observation.pendingQuestion || observation.turnId !== turnId) return;
      const active = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (await vscode.window.tabGroups.close(active, true) && epoch === this.epoch) {
        this.newTitleTabs.delete(id);
        this.offeredTitles.add(id);
        await openEditor(sessionUri(id), column);
      }
    } finally { this.refreshingTitle = false; }
  }

  async newChat(groupId) {
    if (this.providers?.codex === false) {
      if (!this.providers.claude) throw new Error('Choose a chat provider in Workspace Chats settings.');
      return this.sessions.handleAction(groupId === undefined ? { type: 'toolbar', command: 'newClaude' } :
        { type: 'newGroupClaude', id: groupId });
    }
    if (!this.scope.folders.length) throw new Error(this.scope.message);
    const epoch = this.epoch;
    if (this.startupPhase !== 'ready') {
      await this.refresh(true);
      if (epoch !== this.epoch || this.closed) return;
      if (this.startupPhase !== 'ready') throw new Error(this.startupMessage || 'Codex is still loading.');
    }
    const exists = () => this.preferences.groups.some((g) => g.id === groupId);
    if (groupId !== undefined && !exists()) return;
    const folders = vscode.workspace.workspaceFolders || [];
    const cwd = this.scope.noFolder ? this.scope.folders[0] : (folders.length === 1 ? folders[0] :
      await vscode.window.showWorkspaceFolderPick({ placeHolder: 'Choose a folder for this chat' }))?.uri.fsPath;
    if (!cwd || epoch !== this.epoch || groupId !== undefined && !exists()) return;
    const official = vscode.extensions.getExtension('openai.chatgpt');
    if (!official) throw new Error('The official OpenAI Codex extension is required.');
    // Codex only runs its first-turn naming flow when its editor starts the
    // conversation. A pre-created /local/ thread counts as a resume.
    if (folders.length === 1 && !this.scope.noFolder) {
      const draft = { groupId, start: Math.ceil(Date.now() / 1000) };
      const uri = vscode.Uri.from({ scheme: 'openai-codex', authority: 'route',
        path: '/extension/panel/new', query: 'workspaceChat=' + randomUUID() });
      await openEditor(uri);
      if (epoch !== this.epoch) return;
      const tab = vscode.window.tabGroups.all.flatMap(g => g.tabs).find(t =>
        t.input?.viewType === editorType && t.input.uri?.toString() === uri.toString());
      if (tab) {
        this.nativeDrafts.set(tab, draft);
        this.syncNativeDrafts();
      }
      return;
    }
    // An empty window or an explicit multi-root folder choice needs an exact cwd.
    return this.newFolderDraft(official.extensionPath, cwd, groupId);
  }

  syncNativeDrafts() {
    if (!this.nativeDrafts.size) return;
    const { all, activeTabGroup } = vscode.window.tabGroups;
    for (const [tab, draft] of this.nativeDrafts) {
      if (!all.some(group => group.tabs.includes(tab))) this.nativeDrafts.delete(tab);
      // A thread started in another tab must never be claimed on return.
      else if (tab !== activeTabGroup.activeTab) draft.start = undefined;
      else draft.start ??= Math.ceil(Date.now() / 1000);
    }
  }

  async matchNativeDraft(tab, draft, candidates, writers) {
    const row = candidates[0];
    this.nativeDrafts.delete(tab);
    if (candidates.length !== 1 || draft.start == null || row.created < draft.start || vscode.window.tabGroups.activeTabGroup.activeTab !== tab ||
        row.sectionId || this.preferences.assignments[row.id] || this.openIds.has(row.id) ||
        (process.platform === 'win32' && !writers[row.id]?.local)) {
      if (draft.groupId) void vscode.window.showWarningMessage('Could not identify the new Codex chat. Move it to the group from the sidebar.');
      return;
    }
    bindNativeChat(tab, row.id);
    this.newTitleTabs.add(row.id);
    this.openIds.add(row.id);
    this.editorChatId = row.id;
    void this.rememberChat(row.id);
    if (draft.groupId && this.preferences.groups.some(g => g.id === draft.groupId)) {
      this.preferences.assignments[row.id] = draft.groupId;
      this.preferences.sectionMoves[row.id] = {};
      await this.save();
    }
  }

  async newFolderDraft(extensionPath, cwd, groupId) {
    const epoch = this.epoch;
    const id = await Codex.createDraft(extensionPath, this.context.extension.packageJSON.version, cwd);
    if (epoch !== this.epoch) return;
    if (groupId !== undefined && this.preferences.groups.some(g => g.id === groupId)) {
      this.preferences.assignments[id] = groupId;
      this.preferences.sectionMoves[id] = {};
      await this.save();
      await this.syncGroups({ id, sectionId: null });
    }
    this.newTitleTabs.add(id);
    await openEditor(sessionUri(id));
    return id;
  }

  async chooseModelDefaults() {
    if (this.providers?.codex === false) return;
    if (!this.scope.folders.length) throw new Error(this.scope.message);
    await vscode.commands.executeCommand('workspaceChats.sessions.focus');
    this.sessions.openModelDefaults();
  }

  async find() {
    await vscode.commands.executeCommand('workspaceChats.sessions.focus');
    this.sessions.focusSearch();
  }

  async groupName(id, name) {
    const epoch = this.epoch;
    const group = this.preferences.groups.find((g) => g.id === id);
    if (id && !group) throw new Error('This group no longer exists.');
    const validate = (label) => {
      if (!plain(label, 60) || label.trim() !== plain(label, 60)) return 'Enter a group name of 1 to 60 characters.';
      if (this.preferences.groups.some((g) => g.id !== id && g.label.toLowerCase() === label.trim().toLowerCase())) return 'That group already exists.';
    };
    const input = name ?? await vscode.window.showInputBox({ title: 'Create a workspace chat group', validateInput: validate });
    if (input === undefined || epoch !== this.epoch) return;
    const error = typeof input === 'string' ? validate(input) : 'Enter a group name.';
    if (error) throw new Error(error);
    if (group) { group.label = input.trim(); delete group.fromClaude; }
    else this.preferences.groups.unshift({ id: randomUUID(), label: input.trim() });
    if (this.chatNotice === 'No Codex chats in this workspace yet.') this.chatNotice = undefined;
    await this.save();
    await this.syncGroups();
  }

  async reorderGroup(id, target, after) {
    const groups = this.preferences.groups;
    const source = groups.findIndex(g => g.id === id);
    const dest = groups.findIndex(g => g.id === target);
    if (typeof after !== 'boolean' || source < 0 || dest < 0 || source === dest) return;
    const index = dest + Number(after) - Number(source < dest);
    if (index === source) return;
    const [group] = groups.splice(source, 1);
    groups.splice(index, 0, group);
    await this.save();
  }

  async removeGroup(node) {
    const removed = this.preferences.groups.find(g => g.id === node?.id);
    if (!removed) return;
    if (removed.nativeClaudeId) {
      // Claude's deleteGroup is bound to its own context menu, not a group ID.
      const { readGroups, holding } = require('./claudeGroups');
      const scope = this.scope;
      const nativeId = removed.nativeClaudeId;
      const read = () => readGroups(this.context.globalStorageUri?.fsPath, scope?.folders[0]);
      const current = () => this.scope === scope && this.preferences.groups.includes(removed) &&
        removed.nativeClaudeId === nativeId;
      const warn = () => vscode.window.showWarningMessage('Could not confirm the Claude group is empty. Refresh and try again.');
      let native = read();
      if (!native) return warn();
      const source = native.find(g => g.id === nativeId);
      if (source?.sessionIds.length) {
        const ids = [...source.sessionIds];
        const chats = ids.map(id => 'claude:' + id);
        if (!this.sessions?.claudeEnabled() || chats.some(id => this.sessions.claudeRow(id)?.archived !== false ||
          this.sessions.pendingClaudeMoves?.has(id))) return warn();
        const action = 'Move and remove';
        const choice = await vscode.window.showInformationMessage('Remove "' + removed.label + '" from Workspace Chats?',
          { modal: true, detail: 'Move Claude chats to Ungrouped (Claude) and keep all chats. The empty group stays in Claude Code.' }, action);
        if (choice !== action || !current()) return;
        const members = read()?.find(g => g.id === nativeId)?.sessionIds;
        if (!members || members.length !== ids.length || !ids.every(id => members.includes(id))) return warn();
        await this.sessions.moveClaudeChats(chats, ':ungrouped');
        if (!current()) return;
        native = read();
        if (!native || native.some(g => g.id === nativeId && g.sessionIds.length) ||
          !ids.every(id => native.some(g => holding(g.name) && g.sessionIds.includes(id)))) return warn();
      }
      if (native.some(g => g.id === nativeId)) {
        this.preferences.hiddenClaudeGroups = [...new Set([...(this.preferences.hiddenClaudeGroups || []), nativeId])];
      }
      for (const [id, group] of Object.entries(this.preferences.claudeMembership || {})) {
        if (group === nativeId) delete this.preferences.claudeMembership[id];
      }
    }
    queueSectionCleanup(this.preferences, removed);
    this.preferences.groups = this.preferences.groups.filter((g) => g.id !== node.id);
    for (const [id, group] of Object.entries(this.preferences.assignments)) if (group === node.id) {
      delete this.preferences.assignments[id];
      if (removed.sectionId && validId(id)) this.preferences.sectionMoves[id] = { from: removed.sectionId };
      else delete this.preferences.sectionMoves[id];
    }
    await this.save();
    await this.syncGroups();
  }

  async move(node) {
    const epoch = this.epoch;
    if (!this.rows.has(node?.id) && this.sessions.claudeRow(node?.id)?.archived !== false) return;
    const options = [{ label: 'Ungrouped', id: '' }, ...this.preferences.groups];
    const destination = await vscode.window.showQuickPick(options, { title: 'Move chat to group' });
    if (destination && epoch === this.epoch) await this.assignChats([node.id], destination.id || ':ungrouped');
  }

  async assignChats(ids, group) {
    if (group !== ':ungrouped' && !this.preferences.groups.some((g) => g.id === group)) return;
    let sync = false;
    const claude = [];
    for (const id of ids) {
      if (validId(id) && this.rows.get(id)?.archived === false) {
        this.preferences.sectionMoves[id] = {};
        sync = true;
      } else {
        if (this.sessions?.claudeRow(id)?.archived !== false) continue;
        const native = this.preferences.claudeMembership?.[id];
        const target = this.preferences.groups.find(g => g.id === group);
        if (target ? !native || target.nativeClaudeId !== native : native) {
          claude.push(id);
          continue; // Only an observed native assignment may commit this move.
        }
      }
      if (group === ':ungrouped') delete this.preferences.assignments[id];
      else this.preferences.assignments[id] = group;
    }
    await this.save();
    if (claude.length) await this.sessions.moveClaudeChats(claude, group);
    if (sync) await this.syncGroups();
  }

  async mark(node, type) {
    const revision = this.rows.get(node?.id)?.receipt?.revision;
    if (!await this.member(node?.id, false)) return;
    if (!revision) throw new Error('Read status is unavailable for this chat. Refresh and try again.');
    try {
      await this.backend().updateReadState(node.id, revision, type);
    } finally {
      await this.reloadAfterChange();
    }
  }

  async rename(id, name) {
    const epoch = this.epoch;
    if (typeof name !== 'string' || !name.trim() || plain(name, 180) !== name.trim()) {
      throw new Error('Enter a single-line title of up to 180 characters, with one space between words.');
    }
    const archived = this.rows.get(id)?.archived === true;
    if (!await this.member(id, archived)) throw new Error('This chat is no longer available in this workspace.');
    if (epoch !== this.epoch) throw new Error('The workspace changed. Reopen the chat list and try again.');
    if (archived) {
      const jobs = this.archiveJobs ??= new Map();
      if (jobs.has(id)) throw new Error('Wait for the current archive change to finish, then try again.');
      const job = this.backend().renameArchived(id, name.trim());
      jobs.set(id, job);
      try { await job; }
      catch (error) { await this.reloadAfterChange().catch(() => {}); throw error; }
      finally { jobs.delete(id); }
    } else await this.backend().rename(id, name.trim());
    await this.reloadAfterChange();
  }

  async pin(node, pin) {
    if (!pin) {
      // Pins belong to this workspace. Unpin never needs to reopen a provider chat.
      if (!this.preferences.pins.includes(node?.id) || this.archivePreviews?.has(node.id)) return;
      if (!this.rows.has(node.id) && !this.sessions?.claudeRow(node.id)) return;
    } else if (validId(node?.id)) {
      if (!await this.member(node.id, false)) return;
    } else if (this.sessions?.claudeRow(node?.id)?.archived !== false) return;
    this.preferences.pins = this.preferences.pins.filter((id) => id !== node.id);
    if (pin) this.preferences.pins.push(node.id);
    await this.save();
  }

  async sort() {
    const epoch = this.epoch;
    const selection = await vscode.window.showQuickPick(sortOptions, { title: 'Sort chats' });
    if (selection && epoch === this.epoch) { this.preferences.sort = selection.sort; await this.save(); }
  }

  async reloadAfterChange() {
    await this.inFlight;
    await this.refresh();
  }

  // Claude archives can reveal Archived after Codex was listed without its own.
  async listArchive() {
    const { epoch } = this;
    const missing = () => epoch === this.epoch && !this.closed && this.providers.codex && this.hasChatSnapshot &&
      !this.archiveListed && this.sessions.archiveShown();
    if (!missing()) return;
    await this.inFlight;
    if (missing()) await this.refreshHistory();
  }

  async showArchive() {
    this.preferences.archived = !this.sessions.archiveShown();
    this.preferences.archiveVisibilityChosen = true;
    await this.save();
    await this.reloadAfterChange();
  }

  async archiveGroup(groupId) {
    if (this.archivingGroup) return;
    const epoch = this.epoch;
    const group = this.preferences.groups.find(g => g.id === groupId);
    if (!group && groupId !== ':ungrouped') return;
    const member = id => {
      const { groups, assignments } = this.preferences;
      if (this.closed || this.epoch !== epoch) return;
      if (group ? !groups.includes(group) || assignments[id] !== groupId :
          groups.some(g => g.id === assignments[id])) return;
      const row = this.rows.get(id) || this.sessions.claudeRow(id);
      if (row && !row.archived) return row;
    };
    const ids = [...new Set([...this.rows.keys(), ...this.sessions.claudeRows.keys()])].filter(member);
    if (!ids.length) return vscode.window.showInformationMessage('No chats to archive in this group.');
    this.archivingGroup = true;
    try {
      const action = 'Archive All Chats';
      const choice = await vscode.window.showWarningMessage(
        'Archive ' + ids.length + (ids.length === 1 ? ' chat' : ' chats') + ' in ?' + (group?.label || 'Ungrouped') + '??',
        { modal: true, detail: 'Includes filtered chats from enabled providers. Open, busy or locked chats are skipped. Claude chats are archived only in Workspace Chats. The group stays in place.' }, action);
      if (choice !== action || epoch !== this.epoch) return;
      let count = 0, failed = 0;
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Archiving chats', cancellable: true },
        async (progress, token) => {
          for (const id of ids) {
            if (token.isCancellationRequested || epoch !== this.epoch || this.closed) break;
            progress.report({ increment: 100 / ids.length });
            const available = () => {
              const row = member(id);
              return row && !row.panelOnly && !row.open && !row.externalWriter && !['running', 'waiting'].includes(row.display) &&
                !this.preferences.pendingArchives?.[id] && !this.sessions.pendingClaudeMoves?.has(id);
            };
            if (!available() || this.archiveJobs?.has(id)) continue;
            try {
              if (this.rows.has(id)) {
                if (!await this.archive({ id }, true, () => !token.isCancellationRequested && available())) continue;
              } else {
                if ([...this.sessions.claudeTabs(true).values()].includes(id)) continue;
                await this.sessions.changeClaude(id, { archived: true });
              }
              count++;
            } catch { failed++; }
          }
        });
      if (epoch !== this.epoch || this.closed) return;
      if (count && this.providers.codex) await this.reloadAfterChange();
      const summary = 'Archived ' + count + ' of ' + ids.length + ' chats. Skipped ' + (ids.length - count - failed) + '.';
      if (failed) return vscode.window.showWarningMessage(summary + ' Could not archive ' + failed + '.');
      return vscode.window.showInformationMessage(summary);
    } finally {
      this.archivingGroup = false;
    }
  }

  async archive(node, archived, batchGuard) {
    const jobs = this.archiveJobs ??= new Map();
    const id = node?.id, epoch = this.epoch;
    if (jobs.has(id)) return jobs.get(id);
    const row = !batchGuard && this.rows?.get(id);
    const job = this.changeArchived(node, archived, batchGuard);
    jobs.set(id, job);
    // Only the sidebar sees this move. Lock checks and group sync keep using
    // the provider snapshot, even if a refresh lands while Codex is busy.
    if (row && row.archived !== archived) {
      const preview = { ...row, archived };
      preview.display = displayState(preview, preview.observation, this.preferences?.seen?.[id]);
      (this.archivePreviews ??= new Map()).set(id, preview);
      this.tree.event.fire();
    }
    try {
      return await job;
    } catch (error) {
      if (!row || epoch !== this.epoch) throw error;
      throw new Error('Could not ' + (archived ? 'archive' : 'restore') + ' “' + row.title + '”. ' + error.message, { cause: error });
    } finally {
      jobs.delete(id);
      if (epoch === this.epoch) this.clearArchivePreview(id);
    }
  }

  clearArchivePreview(id) {
    if (this.archivePreviews?.delete(id)) this.tree.event.fire();
  }

  async archiveConfirmed(id, epoch) {
    // Drain any pre-write list before committing the result. A failed refresh
    // must not undo a successful Codex write.
    await this.inFlight;
    if (epoch !== this.epoch) return;
    const preview = this.archivePreviews?.get(id);
    if (preview) {
      if (preview.archived && !this.sessions.archiveShown()) this.rows.delete(id);
      else this.rows.set(id, preview);
    }
    await this.refreshHistory();
  }

  async cancelArchive(id) {
    if (!this.preferences.pendingArchives?.[id]) return;
    delete this.preferences.pendingArchives[id];
    await this.save();
  }

  async retryPendingArchives(rows, epoch, pendingArchives) {
    for (const [id, intent] of pendingArchives) {
      if (epoch !== this.epoch || this.closed) return;
      const stillQueued = () => epoch === this.epoch && this.preferences.pendingArchives?.[id] === intent;
      if (!stillQueued()) continue;
      const row = rows.get(id);
      if (!row || row.archived || this.openIds.has(id) || row.status === 'active') {
        await this.cancelArchive(id);
        continue;
      }
      const turnChanged = row.observation?.turnId && row.observation.turnId !== intent.turn;
      if (this.activity.writer(id) !== 'gone' && row.updated === intent.updated && !turnChanged) continue;
      // Recheck against Codex immediately before sending the original, user-requested archive.
      const current = await this.member(id, false);
      if (!stillQueued()) continue;
      if (!current || current.status === 'active' ||
          openChatIds(vscode.window.tabGroups.all).has(id)) {
        await this.cancelArchive(id);
        continue;
      }
      const latest = await this.backend().lastTurn(id);
      if (!stillQueued()) continue;
      // A resume or metadata refresh can change recency without creating a new turn.
      // Old requests without an identified turn retain the timestamp safeguard.
      if ((latest?.turnId ?? null) !== (intent.turn ?? null) || (!intent.turn && current.updated !== intent.updated) ||
          latest?.status === 'inProgress' || openChatIds(vscode.window.tabGroups.all).has(id)) {
        await this.cancelArchive(id);
        continue;
      }
      if (this.activity.writer(id) !== 'gone') continue;
      try {
        await this.backend().setArchived(id, true);
      } catch (error) {
        if (epoch !== this.epoch) return;
        if (error.code === -32600 && this.activity.writer(id) === 'present') continue;
        await this.cancelArchive(id);
        void vscode.window.showWarningMessage('Codex declined the pending archive for “' + row.title + '”. You can try Archive again.');
        continue;
      }
      if (epoch !== this.epoch) return;
      await this.cancelArchive(id);
      void vscode.window.showInformationMessage('Archived “' + row.title + '”.');
    }
  }

  async offerNativeArchive(row, local = true) {
    this.clearArchivePreview(row.id);
    const epoch = this.epoch, action = 'Open in Codex editor', defer = 'Archive when released';
    const holder = local ? 'The Codex extension in this VS Code window' : 'A Codex process';
    const choice = await vscode.window.showWarningMessage(holder + ' still holds “' +
      row.title + '” after its tab closed. Workspace Chats can archive it when Codex releases it.', action, defer);
    if (choice === action && epoch === this.epoch) await this.open(row);
    if (choice !== defer || epoch !== this.epoch) return;
    if (await this.queueArchive(row, epoch)) {
      void vscode.window.showInformationMessage('Archive queued for “' + row.title + '”. Reopening the chat cancels it.');
    }
  }

  async queueArchive(row, epoch) {
    const turn = await this.backend().lastTurn(row.id);
    const current = await this.member(row.id, false);
    if (epoch !== this.epoch || !current || turn?.status === 'inProgress' || current.updated !== row.updated || current.status === 'active' ||
        openChatIds(vscode.window.tabGroups.all).has(row.id)) return;
    const pending = this.preferences.pendingArchives ??= {};
    pending[row.id] = { updated: row.updated, turn: turn?.turnId ?? null };
    await this.save();
    return true;
  }

  async changeArchived(node, archived, batchGuard) {
    const epoch = this.epoch;
    const row = await this.member(node?.id, !archived);
    if (!row) {
      if (!batchGuard && epoch === this.epoch && this.rows?.has(node?.id)) {
        throw new Error('The chat list changed. Refresh and try again.');
      }
      return;
    }
    const reportLock = owner => {
      const current = this.rows.get(row.id);
      if (current) {
        current.externalWriter = owner || {};
        this.tree.event.fire();
      }
      throw new Error('This chat is locked by another process. Archive it in the app where it is open, or close it there and try again here.');
    };
    if (!archived) {
      await this.backend().setArchived(row.id, false);
      return this.archiveConfirmed(row.id, epoch);
    }
    const queryOwner = async () => (await this.activity.writerOwners([row], new Set([row.id])))[row.id];
    const owner = await queryOwner();
    if (epoch !== this.epoch) return;
    const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(tab => tabChatId(tab) === row.id);
    if (batchGuard && (tabs.length || owner || this.activity.writer(row.id) === 'present' || !batchGuard())) return false;
    if (owner && !owner.local || !tabs.length && !owner && this.activity.writer(row.id) === 'present') reportLock(owner);
    const activity = reconcileWriter(this.activity.get([row]).get(row.id), owner);
    if (row.status === 'active' || activity?.status === 'inProgress' && activity.owner !== 'gone') {
      throw new Error('Finish or stop this chat in its Codex tab before archiving it.');
    }
    if (tabs.length && !await vscode.window.tabGroups.close(tabs, true)) return;
    const stillClosed = () => epoch === this.epoch && !openChatIds(vscode.window.tabGroups.all).has(row.id);
    if (!stillClosed()) return;
    const attempt = async () => {
      try { await this.backend().setArchived(row.id, true); return true; }
      catch (error) { if (error.code !== -32600) throw error; return false; }
    };
    if (batchGuard) return attempt();
    if (!tabs.length && owner?.local) {
      if (await attempt()) return this.archiveConfirmed(row.id, epoch);
      if (!stillClosed()) return;
      return this.offerNativeArchive(row);
    }
    if (this.activity.writer(row.id) === 'present' || !await attempt()) {
      const done = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, cancellable: true,
        title: 'Workspace Chats: Waiting to archive “' + row.title + '”' }, async (progress, token) => {
        progress.report({ message: 'Waiting up to 20 seconds for Codex to release the conversation.' });
        const deadline = Date.now() + archiveReleaseWaitMs;
        let reopened = false, declines = 0;
        const listener = vscode.window.tabGroups.onDidChangeTabs(event => {
          if (event.opened.some(tab => tabChatId(tab) === row.id)) reopened = true;
        });
        const pending = () => !token.isCancellationRequested && !reopened && stillClosed();
        try {
          while (pending() && Date.now() < deadline) {
            if (this.activity.writer(row.id) !== 'present') {
              const current = await this.member(row.id, false);
              if (!pending()) return false;
              if (!current) return true;
              if (current.status === 'active') throw new Error('Finish or stop this chat before archiving it.');
              if (Date.now() >= deadline) break;
              if (await attempt()) return true;
              if (++declines >= 5 && this.activity.writer(row.id) !== 'present') {
                throw new Error('Codex declined the archive request. Refresh the chat list and try again.');
              }
            }
            await new Promise(resolve => setTimeout(resolve, Math.min(1000, Math.max(0, deadline - Date.now()))));
          }
          if (pending() && (tabs.length || owner?.local)) {
            const latestOwner = await queryOwner();
            if (!pending()) return false;
            if (latestOwner && !latestOwner.local) reportLock(latestOwner);
            if (await attempt()) return true;
            if (pending() && this.activity.writer(row.id) === 'present') return latestOwner?.local ? 'held' : 'unknownHolder';
          }
          if (pending()) throw new Error('Archive timed out for “' + row.title +
            '”. Archive it in the Codex client that last used it. If that was VS Code, finish any running chats, reload that window, then retry Archive.');
          return false;
        } finally { listener.dispose(); }
      });
      if ((done === 'held' || done === 'unknownHolder') && stillClosed()) return this.offerNativeArchive(row, done === 'held');
      if (done !== true) return;
    }
    await this.archiveConfirmed(row.id, epoch);
  }

  dispose() {
    this.closed = true;
    this.epoch++;
    clearInterval(this.poll);
    clearTimeout(this.autoTimer);
    for (const sub of [...this.disposables, this.sessions, this.tree]) sub.dispose();
    this.activity.close();
    this.client?.close();
    this.rows.clear();
  }
}

// VS Code derives the displayed setting category from the key prefix.
// Copy each explicit value at its original scope before removing the old key.
// 0.20.86 and earlier read codexChats.* settings. Copy each value once per scope
// and keep the old key, so a rollback or a synced machine on an older version
// still sees it. A marker per scope stops a later Reset from bringing it back.
const migrationMarker = 'settingsMigratedFromCodexChats';

async function migrateSettings(context) {
  const { Global, Workspace, WorkspaceFolder } = vscode.ConfigurationTarget;
  const scopes = [[Global, 'globalValue', undefined, context.globalState, migrationMarker],
    [Workspace, 'workspaceValue', undefined, context.workspaceState, migrationMarker]];
  if (vscode.workspace.workspaceFile) {
    for (const folder of vscode.workspace.workspaceFolders || []) {
      scopes.push([WorkspaceFolder, 'workspaceFolderValue', folder.uri, context.workspaceState, migrationMarker + ':' + folder.uri.toString()]);
    }
  }
  // Settings Sync carries the User marker, so another machine cannot redo a finished copy.
  context.globalState.setKeysForSync?.([migrationMarker]);
  const properties = require('../package.json').contributes.configuration.properties;
  let failed = false;
  for (const [target, field, uri, state, marker] of scopes) {
    if (state.get(marker)) continue;
    const config = () => vscode.workspace.getConfiguration(undefined, uri);
    let complete = true;
    for (const [key, spec] of Object.entries(properties)) {
      if (!key.startsWith('workspaceChats.') || spec.scope === 'machine' || uri && spec.scope !== 'resource') continue;
      const old = key.replace(/^workspaceChats\./, 'codexChats.');
      const value = config().inspect(old)?.[field];
      if (value === undefined || config().inspect(key)?.[field] !== undefined) continue;
      try {
        await config().update(key, value, target);
        if (config().inspect(key)?.[field] === undefined) complete = false;
      } catch { complete = false; }
    }
    if (complete) await state.update(marker, true);
    else failed = true;
  }
  if (failed) void vscode.window.showWarningMessage('Workspace Chats could not copy all settings from their earlier codexChats names. Check settings.json.');
}

async function activate(context) {
  await initializeSectionUpgrade(context.globalState, context.workspaceState.get(stateKey));
  await migrateSettings(context);
  const sidebar = new Sidebar(context);
  const handlers = {
    modelDefaults: () => sidebar.chooseModelDefaults(),
    new: () => sidebar.newChat(), open: (n) => sidebar.open(n), find: () => sidebar.find(), refresh: () => sidebar.refresh(true),
    usageDetails: () => sidebar.usageDetails(), statusKey: () => showStatusKey(sidebar.icons),
    archiveGroup: (n) => sidebar.archiveGroup(n?.id),
    newGroup: () => sidebar.sessions.createGroup(), renameGroup: (n) => sidebar.sessions.beginRename(n?.id), removeGroup: (n) => sidebar.removeGroup(n),
    markRead: (n) => sidebar.mark(n, 'read'), markUnread: (n) => sidebar.mark(n, 'unread'),
    copyId: (n) => sidebar.rows.has(n?.id) && vscode.env.clipboard.writeText(n.id),
    reopen: (n) => sidebar.reopen(n), rename: (n) => sidebar.sessions.beginRename(n?.id), move: (n) => sidebar.move(n), pin: (n) => sidebar.pin(n, true), unpin: (n) => sidebar.pin(n, false), sort: () => sidebar.sort(),
    checkClaudeArchive: async () => {
      const scope = sidebar.scope;
      await sidebar.sessions.refreshClaude(true);
      if (scope === sidebar.scope) void vscode.window.showInformationMessage(sidebar.sessions.archiveReport());
    },
    showArchive: () => sidebar.showArchive(), archive: (n) => sidebar.archive(n, true), restore: (n) => sidebar.archive(n, false),
    cancelArchive: (n) => sidebar.cancelArchive(n?.id),
  };
  context.subscriptions.push(sidebar);
  for (const [name, handler] of Object.entries(handlers)) {
    context.subscriptions.push(vscode.commands.registerCommand('workspaceChats.' + name, async (...args) => {
      try { return await handler(...args); }
      catch (error) { void vscode.window.showWarningMessage('Workspace Chats: ' + error.message); }
    }));
  }
}
module.exports = { activate, migrateSettings, Sidebar, workspaceScope, providerSelection };
