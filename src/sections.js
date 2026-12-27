'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { validId, plain } = require('./catalog');

const upgradeKey = 'workspaceChats.emptySectionsV1';
const failedSnapshots = new WeakSet();

// Record fresh installs too. Enabling sync later must not turn a new install
// into an upgrade, and this device-local marker must not use Settings Sync.
async function initializeSectionUpgrade(storage, existingOrganizer) {
  if (storage.get(upgradeKey) !== undefined) return;
  const upgrading = existingOrganizer || storage.get('workspaceChats.setupComplete');
  await storage.update(upgradeKey, upgrading ? 'pending' : { removed: [] });
}

function upgradePending(storage) {
  const state = storage?.get(upgradeKey);
  return state === 'pending' || !!state?.remaining?.length;
}

async function listSections(client) {
  await client.ready;
  const sections = new Map(), seen = new Set();
  let cursor = null;
  do {
    const page = await client.request('threadSection/list', { cursor, limit: 100 });
    for (const section of page.data) sections.set(section.id, section);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) throw new Error('Codex returned a repeated section page.');
    seen.add(cursor);
  } while (cursor);
  return sections;
}

function availableName(sections, name, ownId) {
  const used = new Set([...sections.values()].filter(s => s.id !== ownId).map(s => s.name.toLowerCase()));
  let candidate = name;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = name + ' (' + n + ')';
  return candidate;
}

function queueSectionCleanup(prefs, group) {
  if (validId(group.sectionId) && group.sectionName) {
    (prefs.sectionCleanup ??= {})[group.sectionId] = group.sectionName;
  }
}

// Older builds stored the requested name, before availableName resolved collisions.
function matchesLink(section, name) {
  if (!validId(section?.id) || !name?.startsWith('Chats | ') || section.appearance) return false;
  return section.name === name || (section.name.startsWith(name) && /^ \((?:[2-9]|[1-9]\d+)\)$/.test(section.name.slice(name.length)));
}

// Workspace history omits archived, attached and other folders' threads.
// Check for any reference without loading their contents. The app server
// remains the sole writer. Unknown storage formats must never imply empty.
function sectionEmpty(section, home = process.env.CODEX_HOME || path.join(require('node:os').homedir(), '.codex')) {
  if (!path.isAbsolute(home)) return false;
  let db;
  try {
    const file = path.join(home, '.codex-global-state.json');
    if (fs.statSync(file, { throwIfNoEntry: false })) {
      const state = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!state || typeof state !== 'object' || Array.isArray(state)) return false;
      for (const owner of [state, ...Object.values(state)]) {
        if (!owner || typeof owner !== 'object') continue;
        if (Object.keys(owner).some(k => k.startsWith('sidebar-custom-sections-') && k !== 'sidebar-custom-sections-v3')) return false;
        // Desktop-only items such as pages can live in a custom section.
        if (!Object.hasOwn(owner, 'sidebar-custom-sections-v3')) continue;
        const layouts = owner['sidebar-custom-sections-v3'];
        if (!layouts || typeof layouts !== 'object' || Array.isArray(layouts)) return false;
        for (const layout of Object.values(layouts)) {
          if (!Array.isArray(layout.sections) || JSON.stringify(layout.sections).includes(section.id)) return false;
        }
      }
    }
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(path.join(home, 'state_5.sqlite'), { readOnly: true, allowExtension: false });
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=100');
    return !!db.prepare('SELECT 1 FROM thread_sections WHERE id=? AND name=? AND appearance IS NULL ' +
      'AND NOT EXISTS (SELECT 1 FROM threads WHERE thread_section_id=?) ' +
      'AND NOT EXISTS (SELECT 1 FROM projects WHERE instr(metadata, ?))')
      .get(section.id, section.name, section.id, section.id);
  } catch { return false; }
  finally { db?.close(); }
}

// The old extension discarded IDs when groups were removed. Only the upgrade
// may use names. Leave both sides of a possible name collision alone.
function legacyCandidates(sections, prefs) {
  const linked = new Set([...prefs.groups.map(g => g.sectionId), ...Object.keys(prefs.sectionCleanup || {})]);
  const counts = new Map();
  const base = name => name.toLowerCase().replace(/ \(\d+\)$/, '');
  for (const { name } of sections.values()) counts.set(base(name), (counts.get(base(name)) || 0) + 1);
  const candidates = new Map();
  for (const section of sections.values()) {
    const { id, name } = section;
    if (linked.has(id) || !validId(id) || section.appearance || counts.get(base(name)) !== 1) continue;
    const match = /^Chats \| ([^|]+) \| ([^|]+)$/.exec(name);
    if (!match || match[1] !== plain(match[1], 80) || match[2] !== plain(match[2], 60)) continue;
    candidates.set(id, name);
  }
  return candidates;
}

// A VS Code host can still report "pending" after another sync has finished.
// Only one host per profile may choose IDs by name. Keep the empty marker even
// if saving the snapshot fails. Missing a cleanup is safer than deleting new sections.
function claimUpgradeScan(profileDir) {
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(path.join(profileDir, 'emptySectionsV1.claim'), '', { flag: 'wx', mode: 0o600 });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

async function upgradeSections({ storage, client, prefs, current, persist, profileDir }, sections) {
  if (failedSnapshots.has(storage)) return;
  let state = storage.get(upgradeKey);
  if (state === 'pending' && !claimUpgradeScan(profileDir)) return;
  const candidates = (state === 'pending' || state?.remaining?.length) && legacyCandidates(sections, prefs);
  if (state === 'pending') {
    // Freeze the original empty set before issuing any deletes. A retry must
    // never pick up a later section or one that contained a chat at upgrade.
    const remaining = [...candidates].filter(([id]) => sectionEmpty(sections.get(id), client.codexHome));
    state = { remaining, removed: [] };
    try { await storage.update(upgradeKey, state); }
    catch (error) {
      // Memento.get can expose the in-memory value even when the write failed.
      failedSnapshots.add(storage);
      throw error;
    }
  }
  while (state?.remaining?.length && current()) {
    const [[id, name], ...remaining] = state.remaining;
    const section = sections.get(id);
    let removed = state.removed;
    if (section && candidates.get(id) === name && !prefs.groups.some(g => g.sectionId === id) &&
        sectionEmpty(section, client.codexHome)) {
      await client.request('threadSection/delete', { sectionId: id });
      sections.delete(id);
      removed = [...removed, id];
    }
    state = { remaining, removed };
    await storage.update(upgradeKey, state);
  }
  // A different workspace may have performed the profile's one-time pass.
  // Only forget a missing link if that pass actually deleted its exact ID.
  if (!current() || !state?.removed?.length) return;
  let changed = false;
  for (const group of prefs.groups) {
    if (sections.has(group.sectionId) || !state.removed.includes(group.sectionId)) continue;
    delete group.sectionId;
    delete group.sectionName;
    changed = true;
  }
  if (changed) await persist();
}

async function cleanupSections(client, prefs, sections, current, persist) {
  const assigned = new Set(Object.entries(prefs.assignments).filter(([id]) => validId(id)).map(([, group]) => group));
  const candidates = new Map(Object.entries(prefs.sectionCleanup || {}));
  for (const group of prefs.groups) {
    if (!group.sectionId) continue;
    if (assigned.has(group.id)) candidates.delete(group.sectionId);
    else candidates.set(group.sectionId, group.sectionName);
  }
  for (const [sectionId, name] of candidates) {
    if (!current()) return;
    const section = sections.get(sectionId);
    if (!matchesLink(section, name) || !sectionEmpty(section, client.codexHome)) continue;
    await client.request('threadSection/delete', { sectionId });
    for (const group of prefs.groups) {
      if (group.sectionId !== sectionId) continue;
      delete group.sectionId;
      delete group.sectionName;
    }
    delete prefs.sectionCleanup?.[sectionId];
    await persist();
  }
}

// Local actions stay in workspace storage until acknowledged. Native moves are
// imported only from current-account rows returned for the current workspace.
async function syncSections(options) {
  const { client, current, storage } = options;
  const sections = await listSections(client);
  // A declined upgrade deletion must not block ordinary moves or draft sync.
  let upgradeError;
  if (storage && current()) {
    try { await upgradeSections(options, sections); }
    catch (error) { upgradeError = error; }
  }
  if (current()) await syncWorkspaceSections(options, sections);
  if (upgradeError) throw upgradeError;
}

async function syncWorkspaceSections({ client, prefs, folders, namespace, current, persist, draft }, sections) {
  if (!prefs.groups.some(g => g.sectionId) && !Object.keys(prefs.sectionMoves).length) {
    return cleanupSections(client, prefs, sections, current, persist);
  }
  const rows = await client.list(folders);
  if (draft && !rows.some(row => row.id === draft.id)) rows.push(draft);
  const reported = new Set(rows.map(row => row.id));
  const pending = prefs.sectionMoves;
  if (Object.keys(pending).some(id => !reported.has(id))) rows.push(...await client.list(folders, true));
  const destinations = new Set(rows.filter(row => pending[row.id] && (!pending[row.id].migrate || !row.sectionId))
    .map(row => prefs.assignments[row.id]));
  const bySection = new Map();
  for (const group of [...prefs.groups]) {
    if (!current() || !prefs.groups.includes(group)) return;
    if (!group.sectionId && !destinations.has(group.id)) continue;
    const desired = 'Chats | ' + namespace + ' | ' + group.label;
    let section = sections.get(group.sectionId);
    if (!section && group.sectionId) {
      // A missing ID may belong to a different account or a deleted section.
      continue;
    }
    if (!section || desired !== group.sectionName) {
      const name = availableName(sections, desired, group.sectionId);
      const creating = !section;
      const result = creating ? await client.request('threadSection/create', { name }) :
        await client.request('threadSection/update', { sectionId: section.id, name });
      section = result.section;
      if (!validId(section?.id)) throw new Error('Codex returned an invalid section.');
      if (!current()) return;
      group.sectionId = section.id;
      group.sectionName = desired;
      if (!prefs.groups.includes(group)) queueSectionCleanup(prefs, group);
      sections.set(section.id, section);
      await persist();
    }
    bySection.set(section.id, group.id);
  }
  if (!current()) return;
  let changed = false;
  try {
    for (const row of rows) {
      if (!current()) return;
      const move = pending[row.id];
      const assigned = prefs.assignments[row.id];
      const group = prefs.groups.find(g => g.id === assigned);
      const alreadyOrganized = move?.migrate && row.sectionId;
      if (group && !bySection.has(group.sectionId) && !alreadyOrganized) continue;
      if (move) {
        const destination = group?.sectionId ?? null;
        // During migration, preserve a chat the desktop user already organized.
        // Ungroup only from a section managed by this workspace.
        const allowed = destination || (row.sectionId && (row.sectionId === move.from || bySection.has(row.sectionId)));
        if (!alreadyOrganized && row.sectionId !== destination && allowed) {
          await client.request('thread/section/move', { threadId: row.id, sectionId: destination });
          row.sectionId = destination;
        }
        if (!current() || pending[row.id] !== move) continue;
        delete pending[row.id];
        changed = true;
      }
      const nativeGroup = bySection.get(row.sectionId);
      if (nativeGroup !== assigned) {
        if (nativeGroup) prefs.assignments[row.id] = nativeGroup;
        else delete prefs.assignments[row.id];
        changed = true;
      }
    }
  } finally {
    if (changed && current()) await persist();
  }
  await cleanupSections(client, prefs, sections, current, persist);
  if (prefs.groups.some(group => group.sectionId && !sections.has(group.sectionId))) {
    throw new Error('A linked Codex section is missing. Check the active Codex account or recreate the group to link a new section.');
  }
}

module.exports = { listSections, syncSections, queueSectionCleanup, sectionEmpty, initializeSectionUpgrade, upgradePending };
