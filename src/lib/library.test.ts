import { describe, expect, it } from 'vitest';
import type { Project } from '../types';
import { createProject } from './screenplay';
import { mergeLoaded } from './library';

function script(id: string, text: string, minute: number): Project {
  const now = new Date(Date.UTC(2026, 11, 24, 10, minute));
  return { ...createProject({ title: id, template: 'feature', now }), id, blocks: [{ id: 'b', type: 'action', text }] };
}
const view = (list: Project[]) => list.map((p) => `${p.title}: ${p.blocks[0].text}`).sort();
const none = () => false;

describe('mergeLoaded', () => {
  it('adopts newer versions and new scripts, and drops ones deleted elsewhere', () => {
    const start = [script('a', 'old', 1), script('gone', 'x', 1)];
    const update = mergeLoaded(start, start, [script('a', 'new', 5), script('b', 'fresh', 2)], none);
    expect(view(update.projects)).toEqual(['a: new', 'b: fresh']);
    expect(update.replaced).toEqual(['a']);
  });

  it('keeps what was typed, created or deleted while loading', () => {
    const start = [script('a', 'old', 1), script('b', 'bye', 1)];
    const now = [script('a', 'old plus typing', 3), script('c', 'created', 3)];
    const update = mergeLoaded(start, now, start, (id) => id === 'a' || id === 'c');
    expect(view(update.projects)).toEqual(['a: old plus typing', 'c: created']);
    expect(update.copies).toEqual([]);
  });

  it('keeps both versions when a newer one arrives mid-sentence', () => {
    const start = [script('a', 'old', 1)];
    const update = mergeLoaded(start, [script('a', 'typing', 9)], [script('a', 'elsewhere', 5)], () => true);
    expect(view(update.projects)).toEqual(['a (conflicted copy): elsewhere', 'a: typing']);
  });
});
