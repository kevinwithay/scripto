import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Check, CircleAlert } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { AppSettings, Project, SaveStatus, Theme } from './types';
import { DEFAULT_SETTINGS } from './types';
import { createSampleProject } from './data/sample';
import {
  createProject,
  normalizeProject,
  safeFileName,
  uid,
} from './lib/screenplay';
import { exportFountain, parseFountain } from './lib/fountain';
import { remapShotsForCopy } from './lib/shots';
import { remapProductionForCopy } from './lib/producer';
import {
  chooseSavePath,
  deleteProject as deleteProjectFile,
  flushCloudQueue,
  isTauri,
  getCloudKey,
  type LibrarySnapshot,
  loadLibrary,
  loadSettings,
  markInitialized,
  onConflictCopy,
  pickAndReadText,
  saveProject,
  saveSettings,
  writeTextFile,
} from './lib/backend';
import { msOf } from './lib/cloud';
import { mergeLoaded } from './lib/library';
import { useAppUpdater } from './lib/useUpdater';
import { LibraryView } from './views/LibraryView';
import { EditorView } from './views/EditorView';
import { NewScriptModal } from './components/NewScriptModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { SettingsModal, type SettingsSection } from './components/SettingsModal';
import { UpdateBanner } from './components/UpdateBanner';

interface ToastState {
  id: number;
  message: string;
  tone: 'default' | 'error';
}

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem('scripto.theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage access issues
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function platformModKey(): string {
  if (typeof navigator === 'undefined') return 'Ctrl';
  return /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent) ? '⌘' : 'Ctrl';
}

function errorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return 'Something went wrong.';
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function titleFromFileName(path: string): string {
  const name = baseName(path).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  if (!name) return 'Imported screenplay';
  return name.replace(/\b\w/g, (c) => c.toUpperCase());
}

const CONFLICT_MESSAGE = 'This script was also edited on another device. Both versions are in your library.';

export default function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const projectsRef = useRef<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [dataDir, setDataDir] = useState('');
  const [view, setView] = useState<'library' | 'project'>('library');
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [newOpen, setNewOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('voice');
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<number | null>(null);
  const closingRef = useRef(false);

  const modKey = useRef(platformModKey()).current;

  const saveTimers = useRef(new Map<string, number>());
  const dirtyRef = useRef(new Set<string>());
  const revisionsRef = useRef(new Map<string, number>());
  const writeChains = useRef(new Map<string, Promise<void>>());
  const failedRef = useRef(new Set<string>());
  /** Bumped to remount the editor when its script was replaced from another device. */
  const [replacedCount, setReplacedCount] = useState(0);

  /* ---------------- theme ---------------- */

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    try {
      localStorage.setItem('scripto.theme', theme);
    } catch {
      // ignore storage access issues
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((cur) => (cur === 'dark' ? 'light' : 'dark'));
  }, []);

  /* ---------------- toasts ---------------- */

  const showToast = useCallback((message: string, tone: 'default' | 'error' = 'default') => {
    setToast({ id: Date.now(), message, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), tone === 'error' ? 5200 : 3200);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  /* ---------------- library state + autosave ---------------- */

  const applyProjects = useCallback((updater: Project[] | ((prev: Project[]) => Project[])): Project[] => {
    const next = typeof updater === 'function' ? updater(projectsRef.current) : updater;
    projectsRef.current = next;
    setProjects(next);
    return next;
  }, []);

  /** Write the latest in-memory copy of a project, serialised per project id. */
  const persistProject = useCallback(
    (id: string): Promise<void> => {
      const timer = saveTimers.current.get(id);
      if (timer) {
        window.clearTimeout(timer);
        saveTimers.current.delete(id);
      }
      const previous = writeChains.current.get(id) ?? Promise.resolve();
      const run = previous.then(async () => {
        const latest = projectsRef.current.find((p) => p.id === id);
        if (!latest) return;
        const seq = revisionsRef.current.get(id) ?? 0;
        try {
          await saveProject(latest);
          if ((revisionsRef.current.get(id) ?? 0) === seq) {
            dirtyRef.current.delete(id);
            failedRef.current.delete(id);
            if (activeIdRef.current === id && !dirtyRef.current.has(id)) setSaveStatus('saved');
          }
        } catch (error) {
          if (activeIdRef.current === id) setSaveStatus('error');
          // Say it once, then keep trying quietly until it works.
          if (!failedRef.current.has(id)) {
            failedRef.current.add(id);
            showToast(`Couldn’t save “${latest.title}”. ${errorText(error)}`, 'error');
          }
          if (!saveTimers.current.has(id)) {
            const retry = window.setTimeout(() => {
              saveTimers.current.delete(id);
              void persistRef.current(id);
            }, 10_000);
            saveTimers.current.set(id, retry);
          }
          throw error;
        }
      });
      writeChains.current.set(id, run.catch(() => undefined));
      return run.catch(() => undefined);
    },
    [showToast],
  );

  const persistRef = useRef(persistProject);
  persistRef.current = persistProject;

  const scheduleSave = useCallback(
    (id: string, delay = 450) => {
      dirtyRef.current.add(id);
      const existing = saveTimers.current.get(id);
      if (existing) window.clearTimeout(existing);
      const timer = window.setTimeout(() => {
        saveTimers.current.delete(id);
        void persistProject(id);
      }, delay);
      saveTimers.current.set(id, timer);
    },
    [persistProject],
  );

  const flushAll = useCallback(async () => {
    const ids = Array.from(dirtyRef.current);
    for (const id of ids) {
      const timer = saveTimers.current.get(id);
      if (timer) {
        window.clearTimeout(timer);
        saveTimers.current.delete(id);
      }
    }
    if (ids.length) await Promise.all(ids.map((id) => persistProject(id)));
    await Promise.all(Array.from(writeChains.current.values()));
  }, [persistProject]);

  /* ---------------- settings + automatic updates ---------------- */

  const adoptSnapshot = useCallback(
    (snapshot: LibrarySnapshot, start: Project[], revisions: Map<string, number>) => {
      const touched = (id: string) =>
        dirtyRef.current.has(id) || revisionsRef.current.get(id) !== revisions.get(id);
      const update = mergeLoaded(start, projectsRef.current, snapshot.projects, touched);
      applyProjects(update.projects);
      setDataDir(snapshot.dataDir);
      for (const copy of update.copies) {
        dirtyRef.current.add(copy.id);
        void persistRef.current(copy.id);
      }
      const active = activeIdRef.current;
      if (active && update.replaced.includes(active)) {
        setReplacedCount((n) => n + 1);
        showToast('Updated with changes from another device.');
      }
      if (update.copies.length || snapshot.conflicts?.length) showToast(CONFLICT_MESSAGE);
    },
    [applyProjects, showToast],
  );

  /** Re-read the library after the sync key changes or the writer presses Sync now. */
  const refreshLibrary = useCallback(async () => {
    await flushAll();
    await flushCloudQueue().catch(() => undefined);
    const start = projectsRef.current;
    const revisions = new Map(revisionsRef.current);
    adoptSnapshot(await loadLibrary(), start, revisions);
  }, [adoptSnapshot, flushAll]);

  // Coming back to Scripto picks up what other devices saved in the meantime.
  useEffect(() => {
    let last = Date.now();
    let running = false;
    const onReturn = () => {
      if (document.visibilityState !== 'visible' || !getCloudKey() || running) return;
      if (Date.now() - last < 30_000) return;
      // Leave open dialogs and dictation alone.
      if (document.querySelector('.modal-card, .voice-dock')) return;
      running = true;
      void refreshLibrary()
        .catch(() => undefined)
        .finally(() => {
          running = false;
          last = Date.now();
        });
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [refreshLibrary]);

  useEffect(() => {
    onConflictCopy((copy) => {
      applyProjects((prev) => [copy, ...prev.filter((p) => p.id !== copy.id)]);
      showToast(CONFLICT_MESSAGE);
    });
  }, [applyProjects, showToast]);

  const updater = useAppUpdater({ enabled: settings.autoUpdate, beforeRestart: flushAll });

  const openSettings = useCallback((section: SettingsSection = 'voice') => {
    setSettingsSection(section);
    setSettingsOpen(true);
  }, []);

  const handleSettingsSaved = useCallback(
    async (next: AppSettings) => {
      const saved = await saveSettings(next);
      setSettings(saved);
      setSettingsOpen(false);
      showToast('Settings saved.');
    },
    [showToast],
  );

  useEffect(() => {
    let cancelled = false;
    void loadSettings()
      .then((loaded) => {
        if (!cancelled) setSettings(loaded);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Flush when the window closes, the app goes to the background, or the page unloads.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void flushAll();
    };
    const onPageHide = () => {
      void flushAll();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flushAll]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const appWindow = getCurrentWindow();
        const un = await appWindow.onCloseRequested(async (event) => {
          if (closingRef.current) return;
          closingRef.current = true;
          event.preventDefault();
          try {
            await flushAll();
          } finally {
            try {
              await invoke('quit_app');
            } catch {
              await appWindow.destroy();
            }
          }
        });
        if (disposed) un();
        else unlisten = un;
      } catch {
        // If close interception is unavailable, autosave still runs every 650 ms.
      }
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [flushAll]);

  // Cmd+Q / Ctrl+Q / Dock → Quit: the Rust side asks us to save before exiting.
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const un = await listen('scripto://flush-and-exit', async () => {
          try {
            await flushAll();
          } finally {
            try {
              await invoke('quit_app');
            } catch {
              // The Rust fallback timer still exits shortly after.
            }
          }
        });
        if (disposed) un();
        else unlisten = un;
      } catch {
        // The Rust fallback timer still exits shortly after.
      }
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [flushAll]);

  useEffect(
    () => () => {
      for (const timer of saveTimers.current.values()) window.clearTimeout(timer);
      saveTimers.current.clear();
    },
    [],
  );

  // First launch: seed the sample script once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Show what is on this device at once; the cloud catches up behind it.
        let snapshot = await loadLibrary({ localOnly: true });
        const syncAfter = snapshot.initialized && Boolean(getCloudKey());
        if (!snapshot.initialized && getCloudKey()) snapshot = await loadLibrary();
        if (snapshot.damaged?.length) {
          const n = snapshot.damaged.length;
          showToast(
            `${n} script file${n === 1 ? '' : 's'} couldn’t be read and ${n === 1 ? 'is' : 'are'} still in your projects folder: ${snapshot.damaged.join(', ')}`,
            'error',
          );
        }
        let list = snapshot.projects;
        if (!snapshot.initialized) {
          const sample = createSampleProject(new Date());
          try {
            await saveProject(sample);
          } catch (error) {
            showToast(`Couldn’t save the sample script. ${errorText(error)}`, 'error');
          }
          list = [sample, ...list.filter((p) => p.id !== sample.id)];
          await markInitialized();
        }
        if (cancelled) return;
        list = [...list].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
        // Anything created while loading stays.
        applyProjects((prev) => [...prev, ...list.filter((p) => !prev.some((mine) => mine.id === p.id))]);
        setDataDir(snapshot.dataDir);
        if (syncAfter) void refreshLibrary().catch(() => undefined);
      } catch (error) {
        if (!cancelled) showToast(`Couldn’t open your library. ${errorText(error)}`, 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- navigation ---------------- */

  const openProject = useCallback((id: string, status?: SaveStatus) => {
    activeIdRef.current = id;
    setActiveId(id);
    setView('project');
    setSaveStatus(status ?? (dirtyRef.current.has(id) ? 'saving' : 'saved'));
  }, []);

  const handleBack = useCallback(async () => {
    await flushAll();
    activeIdRef.current = null;
    setView('library');
    setActiveId(null);
    setSaveStatus('saved');
  }, [flushAll]);

  /** Capture a newly created or imported project and open it. */
  const adoptProject = useCallback(
    (project: Project) => {
      applyProjects((prev) => [project, ...prev]);
      revisionsRef.current.set(project.id, (revisionsRef.current.get(project.id) ?? 0) + 1);
      dirtyRef.current.add(project.id);
      openProject(project.id, 'saving');
      void persistProject(project.id);
    },
    [applyProjects, openProject, persistProject],
  );

  const handleCreateScript = useCallback(
    (input: { title: string; template: string; accent: string }) => {
      const project = createProject({ ...input, now: new Date() });
      setNewOpen(false);
      adoptProject(project);
    },
    [adoptProject],
  );

  /* ---------------- editor changes ---------------- */

  const handleProjectChange = useCallback(
    (next: Project) => {
      // Never step backwards, even if a synced copy came from a device with a fast clock.
      const stamp = Math.max(Date.now(), msOf(next.updatedAt) + 1);
      const updated: Project = { ...next, updatedAt: new Date(stamp).toISOString() };
      revisionsRef.current.set(updated.id, (revisionsRef.current.get(updated.id) ?? 0) + 1);
      applyProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      dirtyRef.current.add(updated.id);
      if (activeIdRef.current === updated.id) setSaveStatus('saving');
      scheduleSave(updated.id);
    },
    [applyProjects, scheduleSave],
  );

  /* ---------------- library actions ---------------- */

  const handleRename = useCallback(
    (id: string, title: string) => {
      const nowIso = new Date().toISOString();
      revisionsRef.current.set(id, (revisionsRef.current.get(id) ?? 0) + 1);
      applyProjects((prev) => prev.map((p) => (p.id === id ? { ...p, title, updatedAt: nowIso } : p)));
      dirtyRef.current.add(id);
      void persistProject(id);
    },
    [applyProjects, persistProject],
  );

  const handleDuplicate = useCallback(
    (id: string) => {
      const source = projectsRef.current.find((p) => p.id === id);
      if (!source) return;
      const nowIso = new Date().toISOString();
      const idMap = new Map<string, string>();
      const blocks = source.blocks.map((block) => {
        const newId = uid('b');
        idMap.set(block.id, newId);
        return { ...block, id: newId };
      });
      const sceneMeta: Project['sceneMeta'] = {};
      for (const [key, value] of Object.entries(source.sceneMeta)) {
        const mapped = idMap.get(key);
        if (mapped) sceneMeta[mapped] = { synopsis: value.synopsis };
      }
      const copy: Project = {
        ...source,
        id: uid('script'),
        title: `${source.title} (copy)`,
        blocks,
        sceneMeta,
        shots: remapShotsForCopy(source.shots ?? [], idMap),
        production: remapProductionForCopy(source.production, idMap),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      applyProjects((prev) => [copy, ...prev]);
      revisionsRef.current.set(copy.id, 1);
      dirtyRef.current.add(copy.id);
      void persistProject(copy.id);
      showToast(`Duplicated as “${copy.title}”.`);
    },
    [applyProjects, persistProject, showToast],
  );

  const handleDelete = useCallback(
    async (id: string) => {
      const project = projectsRef.current.find((p) => p.id === id);
      const timer = saveTimers.current.get(id);
      if (timer) {
        window.clearTimeout(timer);
        saveTimers.current.delete(id);
      }
      try {
        await (writeChains.current.get(id) ?? Promise.resolve());
        await deleteProjectFile(id);
        dirtyRef.current.delete(id);
        revisionsRef.current.delete(id);
        applyProjects((prev) => prev.filter((p) => p.id !== id));
        if (project) showToast(`Deleted “${project.title}”.`);
      } catch (error) {
        showToast(`Couldn’t delete the script. ${errorText(error)}`, 'error');
      }
    },
    [applyProjects, showToast],
  );

  const handleExportFountain = useCallback(
    async (project: Project) => {
      try {
        const path = await chooseSavePath(safeFileName(project.title, 'fountain'), 'Fountain screenplay', 'fountain');
        if (!path) return;
        await writeTextFile(path, exportFountain(project));
        showToast(`Exported: ${baseName(path)}`);
      } catch (error) {
        showToast(`Couldn’t export the script. ${errorText(error)}`, 'error');
      }
    },
    [showToast],
  );

  const handleRestoreSample = useCallback(() => {
    const now = new Date();
    const already = projectsRef.current.some((p) => p.id === 'sample-last-ferry');
    const sample = createSampleProject(now, already ? `-${Date.now().toString(36)}` : '');
    sample.createdAt = now.toISOString();
    sample.updatedAt = now.toISOString();
    adoptProject(sample);
  }, [adoptProject]);

  /* ---------------- import ---------------- */

  const handleImport = useCallback(async () => {
    try {
      const picked = await pickAndReadText('Scripts', ['fountain', 'scripto', 'json', 'txt']);
      if (!picked) return;
      const name = baseName(picked.path);
      const text = picked.text.replace(/^\uFEFF/, '');
      let imported: Project;

      const looksLikeJson = /\.(scripto|json)$/i.test(name) || text.trimStart().startsWith('{');
      // JSON imports get a fresh id so an existing script is never overwritten.
      if (looksLikeJson) {
        let raw: unknown;
        try {
          raw = JSON.parse(text);
        } catch {
          throw new Error('That .scripto file isn’t valid JSON.');
        }
        imported = normalizeProject(raw, { newId: true });
      } else {
        const parsed = parseFountain(text);
        if (!parsed.blocks.length) throw new Error('No script text was found in that file.');
        const title = (parsed.titlePage.title || titleFromFileName(name)).trim() || 'Imported screenplay';
        const draft = createProject({ title, template: 'feature', now: new Date() });
        const tp = parsed.titlePage;
        draft.titlePage = {
          ...draft.titlePage,
          ...(tp.author ? { author: tp.author.trim() } : {}),
          ...(tp.credit ? { credit: tp.credit.trim() } : {}),
          ...(tp.basedOn ? { basedOn: tp.basedOn.trim() } : {}),
          ...(tp.draftDate ? { draftDate: tp.draftDate.trim() } : {}),
          ...(tp.contact ? { contact: tp.contact.replace(/\r\n?/g, '\n').trim() } : {}),
        };
        draft.logline = (tp.logline || '').replace(/\s+/g, ' ').trim();
        draft.blocks = parsed.blocks;
        draft.sceneMeta = parsed.sceneMeta;
        imported = draft;
      }

      imported.updatedAt = new Date().toISOString();
      adoptProject(imported);
      showToast(`Imported “${imported.title}”.`);
    } catch (error) {
      showToast(`Couldn’t import that file. ${errorText(error)}`, 'error');
    }
  }, [adoptProject, showToast]);

  /* ---------------- global shortcuts: new script, quit with save ---------------- */

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === 'n') {
        if (document.querySelector('.modal-card')) return;
        event.preventDefault();
        setNewOpen(true);
        return;
      }
      // On Windows and Linux Ctrl+Q reaches the webview directly; macOS goes
      // through the custom application menu instead.
      if (key === 'q' && isTauri() && !closingRef.current) {
        event.preventDefault();
        closingRef.current = true;
        void (async () => {
          try {
            await flushAll();
          } finally {
            try {
              await invoke('quit_app');
            } catch {
              closingRef.current = false;
            }
          }
        })();
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [flushAll]);

  const activeProject = activeId ? projects.find((p) => p.id === activeId) ?? null : null;

  return (
    <>
      {view === 'project' && activeProject ? (
        <EditorView
          key={`${activeProject.id}:${replacedCount}`}
          project={activeProject}
          saveStatus={saveStatus}
          theme={theme}
          settings={settings}
          onBack={handleBack}
          onProjectChange={handleProjectChange}
          onToggleTheme={toggleTheme}
          onShowShortcuts={() => setHelpOpen(true)}
          onOpenSettings={openSettings}
          onNotify={showToast}
        />
      ) : (
        <LibraryView
          projects={projects}
          loading={loading}
          dataDir={dataDir}
          theme={theme}
          modKey={modKey}
          onOpen={(id) => openProject(id)}
          onNew={() => setNewOpen(true)}
          onImport={handleImport}
          onRename={handleRename}
          onDuplicate={handleDuplicate}
          onDelete={(id) => {
            void handleDelete(id);
          }}
          onExportFountain={(project) => {
            void handleExportFountain(project);
          }}
          onRestoreSample={handleRestoreSample}
          onToggleTheme={toggleTheme}
          onShowHelp={() => setHelpOpen(true)}
          onOpenSettings={(section) => openSettings(section ?? 'voice')}
        />
      )}

      <NewScriptModal open={newOpen} onClose={() => setNewOpen(false)} onCreate={handleCreateScript} />

      <ShortcutsModal
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        modKey={modKey}
        theme={theme}
        onToggleTheme={toggleTheme}
        onNewScript={() => setNewOpen(true)}
      />

      <SettingsModal
        open={settingsOpen}
        section={settingsSection}
        settings={settings}
        updater={updater}
        onClose={() => setSettingsOpen(false)}
        onSaved={handleSettingsSaved}
        onCloudChanged={refreshLibrary}
        onNotify={showToast}
      />

      <UpdateBanner
        state={updater.state}
        onRestart={() => void updater.restartAndApply()}
        onDismiss={updater.clearNotice}
      />

      <div className="toast-region" aria-live="polite" aria-atomic="true">
        {toast && (
          <div key={toast.id} className={`toast ${toast.tone === 'error' ? 'is-error' : ''}`} role="status">
            <span className="toast-icon">
              {toast.tone === 'error' ? <CircleAlert size={16} /> : <Check size={16} strokeWidth={2.6} />}
            </span>
            <span>{toast.message}</span>
          </div>
        )}
      </div>
    </>
  );
}
