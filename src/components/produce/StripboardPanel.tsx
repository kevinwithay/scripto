import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarDays, Copy, FileDown, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { ShootingDay } from '../../types';
import type { SceneRow } from '../../lib/screenplay';
import {
  buildShootingSchedule,
  formatMinutes,
  scenePages,
  sceneShootingMinutes,
  scheduleTotals,
} from '../../lib/producer';
import { padShotNumber } from '../../lib/shots';
import { uid } from '../../lib/id';
import { ConfirmModal } from '../ConfirmModal';

interface StripboardPanelProps {
  days: ShootingDay[];
  scenes: SceneRow[];
  onChangeDays: (days: ShootingDay[]) => void;
  onOpenScene: (sceneId: string) => void;
  onCopy: () => void;
  onExport: () => void;
}

const DAY_TINTS = ['#d8572a', '#3f6b58', '#3d5a80', '#b1842c', '#7a567a', '#a3485a', '#5c6b3f', '#9a5a2f'];

export function StripboardPanel({
  days,
  scenes,
  onChangeDays,
  onOpenScene,
  onCopy,
  onExport,
}: StripboardPanelProps) {
  const [confirmRebuild, setConfirmRebuild] = useState(false);
  const [removeDayId, setRemoveDayId] = useState<string | null>(null);

  const byId = useMemo(() => new Map(scenes.map((scene) => [scene.id, scene])), [scenes]);
  const scheduled = useMemo(() => new Set(days.flatMap((day) => day.sceneIds)), [days]);
  const unscheduled = useMemo(() => scenes.filter((scene) => !scheduled.has(scene.id)), [scenes, scheduled]);
  const overall = useMemo(() => {
    let pages = 0;
    let minutes = 0;
    for (const day of days) {
      const totals = scheduleTotals(day, scenes);
      pages += totals.pages;
      minutes += totals.minutes;
    }
    return { pages, minutes };
  }, [days, scenes]);

  const updateDay = (id: string, patch: Partial<ShootingDay>) => {
    onChangeDays(days.map((day) => (day.id === id ? { ...day, ...patch } : day)));
  };

  const addDay = () => {
    onChangeDays([
      ...days,
      { id: uid('day'), label: `Day ${days.length + 1}`, date: '', callTime: '08:00', sceneIds: [], notes: '' },
    ]);
  };

  const removeDay = () => {
    if (!removeDayId) return;
    onChangeDays(days.filter((day) => day.id !== removeDayId));
    setRemoveDayId(null);
  };

  const rebuild = () => {
    setConfirmRebuild(false);
    onChangeDays(buildShootingSchedule(scenes));
  };

  const moveScene = (sceneId: string, toDayId: string | null) => {
    const cleaned = days.map((day) => ({
      ...day,
      sceneIds: day.sceneIds.filter((id) => id !== sceneId),
    }));
    if (!toDayId) {
      onChangeDays(cleaned);
      return;
    }
    onChangeDays(
      cleaned.map((day) =>
        day.id === toDayId && !day.sceneIds.includes(sceneId) ? { ...day, sceneIds: [...day.sceneIds, sceneId] } : day,
      ),
    );
  };

  const reorder = (day: ShootingDay, validIds: string[], index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= validIds.length) return;
    const next = [...validIds];
    [next[index], next[target]] = [next[target], next[index]];
    updateDay(day.id, { sceneIds: next });
  };

  const removingDay = removeDayId ? days.find((day) => day.id === removeDayId) : null;

  if (scenes.length === 0) {
    return (
      <div className="subview-empty produce-empty">
        <span className="subview-empty-icon" aria-hidden="true">
          <CalendarDays size={26} />
        </span>
        <h3>No scenes to schedule yet.</h3>
        <p>Write scene headings in Write and they will show up here as strips you can group into shooting days.</p>
      </div>
    );
  }

  if (days.length === 0) {
    return (
      <div className="subview-empty produce-empty">
        <span className="subview-empty-icon" aria-hidden="true">
          <CalendarDays size={26} />
        </span>
        <h3>No shooting days yet.</h3>
        <p>
          Build a stripboard grouped by location so the crew shoots each place once, split into rough days by page
          count. Every strip and day can be moved afterwards.
        </p>
        <div className="produce-empty-actions">
          <button type="button" className="btn btn-primary" onClick={() => onChangeDays(buildShootingSchedule(scenes))}>
            <CalendarDays size={17} /> Build shooting schedule
          </button>
          <button type="button" className="btn btn-secondary" onClick={addDay}>
            <Plus size={17} /> Start with an empty day
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="stripboard">
      <div className="produce-subbar">
        <div className="strip-summary">
          <span>
            <strong>{days.length}</strong> {days.length === 1 ? 'day' : 'days'}
          </span>
          <span>
            <strong>{scenes.length - unscheduled.length}</strong> of {scenes.length} scenes scheduled
          </span>
          <span>
            <strong>{overall.pages}</strong> pages · est. {formatMinutes(overall.minutes)}
          </span>
        </div>
        <div className="produce-subbar-actions">
          <button type="button" className="btn btn-quiet btn-sm" onClick={onCopy}>
            <Copy size={15} /> Copy
          </button>
          <button type="button" className="btn btn-quiet btn-sm" onClick={onExport}>
            <FileDown size={15} /> Export .md
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setConfirmRebuild(true)}
            title="Rebuild the schedule from the script grouped by location"
          >
            <RefreshCw size={15} /> Rebuild
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={addDay}>
            <Plus size={15} /> Add day
          </button>
        </div>
      </div>

      <div className="strip-days">
        {days.map((day, dayIndex) => {
          const tint = DAY_TINTS[dayIndex % DAY_TINTS.length];
          const totals = scheduleTotals(day, scenes);
          const validScenes = day.sceneIds
            .map((id) => byId.get(id))
            .filter((scene): scene is SceneRow => Boolean(scene));
          const validIds = validScenes.map((scene) => scene.id);
          return (
            <section
              key={day.id}
              className="strip-day"
              style={{ ['--day-tint' as string]: tint }}
              aria-label={day.label}
            >
              <header className="strip-day-head">
                <div className="strip-day-heading">
                  <p className="strip-day-kicker">
                    <CalendarDays size={13} /> Shooting day {dayIndex + 1}
                  </p>
                  <div className="strip-day-title-row">
                    <input
                      className="strip-day-label"
                      value={day.label}
                      onChange={(e) => updateDay(day.id, { label: e.target.value })}
                      aria-label="Day label"
                      spellCheck={false}
                    />
                    <span className="strip-day-totals">
                      {totals.scenes} {totals.scenes === 1 ? 'scene' : 'scenes'} · {totals.pages} p · est.{' '}
                      {formatMinutes(totals.minutes)}
                    </span>
                  </div>
                </div>
                <div className="strip-day-fields">
                  <label className="strip-field">
                    <span>Date</span>
                    <input
                      className="text-input strip-input"
                      type="date"
                      value={day.date}
                      onChange={(e) => updateDay(day.id, { date: e.target.value })}
                      aria-label={`${day.label} date`}
                    />
                  </label>
                  <label className="strip-field">
                    <span>Call</span>
                    <input
                      className="text-input strip-input"
                      type="time"
                      value={day.callTime}
                      onChange={(e) => updateDay(day.id, { callTime: e.target.value || '08:00' })}
                      aria-label={`${day.label} call time`}
                    />
                  </label>
                  <button
                    type="button"
                    className="icon-btn strip-day-delete"
                    onClick={() => setRemoveDayId(day.id)}
                    aria-label={`Remove ${day.label}`}
                    title="Remove this day (scenes return to Unscheduled)"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </header>

              {validScenes.length === 0 ? (
                <div className="strip-empty-day">
                  <p>
                    No scenes on this day yet. Move a scene here from another day, or pick one from Unscheduled below.
                  </p>
                </div>
              ) : (
                <ol className="strip-list">
                  {validScenes.map((scene, index) => (
                    <li key={scene.id} className="strip-card">
                      <div className="strip-num" aria-hidden="true">
                        {padShotNumber(scene.number)}
                      </div>
                      <div className="strip-body">
                        <div className="strip-top">
                          <h4>{scene.heading}</h4>
                          <span className="strip-pages">
                            {scenePages(scene)} p · ~{sceneShootingMinutes(scene)} min
                          </span>
                        </div>
                        <div className="strip-meta">
                          {scene.intExt && <span className="table-pill">{scene.intExt}</span>}
                          {scene.time && <span className="strip-time">{scene.time}</span>}
                          {scene.characters.length > 0 && (
                            <span className="strip-cast">{scene.characters.join(', ')}</span>
                          )}
                        </div>
                        {scene.synopsis && <p className="strip-synopsis">{scene.synopsis}</p>}
                        <div className="strip-controls">
                          <button type="button" className="btn btn-quiet btn-sm" onClick={() => onOpenScene(scene.id)}>
                            Open scene
                          </button>
                          <label className="strip-move">
                            <span>Day</span>
                            <select
                              value={day.id}
                              onChange={(e) => moveScene(scene.id, e.target.value || null)}
                              aria-label={`Move scene ${scene.number} to another day`}
                            >
                              {days.map((option) => (
                                <option key={option.id} value={option.id}>
                                  {option.label}
                                </option>
                              ))}
                              <option value="">Unscheduled</option>
                            </select>
                          </label>
                          <div className="strip-order">
                            <button
                              type="button"
                              className="icon-btn strip-order-btn"
                              onClick={() => reorder(day, validIds, index, -1)}
                              disabled={index === 0}
                              aria-label={`Move scene ${scene.number} up in ${day.label}`}
                              title="Move up"
                            >
                              <ArrowUp size={15} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn strip-order-btn"
                              onClick={() => reorder(day, validIds, index, 1)}
                              disabled={index === validScenes.length - 1}
                              aria-label={`Move scene ${scene.number} down in ${day.label}`}
                              title="Move down"
                            >
                              <ArrowDown size={15} />
                            </button>
                          </div>
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}

              <input
                className="strip-day-notes"
                value={day.notes}
                onChange={(e) => updateDay(day.id, { notes: e.target.value })}
                placeholder="Day notes — parking, permits, special kit, catering…"
                aria-label={`${day.label} notes`}
              />
            </section>
          );
        })}
      </div>

      {unscheduled.length > 0 && (
        <section className="strip-unscheduled" aria-label="Unscheduled scenes">
          <header className="strip-unscheduled-head">
            <div>
              <h3>Unscheduled scenes</h3>
              <p>These scenes are not on a shooting day yet.</p>
            </div>
            <span className="count-pill">{unscheduled.length}</span>
          </header>
          <ul className="strip-list">
            {unscheduled.map((scene) => (
              <li key={scene.id} className="strip-card is-unscheduled">
                <div className="strip-num" aria-hidden="true">
                  {padShotNumber(scene.number)}
                </div>
                <div className="strip-body">
                  <div className="strip-top">
                    <h4>{scene.heading}</h4>
                    <span className="strip-pages">{scenePages(scene)} p</span>
                  </div>
                  <div className="strip-meta">
                    {scene.intExt && <span className="table-pill">{scene.intExt}</span>}
                    {scene.time && <span className="strip-time">{scene.time}</span>}
                  </div>
                  <div className="strip-controls">
                    <button type="button" className="btn btn-quiet btn-sm" onClick={() => onOpenScene(scene.id)}>
                      Open scene
                    </button>
                    <label className="strip-move">
                      <span>Add to</span>
                      <select
                        value=""
                        onChange={(e) => {
                          if (e.target.value) moveScene(scene.id, e.target.value);
                        }}
                        aria-label={`Add scene ${scene.number} to a shooting day`}
                      >
                        <option value="">Choose a day…</option>
                        {days.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ConfirmModal
        open={confirmRebuild}
        title="Rebuild the shooting schedule?"
        body={
          <p>
            This groups every scene by location and splits them into fresh days. Your current {days.length}{' '}
            {days.length === 1 ? 'day' : 'days'}, dates, call times and scene order will be replaced.
          </p>
        }
        confirmLabel="Rebuild schedule"
        destructive
        onCancel={() => setConfirmRebuild(false)}
        onConfirm={rebuild}
      />

      <ConfirmModal
        open={Boolean(removingDay)}
        title={`Remove ${removingDay?.label ?? 'this day'}?`}
        body={
          <p>
            {removingDay && removingDay.sceneIds.length > 0
              ? `Its ${removingDay.sceneIds.length} ${removingDay.sceneIds.length === 1 ? 'scene' : 'scenes'} will move to Unscheduled so you can place them on another day.`
              : 'This empty day will be removed.'}
          </p>
        }
        confirmLabel="Remove day"
        destructive
        onCancel={() => setRemoveDayId(null)}
        onConfirm={removeDay}
      />
    </div>
  );
}
