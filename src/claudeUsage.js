'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');

// Extension hosts can keep different in-memory globalState snapshots. Share
// only the latest limit rows within this local profile and CLI configuration.
function snapshotPath(dir) {
  const config = process.env.CLAUDE_CONFIG_DIR || '';
  const key = createHash('sha256').update(config).digest('hex').slice(0, 16);
  return path.join(dir, 'claude-limits-' + key + '.json');
}

const refreshInterval = 90000;

// A probe times out after 15 seconds. A crashed host must not block the
// remaining windows indefinitely. A read-only profile can still probe locally.
function claimProbe(dir) {
  const local = () => {};
  if (!dir) return local;
  const lock = snapshotPath(dir) + '.lock';
  const token = randomUUID();
  try {
    fs.mkdirSync(dir, { recursive: true });
    try {
      fs.writeFileSync(lock, token, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST') return local;
      if (Date.now() - fs.statSync(lock).mtimeMs > 30000) fs.unlinkSync(lock);
      return;
    }
    return () => {
      try { if (fs.readFileSync(lock, 'utf8') === token) fs.unlinkSync(lock); } catch {}
    };
  } catch { return local; }
}

function readSnapshot(dir, now = Date.now()) {
  if (!dir) return;
  try {
    const { checked, rows } = JSON.parse(fs.readFileSync(snapshotPath(dir), 'utf8'));
    if (!Number.isFinite(checked) || checked > now || now - checked >= refreshInterval ||
        !Array.isArray(rows) || !rows.length || !rows.every(row => typeof row?.label === 'string' &&
          Number.isFinite(row.used) && (row.reset == null || Number.isFinite(row.reset) && row.reset > now))) return;
    return { checked, rows };
  } catch { return; }
}

async function shareSnapshot(dir, checked, rows) {
  if (!dir || !rows.length) return;
  const file = snapshotPath(dir);
  const temp = file + '.' + randomUUID();
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    const limits = rows.map(({ label, used, amount, reset }) => ({ label, used, amount, reset }));
    await fs.promises.writeFile(temp, JSON.stringify({ checked, rows: limits }), { mode: 0o600, flag: 'wx' });
    await fs.promises.rename(temp, file);
  } catch {
    // A read-only profile must not prevent the live result being displayed.
    await fs.promises.unlink(temp).catch(() => {});
  }
}
const { stripVTControlCharacters } = require('node:util');
const { escapeHtml: esc, resetHtml, progressHtml } = require('./usage');

// Claude adds the year only when a reset falls in a different one, as in
// "Jan 4, 2027, 2am".
function resetTime(text, now) {
  const match = text.match(/^Resets(?:([A-Z][a-z]{2})(\d{1,2}),(?:(\d{4}),)?)?(\d{1,2})(?::(\d{2}))?(am|pm)\(([\w/+-]+)\)/i);
  if (!match || match[7] !== Intl.DateTimeFormat().resolvedOptions().timeZone) return;
  const date = new Date(now);
  if (match[1]) {
    const month = 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(match[1]);
    if (month < 0 || month % 3) return;
    date.setFullYear(Number(match[3] || date.getFullYear()), month / 3, Number(match[2]));
  }
  date.setHours(Number(match[4]) % 12 + (match[6] === 'pm' ? 12 : 0), Number(match[5] || 0), 0, 0);
  if (date <= now) {
    if (match[3]) return;
    if (match[1]) date.setFullYear(date.getFullYear() + 1);
    else date.setDate(date.getDate() + 1);
  }
  if (date - now <= 32 * 86400000) return +date;
}

// The CLI redraws individual cells, sometimes omitting the "u" in "Current".
// Only accept labeled limits. The activity breakdown also contains percentages.
// A promotion can add a multiplier such as "2x" to a heading. Allow no other
// number before the percentage, and never read past the next limit's heading.
function parseUsage(output, now = Date.now()) {
  const text = stripVTControlCharacters(output).replace(/\s/g, '');
  const windows = new Map();
  const pattern = /C[u]?rrent(session|week(?:\([^)]{1,50}\))?)(?:(?!Cu?rrent(?:session|week))(?:[^\d%]|\d+(?:\.\d+)?x)){0,140}?(\d{1,3}(?:\.\d+)?)%(used|left)/gi;
  for (const match of text.matchAll(pattern)) {
    const name = match[1].toLowerCase();
    const label = name === 'session' ? '5-hour limit' : name.includes('fable') ? 'Fable weekly' :
      ['week', 'week(allmodels)'].includes(name) ? 'Weekly limit' : null;
    if (!label || Number(match[2]) > 100) continue;
    const used = match[3].toLowerCase() === 'left' ? 100 - Number(match[2]) : Number(match[2]);
    const reset = resetTime(text.slice(match.index + match[0].length), now);
    windows.set(label, { label, used, reset });
  }
  const amount = /(?:Usagecredits|Extrausage|Monthlyspend)(?:used)?(US\$|\$|€|£)([\d,.]+)(?:spent|used)?(?:of|\/)(US\$|\$|€|£)([\d,.]+)/i.exec(text);
  if (amount && amount[1] === amount[3]) {
    const spent = Number(amount[2].replaceAll(',', '')), cap = Number(amount[4].replaceAll(',', ''));
    if (Number.isFinite(spent) && Number.isFinite(cap) && cap > 0) {
      const money = value => amount[1] + (Number.isInteger(value) ? value : value.toFixed(2));
      windows.set('credits', { label: 'Usage credits', used: spent / cap * 100,
        amount: money(spent) + ' / ' + money(cap),
        reset: resetTime(text.slice(amount.index + amount[0].length), now) });
    }
  }
  return [...windows.values()];
}

function meters(rows, now = Date.now()) {
  return rows.map(({ label, used, reset, amount }) => {
    const value = amount || Number(used.toFixed(1)) + '%';
    return '<div class="claude-meter' + (amount ? ' credit' : '') + '"><span>' + esc(label) +
      '</span>' + progressHtml(label, used, amount) + '<span class="percent">' + esc(value) +
      '</span>' + resetHtml(reset, now) + '</div>';
  }).join('');
}

// A cursor redraw can leave an X between the command and its description.
function usageSuggested(output) {
  return /\/usageX?Showsessioncost,planusage/i.test(stripVTControlCharacters(output).replace(/\s/g, ''));
}

async function readAccount(vscode, cwd) {
  try {
    const extension = vscode.extensions.getExtension('anthropic.claude-code');
    if (!extension || !cwd || !vscode.workspace.isTrusted || vscode.env.remoteName) return;
    const binary = path.join(extension.extensionPath, 'resources', 'native-binary', process.platform === 'win32' ? 'claude.exe' : 'claude');
    const exec = require('node:util').promisify(require('node:child_process').execFile);
    const { stdout } = await exec(binary, ['auth', 'status', '--json'],
      { cwd, windowsHide: true, timeout: 6000, maxBuffer: 65536 });
    const { loggedIn, email, orgId } = JSON.parse(stdout);
    if (!loggedIn || typeof email !== 'string' || !email.trim() || email.length > 320) return;
    const identity = createHash('sha256').update(JSON.stringify([email, orgId])).digest('hex');
    return { label: email.trim(), identity };
  } catch { return undefined; }
}

// Use the official extension binary in a private terminal. Never send Enter
// until Claude identifies /usage as a built-in command in its completion menu.
function readUsage(vscode, cwd, signal) {
  const extension = vscode.extensions.getExtension('anthropic.claude-code');
  if (!extension || !cwd || !vscode.workspace.isTrusted || vscode.env.remoteName) return Promise.resolve([]);
  const binary = path.join(extension.extensionPath, 'resources', 'native-binary', process.platform === 'win32' ? 'claude.exe' : 'claude');
  let pty;
  for (const dir of ['node_modules.asar', 'node_modules']) {
    try { pty = require(path.join(vscode.env.appRoot, dir, 'node-pty')); break; } catch {}
  }
  if (!pty) return Promise.resolve([]);
  return new Promise(resolve => {
    const terminal = pty.spawn(binary, ['--setting-sources', 'user', '--settings', '{"disableAllHooks":true}',
      '--strict-mcp-config', '--tools', ''], { cwd, cols: 120, rows: 55, env: process.env });
    let output = '', submitted = false, settle, done = false;
    const abort = () => finish([]);
    function finish(rows) {
      if (done) return;
      done = true;
      clearTimeout(start);
      clearTimeout(timeout);
      clearTimeout(settle);
      signal.removeEventListener('abort', abort);
      try { terminal.kill(); } catch {}
      resolve(rows);
    }
    function send(value) {
      try { terminal.write(value); } catch { abort(); }
    }
    const start = setTimeout(() => send('/usage'), 3000);
    const timeout = setTimeout(abort, 15000);
    signal.addEventListener('abort', abort, { once: true });
    terminal.onExit(abort);
    terminal.onData(chunk => {
      if (done) return;
      output = (output + chunk).slice(-65536);
      if (!submitted) {
        if (/safetycheck.*trust/i.test(stripVTControlCharacters(output).replace(/\s/g, ''))) return abort();
        if (usageSuggested(output)) {
          submitted = true;
          output = '';
          send('\r');
        }
        return;
      }
      const rows = parseUsage(output);
      if (rows.length && !settle) {
        settle = setTimeout(() => finish(parseUsage(output)), 2000);
      }
    });
  });
}

module.exports = { readAccount, parseUsage, meters, readUsage, usageSuggested, readSnapshot, shareSnapshot, claimProbe, refreshInterval };
