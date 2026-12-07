'use strict';

// More specific subjects win ties. Count each distinct signal once so repetition
// in a preview cannot outweigh a concise title.
const categories = [
  ['🔒️', /\b(sso|saml|oauth|oidc|authentication|authorization|auth|sign[- ]?in|credentials?|secrets?|permissions?|security|passkeys?|passwords?|vulnerabilit\w*|access control)\b/gi],
  ['🚀', /\b(ci\/cd|pipelines?|deploy\w*|releases?|cutovers?|rollouts?|continuous delivery|github actions)\b/gi],
  ['🧱', /\b(load balancers?|routers?|wi-?fi|networks?|networking|vlans?|dhcp|dns|firewalls?|infrastructure|environments?|config(?:uration)?s?|terraform|kubernetes|subnets?)\b/gi],
  ['🔊', /\b(logging|logs?|observability|telemetry|tracing|metrics|instrumentation|monitoring|alerts?)\b/gi],
  ['🧑‍💻', /\b(vs\s?code|ides?|extensions?|developer tool(?:s|ing)?|linters?|debuggers?|cli|devtools|editor tabs?)\b/gi],
  ['💬', /\b(customer[- ]facing|wording|microcopy|copywriting|renam(?:e|es|ing)|button label|error message text)\b/gi],
  ['📝', /\b(documentation|document(?:ing)?|docs?|readme|guides?|runbooks?|tutorials?)\b/gi],
  ['📈', /\b(sprints?|roadmaps?|milestones?|backlogs?|progress|planning|status update)\b/gi],
  ['🐛', /\b(bugs?|fix(?:es|ing)?|broken|crash(?:es|ing)?|regressions?|fails?|failures?|errors?|incorrect|troubleshoot\w*)\b/gi],
  ['🏗️', /\b(architectur\w*|refactor\w*|discovery|design|spikes?|investigat\w*|explor\w*|compar\w*)\b/gi],
  ['✨', /\b(features?|ui|ux|buttons?|layouts?|dialogs?|popups?|sidebars?|drag and drop|dashboards?|interaction|add|implement)\b/gi],
];
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const isEmoji = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const canonical = new Map(categories.map(([emoji]) => [emoji.replaceAll('\uFE0F', ''), emoji]));

function classify(title, preview = '') {
  const scores = categories.map(([emoji, pattern]) => {
    const count = (s) => new Set((s.toLowerCase().match(pattern) || [])).size;
    return { emoji, score: count(title) * 4 + Math.min(3, count(preview)) };
  });
  const subjects = scores.slice(0, 8);
  // "Investigate a load balancer spike" is about infrastructure. Generic
  // discovery language only decides the category when no subject fits.
  const choices = subjects.some((s) => s.score >= 4)
    ? scores.filter((s) => s.emoji !== '🏗️' || /architectur|refactor/i.test(title)) : scores;
  const best = choices.reduce((a, b) => a.score >= b.score ? a : b);
  return best.score ? best.emoji : '🏗️';
}

function prefixedTitle(name, preview) {
  if (typeof name !== 'string' || !name.trim() || /[\r\n]/.test(name)) return;
  let title = name.trimStart(), chosen;
  while (title) {
    const first = graphemes.segment(title)[Symbol.iterator]().next().value.segment;
    if (!isEmoji.test(first)) break;
    chosen ??= canonical.get(first.replaceAll('\uFE0F', ''));
    title = title.slice(first.length).trimStart();
  }
  if (!title) return;
  return (chosen || classify(title, preview)) + ' ' + title;
}

module.exports = { prefixedTitle };
