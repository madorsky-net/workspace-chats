'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validId } = require('./catalog');
const { LockOwners } = require('./lockOwners');

// Each IDE window owns its live app-server. Read only the fields needed for
// other windows, and only for IDs already returned by the account + folder query.
class Activity {
  constructor(home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')) {
    this.home = path.isAbsolute(home) ? home : undefined;
    this.retryAt = 0;
    this.lockOwners = new LockOwners();
  }

  connect() {
    if (this.db || !this.home || Date.now() < this.retryAt) return;
    this.retryAt = Date.now() + 60000;
    const file = path.join(this.home, 'thread_history_1.sqlite');
    if (!fs.existsSync(file)) return;
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
    try {
      db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=100');
      const hasStart = db.prepare('PRAGMA table_info(thread_turns)').all().some(column => column.name === 'started_at');
      this.latest = db.prepare('SELECT turn_id, status' + (hasStart ? ', started_at' : '') +
        ' FROM thread_turns WHERE thread_id = ? ORDER BY rollout_ordinal DESC LIMIT 1');
      // A structured async question can outlive the tool call that posted it.
      // Selecting only ordinal numbers keeps question text and tool arguments out of JS.
      this.question = db.prepare(
        "SELECT max(CASE WHEN item_type='userMessage' THEN rollout_ordinal END) AS answer, " +
        "max(CASE WHEN item_type='agentMessage' AND json_array_length(item_json,'$.questions')>0 THEN rollout_ordinal END) AS question " +
        "FROM thread_items WHERE thread_id=? AND turn_id=? AND item_type IN ('userMessage','agentMessage')");
      this.db = db;
    } catch (error) { db.close(); throw error; }
  }

  writer(id) {
    if (process.platform !== 'win32') return 'unknown';
    // Codex locks a byte range. Opening the file can succeed while a read in that range fails.
    try {
      const fd = fs.openSync(path.join(this.home, 'thread-writer-locks', id + '.lock'), 'r');
      try { fs.readSync(fd, Buffer.alloc(1), 0, 1, 0); }
      finally { fs.closeSync(fd); }
      return 'gone';
    } catch (err) {
      if (err.code === 'ENOENT') return 'gone';
      if (err.code === 'EBUSY') return 'present';
      return 'unknown';
    }
  }

  async writerOwners(chats, openIds) {
    if (process.platform !== 'win32' || !this.home) return {};
    const ids = chats.map(chat => chat.id).filter(id => validId(id) && openIds.has(id) && this.writer(id) === 'present');
    const owners = await this.lockOwners.query(path.join(this.home, 'thread-writer-locks'), ids);
    for (const id of Object.keys(owners)) {
      if (this.writer(id) !== 'present') delete owners[id];
    }
    return owners;
  }

  async externalWriters(chats, openIds) {
    const owners = await this.writerOwners(chats, openIds);
    return Object.fromEntries(Object.entries(owners).filter(([, owner]) => !owner.local));
  }

  get(chats) {
    const out = new Map();
    try {
      this.connect();
      if (!this.db) return out;
      for (const chat of chats) {
        if (chat.archived || !validId(chat.id)) continue;
        const turn = this.latest.get(chat.id);
        if (!turn) continue;
        const q = this.question.get(chat.id, turn.turn_id);
        out.set(chat.id, {
          turnId: turn.turn_id, status: turn.status,
          ...(turn.started_at > 0 ? { startedAt: turn.started_at } : {}),
          pendingQuestion: q?.question != null && (q.answer == null || q.question > q.answer),
          owner: turn.status === 'inProgress' ? this.writer(chat.id) : undefined,
        });
      }
    } catch { this.close(); }
    return out;
  }

  tokenTotals(chats) {
    const totals = new Map();
    const ids = chats.map((chat) => chat.id).filter(validId);
    if (!this.home || !ids.length) return totals;
    let db;
    try {
      const { DatabaseSync } = require('node:sqlite');
      db = new DatabaseSync(path.join(this.home, 'state_5.sqlite'), { readOnly: true, allowExtension: false });
      db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=100');
      // Zero is the state index's default before any token count has been recorded.
      const query = db.prepare('SELECT id, tokens_used FROM threads WHERE id IN (SELECT value FROM json_each(?)) AND tokens_used > 0');
      for (const row of query.all(JSON.stringify(ids))) {
        if (Number.isSafeInteger(row.tokens_used)) totals.set(row.id, row.tokens_used);
      }
    } catch { /* Missing or incompatible state index: the list can still show tab and turn status. */ }
    finally { db?.close(); }
    return totals;
  }

  close() { this.lockOwners.close(); if (this.db) this.db.close(); this.db = undefined; }
}
// A reopened editor can hold a writer for a turn left unfinished by an earlier process.
function reconcileWriter(turn, writer) {
  if (turn?.status === 'inProgress' && turn.startedAt > 0 && writer?.startedAt > turn.startedAt) {
    return { ...turn, status: 'interrupted', pendingQuestion: false };
  }
  return turn;
}
module.exports = { Activity, reconcileWriter };
