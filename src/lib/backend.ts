import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import type { AppSettings, Project, VoiceAiSettings, VoiceStatus } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { normalizeProject } from './screenplay';
import {
  type CloudPushResult,
  type CloudSnapshot,
  cloudDeleteProject,
  cloudLabel,
  cloudMarkInitialized,
  cloudPushProject,
  cloudSyncLibrary,
  enqueueCloudDelete,
  enqueueCloudInitialized,
  enqueueCloudSave,
  getCloudKey,
  isTransientCloudError,
  mergeLibraries,
  msOf,
  readBrowserInitialized,
  readBrowserProjects,
  readTombstones,
  recordTombstone,
  writeBrowserInitialized,
  writeBrowserProjects,
  writeTombstones,
} from './cloud';

export interface LibrarySnapshot {
  projects: Project[];
  initialized: boolean;
  dataDir: string;
}

export interface PdfResult {
  pages: number;
  scriptPages: number;
  words: number;
  path: string;
  /** Characters no font on this device could draw. */
  missing: string;
}

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export { flushCloudQueue, getCloudKey } from './cloud';

/* ------------------------------------------------------------------ */
/* Cloud autosave helpers                                               */
/* ------------------------------------------------------------------ */

function sortByUpdated(projects: Project[]): Project[] {
  return [...projects].sort((a, b) => msOf(b.updatedAt) - msOf(a.updatedAt));
}

/** Browser cache upsert so a script is on disk before the network is asked. */
function cacheProject(project: Project): void {
  const cache = readBrowserProjects();
  const idx = cache.findIndex((p) => p.id === project.id);
  if (idx >= 0) cache[idx] = project;
  else cache.unshift(project);
  writeBrowserProjects(cache);
}

/**
 * The server answers a push with the winning copy. If another device saved a
 * newer edit (or deleted the script) while this one was typing, fold that
 * answer into the local cache.
 */
function applyPushResult(sent: Project, result: CloudPushResult): void {
  if (result.deletedAt) {
    writeBrowserProjects(readBrowserProjects().filter((p) => p.id !== sent.id));
    recordTombstone(sent.id, result.deletedAt);
    return;
  }
  if (result.project && msOf(result.project.updatedAt) > msOf(sent.updatedAt)) {
    const cache = readBrowserProjects();
    if (cache.some((p) => p.id === sent.id)) {
      writeBrowserProjects(cache.map((p) => (p.id === sent.id ? result.project! : p)));
    }
  }
}

async function reconcileBrowser(key: string): Promise<LibrarySnapshot> {
  const local = readBrowserProjects();
  const localTombstones = readTombstones();
  const localInitialized = readBrowserInitialized();

  let snapshot: CloudSnapshot | null = null;
  try {
    snapshot = await cloudSyncLibrary(key, {
      projects: local,
      deletions: localTombstones,
      initialized: localInitialized,
    });
  } catch {
    snapshot = null;
  }

  if (!snapshot) {
    return {
      projects: sortByUpdated(local),
      initialized: localInitialized || local.length > 0,
      dataDir: `${cloudLabel()} · offline copy`,
    };
  }

  const merged = mergeLibraries(local, localTombstones, snapshot);
  writeBrowserProjects(merged.projects);
  writeTombstones(merged.tombstones);
  writeBrowserInitialized(snapshot.initialized || localInitialized);
  return {
    projects: sortByUpdated(merged.projects),
    initialized: snapshot.initialized || localInitialized || merged.projects.length > 0,
    dataDir: cloudLabel(),
  };
}

async function reconcileTauri(
  key: string,
  local: Project[],
  localInitialized: boolean,
  localDataDir: string,
): Promise<LibrarySnapshot> {
  const localTombstones = readTombstones();
  let snapshot: CloudSnapshot | null = null;
  try {
    snapshot = await cloudSyncLibrary(key, {
      projects: local,
      deletions: localTombstones,
      initialized: localInitialized,
    });
  } catch {
    snapshot = null;
  }

  if (!snapshot) {
    return {
      projects: local,
      initialized: localInitialized,
      dataDir: localDataDir ? `${cloudLabel()} · offline copy` : cloudLabel(),
    };
  }

  const merged = mergeLibraries(local, localTombstones, snapshot);
  const localById = new Map(local.map((p) => [p.id, p]));

  for (const project of merged.projects) {
    const existing = localById.get(project.id);
    if (!existing || msOf(project.updatedAt) > msOf(existing.updatedAt)) {
      try {
        await invoke('save_project', { project });
      } catch {
        // A single unwritable file should not block the rest of the merge.
      }
    }
  }
  for (const id of merged.removedIds) {
    if (!localById.has(id)) continue;
    try {
      await invoke('delete_project', { id });
    } catch {
      // ignore
    }
  }
  if (snapshot.initialized && !localInitialized) {
    try {
      await invoke('mark_initialized');
    } catch {
      // ignore
    }
  }

  writeTombstones(merged.tombstones);
  return {
    projects: sortByUpdated(merged.projects),
    initialized: snapshot.initialized || localInitialized || merged.projects.length > 0,
    dataDir: cloudLabel(),
  };
}

/* ------------------------------------------------------------------ */
/* Browser fallback (handy for `npm run dev` and UI testing)           */
/* ------------------------------------------------------------------ */

let pendingBrowserImport: { name: string; text: string } | null = null;

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export async function loadLibrary(): Promise<LibrarySnapshot> {
  const key = getCloudKey();
  if (isTauri()) {
    const raw = await invoke<{ projects: unknown[]; initialized: boolean; dataDir: string }>('load_projects');
    const projects: Project[] = [];
    for (const item of raw.projects) {
      try {
        projects.push(normalizeProject(item, { newId: false }));
      } catch {
        // Rust already skips unreadable files; ignore anything malformed.
      }
    }
    if (!key) return { projects, initialized: raw.initialized, dataDir: raw.dataDir || '' };
    return reconcileTauri(key, projects, raw.initialized, raw.dataDir || '');
  }
  if (!key) {
    return {
      projects: readBrowserProjects(),
      initialized: readBrowserInitialized(),
      dataDir: 'Saved in this browser',
    };
  }
  return reconcileBrowser(key);
}

export async function markInitialized(): Promise<void> {
  const key = getCloudKey();
  if (isTauri()) {
    await invoke('mark_initialized');
    if (key) {
      void cloudMarkInitialized(key).catch((error) => {
        if (isTransientCloudError(error)) enqueueCloudInitialized();
      });
    }
    return;
  }
  writeBrowserInitialized(true);
  if (!key) return;
  try {
    await cloudMarkInitialized(key);
  } catch (error) {
    if (isTransientCloudError(error)) enqueueCloudInitialized();
  }
}

export async function saveProject(project: Project): Promise<void> {
  const key = getCloudKey();
  if (isTauri()) {
    await invoke('save_project', { project });
    if (!key) return;
    // The local file is already safe; the cloud push never slows typing down.
    void cloudPushProject(key, project).catch((error) => {
      if (isTransientCloudError(error)) enqueueCloudSave(project);
    });
    return;
  }

  cacheProject(project);
  if (!key) return;
  try {
    const result = await cloudPushProject(key, project);
    applyPushResult(project, result);
  } catch (error) {
    if (isTransientCloudError(error)) {
      // Saved in the browser; the queue retries as soon as the network is back.
      enqueueCloudSave(project);
      return;
    }
    throw error;
  }
}

export async function deleteProject(id: string): Promise<void> {
  const key = getCloudKey();
  const deletedAt = new Date().toISOString();
  if (isTauri()) {
    await invoke('delete_project', { id });
    if (!key) return;
    recordTombstone(id, deletedAt);
    void cloudDeleteProject(key, id, deletedAt).catch((error) => {
      if (isTransientCloudError(error)) enqueueCloudDelete(id, deletedAt);
    });
    return;
  }

  writeBrowserProjects(readBrowserProjects().filter((p) => p.id !== id));
  if (!key) return;
  recordTombstone(id, deletedAt);
  try {
    await cloudDeleteProject(key, id, deletedAt);
  } catch (error) {
    if (isTransientCloudError(error)) {
      enqueueCloudDelete(id, deletedAt);
      return;
    }
    throw error;
  }
}

export async function exportPdf(path: string, project: Project, includeTitlePage: boolean): Promise<PdfResult> {
  if (!isTauri()) throw new Error('PDF saving uses the Scripto desktop or Android app.');
  return invoke<PdfResult>('export_pdf', { path, project, includeTitlePage });
}

export async function chooseSavePath(defaultName: string, filterName: string, ext: string): Promise<string | null> {
  if (isTauri()) {
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: filterName, extensions: [ext] }],
    });
    return path ?? null;
  }
  return defaultName;
}

export async function chooseOpenPath(filterName: string, extensions: string[]): Promise<string | null> {
  if (isTauri()) {
    const picked = await open({
      multiple: false,
      directory: false,
      filters: [{ name: filterName, extensions }],
    });
    if (Array.isArray(picked)) return picked[0] ?? null;
    return picked ?? null;
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = extensions.map((e) => `.${e}`).join(',');
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      pendingBrowserImport = { name: file.name, text: await file.text() };
      resolve(`browser://${file.name}`);
    };
    input.click();
  });
}

export async function readTextFile(path: string): Promise<string> {
  if (isTauri()) return invoke<string>('read_text_file', { path });
  if (pendingBrowserImport) {
    const text = pendingBrowserImport.text;
    pendingBrowserImport = null;
    return text;
  }
  throw new Error('No file was selected.');
}

export async function writeTextFile(path: string, contents: string): Promise<void> {
  if (isTauri()) {
    await invoke('write_text_file', { path, contents });
    return;
  }
  const name = path.split(/[\\/]/).pop() || 'scripto-export.txt';
  downloadBlob(new Blob([contents], { type: 'text/plain;charset=utf-8' }), name);
}

/** Open a text file returned by the native picker (already read by Rust). */
export async function pickAndReadText(filterName: string, extensions: string[]): Promise<{ path: string; text: string } | null> {
  const path = await chooseOpenPath(filterName, extensions);
  if (!path) return null;
  const text = await readTextFile(path);
  return { path, text };
}


/* ------------------------------------------------------------------ */
/* Settings, voice dictation, AI assist and app updates                */
/* ------------------------------------------------------------------ */

const FALLBACK_SETTINGS_KEY = 'scripto.dev.settings';

function readFallbackSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(FALLBACK_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, voiceAi: { ...DEFAULT_SETTINGS.voiceAi } };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      voiceAi: { ...DEFAULT_SETTINGS.voiceAi, ...(parsed.voiceAi ?? {}) },
    };
  } catch {
    return { ...DEFAULT_SETTINGS, voiceAi: { ...DEFAULT_SETTINGS.voiceAi } };
  }
}

export async function loadSettings(): Promise<AppSettings> {
  if (isTauri()) return invoke<AppSettings>('load_settings');
  return readFallbackSettings();
}

export async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  if (isTauri()) return invoke<AppSettings>('save_settings', { settings });
  const saved = { ...settings };
  localStorage.setItem(FALLBACK_SETTINGS_KEY, JSON.stringify(saved));
  return saved;
}

export async function getVoiceStatus(): Promise<VoiceStatus> {
  if (isTauri()) return invoke<VoiceStatus>('voice_status');
  return {
    modelInstalled: false,
    modelDir: '',
    active: false,
    supported: false,
    modelVersion: 'voice-model-v1',
    engine: 'kroko-en',
    engines: [],
  };
}

export async function downloadVoiceModel(engine: string): Promise<void> {
  if (!isTauri()) throw new Error('Voice dictation is available in the installed Scripto app.');
  await invoke('download_voice_model', { engine });
}

export async function setVoiceEngine(engine: string): Promise<VoiceStatus> {
  if (!isTauri()) throw new Error('Voice dictation is available in the installed Scripto app.');
  return invoke<VoiceStatus>('set_voice_engine', { engine });
}

export async function startVoice(): Promise<void> {
  if (!isTauri()) throw new Error('Voice dictation is available in the installed Scripto app.');
  await invoke('start_voice');
}

export async function stopVoice(finalize: boolean): Promise<void> {
  if (!isTauri()) return;
  await invoke('stop_voice', { finalize });
}

export interface VoiceAiContextPayload {
  pendingCue: boolean;
  recentBlocks: { type: string; text: string }[];
}

export async function aiClassify(
  transcript: string,
  context: VoiceAiContextPayload,
): Promise<{ content: string; model: string }> {
  if (!isTauri()) throw new Error('AI assist is only available in the installed Scripto app.');
  return invoke<{ content: string; model: string }>('ai_classify', { transcript, context });
}

export async function aiTest(settings: VoiceAiSettings, sessionId: string): Promise<string> {
  if (!isTauri()) throw new Error('AI testing is only available in the installed Scripto app.');
  return invoke<string>('ai_test', {
    settings,
    sessionId: sessionId || null,
  });
}

export async function aiPreview(
  settings: VoiceAiSettings,
  sessionId: string,
  transcript: string,
  context: VoiceAiContextPayload,
): Promise<{ content: string; model: string }> {
  if (!isTauri()) throw new Error('AI testing is only available in the installed Scripto app.');
  return invoke<{ content: string; model: string }>('ai_preview', {
    settings,
    sessionId: sessionId || null,
    transcript,
    context,
  });
}
