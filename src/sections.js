'use strict';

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

// Local actions stay in workspace storage until acknowledged. Native moves are
// imported only from current-account rows returned for the current workspace.
async function syncSections({ client, prefs, folders, namespace, current, persist, draft }) {
  const sections = await listSections(client);
  const bySection = new Map();
  for (const group of [...prefs.groups]) {
    if (!current() || !prefs.groups.includes(group)) return;
    if (group.fromClaude && !group.sectionId &&
        !Object.entries(prefs.assignments).some(([id, target]) => validId(id) && target === group.id)) continue;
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
      sections.set(section.id, section);
      await persist();
    }
    bySection.set(section.id, group.id);
  }
  if (!current()) return;
  const rows = await client.list(folders);
  if (draft && !rows.some(row => row.id === draft.id)) rows.push(draft);
  const reported = new Set(rows.map(row => row.id));
  const pending = prefs.sectionMoves;
  if (Object.keys(pending).some(id => !reported.has(id))) rows.push(...await client.list(folders, true));
  let changed = false;
  try {
    for (const row of rows) {
      if (!current()) return;
      const move = pending[row.id];
      const assigned = prefs.assignments[row.id];
      const group = prefs.groups.find(g => g.id === assigned);
      if (group && !bySection.has(group.sectionId)) continue;
      if (move) {
        const destination = group?.sectionId ?? null;
        // During migration, preserve a chat the desktop user already organized.
        // Ungroup only from a section managed by this workspace.
        const allowed = destination ? !move.migrate || !row.sectionId :
          row.sectionId && (row.sectionId === move.from || bySection.has(row.sectionId));
        if (row.sectionId !== destination && allowed) {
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
  if (prefs.groups.some(group => group.sectionId && !sections.has(group.sectionId))) {
    throw new Error('A linked Codex section is missing. Check the active Codex account or recreate the group to link a new section.');
  }
}

module.exports = { listSections, syncSections };
