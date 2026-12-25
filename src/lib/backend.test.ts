import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProduction, type Project } from '../types';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));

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

const store = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, String(value)),
  removeItem: (key: string) => void store.delete(key),
  clear: () => store.clear(),
};

const fetchMock = vi.fn();

let backend: typeof import('./backend');

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

beforeAll(async () => {
  (globalThis as unknown as { window: unknown }).window = {
    __TAURI_INTERNALS__: {},
    addEventListener: () => undefined,
    setInterval: () => 0,
    location: { protocol: 'tauri:', hostname: 'localhost' },
  };
  (globalThis as unknown as { localStorage: unknown }).localStorage = localStorageMock;
  vi.stubGlobal('fetch', fetchMock);
  backend = await import('./backend');
});

beforeEach(() => {
  store.clear();
  invokeMock.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('Tauri app without a sync key', () => {
  it('loads local files only and never touches the network', async () => {
    const local = project('a', '2026-12-23T01:00:00.000Z', 'Local');
    invokeMock.mockResolvedValueOnce({ projects: [local], initialized: true, dataDir: '/data' });

    const snapshot = await backend.loadLibrary();

    expect(snapshot.projects.map((p) => p.id)).toEqual(['a']);
    expect(snapshot.dataDir).toBe('/data');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Tauri app with a sync key', () => {
  it('merges the cloud on load, writes newer remote scripts and tombstones to disk, and pushes local ones', async () => {
    store.set('scripto.cloud.key', 'my-secret-sync-key');
    const localOlder = project('a', '2026-12-23T01:00:00.000Z', 'local old');
    const localOnly = project('b', '2026-12-23T01:00:00.000Z', 'local only');
    const localGone = project('c', '2026-12-23T01:00:00.000Z', 'deleted elsewhere');
    const remoteNewer = project('a', '2026-12-23T02:00:00.000Z', 'remote new');
    const remoteOnly = project('d', '2026-12-23T02:00:00.000Z', 'remote only');

    invokeMock.mockResolvedValueOnce({
      projects: [localOlder, localOnly, localGone],
      initialized: true,
      dataDir: '/data',
    });
    invokeMock.mockResolvedValue(undefined);
    const cloud = {
      initialized: true,
      projects: [remoteNewer, remoteOnly],
      deleted: [{ id: 'c', deletedAt: '2026-12-23T02:30:00.000Z' }],
    };
    fetchMock.mockResolvedValueOnce(jsonResponse(cloud));
    fetchMock.mockResolvedValueOnce(jsonResponse({ ...cloud, projects: [...cloud.projects, localOnly] }));

    const snapshot = await backend.loadLibrary();

    expect(snapshot.projects.map((p) => `${p.id}:${p.title}`).sort()).toEqual([
      'a:remote new',
      'b:local only',
      'd:remote only',
    ]);
    expect(snapshot.initialized).toBe(true);
    expect(snapshot.dataDir).toContain('Cloud sync');

    expect(String(fetchMock.mock.calls[0][0])).toBe('https://scripto-app.pages.dev/api/library');
    const [url, init] = fetchMock.mock.calls[1];
    expect(String(url)).toBe('https://scripto-app.pages.dev/api/sync');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer my-secret-sync-key');
    const sent = JSON.parse(String(init.body)) as { projects: Project[]; deletions: unknown[]; initialized: boolean };
    // Only what the cloud lacks goes up.
    expect(sent.projects.map((p) => p.id)).toEqual(['b']);
    expect(sent.initialized).toBe(true);

    const saves = invokeMock.mock.calls.filter(([cmd]) => cmd === 'save_project').map(([, args]) => args.project);
    expect(saves.map((p: Project) => p.id).sort()).toEqual(['a', 'd']);
    expect((saves.find((p: Project) => p.id === 'a') as Project).title).toBe('remote new');
    const deletes = invokeMock.mock.calls.filter(([cmd]) => cmd === 'delete_project').map(([, args]) => args.id);
    expect(deletes).toEqual(['c']);
  });

  it('saves the local file first and pushes the project to the cloud', async () => {
    store.set('scripto.cloud.key', 'my-secret-sync-key');
    const p = project('a', '2026-12-23T05:00:00.000Z', 'Edited');
    invokeMock.mockResolvedValueOnce(undefined);
    fetchMock.mockResolvedValue(jsonResponse({ project: p, deletedAt: null }));

    await backend.saveProject(p);
    const pushes = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/projects'));
    await vi.waitFor(() => expect(pushes()).toHaveLength(1));

    expect(invokeMock).toHaveBeenCalledWith('save_project', { project: p });
    const [url, init] = pushes()[0];
    expect(String(url)).toBe('https://scripto-app.pages.dev/api/projects');
    expect(JSON.parse(String(init.body)).project.id).toBe('a');
  });

  it('queues a push when the network is down and flushes it later', async () => {
    store.set('scripto.cloud.key', 'my-secret-sync-key');
    const p = project('a', '2026-12-23T05:00:00.000Z', 'Offline edit');
    invokeMock.mockResolvedValueOnce(undefined);
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await backend.saveProject(p);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(store.get('scripto.cloud.queue') ?? '').toContain('Offline edit'));

    fetchMock.mockResolvedValueOnce(jsonResponse({ initialized: true, projects: [], deleted: [] }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ initialized: true, projects: [p], deleted: [] }));
    await backend.flushCloudQueue();

    const [url, init] = fetchMock.mock.calls[2];
    expect(String(url)).toContain('/api/sync');
    expect(JSON.parse(String(init.body)).projects[0].title).toBe('Offline edit');
    expect(store.get('scripto.cloud.queue')).toBeUndefined();
  });

  it('records a tombstone when deleting and pushes it to the cloud', async () => {
    store.set('scripto.cloud.key', 'my-secret-sync-key');
    invokeMock.mockResolvedValueOnce(undefined);
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'a', deleted: true, deletedAt: '2026-12-23T06:00:00.000Z' }));

    await backend.deleteProject('a');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    expect(invokeMock).toHaveBeenCalledWith('delete_project', { id: 'a' });
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://scripto-app.pages.dev/api/projects/a/delete');
    expect(store.get('scripto.cloud.tombstones')).toContain('"id":"a"');
  });
});
