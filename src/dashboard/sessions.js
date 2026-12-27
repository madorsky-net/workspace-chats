'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { DatabaseSync } = require('node:sqlite');
const { validId, pathKey, plain } = require('../catalog');
const { Activity } = require('../activity');
const { claudeSamples, readCodex } = require('../chatUsage');
const { read, alive } = require('./routing');

function query(file, load) {
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=120');
    return load(db);
  } finally { db.close(); }
}

function entries(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

function excerpt(role, value) {
  if (Array.isArray(value)) value = value.filter(p => p?.type === 'text').map(p => p.text).join(' ');
  if (typeof value !== 'string') return;
  let text = value.trim();
  if (!text || /^(# AGENTS\.md instructions|<(environment_context|system|permissions|command-|local-command-|task-notification|ide_|turn_aborted|tool|developer|user_instructions))/.test(text)) return;
  if (role === 'assistant' && text.length > 220) {
    const ending = text.replace(/```[\s\S]*?(?:```|$)/g, ' ').split(/(?<=[.!?])\s+|\n+/)
      .map(s => s.trim()).filter(s => s && !/^(let me know|would you like me to|if you want,? I can)\b/i.test(s)).at(-1);
    if (ending) text = ending.length > 220 ? '…' + ending.slice(-219) : ending;
  }
  return { role, text: plain(text.slice(0, 2048), 219) + (text.length > 220 ? '…' : '') };
}

const limited = value => /usage[_ -]?limit|quota exceeded|out of credits|hit your .*limit|reached your .*limit/i
  .test(JSON.stringify(value ?? '').slice(0, 3000));

function aggregate(samples) {
  const groups = new Map();
  for (const sample of samples) {
    const key = JSON.stringify([sample.priceId, sample.effort, sample.advisor]);
    const group = groups.get(key);
    if (!group) groups.set(key, { ...sample, calls: 1 });
    else {
      group.calls++;
      group.input += sample.input;
      group.output += sample.output;
      group.quantities = group.quantities && sample.quantities && group.quantities.map((v, i) => v + sample.quantities[i]);
    }
  }
  return [...groups.values()];
}

const total = groups => groups.reduce((n, item) => n + item.input + item.output, 0);

function rollout(home, file, id) {
  const inside = (root, name) => /^(sessions|archived_sessions)$/.test(path.relative(root, name).split(path.sep)[0]);
  if (!file || !path.isAbsolute(file) || file.split(path.sep).includes('..') || !inside(home, file)) return;
  const raw = file.replace(/\.zst$/, '');
  if (!raw.endsWith(id + '.jsonl')) return;
  for (const candidate of [file, raw + '.zst', raw]) {
    try {
      const resolved = fs.realpathSync.native(candidate);
      if (inside(fs.realpathSync.native(home), resolved) && path.basename(resolved) === path.basename(candidate)
          && fs.statSync(resolved).isFile()) return resolved;
    } catch {}
  }
}

function activity(db, rows, owner) {
  const turn = db.prepare('SELECT turn_id,status FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT 1');
  const recent = db.prepare("SELECT item_type,item_json FROM thread_items WHERE thread_id=? AND item_type IN ('userMessage','agentMessage') ORDER BY rollout_ordinal DESC LIMIT 12");
  const signals = db.prepare("SELECT item_type,item_json FROM thread_items WHERE thread_id=? AND turn_id=? AND item_type IN ('fileChange','error') ORDER BY rollout_ordinal DESC LIMIT 40");
  const question = db.prepare("SELECT item_type FROM thread_items WHERE thread_id=? AND turn_id=? AND (item_type='userMessage' OR (item_type='agentMessage' AND json_array_length(item_json,'$.questions')>0)) ORDER BY rollout_ordinal DESC LIMIT 1");
  for (const row of rows) {
    row.preview = [];
    for (const item of recent.all(row.id)) {
      try {
        const message = JSON.parse(item.item_json);
        const preview = item.item_type === 'userMessage' ? excerpt('user', message.content) : excerpt('assistant', message.text);
        if (preview && (!row.preview.length || preview.role === 'user')) row.preview.unshift(preview);
        if (preview?.role === 'user') break;
      } catch {}
    }
    if (row.status === 'Archived') continue;
    const current = turn.get(row.id);
    if (!current) continue;
    const { turn_id: tid, status } = current;
    if (['failed', 'inProgress'].includes(status)) {
      for (const item of signals.all(row.id, tid)) {
        try {
          const message = JSON.parse(item.item_json);
          if (item.item_type === 'error' && status === 'failed' && limited(message)) row.limited = true;
          if (item.item_type === 'fileChange') for (const change of message.changes) row.edits.push(change.path);
        } catch {}
      }
    }
    if (status === 'failed') row.status = 'Failed';
    else if (status === 'interrupted') row.status = 'Stopped';
    else {
      row.writer = status === 'inProgress' && owner.writer(row.id) === 'present';
      if (status === 'inProgress' && !row.writer) row.status = 'Unconfirmed';
      else if (question.get(row.id, tid)?.item_type === 'agentMessage') row.status = 'Needs input';
      else if (row.writer) row.status = 'Working';
      else if (status === 'completed') row.status = 'Done';
    }
  }
}

function clean(cwd) {
  return pathKey(cwd) ? path.normalize(cwd.replace(/^\\\\\?\\(?=[a-z]:)/i, '')) : '';
}

function codex(home, warnings) {
  const file = path.join(home, 'state_5.sqlite');
  if (!fs.existsSync(file)) return [];
  const rows = query(file, db => {
    const sections = db.prepare("SELECT 1 FROM sqlite_master WHERE name='thread_sections'").get();
    const sql = "SELECT t.id, t.cwd, t.name, substr(t.preview,1,400) topic, substr(t.title,1,155) title, " +
      "coalesce(t.recency_at,t.updated_at) updated, t.archived,t.tokens_used,t.rollout_path,t.originator, " +
      "r.first_unread_turn IS NOT NULL unread " + (sections ? ",s.id section,s.name label " : "") +
      "FROM threads t LEFT JOIN thread_read_receipts r ON r.thread_id=t.id " +
      (sections ? "LEFT JOIN thread_sections s ON s.id=t.thread_section_id " : "") +
      "WHERE t.source NOT LIKE '%\"subagent\"%' AND coalesce(t.thread_source,'') NOT IN ('guardian_review','subagent')";
    return db.prepare(sql).all().filter(t => validId(t.id)).map(t => ({
      provider: 'Codex', id: t.id, title: plain(t.name) || plain(t.title) || 'Untitled chat',
      cwd: clean(t.cwd), updated: t.updated, status: t.archived ? 'Archived' : 'Unknown',
      named: !!t.name, topic: t.name ? plain(t.topic, 400) : undefined, unread: !!t.unread,
      client: plain(t.originator), tokens: t.tokens_used || null, file: t.rollout_path, edits: [],
      group: t.section && t.label ? { id: 'codex:' + t.section, label: plain(t.label).replace(/^Chats \| .*? \| /, '') } : null,
    }));
  });
  try { query(path.join(home, 'thread_history_1.sqlite'), db => activity(db, rows, new Activity(home))); }
  catch { warnings.add('Codex activity is temporarily unavailable.'); }
  return rows;
}

async function transcript(file, id, stat) {
  let custom, generated, prompt, cwd, inherited, stopped = false;
  const messages = new Map(), edits = new Set();
  let preview = [];
  const stream = fs.createReadStream(file);
  try {
    for await (const line of readline.createInterface({ input: stream, crlfDelay: Infinity })) {
      if (line.length > 2000000) continue;
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (event?.sessionId !== id || event.isSidechain) continue;
      const { type, message } = event;
      if (type === 'custom-title') custom = plain(event.customTitle);
      if (type === 'ai-title') generated = plain(event.aiTitle);
      if (!['assistant', 'user'].includes(type)) continue;
      if (event.forkedFrom) inherited ||= event.cwd;
      else cwd ||= event.cwd;
      if (event.isApiErrorMessage) { stopped = limited(message?.content); continue; }
      const part = !event.isMeta && !event.isCompactSummary && excerpt(type, message?.content);
      if (part && type === 'user') {
        preview = [part];
        prompt ||= plain(part.text);
        edits.clear();
        stopped = false;
      }
      if (type !== 'assistant') continue;
      stopped = false;
      if (part) preview = [...preview.filter(p => p.role === 'user'), part];
      if (Array.isArray(message?.content)) for (const block of message.content) {
        if (block?.type === 'tool_use' && ['Edit','Write','MultiEdit'].includes(block.name)) edits.add(block.input?.file_path);
      }
      if (message?.id && message.usage) messages.set(message.id, claudeSamples(event));
    }
  } finally { stream.destroy(); }
  cwd = clean(cwd || inherited);
  if (!cwd) return;
  const samples = aggregate([...messages.values()].flat());
  return { id, cwd, provider: 'Claude', updated: stat.mtimeMs / 1000, named: !!(custom || generated), unread: false,
    title: custom || generated || prompt || 'Claude session', status: stopped ? 'Stopped' : 'Saved', limited: stopped,
    preview, samples, edits: [...edits], tokens: total(samples) || null };
}

async function claude(home, cache, warnings) {
  const projects = path.join(home, 'projects');
  const rows = new Map(), seen = new Set();
  for (const bucket of entries(projects)) {
    if (!bucket.isDirectory()) continue;
    for (const entry of entries(path.join(projects, bucket.name))) {
      const id = path.basename(entry.name, '.jsonl');
      if (!entry.isFile() || !entry.name.endsWith('.jsonl') || !validId(id)) continue;
      const file = path.join(projects, bucket.name, entry.name);
      seen.add(file);
      try {
        const stat = fs.statSync(file);
        const stamp = [stat.ino, stat.mtimeMs, stat.size].join(':');
        if (cache.get(file)?.stamp !== stamp) cache.set(file, { stamp, row: await transcript(file, id, stat) });
        const row = cache.get(file).row;
        if (row && (!rows.has(id) || row.updated > rows.get(id).updated)) rows.set(id, { ...row });
      } catch { warnings.add('Some Claude transcripts could not be read.'); }
    }
  }
  for (const file of cache.keys()) if (!seen.has(file)) cache.delete(file);
  const sessions = path.join(home, 'sessions');
  const records = entries(sessions).filter(e => e.isFile() && /^\d+\.json$/.test(e.name))
    .map(e => [e.name, read(path.join(sessions, e.name))])
    .sort(([,a],[,b]) => (a.statusUpdatedAt || a.updatedAt) - (b.statusUpdatedAt || b.updatedAt));
  for (const [name, info] of records) {
    const id = info.sessionId, cwd = clean(info.cwd);
    if (!validId(id) || !cwd || info.kind === 'subagent' || name !== info.pid + '.json' || !alive(info.pid)) continue;
    if (info.entrypoint === 'cli' && !rows.has(id)) continue;
    const row = rows.get(id) || { id, cwd, provider: 'Claude', title: plain(info.name) || 'Claude session',
      updated: (info.updatedAt || 0) / 1000, unread: false };
    if (pathKey(row.cwd) !== pathKey(cwd)) continue;
    row.status = ['waiting','needs_input','waiting_for_input','blocked','permission','needs_permission','waiting_for_permission'].includes(info.status)
      ? 'Needs input' : ['busy','running','working','active','thinking'].includes(info.status) ? 'Working'
        : info.status === 'idle' ? 'Idle' : 'Unknown';
    rows.set(id, row);
  }
  return [...rows.values()];
}

function history(config) {
  const cache = new Map(), costs = new Map();
  let queue = Promise.resolve();
  const owner = path.isAbsolute(process.env.CODEX_HOME || '') ? process.env.CODEX_HOME : path.join(config.home, '.codex');
  const directory = path.isAbsolute(process.env.CLAUDE_CONFIG_DIR || '') ? process.env.CLAUDE_CONFIG_DIR : path.join(config.home, '.claude');
  return async warnings => {
    const rows = [];
    try { rows.push(...codex(owner, warnings)); } catch { warnings.add('Codex index unavailable. Check the local profile.'); }
    try { rows.push(...await claude(directory, cache, warnings)); } catch { warnings.add('Claude history unavailable.'); }
    rows.sort((a,b) => b.updated - a.updated);
    for (const row of rows) {
      const { file, id, updated, tokens } = row;
      delete row.file;
      if (!tokens || !file) continue;
      const stamp = JSON.stringify([file, updated, tokens]);
      if (costs.get(id)?.stamp !== stamp) {
        const entry = { stamp, calculating: true };
        costs.set(id, entry);
        queue = queue.then(async () => {
          try {
            const safe = rollout(owner, file, id);
            const samples = safe && await readCodex(safe, id, aggregate);
            if (samples && total(samples) === tokens) entry.samples = samples;
          } catch {} finally { entry.calculating = false; }
        });
      }
      const entry = costs.get(id);
      row.samples = entry.samples;
      row.calculating = entry.calculating;
    }
    return rows;
  };
}

module.exports = { history, entries, query, excerpt, rollout };
