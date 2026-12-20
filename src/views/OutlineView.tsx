import { useLayoutEffect, useRef } from 'react';
import { ArrowRight, LayoutGrid, Plus } from 'lucide-react';
import type { SceneRow } from '../lib/screenplay';

interface OutlineViewProps {
  sceneRows: SceneRow[];
  onSynopsisChange: (sceneId: string, synopsis: string) => void;
  onOpenScene: (sceneId: string) => void;
  onAddScene: () => void;
}

const CARD_TINTS = ['#d8572a', '#3f6b58', '#3d5a80', '#b1842c', '#7a567a', '#a3485a'];

function SynopsisField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, 96)}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      className="synopsis-input"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="What happens in this scene? One or two sentences is plenty."
      rows={3}
      spellCheck
      aria-label="Scene synopsis"
    />
  );
}

export function OutlineView({ sceneRows, onSynopsisChange, onOpenScene, onAddScene }: OutlineViewProps) {
  return (
    <div className="subview outline-view">
      <div className="subview-inner">
        <header className="subview-head">
          <div>
            <p className="eyebrow">Outline</p>
            <h2>Story at a glance</h2>
            <p className="subview-sub">
              One card per scene. Sketch what happens in each, then open a card to write it in full.
            </p>
          </div>
          {sceneRows.length > 0 && (
            <button type="button" className="btn btn-secondary" onClick={onAddScene}>
              <Plus size={17} /> Add scene
            </button>
          )}
        </header>

        {sceneRows.length === 0 ? (
          <div className="subview-empty">
            <span className="subview-empty-icon" aria-hidden="true">
              <LayoutGrid size={26} />
            </span>
            <h3>No index cards yet.</h3>
            <p>
              Every scene heading in your script becomes a card here. Write your first heading and the outline starts
              building itself.
            </p>
            <button type="button" className="btn btn-primary" onClick={onAddScene}>
              <Plus size={17} /> Write the first scene
            </button>
          </div>
        ) : (
          <div className="outline-grid">
            {sceneRows.map((scene, index) => {
              const tint = CARD_TINTS[index % CARD_TINTS.length];
              return (
                <article
                  key={scene.id}
                  className="index-card"
                  style={{ ['--tint' as string]: tint }}
                >
                  <div className="index-rule" aria-hidden="true" />
                  <header className="index-card-head">
                    <span className="index-number">Scene {String(scene.number).padStart(2, '0')}</span>
                    <span className="index-page">
                      {scene.endPage > scene.startPage
                        ? `pp. ${scene.startPage}–${scene.endPage}`
                        : `p. ${scene.startPage}`}
                    </span>
                  </header>

                  <div className="index-title-block">
                    <div className="index-meta">
                      {scene.intExt && <span className="index-badge">{scene.intExt}</span>}
                      {scene.time && <span className="index-time">{scene.time}</span>}
                    </div>
                    <h3>{scene.location || scene.heading}</h3>
                  </div>

                  <SynopsisField
                    value={scene.synopsis}
                    onChange={(value) => onSynopsisChange(scene.id, value)}
                  />

                  <footer className="index-card-foot">
                    <span className="index-cast">
                      {scene.characters.length > 0
                        ? `${scene.characters.length} speaking`
                        : 'No dialogue yet'}
                    </span>
                    <button
                      type="button"
                      className="index-open"
                      onClick={() => onOpenScene(scene.id)}
                    >
                      Open scene <ArrowRight size={15} />
                    </button>
                  </footer>
                </article>
              );
            })}

            <button type="button" className="index-card index-add-card" onClick={onAddScene}>
              <span className="index-add-icon">
                <Plus size={22} />
              </span>
              <span className="index-add-title">Add a scene</span>
              <span className="index-add-copy">A new heading, ready to write.</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
