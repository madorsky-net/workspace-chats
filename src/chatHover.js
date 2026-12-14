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
  function totals(item, bar) {
    const percent = (item.input + item.output) * 100 / usage.tokens;
    const label = percent > 0 && percent < .5 ? '<1%' : Math.round(percent) + '%';
    const amount = quote ? money(item) || '—' : '';
    text.push([label, amount].filter(Boolean).join(' '));
    if (bar) html += '<progress max="100" value="' + percent + '"></progress>';
    html += '<span class="token-share">' + esc(label) + '</span>';
    if (quote) html += '<span class="token-price">' + esc(amount) + '</span>';
  }

  function detail(label, item) {
    const input = 'In ' + compactTokens.format(item.input);
    const output = 'Out ' + compactTokens.format(item.output);
    text.push([label, input, output].filter(Boolean).join(' '));
    html += '<div class="token-detail"><span>' + esc(label) + '</span><span>' + input + '</span><span>' + output + '</span></div>';
    totals(item, true);
  }

  const first = usage.groups[0];
  if (usage.groups.length === 1 && !first.advisor && first.levels.size === 1) {
    const effort = first.levels.keys().next().value;
    const counts = 'In ' + compactTokens.format(first.input) + ' · Out ' + compactTokens.format(first.output);
    text.push([first.label, effort, counts].filter(Boolean).join(' '));
    html += '<div class="single-usage"><span><strong>' + esc(first.label) + '</strong>' +
      (effort ? ' · ' + esc(effort) : '') + '</span><span>' + counts + '</span></div>';
  } else {
    html += '<div class="token-grid' + (quote ? ' priced' : '') + '">' +
      '<span class="token-heading">Model / effort</span><span class="token-heading share-heading">Token share</span>' +
      (quote ? '<span class="token-heading token-price">Cost</span>' : '');
    for (const group of usage.groups) {
      if (group !== first) html += '<div class="model-divider"></div>';
      const role = group.advisor ? ' · Advisor' : hasAdvisor ? ' · Main' : '';
      text.push(group.label + role);
      html += '<div class="token-model"><strong>' + esc(group.label) + '</strong>' + role + '</div>';
      if (group.advisor) {
        detail(group.calls + (group.calls === 1 ? ' call' : ' calls'), group);
      } else {
        if (group.levels.size > 1) totals(group, false);
        for (const level of group.levels.values()) detail(level.label || '—', level);
      }
    }
    html += '</div>';
  }
  if (quote && currency !== 'USD') html += '<div>Exchange rate · ' + esc(quote.date) + '</div>';
  return { price, html, text: text.filter(Boolean).join(', ') };
}

module.exports = { chatHover };
