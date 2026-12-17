'use strict';

const { resetCountdown } = require('./catalog');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

const resetFormat = new Intl.DateTimeFormat('en-AU', {
  weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
});

function resetHtml(timestamp, now) {
  if (!timestamp || !Number.isFinite(new Date(timestamp).getTime())) return '';
  const parts = Object.fromEntries(resetFormat.formatToParts(timestamp).map(p => [p.type, p.value]));
  const tooltip = `${parts.weekday}, ${parts.day} ${parts.month.slice(0, 3)}, ${parts.hour}:${parts.minute} ${parts.dayPeriod.toUpperCase()}`;
  return '<time tabindex="0" aria-description="' + escapeHtml(tooltip) + '">' +
    escapeHtml(resetCountdown(timestamp, now)) + '</time>';
}

function progressHtml(label, percent, amount) {
  const warning = percent >= 90 ? ' class="near-limit"' : '';
  const valueText = amount ? ' aria-valuetext="' + escapeHtml(amount) + ' used"' : '';
  return '<progress max="100" value="' + Math.min(100, percent) + '"' + warning +
    ' aria-label="' + escapeHtml(label) + ' used"' + valueText + '></progress>';
}

function checkedTime(time) {
  return 'Checked ' + new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function usageHtml(rows, account, showDetails = true, now = Date.now(), checked) {
  const items = rows.map(({ label, percent, resetAt }) => {
    if (!Number.isFinite(percent)) return '<div class="notice">' + escapeHtml(label) + '</div>';
    const limit = escapeHtml(label);
    const reset = resetHtml(resetAt, now) || '<span></span>';
    return '<div class="row"><span>' + limit + '</span>' + progressHtml(label, percent) +
      '<span class="percent">' + percent + '%</span>' + reset + '</div>';
  }).join('');
  const footer = showDetails ? '<footer><span aria-description="' + escapeHtml(account) + '">' +
    escapeHtml(account || 'Codex') + '</span>' +
    (checked ? '<span class="usage-checked">' + escapeHtml(checkedTime(checked)) + '</span>' : '') +
    '<a href="command:workspaceChats.usageDetails">View details</a></footer>' : '';
  return '<div class="limits">' + items + '</div>' + footer;
}

module.exports = { checkedTime, escapeHtml, usageHtml, resetHtml, progressHtml };
