import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import type { AppSettings, Project, VoiceAiSettings, VoiceStatus } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { normalizeProject } from './screenplay';
import {
  type MergedLibrary,
  cloudDeleteProject,
  cloudExclusive,
  cloudLabel,
  cloudMarkInitialized,
  cloudPushLatest,
  cloudReadLibrary,
  cloudSyncLibrary,
  enqueueCloudDelete,
  enqueueCloudInitialized,
  enqueueCloudSave,
  findConflicts,
  getCloudKey,
  isTransientCloudError,
  mergeLibraries,
  msOf,
  noteCloudContact,
  onConflict,
  readBase,
  readBrowserInitialized,
  readBrowserProjects,
  readTombstones,
  recordTombstone,
  setBase,
  writeBrowserInitialized,
  writeBrowserProjects,
  writeTombstones,
} from './cloud';

export interface LibrarySnapshot {
  projects: Project[];
  initialized: boolean;
  dataDir: string;
  /** Versions kept as separate scripts because two devices edited the same one. */
  conflicts?: Project[];
  /** Files in the projects folder that could not be read. */
  damaged?: string[];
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

let announceConflict: (copy: Project) => void = () => undefined;

/** Tells the app about a conflicted copy saved outside a library load. */
export function onConflictCopy(listener: (copy: Project) => void): void {
  announceConflict = listener;
}

onConflict(async (copy) => {
  if (isTauri()) await invoke('save_project', { project: copy });
  else cacheProject(copy);
  enqueueCloudSave(copy);
  announceConflict(copy);
});

interface CloudMerge extends MergedLibrary {
  initialized: boolean;
  conflicts: Project[];
}

/** Read the cloud, keep both sides of any conflict, then upload only what it lacks. */
async function mergeWithCloud(key: string, local: Project[], localInitialized: boolean): Promise<CloudMerge> {
  const localTombstones = readTombstones();
  let snapshot = await cloudReadLibrary(key);
  const conflicts = findConflicts(local, snapshot, readBase());
  const mine = [...local, ...conflicts];
  const remoteAt = new Map(snapshot.projects.map((p) => [p.id, msOf(p.updatedAt)]));
  const deletedAt = new Map(snapshot.deleted.map((t) => [t.id, msOf(t.deletedAt)]));

  const projects = mine.filter((p) => {
    const seen = remoteAt.get(p.id) ?? deletedAt.get(p.id);
    return seen === undefined || msOf(p.updatedAt) > seen;
  });
  const deletions = localTombstones.filter((t) => msOf(t.deletedAt) > (deletedAt.get(t.id) ?? 0));
  const initialized = localInitialized && !snapshot.initialized;
  if (projects.length || deletions.length || initialized) {
    snapshot = await cloudSyncLibrary(key, { projects, deletions, initialized: localInitialized });
  }
  return {
    ...mergeLibraries(mine, localTombstones, snapshot),
    initialized: snapshot.initialized || localInitialized,
    conflicts,
  };
}

async function reconcileBrowser(key: string): Promise<LibrarySnapshot> {
  const local = readBrowserProjects();
  const localInitialized = readBrowserInitialized();
  let merged: CloudMerge;
  try {
    merged = await mergeWithCloud(key, local, localInitialized);
  } catch {
    return {
      projects: sortByUpdated(local),
      initialized: localInitialized || local.length > 0,
      dataDir: `${cloudLabel()} · offline copy`,
    };
  }

  try {
    writeBrowserProjects(merged.projects);
    setBase(merged.projects, true);
    noteCloudContact();
  } catch {
    // Too big for this browser's cache; the cloud still holds every script.
  }
  writeTombstones(merged.tombstones);
  writeBrowserInitialized(merged.initialized);
  return {
    projects: sortByUpdated(merged.projects),
    initialized: merged.initialized || merged.projects.length > 0,
    dataDir: cloudLabel(),
    conflicts: merged.conflicts,
  };
}

async function reconcileTauri(key: string, disk: LibrarySnapshot): Promise<LibrarySnapshot> {
  const local = disk.projects;
  let merged: CloudMerge;
  try {
    merged = await mergeWithCloud(key, local, disk.initialized);
  } catch {
    return { ...disk, dataDir: disk.dataDir ? `${cloudLabel()} · offline copy` : cloudLabel() };
  }

  const localById = new Map(local.map((p) => [p.id, p]));
  const onDisk: Project[] = [];
  for (const project of merged.projects) {
    const existing = localById.get(project.id);
    if (!existing || msOf(project.updatedAt) > msOf(existing.updatedAt)) {
      try {
        await invoke('save_project', { project });
      } catch {
        // A single unwritable file should not block the rest of the merge.
        continue;
      }
    }
    onDisk.push(project);
  }
  for (const id of merged.removedIds) {
    if (!localById.has(id)) continue;
    try {
      await invoke('delete_project', { id });
    } catch {
      // ignore
    }
  }
  if (merged.initialized && !disk.initialized) {
    try {
      await invoke('mark_initialized');
    } catch {
      // ignore
    }
  }

  writeTombstones(merged.tombstones);
  setBase(onDisk, true);
  noteCloudContact();
  return {
    projects: sortByUpdated(merged.projects),
    initialized: merged.initialized || merged.projects.length > 0,
    dataDir: cloudLabel(),
    conflicts: merged.conflicts,
    damaged: disk.damaged,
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

/** `localOnly` skips the cloud, for showing the library without waiting on the network. */
export async function loadLibrary(options: { localOnly?: boolean } = {}): Promise<LibrarySnapshot> {
  const key = options.localOnly ? '' : getCloudKey();
  if (isTauri()) {
    const raw = await invoke<{ projects: unknown[]; initialized: boolean; dataDir: string; damaged?: string[] }>(
      'load_projects',
    );
    const projects: Project[] = [];
    for (const item of raw.projects) {
      try {
        projects.push(normalizeProject(item, { newId: false }));
      } catch {
        // Rust already skips unreadable files; ignore anything malformed.
      }
    }
    const disk = { projects, initialized: raw.initialized, dataDir: raw.dataDir || '', damaged: raw.damaged ?? [] };
    return key ? cloudExclusive(() => reconcileTauri(key, disk)) : disk;
  }
  if (!key) {
    return {
      projects: readBrowserProjects(),
      initialized: readBrowserInitialized(),
      dataDir: 'Saved in this browser',
    };
  }
  return cloudExclusive(() => reconcileBrowser(key));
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
    void cloudExclusive(() => cloudPushLatest(key, project)).catch((error) => {
      if (isTransientCloudError(error)) enqueueCloudSave(project);
    });
    return;
  }

  let cacheError: unknown = null;
  try {
    cacheProject(project);
  } catch (error) {
    // Without the cloud there is nowhere else to put it, so say so.
    if (!key) throw error;
    cacheError = error;
  }
  if (!key) return;
  try {
    await cloudExclusive(() => cloudPushLatest(key, project));
  } catch (error) {
    if (cacheError) throw cacheError;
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
    if (!raw) {
      return {
        ...DEFAULT_SETTINGS,
        voiceAi: { ...DEFAULT_SETTINGS.voiceAi },
        imageAi: { ...DEFAULT_SETTINGS.imageAi },
      };
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      voiceAi: { ...DEFAULT_SETTINGS.voiceAi, ...(parsed.voiceAi ?? {}) },
      imageAi: { ...DEFAULT_SETTINGS.imageAi, ...(parsed.imageAi ?? {}) },
    };
  } catch {
    return {
      ...DEFAULT_SETTINGS,
      voiceAi: { ...DEFAULT_SETTINGS.voiceAi },
      imageAi: { ...DEFAULT_SETTINGS.imageAi },
    };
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

/** Open the system print dialog (uses the call sheet print stylesheet). */
export async function printWindow(): Promise<void> {
  if (!isTauri()) {
    window.print();
    return;
  }
  await invoke<void>('print_window');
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

export interface ShotListRequest {
  title: string;
  logline: string;
  script: string;
  part: number;
  parts: number;
}

/** Ask the model to turn one script excerpt into shot-list JSON. */
export async function aiShotList(request: ShotListRequest): Promise<{ content: string; model: string }> {
  if (!isTauri()) throw new Error('Shot list generation is available in the installed Scripto app.');
  return invoke<{ content: string; model: string }>('ai_shot_list', {
    title: request.title,
    logline: request.logline,
    script: request.script,
    part: request.part,
    parts: request.parts,
  });
}

export interface AiImageReply {
  dataUrl: string;
  model: string;
  revisedPrompt?: string | null;
}

/** Generate one concept visual with the image model saved in Settings. */
export async function aiGenerateImage(prompt: string): Promise<AiImageReply> {
  if (!isTauri()) throw new Error('Generating visuals is available in the installed Scripto app.');
  return parseImageReply(
    await invoke('ai_image', { prompt }),
  );
}

export interface LayerPlanRequest {
  prompt: string;
  description: string;
  cast: string;
  scene: string;
}

/** Ask the chat model to plan an environment plate and movable layers. */
export async function aiLayerPlan(request: LayerPlanRequest): Promise<{ content: string; model: string }> {
  if (!isTauri()) throw new Error('Layered visuals are available in the installed Scripto app.');
  return invoke<{ content: string; model: string }>('ai_layer_plan', {
    prompt: request.prompt,
    description: request.description,
    cast: request.cast,
    scene: request.scene,
  });
}

/** Generate one layer image: an opaque background plate or a transparent cutout. */
export async function aiGenerateLayerImage(prompt: string, transparent: boolean): Promise<AiImageReply> {
  if (!isTauri()) throw new Error('Layered visuals are available in the installed Scripto app.');
  return parseImageReply(await invoke('ai_layer_image', { prompt, transparent }));
}

export interface ProducerSheetRequest {
  title: string;
  logline: string;
  script: string;
  part: number;
  parts: number;
}

/** Ask the chat model for cast, locations, props and other production needs in one excerpt. */
export async function aiProducerSheet(request: ProducerSheetRequest): Promise<{ content: string; model: string }> {
  if (!isTauri()) throw new Error('Producer sheet generation is available in the installed Scripto app.');
  return invoke<{ content: string; model: string }>('ai_producer_sheet', {
    title: request.title,
    logline: request.logline,
    script: request.script,
    part: request.part,
    parts: request.parts,
  });
}

function parseImageReply(reply: {
  dataUrl?: string;
  data_url?: string;
  model?: string;
  revisedPrompt?: string | null;
  revised_prompt?: string | null;
}): AiImageReply {
  const dataUrl = reply.dataUrl ?? reply.data_url ?? '';
  if (!dataUrl.startsWith('data:image/')) throw new Error('The image endpoint returned no image.');
  return {
    dataUrl,
    model: reply.model ?? '',
    revisedPrompt: reply.revisedPrompt ?? reply.revised_prompt ?? null,
  };
}
