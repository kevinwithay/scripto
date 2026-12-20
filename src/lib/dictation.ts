import type { ElementType } from '../types';

/**
 * Context-aware dictation formatter.
 *
 * Speech recognition gives us sentences. Screenplay formatting needs intent.
 * This module turns a spoken utterance into screenplay blocks using:
 *   - explicit spoken commands ("scene heading, interior cafe, night")
 *   - natural phrasing ("Mara says, you came", "cut to", "close on her face")
 *   - the state of the script being dictated (a cue waiting for its dialogue)
 *
 * It is deliberately deterministic and local, so it works offline and can be
 * unit tested without a microphone.
 */

export interface VoiceBlock {
  type: ElementType;
  text: string;
}

export interface DictationContext {
  /** The previous block is a character cue (or a parenthetical under one) waiting for speech. */
  pendingCue: boolean;
  /** The scene heading governing the insertion point, if the script has one. */
  currentScene?: string;
}

export interface DictationResult {
  blocks: VoiceBlock[];
  pendingCue: boolean;
}

const TIME_WORDS = [
  'MOMENTS LATER',
  'SAME TIME',
  'MAGIC HOUR',
  'CONTINUOUS',
  'AFTERNOON',
  'MORNING',
  'EVENING',
  'SUNRISE',
  'SUNSET',
  'LATER',
  'DAWN',
  'DUSK',
  'NIGHT',
  'DAY',
];

const SPEECH_VERBS = [
  'says',
  'said',
  'asks',
  'asked',
  'whispers',
  'whispered',
  'shouts',
  'shouted',
  'replies',
  'replied',
  'answers',
  'answered',
  'mutters',
  'muttered',
  'yells',
  'yelled',
  'adds',
  'added',
  'continues',
  'continued',
  'snaps',
  'snapped',
  'murmurs',
  'murmured',
  'breathes',
  'breathed',
  'sighs',
  'sighed',
];

const MANNER_PHRASES = [
  'barely audible',
  'without looking up',
  'under (?:her|his|their) breath',
  'to (?:himself|herself|themselves)',
  'into (?:the|her|his|their) (?:phone|radio|walkie-talkie)',
  'with a (?:smile|sigh|laugh|shrug|grin|frown)',
  'after a beat',
  'softly',
  'quietly',
  'loudly',
  'angrily',
  'sadly',
  'gently',
  'firmly',
  'flatly',
  'nervously',
  'hesitantly',
  'sharply',
  'coldly',
  'warmly',
  'calmly',
  'slowly',
  'quickly',
  'urgently',
  'dryly',
  'drily',
  'teasingly',
  'bitterly',
  'wearily',
  'darkly',
  'brightly',
  'cheerfully',
  'grimly',
  'tightly',
  'evenly',
];

const CONNECTOR = '(?:and|then|so|but|next|finally|meanwhile|suddenly)';
const BOUNDARY = `(?:^|[.!?]["'”’]?\\s+|\\n+|,\\s*(?:${CONNECTOR}\\s+)?|\\s+${CONNECTOR}\\s+)`;
const CONNECTOR_PREFIX = `(?:${CONNECTOR}\\s+)?`;
const NAME_CHUNK = `[A-Z][A-Za-z'’.-]*(?:[ \\t]+[A-Z][A-Za-z'’.-]*){0,3}`;
const MANNER = `(?:${MANNER_PHRASES.join('|')})`;

/**
 * Words that are almost never a bare character cue. This keeps one-word
 * sentences like "Silence." or "Rain." as action unless she says "character".
 */
const NON_NAME_SINGLE = new Set(
  `silence pause beat rain wind thunder storm darkness black light night day morning evening dawn dusk sunset sunrise later meanwhile suddenly nothing everything something anyone someone everyone footsteps music noise static cut fade interior exterior scene action dialogue character parenthetical transition shot close wide insert angle over under inside outside yes no hello goodbye hey okay ok thanks thank please sorry what why when where who how stop start end finis title the end note notes time date setting location logline`.split(
    ' ',
  ),
);

const NON_NAME_START = new Set(
  `the a an this that these those there here it he she they we i you his her their our my your its then and but so next later finally meanwhile suddenly interior exterior int ext cut fade scene action dialogue character parenthetical transition shot close wide establishing insert aerial tracking pov note notes time date setting location plot theme logline`.split(
    ' ',
  ),
);

/** Words that are never part of a character name on their own. */
const NON_NAME_ANY = new Set(
  `rain rains wind winds thunder lightning storm storms silence silence pause beat beats darkness black light lights night nights day days morning mornings evening evenings dawn dusk sunset sunrise later meanwhile suddenly nothing everything something anyone someone everyone footsteps music noise static camera cameras close wide insert cuts cut fades fade interior exterior scene scenes action actions dialogue dialogues line lines parenthetical transition shot shots general note notes time date setting location logline`.split(
    ' ',
  ),
);

const COMMAND_LABELS = new Set([
  'scene',
  'scene heading',
  'slugline',
  'slug line',
  'new scene',
  'action',
  'action line',
  'character',
  'cue',
  'character cue',
  'dialogue',
  'dialogue line',
  'parenthetical',
  'paren',
  'transition',
  'shot',
  'general',
  'general text',
  'note',
  'text',
]);

/* ------------------------------------------------------------------ */
/* Small text helpers                                                  */
/* ------------------------------------------------------------------ */

function stripOuterQuotes(text: string): string {
  let t = text.trim();
  const pairs: [string, string][] = [
    ['"', '"'],
    ['“', '”'],
    ["'", "'"],
    ['‘', '’'],
  ];
  for (const [open, close] of pairs) {
    if (t.length >= 2 && t.startsWith(open) && t.endsWith(close)) {
      // Only strip single quotes when they wrap the whole phrase, not "it's".
      if (open === "'" && t.slice(1, -1).includes("'")) continue;
      t = t.slice(1, -1).trim();
    }
  }
  return t;
}

function capitalizeFirst(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  // Leave deliberate mixed case (iPhone, eBay) and ALL CAPS acronyms alone
  // unless the first character is simply lowercase.
  const first = trimmed[0];
  if (first === first.toLowerCase() && first !== first.toUpperCase()) {
    return first.toUpperCase() + trimmed.slice(1);
  }
  return trimmed;
}

function ensureTerminalPunctuation(text: string, mark = '.'): string {
  const t = text.trim();
  if (!t) return t;
  if (/[.!?…]["'”’)]?$/.test(t) || /[:;,-]$/.test(t)) return t;
  return `${t}${mark}`;
}

function cleanAction(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim();
  t = t.replace(/^[,;:\-–—]\s*/, '').trim();
  t = stripOuterQuotes(t);
  // Drop a dangling connector left over from clause splitting.
  for (let pass = 0; pass < 3; pass += 1) {
    const before = t;
    t = t.replace(/[,\s]+(?:and then|and|then|but|so)$/i, '').trim();
    if (t === before) break;
  }
  t = t.replace(/[,;:\-–—]+$/, '').trim();
  if (!t) return '';
  t = capitalizeFirst(t);
  return ensureTerminalPunctuation(t);
}

function likelyQuestion(text: string): boolean {
  return /^(?:what|why|how|who|whom|whose|where|when|which|do|does|did|can|could|would|will|should|shall|may|might|is|are|am|was|were|have|has|had|aren't|isn't|don't|doesn't|didn't|can't|won't|wouldn't|couldn't|shouldn't)\b/i.test(
    text,
  );
}

function cleanDialogue(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim();
  t = t.replace(/^[,;:\-–—]\s*/, '').replace(/[,;:\-–—]\s*$/, '').trim();
  t = t.replace(/\s+(?:and|then)$/i, '').trim();
  t = stripOuterQuotes(t);
  if (!t) return '';
  t = capitalizeFirst(t);
  if (likelyQuestion(t)) {
    // Speech recognition often ends a spoken question with a full stop.
    if (t.endsWith('.')) t = `${t.slice(0, -1)}?`;
    else return ensureTerminalPunctuation(t, '?');
  }
  return ensureTerminalPunctuation(t);
}

function cleanParenthetical(text: string): string {
  const t = stripOuterQuotes(text.replace(/\s+/g, ' ').trim())
    .replace(/^\((.*)\)$/s, '$1')
    .trim();
  if (!t) return '';
  return `(${t.replace(/[.]+$/, '')})`;
}

function cleanCue(name: string): string {
  return name
    .replace(/\s+/g, ' ')
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9)'’.]+$/g, '')
    .replace(/\.+$/, '')
    .trim()
    .toUpperCase();
}

function titleCaseIfNeeded(text: string): string {
  // "cut to" -> "CUT TO"; "fade in" -> "FADE IN"; preserve acronyms.
  return text.trim().replace(/\s+/g, ' ').toUpperCase();
}

/* ------------------------------------------------------------------ */
/* Spoken punctuation                                                  */
/* ------------------------------------------------------------------ */

function applySpokenPunctuation(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim();
  const terminal: [RegExp, string][] = [
    [/\s+(?:question mark)[.!?]?$/i, '?'],
    [/\s+(?:exclamation mark|exclamation point)[.!?]?$/i, '!'],
    [/\s+(?:full stop|period)[.!?]?$/i, '.'],
    [/\s+(?:ellipsis|dot dot dot|dots)[.!?]?$/i, '…'],
    [/\s+comma[.!?]?$/i, ','],
  ];
  for (const [pattern, mark] of terminal) {
    if (pattern.test(t)) {
      t = t.replace(pattern, mark);
      break;
    }
  }
  return t.replace(/\s+([,.!?…])/g, '$1');
}

/* ------------------------------------------------------------------ */
/* Scene headings                                                      */
/* ------------------------------------------------------------------ */

const SCENE_PREFIX_RE =
  /^(interior|exterior|int\.?\s*\/\s*ext\.?|ext\.?\s*\/\s*int\.?|int\.?\s*\/\s*ext|est\.?|int|ext)(?:\.|\b)[\s,:\-–—]+(.*)$/i;

function scenePrefixWord(word: string): string {
  const w = word.toLowerCase().replace(/\./g, '').trim();
  if (w.startsWith('int') && w.includes('ext')) return 'INT./EXT.';
  if (w.startsWith('ext') && w.includes('int')) return 'INT./EXT.';
  if (w.startsWith('int')) return 'INT.';
  if (w.startsWith('ext')) return 'EXT.';
  if (w.startsWith('est')) return 'EST.';
  return 'INT.';
}

function formatSceneHeading(raw: string): string {
  let rest = raw.replace(/\s+/g, ' ').trim();
  let prefix = 'INT.';

  const prefixMatch = rest.match(SCENE_PREFIX_RE);
  if (prefixMatch) {
    prefix = scenePrefixWord(prefixMatch[1]);
    rest = prefixMatch[2].trim();
  }

  // ASR often punctuates dictated headings as separate sentences:
  // "Interior. Coffee shop. Night." → join those back together first.
  rest = rest
    .replace(/^[\s,:\-–—.]+/, '')
    .replace(/[.!?]+(?=\s|$)/g, ' ')
    .replace(/[,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  rest = rest.replace(/\s+[-–—]\s+/g, ' ').trim();
  if (!rest) return `${prefix} LOCATION - DAY`;

  let time = 'DAY';
  let location = rest;

  // Prefer the longest time phrase at the end ("moments later" before "later").
  // Whisper-style commas ("Coffee shop, night") are accepted too.
  for (const candidate of TIME_WORDS) {
    const re = new RegExp(
      `^(.*?)(?:\\s*,\\s*(?:at\\s+|in the\\s+)?|\\s+(?:at|in the)\\s+|\\s+)${candidate}$`,
      'i',
    );
    const match = rest.match(re);
    if (match) {
      location = match[1].trim();
      time = candidate;
      break;
    }
  }

  location = location
    .replace(/^(?:the|a|an)\s+/i, '')
    .replace(/[\s,:-]+$/, '')
    .replace(/^(?:at|in|on|inside|outside)\s+/i, '')
    .trim();

  if (!location) return `${prefix} LOCATION - ${time}`;
  return `${prefix} ${location.toUpperCase()} - ${time}`;
}

/**
 * Split a natural spoken heading from whatever follows it in the same breath:
 * "Interior coffee shop night, rain drums on the awning." → heading + action.
 */
function extractNaturalScene(text: string): { heading: string; remainder: string } | null {
  if (!SCENE_PREFIX_RE.test(text)) return null;
  const prefixMatch = text.match(/^(interior|exterior|int\.?\s*\/\s*ext\.?|ext\.?\s*\/\s*int\.?|est\.?|int|ext)(?:\.|\b)/i);
  const afterPrefixOffset = prefixMatch ? prefixMatch[0].length : 0;

  // Find a time word that ends a heading phrase (followed by punctuation/end).
  let best: { end: number; next: number } | null = null;
  for (const tw of TIME_WORDS) {
    const re = new RegExp(`(?:^|[\\s,]+)(?:at\\s+|in the\\s+)?${tw}\\b`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const end = m.index + m[0].length;
      if (end <= afterPrefixOffset) continue;
      const before = text.slice(afterPrefixOffset, m.index);
      // If a full sentence appeared earlier, only continue into it when the
      // fragment holding the time word is short ("Coffee shop. Night.").
      const sentenceParts = before.split(/[.!?]+\s*/);
      if (sentenceParts.length > 1) {
        const tail = sentenceParts[sentenceParts.length - 1].trim();
        const tailWords = tail.split(/\s+/).filter(Boolean).length;
        const phraseWords = m[0].trim().split(/\s+/).filter(Boolean).length;
        // "Interior coffee shop. Night." is a heading; "Interior coffee shop.
        // Rain falls at night." is a heading followed by an action line.
        if (tailWords + phraseWords > 3) continue;
      }
      const after = text.slice(end);
      const punct = after.match(/^\s*([.!?;:]+|,)\s*/);
      if (punct) {
        best = { end, next: end + punct[0].length };
        break;
      }
      if (!after.trim()) {
        best = { end, next: text.length };
        break;
      }
    }
    if (best) break;
  }

  if (best) {
    const heading = text.slice(0, best.end).trim();
    const remainder = text.slice(best.next).trim();
    return { heading, remainder };
  }

  // No complete time phrase: end the heading at the first sentence or comma
  // boundary, if there is more text afterwards.
  const boundary = text.match(/^(.+?)(?:[.!?]+\s+|,\s+)(.+)$/);
  if (boundary && boundary[2].trim()) {
    // A bare "Interior. Coffee shop." still belongs together when the first
    // part is only the prefix word.
    const firstChunk = boundary[1].trim();
    if (/^(?:interior|exterior|int|ext)$/i.test(firstChunk)) {
      const second = boundary[2].match(/^(.+?)(?:[.!?]+\s+|,\s+)(.+)$/);
      if (second && second[2].trim()) {
        return { heading: `${firstChunk}. ${second[1]}`, remainder: second[2] };
      }
      return { heading: `${firstChunk}. ${boundary[2]}`, remainder: '' };
    }
    return { heading: firstChunk, remainder: boundary[2] };
  }

  return { heading: text, remainder: '' };
}

/* ------------------------------------------------------------------ */
/* Transitions + shots                                                 */
/* ------------------------------------------------------------------ */

function transitionFromPhrase(text: string): string | null {
  const t = text
    .toLowerCase()
    .replace(/[.!?,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const map: Record<string, string> = {
    'fade in': 'FADE IN:',
    'fade out': 'FADE OUT.',
    'fade to black': 'FADE TO BLACK.',
    'fade to white': 'FADE TO WHITE.',
    'cut to': 'CUT TO:',
    'cut to black': 'CUT TO BLACK.',
    'smash cut to': 'SMASH CUT TO:',
    'smash cut': 'SMASH CUT TO:',
    'dissolve to': 'DISSOLVE TO:',
    'match cut to': 'MATCH CUT TO:',
    'hard cut to': 'HARD CUT TO:',
    'jump cut to': 'JUMP CUT TO:',
  };
  return map[t] ?? null;
}

/** Turn a generic transition command into a conventional uppercase label. */
function normalizeTransitionCommand(raw: string): string {
  const known = transitionFromPhrase(raw);
  if (known) return known;
  const upper = titleCaseIfNeeded(stripOuterQuotes(raw));
  if (!upper) return 'CUT TO:';
  if (/\bTO$/.test(upper)) return `${upper}:`;
  if (/^(?:FADE|CUT TO BLACK)/.test(upper)) return ensureTerminalPunctuation(upper, '.');
  return upper;
}

function shotFromPhrase(text: string): string | null {
  const t = text.trim().replace(/^\s*(?:a|an|the)\s+/i, '');
  const re =
    /^(close on|close-up|close up|wide shot|wide on|cutaway(?: to)?|pov|point of view|tracking shot|establishing shot|insert(?: of)?|aerial shot|over the shoulder|two shot|angle on|shot of|we see)\b/i;
  if (!re.test(t)) return null;
  return ensureTerminalPunctuation(t.toUpperCase().replace(/[.]+$/, ''), '.');
}

/**
 * Natural storytelling often arrives in fragments: "walking on the. Playground",
 * or "one of the characters called Jane and she says to Mary ...". Tidy those
 * patterns before the speech-clause scanner runs.
 */
function normalizeStorytellingText(input: string): string {
  let t = input;

  // ASR often ends a sentence on a dangling function word when the speaker
  // pauses mid-thought. Re-join the two fragments so the sentence is whole.
  t = t.replace(
    /\b(and|or|but|the|a|an|of|to|in|on|at|for|with|from|by|as|is|are|was|were)\.\s+([A-Za-z][A-Za-z'’.-]*)/g,
    (_match, word: string, next: string) => {
      const keepUpper = next === 'I' || /^[A-Z]{2,}/.test(next);
      return `${word} ${keepUpper ? next : next.toLowerCase()}`;
    },
  );

  const verbs = SPEECH_VERBS.join('|');

  // "… and then one of the characters called Jane and she says to Mary, what's…"
  // → "… then Jane says, what's…" so the regular cue scanner can read it.
  const listener = `to\\s+(?:[A-Z][a-z]+|(?:the|his|her|its|their|my|your)\\s+[a-z]+s?|him|her|them|us|me)\\b\\s*[,:]?\\s*`;
  const descriptor = new RegExp(
    `(^|\\b(?:and\\s+then|then|and)\\s+)(?:(?:one of (?:the )?(?:characters|them))|(?:a|the) character|one of them)(?:\\s*,\\s*|\\s+)(?:(?:called|named)\\s+)?([A-Z][a-z]+)(?:\\s*,?\\s*and\\s+(?:she|he|they))?\\s+(${verbs})\\b\\s*(?:${listener})?`,
    'g',
  );
  t = t.replace(descriptor, (_match, boundary: string, name: string, verb: string) =>
    boundary.trim() ? ` then ${name} ${verb}, ` : `${name} ${verb}, `,
  );

  // "Mara says to Daniel, you came" — keep the speaker and drop the listener.
  const toListener = new RegExp(`\\b(${verbs})\\s+(?:${listener})`, 'g');
  t = t.replace(toListener, (_match, verb: string) => `${verb}, `);

  return t;
}

/** "On an exterior shot of. A HDB building." → EXT. HDB BUILDING - DAY + rest. */
function extractShotIntroScene(text: string): { heading: string; remainder: string } | null {
  const m = text.match(
    /^(?:(?:okay|so|and|then|now)[,\s]+)*(?:(?:the\s+)?scene\s+(?:opens|starts)\s+(?:on|with)\s+|(?:we|i)\s+(?:open|start|cut)\s+on\s+|(?:it\s+)?opens\s+on\s+|on\s+|with\s+)?(?:an?\s+)?(exterior|interior|outside|inside)\s+(?:shot|scene|view)\s+of\b[\s,.:;\-–—]*(.*)$/i,
  );
  if (!m) return null;
  const prefixWord = /interior|inside/i.test(m[1]) ? 'Interior' : 'Exterior';
  const rest = (m[2] ?? '').trim();
  if (!rest) return null;

  let location = rest;
  let remainder = '';
  const sentenceEnd = rest.search(/[.!?]\s+/);
  // Whisper punctuates with commas ("a school at night, two kids..."). The
  // first comma splits the heading unless it only introduces the time of day
  // ("a coffee shop, night").
  let commaSplit = -1;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] !== ',') continue;
    const afterComma = rest.slice(i + 1).trim();
    if (/^(?:at\s+|in the\s+)?(?:night|morning|evening|afternoon|day|dawn|dusk|sunset|sunrise|tonight)\b/i.test(afterComma)) {
      continue;
    }
    if (afterComma) {
      commaSplit = i;
      break;
    }
  }
  const hasSentence = sentenceEnd >= 0 && (commaSplit < 0 || sentenceEnd < commaSplit);
  if (hasSentence) {
    location = rest.slice(0, sentenceEnd);
    remainder = rest.slice(sentenceEnd + 1).trim();
  } else if (commaSplit >= 0) {
    location = rest.slice(0, commaSplit);
    remainder = rest.slice(commaSplit + 1).trim();
  } else {
    const clause = rest.match(/^(.+?)(?:,\s*|\s+(?:and then|then|and)\s+)(.+)$/i);
    if (clause) {
      location = clause[1];
      remainder = clause[2].trim();
    }
  }
  location = location.replace(/^[\s,.:;\-–—]+|[\s,.:;\-–—]+$/g, '').trim();
  if (!location) return null;
  return { heading: formatSceneHeading(`${prefixWord} ${location}`), remainder };
}

/* ------------------------------------------------------------------ */
/* Explicit spoken commands                                            */
/* ------------------------------------------------------------------ */

interface ParsedCommand {
  kind:
    | 'scene'
    | 'action'
    | 'character'
    | 'dialogue'
    | 'parenthetical'
    | 'transition'
    | 'shot'
    | 'general';
  body: string;
}

function parseExplicitCommand(text: string): ParsedCommand | null {
  // A pause punctuation mark after the command keeps ordinary sentences like
  // "Action films are fun." from being mistaken for commands.
  const m = text.match(/^([A-Za-z][A-Za-z ]{1,18}?)\s*[,:\-–—]\s*(.*)$/);
  if (!m) return null;
  const label = m[1].trim().toLowerCase().replace(/\s+/g, ' ');
  if (!COMMAND_LABELS.has(label)) return null;
  const body = m[2].trim();
  if (!body) return null;

  if (['scene', 'scene heading', 'slugline', 'slug line', 'new scene'].includes(label)) {
    return { kind: 'scene', body };
  }
  if (['action', 'action line'].includes(label)) return { kind: 'action', body };
  if (['character', 'cue', 'character cue'].includes(label)) return { kind: 'character', body };
  if (['dialogue', 'dialogue line'].includes(label)) return { kind: 'dialogue', body };
  if (['parenthetical', 'paren'].includes(label)) return { kind: 'parenthetical', body };
  if (label === 'transition') return { kind: 'transition', body };
  if (label === 'shot') return { kind: 'shot', body };
  if (['general', 'general text', 'note', 'text'].includes(label)) return { kind: 'general', body };
  return null;
}

/* ------------------------------------------------------------------ */
/* Name and speech-clause handling                                     */
/* ------------------------------------------------------------------ */

function validCueName(raw: string): string | null {
  let words = raw
    .replace(/[.!?,;:]+$/g, '')
    .split(/\s+/)
    .filter(Boolean);
  while (words.length > 1 && new RegExp(`^${CONNECTOR}$`, 'i').test(words[0])) words.shift();
  if (!words.length || words.length > 4) return null;
  if (!words.every((w) => /^[A-Z][A-Za-z'’.-]*$/.test(w))) return null;
  const first = words[0].toLowerCase().replace(/[^a-z]/g, '');
  const last = words[words.length - 1].toLowerCase().replace(/[^a-z]/g, '');

  if (words.length === 1) {
    if (first.length < 2) return null;
    if (NON_NAME_SINGLE.has(first)) return null;
    if (COMMAND_LABELS.has(first)) return null;
    return cleanCue(words[0]);
  }

  if (NON_NAME_START.has(first)) return null;
  if (NON_NAME_SINGLE.has(last) && words.length === 2) return null;
  if (NON_NAME_ANY.has(words[words.length - 1].toLowerCase().replace(/[^a-z]/g, ''))) return null;
  if (COMMAND_LABELS.has(words.join(' ').toLowerCase())) return null;
  return cleanCue(words.join(' '));
}

/** Try the "Name says [manner], speech" / "Name: speech" patterns. */
function isBareNameCue(text: string): string | null {
  const raw = text.trim();
  // A question or exclamation is never a cue.
  if (!raw || /[?!]$/.test(raw)) return null;
  const t = raw.replace(/^["“']|["”']$/g, '').trim();
  if (!t) return null;
  if (t.includes(',') || t.includes(':') || t.includes(';')) return null;
  if (!/^[A-Z][A-Za-z'’.-]*(?:[ \t]+[A-Z][A-Za-z'’.-]*){0,3}\.?$/.test(t)) return null;
  return validCueName(t);
}

function impliedManner(verb: string): string | undefined {
  const v = verb.toLowerCase();
  if (v.startsWith('whisper')) return 'whisper';
  if (v.startsWith('shout')) return 'shout';
  if (v.startsWith('mutters') || v.startsWith('mutter')) return 'mutter';
  if (v.startsWith('murmur')) return 'murmur';
  if (v.startsWith('yell')) return 'yell';
  return undefined;
}

interface SpeechIntro {
  cut: number; // start of this cue clause in the original string
  speechStart: number;
  name: string;
  manner?: string;
}

function findSpeechIntros(text: string): SpeechIntro[] {
  const intros: SpeechIntro[] = [];
  const verbGroup = SPEECH_VERBS.join('|');

  const verbRe = new RegExp(
    `${BOUNDARY}(${CONNECTOR_PREFIX})(${NAME_CHUNK})\\s+(?:(${verbGroup}))\\b(?:,?\\s+(${MANNER}))?\\s*([,:]?)\\s*`,
    'g',
  );
  let m: RegExpExecArray | null;
  verbRe.lastIndex = 0;
  while ((m = verbRe.exec(text))) {
    const boundary = m[1] ?? '';
    const nameRaw = m[2] ?? '';
    const verb = m[3] ?? '';
    const spokenManner = m[4];
    const separator = m[5] ?? '';
    const speechStart = m.index + m[0].length;
    const name = validCueName(nameRaw);
    if (!name) continue;
    const rest = text.slice(speechStart);
    if (!rest.trim()) continue;
    // Direct speech starts after a comma/colon, or with a quote/capital/digit.
    // "Mara said she was coming." (lowercase "she", no separator) is reported action.
    const startsDirect = /^["“'‘]?[A-Z0-9]/.test(rest.trimStart());
    // "Mara says you came" without a comma usually means direct speech in
    // dictation, while "Mara says she is coming" is reported action.
    const startsWithYou = /^you\b/.test(rest.trimStart());
    if (!separator && !startsDirect && !startsWithYou) continue;
    intros.push({
      cut: m.index + boundary.length,
      speechStart,
      name,
      manner: spokenManner ? spokenManner.trim().toLowerCase() : impliedManner(verb),
    });
  }

  const colonRe = new RegExp(
    `${BOUNDARY}(${CONNECTOR_PREFIX})(${NAME_CHUNK})\\s*:\\s+`,
    'g',
  );
  while ((m = colonRe.exec(text))) {
    const boundary = m[1] ?? '';
    const nameRaw = m[2] ?? '';
    const speechStart = m.index + m[0].length;
    if (!text.slice(speechStart).trim()) continue;
    const name = validCueName(nameRaw);
    if (!name) continue;
    if (name.split(' ').length > 3) continue;
    intros.push({ cut: m.index + boundary.length, speechStart, name });
  }

  intros.sort((a, b) => a.cut - b.cut);
  // Remove overlapping matches (a colon inside a verb clause, or vice versa).
  const cleaned: SpeechIntro[] = [];
  for (const intro of intros) {
    const prev = cleaned[cleaned.length - 1];
    if (prev && intro.cut < prev.speechStart) continue;
    cleaned.push(intro);
  }
  return cleaned;
}

/** Split extracted speech into dialogue text and any trailing narration. */
function splitSpeechAndNarration(raw: string): { speech: string; narration: string } {
  let t = raw.replace(/\s+/g, ' ').trim();
  t = t.replace(/[,;]\s*(?:and|then)?\s*$/i, '').trim();
  if (/^["“]/.test(t)) {
    const closeIdxCandidates = [t.indexOf('"', 1), t.indexOf('”', 1)].filter((i) => i > 0);
    const closeIdx = closeIdxCandidates.length ? Math.min(...closeIdxCandidates) : -1;
    if (closeIdx > 0) {
      const speech = t.slice(1, closeIdx).trim();
      let narration = t.slice(closeIdx + 1).trim();
      narration = narration.replace(/^[,;.\s]+/, '').trim();
      return { speech, narration };
    }
    t = t.slice(1).trim();
  }
  return { speech: t, narration: '' };
}

function parseSpeechClauses(
  text: string,
  intros: SpeechIntro[],
): { blocks: VoiceBlock[]; pendingCue: boolean } | null {
  if (!intros.length) return null;
  const blocks: VoiceBlock[] = [];

  // Anything before the first speaker clause is action.
  const first = intros[0];
  const prefix = cleanAction(text.slice(0, first.cut));
  if (prefix) blocks.push({ type: 'action', text: prefix });

  for (let i = 0; i < intros.length; i += 1) {
    const intro = intros[i];
    const cutEnd = i + 1 < intros.length ? intros[i + 1].cut : text.length;
    const rawSpeech = text.slice(intro.speechStart, cutEnd);
    const { speech, narration } = splitSpeechAndNarration(rawSpeech);
    blocks.push({ type: 'character', text: intro.name });
    if (intro.manner) blocks.push({ type: 'parenthetical', text: cleanParenthetical(intro.manner) });
    const dialogue = cleanDialogue(speech);
    if (dialogue) blocks.push({ type: 'dialogue', text: dialogue });
    if (narration) {
      const narrationBlock = cleanAction(narration);
      if (narrationBlock) blocks.push({ type: 'action', text: narrationBlock });
    }
  }

  // A bare cue at the very end ("... and then Mara says.") shouldn't happen
  // because findSpeechIntros requires speech after the intro.
  return { blocks, pendingCue: false };
}

/* ------------------------------------------------------------------ */
/* Inferring a scene heading from a spoken description                 */
/* ------------------------------------------------------------------ */

type PlaceKind = 'interior' | 'vehicle' | 'exterior';

interface PlaceRule {
  re: RegExp;
  location: string;
  kind: PlaceKind;
}

const PLACE_RULES: PlaceRule[] = [
  { re: /\bcoffee\s*shop\b|\bcaf[eé]\b|\bcoffeehouse\b/i, location: 'COFFEE SHOP', kind: 'interior' },
  { re: /\bgrocery\s+store\b/i, location: 'GROCERY STORE', kind: 'interior' },
  { re: /\bsupermarket\b/i, location: 'SUPERMARKET', kind: 'interior' },
  { re: /\bparking\s+lot\b/i, location: 'PARKING LOT', kind: 'exterior' },
  { re: /\bferry\s+deck\b/i, location: 'FERRY DECK', kind: 'exterior' },
  { re: /\bdining\s+room\b/i, location: 'DINING ROOM', kind: 'interior' },
  { re: /\bliving\s+room\b|\blounge\b/i, location: 'LIVING ROOM', kind: 'interior' },
  { re: /\bwaiting\s+room\b/i, location: 'WAITING ROOM', kind: 'interior' },
  { re: /\bhotel\s+room\b/i, location: 'HOTEL ROOM', kind: 'interior' },
  { re: /\bbed\s*room\b/i, location: 'BEDROOM', kind: 'interior' },
  { re: /\bbath\s*room\b|\brestroom\b|\bwashroom\b/i, location: 'BATHROOM', kind: 'interior' },
  { re: /\bkitchen\b/i, location: 'KITCHEN', kind: 'interior' },
  { re: /\bhallway\b|\bcorridor\b/i, location: 'HALLWAY', kind: 'interior' },
  { re: /\bclassroom\b/i, location: 'CLASSROOM', kind: 'interior' },
  { re: /\boffice\b/i, location: 'OFFICE', kind: 'interior' },
  { re: /\brestaurant\b/i, location: 'RESTAURANT', kind: 'interior' },
  { re: /\bdiner\b/i, location: 'DINER', kind: 'interior' },
  { re: /\bbar\b/i, location: 'BAR', kind: 'interior' },
  { re: /\bhotel\b/i, location: 'HOTEL', kind: 'interior' },
  { re: /\bhospital\b/i, location: 'HOSPITAL', kind: 'interior' },
  { re: /\bchurch\b|\bchapel\b/i, location: 'CHURCH', kind: 'interior' },
  { re: /\blibrary\b/i, location: 'LIBRARY', kind: 'interior' },
  { re: /\bschool\b/i, location: 'SCHOOL', kind: 'interior' },
  { re: /\bapartment\b/i, location: 'APARTMENT', kind: 'interior' },
  { re: /\bhouse\b|\bhome\b/i, location: 'HOUSE', kind: 'interior' },
  { re: /\bgarage\b/i, location: 'GARAGE', kind: 'interior' },
  { re: /\bbasement\b/i, location: 'BASEMENT', kind: 'interior' },
  { re: /\battic\b/i, location: 'ATTIC', kind: 'interior' },
  { re: /\belevator\b/i, location: 'ELEVATOR', kind: 'interior' },
  { re: /\bstairwell\b/i, location: 'STAIRWELL', kind: 'interior' },
  { re: /\bcabin\b/i, location: 'CABIN', kind: 'interior' },
  { re: /\btent\b/i, location: 'TENT', kind: 'interior' },
  { re: /\bstore\b|\bshop\b/i, location: 'STORE', kind: 'interior' },
  { re: /\btaxi\b/i, location: 'TAXI', kind: 'vehicle' },
  { re: /\bbus\b/i, location: 'BUS', kind: 'vehicle' },
  { re: /\btrain\b/i, location: 'TRAIN', kind: 'vehicle' },
  { re: /\bairplane\b|\bplane\b/i, location: 'PLANE', kind: 'vehicle' },
  { re: /\bcar\b|\bvan\b|\bsuv\b|\btruck\b/i, location: 'CAR', kind: 'vehicle' },
  { re: /\bboat\b|\bferry\b/i, location: 'BOAT', kind: 'vehicle' },
  { re: /\bbackyard\b|\bback\s+yard\b/i, location: 'BACKYARD', kind: 'exterior' },
  { re: /\bfront\s+yard\b/i, location: 'FRONT YARD', kind: 'exterior' },
  { re: /\byard\b/i, location: 'YARD', kind: 'exterior' },
  { re: /\bgarden\b/i, location: 'GARDEN', kind: 'exterior' },
  { re: /\bstreet\b/i, location: 'STREET', kind: 'exterior' },
  { re: /\broad\b/i, location: 'ROAD', kind: 'exterior' },
  { re: /\bsidewalk\b/i, location: 'SIDEWALK', kind: 'exterior' },
  { re: /\balleyway\b|\balley\b/i, location: 'ALLEY', kind: 'exterior' },
  { re: /\bplayground\b/i, location: 'PLAYGROUND', kind: 'exterior' },
  { re: /\bpark\b/i, location: 'PARK', kind: 'exterior' },
  { re: /\bbeach\b/i, location: 'BEACH', kind: 'exterior' },
  { re: /\bocean\b|\bsea\b/i, location: 'OCEAN', kind: 'exterior' },
  { re: /\blake\b/i, location: 'LAKE', kind: 'exterior' },
  { re: /\briver\b/i, location: 'RIVER', kind: 'exterior' },
  { re: /\bforest\b|\bwoods\b/i, location: 'FOREST', kind: 'exterior' },
  { re: /\bmountain\b/i, location: 'MOUNTAIN', kind: 'exterior' },
  { re: /\brooftop\b|\broof\b/i, location: 'ROOFTOP', kind: 'exterior' },
  { re: /\bbalcony\b/i, location: 'BALCONY', kind: 'exterior' },
  { re: /\bporch\b/i, location: 'PORCH', kind: 'exterior' },
  { re: /\bpatio\b|\bterrace\b/i, location: 'PATIO', kind: 'exterior' },
  { re: /\bfield\b/i, location: 'FIELD', kind: 'exterior' },
  { re: /\bharbou?r\b/i, location: 'HARBOUR', kind: 'exterior' },
  { re: /\bdock\b|\bpier\b/i, location: 'DOCK', kind: 'exterior' },
  { re: /\bcourtyard\b/i, location: 'COURTYARD', kind: 'exterior' },
  { re: /\bdriveway\b/i, location: 'DRIVEWAY', kind: 'exterior' },
  { re: /\bbridge\b/i, location: 'BRIDGE', kind: 'exterior' },
  { re: /\bcampus\b/i, location: 'CAMPUS', kind: 'exterior' },
];

const PLACE_PREP_RE =
  /(?:^|[^a-z])(in front of|next to|outside of|inside of|outside|inside|within|into|across|through|along|down|up|in|at|on|near|by|behind|under|over|from|to)\s+(?:(?:the|a|an|his|her|their|our|my|its|this|that|some)\s+)?$/i;

const EXTERIOR_PREPS = new Set([
  'outside',
  'outside of',
  'in front of',
  'next to',
  'near',
  'by',
  'behind',
  'across',
  'through',
  'along',
]);

const BARE_TIME_TAIL =
  /^(?:,?\s*(?:at\s+|in the\s+)?(?:night|tonight|midnight|morning|evening|afternoon|day|dawn|dusk|sunset|sunrise))$/i;

const PURE_PLACE_PREFIX =
  /^(?:(?:okay|so|and|then|now)[,\s]+)*(?:(?:cut|smash cut|dissolve|fade)\s+(?:to\s+)?)?(?:(?:in|inside|outside|at|on|near|by|to|into|from|down|up|across|through)\s+)?(?:the|a|an|his|her|their|our|my|its|this|that|some)?\s*$/i;

const PURE_PLACE_SUFFIX =
  /^(?:[\s,;:.!?—–-]*(?:(?:at|in the)\s+)?(?:night|tonight|midnight|morning|evening|afternoon|day|dawn|dusk|sunset|sunrise))?[\s,;:.!?—–-]*$/i;

interface InferredSetting {
  kind: 'int' | 'ext';
  location: string;
  /** True when the whole utterance was only the place (and maybe time). */
  headingOnly: boolean;
}

function resolvePlace(rule: PlaceRule, prep: string): InferredSetting {
  const kind: 'int' | 'ext' =
    rule.kind === 'exterior' ? 'ext' : EXTERIOR_PREPS.has(prep) ? 'ext' : 'int';
  return { kind, location: rule.location, headingOnly: false };
}

/** A bare place name ("Living room, night.") is a heading on its own. */
function matchBarePlace(text: string): { rule: PlaceRule } | null {
  const trimmed = text
    .replace(/^[\s,;:]+|[\s.!?]+$/g, '')
    .replace(/^(?:the|a|an)\s+/i, '')
    .trim();
  if (!trimmed) return null;
  for (const rule of PLACE_RULES) {
    const m = trimmed.match(rule.re);
    if (!m || m.index !== 0) continue;
    const rest = trimmed.slice(m[0].length).trim();
    if (!rest || BARE_TIME_TAIL.test(rest)) return { rule };
  }
  return null;
}

/**
 * Listen for the setting inside a spoken scene description:
 * "A married couple is sitting in the living room" → INT. LIVING ROOM.
 */
function inferSettingFromDescription(text: string): InferredSetting | null {
  const candidates: { start: number; length: number; rule: PlaceRule; prep: string }[] = [];
  for (const rule of PLACE_RULES) {
    const re = new RegExp(rule.re.source, `${rule.re.flags.replace(/g/g, '')}g`);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const before = text.slice(Math.max(0, m.index - 42), m.index);
      const prepMatch = before.match(PLACE_PREP_RE);
      if (prepMatch) {
        candidates.push({
          start: m.index,
          length: m[0].length,
          rule,
          prep: prepMatch[1].toLowerCase(),
        });
      }
      if (m[0].length === 0) re.lastIndex += 1;
    }
  }
  candidates.sort((a, b) => a.start - b.start || b.length - a.length);
  const disjoint: typeof candidates = [];
  let end = -1;
  for (const candidate of candidates) {
    if (candidate.start < end) continue;
    disjoint.push(candidate);
    end = candidate.start + candidate.length;
  }
  const chosen = disjoint[disjoint.length - 1];
  if (chosen) {
    const resolved = resolvePlace(chosen.rule, chosen.prep);
    const before = text.slice(0, chosen.start);
    const after = text.slice(chosen.start + chosen.length);
    resolved.headingOnly = PURE_PLACE_PREFIX.test(before) && PURE_PLACE_SUFFIX.test(after);
    return resolved;
  }

  const bare = matchBarePlace(text);
  if (!bare) return null;
  const resolved = resolvePlace(bare.rule, '');
  resolved.headingOnly = true;
  return resolved;
}

function inferTimeFromDescription(text: string): string {
  const t = text.toLowerCase();
  if (/\b(?:midnight|tonight)\b/.test(t) || /\bnight(?:time)?\b/.test(t)) return 'NIGHT';
  if (/\bsunrise\b/.test(t)) return 'SUNRISE';
  if (/\bdawn\b/.test(t)) return 'DAWN';
  if (/\bsunset\b/.test(t)) return 'SUNSET';
  if (/\bdusk\b/.test(t)) return 'DUSK';
  if (/\bmorning\b/.test(t)) return 'MORNING';
  if (/\bafternoon\b/.test(t)) return 'AFTERNOON';
  if (/\bevening\b/.test(t)) return 'EVENING';
  return 'DAY';
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sceneMatchesCurrent(
  currentScene: string | undefined,
  kind: 'int' | 'ext',
  location: string,
): boolean {
  if (!currentScene) return false;
  const upper = currentScene.toUpperCase();
  const kindOk = kind === 'int' ? /\bINT\b/.test(upper) : /\bEXT\b/.test(upper);
  if (!kindOk) return false;
  if (new RegExp(`\\b${escapeRegExp(location.toUpperCase())}\\b`).test(upper)) return true;
  if (location === 'HOUSE' && /\bHOME\b/.test(upper)) return true;
  return false;
}

/* ------------------------------------------------------------------ */
/* Single segment classifier                                           */
/* ------------------------------------------------------------------ */

function classifySegment(input: string, ctx: DictationContext): DictationResult {
  let text = applySpokenPunctuation(input.replace(/\s+/g, ' ').trim());
  if (!text) return { blocks: [], pendingCue: ctx.pendingCue };

  // Strip a leading filler connector used to start a new thought.
  text = text.replace(/^(?:and then|and|then|so|okay|ok)\b[,:\s-]+/i, (match) => {
    // Keep "Okay." / "So." if it is the entire sentence.
    return match.trim().length < text.trim().length ? '' : match;
  });

  if (!text.trim()) return { blocks: [], pendingCue: ctx.pendingCue };
  text = capitalizeFirst(text);

  // 1. Exact transition phrases.
  const transition = transitionFromPhrase(text);
  if (transition) return { blocks: [{ type: 'transition', text: transition }], pendingCue: false };

  // 2. Explicit spoken commands: "scene heading, interior cafe, night".
  const command = parseExplicitCommand(text);
  if (command) {
    switch (command.kind) {
      case 'scene':
        return {
          blocks: [{ type: 'scene_heading', text: formatSceneHeading(command.body) }],
          pendingCue: false,
        };
      case 'action': {
        const action = cleanAction(command.body);
        return { blocks: action ? [{ type: 'action', text: action }] : [], pendingCue: false };
      }
      case 'character': {
        const words = command.body
          .replace(/[.!?,;:]+$/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!words) return { blocks: [], pendingCue: ctx.pendingCue };
        return { blocks: [{ type: 'character', text: cleanCue(words) }], pendingCue: true };
      }
      case 'dialogue': {
        const dialogue = cleanDialogue(command.body);
        return { blocks: dialogue ? [{ type: 'dialogue', text: dialogue }] : [], pendingCue: false };
      }
      case 'parenthetical': {
        const paren = cleanParenthetical(command.body);
        return { blocks: paren ? [{ type: 'parenthetical', text: paren }] : [], pendingCue: ctx.pendingCue };
      }
      case 'transition':
        return { blocks: [{ type: 'transition', text: normalizeTransitionCommand(command.body) }], pendingCue: false };
      case 'shot': {
        const shot = command.body.toUpperCase().replace(/[.]+$/, '');
        return { blocks: [{ type: 'shot', text: ensureTerminalPunctuation(shot) }], pendingCue: false };
      }
      case 'general':
      default: {
        const body = command.body.trim();
        return { blocks: body ? [{ type: 'general', text: body }] : [], pendingCue: false };
      }
    }
  }

  // 3. Natural descriptions that open on a shot: "On an exterior shot of.
  //    A HDB building. Two characters..." → scene heading + the rest.
  const shotIntro = extractShotIntroScene(text);
  if (shotIntro) {
    const blocks: VoiceBlock[] = [{ type: 'scene_heading', text: shotIntro.heading }];
    if (shotIntro.remainder) {
      blocks.push(...classifyDictation(shotIntro.remainder, { pendingCue: false }).blocks);
    }
    return { blocks, pendingCue: false };
  }

  // 4. Natural scene headings: "Interior. Coffee shop. Night."
  if (/^(?:interior|exterior|int|ext)\.?$/i.test(text)) {
    return {
      blocks: [
        { type: 'scene_heading', text: formatSceneHeading(`${text.replace(/\.$/, '')} LOCATION`) },
      ],
      pendingCue: false,
    };
  }
  if (SCENE_PREFIX_RE.test(text)) {
    const natural = extractNaturalScene(text);
    if (natural) {
      const blocks: VoiceBlock[] = [
        { type: 'scene_heading', text: formatSceneHeading(natural.heading) },
      ];
      if (natural.remainder) {
        blocks.push(...classifyDictation(natural.remainder, { pendingCue: false }).blocks);
      }
      return { blocks, pendingCue: false };
    }
  }

  // 5. Speech clauses: "Mara says softly, you came, and Daniel says, I said I would."
  //    Freeform storytelling gets its dangling fragments and reported-speech
  //    descriptions tidied first, and speech is parsed before any setting
  //    inference so dialogue that mentions a room stays dialogue.
  text = normalizeStorytellingText(text);
  const intros = findSpeechIntros(text);
  if (intros.length) {
    const parsed = parseSpeechClauses(text, intros);
    if (parsed) return parsed;
  }

  // 6. A description that names a place ("A married couple is sitting in the
  //     living room") establishes the scene heading when the script is not
  //     already there. Talking while a cue is waiting stays dialogue below.
  if (!ctx.pendingCue) {
    const inferred = inferSettingFromDescription(text);
    if (inferred && !sceneMatchesCurrent(ctx.currentScene, inferred.kind, inferred.location)) {
      const time = inferTimeFromDescription(text);
      const heading = `${inferred.kind === 'ext' ? 'EXT.' : 'INT.'} ${inferred.location} - ${time}`;
      const action = inferred.headingOnly ? '' : cleanAction(text);
      return {
        blocks: [
          { type: 'scene_heading', text: heading },
          ...(action ? [{ type: 'action' as const, text: action }] : []),
        ],
        pendingCue: false,
      };
    }
  }

  // 6b. Natural camera shots: "Close on her face."
  const shot = shotFromPhrase(text);
  if (shot) return { blocks: [{ type: 'shot', text: shot }], pendingCue: false };

  // 6c. A cue waiting for dialogue takes the next line as speech, unless the
  //     line was claimed above as a new scene, transition, shot or spoken cue.
  if (ctx.pendingCue) {
    const dialogue = cleanDialogue(text);
    if (!dialogue) return { blocks: [], pendingCue: true };
    return { blocks: [{ type: 'dialogue', text: dialogue }], pendingCue: false };
  }

  // 7. A bare character name: "Mara." / "Daniel Tan."
  const bareName = isBareNameCue(text);
  if (bareName) {
    return { blocks: [{ type: 'character', text: bareName }], pendingCue: true };
  }

  // 8. Everything else is action.
  const action = cleanAction(text);
  return {
    blocks: action ? [{ type: 'action', text: action }] : [],
    pendingCue: ctx.pendingCue,
  };
}

/**
 * Turn one finalized spoken utterance into screenplay blocks.
 * `new paragraph` / `new line` split the utterance into separate segments.
 */
export function classifyDictation(input: string, ctx: DictationContext): DictationResult {
  const cleaned = input.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim();
  if (!cleaned) return { blocks: [], pendingCue: ctx.pendingCue };

  const MARK = '\u0001';
  const marked = cleaned.replace(
    /(^|[.!?]\s+|[,;:]\s*)\b(?:new paragraph|new line|next paragraph|next line)\b[.,!?;:]?(?=\s|$)/gi,
    `$1${MARK}`,
  );
  const segments = marked
    .split(MARK)
    .map((segment) => segment.trim())
    .filter(Boolean);

  const blocks: VoiceBlock[] = [];
  let currentCtx: DictationContext = {
    pendingCue: ctx.pendingCue,
    currentScene: ctx.currentScene,
  };
  for (const segment of segments) {
    const result = classifySegment(segment, currentCtx);
    blocks.push(...result.blocks);
    let currentScene = currentCtx.currentScene;
    for (const block of result.blocks) {
      if (block.type === 'scene_heading') currentScene = block.text;
    }
    currentCtx = { pendingCue: result.pendingCue, currentScene };
  }
  return { blocks, pendingCue: currentCtx.pendingCue };
}

/**
 * Work out whether the block chain ends on an open character cue, so voice
 * dictation started mid-scene continues the conversation correctly.
 */
export function pendingCueFromBlocks(
  blocks: { id?: string; type: ElementType }[],
  anchorId: string | null,
): boolean {
  if (!anchorId) return false;
  const index = blocks.findIndex((b) => b.id === anchorId);
  if (index < 0) return false;
  let i = index;
  while (i >= 0) {
    const t = blocks[i].type;
    if (t === 'character') return true;
    if (t === 'parenthetical') {
      i -= 1;
      continue;
    }
    return false;
  }
  return false;
}
