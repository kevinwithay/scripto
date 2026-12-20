import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import type { AppSettings, Project, VoiceAiSettings, VoiceStatus } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { normalizeProject } from './screenplay';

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
}

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/* ------------------------------------------------------------------ */
/* Browser fallback (handy for `npm run dev` and UI testing)           */
/* ------------------------------------------------------------------ */

const FALLBACK_KEY = 'scripto.dev.projects';
let pendingBrowserImport: { name: string; text: string } | null = null;

function readFallback(): Project[] {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map((p) => normalizeProject(p, { newId: false })) : [];
  } catch {
    return [];
  }
}

function writeFallback(projects: Project[]): void {
  localStorage.setItem(FALLBACK_KEY, JSON.stringify(projects));
}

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
    return { projects, initialized: raw.initialized, dataDir: raw.dataDir || '' };
  }
  const projects = readFallback();
  const initialized = localStorage.getItem('scripto.dev.initialized') === '1';
  return { projects, initialized, dataDir: 'Browser preview (local storage)' };
}

export async function markInitialized(): Promise<void> {
  if (isTauri()) {
    await invoke('mark_initialized');
    return;
  }
  localStorage.setItem('scripto.dev.initialized', '1');
}

export async function saveProject(project: Project): Promise<void> {
  if (isTauri()) {
    await invoke('save_project', { project });
    return;
  }
  const all = readFallback();
  const idx = all.findIndex((p) => p.id === project.id);
  if (idx >= 0) all[idx] = project;
  else all.unshift(project);
  writeFallback(all);
}

export async function deleteProject(id: string): Promise<void> {
  if (isTauri()) {
    await invoke('delete_project', { id });
    return;
  }
  writeFallback(readFallback().filter((p) => p.id !== id));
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
