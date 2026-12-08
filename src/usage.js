'use strict';

const { resetCountdown } = require('./catalog');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

function usageHtml(rows, account, showDetails = true, now = Date.now()) {
  const items = rows.map(({ label, percent, resetAt }) => {
    if (!Number.isFinite(percent)) return '<div class="notice">' + escapeHtml(label) + '</div>';
    const limit = escapeHtml(label);
    const reset = resetAt ? '<time aria-description="' + escapeHtml(new Date(resetAt).toLocaleString()) + '">' +
      escapeHtml(resetCountdown(resetAt, now)) + '</time>' : '<span></span>';
    return '<div class="row"><span>' + limit + '</span><progress max="100" value="' + percent +
      '" aria-label="' + limit + ' used"></progress><span class="percent">' + percent + '%</span>' + reset + '</div>';
  }).join('');
  const footer = showDetails ? '<footer><span aria-description="' + escapeHtml(account) + '">' +
    escapeHtml(account || 'Codex') + '</span><a href="command:workspaceChats.usageDetails">View details</a></footer>' : '';
  return '<div class="limits">' + items + '</div>' + footer;
}

module.exports = { escapeHtml, usageHtml };
