import { useMemo } from 'react';
import { CalendarDays, Copy, FileDown, Printer } from 'lucide-react';
import { PRODUCER_CATEGORIES, type CallSheetInfo, type ProductionData, type ShootingDay } from '../../types';
import type { SceneRow } from '../../lib/screenplay';
import {
  buildCallTimeline,
  buildCastCalls,
  formatClock,
  itemsForDay,
  parseTimeToMinutes,
  scenePages,
  sortProductionItems,
  type CallSheetTimelineRow,
} from '../../lib/producer';
import { padShotNumber } from '../../lib/shots';
import { isTauri, printWindow } from '../../lib/backend';

interface CallSheetPanelProps {
  projectTitle: string;
  production: ProductionData;
  scenes: SceneRow[];
  activeDay: ShootingDay | null;
  onSelectDay: (id: string) => void;
  onChangeCallSheet: (info: CallSheetInfo) => void;
  onChangeDay: (id: string, patch: Partial<ShootingDay>) => void;
  onCopy: () => void;
  onExport: () => void;
  onGoToStripboard: () => void;
}

const INFO_FIELDS: { key: keyof CallSheetInfo; label: string; placeholder: string }[] = [
  { key: 'productionCompany', label: 'Production company', placeholder: 'e.g. Last Ferry Films' },
  { key: 'director', label: 'Director', placeholder: 'Name' },
  { key: 'producer', label: 'Producer', placeholder: 'Name' },
  { key: 'firstAD', label: '1st AD', placeholder: 'Name' },
  { key: 'locationContact', label: 'Location contact', placeholder: 'Name · phone' },
  { key: 'hospital', label: 'Nearest hospital', placeholder: 'Name · address · phone' },
  { key: 'weatherNotes', label: 'Weather', placeholder: 'e.g. Light rain, 24°C — wet-weather cover in hold' },
];

const TIMELINE_ICONS: Record<CallSheetTimelineRow['kind'], string> = {
  call: 'CALL',
  scene: 'SCENE',
  lunch: 'BREAK',
  wrap: 'WRAP',
};

function dateLabel(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Date TBC';
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

export function CallSheetPanel({
  projectTitle,
  production,
  scenes,
  activeDay,
  onSelectDay,
  onChangeCallSheet,
  onChangeDay,
  onCopy,
  onExport,
  onGoToStripboard,
}: CallSheetPanelProps) {
  const info = production.callSheet;
  const day = activeDay;

  const byId = useMemo(() => new Map(scenes.map((scene) => [scene.id, scene])), [scenes]);
  const dayScenes = useMemo(
    () =>
      day
        ? day.sceneIds
            .map((id) => byId.get(id))
            .filter((scene): scene is SceneRow => Boolean(scene))
        : [],
    [day, byId],
  );
  const timeline = useMemo(() => (day ? buildCallTimeline(day, scenes) : []), [day, scenes]);
  const castCalls = useMemo(() => (day ? buildCastCalls(day, scenes, timeline) : []), [day, scenes, timeline]);
  const groupedItems = useMemo(() => {
    if (!day) return [];
    const items = itemsForDay(production, day);
    return PRODUCER_CATEGORIES.map((category) => ({
      category,
      items: sortProductionItems(items.filter((item) => item.category === category.id)),
    })).filter((entry) => entry.items.length > 0);
  }, [day, production]);

  if (!day) {
    return (
      <div className="subview-empty produce-empty">
        <span className="subview-empty-icon" aria-hidden="true">
          <CalendarDays size={26} />
        </span>
        <h3>No shooting days to call yet.</h3>
        <p>
          A call sheet is built from a shooting day. Plan your days on the stripboard first, then come back to fill in
          contacts and times.
        </p>
        <div className="produce-empty-actions">
          <button type="button" className="btn btn-primary" onClick={onGoToStripboard}>
            <CalendarDays size={17} /> Open Stripboard
          </button>
        </div>
      </div>
    );
  }

  const locations = Array.from(
    new Set(
      dayScenes.map((scene) => `${scene.intExt ? `${scene.intExt}. ` : ''}${scene.location || scene.heading}`),
    ),
  );
  const updateInfo = (key: keyof CallSheetInfo, value: string) => {
    onChangeCallSheet({ ...info, [key]: value });
  };

  const handlePrint = async () => {
    const root = document.documentElement;
    root.classList.add('is-printing-callsheet');
    const cleanup = () => {
      root.classList.remove('is-printing-callsheet');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    try {
      if (isTauri()) await printWindow();
      else window.print();
    } catch {
      try {
        window.print();
      } catch {
        // Printing is unavailable; the Markdown export below still works.
      }
    } finally {
      cleanup();
    }
  };

  return (
    <div className="callsheet">
      <div className="produce-subbar callsheet-subbar">
        <label className="callsheet-day-select">
          <span>Call sheet for</span>
          <select
            className="text-input"
            value={day.id}
            onChange={(e) => onSelectDay(e.target.value)}
            aria-label="Choose shooting day for the call sheet"
          >
            {production.days.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
                {option.date ? ` · ${option.date}` : ''}
              </option>
            ))}
          </select>
        </label>
        <div className="produce-subbar-actions">
          <button type="button" className="btn btn-quiet btn-sm" onClick={onCopy}>
            <Copy size={15} /> Copy
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onExport}>
            <FileDown size={15} /> Export .md
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void handlePrint()}>
            <Printer size={15} /> Print / Save PDF
          </button>
        </div>
      </div>

      <div className="callsheet-layout">
        <aside className="callsheet-form" aria-label="Call sheet details">
          <section className="callsheet-form-card">
            <header>
              <h3>Shooting day</h3>
              <p>These values feed the timeline and the header of the call sheet.</p>
            </header>
            <div className="callsheet-field-row">
              <label className="field">
                <span className="field-label">Day label</span>
                <input
                  className="text-input"
                  value={day.label}
                  onChange={(e) => onChangeDay(day.id, { label: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="field-label">Date</span>
                <input
                  className="text-input"
                  type="date"
                  value={day.date}
                  onChange={(e) => onChangeDay(day.id, { date: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="field-label">Crew call</span>
                <input
                  className="text-input"
                  type="time"
                  value={day.callTime}
                  onChange={(e) => onChangeDay(day.id, { callTime: e.target.value || '08:00' })}
                />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Day notes</span>
              <textarea
                className="text-input callsheet-textarea"
                value={day.notes}
                onChange={(e) => onChangeDay(day.id, { notes: e.target.value })}
                placeholder="Parking, permits, equipment, catering or special instructions for this day…"
                rows={3}
              />
            </label>
          </section>

          <section className="callsheet-form-card">
            <header>
              <h3>Production contacts</h3>
              <p>Shown on every call sheet in this project.</p>
            </header>
            <div className="callsheet-field-row">
              {INFO_FIELDS.map((field) => (
                <label key={field.key} className={`field ${field.key === 'weatherNotes' || field.key === 'hospital' || field.key === 'locationContact' ? 'is-wide' : ''}`}>
                  <span className="field-label">{field.label}</span>
                  <input
                    className="text-input"
                    value={info[field.key]}
                    onChange={(e) => updateInfo(field.key, e.target.value)}
                    placeholder={field.placeholder}
                    spellCheck={field.key === 'weatherNotes'}
                  />
                </label>
              ))}
            </div>
            <label className="field">
              <span className="field-label">General notes</span>
              <textarea
                className="text-input callsheet-textarea"
                value={info.generalNotes}
                onChange={(e) => updateInfo('generalNotes', e.target.value)}
                placeholder="Safety briefing, set etiquette, contacts to radio, anything the whole crew should read…"
                rows={4}
              />
            </label>
          </section>
        </aside>

        <div className="callsheet-preview-wrap">
          <article className="callsheet-paper" aria-label={`Call sheet preview for ${day.label}`}>
            <header className="cs-head">
              <div className="cs-head-top">
                <span className="cs-kicker">Call sheet</span>
                {info.productionCompany.trim() && <span className="cs-company">{info.productionCompany.trim()}</span>}
              </div>
              <h1>{projectTitle}</h1>
              <div className="cs-day-line">
                <span className="cs-day">{day.label || 'Shooting day'}</span>
                <span>{dateLabel(day.date)}</span>
                <span>General crew call {formatClock(parseTimeToMinutes(day.callTime))}</span>
              </div>
            </header>

            <dl className="cs-facts">
              <div>
                <dt>Director</dt>
                <dd>{info.director.trim() || '—'}</dd>
              </div>
              <div>
                <dt>Producer</dt>
                <dd>{info.producer.trim() || '—'}</dd>
              </div>
              <div>
                <dt>1st AD</dt>
                <dd>{info.firstAD.trim() || '—'}</dd>
              </div>
              <div>
                <dt>Location contact</dt>
                <dd>{info.locationContact.trim() || '—'}</dd>
              </div>
              <div>
                <dt>Nearest hospital</dt>
                <dd>{info.hospital.trim() || '—'}</dd>
              </div>
              <div className="is-wide">
                <dt>Location(s)</dt>
                <dd>{locations.length ? locations.join(' · ') : '—'}</dd>
              </div>
              <div className="is-wide">
                <dt>Weather</dt>
                <dd>{info.weatherNotes.trim() || '—'}</dd>
              </div>
            </dl>

            <section className="cs-section">
              <h2>Schedule</h2>
              <div className="cs-table-wrap"><table className="cs-table cs-timeline">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>What happens</th>
                    <th className="cs-right">Est.</th>
                  </tr>
                </thead>
                <tbody>
                  {timeline.map((row, index) => (
                    <tr key={`${row.kind}-${index}`} className={`is-${row.kind}`}>
                      <td className="cs-time">
                        <span className="cs-kind">{TIMELINE_ICONS[row.kind]}</span>
                        {row.time}
                        {row.end ? `–${row.end}` : ''}
                      </td>
                      <td>
                        <strong>{row.title}</strong>
                        {row.detail && <span>{row.detail}</span>}
                      </td>
                      <td className="cs-right cs-dur">{row.duration || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </section>

            <section className="cs-section">
              <h2>Scenes</h2>
              {dayScenes.length === 0 ? (
                <p className="cs-empty-line">No scenes are scheduled on this day yet.</p>
              ) : (
                <div className="cs-table-wrap"><table className="cs-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Scene</th>
                      <th>Set</th>
                      <th>Cast</th>
                      <th className="cs-right">Pages</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dayScenes.map((scene) => (
                      <tr key={scene.id}>
                        <td className="cs-num">{padShotNumber(scene.number)}</td>
                        <td>
                          <strong>{scene.heading}</strong>
                          {scene.synopsis && <span>{scene.synopsis}</span>}
                        </td>
                        <td>{[scene.intExt, scene.time].filter(Boolean).join(' · ') || '—'}</td>
                        <td>{scene.characters.length ? scene.characters.join(', ') : '—'}</td>
                        <td className="cs-right cs-num">{scenePages(scene)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              )}
            </section>

            {castCalls.length > 0 && (
              <section className="cs-section">
                <h2>Cast call times</h2>
                <div className="cs-table-wrap"><table className="cs-table">
                  <thead>
                    <tr>
                      <th>Talent</th>
                      <th>Call</th>
                      <th>First scene</th>
                      <th>Scenes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {castCalls.map((cast) => (
                      <tr key={cast.name}>
                        <td>
                          <strong>{cast.name}</strong>
                        </td>
                        <td className="cs-num">{cast.call}</td>
                        <td className="cs-num">{cast.firstScene}</td>
                        <td>{cast.scenes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              </section>
            )}

            {groupedItems.length > 0 && (
              <section className="cs-section">
                <h2>Notes for this day</h2>
                <div className="cs-items">
                  {groupedItems.map(({ category, items }) => (
                    <div key={category.id} className="cs-item-group">
                      <h3>{category.label}</h3>
                      <ul>
                        {items.map((item) => (
                          <li key={item.id}>
                            <strong>{item.name}</strong>
                            {item.notes ? ` — ${item.notes}` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {(info.generalNotes.trim() || day.notes.trim()) && (
              <section className="cs-section">
                <h2>Notes</h2>
                {info.generalNotes.trim() && <p>{info.generalNotes.trim()}</p>}
                {day.notes.trim() && <p>{day.notes.trim()}</p>}
              </section>
            )}

            <footer className="cs-foot">
              <span>Estimates only — timings are a guide.</span>
              <span>Prepared in Scripto</span>
            </footer>
          </article>
        </div>
      </div>
    </div>
  );
}
