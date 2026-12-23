import type { Block } from '../types';
import { parseHeading, rosterName } from './screenplay';

/**
 * Completions for character cues and scene headings, drawn from what is already
 * in the script. Each suggestion is the full replacement text for the block.
 */
const MAX_SUGGESTIONS = 5;
const TIMES = ['DAY', 'NIGHT', 'CONTINUOUS', 'LATER', 'MORNING', 'EVENING', 'DAWN', 'DUSK'];
const CUE_EXTENSIONS = ['(V.O.)', '(O.S.)', '(O.C.)'];
const HEADING_PREFIX =
  /^((?:INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?)\s+)(.*)$/;

/** Other blocks of the same type, nearest preceding first, then the ones after. */
function neighbours(blocks: Block[], index: number): string[] {
  const { type } = blocks[index];
  return [...blocks.slice(0, index).reverse(), ...blocks.slice(index + 1)]
    .filter((b) => b.type === type && b.text.trim())
    .map((b) => b.text);
}

function completions(candidates: string[], typed: string): string[] {
  return [...new Set(candidates)].filter((c) => c.startsWith(typed) && c !== typed.trim());
}

export function suggestFor(blocks: Block[], id: string): string[] {
  const index = blocks.findIndex((b) => b.id === id);
  if (index < 0) return [];
  const { type } = blocks[index];
  const typed = blocks[index].text.toUpperCase().trimStart();
  if (!typed || typed.includes('\n')) return [];

  if (type === 'character') {
    const extension = typed.match(/^(.*\S)\s*(\([^)]*)$/);
    if (extension) {
      return completions(CUE_EXTENSIONS, extension[2]).map((e) => `${extension[1]} ${e}`);
    }
    return completions(neighbours(blocks, index).map(rosterName), typed).slice(0, MAX_SUGGESTIONS);
  }

  if (type === 'scene_heading') {
    const match = typed.match(HEADING_PREFIX);
    if (!match) return [];
    const [, prefix, rest] = match;
    const headings = neighbours(blocks, index).map(parseHeading);
    const places = completions(headings.map((h) => h.location).filter(Boolean), rest);
    const dash = rest.match(/^(.*\S\s+[-–—]\s+)([^-–—]*)$/);
    const times = dash
      ? completions([...headings.map((h) => h.time).filter(Boolean), ...TIMES], dash[2]).map((t) => dash[1] + t)
      : [];
    // A finished time of day ("- DAY") needs no further help.
    if (dash && TIMES.includes(dash[2].trim())) return [];
    return [...new Set([...places, ...times])].slice(0, MAX_SUGGESTIONS).map((s) => prefix + s);
  }

  return [];
}
