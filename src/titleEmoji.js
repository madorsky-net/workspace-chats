'use strict';

// More specific subjects win ties. Count each distinct signal once so repetition
// in a preview cannot outweigh a concise title.
const synonyms = new Map([
  ['security', /\b(sso|saml|oauth|oidc|authentication|authorization|auth|sign[- ]?in|credentials?|secrets?|permissions?|security|passkeys?|passwords?|vulnerabilit\w*|access control)\b/gi],
  ['pipelines', /\b(ci\/cd|pipelines?|deploy\w*|releases?|cutovers?|rollouts?|continuous delivery|github actions)\b/gi],
  ['infrastructure', /\b(load balancers?|routers?|wi-?fi|networks?|networking|vlans?|dhcp|dns|firewalls?|infrastructure|environments?|config(?:uration)?s?|terraform|kubernetes|subnets?)\b/gi],
  ['observability', /\b(logging|logs?|observability|telemetry|tracing|metrics|instrumentation|monitoring|alerts?)\b/gi],
  ['tooling', /\b(vs\s?code|ides?|extensions?|developer tool(?:s|ing)?|linters?|debuggers?|cli|devtools|editor tabs?)\b/gi],
  ['wording', /\b(customer[- ]facing|wording|microcopy|copywriting|renam(?:e|es|ing)|button label|error message text)\b/gi],
  ['documentation', /\b(documentation|document(?:ing)?|docs?|readme|guides?|runbooks?|tutorials?)\b/gi],
  ['planning', /\b(sprints?|roadmaps?|milestones?|backlogs?|progress|planning|status update)\b/gi],
  ['bugs', /\b(bugs?|fix(?:es|ing)?|broken|crash(?:es|ing)?|regressions?|fails?|failures?|errors?|incorrect|troubleshoot\w*)\b/gi],
  ['architecture', /\b(architectur\w*|refactor\w*|discovery|design|spikes?|investigat\w*|explor\w*|compar\w*)\b/gi],
  ['features', /\b(features?|ui|ux|buttons?|layouts?|dialogs?|popups?|sidebars?|drag and drop|dashboards?|interaction|add|implement)\b/gi],
]);
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const isEmoji = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const defaults = require('../package.json').contributes.configuration.properties['workspaceChats.titleEmojiRules'].default;
const ignored = new Set('a an and any about as be by chat chats for from if in is it of on or related the this to use using when with'.split(' '));
const words = (s) => s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const singular = (s) => s.length > 3 && s.endsWith('s') && !s.endsWith('ss') ? s.slice(0, -1) : s;
const emojiKey = (s) => s.replaceAll('\uFE0F', '');
let cached;

function parseRules(text) {
  if (cached?.text === text) return cached;
  const rules = [], allowed = new Map();
  let fallback;
  for (const line of text.split(/\r?\n/)) {
    const body = line.trim().replace(/^(?:[-*|]\s*|use\s+)/i, '');
    const first = graphemes.segment(body)[Symbol.iterator]().next().value?.segment;
    if (!first || !isEmoji.test(first)) continue;
    const description = body.slice(first.length).replace(/^[\s:|–—-]+|[\s.|]+$/g, '');
    if (/^(otherwise|fallback|default)$/i.test(description)) {
      fallback ??= first;
    } else {
      const terms = words(description).filter((w) => !ignored.has(w));
      if (!terms.length) continue;
      rules.push({ emoji: first, terms: new Set(terms.map(singular)), patterns: terms.filter((w) => synonyms.has(w)).map((w) => synonyms.get(w)) });
    }
    allowed.set(emojiKey(first), first);
  }
  cached = { text, rules, allowed, fallback };
  return cached;
}

function classify(title, preview, { rules, fallback }) {
  const titleWords = words(title), previewWords = words(preview);
  let best = fallback, bestScore = 0;
  for (const rule of rules) {
    const count = (s, tokens) => {
      const hits = new Set(tokens.filter((w) => rule.terms.has(singular(w))));
      for (const pattern of rule.patterns) {
        for (const match of s.toLowerCase().match(pattern) || []) hits.add(match);
      }
      return hits.size;
    };
    let score = count(title, titleWords) * 4 + Math.min(3, count(preview, previewWords));
    // A generic investigation or spike is discovery only when no concrete topic wins.
    if (rule.patterns.includes(synonyms.get('architecture')) && !/architectur|refactor/i.test(title)) score = Math.min(score, 1);
    if (score > bestScore) { best = rule.emoji; bestScore = score; }
  }
  return best;
}

function prefixedTitle(name, preview = '', text = defaults) {
  if (typeof name !== 'string' || !name.trim() || /[\r\n]/.test(name)) return;
  const rules = parseRules(text);
  let title = name.trimStart(), chosen;
  while (title) {
    const first = graphemes.segment(title)[Symbol.iterator]().next().value.segment;
    if (!isEmoji.test(first)) break;
    chosen ??= rules.allowed.get(emojiKey(first));
    title = title.slice(first.length).trimStart();
  }
  if (!title) return;
  const emoji = chosen || classify(title, preview, rules);
  if (emoji) return emoji + ' ' + title;
}

function placeholderTitle(value) {
  if (typeof value !== 'string') return false;
  const first = graphemes.segment(value)[Symbol.iterator]().next().value?.segment;
  return value === 'New chat' || !!first && isEmoji.test(first) && value.slice(first.length).trimStart() === 'New chat';
}

function openingTitle(topic, limit = 72) {
  const chars = Array.from(topic || '');
  if (chars.length <= limit) return topic;
  const prefix = chars.slice(0, limit - 1).join('');
  const boundary = prefix.lastIndexOf(' ');
  return (boundary > limit / 2 ? prefix.slice(0, boundary) : prefix) + '…';
}

module.exports = { prefixedTitle, placeholderTitle, openingTitle };
