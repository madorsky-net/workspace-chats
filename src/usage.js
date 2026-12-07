'use strict';

const { resetCountdown } = require('./catalog');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

function usageHtml(rows, account, showDetails = true, now = Date.now(), top = false) {
  const items = rows.map(({ label, percent, resetAt }) => {
    if (!Number.isFinite(percent)) return '<div class="notice">' + escapeHtml(label) + '</div>';
    const limit = escapeHtml(label);
    const reset = resetAt ? '<time title="' + escapeHtml(new Date(resetAt).toLocaleString()) + '">' +
      escapeHtml(resetCountdown(resetAt, now)) + '</time>' : '<span></span>';
    return '<div class="row"><span>' + limit + '</span><progress max="100" value="' + percent +
      '" aria-label="' + limit + ' used"></progress><span class="percent">' + percent + '%</span>' + reset + '</div>';
  }).join('');
  const footer = showDetails ? '<footer><span title="' + escapeHtml(account) + '">' +
    escapeHtml(account || 'Codex') + '</span><a href="command:workspaceChats.usageDetails">View details</a></footer>' : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
* { box-sizing: border-box }
body { margin: 0; padding: 0; min-height: 100vh; display: flex; flex-direction: column;
  font: var(--vscode-font-size) var(--vscode-font-family); color: var(--vscode-foreground) }
main { margin-top: ${top ? '0' : 'auto'}; padding: 6px 16px 8px }
.limits { display: grid; grid-template-columns: max-content minmax(18px,1fr) max-content max-content;
  align-items: center; gap: 0 10px; font-variant-numeric: tabular-nums }
.row { display: grid; grid-template-columns: subgrid; grid-column: 1/-1; align-items: center; min-height: 26px }
progress { appearance: none; width: 100%; height: 5px; border: 0; border-radius: 4px; overflow: hidden }
progress::-webkit-progress-bar { background: color-mix(in srgb, var(--vscode-foreground) 18%, var(--vscode-sideBar-background)); border-radius: 4px }
progress::-webkit-progress-value { background: var(--vscode-descriptionForeground); border-radius: 4px }
.percent { text-align: right }
time, .notice { color: var(--vscode-descriptionForeground) }
time, .percent { white-space: nowrap }
.notice { grid-column: 1/-1 }
footer { display: flex; align-items: center; gap: 10px; justify-content: space-between; min-height: 26px }
footer span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
a { color: var(--vscode-descriptionForeground); white-space: nowrap; text-underline-offset: 2px }
a:hover, a:focus { color: var(--vscode-textLink-activeForeground) }
@media (max-width: 280px) { main { padding-inline: 8px } .limits { column-gap: 6px } }
@media (forced-colors: active) { progress { appearance: auto } }
</style></head><body><main><div class="limits">${items}</div>${footer}</main></body></html>`;
}

module.exports = { usageHtml };
