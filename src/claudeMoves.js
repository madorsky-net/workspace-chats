'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { validId, plain } = require('./catalog');

function check(ok) {
  if (!ok) throw new Error('Claude groups changed or the profile format is unsupported. Refresh and try again.');
}

function planMove(before, sessions, target, membership) {
  const groups = structuredClone(before);
  const selected = new Set(sessions);
  check(selected.size && sessions.every(validId));
  for (const id of selected) {
    const current = groups.filter(g => g.sessionIds.includes(id));
    check(current.length <= 1 && current[0]?.id === membership?.['claude:' + id]);
  }
  let to;
  if (target) {
    check(target.label && target.label === plain(target.label, 60));
    if (target.nativeClaudeId) {
      to = groups.find(g => g.id === target.nativeClaudeId);
      check(to);
    } else {
      const same = groups.filter(g => g.name.toLowerCase() === target.label.toLowerCase());
      check(same.length <= 1);
      to = same[0];
      if (!to) {
        to = { id: randomUUID(), name: target.label, collapsed: false, sessionIds: [] };
        groups.push(to);
      }
    }
  }
  for (const group of groups) group.sessionIds = group.sessionIds.filter(id => !selected.has(id));
  if (to) to.sessionIds.push(...selected);
  check(groups.length <= 100 && groups.every(g => g.sessionIds.length <= 200) &&
    groups.reduce((n, g) => n + g.sessionIds.length, 0) <= 10000);
  return groups;
}

// VS Code owns this database. Replace only one folder's list, keeping both
// the profile value and its SQLite storage type intact on every other field.
function writeGroups(storage, folder, expected, replacement) {
  const { DatabaseSync } = require('node:sqlite');
  const file = path.join(storage, '..', 'state.vscdb');
  check(fs.existsSync(file));
  const root = fs.realpathSync(folder).replace(/[\\/]+$/, '');
  const key = 'sessionGroups:' + (process.platform === 'win32' ?
    root.replace(/^[A-Z]:/, drive => drive.toLowerCase()) : root);
  const db = new DatabaseSync(file, { allowExtension: false });
  try {
    db.exec('BEGIN IMMEDIATE');
    const entries = db.prepare("SELECT key,value FROM ItemTable WHERE key IN ('Anthropic.claude-code','anthropic.claude-code')").all();
    check(entries.length === 1);
    const entry = entries[0];
    const text = Buffer.from(entry.value).toString('utf8');
    const state = JSON.parse(text);
    check(state && typeof state === 'object' && !Array.isArray(state) && JSON.stringify(state) === text);
    const keys = Object.keys(state).filter(k => k === key ||
      process.platform === 'win32' && k.toLowerCase() === key.toLowerCase());
    check(keys.length <= 1);
    const field = keys[0] || key;
    check(JSON.stringify(state[field]) === JSON.stringify(expected));
    if (replacement === undefined) delete state[field];
    else state[field] = replacement;
    const updated = JSON.stringify(state);
    const value = typeof entry.value === 'string' ? updated : Buffer.from(updated);
    check(db.prepare('UPDATE ItemTable SET value=? WHERE key=? AND value=?').run(value, entry.key, entry.value).changes === 1);
    db.exec('COMMIT');
  } finally {
    db.close(); // Roll back any unfinished transaction.
  }
}

module.exports = { planMove, writeGroups };
