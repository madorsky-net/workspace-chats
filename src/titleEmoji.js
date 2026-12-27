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
const defaults = require('../package.json').contributes.configuration[0].properties['workspaceChats.titleEmojiRules'].default;
const ignored = new Set('a an and any about as be by chat chats for from if in is it of on or related the this to use using when with'.split(' '));
const words = (s) => s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const singular = (s) => s.length > 3 && s.endsWith('s') && !s.endsWith('ss') ? s.slice(0, -1) : s;
let cached;

function parseRules(text) {
  if (cached?.text === text) return cached;
  const rules = [];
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
  }
  cached = { text, rules, fallback };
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

function topicEmoji(title, preview = '', text = defaults) {
  if (typeof title !== 'string' || !title.trim() || placeholderTitle(title)) return;
  const first = graphemes.segment(title.trimStart())[Symbol.iterator]().next().value.segment;
  if (!isEmoji.test(first)) return classify(title, preview, parseRules(text));
}

function placeholderTitle(value) {
  if (typeof value !== 'string') return false;
  const first = graphemes.segment(value)[Symbol.iterator]().next().value?.segment;
  return value === 'New chat' || !!first && isEmoji.test(first) && value.slice(first.length).trimStart() === 'New chat';
}

function openingTitle(topic, limit = 54) {
  // Keep URL parameters out of temporary labels. Saved names pass through unchanged.
  const preview = topic.replace(/(?:https?:\/\/|www\.)\S+/giu, '…');
  if (preview === '…') return 'Shared link';
  const chars = Array.from(preview);
  if (chars.length <= limit) return preview;
  const prefix = chars.slice(0, limit - 1).join('');
  const boundary = prefix.lastIndexOf(' ');
  return (boundary > limit / 2 ? prefix.slice(0, boundary) : prefix) + '…';
}

module.exports = { topicEmoji, placeholderTitle, openingTitle };
