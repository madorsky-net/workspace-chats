'use strict';

// Use only the opening preview Codex already returned to the sidebar.
const words = new Intl.Segmenter(undefined, { granularity: 'word' });
const prefix = /^(?:(?:could|can|would|will) you(?: please)?|(?:i|we) (?:want|need|would like)(?: you)? to|(?:i|we) have(?: an?| the)?|help me(?: to| with)?|please|just|also|and|then|so|let['’]s(?: start)?|how (?:do|can|should) (?:i|we))\s+/i;
const action = /^(?:add|analy[sz]e|archive|audit|automate|back up|build|change|check|compare|configure|connect|create|debug|deploy|design|diagnose|document|enable|explain|export|find|fix|implement|improve|install|integrate|investigate|maintain|migrate|monitor|move|plan|prepare|publish|recommend|recover|refactor|release|remove|rename|repair|replace|restore|review|set up|summari[sz]e|sync|test|track|troubleshoot|update|upgrade|verify)\b/i;
const filler = /^(?:all right|hi|hello|hey|okay|ok|so|well|yes|yeah|actually|please|thank you|i want|you know|like)$/i;
const commonWords = new Set(('a an the it its i we you me my our that this these those for from with and or but so if as of to in on at by has have had is are was were be been will would could can should does did do ' +
  'really very just still again actually pretty much little bit currently seems seem keeps keep getting trying tried want need something thing things like know think noticed here there now today when after before some every time ' +
  "what what's whats where why how whether who any idea please carefully look up out going on happening hell about see tell ask help find check use using set setup get good also then anymore into off one only your it's i'm try open even cannot considering running").split(' '));

function isKeyword(part) {
  return part.isWordLike && !commonWords.has(part.segment.toLowerCase()) && !action.test(part.segment);
}

// Score contiguous subject words. Repetition helps, but a subject mentioned once can still win.
function keySubject(text, counts) {
  const parts = words.segment(text);
  let best, bestScore = 0;
  const content = [];
  for (const part of parts) {
    if (!part.isWordLike && !part.segment.trim()) continue;
    if (!isKeyword(part)) { content.length = 0; continue; }
    content.push(part);
    if (content.length > 3) content.shift();
    for (let start = 0; start < content.length; start++) {
      const phrase = text.slice(content[start].index, part.index + part.segment.length);
      if (phrase.length > 48) continue;
      const score = content.slice(start).reduce((sum, w) => {
        const frequency = counts.get(w.segment.toLowerCase()) || 1;
        const named = /\p{Lu}/u.test(w.segment.slice(1)) || w.index > 0 && /^\p{Lu}/u.test(w.segment);
        return sum + 1 + Math.min(2, frequency - 1) + Number(named);
      }, 0);
      if (score > bestScore) { bestScore = score; best = phrase; }
    }
  }
  return best;
}

function titleContext(topic) {
  return (topic || '').replace(/\[([^\]\n]*)\]\((?:https?:\/\/|www\.)[^)\s]+\)/giu, '$1')
    .replace(/(?:\b[a-z][\w+.-]*:\/\/|\bwww\.|(?:^|\s)\/\/)[^\s<>]+/giu, ' ')
    .replace(/[\[\]<>]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function shortPhrase(clause) {
  const parts = [...words.segment(clause)].filter(w => w.isWordLike);
  let end = Math.min(parts.length, 7) - 1;
  while (end > 0 && (parts[end].index + parts[end].segment.length > 48 ||
    /^(?:the|a|an|and|for|to|with|of|on|in|that|from|my|our)$/i.test(parts[end].segment))) end--;
  if (end < 0) return '';
  return Array.from(clause.slice(0, parts[end].index + parts[end].segment.length)).slice(0, 48).join('');
}

function introducedSubject(text) {
  // Resolve "monitor it" against an explicit introduction.
  const match = text.match(/\b(?:I|we) (?:have|use|bought|installed) (?:an?|the) ([^.,;:!?]{1,52})(?:[.,;:!?]|$)/i);
  if (!match) return '';
  const subject = match[1].split(/\s+(?:that|which|and|but|because|with)\b/i)[0].trim();
  if (!subject || subject.split(/\s+/).length > 5) return '';
  const brand = text.slice(match.index + match[0].length).match(/^\s*(?:It['’]s|It is) (?:an? )?([A-Z][\w-]*[A-Z][\w-]*)\b/);
  return brand && !subject.toLowerCase().includes(brand[1].toLowerCase()) ? brand[1] + ' ' + subject : subject;
}

function topicTitle(topic) {
  if (!topic?.trim()) return;
  const text = titleContext(topic);
  if (!text) return 'Review shared link';
  const subject = introducedSubject(text);
  const counts = new Map();
  for (const part of words.segment(text)) {
    if (!isKeyword(part)) continue;
    const key = part.segment.toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const clauses = text.split(/(?:[.!?](?=\s|$)|[,;:。！？、，]|\s+[—–]\s+|\s+and (?:then |also )?(?=(?:explain|check|tell|make|verify|review)\b))\s*/iu);
  let best, bestScore = -Infinity;
  for (let clause of clauses) {
    const statedGoal = /\b(?:I|we) (?:want|would like|need) to\b/i.test(clause);
    while (prefix.test(clause)) clause = clause.replace(prefix, '');
    const test = clause.match(/^(?:test(?:ing)?|try(?:ing)?)\b.*?\b(?:to (?:see|check|verify) (?:if|whether)|whether)\s+(.+)/i);
    if (test) {
      const prompt = test[1].match(/\b(?:offer|ask|prompt)(?:s|ed)? (?:me|us|the user) to (\w+) (?:the |a |an )?(.+)/i);
      clause = prompt ? 'Test ' + prompt[2].split(/\s+(?:when|after|once|before|if|again|and|so)\b/i)[0] + ' ' + prompt[1] + ' prompt'
        : 'Test whether ' + test[1].replace(/^(?:it|this) (?:will|can) /i, '');
    }
    clause = clause.split(/\s+(?:so (?:that|we|i|nothing)|because|into the|in order to|which (?:is|was))\b/i)[0].trim();
    if (!clause || filler.test(clause)) continue;
    clause = clause.replace(/^what(?:['’]s| is) the ([\w-]+) (for|of) (.+)$/i, 'Find the $1 $2 $3')
      .replace(/^(?:(?:look up|find out|check) )?what(?:['’]s|(?: \w+){0,3} is) (?:going on|happening|wrong) (?:with|in) (?!this\b|that\b)/i, 'Investigate ')
      .replace(/^recommend (?:a good |the best )/i, 'Recommend ')
      .replace(/^strip (?:off|out) (?:any )?/i, 'Remove ');
    const verb = clause.match(action)?.[0];
    const usesSubject = verb && subject && /^(?:it\b|(?:this|that)(?:$|\s+(?:again|correctly|with|using|in|on)\b))/i.test(clause.slice(verb.length).trim());
    if (usesSubject) clause = verb + ' ' + subject;
    let phrase = shortPhrase(clause);
    if (!phrase) continue;
    const object = verb && clause.slice(verb.length).trim();
    const objectSubject = object && keySubject(object, counts);
    const indirect = verb && !usesSubject && !/^test$/i.test(verb) &&
      /^(?:me|us|(?:out )?(?:whether|if|what))\b/i.test(object);
    // A request addressed to the assistant can refer back to a subject anywhere in the opening.
    if (indirect) {
      phrase = objectSubject || '';
      if (!phrase) continue;
    } else if (objectSubject && phrase.length < clause.length && !phrase.includes(objectSubject)) {
      phrase = shortPhrase(verb + ' ' + objectSubject);
    }
    const actionable = verb && !indirect && objectSubject;
    const score = (actionable ? 8 : 0) + (actionable && statedGoal ? 2 : 0) + (usesSubject ? 2 : 0) + Math.min(3, [...words.segment(phrase)].filter(w => w.isWordLike).length)
      - (/^(?:i|we|it|there|this|so|like|but|which|that)\b/i.test(phrase) ? 4 : 0)
      - (/\b(?:something|somehow|double check|look up what|the best way)\b/i.test(phrase) ? 3 : 0);
    if (score > bestScore) { best = phrase; bestScore = score; }
  }
  if (bestScore < 8) {
    const focus = keySubject(text, counts);
    if (focus && (text.length > 72 || !best?.includes(focus))) {
      best = focus;
      // Keep a nearby symptom when a product name alone would hide the problem.
      for (const clause of clauses) {
        const index = clause.indexOf(focus);
        if (index < 0) continue;
        const symptom = clause.slice(index + focus.length).match(/^(?:\s+[\p{Ll}’']+){0,7}\s+(errors?|crash(?:es)?|timeouts?|failures?|warnings?)\b/u);
        if (symptom) { best = shortPhrase(focus + ' ' + symptom[1]); break; }
      }
    }
  }
  return (best || shortPhrase(text) || 'New chat').replace(/^\p{Ll}/u, letter => letter.toLocaleUpperCase());
}

module.exports = { topicTitle };
