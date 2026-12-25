import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  Check,
  CircleAlert,
  CircleHelp,
  Clapperboard,
  ClipboardList,
  FileDown,
  FileText,
  LayoutGrid,
  LoaderCircle,
  Mic,
  Moon,
  MoreHorizontal,
  ScanText,
  Search,
  Settings,
  SquarePen,
  Sun,
} from 'lucide-react';
import { listen } from '@tauri-apps/api/event';
import type {
  AppSettings,
  Block,
  ElementType,
  Project,
  ProjectTab,
  SaveStatus,
  Theme,
} from '../types';
import { analyzeScript, uid } from '../lib/screenplay';
import {
  aiClassify,
  getVoiceStatus,
  isTauri,
  startVoice,
  stopVoice,
} from '../lib/backend';
import { classifyDictation, type DictationContext, type VoiceBlock } from '../lib/dictation';
import { parseAiClassification } from '../lib/aiFormat';
import { VoiceDock, type VoiceDockMode, type VoiceDockPhase } from '../components/VoiceDock';
import type { SettingsSection } from '../components/SettingsModal';
import type { HistoryMode, FocusRequest } from '../components/BlockEditor';
import { WriteView } from './WriteView';
import { OutlineView } from './OutlineView';
import { BreakdownView } from './BreakdownView';
import { ShotsView } from './ShotsView';
import { ProduceView } from './ProduceView';
import { TitlePageModal } from '../components/TitlePageModal';
import { PreviewModal } from '../components/PreviewModal';

interface EditorViewProps {
  project: Project;
  saveStatus: SaveStatus;
  theme: Theme;
  settings: AppSettings;
  onBack: () => void;
  onProjectChange: (next: Project) => void;
  onToggleTheme: () => void;
  onShowShortcuts: () => void;
  onOpenSettings: (section: SettingsSection) => void;
  onNotify: (message: string, tone?: 'default' | 'error') => void;
}

function pendingCueAt(blocks: Block[], index: number): boolean {
  let i = index;
  while (i >= 0) {
    const type = blocks[i].type;
    if (type === 'character') return true;
    if (type === 'parenthetical') {
      i -= 1;
      continue;
    }
    return false;
  }
  return false;
}

function voiceErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return 'Something went wrong.';
}

const VOICE_BUFFER_MS = 950;
const WHISPER_BUFFER_MS = 150;

const TABS: { id: ProjectTab; label: string; icon: typeof SquarePen }[] = [
  { id: 'write', label: 'Write', icon: SquarePen },
  { id: 'outline', label: 'Outline', icon: LayoutGrid },
  { id: 'breakdown', label: 'Breakdown', icon: ScanText },
  { id: 'shots', label: 'Shots', icon: Clapperboard },
  { id: 'produce', label: 'Produce', icon: ClipboardList },
];

export function EditorView({
  project,
  saveStatus,
  theme,
  settings,
  onBack,
  onProjectChange,
  onToggleTheme,
  onShowShortcuts,
  onOpenSettings,
  onNotify,
}: EditorViewProps) {
  const [tab, setTab] = useState<ProjectTab>('write');
  const [activeId, setActiveIdState] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const nonceRef = useRef(0);
  const [scrollRequest, setScrollRequest] = useState<{ id: string; nonce: number; instant?: boolean } | null>(null);
  const scrollNonceRef = useRef(0);

  const [titleOpen, setTitleOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [findQuery, setFindQuery] = useState<string | null>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  const projectRef = useRef(project);
  projectRef.current = project;

  const pastRef = useRef<Block[][]>([]);
  const futureRef = useRef<Block[][]>([]);
  const lastCoalesceRef = useRef<number | null>(null);

  const setActive = useCallback((id: string | null) => {
    activeIdRef.current = id;
    setActiveIdState(id);
  }, []);

  const requestFocus = useCallback((id: string, caret: 'start' | 'end' | number = 'end') => {
    nonceRef.current += 1;
    setFocusRequest({ id, caret, nonce: nonceRef.current });
  }, []);

  // The Write view unmounts behind the other tabs. Remember the caret on the
  // way out and return to it, instead of replaying an old focus request.
  const leftAtRef = useRef<{ id: string; caret: number } | null>(null);
  const switchTab = (next: ProjectTab) => {
    if (next === tab) return;
    if (tab === 'write') {
      const el = document.querySelector<HTMLTextAreaElement>('.script-block.is-active .script-input');
      leftAtRef.current = el && activeIdRef.current ? { id: activeIdRef.current, caret: el.selectionStart } : null;
    }
    if (next === 'write') {
      const id = activeIdRef.current;
      setFocusRequest(null);
      setScrollRequest(null);
      if (id && window.matchMedia('(pointer: coarse)').matches) {
        // Do not raise the on-screen keyboard just for changing tabs.
        scrollNonceRef.current += 1;
        setScrollRequest({ id, nonce: scrollNonceRef.current, instant: true });
      } else if (id) {
        nonceRef.current += 1;
        const caret = leftAtRef.current?.id === id ? leftAtRef.current.caret : 'end';
        setFocusRequest({ id, caret, nonce: nonceRef.current, instant: true });
      }
    }
    setTab(next);
  };

  const patchProject = useCallback(
    (patch: Partial<Project>) => {
      const next = { ...projectRef.current, ...patch };
      projectRef.current = next;
      onProjectChange(next);
    },
    [onProjectChange],
  );

  const commitBlocks = useCallback(
    (next: Block[], history: HistoryMode) => {
      const current = projectRef.current;
      const now = performance.now();
      const canCoalesce =
        history === 'coalesce' &&
        lastCoalesceRef.current !== null &&
        now - lastCoalesceRef.current < 800;
      if (!canCoalesce) {
        pastRef.current.push(current.blocks);
        if (pastRef.current.length > 120) pastRef.current.shift();
      }
      futureRef.current = [];
      lastCoalesceRef.current = history === 'coalesce' ? now : null;
      patchProject({ blocks: next });
    },
    [patchProject],
  );

  const undo = useCallback(() => {
    if (!pastRef.current.length) return;
    const current = projectRef.current;
    const prev = pastRef.current.pop() as Block[];
    futureRef.current.push(current.blocks);
    lastCoalesceRef.current = null;
    let nextActive = activeIdRef.current;
    if (!nextActive || !prev.some((b) => b.id === nextActive)) {
      nextActive = prev[0]?.id ?? null;
      setActive(nextActive);
    }
    patchProject({ blocks: prev });
  }, [patchProject, setActive]);

  const redo = useCallback(() => {
    if (!futureRef.current.length) return;
    const current = projectRef.current;
    const next = futureRef.current.pop() as Block[];
    pastRef.current.push(current.blocks);
    lastCoalesceRef.current = null;
    let nextActive = activeIdRef.current;
    if (!nextActive || !next.some((b) => b.id === nextActive)) {
      nextActive = next[0]?.id ?? null;
      setActive(nextActive);
    }
    patchProject({ blocks: next });
  }, [patchProject, setActive]);

  const changeType = useCallback(
    (type: ElementType) => {
      const current = projectRef.current;
      const active = activeIdRef.current;
      const targetId =
        active && current.blocks.some((b) => b.id === active) ? active : current.blocks[0]?.id;
      if (!targetId) return;
      const next = current.blocks.map((b) => (b.id === targetId ? { ...b, type } : b));
      commitBlocks(next, 'push');
      setActive(targetId);
      requestFocus(targetId, 'end');
    },
    [commitBlocks, requestFocus, setActive],
  );

  const addScene = useCallback(
    (openWrite: boolean) => {
      const current = projectRef.current;
      const heading: Block = { id: uid('b'), type: 'scene_heading', text: '' };
      const action: Block = { id: uid('b'), type: 'action', text: '' };
      commitBlocks([...current.blocks, heading, action], 'push');
      if (openWrite) setTab('write');
      setActive(heading.id);
      requestFocus(heading.id, 'start');
    },
    [commitBlocks, requestFocus, setActive],
  );

  const openScene = useCallback(
    (id: string) => {
      setTab('write');
      setActive(id);
      requestFocus(id, 'end');
    },
    [requestFocus, setActive],
  );

  const changeSynopsis = useCallback(
    (id: string, synopsis: string) => {
      const current = projectRef.current;
      patchProject({ sceneMeta: { ...current.sceneMeta, [id]: { synopsis } } });
    },
    [patchProject],
  );

  const handleTitleSave = useCallback(
    (patch: {
      title: string;
      logline: string;
      titlePage: Project['titlePage'];
      includeTitlePage: boolean;
    }) => {
      patchProject(patch);
      setTitleOpen(false);
    },
    [patchProject],
  );


  /* ---------------------------------------------------------------- */
  /* Voice dictation                                                   */
  /* ---------------------------------------------------------------- */

  const voiceSettingsRef = useRef(settings);
  voiceSettingsRef.current = settings;

  const [voicePhase, setVoicePhase] = useState<'idle' | VoiceDockPhase>('idle');
  const voicePhaseRef = useRef<'idle' | VoiceDockPhase>('idle');
  const [voicePartial, setVoicePartial] = useState('');
  const [voiceBuffered, setVoiceBuffered] = useState('');
  const voiceBufferRef = useRef('');
  const voiceBufferTimerRef = useRef<number | null>(null);
  const voiceBufferMsRef = useRef(VOICE_BUFFER_MS);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [voiceMode, setVoiceMode] = useState<VoiceDockMode>('local');
  const voiceAnchorRef = useRef<string | null>(null);
  const pendingCueRef = useRef(false);
  const voiceDiscardRef = useRef(false);
  const voiceSessionRef = useRef(0);
  const voiceQueueRef = useRef<Promise<void>>(Promise.resolve());
  const voiceAiBlockedUntilRef = useRef(0);
  const voiceStartingRef = useRef(false);

  const setVoicePhaseBoth = useCallback((phase: 'idle' | VoiceDockPhase) => {
    voicePhaseRef.current = phase;
    setVoicePhase(phase);
  }, []);

  const insertVoiceBlocks = useCallback(
    (incoming: VoiceBlock[], nextPending: boolean) => {
      const cur = projectRef.current;
      let anchor = voiceAnchorRef.current;
      if (!anchor || !cur.blocks.some((b) => b.id === anchor)) {
        anchor = cur.blocks[cur.blocks.length - 1]?.id ?? null;
      }
      if (!anchor) return;
      const index = cur.blocks.findIndex((b) => b.id === anchor);
      if (index < 0) return;
      const anchorBlock = cur.blocks[index];

      let nextBlocks: Block[];
      let lastId: string;
      if (anchorBlock.text === '') {
        // The first spoken block takes the place of an empty placeholder.
        const [first, ...rest] = incoming;
        const added: Block[] = rest.map((b) => ({ id: uid('b'), type: b.type, text: b.text }));
        const replacement: Block[] = [{ ...anchorBlock, type: first.type, text: first.text }, ...added];
        nextBlocks = [...cur.blocks.slice(0, index), ...replacement, ...cur.blocks.slice(index + 1)];
        lastId = replacement[replacement.length - 1].id;
      } else {
        const added: Block[] = incoming.map((b) => ({ id: uid('b'), type: b.type, text: b.text }));
        nextBlocks = [...cur.blocks.slice(0, index + 1), ...added, ...cur.blocks.slice(index + 1)];
        lastId = added[added.length - 1].id;
      }

      voiceAnchorRef.current = lastId;
      pendingCueRef.current = nextPending;
      commitBlocks(nextBlocks, 'push');
      setActive(lastId);
      scrollNonceRef.current += 1;
      setScrollRequest({ id: lastId, nonce: scrollNonceRef.current });
    },
    [commitBlocks, setActive],
  );

  const processVoiceUtterance = useCallback(
    async (text: string, generation: number) => {
      if (generation !== voiceSessionRef.current) return;
      const cur = projectRef.current;
      let anchorIndex = voiceAnchorRef.current ? cur.blocks.findIndex((b) => b.id === voiceAnchorRef.current) : -1;
      if (anchorIndex < 0) anchorIndex = cur.blocks.length - 1;
      let nearestScene: string | undefined;
      for (let i = Math.min(anchorIndex, cur.blocks.length - 1); i >= 0; i -= 1) {
        const block = cur.blocks[i];
        if (block.type === 'scene_heading' && block.text.trim()) {
          nearestScene = block.text.trim();
          break;
        }
      }
      const ctxBefore: DictationContext = {
        pendingCue: pendingCueRef.current,
        currentScene: nearestScene,
      };
      const recentBlocks = cur.blocks
        .slice(Math.max(0, anchorIndex - 5), anchorIndex + 1)
        .filter((b) => b.text.trim())
        .slice(-6)
        .map((b) => ({ type: b.type, text: b.text }));

      const ai = voiceSettingsRef.current.voiceAi;
      const aiReady = ai.enabled && ai.apiKey.trim().length > 0;
      const aiAllowed = aiReady && Date.now() >= voiceAiBlockedUntilRef.current;
      let result: { blocks: VoiceBlock[]; pendingCue: boolean } | null = null;

      if (aiAllowed) {
        try {
          const reply = await aiClassify(text, { pendingCue: ctxBefore.pendingCue, recentBlocks });
          if (generation !== voiceSessionRef.current) return;
          const parsed = parseAiClassification(reply.content, ctxBefore);
          if (parsed) {
            result = parsed;
            setVoiceMode('ai');
          } else {
            voiceAiBlockedUntilRef.current = Date.now() + 15_000;
            setVoiceMode('fallback');
          }
        } catch (error) {
          console.warn('Scripto AI context fell back to the on-device formatter:', error);
          voiceAiBlockedUntilRef.current = Date.now() + 30_000;
          if (generation !== voiceSessionRef.current) return;
          setVoiceMode('fallback');
        }
      } else if (!aiReady) {
        setVoiceMode('local');
      }

      if (!result) {
        const local = classifyDictation(text, ctxBefore);
        result = { blocks: local.blocks, pendingCue: local.pendingCue };
      }
      if (generation !== voiceSessionRef.current) return;
      if (!result.blocks.length) {
        pendingCueRef.current = result.pendingCue;
        return;
      }
      insertVoiceBlocks(result.blocks, result.pendingCue);
    },
    [insertVoiceBlocks],
  );

  /** Send the buffered speech (one or more endpoint chunks) to be formatted. */
  const flushVoiceBuffer = useCallback(() => {
    if (voiceBufferTimerRef.current !== null) {
      window.clearTimeout(voiceBufferTimerRef.current);
      voiceBufferTimerRef.current = null;
    }
    const combined = voiceBufferRef.current.replace(/\s+/g, ' ').trim();
    voiceBufferRef.current = '';
    setVoiceBuffered('');
    if (!combined || voiceDiscardRef.current) return;
    const generation = voiceSessionRef.current;
    voiceQueueRef.current = voiceQueueRef.current
      .then(() => processVoiceUtterance(combined, generation))
      .catch((error) => console.warn('Scripto could not format spoken words:', error));
  }, [processVoiceUtterance]);

  const handleVoiceFinal = useCallback(
    (text: string) => {
      if (voiceDiscardRef.current) return;
      const trimmed = text.replace(/\s+/g, ' ').trim();
      setVoicePartial('');
      if (!trimmed) return;
      // The recognizer commits on short pauses. Hold the finalized chunks for
      // a moment so a sentence split across two endpoints still reaches the
      // formatter as one complete thought.
      voiceBufferRef.current = voiceBufferRef.current ? `${voiceBufferRef.current} ${trimmed}` : trimmed;
      setVoiceBuffered(voiceBufferRef.current);
      if (voiceBufferTimerRef.current !== null) window.clearTimeout(voiceBufferTimerRef.current);
      voiceBufferTimerRef.current = window.setTimeout(() => {
        voiceBufferTimerRef.current = null;
        flushVoiceBuffer();
      }, voiceBufferMsRef.current);
    },
    [flushVoiceBuffer],
  );

  const handleVoiceState = useCallback(
    (payload: { state: string; message?: string }) => {
      if (payload.state === 'loading') {
        if (voicePhaseRef.current === 'loading' || voicePhaseRef.current === 'listening') setVoicePhaseBoth('loading');
      } else if (payload.state === 'listening') {
        if (voicePhaseRef.current !== 'idle') {
          setVoicePhaseBoth('listening');
          setVoiceLevel(0);
        }
      } else if (payload.state === 'stopped') {
        flushVoiceBuffer();
        setVoicePhaseBoth('idle');
        setVoicePartial('');
        setVoiceLevel(0);
      } else if (payload.state === 'error') {
        flushVoiceBuffer();
        setVoicePhaseBoth('idle');
        setVoicePartial('');
        setVoiceLevel(0);
        onNotify(payload.message || 'Voice dictation stopped unexpectedly.', 'error');
      }
    },
    [flushVoiceBuffer, onNotify, setVoicePhaseBoth],
  );

  const finishDictation = useCallback(() => {
    const phase = voicePhaseRef.current;
    if (phase !== 'listening' && phase !== 'loading') return;
    setVoicePhaseBoth('finishing');
    setVoiceLevel(0);
    void stopVoice(true).catch((error) => {
      setVoicePhaseBoth('idle');
      onNotify(`Could not finish dictation. ${voiceErrorMessage(error)}`, 'error');
    });
  }, [onNotify, setVoicePhaseBoth]);

  const discardDictation = useCallback(() => {
    const phase = voicePhaseRef.current;
    voiceDiscardRef.current = true;
    voiceSessionRef.current += 1;
    if (voiceBufferTimerRef.current !== null) {
      window.clearTimeout(voiceBufferTimerRef.current);
      voiceBufferTimerRef.current = null;
    }
    voiceBufferRef.current = '';
    setVoiceBuffered('');
    setVoicePartial('');
    setVoiceLevel(0);
    if (phase !== 'idle') {
      setVoicePhaseBoth('finishing');
      void stopVoice(false).catch(() => {
        setVoicePhaseBoth('idle');
      });
    }
  }, [setVoicePhaseBoth]);

  const toggleDictation = useCallback(async () => {
    const phase = voicePhaseRef.current;
    if (phase === 'finishing') return;
    if (phase === 'listening' || phase === 'loading') {
      finishDictation();
      return;
    }
    if (voiceStartingRef.current) return;
    voiceStartingRef.current = true;
    try {
      let status;
      try {
        status = await getVoiceStatus();
      } catch {
        onOpenSettings('voice');
        return;
      }
      if (!status.supported || !status.modelInstalled) {
        onOpenSettings('voice');
        return;
      }
      // Whisper decodes each completed phrase, so there is no split-endpoint
      // chunking to smooth over; land its finals almost immediately.
      voiceBufferMsRef.current = status.engine?.startsWith('whisper') ? WHISPER_BUFFER_MS : VOICE_BUFFER_MS;

      // Choose where the dictation lands: after the focused block, or in
      // place of an empty placeholder (or at the end of the script).
      const cur = projectRef.current;
      let anchorIndex = activeIdRef.current ? cur.blocks.findIndex((b) => b.id === activeIdRef.current) : -1;
      if (anchorIndex < 0) {
        anchorIndex = cur.blocks.length - 1;
        let firstEmpty = anchorIndex;
        while (firstEmpty > 0 && cur.blocks[firstEmpty].text === '') firstEmpty -= 1;
        if (cur.blocks[firstEmpty]?.text === '') anchorIndex = firstEmpty;
      }
      voiceAnchorRef.current = cur.blocks[anchorIndex]?.id ?? null;
      pendingCueRef.current = pendingCueAt(cur.blocks, anchorIndex);
      voiceDiscardRef.current = false;
      voiceSessionRef.current += 1;
      voiceAiBlockedUntilRef.current = 0;
      const ai = voiceSettingsRef.current.voiceAi;
      setVoiceMode(ai.enabled && ai.apiKey.trim() ? 'ai' : 'local');
      if (voiceBufferTimerRef.current !== null) {
        window.clearTimeout(voiceBufferTimerRef.current);
        voiceBufferTimerRef.current = null;
      }
      voiceBufferRef.current = '';
      setVoiceBuffered('');
      setVoicePartial('');
      setVoiceLevel(0);
      // Put the caret away so the on-screen keyboard does not cover the voice dock.
      if (document.activeElement instanceof HTMLTextAreaElement) document.activeElement.blur();

      // Android needs the runtime RECORD_AUDIO grant before native capture
      // opens. Going through getUserMedia triggers the system prompt; the
      // native microphone stream is started right afterwards.
      if (/Android/i.test(navigator.userAgent)) {
        try {
          const stream = await navigator.mediaDevices?.getUserMedia({ audio: true });
          stream?.getTracks().forEach((track) => track.stop());
        } catch {
          // If this is refused, start_voice reports the native error below.
        }
      }

      if (voicePhaseRef.current !== 'idle') return;
      setVoicePhaseBoth('loading');
      try {
        await startVoice();
      } catch (error) {
        setVoicePhaseBoth('idle');
        onNotify(`Couldn't start dictation. ${voiceErrorMessage(error)}`, 'error');
      }
    } finally {
      voiceStartingRef.current = false;
    }
  }, [finishDictation, onNotify, onOpenSettings, setVoicePhaseBoth]);

  const handleActiveBlockChange = useCallback(
    (id: string) => {
      setActive(id);
      const phase = voicePhaseRef.current;
      if ((phase === 'listening' || phase === 'loading') && voiceAnchorRef.current !== id) {
        const cur = projectRef.current;
        const index = cur.blocks.findIndex((b) => b.id === id);
        if (index >= 0) {
          voiceAnchorRef.current = id;
          pendingCueRef.current = pendingCueAt(cur.blocks, index);
        }
      }
    },
    [setActive],
  );

  const handleVoiceFinalRef = useRef(handleVoiceFinal);
  handleVoiceFinalRef.current = handleVoiceFinal;
  const handleVoiceStateRef = useRef(handleVoiceState);
  handleVoiceStateRef.current = handleVoiceState;

  // Voice events from the Rust speech worker.
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisteners: (() => void)[] = [];
    void Promise.all([
      listen<{ text: string }>('voice://partial', (event) => {
        if (voicePhaseRef.current !== 'idle' && !voiceDiscardRef.current) setVoicePartial(event.payload.text);
      }),
      listen<{ text: string }>('voice://final', (event) => {
        if (!voiceDiscardRef.current) handleVoiceFinalRef.current(event.payload.text);
      }),
      listen<{ level: number }>('voice://level', (event) => {
        if (voicePhaseRef.current === 'listening') setVoiceLevel(event.payload.level);
      }),
      listen<{ state: string; message?: string }>('voice://state', (event) => {
        handleVoiceStateRef.current(event.payload);
      }),
    ]).then((listeners) => {
      if (disposed) listeners.forEach((un) => un());
      else unlisteners = listeners;
    });
    return () => {
      disposed = true;
      unlisteners.forEach((un) => un());
    };
  }, []);

  // Release the microphone if the editor goes away.
  useEffect(
    () => () => {
      if (voiceBufferTimerRef.current !== null) window.clearTimeout(voiceBufferTimerRef.current);
      if (voicePhaseRef.current !== 'idle') void stopVoice(false).catch(() => undefined);
    },
    [],
  );

  // Close dictation cleanly before dialogs open.
  useEffect(() => {
    if ((titleOpen || previewOpen) && voicePhaseRef.current !== 'idle') discardDictation();
  }, [titleOpen, previewOpen, discardDictation]);

  // Leaving the Write view ends the current dictation.
  useEffect(() => {
    if (tab !== 'write' && voicePhaseRef.current !== 'idle') finishDictation();
  }, [tab, finishDictation]);

  // Cmd/Ctrl + Shift + M toggles dictation.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('.modal-card')) return;
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || !event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== 'm') return;
      event.preventDefault();
      void toggleDictation();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleDictation]);

  const analysis = useMemo(
    () => analyzeScript(project),
    // Only blocks and scene notes affect the breakdown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project.blocks, project.sceneMeta],
  );

  // Document-level undo/redo for the editor (skipped while a dialog is open).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('.modal-card')) return;
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.altKey) return;
      // Other text fields (title, synopsis) keep their own undo.
      const field = event.target;
      if (
        (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
        !field.classList.contains('script-input') &&
        !field.closest('.find-bar')
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (key === 'y') {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  const openFind = useCallback(() => {
    const el = document.querySelector<HTMLTextAreaElement>('.script-block.is-active .script-input');
    const selected = el ? el.value.slice(el.selectionStart, el.selectionEnd) : '';
    setTab('write');
    setFindQuery(selected.includes('\n') ? '' : selected);
  }, []);

  // Find and replace (Cmd/Ctrl + F).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('.modal-card')) return;
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'f') return;
      event.preventDefault();
      const open = document.querySelector<HTMLInputElement>('.find-bar input');
      if (open) {
        open.focus();
        open.select();
      } else {
        openFind();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openFind]);

  // Preview & export shortcut (Cmd/Ctrl + Shift + E).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('.modal-card')) return;
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || !event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== 'e') return;
      event.preventDefault();
      setPreviewOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!moreOpen) return;
    const close = (event: PointerEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) setMoreOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [moreOpen]);

  const canUndo = pastRef.current.length > 0;
  const canRedo = futureRef.current.length > 0;
  const voiceActive = voicePhase === 'loading' || voicePhase === 'listening';
  const showVoiceDock = tab === 'write' && voicePhase !== 'idle';

  const openSettingsFromDock = () => {
    if (voicePhaseRef.current !== 'idle') discardDictation();
    onOpenSettings('voice');
  };

  const handleBackClick = () => {
    if (voicePhaseRef.current !== 'idle') discardDictation();
    onBack();
  };

  const voicePreview = [voiceBuffered, voicePartial].filter(Boolean).join(' ');
  const voiceDock = showVoiceDock ? (
    <VoiceDock
      phase={voicePhase as VoiceDockPhase}
      partial={voicePreview}
      level={voiceLevel}
      mode={voiceMode}
      title={voicePhase === 'finishing' ? 'Finishing…' : undefined}
      onDone={finishDictation}
      onDiscard={discardDictation}
      onOpenSettings={openSettingsFromDock}
    />
  ) : null;

  return (
    <div className="editor-shell">
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="icon-btn topbar-back" onClick={handleBackClick} aria-label="Back to library" title="Back to library">
            <ArrowLeft size={20} />
          </button>
          <div className="topbar-title">
            <input
              className="topbar-title-input"
              value={project.title}
              onChange={(e) => patchProject({ title: e.target.value })}
              onBlur={() => {
                if (!projectRef.current.title.trim()) patchProject({ title: 'Untitled screenplay' });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              style={{ width: `${Math.min(Math.max(project.title.length + 1, 7), 30)}ch` }}
              maxLength={120}
              aria-label="Project title"
              spellCheck={false}
              autoComplete="off"
            />
            <span className={`save-status is-${saveStatus}`} role="status" aria-live="polite">
              {saveStatus === 'saving' ? (
                <LoaderCircle size={13} className="spin" />
              ) : saveStatus === 'error' ? (
                <CircleAlert size={13} />
              ) : (
                <Check size={13} strokeWidth={2.6} />
              )}
              {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? 'Not saved' : 'Saved'}
            </span>
          </div>
        </div>

        <nav className="view-tabs" role="tablist" aria-label="Project views">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`view-tab ${tab === id ? 'is-active' : ''}`}
              onClick={() => switchTab(id)}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </nav>

        <div className="topbar-actions">
          <button
            type="button"
            className={`btn btn-voice ${voiceActive ? 'is-active' : ''} ${voicePhase === 'finishing' ? 'is-finishing' : ''}`}
            onClick={() => void toggleDictation()}
            disabled={voicePhase === 'finishing'}
            aria-pressed={voiceActive}
            aria-label={voiceActive ? 'Finish voice dictation' : 'Start voice dictation'}
            title={voiceActive ? 'Finish dictation and place the last words' : `Dictate (${/Mac|iPhone|iPad/i.test(navigator.userAgent) ? '⌘⇧M' : 'Ctrl+Shift+M'})`}
          >
            {voicePhase === 'loading' || voicePhase === 'finishing' ? (
              <LoaderCircle size={17} className="spin" />
            ) : (
              <Mic size={17} />
            )}
            <span className="voice-trigger-label">
              {voicePhase === 'finishing' ? 'Finishing' : voiceActive ? 'Done' : 'Dictate'}
            </span>
          </button>
          <button type="button" className="btn btn-ghost topbar-titlepage" onClick={() => setTitleOpen(true)}>
            <FileText size={16} />
            <span>Title page</span>
          </button>
          <button type="button" className="btn btn-primary topbar-preview" onClick={() => setPreviewOpen(true)}>
            <FileDown size={17} />
            <span>Preview &amp; export</span>
          </button>
          <div className="more-wrap" ref={moreRef}>
            <button
              type="button"
              className={`icon-btn more-btn ${moreOpen ? 'is-open' : ''}`}
              aria-label="More options"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
            >
              <MoreHorizontal size={20} />
            </button>
            {moreOpen && (
              <div className="more-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    openFind();
                  }}
                >
                  <Search size={16} /> Find and replace
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    setTitleOpen(true);
                  }}
                >
                  <FileText size={16} /> Title page
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenSettings('voice');
                  }}
                >
                  <Settings size={16} /> Voice &amp; AI settings
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onShowShortcuts();
                  }}
                >
                  <CircleHelp size={16} /> Keyboard shortcuts
                </button>
                <div className="menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onToggleTheme();
                  }}
                >
                  {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
                  {theme === 'dark' ? 'Switch to daylight' : 'Switch to night desk'}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="editor-stage">
        {tab === 'write' && (
          <WriteView
            blocks={project.blocks}
            sceneMeta={project.sceneMeta}
            activeBlockId={activeId}
            focusRequest={focusRequest}
            scrollRequest={scrollRequest}
            voiceDock={voiceDock}
            findQuery={findQuery}
            onOpenFind={openFind}
            onCloseFind={() => setFindQuery(null)}
            pageCount={analysis.layout.pageCount}
            wordCount={analysis.layout.wordCount}
            canUndo={canUndo}
            canRedo={canRedo}
            onBlocksChange={commitBlocks}
            onActiveBlockChange={handleActiveBlockChange}
            onChangeType={changeType}
            onAddScene={() => addScene(false)}
            onRequestFocus={requestFocus}
            onUndo={undo}
            onRedo={redo}
          />
        )}
        {tab === 'outline' && (
          <OutlineView
            sceneRows={analysis.sceneRows}
            onSynopsisChange={changeSynopsis}
            onOpenScene={openScene}
            onAddScene={() => addScene(true)}
          />
        )}
        {tab === 'breakdown' && <BreakdownView analysis={analysis} onOpenScene={openScene} />}
        {tab === 'shots' && (
          <ShotsView
            project={project}
            analysis={analysis}
            settings={settings}
            onChangeShots={(shots) => patchProject({ shots })}
            onOpenSettings={onOpenSettings}
            onOpenScene={openScene}
            onOpenWrite={() => switchTab('write')}
            onNotify={onNotify}
          />
        )}
        {tab === 'produce' && (
          <ProduceView
            project={project}
            analysis={analysis}
            settings={settings}
            onChangeProduction={(production) => patchProject({ production })}
            onOpenSettings={onOpenSettings}
            onOpenScene={openScene}
            onOpenWrite={() => switchTab('write')}
            onNotify={onNotify}
          />
        )}
      </main>

      <nav className="mobile-tabbar" role="tablist" aria-label="Project views">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`mobile-tab ${tab === id ? 'is-active' : ''}`}
            onClick={() => switchTab(id)}
          >
            <Icon size={20} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <TitlePageModal
        open={titleOpen}
        project={project}
        onClose={() => setTitleOpen(false)}
        onSave={handleTitleSave}
      />

      <PreviewModal
        open={previewOpen}
        project={project}
        onClose={() => setPreviewOpen(false)}
        onUpdateIncludeTitle={(include) => patchProject({ includeTitlePage: include })}
        onToast={onNotify}
      />

    </div>
  );
}
