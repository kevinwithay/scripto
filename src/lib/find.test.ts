import { describe, expect, it } from 'vitest';
import type { Block, ElementType } from '../types';
import { findMatches, replaceMatches } from './find';

const script = (...rows: [ElementType, string][]): Block[] =>
  rows.map(([type, text], i) => ({ id: `b${i}`, type, text }));
const loose = { matchCase: false, wholeWord: false };
const word = { matchCase: false, wholeWord: true };

describe('find and replace', () => {
  const blocks = script(['character', 'MARA (V.O.)'], ['dialogue', 'Mara? Tamara calls me mara.'], ['action', 'Rain.']);

  it('finds across blocks, optionally whole words or exact case', () => {
    expect(findMatches(blocks, 'mara', loose)).toHaveLength(4);
    expect(findMatches(blocks, 'mara', word)).toHaveLength(3);
    expect(findMatches(blocks, 'Mara', { ...word, matchCase: true })).toEqual([{ id: 'b1', start: 0, end: 4 }]);
    expect(findMatches(blocks, '', loose)).toEqual([]);
  });

  it('renames a character and keeps capitals', () => {
    const next = replaceMatches(blocks, findMatches(blocks, 'mara', word), 'Nina');
    expect(next.map((b) => b.text)).toEqual(['NINA (V.O.)', 'Nina? Tamara calls me Nina.', 'Rain.']);
    expect(next[2]).toBe(blocks[2]);
  });

  it('treats punctuation literally and handles other scripts', () => {
    const odd = script(['action', 'Cost: $5 (five). a-b [x] 1/2'], ['dialogue', '陈伟，你好。陈伟走了。']);
    for (const q of ['$5 (five).', 'a-b', '[x]', '1/2']) expect(findMatches(odd, q, loose)).toHaveLength(1);
    expect(replaceMatches(odd, findMatches(odd, '陈伟', loose), '$& 林')[1].text).toBe('$& 林，你好。$& 林走了。');
    expect(findMatches(script(['action', 'Élan élan']), 'élan', word)).toHaveLength(2);
  });
});
