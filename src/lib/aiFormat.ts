import { ELEMENT_TYPES, type ElementType } from '../types';
import { classifyDictation, type DictationContext, type DictationResult, type VoiceBlock } from './dictation';

const TYPE_ALIASES: Record<string, ElementType> = {
  scene_heading: 'scene_heading',
  'scene heading': 'scene_heading',
  slugline: 'scene_heading',
  action: 'action',
  character: 'character',
  cue: 'character',
  dialogue: 'dialogue',
  parenthetical: 'parenthetical',
  paren: 'parenthetical',
  transition: 'transition',
  shot: 'shot',
  general: 'general',
  'general text': 'general',
  note: 'general',
  text: 'general',
};

function normalizeType(raw: unknown): ElementType | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase().replace(/-/g, '_');
  if ((ELEMENT_TYPES as string[]).includes(key)) return key as ElementType;
  return TYPE_ALIASES[key] ?? TYPE_ALIASES[key.replace(/_/g, ' ')] ?? null;
}

function stripOuterQuotes(text: string): string {
  let t = text.trim();
  for (const [open, close] of [
    ['"', '"'],
    ['“', '”'],
    ['‘', '’'],
  ] as const) {
    if (t.length >= 2 && t.startsWith(open) && t.endsWith(close)) t = t.slice(1, -1).trim();
  }
  return t;
}

function cap(text: string): string {
  const t = text.trim();
  if (!t) return t;
  const first = t[0];
  return first === first.toLowerCase() && first !== first.toUpperCase() ? first.toUpperCase() + t.slice(1) : t;
}

function finishSentence(text: string): string {
  const t = text.trim();
  if (!t) return t;
  if (/[.!?…]["'”’)]?$/.test(t) || /[:;,-]$/.test(t)) return t;
  return `${t}.`;
}

function cleanBlock(type: ElementType, raw: string): string {
  let text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  switch (type) {
    case 'scene_heading':
      text = text.replace(/^[\s,:\-–—]+/, '').replace(/[.]+$/, '').toUpperCase();
      return text;
    case 'character':
      return stripOuterQuotes(text)
        .replace(/\s*\(CONT'D\)\s*$/i, '')
        .replace(/[.:;,]+$/g, '')
        .trim()
        .toUpperCase();
    case 'parenthetical': {
      const inner = stripOuterQuotes(text.replace(/^\((.*)\)$/s, '$1')).trim();
      return inner ? `(${inner.replace(/[.]+$/, '')})` : '';
    }
    case 'transition': {
      let t = stripOuterQuotes(text).toUpperCase().replace(/[.]+$/, '');
      if (/\bTO$/.test(t)) return `${t}:`;
      if (/^FADE\b/.test(t) || t === 'CUT TO BLACK') return `${t}.`;
      return `${t}:`;
    }
    case 'shot':
      return finishSentence(text.toUpperCase().replace(/[.]+$/, ''));
    case 'dialogue':
      return finishSentence(cap(stripOuterQuotes(text).replace(/^[,;:\-–—]\s*/, '').replace(/[,;]\s*$/, '')));
    case 'action':
      return finishSentence(cap(stripOuterQuotes(text)));
    case 'general':
    default:
      return text;
  }
}

function pendingFromBlocks(blocks: VoiceBlock[], ctx: DictationContext): boolean {
  if (!blocks.length) return ctx.pendingCue;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const t = blocks[i].type;
    if (t === 'character') return true;
    if (t === 'parenthetical') continue;
    return false;
  }
  // Only parentheticals were returned: keep whatever was open before.
  return ctx.pendingCue;
}

/**
 * Parse the JSON returned by the AI context formatter. Returns null when the
 * answer can't be trusted so the caller can fall back to the local formatter.
 */
export function parseAiClassification(content: string, ctx: DictationContext): DictationResult | null {
  let text = content.trim();
  // Models sometimes wrap JSON in a markdown fence or add a sentence before it.
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first < 0 || last <= first) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(first, last + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as { blocks?: unknown; pendingCue?: unknown };
  if (!Array.isArray(record.blocks)) return null;

  const blocks: VoiceBlock[] = [];
  for (const item of record.blocks) {
    if (typeof item !== 'object' || item === null) continue;
    const raw = item as { type?: unknown; text?: unknown };
    const type = normalizeType(raw.type);
    if (!type || typeof raw.text !== 'string') continue;
    const text = cleanBlock(type, raw.text);
    if (text) blocks.push({ type, text });
  }
  if (!blocks.length) return null;

  const pendingCue =
    typeof record.pendingCue === 'boolean' ? record.pendingCue : pendingFromBlocks(blocks, ctx);
  return { blocks, pendingCue };
}

/** Local, offline formatter used when AI is off or unavailable. */
export function localClassification(text: string, ctx: DictationContext): DictationResult {
  return classifyDictation(text, ctx);
}
