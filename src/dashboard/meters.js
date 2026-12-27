'use strict';

const path = require('node:path');
const { Codex } = require('../rpc');
const { usageRows } = require('../catalog');
const { readAccount, readUsage, readSnapshot, claimProbe, shareSnapshot } = require('../claudeUsage');

async function codex(config, baseline) {
  if (!config.codex) return;
  const client = new Codex(config.codex, require('../../package.json').version);
  try {
    const [raw, account, activity] = await Promise.all([client.usage(), client.accountLabel().catch(() => {}),
      client.tokenUsage().catch(() => {})]);
    const now = Date.now();
    const limits = raw.rateLimitsByLimitId?.codex || raw.rateLimits || {};
    const windows = [limits.primary, limits.secondary].filter(w => Number.isFinite(w?.usedPercent));
    const rows = usageRows(raw).map(({ label, resetAt, percent }, i) => {
      const row = { label, reset: resetAt / 1000, used: percent, minutes: windows[i].windowDurationMins };
      if (resetAt > now && raw.accountId && baseline?.account === raw.accountId && baseline.label === label &&
          baseline.reset === resetAt && baseline.percent <= percent && new Date(baseline.at).toDateString() === new Date().toDateString()) {
        row.today = percent - baseline.percent;
        row.since = baseline.at / 1000;
      }
      return row;
    });
    const bank = raw.rateLimitResetCredits;
    const dates = (bank?.credits || []).filter(c => c.status === 'available' && c.resetType === 'codexRateLimits'
      && Number.isInteger(c.expiresAt)).map(c => c.expiresAt).sort((a,b) => a - b);
    return { rows, account, checked: now / 1000,
      credits: limits.credits?.hasCredits && !limits.credits.unlimited ? limits.credits.balance : undefined,
      resets: Number.isInteger(bank?.availableCount) ? Math.max(0, bank.availableCount - dates.filter(t => t <= now / 1000).length) : undefined,
      expires: dates.find(t => t > now / 1000), lifetime: activity?.summary?.lifetimeTokens, peak: activity?.summary?.peakDailyTokens,
      days: Object.fromEntries((activity?.dailyUsageBuckets || []).filter(d => typeof d.startDate === 'string' &&
        Number.isInteger(d.tokens)).map(d => [d.startDate.slice(0,10), d.tokens])) };
  } finally { client.close(); }
}

async function claude(config) {
  if (!config.claude) return;
  const host = { workspace: { isTrusted: true }, env: { appRoot: config.appRoot },
    extensions: { getExtension: () => ({ extensionPath: config.claude }) } };
  const account = await readAccount(host, config.bus);
  if (!account) return;
  const dir = path.join(config.user, 'globalStorage/madorsky-net.workspace-chats', account.identity);
  let snapshot = readSnapshot(dir);
  if (!snapshot) {
    const release = claimProbe(dir);
    if (!release) return;
    try {
      const rows = await readUsage(host, config.bus, AbortSignal.timeout(18000));
      snapshot = { checked: Date.now(), rows };
      if (rows.length) await shareSnapshot(dir, snapshot.checked, rows);
    } finally { release(); }
  }
  return { account: account.label, checked: snapshot.checked / 1000,
    rows: snapshot.rows.map(({label, used, amount, reset}) => ({ label, used, amount, reset: reset / 1000 })) };
}

function meters(config) {
  const states = {};
  return (manual, baseline) => {
    for (const [name, fetch] of Object.entries({ Codex: codex, Claude: claude })) {
      const state = states[name] ||= { rows: [], busy: false, attempt: 0, checked: 0 };
      const now = Date.now() / 1000;
      if (state.busy || now - state.attempt < (manual ? 30 : 90)) continue;
      state.attempt = now;
      state.busy = true;
      fetch(config, baseline).catch(() => {}).then(result => {
        states[name] = { rows: [], checked: 0, ...result, busy: false, failed: !result?.rows?.length, attempt: now };
      });
    }
    return states;
  };
}

module.exports = { meters };
