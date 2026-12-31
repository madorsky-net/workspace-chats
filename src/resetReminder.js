'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');

const hour = 3600000;
const root = path.join(os.homedir(), '.workspace-chats', 'reset-reminders');

// Separate markers keep simultaneous clicks and late events from one phase
// from hiding a different offer or the final-hour reminder.
function reminder(provider, account, credit, now, dir = root) {
  const expiry = credit?.expiresAt * 1000;
  const left = expiry - now;
  if (!account || !credit?.id || !(left > 0 && left <= 24 * hour)) return;
  const final = left < hour;
  const key = createHash('sha256').update(JSON.stringify([provider, account, credit.id, expiry, final])).digest('hex');
  const file = path.join(dir, expiry + '-' + key);
  return { key, file, hidden: fs.existsSync(file), nextPhase: final ? left : left - hour + 1 };
}

function dismiss(item) {
  const dir = path.dirname(item.file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.closeSync(fs.openSync(item.file, 'wx', 0o600)); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  void fs.promises.readdir(dir).then(names => {
    for (const name of names) {
      const match = /^(\d+)-[a-f0-9]{64}$/.exec(name);
      if (match && Number(match[1]) <= Date.now()) void fs.promises.unlink(path.join(dir, name)).catch(() => {});
    }
  }).catch(() => {});
}

function watch(item, refresh) {
  if (!item || item.hidden) return;
  const changed = stat => { if (stat.nlink) refresh(); };
  fs.watchFile(item.file, { persistent: false, interval: 1000 }, changed);
  if (fs.existsSync(item.file)) queueMicrotask(refresh);
  return () => fs.unwatchFile(item.file, changed);
}

module.exports = { reminder, dismiss, watch };
