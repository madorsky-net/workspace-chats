'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');
const { validId, pathKey, plain } = require('./catalog');

async function readSession(file, cwd, sessionId, stat) {
  const input = fs.createReadStream(file, { encoding: 'utf8' });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  const messages = new Map();
  let custom, generated, prompt, matched = false;
  try {
    for await (const line of lines) {
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (event.sessionId !== sessionId || event.isSidechain) continue;
      if (event.type === 'ai-title') generated = plain(event.aiTitle);
      if (event.type === 'custom-title') custom = plain(event.customTitle);
      if (event.type !== 'user' && event.type !== 'assistant') continue;
      if (!matched && event.cwd) {
        if (pathKey(event.cwd) !== pathKey(cwd)) return;
        matched = true;
      }
      if (event.type === 'user' && !event.isMeta) prompt ||= plain(event.message?.content, 80);
      const message = event.message;
      if (event.type !== 'assistant' || !message?.usage || !message.id) continue;
      const counts = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']
        .map(key => message.usage[key]).filter(value => Number.isSafeInteger(value) && value >= 0);
      if (counts.length) messages.set(message.id, counts.reduce((a, b) => a + b, 0));
    }
  } finally { input.destroy(); }
  if (!matched) return;
  return { id: 'claude:' + sessionId, sessionId, cwd, provider: 'Claude',
    title: custom || generated || prompt || 'Claude session', updated: stat.mtimeMs / 1000,
    created: stat.birthtimeMs / 1000, tokens: messages.size ? [...messages.values()].reduce((a, b) => a + b, 0) : undefined };
}

async function loadClaude(folders, cache, home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) {
  const rows = new Map(), seen = new Set();
  let failed = false;
  for (const cwd of folders) {
    const dir = path.join(home, 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'));
    let files;
    try { files = await fs.promises.readdir(dir, { withFileTypes: true }); }
    catch (error) { if (error.code !== 'ENOENT') failed = true; continue; }
    for (const entry of files) {
      const id = path.basename(entry.name, '.jsonl');
      if (!entry.isFile() || !entry.name.endsWith('.jsonl') || !validId(id)) continue;
      const file = path.join(dir, entry.name);
      seen.add(file);
      try {
        const stat = await fs.promises.stat(file);
        const revision = [cwd, stat.mtimeMs, stat.size].join(':');
        if (cache.get(file)?.revision !== revision) {
          cache.set(file, { revision, row: await readSession(file, cwd, id, stat) });
        }
        const row = cache.get(file).row;
        if (row) rows.set(row.id, row);
      } catch { failed = true; }
    }
  }
  for (const file of cache.keys()) if (!seen.has(file)) cache.delete(file);
  return { rows, failed };
}

module.exports = { loadClaude };
