'use strict';

const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { pathKey, validId, workspaceChat } = require('./catalog');
const { managedCatalog, writeSelection, discoverModels } = require('./modelCatalog');

const methods = new Set(['initialize', 'thread/start', 'thread/list', 'thread/turns/list', 'thread/archive',
  'thread/unarchive', 'thread/name/set', 'thread/readState/update', 'threadSection/list', 'threadSection/create',
  'threadSection/update', 'threadSection/delete', 'thread/section/move', 'thread/settings/update', 'account/rateLimits/read', 'account/read',
  'account/usage/read', 'account/rateLimitResetCredit/consume', 'model/list', 'config/read', 'config/batchWrite']);

function executableAt(extensionRoot, host = process) {
  const os = { win32: 'windows', linux: 'linux', darwin: 'macos' }[host.platform];
  const arch = { x64: 'x86_64', arm64: 'aarch64' }[host.arch];
  if (!os || !arch) throw new Error('This platform has no configured Codex executable.');
  const executable = host.platform === 'win32' ? 'codex.exe' : 'codex';
  const file = path.join(extensionRoot, 'bin', os + '-' + arch, executable);
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error('The official OpenAI extension has no bundled Codex executable for this host.');
  return file;
}

function environment() {
  const allowed = /^(PATH|PATHEXT|SystemRoot|windir|SystemDrive|COMSPEC|ProgramFiles|ProgramFiles\(x86\)|ProgramData|CommonProgramFiles|CommonProgramFiles\(x86\)|HOMEDRIVE|HOMEPATH|HOME|USERPROFILE|USERNAME|USER|USERDOMAIN|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|LANG|LC_ALL|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|SSL_CERT_FILE|SSL_CERT_DIR|CODEX_HOME|XDG_CONFIG_HOME|XDG_DATA_HOME|XDG_RUNTIME_DIR)$/i;
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key)));
}

// Codex desktop assigns individual working directories to projectless chats.
// Only explicit IDs qualify. A missing or unreadable index falls back to home.
async function projectlessIds(home = process.env.CODEX_HOME || path.join(require('node:os').homedir(), '.codex')) {
  if (!path.isAbsolute(home)) return new Set();
  try {
    const data = JSON.parse(await fs.promises.readFile(path.join(home, '.codex-global-state.json'), 'utf8'));
    const ids = data?.['projectless-thread-ids'];
    if (Array.isArray(ids)) return new Set(ids.filter(validId));
  } catch { /* Optional desktop state. */ }
  return new Set();
}

// Codex may store the UNC target of a mapped drive or the target of a junction.
// Resolve only the folders VS Code opened, never paths supplied by history.
async function historyFolders(folders) {
  const roots = new Map(folders.map(folder => [pathKey(folder), folder]));
  const paths = [...folders];
  const resolved = await Promise.all(folders.map(folder => fs.promises.realpath(folder).catch(() => undefined)));
  for (const [i, target] of resolved.entries()) {
    const key = pathKey(target);
    if (!key || roots.has(key)) continue;
    roots.set(key, folders[i]);
    paths.push(target);
  }
  return { roots, paths };
}

// On Windows, thread/list can strip the extended UNC prefix from its filter
// while the index still contains it. Use the index only to suggest IDs. Codex
// must still return each row for the current account and the expected folder.
function networkThreadIds(roots, archived, home = process.env.CODEX_HOME || path.join(require('node:os').homedir(), '.codex')) {
  if (process.platform !== 'win32' || !path.isAbsolute(home)) return [];
  const shares = [...roots.keys()].filter(key => key.startsWith('\\\\'));
  if (!shares.length) return [];
  const names = shares.flatMap(share => [share, path.toNamespacedPath(share)]);
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(path.join(home, 'state_5.sqlite'), { readOnly: true, allowExtension: false });
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=100');
    const query = db.prepare('SELECT id FROM threads WHERE archived=? AND cwd COLLATE NOCASE IN (SELECT value FROM json_each(?))');
    return query.all(Number(archived), JSON.stringify(names)).map(row => row.id).filter(validId);
  } catch { return []; } // The ordinary folder query still works without this index.
  finally { db?.close(); }
}

class Codex extends EventEmitter {
  constructor(extensionRoot, version, beforeStart) {
    super();
    this.pending = new Map();
    this.sequence = 0;
    // A workspace cannot choose the executable, its arguments or its launch directory.
    this.executable = executableAt(extensionRoot);
    this.ready = this.start(extensionRoot, version, beforeStart);
    this.ready.catch(() => this.close('Codex could not initialize.'));
  }

  async start(extensionRoot, version, beforeStart) {
    // Every consumer, including usage and last-chat lookups, shares this wait.
    if (beforeStart) await beforeStart;
    if (this.closed) throw new Error('Workspace Chats closed.');
    this.child = spawn(this.executable, ['app-server', '--listen', 'stdio://'], {
      cwd: extensionRoot, env: environment(), shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stderr.resume();
    this.child.once('error', () => this.close('Could not start the bundled Codex app server.'));
    this.child.once('close', () => this.close('The local Codex app server disconnected.'));
    this.child.stdin.on('error', () => this.close('The local Codex app server disconnected.'));
    this.lines = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    this.lines.on('line', (line) => this.receive(line));
    await this.request('initialize', {
      clientInfo: { name: 'workspace_chats', title: 'Workspace Chats', version },
      capabilities: { experimentalApi: true },
    });
    this.write({ method: 'initialized' });
  }

  write(message) {
    if (this.closed || !this.child.stdin.writable) throw new Error('Codex is disconnected.');
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  receive(line) {
    let message;
    try { message = JSON.parse(line); } catch { this.close('Invalid response from Codex.'); return; }
    if (!message || typeof message !== 'object') return;
    if (message.method) {
      if (message.id != null) {
        // This observer never services approval, authentication or tool requests.
        try { this.write({ id: message.id, error: { code: -32601, message: 'Unsupported by Workspace Chats' } }); } catch {}
      } else if (message.method === 'thread/status/changed' && validId(message.params?.threadId)) {
        this.emit('status', message.params.threadId, message.params.status);
      } else if (['thread/name/updated', 'turn/completed'].includes(message.method) && validId(message.params?.threadId)) {
        this.emit('titleOrTurnUpdated', message.params.threadId);
      } else if (message.method === 'account/rateLimits/updated') {
        this.emit('limits', message.params);
      }
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) {
      // Server text can contain account details, paths or parts of a transcript.
      const err = new Error(pending.method + ' was declined by Codex (' + message.error.code + ').');
      err.code = message.error.code;
      pending.reject(err);
    } else pending.resolve(message.result);
  }

  request(method, params) {
    if (!methods.has(method)) throw new Error('Unsupported Codex operation.');
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Timed out waiting for ' + method + '.'));
      }, 16000);
      this.pending.set(id, { method, timer, resolve, reject });
      try { this.write({ id, method, params }); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }

  async list(folders, archived = false, onlyId) {
    if (!folders.length || onlyId !== undefined && !validId(onlyId)) return [];
    await this.ready;
    const { roots, paths } = await historyFolders(folders);
    const extra = this.noFolder ? await projectlessIds(this.codexHome) : undefined;
    const chats = new Map();
    const scope = { roots, extra, archived, onlyId, chats };
    await this.collectHistory(scope, extra?.size ? {} : { cwd: paths });
    if (!extra?.size && !(onlyId && chats.has(onlyId))) {
      const missing = networkThreadIds(roots, archived, this.codexHome)
        .filter(id => !chats.has(id) && (!onlyId || id === onlyId));
      // The app server accepts at most 100 included IDs per request.
      for (let i = 0; i < missing.length; i += 100) {
        await this.collectHistory(scope, { includedThreadIds: missing.slice(i, i + 100) });
      }
    }
    return [...chats.values()];
  }

  async collectHistory({ roots, extra, archived, onlyId, chats }, filter) {
    const seen = new Set();
    let cursor = null;
    do {
      const page = await this.request('thread/list', {
        ...filter, archived, currentAccountOnly: true, useStateDbOnly: true, sourceKinds: [],
        limit: 60, sortKey: 'updated_at', cursor,
      });
      for (const row of page.data) {
        if (filter.includedThreadIds && !filter.includedThreadIds.includes(row.id)) continue;
        const cwd = pathKey(row.cwd);
        if (!cwd || (!roots.has(cwd) && !extra?.has(row.id))) continue;
        const chat = workspaceChat(row, page.readStates?.[row.id], roots.has(cwd) ? roots : new Set([cwd]), archived);
        if (chat && (!onlyId || chat.id === onlyId)) {
          // Keep folder-specific settings and hover text tied to the open workspace.
          chat.cwd = roots.get(cwd) ?? chat.cwd;
          chats.set(chat.id, chat);
        }
      }
      if (onlyId && chats.has(onlyId)) break;
      cursor = page.nextCursor;
      if (cursor && seen.has(cursor)) throw new Error('Codex returned a repeated history page.');
      if (cursor) seen.add(cursor);
    } while (cursor);
  }

  async accountLabel() {
    await this.ready;
    const { account } = await this.request('account/read', { refreshToken: false });
    return account?.email;
  }

  async tokenUsage() { await this.ready; return this.request('account/usage/read', {}); }

  async modelDefaults(refresh = false) {
    await this.ready;
    const { config, layers } = await this.request('config/read', { includeLayers: true });
    const user = layers?.find((layer) => layer.name.type === 'user' && !layer.name.profile);
    let catalog = await managedCatalog(config.model_catalog_json);
    const editable = (!config.model_catalog_json || !!catalog) && (!config.model_provider || config.model_provider === 'openai');
    const available = catalog && new Set(catalog.codexChatsAvailable);
    const models = [];
    const seen = new Set();
    let cursor = null;
    do {
      const page = await this.request('model/list', { cursor, includeHidden: !!catalog });
      models.push(...page.data.filter((entry) => available ? available.has(entry.model) : !entry.hidden));
      cursor = page.nextCursor;
      if (cursor && seen.has(cursor)) throw new Error('Codex returned a repeated model page.');
      seen.add(cursor);
    } while (cursor);
    const enabled = catalog ? catalog.models.filter(m => m.visibility === 'list').map(m => m.slug) : models.map(m => m.model);
    let expanded = false;
    if (refresh && editable && catalog) {
      const discovery = await discoverModels(this.executable, environment(), catalog);
      catalog = discovery.catalog;
      expanded = discovery.added.length > 0;
      for (const m of discovery.added) models.push({ model: m.slug, displayName: m.display_name,
        defaultReasoningEffort: m.default_reasoning_level,
        supportedReasoningEfforts: m.supported_reasoning_levels.map(e => ({ reasoningEffort: e.effort })) });
    }
    return { models, expanded, model: user?.config?.model ?? config.model, effort: user?.config?.model_reasoning_effort ?? config.model_reasoning_effort,
      version: user?.version, editable, catalog, enabled };
  }

  async saveModelDefaults(model, effort, expectedVersion, visibility) {
    await this.ready;
    const edits = [
      { keyPath: 'model', value: model, mergeStrategy: 'upsert' },
      { keyPath: 'model_reasoning_effort', value: effort, mergeStrategy: 'upsert' },
    ];
    if (visibility) {
      const { defaults, selected } = visibility;
      const allowed = defaults.models.map((entry) => entry.model);
      if (!defaults.editable || !selected.includes(model) || new Set(selected).size !== selected.length ||
          selected.some((id) => !allowed.includes(id))) throw new Error('Select available models including the default.');
      const file = await writeSelection(this.executable, environment(), defaults.catalog, allowed, selected);
      edits.push({ keyPath: 'model_catalog_json', value: file, mergeStrategy: 'replace' });
    }
    return this.request('config/batchWrite', { expectedVersion, edits });
  }

  async consumeReset(creditId, idempotencyKey) {
    await this.ready;
    return this.request('account/rateLimitResetCredit/consume', { creditId, idempotencyKey });
  }

  async usage() { await this.ready; return this.request('account/rateLimits/read', {}); }

  async rename(threadId, name) {
    await this.ready;
    return this.request('thread/name/set', { threadId, name });
  }

  // Codex cannot name an archived thread, so restore it only for the rename.
  async renameArchived(threadId, name) {
    await this.setArchived(threadId, false);
    let failure;
    try { await this.rename(threadId, name); } catch (error) { failure = error; }
    try { await this.setArchived(threadId, true); }
    catch {
      throw new Error((failure ? 'Codex could not rename this chat' : 'The chat was renamed') +
        ', and Codex could not archive it again. It is now in the regular list.');
    }
    if (failure) throw failure;
  }

  static async createDraft(extensionRoot, version, cwd) {
    const client = new Codex(extensionRoot, version);
    const stopped = new Promise((resolve) => client.child.once('close', resolve));
    try {
      await client.ready;
      const { config } = await client.request('config/read', { cwd, includeLayers: false });
      const model = config.model;
      const effort = config.model_reasoning_effort;
      const { thread } = await client.request('thread/start', { cwd, ephemeral: false, model,
        config: effort ? { model_reasoning_effort: effort } : undefined });
      if (!validId(thread?.id) || pathKey(thread.cwd) !== pathKey(cwd)) throw new Error('Codex returned an unexpected chat.');
      // Persist the empty thread for the editor without claiming a user-supplied title.
      await client.request('thread/section/move', { threadId: thread.id, sectionId: null });
      if (model || effort) await client.request('thread/settings/update', { threadId: thread.id, model, effort });
      return thread.id;
    } finally {
      client.close();
      await stopped;
    }
  }

  async updateReadState(threadId, expectedRevision, type) {
    await this.ready;
    const result = await this.request('thread/readState/update', { threadId, expectedRevision, operation: { type } });
    return result.readState;
  }

  async lastTurn(threadId) {
    await this.ready;
    const page = await this.request('thread/turns/list', { threadId, sortDirection: 'desc', limit: 1, itemsView: 'notLoaded' });
    const turn = page.data[0];
    // A second app-server may describe an unfinished, externally owned turn as interrupted.
    return turn ? { turnId: turn.id, status: turn.status === 'interrupted' && turn.completedAt == null ? 'unconfirmed' : turn.status } : undefined;
  }

  async isOnlyCompletedTurn(threadId, turnId) {
    await this.ready;
    const page = await this.request('thread/turns/list', { threadId, sortDirection: 'desc', limit: 2, itemsView: 'notLoaded' });
    return !page.nextCursor && page.data.length === 1 && page.data[0].id === turnId && page.data[0].status === 'completed';
  }

  async setArchived(threadId, archived) {
    await this.ready;
    return this.request(archived ? 'thread/archive' : 'thread/unarchive', { threadId });
  }

  close(reason = 'Workspace Chats closed.') {
    if (this.closed) return;
    this.closed = true;
    this.lines?.close();
    if (!this.child) return;
    this.child.stdin.end();
    this.child.stdout.resume();
    const timer = setTimeout(() => { if (this.child.exitCode === null) this.child.kill(); }, 1800);
    timer.unref();
    this.child.once('close', () => clearTimeout(timer));
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(reason)); }
    this.pending.clear();
  }
}

module.exports = { Codex, executableAt, projectlessIds };
