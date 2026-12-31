'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { validId, pathKey } = require('../catalog');

const { noFolder } = require('../bridge');

function read(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; }
}

function save(dir, name, text) {
  const temp = path.join(dir, randomUUID() + '.tmp');
  fs.writeFileSync(temp, text, { mode: 0o600, flag: 'wx' });
  try { fs.renameSync(temp, path.join(dir, name)); }
  finally { fs.rmSync(temp, { force: true }); }
}

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function heartbeat(dir) {
  save(dir, 'online', '');
  for (const name of fs.readdirSync(dir)) {
    if (!validId(path.parse(name).name) || !/\.(window|request|reply|tmp)$/.test(name)) continue;
    const file = path.join(dir, name);
    try { if (Date.now() - fs.statSync(file).mtimeMs > 90000) fs.unlinkSync(file); } catch {}
  }
}

function windows(dir) {
  const found = [];
  for (const name of fs.readdirSync(dir)) {
    const instance = path.basename(name, '.window');
    if (!name.endsWith('.window') || !validId(instance)) continue;
    const file = path.join(dir, name);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat || Math.abs(Date.now() - stat.mtimeMs) > 9000) continue;
    const info = read(file);
    if ((info.target === noFolder || pathKey(info.target)) && alive(info.pid) && Array.isArray(info.roots)) found.push({ ...info, instance });
  }
  return found.sort((a, b) => Number(b.focused) - Number(a.focused));
}

function choose(row, live) {
  const field = row.provider === 'Claude' ? 'claudeTabs' : 'tabs';
  if (row.noFolder) {
    const empty = live.filter(w => w.target === noFolder);
    return empty.find(w => w[field]?.includes(row.id)) || empty[0];
  }
  const folder = pathKey(row.cwd);
  if (!folder) return;
  const matches = live.filter(w => pathKey(w.target) === folder || w.roots.some(root => pathKey(root) === folder));
  return matches.find(w => w[field]?.includes(row.id)) || matches.find(w => pathKey(w.target) === folder) || matches[0];
}

async function send(dir, window, row) {
  const nonce = randomUUID();
  const expires = Date.now() + 20000;
  const request = window.instance + '.request';
  const reply = path.join(dir, nonce + '.reply');
  save(dir, request, JSON.stringify({ target: window.target, id: row.id, provider: row.provider, nonce, expires }));
  try {
    while (Date.now() < expires) {
      await delay(100);
      if (!fs.existsSync(reply)) continue;
      const result = fs.readFileSync(reply, 'utf8').trim();
      if (['ok', 'unfocused'].includes(result) && window.confirmedOpens) return result;
      if (result === 'missing') throw new Error('Enable the official ' + row.provider + ' extension in that profile.');
      if (result === 'unconfirmed') throw new Error('Chat requested. Could not confirm the active tab. Check the VS Code window.');
      throw new Error('VS Code could not confirm this chat.');
    }
    throw new Error('VS Code did not confirm the chat. Check the workspace window.');
  } finally {
    for (const name of [path.join(dir, request), reply]) fs.rmSync(name, { force: true });
  }
}

async function launch(config, row) {
  const { bus, editor, scheme } = config;
  let window = choose(row, windows(bus));
  // Empty windows have no URI to focus. Dispatch directly or launch a blank window.
  if (row.noFolder && window) return send(bus, window, row);
  const args = [...(config.editorArgs || [])];
  if (!window) {
    args.push('--new-window');
    if (read(path.join(bus, 'window-settings.json')).maximize !== false) args.push('--start-maximized');
  }
  if (!row.noFolder) {
    const target = window?.target || row.cwd;
    if (!path.isAbsolute(target) || /[\0\r\n]/.test(target) ||
        (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(target))) throw new Error('This chat has no local folder.');
    const stat = fs.statSync(target, { throwIfNoEntry: false });
    if (!stat?.isDirectory() && !(stat?.isFile() && target.endsWith('.code-workspace')))
      throw new Error('The original workspace is unavailable. Check the folder or drive.');
    args.push(stat.isDirectory() ? '--folder-uri' : '--file-uri', pathToFileURL(target).href);
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(VSCODE_|ELECTRON_|NODE_)/i.test(k)));
  // A different edition can have an active bridge. Never execute a file named by a mailbox.
  if (window && window.scheme !== scheme) {
    return send(bus, window, row);
  }
  await new Promise((resolve, reject) => {
    const child = spawn(editor, args, { env, cwd: path.dirname(editor), detached: true,
      shell: false, stdio: 'ignore' });
    child.once('error', () => reject(new Error('Could not start VS Code.')));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
  const until = Date.now() + 35000;
  while (!window && Date.now() < until) {
    await delay(300);
    window = choose(row, windows(bus).filter(w => w.scheme === scheme));
  }
  if (!window) throw new Error('No bridge response. Check workspace trust and Enable Local Bridge in the target VS Code profile.');
  return send(bus, window, row);
}

module.exports = { launch, choose, windows, heartbeat, save, read, alive };
