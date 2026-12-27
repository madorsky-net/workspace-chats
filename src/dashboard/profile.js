'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathKey, plain, validId, sessionStatus } = require('../catalog');
const { awaitingArchive } = require('../claudeGroups');
const { query, entries } = require('./sessions');
const { read, save, choose } = require('./routing');

const categories = { test: 'Workspace Chats tests', codex: 'Dated Codex folders',
  scratch: 'Claude scratch workspaces', temporary: 'Temporary folders', local: 'Other workspaces' };

function category(folder) {
  const name = folder.replaceAll('\\', '/').toLowerCase();
  if (/\/workspace-chats-(?:live-)?[a-f0-9-]{32,36}\/(?:host-[^/]+\/)?project$|\/(?:tmp|temp)\/chatnaming-[\w-]+$/.test(name)) return 'test';
  if (/\/documents\/codex\/\d{4}-\d\d-\d\d\/[^/]+$/.test(name)) return 'codex';
  if (/\/claude-data\/.*\/scratch-workspaces\//.test(name)) return 'scratch';
  if (name.startsWith(os.tmpdir().replaceAll('\\', '/').toLowerCase() + '/') || /^\/(?:private\/)?tmp\//.test(name)) return 'temporary';
  return 'local';
}

function visibility(dir, rows, update) {
  const name = 'workspace-visibility.json';
  const prefs = read(path.join(dir, name));
  const groups = new Set(prefs.groups), hidden = new Set(prefs.hidden), shown = new Set(prefs.shown);
  if (update) {
    const { action, path: folder, group } = update;
    if (!['hide','show'].includes(action)) throw new Error('Choose Hide or Show.');
    const hide = action === 'hide';
    const key = pathKey(folder);
    if (group && !folder && Object.hasOwn(categories, group) && group !== 'local') {
      if (hide) groups.add(group); else groups.delete(group);
      for (const set of [hidden, shown]) for (const item of set) if (category(item) === group) set.delete(item);
    } else if (key && !group && rows.some(row => pathKey(row.cwd) === key)) {
      hidden.delete(key);
      shown.delete(key);
      if (hide !== groups.has(category(folder))) (hide ? hidden : shown).add(key);
    } else throw new Error('Workspace is no longer listed.');
    save(dir, name, JSON.stringify({ groups: [...groups], hidden: [...hidden], shown: [...shown] }));
  }
  const folders = new Map();
  const visible = rows.filter(row => {
    const key = pathKey(row.cwd), kind = category(row.cwd);
    if (!folders.has(key)) folders.set(key, { path: row.cwd, kind, source: categories[kind],
      hidden: hidden.has(key) || (groups.has(kind) && !shown.has(key)), count: 0, archived: 0,
      clients: [], providers: {}, connected: false });
    const folder = folders.get(key);
    folder[row.status === 'Archived' ? 'archived' : 'count']++;
    folder.providers[row.provider] = (folder.providers[row.provider] || 0) + 1;
    folder.connected ||= !!row.window;
    if (row.client && !folder.clients.includes(row.client)) folder.clients.push(row.client);
    return !folder.hidden;
  });
  return { workspaces: [...folders.values()], hiddenGroups: [...groups], rows: visible };
}

function settings(user) {
  try {
    const text = fs.readFileSync(path.join(user, 'settings.json'), 'utf8').replace(/^\uFEFF/, '')
      .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, m => m.startsWith('"') ? m : ' ')
      .replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, m => m === ',' ? '' : m);
    return JSON.parse(text) || {};
  } catch { return {}; }
}

function state(file, provider = 'madorsky-net.workspace-chats') {
  try {
    return query(file, db => JSON.parse(db.prepare('SELECT CAST(value AS TEXT) AS data FROM ItemTable WHERE key=? COLLATE NOCASE')
      .get(provider)?.data || '{}')) || {};
  } catch { return {}; }
}

function profile(user) {
  const global = path.join(user, 'globalStorage/state.vscdb');
  const local = state(global), native = state(global, 'anthropic.claude-code');
  const archived = new Set(native.hiddenSessionIds), assignments = new Map(), links = new Map(), claude = new Map();
  for (const [key, groups] of Object.entries(native)) {
    if (!key.startsWith('sessionGroups:') || !Array.isArray(groups)) continue;
    for (const id of awaitingArchive(groups.filter(g => typeof g?.name === 'string' && Array.isArray(g.sessionIds)))) archived.add(id);
    for (const group of groups) {
      if (!plain(group?.name) || /^ungrouped \(claude\)$/i.test(group.name)) continue;
      for (const id of group.sessionIds || []) if (validId(id))
        assignments.set('claude:' + id, { id: 'claude:' + group.id, label: plain(group.name) });
    }
  }
  const storage = path.join(user, 'workspaceStorage');
  for (const dir of entries(storage)) {
    if (!dir.isDirectory()) continue;
    const organizer = state(path.join(storage, dir.name, 'state.vscdb'))['workspaceChats.organizer.v1'];
    if (!organizer) continue;
    const groups = new Map();
    for (const g of organizer.groups || []) {
      if (!plain(g?.label)) continue;
      const group = { id: 'local:' + g.id, label: plain(g.label) };
      groups.set(g.id, group);
      if (g.sectionId) links.set('codex:' + g.sectionId, group);
      if (g.nativeClaudeId) links.set('claude:' + g.nativeClaudeId, group);
    }
    for (const id of Object.keys(organizer.sectionMoves || {})) assignments.set(id, null);
    for (const [id, group] of Object.entries(organizer.assignments || {}))
      if (groups.has(group)) assignments.set(id, groups.get(group));
    for (const [id, info] of Object.entries(organizer.claude || {})) claude.set(id, info);
  }
  const options = settings(user);
  return { archived, assignments, links, claude, baseline: local['workspaceChats.dailyAllowance'],
    view: { caseSensitive: process.platform !== 'win32', emoji: options['workspaceChats.autoTitleEmoji'] === true,
      emojiRules: options['workspaceChats.titleEmojiRules'], modern: options['claudeCode.newLook'] !== false,
      currency: options['workspaceChats.apiCostCurrency'] || '', first: options['workspaceChats.firstProvider'] || 'codex',
      auto: options['workspaceChats.codex.autoUseReset'] === true,
      rates: { models: local['workspaceChats.rates.v1.models']?.values || {}, quotes: local['workspaceChats.rates.v1.quotes']?.values || {} } } };
}

function annotate(row, live, ctx) {
  const codex = row.provider === 'Codex';
  const id = codex ? row.id : 'claude:' + row.id;
  row.key = row.provider + ':' + row.id;
  row.window = choose(row, live)?.instance || '';
  row.open = live.some(w => w[codex ? 'tabs' : 'claudeTabs']?.includes(row.id));
  const group = ctx.assignments.has(id) ? ctx.assignments.get(id) : row.group;
  row.group = ctx.links.get(group?.id) || group || null;
  if (!ctx.view.emoji) delete row.topic;
  if (!codex) {
    const local = ctx.claude.get(id);
    if (local?.archived || (ctx.archived.has(row.id) && !local?.restoredHere)) row.status = 'Archived';
    row.unread = !!local?.unread;
    row.title = plain(local?.title) || row.title;
  } else if (row.status !== 'Archived') {
    const states = live.filter(w => Math.abs(Date.now() - w.observed) <= 15000).map(w => w.states?.[id]);
    if (states.includes('approval')) row.status = 'Approval';
    else if (states.includes('waiting') || states.includes('question')) row.status = 'Needs input';
    else if (states.includes('running') && row.status !== 'Needs input') row.status = 'Working';
  }
  if (row.status === 'Archived') row.unread = false;
  const display = { Working: 'running', 'Needs input': 'waiting', Approval: 'approval' }[row.status] || 'unknown';
  row.mark = sessionStatus({ provider: row.provider, display, observation: { owner: row.writer ? 'present' : undefined },
    receipt: { firstUnread: row.unread } }, row.open).mark;
  delete row.writer;
}

function overlaps(rows) {
  const files = new Map();
  for (const row of rows) {
    const changes = row.edits;
    delete row.edits;
    if (row.status !== 'Working' || !row.cwd) continue;
    for (const file of new Set(changes)) {
      if (!file || typeof file !== 'string') continue;
      const key = pathKey(path.resolve(row.cwd, file)), other = files.get(key);
      if (other) {
        row.overlap = { file: path.basename(file), title: other.title };
        other.overlap = { file: path.basename(file), title: row.title };
      }
      files.set(key, row);
    }
  }
}

module.exports = { profile, visibility, annotate, overlaps, category };
