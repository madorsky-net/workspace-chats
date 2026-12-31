'use strict';

const { usageRows, compactTokens } = require('./catalog');
const { escapeHtml: esc, resetHtml, progressHtml } = require('./usage');

const dashboard = 'https://chatgpt.com/settings/usage?tab=overview';
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const date = (ms) => new Date(ms).toLocaleString(undefined, {
  weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

function availableReset(limits, now = Date.now()) {
  const summary = limits?.rateLimitResetCredits;
  if (!limits?.accountId || !(summary?.availableCount > 0) || !Array.isArray(summary.credits)) return;
  return summary.credits.filter((credit) => typeof credit?.id === 'string' && credit.id.trim() && credit.resetType === 'codexRateLimits' &&
    credit.status === 'available' && (credit.expiresAt == null ||
      Number.isSafeInteger(credit.expiresAt) && new Date(credit.expiresAt * 1000).getTime() > now))
    .sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
}

const dayMs = 86400000;

// Schedule the threshold, each visible minute change and expiry from the same
// deadline. Round down so the countdown never promises extra time to redeem.
function resetExpiry(credit, now) {
  if (!credit?.expiresAt) return {};
  const left = credit.expiresAt * 1000 - now;
  if (left <= 0) return {};
  if (left > dayMs) return { delay: Math.min(left - dayMs, dayMs) };
  const minutes = Math.floor(left / 60000);
  const parts = [];
  if (minutes >= 60) parts.push(Math.floor(minutes / 60) + 'h');
  if (minutes % 60) parts.push(minutes % 60 + 'm');
  return {
    delay: minutes ? left % 60000 + 1 : left,
    warning: { remaining: parts.join(' ') || '<1m', deadline: date(credit.expiresAt * 1000) },
  };
}

const dayLabel = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

// Convert the local calendar date to an ordinal. Advancing by one ordinal always
// advances one displayed date, including when daylight saving changes overnight.
function calendarDay(ms) {
  const local = new Date(ms);
  return Date.UTC(local.getFullYear(), local.getMonth(), local.getDate());
}

// A baseline belongs to one account, local date and allowance window.
function dailyAllowance(previous, limits, rows, now) {
  if (!limits?.accountId) return;
  const row = rows.find(r => r.label === 'Weekly limit') || rows.find(r => r.resetAt > now);
  if (!row || !(row.resetAt > now)) return;
  if (previous?.account === limits.accountId && previous.label === row.label && previous.reset === row.resetAt &&
      calendarDay(previous.at) === calendarDay(now) && previous.percent <= row.percent) return previous;
  return { account: limits.accountId, label: row.label, reset: row.resetAt, at: now, percent: row.percent };
}

function monthlyChart(days, lastKey) {
  const peak = Math.max(0, ...days.map(day => day.count ?? 0));
  // Choose integer token intervals with readable labels and at most four grid spaces.
  const target = Math.max(1, peak / 4);
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 2.5, 5, 10].map(n => magnitude * n).find(n => n >= target && Number.isInteger(n));
  const intervals = Math.ceil(peak / step);
  const ceiling = intervals * step;
  const axisY = value => ceiling ? 88 - 80 * value / ceiling : 88;
  const ticks = Array.from({length: intervals + 1}, (_, i) => (intervals - i) * step);
  const scale = ticks.map(value => '<span>' + compactTokens.format(value) + '</span>').join('');
  const grid = ticks.map(value => '<path class="' + (value ? 'chart-gridline' : 'chart-axis') +
    '" d="M0 ' + axisY(value) + 'h300"/>').join('');
  const peakLine = peak > 0 ? '<path class="peak-line" d="M0 ' + axisY(peak) + 'h300"/>' : '';
  const bars = days.map(({key, label, count}, i) => {
    const x = i * 10 + 1;
    const isPeak = peak > 0 && count === peak;
    const title = label + ': ' + (count === undefined ? (lastKey && key < lastKey ? 'No report' : 'Pending') : compactTokens.format(count) + ' tokens');
    const height = count > 0 ? Math.max(1, 80 * count / ceiling) : 0;
    const mark = count === undefined ? '<path class="missing-bar" d="M' + x + ' 93h7"/>' :
      count === 0 ? '<circle cx="' + (x + 3.5) + '" cy="87" r="1.5"/>' :
      '<rect' + (isPeak ? ' class="peak-bar"' : '') + ' x="' + x + '" y="' + (88 - height) + '" width="7" height="' + height + '" rx="1"/>';
    return '<g data-tooltip="' + esc(title + (isPeak ? ' (30-day peak)' : '')) + '">' + mark +
      '<rect x="' + (x - 1) + '" width="10" height="96" fill="transparent"/></g>';
  }).join('');
  const labels = [days[0], days[14], days.at(-1)].map(day => '<time datetime="' + day.key + '">' + day.label.split(', ')[1] + '</time>').join('');
  const caption = days.some(d => d.count !== undefined) ? '<figcaption' + (peak > 0 ? ' class="peak-label"' : '') +
    '>Peak ' + compactTokens.format(peak) + '</figcaption>' : '';
  return '<figure class="monthly-chart">' + caption + '<div class="monthly-plot"><div class="chart-scale" aria-hidden="true">' + scale +
    '</div><svg viewBox="0 0 300 96" preserveAspectRatio="none" role="img" aria-label="Daily tokens over the last 30 days. Daily totals are listed below.">' +
    grid + peakLine + bars + '</svg><div class="chart-dates">' + labels + '</div></div>' +
    (days.some(d => d.count === undefined) ? '<small>Dashed mark = no reported total</small>' : '') + '</figure>';
}

function activityHtml(activity, rows, now, period) {
  const total = activity?.summary?.lifetimeTokens;
  const peak = activity?.summary?.peakDailyTokens;
  const facts = [[total, 'Lifetime tokens'], [peak, 'Highest reported daily total']].filter(([n]) => Number.isFinite(n));
  const buckets = activity?.dailyUsageBuckets;
  if (!Array.isArray(buckets) && !facts.length) return '<p>Token activity is unavailable for this account.</p>';
  const today = calendarDay(now);
  let first = today - (period === 'month' ? 29 : 6) * dayMs;
  let cycle;
  for (const [label, duration, description] of [['Weekly limit', 7 * dayMs, 'weekly cycle'], ['5-hour limit', 5 * 3600000, '5-hour cycle']]) {
    const reset = rows.find((r) => r.label === label)?.resetAt;
    if (reset > now && reset - duration <= now) {
      cycle = description;
      if (period === 'cycle') first = Math.max(first, calendarDay(reset - duration));
      break;
    }
  }
  const tokens = new Map();
  for (const d of buckets || []) {
    if (typeof d?.startDate === 'string' && Number.isFinite(d.tokens) && d.tokens >= 0) tokens.set(d.startDate.slice(0, 10), d.tokens);
  }
  const days = [];
  for (let t = first; t <= today; t += dayMs) {
    const key = new Date(t).toISOString().slice(0, 10);
    days.push({ key, label: dayLabel.format(t), count: tokens.get(key) });
  }
  const max = Math.max(1, ...days.map((d) => d.count ?? 0));
  const lastKey = [...tokens.keys()].filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k) && Date.parse(k) <= today).sort().pop();
  const freshness = lastKey ? 'Latest reported day: ' + esc(dayLabel.format(Date.parse(lastKey))) + '.' : 'No daily totals available yet.';
  const range = '<label class="activity-range">Daily tokens <select id="usage-period">' +
    '<option value="recent"' + (period !== 'month' && !(period === 'cycle' && cycle) ? ' selected' : '') + '>Last 7 days</option>' +
    '<option value="month"' + (period === 'month' ? ' selected' : '') + '>Last 30 days</option>' +
    (cycle ? '<option value="cycle"' + (period === 'cycle' ? ' selected' : '') + '>Current ' + cycle + '</option>' : '') +
    '</select></label>';
  const monthly = period === 'month';
  const dailyRows = days.map(({ key, label, count }) =>
    '<div class="activity-day"><time datetime="' + key + '">' + esc(label) + (key === days.at(-1).key ? ' · today' : '') + '</time>' +
    (count === undefined ? '<span class="empty-day" aria-hidden="true"></span><span>' + (lastKey && key < lastKey ? 'No report' : 'Pending') + '</span>' :
      '<progress max="' + max + '" value="' + count + '" aria-label="Tokens on ' + key + '" aria-valuetext="' + compactTokens.format(count) +
      ' tokens"></progress><span aria-description="' + compactTokens.format(count) + ' tokens">' + compactTokens.format(count) + '</span>') +
    '</div>').join('');
  const chart = Array.isArray(buckets) ? range + (monthly ? monthlyChart(days, lastKey) +
    '<details id="monthly-totals"><summary>Daily totals</summary><div class="activity-days" tabindex="0" role="region" aria-label="Daily totals, oldest first">' +
    dailyRows + '</div></details>' : '<div class="activity-days">' + dailyRows + '</div>') + '<p>' + freshness + (days.some(d => d.count === undefined) ?
      ' Codex has not supplied totals for the missing dates. Refresh checks the account report again.' : '') + '</p>' :
    '<p>Daily token totals are unavailable for this account.</p>';
  return chart +
    facts.map(([n, label]) => '<div class="usage-fact"><span>' + label + '</span><b aria-description="' + compactTokens.format(n) + ' tokens">' + compactTokens.format(n) + '</b></div>').join('') +
    (facts.length ? '<p>Both figures cover the account’s recorded Codex history. Codex supplies no subscription start date with these totals.</p>' : '');
}

function detailsHtml({ limits, activity, baseline, checked, loading, notice, busy, period, autoReset, reminder }, now = Date.now()) {
  if (loading) return '<p role="status">Checking account usage…</p>';
  const rows = usageRows(limits);
  const windows = rows.map((r) => {
    const time = resetHtml(r.resetAt, now);
    const reset = time ? '<p>' + (r.resetAt > now ? 'Resets ' : '') + time + '</p>' : '';
    const tracking = baseline && baseline === dailyAllowance(baseline, limits, rows, now) && baseline.label === r.label ?
      '<p>Today since ' + esc(new Date(baseline.at).toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'})) +
      ' · ' + number.format(r.percent - baseline.percent) + ' percentage points used</p>' : '';
    return '<div class="usage-window"><div class="usage-fact"><b>' + esc(r.label) + '</b><strong>' +
      number.format(r.percent) + '% used</strong></div>' + progressHtml(r.label, r.percent) + reset + tracking + '</div>';
  }).join('');
  const tightest = rows.filter((r) => r.resetAt > now).sort((a, b) => b.percent - a.percent)[0];
  let tip = '';
  if (tightest) {
    const days = (tightest.resetAt - now) / 86400000;
    const left = 100 - tightest.percent;
    if (!left) tip = 'This window is fully used. Check the reset options or wait for its scheduled reset.';
    else if (days >= 1 / 24) tip = 'To spread the remaining ' + esc(tightest.label.replace(/ limit$/, '').toLowerCase()) +
      ' allowance evenly until reset, budget about ' + number.format(left / (days >= 1 ? days : days * 24)) +
      ' percentage points per ' + (days >= 1 ? 'day' : 'hour') + '.';
  }
  const credits = (limits?.rateLimitsByLimitId?.codex ?? limits?.rateLimits)?.credits;
  const balance = Number(credits?.balance);
  const creditInfo = credits?.hasCredits && !credits.unlimited && Number.isFinite(balance) && balance > 0 ?
    '<div class="usage-fact"><span>Credit balance</span><strong>' + esc(credits.balance) + ' credits</strong></div>' : '';
  const summary = limits?.rateLimitResetCredits;
  let count = summary?.availableCount;
  // A report may outlive its credits. The server can also omit some detail rows.
  if (Number.isSafeInteger(count) && Array.isArray(summary.credits)) {
    const expired = summary.credits.filter(c => c?.status === 'available' && Number.isSafeInteger(c.expiresAt) && c.expiresAt * 1000 <= now);
    count = Math.max(0, count - expired.length);
  }
  const credit = availableReset(limits, now);
  const warning = !reminder?.hidden && resetExpiry(credit, now).warning;
  const close = reminder ? '<button class="dismiss-reset" data-key="' + esc(reminder.key) +
    '" aria-label="Dismiss reset reminder" title="Dismiss reset reminder">&times;</button>' : '';
  const balanceText = Number.isSafeInteger(count) ? count + (count === 1 ? ' reset available.' : ' resets available.') :
    'Check available resets on the usage dashboard.';
  const banked = (warning ? '<section class="reset-warning">' + close + '<h3>Banked reset expires in ' + esc(warning.remaining) + '</h3><p>' +
    esc(warning.deadline) + '</p><p>' + balanceText + '</p>' :
    '<section><h3>Banked resets</h3><p>' + balanceText +
    (credit?.expiresAt ? ' Next credit expires ' + esc(date(credit.expiresAt * 1000)) + '.' : '') + '</p>') +
    (autoReset && credit?.expiresAt ? '<p>Auto-use is on for the final 10 minutes. Overlapping resets are skipped.</p>' : '') +
    (credit ? '<button id="redeem-reset"' + (busy ? ' disabled' : '') + '>Use one reset…</button>' : '') +
    (notice ? '<p role="status">' + esc(notice) + '</p>' : '') + '</section>';
  return (warning ? banked : '') + (windows || '<p>Codex did not report current limits. Check usage online or refresh.</p>') +
    creditInfo + (tip ? '<aside>' + tip + '</aside>' : '') + '<h3>Account activity</h3>' + activityHtml(activity, rows, now, period) +
    (warning ? '' : banked) +
    '<p class="checked">Checked ' + esc(new Date(checked).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })) + '</p>';
}

module.exports = { dashboard, availableReset, resetExpiry, dailyAllowance, detailsHtml };
