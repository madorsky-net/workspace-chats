'use strict';

// Creates two disposable projects and history in a NEW Codex home. Never use a real Codex home.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { Codex } = require('../src/rpc');

async function makeFixture(parent, official, startup = false) {
  // macOS temp directories under /var resolve to /private/var in Codex.
  // Store the same canonical path in the database, rollouts and VS Code URI.
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(parent), 'host-'));
  const home = path.join(dir, 'codex-home');
  const folders = ['project', 'project-old'].map((name) => path.join(dir, name));
  for (const p of [home, ...folders, path.join(dir, 'extensions'), path.join(dir, 'vscode', 'User')]) fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(dir, 'vscode', 'User', 'settings.json'), JSON.stringify({
    'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false, 'telemetry.telemetryLevel': 'off',
    'update.mode': 'none', 'workbench.startupEditor': 'none', 'workbench.tips.enabled': false, 'window.restoreWindows': startup ? 'all' : 'none',
    ...(startup && { 'workspaceChats.codex.reopenRestoredChatsOnStartup': 'onTimeout' }),
  }));
  process.env.CODEX_HOME = home;
  const client = new Codex(official, '0.1.0');
  try {
    await client.list(folders);
    const stateFile = fs.readdirSync(home).find((f) => /^state_\d+\.sqlite$/.test(f));
    assert.ok(stateFile, 'Official Codex initialized its isolated state DB');
    const db = new DatabaseSync(path.join(home, stateFile));
    db.exec('PRAGMA busy_timeout=3000');
    const date = new Date();
    const stamp = date.toISOString(), unix = Math.floor(date / 1000);
    const ymd = stamp.slice(0, 10).split('-');
    const logdir = path.join(home, 'sessions', ...ymd);
    fs.mkdirSync(logdir, { recursive: true });
    const ids = [];
    const titles = ['PAS - Investigate SSO', 'Investigate a load balancer spike', 'Different project chat'];
    if (startup) titles.push('Review dashboard spacing', 'Update app theme');
    for (let i = 0; i < titles.length; i++) {
      const cwd = path.toNamespacedPath(folders[i === 2 ? 1 : 0]), id = randomUUID(), turn = randomUUID(), title = titles[i];
      ids.push(id);
      const file = path.join(logdir, 'rollout-' + stamp.slice(0, 19).replace(/:/g, '-') + '-' + id + '.jsonl');
      const lines = [
        { type: 'session_meta', payload: { id, timestamp: stamp, cwd, originator: 'codex_vscode', cli_version: '0.174.0', source: 'vscode', model_provider: 'openai' } },
        { type: 'event_msg', payload: { type: 'task_started', turn_id: turn, started_at: unix } },
        { type: 'event_msg', payload: { type: 'user_message', message: title, images: [], local_images: [], text_elements: [] } },
        { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: title }] } },
        { type: 'event_msg', payload: { type: 'task_complete', turn_id: turn, last_agent_message: 'Fixture completed.', completed_at: unix } },
      ];
      const tokenCount = i === 0 ? 10532 : i === 2 ? 987654 : 0;
      if (tokenCount) {
        const usage = { input_tokens: tokenCount - 32, cached_input_tokens: 0, output_tokens: 32, reasoning_output_tokens: 0, total_tokens: tokenCount };
        lines.splice(-1, 0, { type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage, last_token_usage: usage, model_context_window: null }, rate_limits: null } });
      }
      fs.writeFileSync(file, lines.map((event) => JSON.stringify({ timestamp: stamp, ...event })).join('\n') + '\n');
      db.prepare('INSERT OR REPLACE INTO threads (id,rollout_path,created_at,updated_at,source,model_provider,cwd,title,sandbox_policy,approval_mode,has_user_event,first_user_message,preview,name,recency_at,recency_at_ms,created_at_ms,updated_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, file, unix, unix, 'vscode', 'openai', cwd, title, '{"type":"read-only"}', 'never', 1, title, title, title, unix, +date, +date, +date);
      if (tokenCount) db.prepare('UPDATE threads SET tokens_used=? WHERE id=?').run(tokenCount, id);
    }
    db.close();
    const actual = await client.list([folders[0]]);
    assert.deepEqual(actual.map((r) => r.id).sort(), ids.filter((_, i) => i !== 2).sort(), 'Real Codex lists only this project');
    if (startup) ids.splice(2, 1);
    return { dir, home, folders, ids, official };
  } finally { client.close(); }
}

if (require.main === module) {
  makeFixture(process.argv[2], process.argv[3], process.argv[4] === 'startup').then((fixture) => {
    fs.writeFileSync(path.join(fixture.dir, 'fixture.json'), JSON.stringify(fixture));
    console.log(fixture.dir);
  }).catch((e) => { console.error(e); process.exitCode = 1; });
}
module.exports = { makeFixture };
