import { describe, expect, it } from 'vitest';
import type { Block, ElementType } from '../types';
import { suggestFor } from './suggest';

const script = (...rows: [ElementType, string][]): Block[] =>
  rows.map(([type, text], i) => ({ id: String(i), type, text }));

describe('character suggestions', () => {
  const blocks = (typed: string) =>
    script(['character', 'Mara'], ['character', 'MARCUS (V.O.)'], ['character', 'DANIEL'], ['character', typed], ['character', 'MARGOT']);

  it('matches existing names, nearest first, without extensions', () => {
    expect(suggestFor(blocks('mar'), '3')).toEqual(['MARCUS', 'MARA', 'MARGOT']);
  });
  it('stays quiet for empty, complete and unknown names', () => {
    expect(suggestFor(blocks(''), '3')).toEqual([]);
    expect(suggestFor(blocks('DANIEL'), '3')).toEqual([]);
    expect(suggestFor(blocks('ZED'), '3')).toEqual([]);
  });
  it('completes cue extensions', () => {
    expect(suggestFor(blocks('mara (v'), '3')).toEqual(['MARA (V.O.)']);
  });
});

describe('scene heading suggestions', () => {
  const blocks = (typed: string) =>
    script(['scene_heading', 'INT. KITCHEN - NIGHT'], ['scene_heading', 'EXT. KIOSK - DAY'], ['action', 'KITE'], ['scene_heading', typed]);

  it('offers known locations and keeps the typed prefix', () => {
    expect(suggestFor(blocks('int. ki'), '3')).toEqual(['INT. KIOSK', 'INT. KITCHEN']);
    expect(suggestFor(blocks('int./ext. kit'), '3')).toEqual(['INT./EXT. KITCHEN']);
  });
  it('offers times after the dash, then stops', () => {
    expect(suggestFor(blocks('INT. ATTIC - D'), '3')).toEqual(['INT. ATTIC - DAY', 'INT. ATTIC - DAWN', 'INT. ATTIC - DUSK']);
    expect(suggestFor(blocks('INT. ATTIC - DAY'), '3')).toEqual([]);
  });
  it('ignores other elements and unprefixed headings', () => {
    expect(suggestFor(blocks('INT. KI'), '2')).toEqual([]);
    expect(suggestFor(blocks('KI'), '3')).toEqual([]);
  });
});
