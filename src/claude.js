'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');
const { validId, pathKey, plain } = require('./catalog');
const { claudeSamples, summarize } = require('./chatUsage');

async function readSession(file, cwd, sessionId, stat, roots) {
  const input = fs.createReadStream(file, { encoding: 'utf8' });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  const messages = new Map();
  let custom, generated, prompt, finished, inheritedParent, inheritedMatch = false, matched = false;
  try {
    for await (const line of lines) {
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (event?.sessionId !== sessionId || event.isSidechain) continue;
      if (event.type === 'ai-title') generated = plain(event.aiTitle);
      if (event.type === 'custom-title') custom = plain(event.customTitle);
      if (event.type !== 'user' && event.type !== 'assistant') continue;
      // Copied turns in a fork carry the original session's working directory.
      // Prefer the fork's own first turn, and verify copy-only forks after scanning.
      const parent = event.forkedFrom?.sessionId;
      if (validId(parent)) {
        if (!inheritedParent) inheritedParent = parent;
        if (roots.has(pathKey(event.cwd))) inheritedMatch = true;
      } else if (!matched && event.cwd) {
        if (!roots.has(pathKey(event.cwd))) return;
        matched = true;
      }
      if (event.type === 'user' && !event.isMeta) prompt ||= plain(event.message?.content, 80);
      const message = event.message;
      finished = event.type === 'assistant' && (message?.stop_reason === 'end_turn' ||
        message?.stop_reason === 'stop_sequence' || (!message?.stop_reason &&
          Array.isArray(message?.content) && message.content.at(-1)?.type === 'text'));
      if (event.type !== 'assistant' || !message?.usage || !message.id) continue;
      messages.set(message.id, claudeSamples(event));
    }
  } finally { input.destroy(); }
  if (!matched && !inheritedMatch && !inheritedParent) return;
  const usage = summarize([...messages.values()].flat());
  return { id: 'claude:' + sessionId, sessionId, cwd, provider: 'Claude',
    requiresParent: matched || inheritedMatch ? undefined : inheritedParent,
    display: finished ? 'finished' : 'unknown',
    title: custom || generated || prompt || 'Claude session', named: !!(custom || generated), updated: stat.mtimeMs / 1000,
    created: stat.birthtimeMs / 1000, usage, tokens: usage?.tokens };
}

// The Claude CLI publishes one small record per process. History timestamps
// alone cannot distinguish a running tool from an interrupted turn.
async function liveStates(home, rows) {
  const states = new Map();
  if (!rows.size) return states;
  const dir = path.join(home, 'sessions');
  const files = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const file of files) {
    if (!file.isFile() || !/^\d+\.json$/.test(file.name)) continue;
    try {
      const record = JSON.parse(await fs.promises.readFile(path.join(dir, file.name), 'utf8'));
      const id = 'claude:' + record.sessionId;
      const row = rows.get(id);
      if (!row || pathKey(record.cwd) !== pathKey(row.cwd) || !Number.isSafeInteger(record.pid) ||
          record.pid <= 0 || file.name !== record.pid + '.json' || record.kind === 'subagent') continue;
      process.kill(record.pid, 0); // Liveness probe only. No signal is sent.
      const status = record.status;
      const display = ['waiting', 'needs_input', 'waiting_for_input', 'blocked', 'permission', 'needs_permission'].includes(status)
        ? 'waiting' : ['working', 'running', 'busy', 'thinking', 'active'].includes(status) ? 'running'
          : status === 'idle' ? (row.display === 'finished' ? 'finished' : 'idle') : undefined;
      const at = Number(record.statusUpdatedAt || record.updatedAt || 0);
      if (display && (!states.has(id) || states.get(id).at < at)) states.set(id, { display, at });
    } catch { /* The process exited or its record is being replaced. */ }
  }
  return states;
}

async function loadClaude(folders, cache, home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) {
  const rows = new Map(), seen = new Set();
  let failed = false;
  const buckets = new Map();
  for (const cwd of folders) {
    const aliases = new Set([path.resolve(cwd)]);
    try { aliases.add(await fs.promises.realpath(cwd)); } catch { /* Keep the original local path. */ }
    const roots = new Set([...aliases].map(name => pathKey(name)));
    for (const name of aliases) {
      const dir = path.join(home, 'projects', name.replace(/[^a-zA-Z0-9]/g, '-'));
      buckets.set(JSON.stringify([cwd, pathKey(dir)]), { dir, cwd, roots });
    }
  }
  for (const { dir, cwd, roots } of buckets.values()) {
    let files;
    try { files = await fs.promises.readdir(dir, { withFileTypes: true }); }
    catch (error) {
      if (error.code !== 'ENOENT') {
        failed = true;
        // Keep known chats on transient access failures, never across workspaces.
        for (const [file, { row }] of cache) {
          if (row?.cwd === cwd && path.dirname(file) === dir) {
            seen.add(file);
            rows.set(row.id, row);
          }
        }
      }
      continue;
    }
    for (const entry of files) {
      const id = path.basename(entry.name, '.jsonl');
      if (!entry.isFile() || !entry.name.endsWith('.jsonl') || !validId(id)) continue;
      const file = path.join(dir, entry.name);
      seen.add(file);
      try {
        const stat = await fs.promises.stat(file);
        const revision = [cwd, ...roots, stat.mtimeMs, stat.size].join(':');
        if (cache.get(file)?.revision !== revision) {
          cache.set(file, { revision, row: await readSession(file, cwd, id, stat, roots) });
        }
        const row = cache.get(file).row;
        if (row) rows.set(row.id, row);
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        failed = true;
        const previous = cache.get(file)?.row;
        if (previous?.cwd === cwd) rows.set(previous.id, previous);
      }
    }
  }
  for (const file of cache.keys()) if (!seen.has(file)) cache.delete(file);
  for (const [id, row] of rows) {
    if (!row.requiresParent) continue;
    const parent = rows.get('claude:' + row.requiresParent);
    if (!parent || parent.requiresParent || parent.cwd !== row.cwd) rows.delete(id);
  }
  for (const [id, state] of await liveStates(home, rows)) {
    rows.set(id, { ...rows.get(id), display: state.display, observation: { owner: 'present' } });
  }
  return { rows, failed };
}

module.exports = { loadClaude };
