'use strict';

const path = require('node:path');
const { stripVTControlCharacters } = require('node:util');
const { resetCountdown } = require('./catalog');
const { escapeHtml: esc } = require('./usage');

function resetTime(text, now) {
  const match = text.match(/^Resets(?:([A-Z][a-z]{2})(\d{1,2}),)?(\d{1,2})(?::(\d{2}))?(am|pm)\(([\w/+-]+)\)/i);
  if (!match || match[6] !== Intl.DateTimeFormat().resolvedOptions().timeZone) return;
  const date = new Date(now);
  if (match[1]) {
    const month = 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(match[1]);
    if (month < 0 || month % 3) return;
    date.setMonth(month / 3, Number(match[2]));
  }
  date.setHours(Number(match[3]) % 12 + (match[5] === 'pm' ? 12 : 0), Number(match[4] || 0), 0, 0);
  if (date <= now) {
    if (match[1]) date.setFullYear(date.getFullYear() + 1);
    else date.setDate(date.getDate() + 1);
  }
  if (date - now <= 32 * 86400000) return +date;
}

// The CLI redraws individual cells, sometimes omitting the "u" in "Current".
// Only accept labeled limits. The activity breakdown also contains percentages.
function parseUsage(output, now = Date.now()) {
  const text = stripVTControlCharacters(output).replace(/\s/g, '');
  const windows = new Map();
  const pattern = /C[u]?rrent(session|week(?:\([^)]{1,50}\))?)[^\d%]{0,140}(\d{1,3}(?:\.\d+)?)%(used|left)/gi;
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
      const money = value => amount[1] + value.toFixed(2);
      windows.set('credits', { label: 'Usage credits', used: spent / cap * 100,
        balance: money(Math.max(0, cap - spent)) + ' left of ' + money(cap), spent: money(spent),
        reset: resetTime(text.slice(amount.index + amount[0].length), now) });
    }
  }
  return [...windows.values()];
}

function meters(rows, details = false, now = Date.now()) {
  return rows.map(({ label, used, reset, balance, spent }) => {
    const left = Number(Math.max(0, 100 - used).toFixed(1));
    const time = reset ? '<time>' + esc(resetCountdown(reset, now)) + ' · ' +
      esc(new Date(reset).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit',
        ...(balance ? { month: 'short', day: 'numeric' } : {}) })) + '</time>' : '';
    const warning = used >= 100 ? 'Limit reached' : used >= 90 ? 'Near limit' : '';
    return '<div class="claude-meter' + (warning ? ' near-limit' : '') + '"><span>' + esc(label) +
      '</span><progress max="100" value="' + Math.min(100, used) + '" aria-label="' + esc(label) +
      ' used"></progress><span>' + left + '% left</span>' + time +
      (balance ? '<span class="balance">' + esc(balance) + '</span>' : '') +
      (details ? '<span class="balance">' + Number(used.toFixed(1)) + '% used' + (spent ? ' · ' + esc(spent) + ' spent' : '') + '</span>' : '') +
      (warning ? '<span class="balance">' + warning + '</span>' : '') + '</div>';
  }).join('');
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
        if (/\/usageShowsessioncost,planusage/i.test(stripVTControlCharacters(output).replace(/\s/g, ''))) {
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

module.exports = { parseUsage, meters, readUsage };
