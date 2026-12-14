'use strict';

const day = 86400000;
const hour = 3600000;
const symbols = new Map(Object.entries({ USD: '$', AUD: '$', CAD: '$', EUR: '€', GBP: '£', JPY: '¥', RUB: '₽', CNY: '¥' }));
const fallback = { USD: 1, AUD: 1.5329, CAD: 1.436, EUR: .92572, GBP: .77226, JPY: 161.4, RUB: 82.75, CNY: 6.6742 };

function conversion(currency, quotes) {
  if (!symbols.has(currency)) return;
  const quote = quotes?.[currency] || { rate: fallback[currency], date: '2026-12-14' };
  return { ...quote, symbol: symbols.get(currency) };
}

function parseQuotes(rows) {
  const quotes = {};
  for (const row of rows) {
    if (row?.base !== 'USD' || row.quote === 'USD' || !symbols.has(row.quote) ||
        !Number.isFinite(row.rate) || row.rate <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    quotes[row.quote] = { rate: row.rate, date: row.date };
  }
  if (Object.keys(quotes).length !== symbols.size - 1) throw new Error('Incomplete exchange rates');
  return quotes;
}

function modelRates(cost) {
  const values = [cost?.input, cost?.output, cost?.cache_read, cost?.cache_write];
  if (!values.slice(0, 2).every(value => Number.isFinite(value) && value > 0)) return;
  if (!values.slice(2).every(value => value == null || (Number.isFinite(value) && value >= 0))) return;
  // Models.dev lists short writes. Anthropic charges twice the input rate for one hour.
  return [...values, cost.input * 2];
}

function parseModels(catalog) {
  const prices = {};
  for (const [provider, prefix] of [['openai', 'gpt-'], ['anthropic', 'claude-']]) {
    let found = false;
    for (const [id, model] of Object.entries(catalog[provider]?.models || {})) {
      if (!id.startsWith(prefix) || id.length > 80) continue;
      const rates = modelRates(model?.cost);
      if (!rates) continue;
      prices[id] = rates;
      found = true;
      if (id === 'claude-haiku-5-5') {
        const tier = model.cost.tiers?.find(item => item.tier?.type === 'context' && item.tier.size === 100000);
        const large = modelRates(tier);
        if (large) prices[id + ':long'] = large;
      }
    }
    if (!found) throw new Error('Missing provider rates');
  }
  return prices;
}

const feeds = [
  { name: 'models', url: 'https://models.dev/api.json', parse: parseModels },
  { name: 'quotes', url: 'https://api.frankfurter.dev/v2/rates?base=USD&quotes=AUD,CAD,EUR,GBP,JPY,CNY,RUB', parse: parseQuotes },
];

async function download(url, signal) {
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]), redirect: 'error' });
  if (!response.ok) throw new Error('Rate feed unavailable');
  return response.json();
}

class DailyRates {
  constructor(storage, render, request = download) {
    this.storage = storage;
    this.render = render;
    this.request = request;
  }

  configure(currency) {
    if (!symbols.has(currency)) return this.dispose();
    if (this.controller) return;
    this.controller = new AbortController();
    return this.refresh(this.controller.signal);
  }

  async refresh(signal) {
    const delays = await Promise.all(feeds.map(async ({ name, url, parse }) => {
      const key = 'workspaceChats.rates.v1.' + name;
      const cached = this.storage.get(key);
      if (cached?.values) this[name] = cached.values;
      const remaining = cached?.updated + day - Date.now();
      if (remaining > 0 && remaining <= day) return remaining;
      try {
        const data = await this.request(url, signal);
        if (signal.aborted) return day;
        const values = { ...cached?.values, ...parse(data) };
        this[name] = values;
        await this.storage.update(key, { updated: Date.now(), values });
        return day;
      } catch {
        // Keep the last working snapshot and retry only the unavailable feed.
        return hour;
      }
    }));
    if (signal.aborted) return;
    this.timer = setTimeout(() => this.refresh(signal), Math.min(...delays));
    this.render();
  }

  dispose() {
    clearTimeout(this.timer);
    this.controller?.abort();
    this.controller = undefined;
  }
}

module.exports = { DailyRates, conversion };
