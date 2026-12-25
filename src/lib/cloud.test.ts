import { describe, expect, it } from 'vitest';
import { createEmptyProduction, type Project } from '../types';
import { mergeLibraries, msOf, type CloudSnapshot } from './cloud';

function project(id: string, updatedAt: string, title = id): Project {
  return {
    id,
    title,
    template: 'feature',
    accent: '#e95932',
    logline: '',
    titlePage: { author: '', credit: '', basedOn: '', draftDate: '', contact: '' },
    includeTitlePage: true,
    blocks: [{ id: `b-${id}`, type: 'action', text: title }],
    sceneMeta: {},
    shots: [],
    production: createEmptyProduction(),
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt,
    schemaVersion: 1,
  };
}

function snapshot(partial: Partial<CloudSnapshot> = {}): CloudSnapshot {
  return { initialized: true, projects: [], deleted: [], ...partial };
}

describe('mergeLibraries', () => {
  it('keeps the newer copy of a script whether it lives locally or remotely', () => {
    const localOlder = project('a', '2026-12-23T01:00:00.000Z', 'local old');
    const remoteNewer = project('a', '2026-12-23T02:00:00.000Z', 'remote new');
    const localNewer = project('b', '2026-12-23T03:00:00.000Z', 'local new');
    const remoteOlder = project('b', '2026-12-23T02:00:00.000Z', 'remote old');

    const merged = mergeLibraries([localOlder, localNewer], [], snapshot({ projects: [remoteNewer, remoteOlder] }));

    expect(merged.projects.map((p) => `${p.id}:${p.title}`).sort()).toEqual(['a:remote new', 'b:local new']);
    expect(merged.removedIds).toEqual([]);
  });

  it('unions scripts that only exist on one side', () => {
    const merged = mergeLibraries(
      [project('local-only', '2026-12-23T01:00:00.000Z')],
      [],
      snapshot({ projects: [project('remote-only', '2026-12-23T01:00:00.000Z')] }),
    );
    expect(merged.projects.map((p) => p.id).sort()).toEqual(['local-only', 'remote-only']);
  });

  it('lets a tombstone hide an older copy and reports the id as removed', () => {
    const merged = mergeLibraries(
      [project('a', '2026-12-23T01:00:00.000Z')],
      [],
      snapshot({ deleted: [{ id: 'a', deletedAt: '2026-12-23T02:00:00.000Z' }] }),
    );
    expect(merged.projects).toEqual([]);
    expect(merged.removedIds).toEqual(['a']);
  });

  it('keeps a local delete newer than a remote copy', () => {
    const merged = mergeLibraries(
      [],
      [{ id: 'a', deletedAt: '2026-12-23T03:00:00.000Z' }],
      snapshot({ projects: [project('a', '2026-12-23T02:00:00.000Z')] }),
    );
    expect(merged.projects).toEqual([]);
    expect(merged.removedIds).toEqual(['a']);
  });

  it('resurrects a script edited after the delete', () => {
    const merged = mergeLibraries(
      [project('a', '2026-12-23T04:00:00.000Z', 'edited again')],
      [],
      snapshot({ deleted: [{ id: 'a', deletedAt: '2026-12-23T03:00:00.000Z' }] }),
    );
    expect(merged.projects.map((p) => p.title)).toEqual(['edited again']);
    expect(merged.removedIds).toEqual([]);
  });

  it('keeps the newest tombstone per id across both sides', () => {
    const merged = mergeLibraries(
      [],
      [{ id: 'a', deletedAt: '2026-12-23T01:00:00.000Z' }],
      snapshot({ deleted: [{ id: 'a', deletedAt: '2026-12-23T05:00:00.000Z' }] }),
    );
    expect(merged.tombstones).toEqual([{ id: 'a', deletedAt: '2026-12-23T05:00:00.000Z' }]);
  });
});

describe('msOf', () => {
  it('parses ISO timestamps and treats garbage as zero', () => {
    expect(msOf('2026-12-23T00:00:00.000Z')).toBe(Date.parse('2026-12-23T00:00:00.000Z'));
    expect(msOf('not a date')).toBe(0);
    expect(msOf(undefined)).toBe(0);
  });
});
