import type { Block } from '../types';

export interface Match {
  id: string;
  start: number;
  end: number;
}

export interface FindOptions {
  matchCase: boolean;
  wholeWord: boolean;
}

const WORD = /[\p{L}\p{M}\p{N}_]/u;

export function findMatches(blocks: Block[], query: string, options: FindOptions): Match[] {
  if (!query) return [];
  const literal = query.replace(/[.*+?^${}()|[\]\\/-]/g, (c) => (c === '-' ? c : `\\${c}`));
  const pattern = new RegExp(literal, options.matchCase ? 'gu' : 'giu');
  const matches: Match[] = [];
  for (const { id, text } of blocks) {
    for (const found of text.matchAll(pattern)) {
      const start = found.index;
      const end = start + found[0].length;
      // Checked by hand: older macOS webviews cannot parse lookbehind.
      if (options.wholeWord && (WORD.test(text[start - 1] ?? '') || WORD.test(text[end] ?? ''))) continue;
      matches.push({ id, start, end });
    }
  }
  return matches;
}

/** MARA → NINA, Mara → Nina: a word written in capitals stays in capitals. */
function inSameCase(replacement: string, original: string): string {
  const shouted = /\p{Lu}.*\p{Lu}/u.test(original) && !/\p{Ll}/u.test(original);
  return shouted ? replacement.toUpperCase() : replacement;
}

export function replaceMatches(blocks: Block[], matches: Match[], replacement: string): Block[] {
  const byBlock = new Map<string, Match[]>();
  for (const match of matches) byBlock.set(match.id, [...(byBlock.get(match.id) ?? []), match]);
  return blocks.map((block) => {
    const own = byBlock.get(block.id);
    if (!own) return block;
    let text = '';
    let from = 0;
    for (const { start, end } of own) {
      text += block.text.slice(from, start) + inSameCase(replacement, block.text.slice(start, end));
      from = end;
    }
    return { ...block, text: text + block.text.slice(from) };
  });
}
