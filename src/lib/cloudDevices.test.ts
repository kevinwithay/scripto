// @ts-expect-error Node built-in; the app itself has no Node types
import { readFileSync } from 'node:fs';
// @ts-expect-error Node built-in
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProduction, type Project } from '../types';
// The deployed sync API, run here against an in-memory copy of its schema.
// @ts-expect-error plain JavaScript without types
import { onRequest } from '../../functions/api/[[path]].js';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8'));
  type Value = string | number | null;
  const prepare = (sql: string) => {
    let args: Value[] = [];
    const statement = {
      bind: (...values: Value[]) => ((args = values), statement),
      run: async () => ({ results: db.prepare(sql).all(...args) }),
      first: async () => db.prepare(sql).get(...args) ?? null,
    };
    return statement;
  };
  return {
    prepare,
    batch: async (list: ReturnType<typeof prepare>[]) => Promise.all(list.map((s) => s.run())),
  };
}

type Backend = typeof import('./backend');
interface Device {
  backend: Backend;
  store: Map<string, string>;
  quota: number;
  copies: Project[];
}

let env: { DB: ReturnType<typeof fakeD1> };
let online = true;
let bodies: number[] = [];
let current: Device;

/** Each device has its own module state and browser storage. */
async function device(): Promise<Device> {
  vi.resetModules();
  const made: Device = { backend: undefined as unknown as Backend, store: new Map(), quota: Infinity, copies: [] };
  made.store.set('scripto.cloud.key', 'shared-sync-key');
  current = made;
  made.backend = await import('./backend');
  made.backend.onConflictCopy((copy) => made.copies.push(copy));
  return made;
}

async function on<T>(which: Device, work: (backend: Backend) => Promise<T>): Promise<T> {
  current = which;
  return work(which.backend);
}

function script(text: string, updatedAt: string, id = 'script-1'): Project {
  return {
    id,
    title: 'Ferry',
    template: 'feature',
    accent: '#e95932',
    logline: '',
    titlePage: { author: '', credit: '', basedOn: '', draftDate: '', contact: '' },
    includeTitlePage: true,
    blocks: [{ id: 'b1', type: 'action', text }],
    sceneMeta: {},
    shots: [],
    production: createEmptyProduction(),
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt,
    schemaVersion: 1,
  };
}

const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 10, minute)).toISOString();
const texts = (projects: Project[]) => projects.map((p) => `${p.title}: ${p.blocks[0].text}`).sort();
const library = (which: Device) => on(which, async (b) => texts((await b.loadLibrary()).projects));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(at(0)) });
  env = { DB: fakeD1() };
  online = true;
  bodies = [];
  vi.stubGlobal('window', {
    addEventListener: () => undefined,
    setInterval: () => 0,
    location: { protocol: 'https:', hostname: 'scripto.test' },
  });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => current.store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > current.quota) throw new DOMException('full', 'QuotaExceededError');
      current.store.set(key, value);
    },
    removeItem: (key: string) => void current.store.delete(key),
  });
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (!online) throw new TypeError('Failed to fetch');
    bodies.push(String(init.body ?? '').length);
    return onRequest({ request: new Request(`https://scripto.test${path}`, init), env });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('two devices sharing a sync key', () => {
  async function sharedScript(): Promise<[Device, Device]> {
    const a = await device();
    await on(a, (b) => b.saveProject(script('first draft', at(1))));
    const b = await device();
    expect(await library(b)).toEqual(['Ferry: first draft']);
    return [a, b];
  }

  it('passes ordinary edits back and forth without copies', async () => {
    const [a, b] = await sharedScript();
    await on(b, (x) => x.saveProject(script('from B', at(5))));
    expect(await library(a)).toEqual(['Ferry: from B']);
    vi.setSystemTime(Date.parse(at(9)));
    await on(a, (x) => x.saveProject(script('from A', at(9))));
    expect(await library(b)).toEqual(['Ferry: from A']);
    expect([...a.copies, ...b.copies]).toEqual([]);
  });

  it('keeps the other version when a stale open copy is typed into', async () => {
    const [a, b] = await sharedScript();
    await on(b, (x) => x.saveProject(script('an hour of work on B', at(30))));
    vi.setSystemTime(Date.parse(at(40)));
    await on(a, (x) => x.saveProject(script('one word on A', at(40))));

    expect(a.copies).toHaveLength(1);
    await on(a, (x) => x.flushCloudQueue());
    const both = ['Ferry (conflicted copy): an hour of work on B', 'Ferry: one word on A'];
    expect(await library(a)).toEqual(both);
    expect(await library(b)).toEqual(both);

    await on(a, (x) => x.saveProject(script('more on A', at(41))));
    expect(a.copies).toHaveLength(1);
  });

  it('keeps offline edits that lose to a newer version', async () => {
    const [a, b] = await sharedScript();
    online = false;
    await on(a, (x) => x.saveProject(script('written on the train', at(10))));
    online = true;
    await on(b, (x) => x.saveProject(script('from B', at(20))));
    expect(await library(a)).toEqual(['Ferry (conflicted copy): written on the train', 'Ferry: from B']);
    expect(await library(a)).toHaveLength(2);
    expect(await library(b)).toHaveLength(2);
  });

  it('keeps offline edits to a script deleted elsewhere', async () => {
    const [a, b] = await sharedScript();
    online = false;
    await on(a, (x) => x.saveProject(script('written on the train', at(10))));
    online = true;
    vi.setSystemTime(Date.parse(at(20)));
    await on(b, (x) => x.deleteProject('script-1'));
    expect(await library(a)).toEqual(['Ferry (conflicted copy): written on the train']);
  });

  it('still deletes everywhere when nobody else edited', async () => {
    const [a, b] = await sharedScript();
    vi.setSystemTime(Date.parse(at(20)));
    await on(b, (x) => x.deleteProject('script-1'));
    expect(await library(a)).toEqual([]);
    expect(await library(b)).toEqual([]);
  });

  it('does not lose typing when another device has a fast clock', async () => {
    const [a, b] = await sharedScript();
    await on(b, (x) => x.saveProject(script('from the future', at(59))));
    vi.setSystemTime(Date.parse(at(12)));
    await on(a, (x) => x.saveProject(script('typing 1', at(12))));
    await on(a, (x) => x.saveProject(script('typing 2', at(13))));
    await on(a, (x) => x.flushCloudQueue());
    expect(a.copies).toHaveLength(1);
    expect(await library(b)).toEqual(['Ferry (conflicted copy): from the future', 'Ferry: typing 2']);
  });
});

describe('large libraries', () => {
  it('uploads more than the API accepts in one request', async () => {
    const a = await device();
    online = false;
    for (let i = 0; i < 9; i += 1) {
      await on(a, (b) => b.saveProject(script('x'.repeat(400_000), at(i), `script-${i}`)));
    }
    online = true;
    await library(a);
    expect(Math.max(...bodies)).toBeLessThan(2_500_000);
    expect(await library(await device())).toHaveLength(9);
  });

  it('reports a full browser instead of pretending to save', async () => {
    const a = await device();
    a.store.delete('scripto.cloud.key');
    a.quota = 100;
    await expect(on(a, (b) => b.saveProject(script('text', at(1))))).rejects.toThrow(/storage is full/);
  });
});
