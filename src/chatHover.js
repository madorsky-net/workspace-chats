'use strict';

const { compactTokens } = require('./catalog');
const { escapeHtml: esc } = require('./usage');
const { conversion } = require('./dailyRates');
const { costUsd } = require('./chatUsage');
const compactMoney = new Intl.NumberFormat('en', { notation: 'compact', minimumFractionDigits: 1, maximumFractionDigits: 1 });

function chatHover(row, currency, rates) {
  const usage = row.usage;
  if (!usage?.tokens) return {};
  const quote = conversion(currency, rates?.quotes);
  const wholeUnits = currency === 'RUB' || currency === 'JPY';
  function money(group) {
    if (!quote) return '';
    const usd = costUsd(group, rates?.models);
    if (usd == null) return '';
    const value = usd * quote.rate;
    if (wholeUnits && value < 1000) {
      if (value > 0 && value < 1) return '<' + quote.symbol + '1';
      const rounded = Math.round(value);
      return quote.symbol + (rounded === 1000 ? compactMoney.format(rounded) : rounded);
    }
    return value > 0 && value < .05 ? '<' + quote.symbol + '0.1' : quote.symbol + compactMoney.format(value);
  }
  const price = money(usage);
  const cost = price ? currency + ' ' + price : quote ? 'Cost unavailable' : '';
  const text = [cost];
  const hasAdvisor = usage.groups.some(group => group.advisor);
  let html = '<div class="chat-total"><strong>' + compactTokens.format(usage.tokens) +
    ' tokens</strong><strong>' + esc(cost) + '</strong></div>';
  html += '<div class="token-grid' + (quote ? ' priced' : '') + '">' +
    '<span class="token-heading">Model / effort</span><span class="token-heading share-heading">Token share</span>' +
    (quote ? '<span class="token-heading token-price">Cost</span>' : '');

  function line(label, item, details, share) {
    const percent = (item.input + item.output) * 100 / usage.tokens;
    const percentLabel = percent > 0 && percent < .5 ? '<1%' : Math.round(percent) + '%';
    const amount = quote && share ? money(item) || '—' : '';
    const input = 'In ' + compactTokens.format(item.input);
    const output = 'Out ' + compactTokens.format(item.output);
    text.push([label, details && input, details && output, share && percentLabel, amount].filter(Boolean).join(' '));
    html += '<div class="' + (details ? 'token-detail' : 'token-model') + '"><span>' + esc(label) + '</span>';
    if (details) html += '<span>' + input + '</span><span>' + output + '</span>';
    html += '</div>';
    if (share) {
      html += '<progress max="100" value="' + percent + '"></progress><span class="token-share">' + esc(percentLabel) + '</span>';
      if (quote) html += '<span class="token-price">' + esc(amount) + '</span>';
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
  if (quote && currency !== 'USD') html += '<div>Exchange rate · ' + esc(quote.date) + '</div>';
  return { price, html, text: text.filter(Boolean).join(', ') };
}

module.exports = { chatHover };
