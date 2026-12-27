'use strict';

const fs = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

// Activation starts the native process but can finish before its initialize reply.
// A missing or unrecognized log must not prevent loading the sidebar.
async function waitForNativeStartup(file, since, enabled, deadline = Date.now() + 5000) {
  const state = await watchStartup(file, since, enabled, deadline, 100, s => s.server === 'ready');
  // A slow spawn alone is not a failure. Only suppress restore for an
  // observed fatal error without a subsequent initialization reply.
  return !state.failed || state.server === 'ready';
}

async function startupRecoveryNeeded(file, since, enabled, deadline = since + 120000) {
  const recover = s => (s.timeout || s.failed) && (s.server === 'ready' || s.server === 'unknown');
  const state = await watchStartup(file, since, enabled, deadline, 1500, recover);
  return recover(state);
}

async function watchStartup(file, since, enabled, deadline, interval, done) {
  const state = { server: 'unknown', failed: false, timeout: false };
  let offset, partial = '';
  while (enabled()) {
    let handle;
    try {
      handle = await fs.open(file, 'r');
      const { size } = await handle.stat();
      if (offset === undefined || size < offset || size - offset > 262144) {
        offset = Math.max(0, size - 262144);
        partial = '';
      }
      if (size > offset) {
        const data = Buffer.alloc(size - offset);
        const { bytesRead } = await handle.read(data, 0, data.length, offset);
        offset += bytesRead;
        const lines = (partial + data.toString('utf8', 0, bytesRead)).split('\n');
        partial = lines.pop().slice(-2048);
        for (const line of lines) {
          // Codex writes local wall-clock timestamps, including milliseconds.
          const time = Date.parse(line.slice(0, 23).replace(' ', 'T'));
          if (!(time >= since && time <= deadline)) continue;
          const event = line.slice(24).trimEnd();
          if (event === '[info] [CodexMcpConnection] Spawning codex app-server') {
            state.server = 'starting';
          } else if (event === '[info] [CodexMcpConnection] Initialize received id=1') {
            state.server = 'ready';
          } else if (event.startsWith('[error] [CodexMcpConnection] Codex process fatal error')) {
            state.server = 'failed';
            state.failed = true;
          } else if (event.startsWith('[error] [CodexWebviewProvider] ') &&
              /\breason=renderer_ready_timeout\b/.test(event) && /\brole=panel\b/.test(event)) {
            state.timeout = true;
          }
        }
      }
    } catch { /* The official extension may not have opened its log yet. */ }
    finally { await handle?.close(); }
    // A failure later in the same batch invalidates an earlier initialize reply.
    if (done(state) || Date.now() >= deadline) break;
    await delay(Math.min(interval, deadline - Date.now()));
  }
  return state;
}

module.exports = { waitForNativeStartup, startupRecoveryNeeded };
