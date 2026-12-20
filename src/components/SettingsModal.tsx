import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  Check,
  CircleAlert,
  Cpu,
  Download,
  Eye,
  EyeOff,
  LoaderCircle,
  Mic,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppSettings, VoiceStatus } from '../types';
import { DEFAULT_AI_BASE_URL, DEFAULT_AI_MODEL } from '../types';
import {
  aiTest,
  downloadVoiceModel,
  getVoiceStatus,
  isTauri,
} from '../lib/backend';
import type { AppUpdater } from '../lib/useUpdater';
import { Modal } from './Modal';

export type SettingsSection = 'voice' | 'ai' | 'updates';

interface SettingsModalProps {
  open: boolean;
  section: SettingsSection;
  settings: AppSettings;
  updater: AppUpdater;
  onClose: () => void;
  onSaved: (settings: AppSettings) => void | Promise<void>;
  onNotify: (message: string, tone?: 'default' | 'error') => void;
}

type TestState =
  | { status: 'idle' }
  | { status: 'testing' }
  | { status: 'ok'; message: string }
  | { status: 'error'; message: string };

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
  };
}

export function SettingsModal({
  open,
  section,
  settings,
  updater,
  onClose,
  onSaved,
  onNotify,
}: SettingsModalProps) {
  const [form, setForm] = useState<AppSettings>(settings);
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [download, setDownload] = useState<DownloadState>({ active: false, percent: 0, file: '', error: null });
  const [showKey, setShowKey] = useState(false);
  const [test, setTest] = useState<TestState>({ status: 'idle' });
  const [saving, setSaving] = useState(false);
  const [nav, setNav] = useState<SettingsSection>(section);

  const voiceRef = useRef<HTMLDivElement>(null);
  const aiRef = useRef<HTMLDivElement>(null);
  const updatesRef = useRef<HTMLDivElement>(null);
  const tauri = isTauri();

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
    setDownload({ active: false, percent: 0, file: '', error: null });
    void refreshStatus();
    const timer = window.setTimeout(() => {
      const target = section === 'ai' ? aiRef.current : section === 'updates' ? updatesRef.current : voiceRef.current;
      target?.scrollIntoView({ block: 'start', behavior: 'auto' });
    }, 90);
    return () => window.clearTimeout(timer);
  }, [open, section, settings, refreshStatus]);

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
  const scrollTo = (target: SettingsSection) => {
    setNav(target);
    const ref = target === 'ai' ? aiRef : target === 'updates' ? updatesRef : voiceRef;
    ref.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const handleDownload = async () => {
    if (!tauri) {
      setDownload((prev) => ({ ...prev, error: 'Voice dictation is available in the installed Scripto app.' }));
      return;
    }
    setDownload({ active: true, percent: 0, file: 'encoder.onnx', error: null });
    try {
      await downloadVoiceModel();
      await refreshStatus();
      setDownload({ active: false, percent: 100, file: '', error: null });
      onNotify('Speech model installed. Voice dictation is ready.');
    } catch (error) {
      const message = errorText(error);
      setDownload({ active: false, percent: 0, file: '', error: message });
      onNotify(`Couldn't download the speech model. ${message}`, 'error');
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
            <p className="modal-sub">Voice dictation, optional AI context, and app updates. Everything is stored on this device.</p>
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
          <button type="button" className={nav === 'updates' ? 'is-active' : ''} onClick={() => scrollTo('updates')}>
            <RefreshCw size={15} /> Updates
          </button>
        </nav>

        <div className="settings-body">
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
              <div className="settings-card-row">
                <div className="settings-card-copy">
                  <strong>Speech-to-text model</strong>
                  <p>
                    Kroko ASR Community (English), streaming Zipformer · about 71 MB, one-time download. The model runs
                    entirely on this device; your microphone audio never leaves it.
                  </p>
                </div>
                {!modelReady && (
                  <button
                    type="button"
                    className="btn btn-primary settings-action"
                    onClick={handleDownload}
                    disabled={download.active || statusLoading}
                  >
                    {download.active ? (
                      <>
                        <LoaderCircle size={16} className="spin" /> Downloading…
                      </>
                    ) : (
                      <>
                        <Download size={16} /> Download model
                      </>
                    )}
                  </button>
                )}
              </div>

              {download.active && (
                <div className="settings-progress" role="progressbar" aria-valuenow={Math.round(download.percent)} aria-valuemin={0} aria-valuemax={100}>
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

              {modelReady && (
                <div className="settings-model-facts">
                  <span>
                    <Check size={14} /> Installed and ready
                  </span>
                  <span>Runs offline</span>
                  <span>Version {status?.modelVersion ?? 'voice-model-v1'}</span>
                </div>
              )}
              {statusLoading && !status && <p className="settings-muted">Checking speech model…</p>}
              {!tauri && (
                <p className="settings-muted">
                  Voice dictation runs in the installed Scripto app. This browser preview shows the settings screen only.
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
                <p>Optional. Let DeepSeek read the scene before deciding what each spoken line becomes.</p>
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

              <div className={`settings-ai-fields ${form.voiceAi.enabled ? '' : 'is-disabled'}`}>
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
