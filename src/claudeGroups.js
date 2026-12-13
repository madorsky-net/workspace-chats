'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { validId, plain } = require('./catalog');

// Claude Code keeps the list in its profile memento, scoped to the first folder.
// Read just that key. Never update VS Code's database or its in-memory cache.
function readGroups(storage, folder) {
  if (!storage || !folder) return;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    const root = fs.realpathSync(folder).replace(/[\\/]+$/, '');
    db = new DatabaseSync(path.join(storage, '..', 'state.vscdb'), { readOnly: true, allowExtension: false });
    const match = process.platform === 'win32' ? ' COLLATE NOCASE' : '';
    const entry = db.prepare("SELECT j.value AS groups FROM ItemTable AS t, json_each(CAST(t.value AS TEXT)) AS j " +
      "WHERE t.key IN ('Anthropic.claude-code','anthropic.claude-code') AND j.key = ?" + match + " AND j.type = 'array'").get('sessionGroups:' + root);
    if (!entry) return;
    const groups = JSON.parse(entry.groups);
    if (groups.every(g => validId(g?.id) && typeof g.name === 'string' && plain(g.name, 60) &&
      Array.isArray(g.sessionIds) && g.sessionIds.every(s => typeof s === 'string'))) return groups;
  } catch {
    // A busy profile or a changed schema must never be treated as an empty list.
  } finally { db?.close(); }
}

function importGroups(prefs, rows, groups) {
  if (!groups) return false;
  const before = prefs.claudeMembership || {};
  const next = { ...before };
  const members = new Map();
  let changed = false;
  const ids = new Set(groups.map(g => g.id));
  for (const group of prefs.groups.slice()) {
    if (!group.nativeClaudeId || ids.has(group.nativeClaudeId)) continue;
    const shared = Object.entries(prefs.assignments).some(([id, target]) => target === group.id && before[id] !== group.nativeClaudeId);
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

module.exports = { readGroups, importGroups };
