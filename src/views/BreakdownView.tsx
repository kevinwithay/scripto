import {
  FileText,
  MapPin,
  Timer,
  Users,
  Video,
} from 'lucide-react';
import type { ScriptAnalysis } from '../lib/screenplay';

interface BreakdownViewProps {
  analysis: ScriptAnalysis;
  onOpenScene: (sceneId: string) => void;
}

const CHAR_COLORS = ['#d8572a', '#3f6b58', '#3d5a80', '#b1842c', '#7a567a', '#a3485a', '#5c6b3f', '#9a5a2f'];

function colorForKey(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return CHAR_COLORS[hash % CHAR_COLORS.length];
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

export function BreakdownView({ analysis, onOpenScene }: BreakdownViewProps) {
  const { layout, sceneRows, characters, locations, runtimeMinutes } = analysis;
  const maxWords = Math.max(1, ...characters.map((c) => c.words));

  const stats = [
    {
      label: 'Pages',
      value: layout.pageCount.toLocaleString(),
      note: 'Title page not counted',
      icon: FileText,
    },
    {
      label: 'Screen time',
      value: runtimeMinutes > 0 ? `≈ ${runtimeMinutes}` : '—',
      unit: runtimeMinutes > 0 ? 'min' : undefined,
      note: 'Roughly a page a minute',
      icon: Timer,
    },
    {
      label: 'Scenes',
      value: layout.sceneCount.toLocaleString(),
      note: layout.sceneCount === 1 ? 'One index card' : 'Index cards in your outline',
      icon: Video,
    },
    {
      label: 'Speaking roles',
      value: characters.length.toLocaleString(),
      note: characters.length === 1 ? 'One voice with dialogue' : 'Voices with dialogue',
      icon: Users,
    },
    {
      label: 'Locations',
      value: locations.length.toLocaleString(),
      note: locations.length === 1 ? 'One distinct place' : 'Distinct places',
      icon: MapPin,
    },
  ];

  return (
    <div className="subview breakdown-view">
      <div className="subview-inner">
        <header className="subview-head">
          <div>
            <p className="eyebrow">Breakdown</p>
            <h2>Your script, measured.</h2>
            <p className="subview-sub">
              A quick read on length, speaking roles and where everyone appears. It all updates as you write.
            </p>
          </div>
        </header>

        <div className="stat-grid">
          {stats.map((stat) => {
            const Icon = stat.icon;
            return (
              <div className="stat-card" key={stat.label}>
                <div className="stat-top">
                  <span className="stat-label">{stat.label}</span>
                  <span className="stat-icon" aria-hidden="true">
                    <Icon size={16} />
                  </span>
                </div>
                <div className="stat-value">
                  {stat.value}
                  {stat.unit && <span className="stat-unit">{stat.unit}</span>}
                </div>
                <p className="stat-note">{stat.note}</p>
              </div>
            );
          })}
        </div>

        <div className="breakdown-grid">
          <section className="panel character-panel" aria-labelledby="character-panel-title">
            <header className="panel-head">
              <div>
                <h3 id="character-panel-title">Speaking roles</h3>
                <p>Ranked by how much they say.</p>
              </div>
              <span className="count-pill">{characters.length}</span>
            </header>

            {characters.length === 0 ? (
              <div className="panel-empty">
                <span className="panel-empty-icon">
                  <Users size={20} />
                </span>
                <p>No dialogue yet.</p>
                <small>Character cues followed by dialogue will show up here.</small>
              </div>
            ) : (
              <ol className="character-list">
                {characters.map((character) => {
                  const tint = colorForKey(character.name);
                  return (
                    <li key={character.name} className="character-row" style={{ ['--char-color' as string]: tint }}>
                      <span className="char-avatar" aria-hidden="true">
                        {initials(character.name)}
                      </span>
                      <div className="char-info">
                        <div className="char-line">
                          <span className="char-name">{character.name}</span>
                          <span className="char-words">{plural(character.words, 'word')}</span>
                        </div>
                        <div className="char-meter" aria-hidden="true">
                          <span style={{ width: `${Math.max(4, Math.round((character.words / maxWords) * 100))}%` }} />
                        </div>
                        <div className="char-meta">
                          {plural(character.lines, 'line')} · {plural(character.sceneCount, 'scene')}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <section className="panel scene-panel" aria-labelledby="scene-panel-title">
            <header className="panel-head">
              <div>
                <h3 id="scene-panel-title">Scene breakdown</h3>
                <p>Every scene, its cast and its place in the page count.</p>
              </div>
              <span className="count-pill">{sceneRows.length}</span>
            </header>

            {sceneRows.length === 0 ? (
              <div className="panel-empty">
                <span className="panel-empty-icon">
                  <Video size={20} />
                </span>
                <p>No scenes yet.</p>
                <small>Start a line with INT. or EXT. in Write and it will appear here.</small>
              </div>
            ) : (
              <div className="scene-table-wrap">
                <table className="scene-table">
                  <thead>
                    <tr>
                      <th scope="col">Scene</th>
                      <th scope="col">Setting</th>
                      <th scope="col">Time</th>
                      <th scope="col">Who speaks</th>
                      <th scope="col" className="col-pages">
                        Pages
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sceneRows.map((scene) => (
                      <tr key={scene.id}>
                        <td className="col-scene">
                          <span className="scene-row-num">{String(scene.number).padStart(2, '0')}</span>
                          <button
                            type="button"
                            className="scene-link"
                            onClick={() => onOpenScene(scene.id)}
                            title={`Open ${scene.heading}`}
                          >
                            {scene.heading}
                          </button>
                        </td>
                        <td>
                          {scene.intExt ? <span className="table-pill">{scene.intExt}</span> : <span className="muted">—</span>}
                        </td>
                        <td className="col-time">{scene.time || <span className="muted">—</span>}</td>
                        <td className="col-cast">
                          {scene.characters.length === 0 ? (
                            <span className="muted">—</span>
                          ) : (
                            <span title={scene.characters.join(', ')}>
                              {scene.characters.slice(0, 2).join(', ')}
                              {scene.characters.length > 2 && (
                                <span className="cast-more"> +{scene.characters.length - 2}</span>
                              )}
                            </span>
                          )}
                        </td>
                        <td className="col-pages">
                          {scene.endPage > scene.startPage
                            ? `pp. ${scene.startPage}–${scene.endPage}`
                            : `p. ${scene.startPage}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
