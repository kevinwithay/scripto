import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  Check,
  CircleAlert,
  Cloud,
  CloudCheck,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  LoaderCircle,
  Mic,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppSettings, VoiceStatus } from '../types';
import {
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  DEFAULT_IMAGE_BASE_URL,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_IMAGE_SIZE,
  ELEMENT_META,
  IMAGE_SIZE_OPTIONS,
} from '../types';
import { classifyDictation, type VoiceBlock } from '../lib/dictation';
import { parseAiClassification } from '../lib/aiFormat';
import {
  CLOUD_ORIGIN,
  cloudVerifyKey,
  flushCloudQueue,
  getCloudKey,
  isValidCloudKey,
  pendingCloudChanges,
  setCloudKey,
} from '../lib/cloud';
import {
  aiPreview,
  aiTest,
  downloadVoiceModel,
  getVoiceStatus,
  isTauri,
  setVoiceEngine,
} from '../lib/backend';
import type { AppUpdater } from '../lib/useUpdater';
import { Modal } from './Modal';

export type SettingsSection = 'voice' | 'ai' | 'sync' | 'updates';

interface SettingsModalProps {
  open: boolean;
  section: SettingsSection;
  settings: AppSettings;
  updater: AppUpdater;
  onClose: () => void;
  onSaved: (settings: AppSettings) => void | Promise<void>;
  onCloudChanged: () => void | Promise<void>;
  onNotify: (message: string, tone?: 'default' | 'error') => void;
}

type TestState =
  | { status: 'idle' }
  | { status: 'testing' }
  | { status: 'ok'; message: string }
  | { status: 'error'; message: string };

const SAMPLE_PREVIEW_TEXT =
  'We open on an exterior shot of a school at night. Two kids are running across the yard, and one of the characters called Sam says to the other, wait up.';

interface VoiceEngineChoice {
  id: string;
  name: string;
  tag: string;
  tone: 'fast' | 'balanced' | 'accurate';
  detail: string;
  sizeMb: number;
}

const VOICE_ENGINES: VoiceEngineChoice[] = [
  {
    id: 'kroko-en',
    name: 'Kroko Zipformer',
    tag: 'Fast · streaming',
    tone: 'fast',
    detail: 'Community English model. Shows live words while you speak and lands each line after a short pause.',
    sizeMb: 71,
  },
  {
    id: 'whisper-base-en',
    name: 'Whisper Base English',
    tag: 'Balanced',
    tone: 'balanced',
    detail: 'OpenAI Whisper int8. Usually better with names and fast or messy speech; formats each phrase after you pause.',
    sizeMb: 161,
  },
  {
    id: 'whisper-small-en',
    name: 'Whisper Small English',
    tag: 'Most accurate',
    tone: 'accurate',
    detail: 'OpenAI Whisper Small int8. The best accuracy of the three, with a little more wait after each pause.',
    sizeMb: 376,
  },
];

interface TryPreviewState {
  source: 'ai' | 'local';
  blocks: VoiceBlock[];
  pendingCue: boolean;
  model?: string;
  note?: string;
}

interface DownloadState {
  active: boolean;
  percent: number;
  file: string;
  error: string | null;
}

function errorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return 'Something went wrong.';
}

function normalizeForm(form: AppSettings): AppSettings {
  return {
    ...form,
    voiceAi: {
      ...form.voiceAi,
      apiKey: form.voiceAi.apiKey.trim(),
      baseUrl: form.voiceAi.baseUrl.trim().replace(/\/+$/, '') || DEFAULT_AI_BASE_URL,
      model: form.voiceAi.model.trim() || DEFAULT_AI_MODEL,
    },
    imageAi: {
      ...form.imageAi,
      baseUrl: form.imageAi.baseUrl.trim().replace(/\/+$/, '') || DEFAULT_IMAGE_BASE_URL,
      model: form.imageAi.model.trim() || DEFAULT_IMAGE_MODEL,
      size: IMAGE_SIZE_OPTIONS.some((option) => option.value === form.imageAi.size)
        ? form.imageAi.size
        : DEFAULT_IMAGE_SIZE,
    },
  };
}

export function SettingsModal({
  open,
  section,
  settings,
  updater,
  onClose,
  onSaved,
  onCloudChanged,
  onNotify,
}: SettingsModalProps) {
  const [form, setForm] = useState<AppSettings>(settings);
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [download, setDownload] = useState<DownloadState>({ active: false, percent: 0, file: '', error: null });
  const [downloadEngine, setDownloadEngine] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [test, setTest] = useState<TestState>({ status: 'idle' });
  const [tryText, setTryText] = useState(SAMPLE_PREVIEW_TEXT);
  const [tryBusy, setTryBusy] = useState<'ai' | 'local' | null>(null);
  const [tryPreview, setTryPreview] = useState<TryPreviewState | null>(null);
  const [tryError, setTryError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [nav, setNav] = useState<SettingsSection>(section);
  const [syncKeyInput, setSyncKeyInput] = useState('');
  const [syncKeySaved, setSyncKeySaved] = useState('');
  const [showSyncKey, setShowSyncKey] = useState(false);
  const [syncBusy, setSyncBusy] = useState<'connect' | 'disconnect' | 'sync' | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncPending, setSyncPending] = useState(0);

  const bodyRef = useRef<HTMLDivElement>(null);
  const voiceRef = useRef<HTMLElement>(null);
  const aiRef = useRef<HTMLElement>(null);
  const syncRef = useRef<HTMLElement>(null);
  const updatesRef = useRef<HTMLElement>(null);
  const tauri = isTauri();

  const scrollToSection = useCallback((target: SettingsSection, behavior: ScrollBehavior = 'smooth') => {
    const body = bodyRef.current;
    const element =
      target === 'ai'
        ? aiRef.current
        : target === 'sync'
          ? syncRef.current
          : target === 'updates'
            ? updatesRef.current
            : voiceRef.current;
    if (!body || !element) return;
    const delta = element.getBoundingClientRect().top - body.getBoundingClientRect().top;
    body.scrollTo({ top: Math.max(0, body.scrollTop + delta - 8), behavior });
  }, []);

  const refreshStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const next = await getVoiceStatus();
      setStatus(next);
    } catch {
      setStatus(null);
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setForm(settings);
    setNav(section);
    setTest({ status: 'idle' });
    setTryBusy(null);
    setTryPreview(null);
    setTryError(null);
    setDownload({ active: false, percent: 0, file: '', error: null });
    setDownloadEngine(null);
    const key = getCloudKey();
    setSyncKeyInput(key);
    setSyncKeySaved(key);
    setShowSyncKey(false);
    setSyncBusy(null);
    setSyncError(null);
    setSyncPending(pendingCloudChanges());
    void refreshStatus();
    const timer = window.setTimeout(() => {
      scrollToSection(section, 'auto');
    }, 90);
    return () => window.clearTimeout(timer);
  }, [open, section, settings, refreshStatus, scrollToSection]);

  // Live download progress from Rust.
  useEffect(() => {
    if (!open || !tauri) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<{ percent: number; file: string; stage: string }>('voice://download', (event) => {
      if (event.payload.stage === 'downloading' || event.payload.stage === 'done') {
        setDownload((prev) =>
          prev.active || event.payload.stage === 'done'
            ? { ...prev, percent: Math.max(0, Math.min(100, event.payload.percent)), file: event.payload.file }
            : prev,
        );
      }
    }).then((un) => {
      if (disposed) un();
      else unlisten = un;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [open, tauri]);

  const aiConfigured = form.voiceAi.enabled && form.voiceAi.apiKey.trim().length > 0;
  const hasAiKey = form.voiceAi.apiKey.trim().length > 0;
  const scrollTo = (target: SettingsSection) => {
    setNav(target);
    scrollToSection(target, 'smooth');
  };

  const handleDownload = async (engineId: string) => {
    const choice = VOICE_ENGINES.find((engine) => engine.id === engineId);
    if (!tauri) {
      setDownload((prev) => ({ ...prev, error: 'Voice dictation is available in the installed Scripto app.' }));
      return;
    }
    setDownloadEngine(engineId);
    setDownload({ active: true, percent: 0, file: '', error: null });
    try {
      await downloadVoiceModel(engineId);
      await refreshStatus();
      setDownloadEngine(null);
      setDownload({ active: false, percent: 100, file: '', error: null });
      onNotify(`${choice?.name ?? 'Speech model'} installed and selected for dictation.`);
    } catch (error) {
      const message = errorText(error);
      setDownloadEngine(null);
      setDownload({ active: false, percent: 0, file: '', error: message });
      onNotify(`Couldn't download the speech model. ${message}`, 'error');
    }
  };

  const handleSelectEngine = async (engineId: string) => {
    const choice = VOICE_ENGINES.find((engine) => engine.id === engineId);
    if (!tauri) return;
    try {
      await setVoiceEngine(engineId);
      await refreshStatus();
      onNotify(`${choice?.name ?? 'Speech model'} is now used for dictation.`);
    } catch (error) {
      onNotify(errorText(error), 'error');
    }
  };

  const handleTest = async () => {
    if (!form.voiceAi.apiKey.trim()) {
      setTest({ status: 'error', message: 'Paste your OpenCode Go API key first.' });
      return;
    }
    setTest({ status: 'testing' });
    try {
      const normalized = normalizeForm(form);
      const reply = await aiTest(normalized.voiceAi, normalized.sessionId || settings.sessionId);
      setTest({ status: 'ok', message: `Connected — ${reply.trim().slice(0, 40) || 'ready'}` });
    } catch (error) {
      setTest({ status: 'error', message: errorText(error) });
    }
  };

  const handleTryLocal = () => {
    const text = tryText.trim();
    if (!text) {
      setTryError('Type or paste what you would say first.');
      return;
    }
    const local = classifyDictation(text, { pendingCue: false });
    setTryError(null);
    setTryPreview({ source: 'local', blocks: local.blocks, pendingCue: local.pendingCue });
  };

  const handleTryAi = async () => {
    const text = tryText.trim();
    if (!text) {
      setTryError('Type or paste what you would say first.');
      return;
    }
    if (!form.voiceAi.apiKey.trim()) {
      setTryError('Paste your OpenCode Go API key above first.');
      return;
    }
    setTryBusy('ai');
    setTryError(null);
    setTryPreview(null);
    const normalized = normalizeForm(form);
    try {
      const reply = await aiPreview(
        normalized.voiceAi,
        normalized.sessionId || settings.sessionId,
        text,
        { pendingCue: false, recentBlocks: [] },
      );
      const parsed = parseAiClassification(reply.content, { pendingCue: false });
      if (!parsed) {
        const local = classifyDictation(text, { pendingCue: false });
        setTryError('The AI replied, but not with usable screenplay blocks. The on-device result is shown instead.');
        setTryPreview({ source: 'local', blocks: local.blocks, pendingCue: local.pendingCue });
        return;
      }
      setTryPreview({
        source: 'ai',
        blocks: parsed.blocks,
        pendingCue: parsed.pendingCue,
        model: reply.model,
      });
    } catch (error) {
      const local = classifyDictation(text, { pendingCue: false });
      setTryError(errorText(error));
      setTryPreview({
        source: 'local',
        blocks: local.blocks,
        pendingCue: local.pendingCue,
        note: 'AI unavailable — on-device result',
      });
    } finally {
      setTryBusy(null);
    }
  };

  const handleConnectCloud = async () => {
    const candidate = syncKeyInput.trim();
    if (!isValidCloudKey(candidate)) {
      setSyncError('Use at least 8 characters for your sync key.');
      return;
    }
    setSyncBusy('connect');
    setSyncError(null);
    try {
      await cloudVerifyKey(candidate);
      setCloudKey(candidate);
      setSyncKeySaved(candidate);
      await flushCloudQueue().catch(() => undefined);
      await onCloudChanged();
      setSyncPending(pendingCloudChanges());
      onNotify('Cloud sync is on. Every change now saves to your private workspace.');
    } catch (error) {
      setSyncError(
        `${errorText(error)} Check your connection and try again — your key was not saved.`,
      );
    } finally {
      setSyncBusy(null);
    }
  };

  const handleDisconnectCloud = async () => {
    setSyncBusy('disconnect');
    setSyncError(null);
    try {
      setCloudKey('');
      setSyncKeyInput('');
      setSyncKeySaved('');
      await onCloudChanged();
      setSyncPending(pendingCloudChanges());
      onNotify('Cloud sync is off. Scripts stay available on this device.');
    } catch (error) {
      setSyncError(errorText(error));
    } finally {
      setSyncBusy(null);
    }
  };

  const handleSyncNow = async () => {
    setSyncBusy('sync');
    setSyncError(null);
    try {
      await flushCloudQueue();
      await onCloudChanged();
      setSyncPending(pendingCloudChanges());
      onNotify('Synced across your devices.');
    } catch (error) {
      setSyncError(errorText(error));
      setSyncPending(pendingCloudChanges());
    } finally {
      setSyncBusy(null);
    }
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSaved(normalizeForm(form));
    } catch (error) {
      onNotify(`Couldn't save settings. ${errorText(error)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const updateState = updater.state;
  const updateStatusText = useMemo(() => {
    switch (updateState.phase) {
      case 'checking':
        return 'Checking GitHub Releases for a newer version…';
      case 'available':
        return `Version ${updateState.version} is available. Preparing the download…`;
      case 'downloading':
        return `Downloading and installing ${updateState.version ?? 'the update'}${updateState.percent !== undefined ? ` — ${updateState.percent}%` : '…'}`;
      case 'ready':
        return `Version ${updateState.version ?? 'new'} is installed and ready. Restart Scripto to finish.`;
      case 'up-to-date':
        return updateState.message || 'You’re on the latest version.';
      case 'error':
        return updateState.message || 'The update check failed.';
      default:
        return null;
    }
  }, [updateState]);

  const modelReady = status?.modelInstalled ?? false;

  return (
    <Modal open={open} onClose={onClose} className="settings-modal" labelledBy="settings-heading" hideClose>
      <div className="settings-shell">
        <header className="settings-head">
          <div>
            <p className="eyebrow">Scripto</p>
            <h2 id="settings-heading">Settings</h2>
            <p className="modal-sub">Voice dictation, AI context, cloud sync and app updates.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={21} />
          </button>
        </header>

        <nav className="settings-nav" aria-label="Settings sections">
          <button type="button" className={nav === 'voice' ? 'is-active' : ''} onClick={() => scrollTo('voice')}>
            <Mic size={15} /> Voice dictation
          </button>
          <button type="button" className={nav === 'ai' ? 'is-active' : ''} onClick={() => scrollTo('ai')}>
            <Sparkles size={15} /> AI context
          </button>
          <button type="button" className={nav === 'sync' ? 'is-active' : ''} onClick={() => scrollTo('sync')}>
            <Cloud size={15} /> Cloud sync
          </button>
          <button type="button" className={nav === 'updates' ? 'is-active' : ''} onClick={() => scrollTo('updates')}>
            <RefreshCw size={15} /> Updates
          </button>
        </nav>

        <div className="settings-body" ref={bodyRef}>
          {/* ------------------------------------------------ voice */}
          <section ref={voiceRef} className="settings-section" aria-labelledby="settings-voice-title">
            <div className="settings-section-head">
              <span className="settings-icon">
                <Mic size={18} />
              </span>
              <div>
                <h3 id="settings-voice-title">Voice dictation</h3>
                <p>Speak naturally and watch screenplay blocks appear as you pause.</p>
              </div>
              {modelReady ? (
                <span className="settings-state is-ok">
                  <Check size={13} strokeWidth={2.8} /> Ready
                </span>
              ) : (
                <span className="settings-state is-off">Not installed</span>
              )}
            </div>

            <div className="settings-card">
              <div className="settings-card-copy settings-engine-intro">
                <strong>Speech-to-text engine</strong>
                <p>
                  Choose how your voice is transcribed. Each model downloads once and runs entirely on this device;
                  your microphone audio never leaves it.
                </p>
              </div>

              <div className="settings-engines" role="radiogroup" aria-label="Speech-to-text engine">
                {VOICE_ENGINES.map((engine) => {
                  const info = status?.engines.find((item) => item.id === engine.id);
                  const installed = info?.installed ?? false;
                  const selected = status?.engine === engine.id;
                  const busy = download.active && downloadEngine === engine.id;
                  const sizeMb = info ? Math.round(info.sizeBytes / 1_000_000) : engine.sizeMb;
                  return (
                    <div
                      key={engine.id}
                      className={`settings-engine ${selected ? 'is-selected' : ''} ${installed ? 'is-installed' : ''}`}
                      data-testid={`voice-engine-${engine.id}`}
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        className="settings-engine-pick"
                        disabled={!tauri || !installed || selected || Boolean(status?.active) || download.active}
                        onClick={() => void handleSelectEngine(engine.id)}
                        title={
                          !tauri
                            ? 'Available in the installed app'
                            : !installed
                              ? 'Download this model first'
                              : selected
                                ? 'Currently used for dictation'
                                : 'Use this model for dictation'
                        }
                      >
                        <span className="settings-engine-radio" aria-hidden="true">
                          {selected && <Check size={13} strokeWidth={3} />}
                        </span>
                        <span className="settings-engine-copy">
                          <strong>
                            {engine.name}
                            <span className={`settings-engine-tag is-${engine.tone}`}>{engine.tag}</span>
                          </strong>
                          <span className="settings-engine-detail">{engine.detail}</span>
                          <span className="settings-engine-meta">
                            About {sizeMb} MB one-time download{installed ? ' · Installed' : ''}
                          </span>
                        </span>
                      </button>

                      {!installed ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm settings-engine-download"
                          data-testid={`voice-engine-download-${engine.id}`}
                          onClick={() => void handleDownload(engine.id)}
                          disabled={!tauri || download.active || statusLoading}
                        >
                          {busy ? (
                            <>
                              <LoaderCircle size={15} className="spin" /> Downloading…
                            </>
                          ) : (
                            <>
                              <Download size={15} /> Download
                            </>
                          )}
                        </button>
                      ) : selected ? (
                        <span className="settings-engine-active" data-testid={`voice-engine-active-${engine.id}`}>
                          <Check size={14} strokeWidth={2.8} /> Active
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm settings-engine-download"
                          onClick={() => void handleSelectEngine(engine.id)}
                          disabled={!tauri || Boolean(status?.active) || download.active}
                        >
                          Use
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {download.active && (
                <div
                  className="settings-progress"
                  role="progressbar"
                  aria-valuenow={Math.round(download.percent)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div className="settings-progress-track">
                    <span style={{ width: `${download.percent}%` }} />
                  </div>
                  <span className="settings-progress-label">{Math.round(download.percent)}%</span>
                </div>
              )}

              {download.error && (
                <p className="settings-inline-error" role="alert">
                  <CircleAlert size={15} /> {download.error}
                </p>
              )}

              {modelReady && status && (
                <div className="settings-model-facts">
                  <span>
                    <Check size={14} /> Ready to dictate
                  </span>
                  <span>Runs offline</span>
                  <span>Model {status.modelVersion}</span>
                </div>
              )}
              {statusLoading && !status && <p className="settings-muted">Checking speech models…</p>}
              {status?.active && (
                <p className="settings-muted">Finish the current dictation before switching engines.</p>
              )}
              {!tauri && (
                <p className="settings-muted">
                  Voice dictation runs in the installed Scripto app. The web version is for writing, editing,
                  preview and export.
                </p>
              )}
            </div>
          </section>

          {/* ------------------------------------------------ AI */}
          <section ref={aiRef} className="settings-section" aria-labelledby="settings-ai-title">
            <div className="settings-section-head">
              <span className="settings-icon is-ai">
                <Sparkles size={18} />
              </span>
              <div>
                <h3 id="settings-ai-title">AI context</h3>
                <p>Optional. Powers spoken-line formatting, shot lists, concept visuals and producer sheets. Add your key once below.</p>
              </div>
              <span className={`settings-state ${aiConfigured ? 'is-ai' : 'is-off'}`}>
                {aiConfigured ? 'Configured' : 'Off'}
              </span>
            </div>

            <div className="settings-card">
              <label className="settings-switch-row">
                <span>
                  <strong>Use AI to format spoken lines</strong>
                  <small>
                    Each finalized line (text only, never audio) is sent with a few recent blocks to your endpoint. If
                    it is slow, offline or returns something odd, the on-device formatter takes over for that line.
                  </small>
                </span>
                <input
                  type="checkbox"
                  className="switch-input"
                  checked={form.voiceAi.enabled}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      voiceAi: { ...prev.voiceAi, enabled: e.target.checked },
                    }))
                  }
                  aria-label="Use AI to format spoken lines"
                />
              </label>

              <div className="settings-ai-fields">
                <div className="settings-provider-line">
                  <span className="settings-provider-badge">
                    <Sparkles size={13} /> OpenCode Go · DeepSeek V4.1 Flash
                  </span>
                  <span className="settings-provider-note">Low cost per line · your own key</span>
                </div>

                <label className="field">
                  <span className="field-label">
                    API key <span className="field-optional">stored only on this device</span>
                  </span>
                  <div className="settings-key-wrap">
                    <input
                      data-autofocus={section === 'ai' ? true : undefined}
                      className="text-input settings-key-input"
                      type={showKey ? 'text' : 'password'}
                      value={form.voiceAi.apiKey}
                      onChange={(e) => {
                        setTest({ status: 'idle' });
                        setForm((prev) => ({
                          ...prev,
                          voiceAi: { ...prev.voiceAi, apiKey: e.target.value },
                        }));
                      }}
                      placeholder="Paste your OpenCode Go API key"
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="icon-btn settings-eye"
                      onClick={() => setShowKey((v) => !v)}
                      aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    >
                      {showKey ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </label>

                <div className="field-row">
                  <label className="field">
                    <span className="field-label">Endpoint</span>
                    <input
                      className="text-input settings-mono-input"
                      type="url"
                      value={form.voiceAi.baseUrl}
                      onChange={(e) => {
                        setTest({ status: 'idle' });
                        setForm((prev) => ({
                          ...prev,
                          voiceAi: { ...prev.voiceAi, baseUrl: e.target.value },
                        }));
                      }}
                      placeholder={DEFAULT_AI_BASE_URL}
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </label>
                  <label className="field settings-model-field">
                    <span className="field-label">Model</span>
                    <input
                      className="text-input settings-mono-input"
                      type="text"
                      value={form.voiceAi.model}
                      onChange={(e) => {
                        setTest({ status: 'idle' });
                        setForm((prev) => ({
                          ...prev,
                          voiceAi: { ...prev.voiceAi, model: e.target.value },
                        }));
                      }}
                      placeholder={DEFAULT_AI_MODEL}
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </label>
                </div>

                <div className="settings-test-row">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleTest}
                    disabled={!tauri || test.status === 'testing' || !form.voiceAi.enabled || !form.voiceAi.apiKey.trim()}
                    title={!tauri ? 'Available in the installed app' : undefined}
                  >
                    {test.status === 'testing' ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
                    {test.status === 'testing' ? 'Testing…' : 'Test connection'}
                  </button>
                  {test.status === 'ok' && (
                    <span className="settings-test-result is-ok" role="status">
                      <Check size={14} strokeWidth={2.6} /> {test.message}
                    </span>
                  )}
                  {test.status === 'error' && (
                    <span className="settings-test-result is-error" role="alert">
                      <CircleAlert size={14} /> {test.message}
                    </span>
                  )}
                  {test.status === 'idle' && (
                    <span className="settings-test-hint">
                      {tauri ? 'Sends one tiny test line to check the key and model.' : 'Connect and test in the installed app.'}
                    </span>
                  )}
                </div>

                <p className="settings-privacy">
                  <ShieldCheck size={15} />
                  <span>
                    Your key is saved in Scripto’s local settings file, never in project files. With AI enabled, line
                    text is sent to the endpoint above; audio always stays on this device. OpenCode Go requires the{' '}
                    <code>x-opencode-session</code> header, which Scripto sends as a random per-install ID.
                  </span>
                </p>
              </div>

              <div className="settings-try" data-testid="ai-try">
                <div className="settings-try-head">
                  <strong>Try it with text first</strong>
                  <span>
                    Type what you would say (or paste a transcript) and preview how the AI formats it before you
                    dictate. Nothing leaves this panel except the text you type.
                  </span>
                </div>
                <label className="sr-only" htmlFor="settings-try-text">
                  Text to preview
                </label>
                <textarea
                  id="settings-try-text"
                  className="text-input settings-try-input"
                  data-testid="ai-try-input"
                  rows={3}
                  value={tryText}
                  onChange={(e) => {
                    setTryText(e.target.value);
                    setTryError(null);
                  }}
                  placeholder="e.g. Interior coffee shop night, rain drums on the awning. Mara says softly, you came."
                  spellCheck
                />
                <div className="settings-try-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    data-testid="ai-try-run"
                    onClick={() => void handleTryAi()}
                    disabled={!tauri || tryBusy !== null || !tryText.trim() || !form.voiceAi.apiKey.trim()}
                    title={
                      !tauri
                        ? 'Available in the installed app'
                        : !form.voiceAi.apiKey.trim()
                          ? 'Paste your OpenCode Go API key first'
                          : undefined
                    }
                  >
                    {tryBusy === 'ai' ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
                    {tryBusy === 'ai' ? 'Formatting…' : 'Format with AI'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    data-testid="ai-try-local"
                    onClick={handleTryLocal}
                    disabled={tryBusy !== null || !tryText.trim()}
                    title="Preview the offline rules that run when AI is off or unavailable"
                  >
                    {tryBusy === 'local' ? <LoaderCircle size={15} className="spin" /> : <Cpu size={15} />}
                    On-device result
                  </button>
                  {!tauri && <span className="settings-test-hint">Try AI in the installed app.</span>}
                  {tauri && !form.voiceAi.apiKey.trim() && (
                    <span className="settings-test-hint">Add your API key above to try the AI.</span>
                  )}
                </div>

                {tryError && (
                  <p className="settings-try-error" role="alert">
                    <CircleAlert size={14} /> {tryError}
                  </p>
                )}

                {tryPreview && (
                  <div className="settings-try-result" data-testid="ai-try-result" data-source={tryPreview.source}>
                    <div className="settings-try-result-head">
                      <span className={`settings-try-badge is-${tryPreview.source}`}>
                        {tryPreview.source === 'ai' ? <Sparkles size={12} /> : <Cpu size={12} />}
                        {tryPreview.source === 'ai'
                          ? `AI result${tryPreview.model ? ` · ${tryPreview.model}` : ''}`
                          : tryPreview.note || 'On-device result'}
                      </span>
                      {tryPreview.pendingCue && (
                        <span className="settings-try-pending">Next line is treated as dialogue for this cue</span>
                      )}
                    </div>
                    <ol className="settings-try-blocks">
                      {tryPreview.blocks.map((block, index) => (
                        <li key={`${block.type}-${index}`} className={`settings-try-block is-${block.type}`}>
                          <span className="settings-try-type">{ELEMENT_META[block.type].label}</span>
                          <span className="settings-try-text">{block.text}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </div>

            <div className="settings-card settings-visual-card" data-testid="ai-visuals">
              <div className="settings-card-row">
                <div className="settings-card-copy">
                  <strong>
                    <ImageIcon size={15} /> Shot lists &amp; concept visuals
                  </strong>
                  <p>
                    The same API key powers the shot list, concept frames and producer-sheet extraction. Scripto sends
                    your script excerpt to the chat model to draft shots, layers and production needs, then sends a
                    shot’s prompt to the image model below when you press Generate visual. Nothing is generated until
                    you ask.
                  </p>
                </div>
                <span className={`settings-state ${hasAiKey ? 'is-ai' : 'is-off'}`}>
                  {hasAiKey ? 'Key ready' : 'Needs key'}
                </span>
              </div>

              <div className="settings-visual-grid">
                <label className="field settings-visual-endpoint">
                  <span className="field-label">Image endpoint</span>
                  <input
                    className="text-input settings-mono-input"
                    type="url"
                    value={form.imageAi.baseUrl}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, imageAi: { ...prev.imageAi, baseUrl: e.target.value } }))
                    }
                    placeholder={DEFAULT_IMAGE_BASE_URL}
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                <label className="field">
                  <span className="field-label">Image model</span>
                  <input
                    className="text-input settings-mono-input"
                    type="text"
                    value={form.imageAi.model}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, imageAi: { ...prev.imageAi, model: e.target.value } }))
                    }
                    placeholder={DEFAULT_IMAGE_MODEL}
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                <label className="field">
                  <span className="field-label">Frame size</span>
                  <select
                    className="text-input settings-size-select"
                    value={form.imageAi.size}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, imageAi: { ...prev.imageAi, size: e.target.value } }))
                    }
                  >
                    {IMAGE_SIZE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <p className="settings-visual-note">
                <ShieldCheck size={15} />
                <span>
                  OpenCode image models bill to your OpenCode balance and are not included in a Go subscription. To use
                  another provider, point the endpoint at an OpenAI-compatible Images API. Every concept prompt stays
                  editable and copyable in the Shots tab for use in any other image tool.
                </span>
              </p>
            </div>
          </section>

          {/* ------------------------------------------------ cloud sync */}
          <section ref={syncRef} className="settings-section" aria-labelledby="settings-sync-title" data-testid="settings-sync">
            <div className="settings-section-head">
              <span className="settings-icon is-sync">
                <Cloud size={18} />
              </span>
              <div>
                <h3 id="settings-sync-title">Cloud sync</h3>
                <p>Autosave every script to your own Cloudflare workspace and continue on any device.</p>
              </div>
              <span className={`settings-state ${syncKeySaved ? 'is-ok' : 'is-off'}`} data-testid="sync-state">
                {syncKeySaved ? (
                  <>
                    <Check size={13} strokeWidth={2.8} /> On
                  </>
                ) : (
                  'Off'
                )}
              </span>
            </div>

            <div className="settings-card">
              <div className="settings-card-copy">
                <strong>Private sync key</strong>
                <p>
                  Scripto never stores this key on the server — your workspace is derived from it. Enter the same key
                  (at least 8 characters) on scripto-app.pages.dev, in another browser, or under Settings → Cloud sync
                  in the installed app, and every device opens the same library. A long phrase you don’t use anywhere
                  else works well.
                </p>
              </div>

              <label className="field">
                <span className="field-label">
                  Sync key <span className="field-optional">kept on this device only</span>
                </span>
                <div className="settings-key-wrap">
                  <input
                    className="text-input settings-key-input"
                    data-testid="sync-key-input"
                    type={showSyncKey ? 'text' : 'password'}
                    value={syncKeyInput}
                    onChange={(e) => {
                      setSyncError(null);
                      setSyncKeyInput(e.target.value);
                    }}
                    placeholder="At least 8 characters"
                    autoComplete="off"
                    spellCheck={false}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && syncKeyInput.trim() !== syncKeySaved) {
                        e.preventDefault();
                        void handleConnectCloud();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="icon-btn settings-eye"
                    onClick={() => setShowSyncKey((v) => !v)}
                    aria-label={showSyncKey ? 'Hide sync key' : 'Show sync key'}
                  >
                    {showSyncKey ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </label>

              {syncError && (
                <p className="settings-inline-error" role="alert" data-testid="sync-error">
                  <CircleAlert size={15} /> {syncError}
                </p>
              )}

              <div className="settings-test-row">
                {syncKeySaved ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      data-testid="sync-now"
                      onClick={() => void handleSyncNow()}
                      disabled={syncBusy !== null}
                    >
                      {syncBusy === 'sync' ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
                      {syncBusy === 'sync' ? 'Syncing…' : 'Sync now'}
                    </button>
                    {syncKeyInput.trim() !== syncKeySaved && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleConnectCloud()}
                        disabled={syncBusy !== null || !syncKeyInput.trim()}
                      >
                        {syncBusy === 'connect' ? <LoaderCircle size={15} className="spin" /> : <CloudCheck size={15} />}
                        Use this key
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      data-testid="sync-disconnect"
                      onClick={() => void handleDisconnectCloud()}
                      disabled={syncBusy !== null}
                    >
                      Disconnect
                    </button>
                    <span className="settings-test-hint" data-testid="sync-pending">
                      {syncPending > 0
                        ? `${syncPending} change${syncPending === 1 ? '' : 's'} waiting to sync`
                        : 'Every change is saved to your cloud workspace'}
                    </span>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      data-testid="sync-connect"
                      onClick={() => void handleConnectCloud()}
                      disabled={syncBusy !== null || !syncKeyInput.trim()}
                    >
                      {syncBusy === 'connect' ? <LoaderCircle size={15} className="spin" /> : <CloudCheck size={15} />}
                      {syncBusy === 'connect' ? 'Connecting…' : 'Connect cloud sync'}
                    </button>
                    <span className="settings-test-hint">
                      {syncKeyInput.trim() && isValidCloudKey(syncKeyInput)
                        ? `Connects to ${CLOUD_ORIGIN.replace(/^https:\/\//, '')}`
                        : 'Without a key, scripts stay in this browser only.'}
                    </span>
                  </>
                )}
              </div>

              <p className="settings-privacy">
                <ShieldCheck size={15} />
                <span>
                  Autosave writes to the cloud about half a second after you stop typing. If the connection drops,
                  edits are kept on this device and pushed the moment it returns. Your DeepSeek API key and voice
                  models are never uploaded.
                </span>
              </p>
            </div>
          </section>

          {/* ------------------------------------------------ updates */}
          <section ref={updatesRef} className="settings-section" aria-labelledby="settings-updates-title">
            <div className="settings-section-head">
              <span className="settings-icon is-update">
                <RefreshCw size={18} />
              </span>
              <div>
                <h3 id="settings-updates-title">App updates</h3>
                <p>New versions arrive from GitHub Releases and install themselves in the background.</p>
              </div>
              <span className="settings-state is-off">
                {updateState.currentVersion ? `v${updateState.currentVersion}` : 'desktop'}
              </span>
            </div>

            <div className="settings-card">
              <label className="settings-switch-row">
                <span>
                  <strong>Install updates automatically</strong>
                  <small>
                    Checks GitHub Releases shortly after launch and every six hours while Scripto is open. Updates
                    download and install by themselves; you only confirm the restart. On Android, updates install from a
                    new APK on GitHub Releases.
                  </small>
                </span>
                <input
                  type="checkbox"
                  className="switch-input"
                  checked={form.autoUpdate}
                  onChange={(e) => setForm((prev) => ({ ...prev, autoUpdate: e.target.checked }))}
                  aria-label="Install updates automatically"
                />
              </label>

              <div className="settings-update-row">
                <div className="settings-update-copy">
                  <strong>
                    Current version
                    <span className="settings-version-pill">
                      {updateState.currentVersion ? `v${updateState.currentVersion}` : '—'}
                    </span>
                  </strong>
                  {updateStatusText ? (
                    <p
                      className={`settings-update-status ${
                        updateState.phase === 'error' ? 'is-error' : updateState.phase === 'ready' ? 'is-ok' : ''
                      }`}
                      role="status"
                    >
                      {updateState.phase === 'checking' || updateState.phase === 'downloading' ? (
                        <LoaderCircle size={14} className="spin" />
                      ) : updateState.phase === 'ready' ? (
                        <Check size={14} strokeWidth={2.6} />
                      ) : updateState.phase === 'error' ? (
                        <CircleAlert size={14} />
                      ) : null}
                      {updateStatusText}
                    </p>
                  ) : (
                    <p className="settings-muted">
                      {updater.canSelfUpdate
                        ? 'Scripto checks for updates quietly on its own.'
                        : updater.android
                          ? 'Android updates are installed from GitHub Releases. Download the latest APK there.'
                          : 'Updates are delivered in the installed desktop or Android app.'}
                    </p>
                  )}
                  {updateState.notes && (updateState.phase === 'ready' || updateState.phase === 'downloading') && (
                    <p className="settings-update-notes">{updateState.notes.split('\n')[0]}</p>
                  )}
                </div>

                {updateState.phase === 'ready' ? (
                  <button type="button" className="btn btn-primary" onClick={() => void updater.restartAndApply()}>
                    <RefreshCw size={16} /> Restart &amp; update
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary settings-action"
                    onClick={() => void updater.checkNow()}
                    disabled={updateState.phase === 'checking' || updateState.phase === 'downloading' || updateState.phase === 'available'}
                  >
                    {updateState.phase === 'checking' || updateState.phase === 'downloading' || updateState.phase === 'available' ? (
                      <LoaderCircle size={16} className="spin" />
                    ) : (
                      <RefreshCw size={16} />
                    )}
                    Check now
                  </button>
                )}
              </div>

              <p className="settings-update-foot">
                <Cpu size={14} />
                Signed release artifacts · updates are refused if the signature does not match Scripto’s public key.
              </p>
            </div>
          </section>
        </div>

        <footer className="settings-foot">
          <p>
            {aiConfigured
              ? 'DeepSeek context is on for your next dictation.'
              : 'Dictation works without AI, using the on-device formatter.'}
          </p>
          <div className="settings-foot-actions">
            <button type="button" className="btn btn-quiet" onClick={onClose} disabled={saving}>
              Close
            </button>
            <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
              {saving ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}
              {saving ? 'Saving…' : 'Save settings'}
            </button>
          </div>
        </footer>
      </div>
    </Modal>
  );
}
