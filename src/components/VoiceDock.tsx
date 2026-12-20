import { Check, Cpu, Mic, Settings2, Sparkles, X } from 'lucide-react';

export type VoiceDockPhase = 'loading' | 'listening' | 'finishing';
export type VoiceDockMode = 'ai' | 'local' | 'fallback';

interface VoiceDockProps {
  phase: VoiceDockPhase;
  partial: string;
  level: number;
  mode: VoiceDockMode;
  title?: string;
  onDone: () => void;
  onDiscard: () => void;
  onOpenSettings: () => void;
}

const BAR_WEIGHTS = [0.42, 0.74, 1, 0.86, 0.62, 0.9, 0.5];

export function VoiceDock({
  phase,
  partial,
  level,
  mode,
  title,
  onDone,
  onDiscard,
  onOpenSettings,
}: VoiceDockProps) {
  const waiting = phase === 'loading' || phase === 'finishing';
  const listening = phase === 'listening';

  let status = 'Listening…';
  let body = 'Speak naturally — action, dialogue and cues land as you pause.';
  if (phase === 'loading') {
    body = 'The speech model runs on this device. Your audio never leaves it.';
  } else if (phase === 'finishing') {
    body = partial || 'One moment while the last words land on the page…';
  } else if (partial) {
    status = 'Hearing you…';
    body = partial;
  }

  const modeLabel = mode === 'ai' ? 'DeepSeek context' : mode === 'fallback' ? 'Local fallback · Settings' : 'On-device · Add AI';
  const ModeIcon = mode === 'ai' ? Sparkles : Cpu;

  return (
    <section className={`voice-dock phase-${phase}`} aria-label="Voice dictation" aria-live="polite">
      <div className="voice-dock-orb" aria-hidden="true">
        <span className={`voice-orb ${waiting ? 'is-waiting' : ''}`}>
          <Mic size={18} />
        </span>
        <div className={`voice-bars ${waiting ? 'is-waiting' : ''}`}>
          {BAR_WEIGHTS.map((weight, index) => {
            const height = waiting
              ? 14 + Math.round(weight * 16)
              : 7 + Math.round(Math.min(1, level * weight * 1.35) * 27);
            return (
              <span
                key={index}
                style={{
                  height: `${height}px`,
                  animationDelay: `${index * 85}ms`,
                }}
              />
            );
          })}
        </div>
      </div>

      <div className="voice-dock-copy">
        <div className="voice-dock-topline">
          <span className="voice-dock-status">
            <i aria-hidden="true" /> {title || status}
          </span>
          <button
            type="button"
            className={`voice-mode-chip is-${mode}`}
            onClick={onOpenSettings}
            title={
              mode === 'ai'
                ? 'Finalized lines are sent to your configured DeepSeek endpoint for context-aware formatting. Audio stays on this device. Click for settings.'
                : mode === 'fallback'
                  ? 'The AI endpoint was unavailable, so this line used the on-device formatter. Click to check AI settings.'
                  : 'Using on-device rules only. Click to add your DeepSeek key in Settings so freeform descriptions become scenes, action and dialogue.'
            }
          >
            <ModeIcon size={12} /> {modeLabel}
          </button>
        </div>
        <p className={`voice-dock-text ${partial && listening ? 'is-partial' : ''}`}>{body}</p>
      </div>

      <div className="voice-dock-actions">
        <button
          type="button"
          className="voice-dock-icon"
          onClick={onOpenSettings}
          aria-label="Voice and AI settings"
          title="Voice & AI settings"
        >
          <Settings2 size={18} />
        </button>
        <button type="button" className="voice-dock-discard" onClick={onDiscard} title="Stop and discard the unfinished line">
          <X size={17} />
          <span>Discard</span>
        </button>
        <button
          type="button"
          className="voice-dock-done"
          onClick={onDone}
          disabled={phase === 'finishing'}
          title="Finish and place any remaining words"
        >
          {phase === 'finishing' ? <span className="voice-done-spinner" aria-hidden="true" /> : <Check size={17} strokeWidth={2.6} />}
          <span>{phase === 'finishing' ? 'Finishing…' : 'Done'}</span>
        </button>
      </div>
    </section>
  );
}
