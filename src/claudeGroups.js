'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { validId, plain, pathKey } = require('./catalog');

// Claude Code keeps the list in its profile memento, scoped to the first folder.
// Reads never modify the profile. Experimental moves are explicit and guarded.
function readGroups(storage, folder, whenMissing) {
  if (!storage || !folder) return;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    const roots = new Set([pathKey(folder)]);
    try { roots.add(pathKey(fs.realpathSync(folder))); } catch { /* A mapped drive may be temporarily offline. */ }
    roots.delete('');
    db = new DatabaseSync(path.join(storage, '..', 'state.vscdb'), { readOnly: true, allowExtension: false });
    const entries = db.prepare("SELECT j.key AS scope, j.value AS groups, j.type AS kind FROM ItemTable AS t, json_each(CAST(t.value AS TEXT)) AS j " +
      "WHERE t.key = 'anthropic.claude-code' COLLATE NOCASE AND j.key GLOB 'sessionGroups:*'").all();
    const entry = entries.find(e => roots.has(pathKey(e.scope.slice('sessionGroups:'.length))));
    if (!entry) return whenMissing;
    if (entry.kind !== 'array') return;
    const groups = JSON.parse(entry.groups);
    if (groups.every(g => typeof g?.id === 'string' && plain(g.id, 200) === g.id && g.id && typeof g.name === 'string' && plain(g.name, 60) &&
      Array.isArray(g.sessionIds) && g.sessionIds.every(s => typeof s === 'string'))) return groups;
  } catch {
    // A busy profile or a changed schema must never be treated as an empty list.
  } finally { db?.close(); }
}

// This profile-wide set only classifies rows already found in this workspace.
function readArchived(storage) {
  if (!storage) return;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(path.join(storage, '..', 'state.vscdb'), { readOnly: true, allowExtension: false });
    const entry = db.prepare("SELECT json_extract(CAST(value AS TEXT), '$.hiddenSessionIds') AS ids " +
      "FROM ItemTable WHERE key = 'anthropic.claude-code' COLLATE NOCASE").get();
    if (!entry) return;
    const ids = JSON.parse(entry.ids ?? '[]');
    if (Array.isArray(ids)) return new Set(ids.filter(validId));
  } catch { /* Keep the previous snapshot while the profile is busy. */ }
  finally { db?.close(); }
}

// Show a workspace-bound native tab even before a readable transcript exists.
// Do not guess from the title alone or import closed panels from another root.
function includeOpenPanels(rows, tabs, panels, cwd) {
  const native = tabs.filter(t => t.input?.viewType?.endsWith('claudeVSCodePanel'));
  for (const tab of native) {
    const label = tab.label;
    if (!label || label === 'Claude Code' || native.some(t => t !== tab && t.label === label)) continue;
    const saved = panels.filter(p => p.title === label);
    if (saved.length !== 1 || saved[0].inferred || !validId(saved[0].sessionId)) continue;
    const sessionId = saved[0].sessionId;
    const id = 'claude:' + sessionId;
    if (!rows.has(id)) rows.set(id, { id, sessionId, cwd, title: plain(label), provider: 'Claude',
      display: 'unknown', panelOnly: true, updated: 0, created: 0 });
  }
}

// Claude Code cannot remove a chat from its group except through its own context
// menu. Workspace Chats ungroups by moving the chat here and shows its members as ungrouped.
const UNGROUPED = 'Ungrouped (Claude)';
const holding = name => typeof name === 'string' && name.trim().toLowerCase() === UNGROUPED.toLowerCase();

// Claude Code cannot archive a chosen session for another extension, but its
// group menu can archive every session in a group. Chats archived here wait in
// this group for that step. It is never shown as a group in the sidebar.
const ARCHIVED = 'Archived (Claude)';
const archiveHolding = name => typeof name === 'string' && name.trim().toLowerCase() === ARCHIVED.toLowerCase();
const awaitingArchive = all => new Set((all ?? []).filter(g => archiveHolding(g.name)).flatMap(g => g.sessionIds));

function importGroups(prefs, rows, all) {
  if (!all) return false;
  // Suppress only the exact empty group removed here. Native reuse restores it.
  const hidden = prefs.hiddenClaudeGroups || [];
  const retained = hidden.filter(id => all.some(g => g.id === id && !g.sessionIds.length));
  if (retained.length !== hidden.length) prefs.hiddenClaudeGroups = retained;
  const groups = all.filter(g => !holding(g.name) && !archiveHolding(g.name) && !retained.includes(g.id));
  // A chat waiting to be archived keeps its group here, so a restore can return it.
  const waiting = new Map(all.filter(g => archiveHolding(g.name)).flatMap(g => g.sessionIds.map(s => ['claude:' + s, g.id])));
  const before = prefs.claudeMembership || {};
  const next = { ...before };
  const members = new Map();
  let changed = retained.length !== hidden.length;
  const ids = new Set(groups.map(g => g.id));
  for (const group of prefs.groups.slice()) {
    if (!group.nativeClaudeId || ids.has(group.nativeClaudeId)) continue;
    const shared = Object.entries(prefs.assignments).some(([id, target]) => target === group.id && before[id] !== group.nativeClaudeId && !waiting.has(id));
    if (group.fromClaude && !group.sectionId && !shared) {
      prefs.groups.splice(prefs.groups.indexOf(group), 1);
    } else {
      delete group.nativeClaudeId;
      delete group.fromClaude;
    }
    changed = true;
  }
  for (const native of groups) {
    const name = plain(native.name, 60);
    const sameName = g => g.label.toLowerCase() === name.toLowerCase();
    let group = prefs.groups.find(g => g.nativeClaudeId === native.id);
    if (!group) {
      group = prefs.groups.find(g => !g.nativeClaudeId && sameName(g));
      if (!group) {
        let label = name;
        for (let n = 2; prefs.groups.some(g => g.label.toLowerCase() === label.toLowerCase()); n++) {
          label = name.slice(0, 50) + ' (' + n + ')';
        }
        group = { id: randomUUID(), label, fromClaude: true };
        prefs.groups.push(group);
      }
      group.nativeClaudeId = native.id;
      changed = true;
    } else if (group.fromClaude && group.label !== name && !prefs.groups.some(g => g !== group && sameName(g))) {
      group.label = name;
      changed = true;
    }
    for (const session of native.sessionIds) if (validId(session)) members.set('claude:' + session, group);
  }
  // Native membership also repairs local-only moves from earlier builds.
  // Leave an unlinked local group alone if Claude has never assigned the chat.
  for (const id of rows.keys()) {
    if (waiting.has(id)) {
      if (next[id] !== waiting.get(id)) { next[id] = waiting.get(id); changed = true; }
      continue;
    }
    const target = members.get(id);
    if (target?.nativeClaudeId === before[id] && (!target || prefs.assignments[id] === target.id)) continue;
    if (target) {
      next[id] = target.nativeClaudeId;
      prefs.assignments[id] = target.id;
    } else {
      delete next[id];
      delete prefs.assignments[id];
    }
    changed = true;
  }
  if (changed) prefs.claudeMembership = next;
  return changed;
}

// With group sync off, groups change only here. They stay local after sync is
// turned back on until the differences are resolved, so nothing is overwritten.
const syncOn = settings => settings.get('claude.syncGroups') !== false;
const localClaude = (prefs, settings) => !!prefs.claudeLocalGroups || !syncOn(settings);
const localGroup = (prefs, id) => prefs.groups.find(g => g.id === prefs.assignments[id]);

// claudeMembership holds the last placement seen in Claude Code. A chat needs
// syncing only if it moved here since then and Claude does not already match.
function needsSync(prefs, id, sessionId, native) {
  const group = localGroup(prefs, id);
  const seen = prefs.claudeMembership?.[id];
  if (group ? seen && group.nativeClaudeId === seen : !seen) return false;
  const current = native?.find(g => g.sessionIds.includes(sessionId));
  if (!group) return !!current && !holding(current.name);
  if (!current) return true;
  const linked = native.some(g => g.id === group.nativeClaudeId);
  return linked ? current.id !== group.nativeClaudeId : current.name.toLowerCase() !== group.label.toLowerCase();
}

// Records one confirmed move without importing Claude's other groups.
function recordMove(prefs, id, sessionId, native) {
  const current = native.find(g => g.sessionIds.includes(sessionId));
  const membership = prefs.claudeMembership ??= {};
  if (!current || holding(current.name)) { delete membership[id]; return; }
  membership[id] = current.id;
  const group = localGroup(prefs, id);
  if (group && !native.some(g => g.id === group.nativeClaudeId) && group.label.toLowerCase() === current.name.toLowerCase()) {
    group.nativeClaudeId = current.id;
  }
}

// Claude's panel labels may be truncated or padded to distinguish two tabs.
// Its workspace memento records the exact rendered title with the session ID.
function readPanels(storage) {
  if (!storage) return [];
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(path.join(storage, '..', 'state.vscdb'), { readOnly: true, allowExtension: false });
    const entry = db.prepare("SELECT json_extract(CAST(value AS TEXT), '$.panelTabSessions') AS tabs " +
      "FROM ItemTable WHERE key = 'anthropic.claude-code' COLLATE NOCASE").get();
    const panels = JSON.parse(entry?.tabs ?? '[]');
    if (Array.isArray(panels)) return panels.filter(p => validId(p?.sessionId) && typeof p.title === 'string');
  } catch { /* No saved bindings during startup or in another profile format. */ }
  finally { db?.close(); }
  return [];
}

function matchPanels(rows, tabs, panels = []) {
  const matches = new Map();
  const native = tabs.filter(t => t.input?.viewType?.endsWith('claudeVSCodePanel'));
  for (const tab of native) {
    const label = tab.label;
    if (!label || label === 'Claude Code' || native.some(t => t !== tab && t.label === label)) continue;
    const saved = panels.filter(p => p.title === label);
    if (saved.length) {
      if (saved.length !== 1 || saved[0].inferred) continue;
      const id = 'claude:' + saved[0].sessionId;
      if (rows.has(id)) matches.set(tab, id);
      continue;
    }
    // Before a profile write, accept only an unambiguous full or native short title.
    const candidates = [...rows].filter(([, row]) => row.title === label ||
      (label.length === 25 && label.endsWith('…') && row.title.length > 25 && row.title.startsWith(label.slice(0, 24))));
    if (candidates.length === 1) {
      const [id, row] = candidates[0];
      if (!panels.some(p => p.sessionId === row.sessionId)) matches.set(tab, id);
    }
  }
  return matches;
}

module.exports = { readArchived, includeOpenPanels, UNGROUPED, holding, ARCHIVED, awaitingArchive, syncOn, localClaude, localGroup, needsSync, recordMove, readGroups, importGroups, readPanels, matchPanels };
