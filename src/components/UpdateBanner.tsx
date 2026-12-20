import { CircleAlert, LoaderCircle, RefreshCw, Sparkles, X } from 'lucide-react';
import type { UpdateState } from '../types';

interface UpdateBannerProps {
  state: UpdateState;
  onRestart: () => void;
  onDismiss: () => void;
}

/**
 * Small, non-blocking update card. Downloads happen in the background; the
 * writer only sees it while an update is being prepared, when it's ready to
 * restart, or when a manual check reports a problem.
 */
export function UpdateBanner({ state, onRestart, onDismiss }: UpdateBannerProps) {
  const visible =
    state.phase === 'available' ||
    state.phase === 'downloading' ||
    state.phase === 'ready' ||
    state.phase === 'error';
  if (!visible) return null;

  const percent = state.percent;
  return (
    <aside
      className={`update-banner is-${state.phase}`}
      role="status"
      aria-live="polite"
      aria-label="Scripto update"
    >
      <span className="update-banner-icon" aria-hidden="true">
        {state.phase === 'ready' ? (
          <Sparkles size={18} />
        ) : state.phase === 'error' ? (
          <CircleAlert size={18} />
        ) : (
          <LoaderCircle size={18} className="spin" />
        )}
      </span>
      <div className="update-banner-copy">
        {state.phase === 'downloading' || state.phase === 'available' ? (
          <>
            <strong>Updating Scripto{state.version ? ` to v${state.version}` : ''}…</strong>
            <span className="update-banner-sub">
              {percent !== undefined ? `Downloading ${percent}% · you can keep writing` : 'Preparing the download · you can keep writing'}
            </span>
            {percent !== undefined && (
              <span className="update-progress" aria-hidden="true">
                <i style={{ width: `${Math.max(3, percent)}%` }} />
              </span>
            )}
          </>
        ) : state.phase === 'ready' ? (
          <>
            <strong>Scripto {state.version ? `v${state.version}` : 'update'} is ready</strong>
            <span className="update-banner-sub">Installed in the background. Restart when you’re at a good stopping point.</span>
          </>
        ) : (
          <>
            <strong>Update check</strong>
            <span className="update-banner-sub">{state.message}</span>
          </>
        )}
      </div>
      {state.phase === 'ready' && (
        <button type="button" className="btn btn-primary btn-sm update-banner-action" onClick={onRestart}>
          <RefreshCw size={14} /> Restart &amp; update
        </button>
      )}
      {state.phase === 'error' && (
        <button type="button" className="icon-btn update-banner-close" onClick={onDismiss} aria-label="Dismiss update message">
          <X size={16} />
        </button>
      )}
    </aside>
  );
}
