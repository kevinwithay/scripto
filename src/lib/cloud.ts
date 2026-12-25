import type { Project } from '../types';
import { normalizeProject } from './screenplay';

/**
 * Cloud autosave for Scripto.
 *
 * The writer picks a private sync key. The same key on scripto-app.pages.dev,
 * on another browser, or in the installed app points at the same workspace
 * (the server derives the workspace id from the key's SHA-256 and never stores
 * the key itself). The key lives in localStorage: in the browser it belongs to
 * this site's origin, and in the installed app it belongs to the app webview.
 */

/** Production home of the web app and the sync API. */
export const CLOUD_ORIGIN = 'https://scripto-app.pages.dev';

const KEY_STORAGE = 'scripto.cloud.key';
const QUEUE_STORAGE = 'scripto.cloud.queue';
const TOMB_STORAGE = 'scripto.cloud.tombstones';
const BASE_STORAGE = 'scripto.cloud.base';
const BROWSER_PROJECTS_KEY = 'scripto.dev.projects';
const BROWSER_INIT_KEY = 'scripto.dev.initialized';
const REQUEST_TIMEOUT_MS = 12000;
const PUSH_TIMEOUT_MS = 8000;
/** The API refuses bodies over 2.5 MB, so larger libraries go up in parts. */
const MAX_UPLOAD_CHARS = 1_500_000;

export interface CloudTombstone {
  id: string;
  deletedAt: string;
}

export interface CloudSnapshot {
  initialized: boolean;
  projects: Project[];
  deleted: CloudTombstone[];
}

export interface CloudSyncPayload {
  projects?: Project[];
  deletions?: CloudTombstone[];
  initialized?: boolean;
}

export class CloudError extends Error {
  status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = 'CloudError';
    this.status = status;
  }
}

/** Network failures, timeouts, rate limits and server errors are worth retrying. */
export function isTransientCloudError(error: unknown): boolean {
  if (!(error instanceof CloudError)) return true;
  return error.status === 0 || error.status === 429 || error.status >= 500;
}

export function msOf(value: unknown): number {
  if (typeof value !== 'string') return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function hasTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function storageGet(name: string): string | null {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}

function storageSet(name: string, value: string): boolean {
  try {
    localStorage.setItem(name, value);
    return true;
  } catch {
    // Storage can be unavailable (private mode, quota); callers degrade accordingly.
    return false;
  }
}

function storageRemove(name: string): void {
  try {
    localStorage.removeItem(name);
  } catch {
    // ignore
  }
}

/* ------------------------------------------------------------------ */
/* Sync key                                                             */
/* ------------------------------------------------------------------ */

export function getCloudKey(): string {
  return (storageGet(KEY_STORAGE) || '').trim();
}

export function isValidCloudKey(key: string): boolean {
  const trimmed = key.trim();
  return trimmed.length >= 8 && trimmed.length <= 200;
}

/**
 * Save or clear the sync key. Switching to a different key starts a fresh
 * workspace queue so pending work from the old key is never pushed elsewhere.
 */
export function setCloudKey(key: string): void {
  const next = key.trim();
  const previous = getCloudKey();
  if (next) storageSet(KEY_STORAGE, next);
  else storageRemove(KEY_STORAGE);
  if (previous !== next) {
    writeQueue(emptyQueue());
    writeTombstones([]);
    storageRemove(BASE_STORAGE);
  }
}

/** The API base: same origin on the deployed site, the production URL in the app and on localhost. */
export function cloudBase(): string {
  if (hasTauriRuntime()) return CLOUD_ORIGIN;
  if (typeof window === 'undefined') return CLOUD_ORIGIN;
  const { protocol, hostname } = window.location;
  if ((protocol !== 'https:' && protocol !== 'http:') || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    return CLOUD_ORIGIN;
  }
  return '';
}

export function cloudLabel(): string {
  return `Cloud sync · ${CLOUD_ORIGIN.replace(/^https:\/\//, '')}`;
}

/* ------------------------------------------------------------------ */
/* Browser cache + tombstones                                           */
/* ------------------------------------------------------------------ */

function coerceProjects(raw: unknown): Project[] {
  if (!Array.isArray(raw)) return [];
  const projects: Project[] = [];
  for (const item of raw) {
    try {
      projects.push(normalizeProject(item, { newId: false }));
    } catch {
      // Skip anything malformed rather than losing the whole library.
    }
  }
  return projects;
}

export function readBrowserProjects(): Project[] {
  const raw = storageGet(BROWSER_PROJECTS_KEY);
  if (!raw) return [];
  try {
    return coerceProjects(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** Throws when the browser refuses, so a script is never reported as saved when it is not. */
export function writeBrowserProjects(projects: Project[]): void {
  if (!storageSet(BROWSER_PROJECTS_KEY, JSON.stringify(projects))) {
    throw new Error('This browser’s storage is full or blocked. Export a backup, then free some space.');
  }
}

export function readBrowserInitialized(): boolean {
  return storageGet(BROWSER_INIT_KEY) === '1';
}

export function writeBrowserInitialized(value: boolean): void {
  if (value) storageSet(BROWSER_INIT_KEY, '1');
  else storageRemove(BROWSER_INIT_KEY);
}

export function readTombstones(): CloudTombstone[] {
  const raw = storageGet(TOMB_STORAGE);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: CloudTombstone[] = [];
    for (const item of parsed) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        if (typeof rec.id === 'string' && typeof rec.deletedAt === 'string') {
          out.push({ id: rec.id, deletedAt: rec.deletedAt });
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function writeTombstones(list: CloudTombstone[]): void {
  storageSet(TOMB_STORAGE, JSON.stringify(list));
}

export function recordTombstone(id: string, deletedAt: string): void {
  const map = new Map<string, string>();
  for (const item of readTombstones()) map.set(item.id, item.deletedAt);
  const previous = map.get(id);
  if (!previous || msOf(deletedAt) >= msOf(previous)) map.set(id, deletedAt);
  writeTombstones(Array.from(map, ([itemId, when]) => ({ id: itemId, deletedAt: when })));
}

/* ------------------------------------------------------------------ */
/* Conflicts                                                            */
/* ------------------------------------------------------------------ */

/** Per script: the `updatedAt` this device and the cloud last agreed on. */
export function readBase(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(storageGet(BASE_STORAGE) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function setBase(projects: Project[], replace = false): void {
  const base = replace ? {} : readBase();
  for (const project of projects) base[project.id] = project.updatedAt;
  storageSet(BASE_STORAGE, JSON.stringify(base));
}

export function sameScript(a: Project, b: Project): boolean {
  const content = (p: Project) =>
    JSON.stringify([p.title, p.logline, p.titlePage, p.includeTitlePage, p.blocks, p.sceneMeta, p.shots, p.production]);
  return content(a) === content(b);
}

/** Keeps the version that would otherwise be overwritten. The id is stable, so repeats do not pile up. */
export function conflictCopy(loser: Project): Project {
  return {
    ...loser,
    id: `${loser.id.slice(0, 70)}-c${msOf(loser.updatedAt).toString(36)}`,
    title: `${loser.title} (conflicted copy)`,
  };
}

/**
 * Copies of versions about to lose a merge although the winner never saw them:
 * both sides changed since they last agreed, or a script was deleted elsewhere
 * while this device still had unsent edits.
 */
export function findConflicts(
  localProjects: Project[],
  snapshot: CloudSnapshot,
  base: Record<string, string>,
): Project[] {
  const remoteById = new Map(snapshot.projects.map((p) => [p.id, p]));
  const deletedById = new Map(snapshot.deleted.map((t) => [t.id, t.deletedAt]));
  const copies: Project[] = [];
  for (const local of localProjects) {
    const agreed = msOf(base[local.id]);
    if (!agreed || msOf(local.updatedAt) === agreed) continue;
    const remote = remoteById.get(local.id);
    if (remote) {
      if (msOf(remote.updatedAt) === agreed || sameScript(local, remote)) continue;
      copies.push(conflictCopy(msOf(local.updatedAt) > msOf(remote.updatedAt) ? remote : local));
    } else if (msOf(deletedById.get(local.id)) >= msOf(local.updatedAt)) {
      copies.push(conflictCopy(local));
    }
  }
  return copies;
}

/* ------------------------------------------------------------------ */
/* Offline queue                                                        */
/* ------------------------------------------------------------------ */

interface CloudQueue {
  saves: Project[];
  deletes: CloudTombstone[];
  initialized: boolean;
}

function emptyQueue(): CloudQueue {
  return { saves: [], deletes: [], initialized: false };
}

function readQueue(): CloudQueue {
  const raw = storageGet(QUEUE_STORAGE);
  if (!raw) return emptyQueue();
  try {
    const parsed = JSON.parse(raw) as Partial<CloudQueue>;
    const saves = Array.isArray(parsed.saves)
      ? parsed.saves.flatMap((item) => {
          try {
            return [normalizeProject(item, { newId: false })];
          } catch {
            return [];
          }
        })
      : [];
    const deletes = Array.isArray(parsed.deletes)
      ? parsed.deletes.filter(
          (item): item is CloudTombstone =>
            Boolean(item) && typeof item === 'object' && typeof (item as CloudTombstone).id === 'string' && typeof (item as CloudTombstone).deletedAt === 'string',
        )
      : [];
    return { saves, deletes, initialized: parsed.initialized === true };
  } catch {
    return emptyQueue();
  }
}

function writeQueue(queue: CloudQueue): void {
  if (!queue.saves.length && !queue.deletes.length && !queue.initialized) {
    storageRemove(QUEUE_STORAGE);
    return;
  }
  storageSet(QUEUE_STORAGE, JSON.stringify(queue));
}

export function pendingCloudChanges(): number {
  const queue = readQueue();
  return queue.saves.length + queue.deletes.length + (queue.initialized ? 1 : 0);
}

export function enqueueCloudSave(project: Project): void {
  const queue = readQueue();
  queue.saves = queue.saves.filter((item) => item.id !== project.id);
  queue.saves.push(project);
  queue.deletes = queue.deletes.filter((item) => item.id !== project.id);
  writeQueue(queue);
}

export function enqueueCloudDelete(id: string, deletedAt: string): void {
  const queue = readQueue();
  queue.saves = queue.saves.filter((item) => item.id !== id);
  queue.deletes = queue.deletes.filter((item) => item.id !== id);
  queue.deletes.push({ id, deletedAt });
  writeQueue(queue);
}

export function enqueueCloudInitialized(): void {
  const queue = readQueue();
  queue.initialized = true;
  writeQueue(queue);
}

export function clearCloudQueue(): void {
  writeQueue(emptyQueue());
}

/* ------------------------------------------------------------------ */
/* Merge (last write wins)                                              */
/* ------------------------------------------------------------------ */

export interface MergedLibrary {
  projects: Project[];
  /** Ids that exist locally but are beaten by a newer tombstone. */
  removedIds: string[];
  tombstones: CloudTombstone[];
}

export function mergeLibraries(
  localProjects: Project[],
  localTombstones: CloudTombstone[],
  snapshot: CloudSnapshot,
): MergedLibrary {
  const tombMap = new Map<string, string>();
  for (const item of [...localTombstones, ...snapshot.deleted]) {
    const previous = tombMap.get(item.id);
    if (!previous || msOf(item.deletedAt) > msOf(previous)) tombMap.set(item.id, item.deletedAt);
  }

  const byId = new Map<string, Project>();
  for (const project of snapshot.projects) byId.set(project.id, project);
  for (const project of localProjects) {
    const remote = byId.get(project.id);
    if (!remote || msOf(project.updatedAt) > msOf(remote.updatedAt)) byId.set(project.id, project);
  }

  const projects: Project[] = [];
  const removedIds: string[] = [];
  for (const project of byId.values()) {
    const deletedAt = tombMap.get(project.id);
    if (deletedAt && msOf(deletedAt) >= msOf(project.updatedAt)) {
      removedIds.push(project.id);
      continue;
    }
    projects.push(project);
  }

  const tombstones = Array.from(tombMap, ([id, deletedAt]) => ({ id, deletedAt }));
  return { projects, removedIds, tombstones };
}

/* ------------------------------------------------------------------ */
/* HTTP client                                                          */
/* ------------------------------------------------------------------ */

async function request<T>(path: string, key: string, init: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${cloudBase()}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
    });
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const message =
        payload && typeof payload === 'object' && typeof (payload as { error?: unknown }).error === 'string'
          ? (payload as { error: string }).error
          : `Cloud sync replied ${response.status}.`;
      throw new CloudError(message, response.status);
    }
    return payload as T;
  } catch (error) {
    if (error instanceof CloudError) throw error;
    const aborted = error instanceof DOMException && error.name === 'AbortError';
    throw new CloudError(aborted ? 'Cloud sync timed out.' : 'Couldn’t reach cloud sync.', 0);
  } finally {
    clearTimeout(timer);
  }
}

function parseSnapshot(raw: unknown): CloudSnapshot {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const projects = coerceProjects(rec.projects);
  const deleted: CloudTombstone[] = [];
  if (Array.isArray(rec.deleted)) {
    for (const item of rec.deleted) {
      if (item && typeof item === 'object') {
        const tomb = item as Record<string, unknown>;
        if (typeof tomb.id === 'string' && typeof tomb.deletedAt === 'string') {
          deleted.push({ id: tomb.id, deletedAt: tomb.deletedAt });
        }
      }
    }
  }
  return { initialized: rec.initialized === true, projects, deleted };
}

export async function cloudVerifyKey(key: string): Promise<void> {
  await request<unknown>('/api/library', key, { method: 'GET' }, PUSH_TIMEOUT_MS);
}

export async function cloudReadLibrary(key: string): Promise<CloudSnapshot> {
  return parseSnapshot(await request<unknown>('/api/library', key, { method: 'GET' }));
}

/** Group scripts so each request stays under the API's size limit. */
export function uploadBatches(projects: Project[], maxChars = MAX_UPLOAD_CHARS): Project[][] {
  const batches: Project[][] = [[]];
  let size = 0;
  for (const project of projects) {
    const length = JSON.stringify(project).length;
    if (size && size + length > maxChars) {
      batches.push([]);
      size = 0;
    }
    batches[batches.length - 1].push(project);
    size += length;
  }
  return batches;
}

export async function cloudSyncLibrary(key: string, payload: CloudSyncPayload): Promise<CloudSnapshot> {
  let raw: unknown = null;
  for (const [i, projects] of uploadBatches(payload.projects ?? []).entries()) {
    const body = i === 0 ? { ...payload, projects } : { projects };
    raw = await request<unknown>('/api/sync', key, { method: 'POST', body: JSON.stringify(body) });
  }
  return parseSnapshot(raw);
}

export interface CloudPushResult {
  project: Project | null;
  deletedAt: string | null;
}

export async function cloudPushProject(key: string, project: Project, timeoutMs = PUSH_TIMEOUT_MS): Promise<CloudPushResult> {
  const raw = await request<{ project?: unknown; deletedAt?: string | null }>(
    '/api/projects',
    key,
    { method: 'POST', body: JSON.stringify({ project }) },
    timeoutMs,
  );
  let canonical: Project | null = null;
  if (raw.project) {
    try {
      canonical = normalizeProject(raw.project, { newId: false });
    } catch {
      canonical = null;
    }
  }
  return { project: canonical, deletedAt: typeof raw.deletedAt === 'string' ? raw.deletedAt : null };
}

export async function cloudDeleteProject(key: string, id: string, deletedAt: string): Promise<void> {
  await request<unknown>(`/api/projects/${encodeURIComponent(id)}/delete`, key, {
    method: 'POST',
    body: JSON.stringify({ deletedAt }),
  });
}

export async function cloudMarkInitialized(key: string): Promise<void> {
  await request<unknown>('/api/initialized', key, { method: 'POST', body: '{}' });
}

/* ------------------------------------------------------------------ */
/* Queue flush                                                          */
/* ------------------------------------------------------------------ */

type ConflictListener = (copy: Project) => void | Promise<void>;
let conflictListener: ConflictListener = () => undefined;

/** The backend registers how a conflicted copy is stored and shown. */
export function onConflict(listener: ConflictListener): void {
  conflictListener = listener;
}

let cloudTurn: Promise<unknown> = Promise.resolve();

/** One cloud operation at a time, so a device never mistakes its own upload for someone else's. */
export function cloudExclusive<T>(work: () => Promise<T>): Promise<T> {
  const run = cloudTurn.then(work, work);
  cloudTurn = run.catch(() => undefined);
  return run;
}

/** After this long without contact, look for other devices' edits before overwriting. */
const STALE_AFTER_MS = 90_000;
let lastContact = 0;

export function noteCloudContact(): void {
  lastContact = Date.now();
}

/** The same script stamped just after `when`, so last-write-wins accepts it. */
function stampedAfter(project: Project, when: string): Project {
  if (msOf(project.updatedAt) > msOf(when)) return project;
  return { ...project, updatedAt: new Date(msOf(when) + 1).toISOString() };
}

/**
 * Upload the version being written on this device. If the cloud holds one this
 * device never saw, that one is kept as a conflicted copy first.
 */
export async function cloudPushLatest(key: string, project: Project): Promise<void> {
  const keepUnseen = async (remote: Project) => {
    if (msOf(remote.updatedAt) !== msOf(readBase()[project.id]) && !sameScript(remote, project)) {
      await conflictListener(conflictCopy(remote));
    }
  };
  let sending = project;
  if (Date.now() - lastContact > STALE_AFTER_MS) {
    const remote = (await cloudReadLibrary(key)).projects.find((p) => p.id === project.id);
    if (remote && msOf(readBase()[project.id])) {
      await keepUnseen(remote);
      sending = stampedAfter(sending, remote.updatedAt);
    }
  }
  let result = await cloudPushProject(key, sending);
  if (result.project && msOf(result.project.updatedAt) > msOf(sending.updatedAt)) {
    // Another device's clock runs ahead.
    await keepUnseen(result.project);
    sending = stampedAfter(sending, result.project.updatedAt);
    result = await cloudPushProject(key, sending);
  } else if (result.deletedAt && !readTombstones().some((t) => t.id === project.id)) {
    // Deleted elsewhere while it is being written here: the writing wins.
    sending = stampedAfter(sending, result.deletedAt);
    result = await cloudPushProject(key, sending);
  }
  noteCloudContact();
  if (result.project && msOf(result.project.updatedAt) === msOf(sending.updatedAt)) setBase([sending]);
}

let flushing: Promise<void> | null = null;

/** Push anything that failed while offline. Throws only for permanent errors. */
export function flushCloudQueue(): Promise<void> {
  if (flushing) return flushing;
  flushing = cloudExclusive(doFlush).finally(() => {
    flushing = null;
  });
  return flushing;
}

async function doFlush(): Promise<void> {
  const key = getCloudKey();
  const queue = readQueue();
  if (!key || (!queue.saves.length && !queue.deletes.length && !queue.initialized)) return;

  // Edits made offline may meet a version another device saved meanwhile.
  const before = await cloudReadLibrary(key);
  const copies = findConflicts(queue.saves, before, readBase());
  for (const copy of copies) await conflictListener(copy);

  const snapshot = await cloudSyncLibrary(key, {
    projects: queue.saves,
    deletions: queue.deletes,
    initialized: queue.initialized,
  });

  // In the browser the cache is also the offline copy, so fold in whatever
  // other devices saved while this queue was waiting.
  if (!hasTauriRuntime()) {
    const merged = mergeLibraries(readBrowserProjects(), readTombstones(), snapshot);
    writeBrowserProjects(merged.projects);
    writeTombstones(merged.tombstones);
    if (snapshot.initialized) writeBrowserInitialized(true);
  }

  // Only versions this device really holds count as agreed.
  const sentAt = new Map(queue.saves.map((item) => [item.id, msOf(item.updatedAt)]));
  setBase(snapshot.projects.filter((p) => sentAt.get(p.id) === msOf(p.updatedAt)));
  noteCloudContact();

  // Drop only what was actually sent; anything queued while in flight stays.
  const current = readQueue();
  const sentSaves = new Map(queue.saves.map((item) => [item.id, msOf(item.updatedAt)]));
  const sentDeletes = new Map(queue.deletes.map((item) => [item.id, msOf(item.deletedAt)]));
  current.saves = current.saves.filter((item) => {
    const sentMs = sentSaves.get(item.id);
    return sentMs === undefined || msOf(item.updatedAt) > sentMs;
  });
  current.deletes = current.deletes.filter((item) => {
    const sentMs = sentDeletes.get(item.id);
    return sentMs === undefined || msOf(item.deletedAt) > sentMs;
  });
  if (queue.initialized) current.initialized = false;
  writeQueue(current);
}

// Retry queued autosaves when the connection returns or on a quiet timer.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void flushCloudQueue().catch(() => undefined);
  });
  window.setInterval(() => {
    if (getCloudKey() && pendingCloudChanges() > 0) {
      void flushCloudQueue().catch(() => undefined);
    }
  }, 15000);
}
