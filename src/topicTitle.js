'use strict';

// Choose a task phrase from the opening preview. Runs locally on metadata already
// returned by Codex, including when the native editor is busy with the first turn.
const requestPrefix = /^(?:(?:could|can|would|will) you(?: please)?|(?:i|we) (?:want|need)(?: you)? to|(?:i|we) have(?: an?| the)?|help me(?: to| with)?|(?:please|just|also)|let['’]s(?: start)?|how (?:do|can|should) (?:i|we))\s+/i;
const action = /^(?:add|analy[sz]e|archive|audit|automate|build|change|check|compare|configure|connect|create|debug|deploy|design|diagnose|document|enable|explain|export|find|fix|implement|improve|install|investigate|migrate|move|plan|prepare|publish|recover|refactor|release|remove|rename|repair|replace|restore|review|set up|summari[sz]e|sync|test|track|troubleshoot|update|upgrade|verify)\b/i;
const filler = /^(?:all right|hi|hello|hey|okay|ok|so|well|yes|yeah|actually|please|thank you|i want|you know|like)$/i;
const wordBreaks = new Intl.Segmenter(undefined, { granularity: 'word' });

function topicTitle(topic) {
  if (!topic?.trim()) return;
  const clauses = topic.trim().split(/(?:[.!?](?=\s|$)|[,;:。！？、，]|\s+[—–]\s+|\s+and (?:then |also )?(?=(?:explain|check|tell|make|verify|review)\b))\s*/iu);
  let best, bestScore = -Infinity;
  for (let clause of clauses) {
    while (requestPrefix.test(clause)) clause = clause.replace(requestPrefix, '');
    clause = clause.split(/\s+(?:so (?:that|we|i)|because|into the|in order to|which (?:is|was))\b/i)[0].trim();
    if (!clause || filler.test(clause)) continue;
    const words = [...wordBreaks.segment(clause)].filter(part => part.isWordLike);
    if (!words.length) continue;
    let last = Math.min(7, words.length) - 1;
    while (last > 0 && (words[last].index + words[last].segment.length > 48 ||
        /^(?:the|a|an|and|for|to|with|of|on|in|that|from|my|our)$/i.test(words[last].segment))) last--;
    const phrase = clause.slice(0, words[last].index + words[last].segment.length).trim();
    const score = (action.test(phrase) ? 8 : 0) + Math.min(words.length, 3) -
      (/^(?:i|we|it|there|this|so|like|but|and|which|that)\b/i.test(phrase) ? 4 : 0);
    if (score > bestScore) { best = phrase; bestScore = score; }
  }
  const title = Array.from(best || topic.trim()).slice(0, 48).join('');
  return title.replace(/^\p{Ll}/u, letter => letter.toLocaleUpperCase());
}

module.exports = { topicTitle };
