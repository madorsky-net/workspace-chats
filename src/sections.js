'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { validId } = require('./catalog');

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
      for (const owner of Object.values(state)) {
        // Desktop-only items such as pages can live in a custom section.
        for (const layout of Object.values(owner?.['sidebar-custom-sections-v3'] || {})) {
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
async function syncSections({ client, prefs, folders, namespace, current, persist, draft }) {
  const sections = await listSections(client);
  if (!current()) return;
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

module.exports = { listSections, syncSections, queueSectionCleanup, sectionEmpty };
