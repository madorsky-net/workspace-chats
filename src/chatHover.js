'use strict';

const { compactTokens } = require('./catalog');
const { escapeHtml: esc } = require('./usage');

// ECB reference rates per euro, 11 December 2026. No requests from the extension.
const rates = new Map(Object.entries({ USD: 1.0820, EUR: 1, AUD: 1.6561, GBP: .83505, JPY: 174.42, CAD: 1.5524 }));

function chatHover(row, currency) {
  const usage = row.usage;
  if (!usage?.tokens) return {};
  const rate = rates.get(currency);
  const symbol = { GBP: '£', EUR: '€', JPY: '¥' }[currency] || '$';
  function money(usd) {
    if (!rate || usd == null) return '';
    const value = usd * rate / rates.get('USD');
    return value > 0 && value < .05 ? '<' + symbol + '0.1' : symbol + value.toFixed(1);
  }
  const price = money(usage.usd);
  const cost = price ? currency + ' ' + price : rate ? 'Cost unavailable' : '';
  const text = [cost];
  const hasAdvisor = usage.groups.some(group => group.advisor);
  let html = '<div class="chat-total"><strong>' + compactTokens.format(usage.tokens) +
    ' tokens</strong><strong>' + esc(cost) + '</strong></div>';
  html += '<div class="token-grid' + (rate ? ' priced' : '') + '">' +
    '<span class="token-heading">Model / effort</span><span class="token-heading share-heading">Token share</span>' +
    (rate ? '<span class="token-heading token-price">Cost</span>' : '');

  function line(label, item, details, share) {
    const percent = (item.input + item.output) * 100 / usage.tokens;
    const percentLabel = percent > 0 && percent < .5 ? '<1%' : Math.round(percent) + '%';
    const amount = rate && share ? money(item.usd) || '—' : '';
    const input = 'In ' + compactTokens.format(item.input);
    const output = 'Out ' + compactTokens.format(item.output);
    text.push([label, details && input, details && output, share && percentLabel, amount].filter(Boolean).join(' '));
    html += '<div class="' + (details ? 'token-detail' : 'token-model') + '"><span>' + esc(label) + '</span>';
    if (details) html += '<span>' + input + '</span><span>' + output + '</span>';
    html += '</div>';
    if (share) {
      html += '<progress max="100" value="' + percent + '"></progress><span class="token-share">' + esc(percentLabel) + '</span>';
      if (rate) html += '<span class="token-price">' + esc(amount) + '</span>';
    }
  }
  for (const group of usage.groups) {
    const role = group.advisor ? ' · Advisor' : hasAdvisor ? ' · Main' : '';
    line(group.label + role, group, false, true);
    if (group.advisor) {
      line(group.calls + (group.calls === 1 ? ' call' : ' calls'), group, true, false);
    } else {
      for (const level of group.levels.values()) line(level.label || '—', level, true, true);
    }
  }
  html += '</div>';
  if (rate && currency !== 'USD') html += '<div>ECB rates · 11 Dec 2026</div>';
  return { price, html, text: text.filter(Boolean).join(', ') };
}

module.exports = { chatHover };
