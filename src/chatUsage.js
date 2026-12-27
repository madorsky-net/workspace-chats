'use strict';

const fs = require('node:fs');
const readline = require('node:readline');
const { plain } = require('./catalog');

// Standard USD per million tokens: input, output, hit, short write, long write.
// https://developers.openai.com/api/docs/pricing
// https://platform.claude.com/docs/en/about-claude/pricing
const prices = new Map([
  ['gpt-6.3-astra', [8, 40, .4, 10, 20]],
  ['gpt-6.2-astra', [8, 40, .4, 10, 20]],
  ['gpt-6.2-sol', [2, 10, .1, 2.5, 5]],
  ['gpt-6.1-terra', [1, 5, .05, 1.25, 2.5]],
  ['gpt-6-luna', [.1, .5, .01, .125, .25]],
  ['claude-fable-5-2', [8, 40, .2, 10, 16]],
  ['claude-fable-5-1', [8, 40, .25, 10, 16]],
  ['claude-fable-5', [10, 50, 1, 12.5, 20]],
  ['claude-opus-5-5', [4, 20, .2, 5, 8]],
  ['claude-sonnet-5-5', [2, 10, .1, 2.5, 4]],
  ['claude-sonnet-5', [2, 10, .1, 2.5, 4]],
  ['claude-sonnet-4-6', [3, 15, .3, 3.75, 6]],
  ['claude-haiku-5-5', [.1, .5, .01, .125, .2]],
  ['claude-haiku-5-5:long', [.5, 2.5, .05, .625, 1]],
  ['claude-haiku-4-5', [1, 5, .1, 1.25, 2]],
]);
for (const version of ['5', '4-8', '4-7', '4-6', '4-5']) {
  prices.set('claude-opus-' + version, [5, 25, .5, 6.25, 10]);
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function sample(model, effort, usage, codex = false) {
  const id = plain(model, 80).replace(/-\d{4}-\d{2}-\d{2}$|-\d{8}$/, '') || 'Unknown model';
  const read = count(codex ? usage.cached_input_tokens : usage.cache_read_input_tokens);
  const write = count(codex ? usage.cache_write_input_tokens : usage.cache_creation_input_tokens);
  const long = count(usage.cache_creation?.ephemeral_1h_input_tokens);
  const input = count(usage.input_tokens) + (codex ? 0 : read + write);
  const output = count(usage.output_tokens);
  const ordinary = input - read - write;
  const priceId = id === 'claude-haiku-5-5' && input > 100000 ? id + ':long' : id;
  const complete = ordinary >= 0 && long <= write && usage.input_tokens === count(usage.input_tokens) &&
    usage.output_tokens === output;
  const quantities = complete ? [ordinary, output, read, write - long, long] : undefined;
  const level = plain(effort, 24);
  return { id, advisor: usage.type === 'advisor_message', effort: level && level[0].toUpperCase() + level.slice(1),
    input, output, priceId, quantities };
}

function claudeSamples(event) {
  const { model, usage } = event.message;
  // Executor totals already include the ordinary message iterations.
  const main = sample(model, event.perTurnEffort || event.effort, usage);
  const samples = main.input + main.output ? [main] : [];
  for (const step of Array.isArray(usage.iterations) ? usage.iterations : []) {
    if (step?.type === 'advisor_message') samples.push(sample(step.model, step.effort, step));
  }
  return samples;
}

function bucket(label) {
  return { label, input: 0, output: 0, calls: 0, quantities: new Map() };
}

function add(group, entry) {
  group.input += entry.input;
  group.output += entry.output;
  group.calls++;
  if (!group.quantities || !entry.quantities) {
    group.quantities = undefined;
    return;
  }
  // Preserve token categories so cached chats can be repriced without reading history again.
  const amounts = group.quantities.get(entry.priceId) || [0, 0, 0, 0, 0];
  entry.quantities.forEach((amount, index) => { amounts[index] += amount; });
  group.quantities.set(entry.priceId, amounts);
}

function costUsd(group, models) {
  if (!group.quantities) return;
  let cost = 0;
  for (const [id, amounts] of group.quantities) {
    const rates = models?.[id] || prices.get(id);
    for (const [index, amount] of amounts.entries()) {
      if (!amount) continue;
      if (!Number.isFinite(rates?.[index])) return;
      cost += amount * rates[index];
    }
  }
  return cost / 1e6;
}

function modelName(id) {
  return id.replace(/^claude-/, '').replace(/^(opus|sonnet|fable|haiku)-(\d)(?:-(\d))?$/,
    (_, name, major, minor) => name[0].toUpperCase() + name.slice(1) + ' ' + major + (minor ? '.' + minor : ''))
    .replace(/^gpt-([\d.]+)-(\w)(.*)$/, (_, version, first, rest) => 'GPT-' + version + ' ' + first.toUpperCase() + rest);
}

function summarize(samples) {
  const groups = new Map();
  const total = bucket('Total');
  for (const entry of samples) {
    const key = JSON.stringify([entry.id, entry.advisor]);
    if (!groups.has(key)) {
      groups.set(key, { ...bucket(modelName(entry.id)), advisor: entry.advisor, levels: new Map() });
    }
    const group = groups.get(key);
    if (!group.levels.has(entry.effort)) group.levels.set(entry.effort, bucket(entry.effort));
    add(group.levels.get(entry.effort), entry);
    add(group, entry);
    add(total, entry);
  }
  if (groups.size) return { tokens: total.input + total.output, quantities: total.quantities, groups: [...groups.values()] };
}

async function readCodex(file, id, summarizeSamples = summarize) {
  const input = fs.createReadStream(file);
  let stream = input;
  if (file.endsWith('.zst')) {
    stream = require('node:zlib').createZstdDecompress();
    input.on('error', error => stream.destroy(error));
    input.pipe(stream);
  }
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let context, previous, matched = false;
  const samples = [];
  try {
    for await (const line of lines) {
      if (!/"(session_meta|turn_context|token_count)"/.test(line)) continue;
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      const data = event?.payload;
      if (!data) continue;
      if (event.type === 'session_meta') {
        if (data?.id !== id) return;
        matched = true;
      }
      if (event.type === 'turn_context') context = data;
      if (!matched || event.type !== 'event_msg' || data?.type !== 'token_count') continue;
      const total = data.info?.total_token_usage;
      if (!total || total.total_tokens === previous?.total_tokens) continue;
      if (!Number.isSafeInteger(total.input_tokens) || !Number.isSafeInteger(total.output_tokens)) return;
      const delta = {};
      for (const key of ['input_tokens', 'output_tokens', 'cached_input_tokens', 'cache_write_input_tokens']) {
        delta[key] = count(total[key]) - count(previous?.[key]);
        if (delta[key] < 0) return;
      }
      // Cached input and reasoning output already contribute to the respective totals.
      const last = data.info.last_token_usage;
      const turn = last && last.total_tokens !== delta.input_tokens + delta.output_tokens ? undefined : context;
      samples.push(sample(turn?.model, turn?.effort, delta, true));
      previous = total;
    }
    return summarizeSamples(samples);
  } finally { stream.destroy(); input.destroy(); }
}

module.exports = { costUsd, claudeSamples, summarize, readCodex };
