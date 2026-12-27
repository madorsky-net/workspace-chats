'use strict';

const fs = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

// Activation starts the native process but can finish before its initialize reply.
// A missing or unrecognized log must not prevent loading the sidebar.
async function waitForNativeStartup(file, since, enabled, deadline = Date.now() + 5000) {
  let ready = false, failed = false;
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
            ready = false;
          } else if (event === '[info] [CodexMcpConnection] Initialize received id=1') {
            ready = true;
            failed = false;
          } else if (event.startsWith('[error] [CodexMcpConnection] Codex process fatal error')) {
            ready = false;
            failed = true;
          }
        }
      }
    } catch { /* The official extension may not have opened its log yet. */ }
    finally { await handle?.close(); }
    // A failure later in the same batch invalidates an earlier initialize reply.
    if (ready || Date.now() >= deadline) break;
    await delay(Math.min(100, deadline - Date.now()));
  }
  // A slow spawn alone is fine. Only a fatal error without a subsequent
  // initialize reply suppresses last-chat restoration.
  return !failed;
}

module.exports = { waitForNativeStartup };
