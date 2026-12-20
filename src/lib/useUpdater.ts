import { useCallback, useEffect, useRef, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import type { UpdateState } from '../types';
import { isTauri } from './backend';

const AUTO_CHECK_DELAY_MS = 2600;
const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const UPDATE_ENDPOINT_HINT = 'https://github.com/kevinwithay/scripto/releases/latest';

function isAndroid(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
}

function messageOf(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return 'Unknown error';
}

function friendlyUpdateError(error: unknown): string {
  const raw = messageOf(error);
  const lower = raw.toLowerCase();
  if (lower.includes('target') && (lower.includes('not found') || lower.includes('notfound'))) {
    return 'This update does not include a build for this platform yet.';
  }
  if (lower.includes('network') || lower.includes('connect') || lower.includes('timed out') || lower.includes('dns')) {
    return 'Could not reach the update server. Check your connection and try again.';
  }
  if (lower.includes('signature') || lower.includes('verify')) {
    return 'The update could not be verified. It was not installed.';
  }
  return raw.length > 180 ? `${raw.slice(0, 177)}…` : raw;
}

interface UseUpdaterOptions {
  enabled: boolean;
  beforeRestart: () => Promise<void>;
}

export interface AppUpdater {
  state: UpdateState;
  canSelfUpdate: boolean;
  android: boolean;
  checkNow: (manual?: boolean) => Promise<boolean>;
  restartAndApply: () => Promise<void>;
  clearNotice: () => void;
}

/**
 * Automatic updates through the Tauri updater and the GitHub Releases
 * `latest.json` manifest. The app checks in the background, downloads and
 * installs in the background, then offers a one-click restart.
 */
export function useAppUpdater({ enabled, beforeRestart }: UseUpdaterOptions): AppUpdater {
  const tauri = isTauri();
  const android = isAndroid();
  const canSelfUpdate = tauri && !android;

  const [state, setState] = useState<UpdateState>({ phase: 'idle', currentVersion: '' });
  const updateRef = useRef<Update | null>(null);
  const busyRef = useRef(false);
  const enabledRef = useRef(enabled);
  const beforeRestartRef = useRef(beforeRestart);
  enabledRef.current = enabled;
  beforeRestartRef.current = beforeRestart;

  useEffect(() => {
    let cancelled = false;
    if (tauri) {
      void getVersion()
        .then((version) => {
          if (!cancelled) setState((prev) => ({ ...prev, currentVersion: version }));
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [tauri]);

  const downloadAndInstall = useCallback(async (update: Update) => {
    setState((prev) => ({
      ...prev,
      phase: 'downloading',
      version: update.version,
      notes: update.body ?? prev.notes,
      percent: 0,
      message: undefined,
    }));

    let total = 0;
    let downloaded = 0;
    try {
      await update.downloadAndInstall(
        (event) => {
          if (event.event === 'Started') {
            total = event.data.contentLength ?? 0;
            downloaded = 0;
            setState((prev) => ({ ...prev, phase: 'downloading', percent: 0 }));
          } else if (event.event === 'Progress') {
            downloaded += event.data.chunkLength;
            const percent = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : undefined;
            setState((prev) => ({ ...prev, phase: 'downloading', percent: prev.percent === percent ? prev.percent : percent }));
          } else if (event.event === 'Finished') {
            setState((prev) => ({ ...prev, phase: 'ready', percent: 100 }));
          }
        },
        { restartAfterInstall: false },
      );
      setState((prev) => ({ ...prev, phase: 'ready', percent: 100 }));
    } catch (error) {
      setState((prev) => ({
        ...prev,
        phase: 'error',
        message: `The update could not be installed. ${friendlyUpdateError(error)}`,
      }));
    }
  }, []);

  const checkNow = useCallback(async (manual = true): Promise<boolean> => {
    if (!tauri) {
      setState((prev) => ({
        ...prev,
        phase: 'error',
        message: 'Automatic updates are available in the installed Scripto app.',
      }));
      return false;
    }
    if (android) {
      setState((prev) => ({
        ...prev,
        phase: 'error',
        message: `Android installs updates from GitHub Releases. Download the latest APK at ${UPDATE_ENDPOINT_HINT.replace('releases/latest', 'releases/latest')}.`,
      }));
      return false;
    }
    if (busyRef.current) return false;
    busyRef.current = true;

    // Don't download again if a previous check already staged an update.
    const existing = updateRef.current;
    if (existing) {
      busyRef.current = false;
      if (state.phase === 'ready') {
        setState((prev) => ({ ...prev, phase: 'ready' }));
        return true;
      }
      await downloadAndInstall(existing);
      return true;
    }

    setState((prev) => ({ ...prev, phase: 'checking', message: undefined }));
    try {
      const update = await check({ timeout: 20000 });
      if (!update) {
        setState((prev) => ({
          ...prev,
          phase: 'up-to-date',
          version: undefined,
          notes: undefined,
          percent: undefined,
          message: 'You’re on the latest version.',
        }));
        return false;
      }
      updateRef.current = update;
      setState((prev) => ({
        ...prev,
        phase: 'available',
        version: update.version,
        notes: update.body ?? undefined,
        percent: 0,
        message: undefined,
      }));
      await downloadAndInstall(update);
      return true;
    } catch (error) {
      setState((prev) => {
        // A background check that simply can't reach GitHub stays quiet.
        if (!manual) return { ...prev, phase: 'idle', message: undefined };
        return {
          ...prev,
          phase: 'error',
          message: friendlyUpdateError(error),
        };
      });
      return false;
    } finally {
      busyRef.current = false;
    }
    // `state.phase` is read only as a hint; keeping this callback stable avoids
    // re-arming the timers on every state change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tauri, android, downloadAndInstall]);

  // Background checks: shortly after launch, then every six hours while open.
  useEffect(() => {
    if (!enabled || !canSelfUpdate) return;
    const first = window.setTimeout(() => {
      if (enabledRef.current) void checkNow(false);
    }, AUTO_CHECK_DELAY_MS);
    const interval = window.setInterval(() => {
      if (enabledRef.current && !document.hidden) void checkNow(false);
    }, AUTO_CHECK_INTERVAL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [enabled, canSelfUpdate, checkNow]);

  const restartAndApply = useCallback(async () => {
    if (!canSelfUpdate || state.phase !== 'ready') return;
    try {
      await beforeRestartRef.current();
    } catch {
      // Even if a flush reports an error, the in-memory save has been queued;
      // continue with the restart rather than trapping the user.
    }
    try {
      await relaunch();
    } catch (error) {
      setState((prev) => ({
        ...prev,
        phase: 'error',
        message: `Could not restart to finish the update. ${friendlyUpdateError(error)}`,
      }));
    }
  }, [canSelfUpdate, state.phase]);

  const clearNotice = useCallback(() => {
    setState((prev) => {
      if (prev.phase === 'ready' || prev.phase === 'downloading' || prev.phase === 'available') return prev;
      return { ...prev, phase: 'idle', message: undefined, version: undefined, notes: undefined, percent: undefined };
    });
  }, []);

  return { state, canSelfUpdate, android, checkNow, restartAndApply, clearNotice };
}
