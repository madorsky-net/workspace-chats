'use strict';

const fs = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

async function startupPanelTimeout(file, since, enabled, deadline = since + 120000) {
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
          if (!line.includes('[error] [CodexWebviewProvider]') ||
              !/\breason=renderer_ready_timeout\b/.test(line) || !/\brole=panel\b/.test(line)) continue;
          // Codex writes local wall-clock timestamps, including milliseconds.
          const time = Date.parse(line.slice(0, 23).replace(' ', 'T'));
          if (time >= since && time <= deadline) return true;
        }
      }
    } catch { /* The official extension may not have opened its log yet. */ }
    finally { await handle?.close(); }
    if (Date.now() >= deadline) break;
    await delay(Math.min(1500, deadline - Date.now()));
  }
  return false;
}

module.exports = { startupPanelTimeout };
