import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  Maximize2,
  Minimize2,
  Plus,
  Redo2,
  Search,
  Undo2,
} from 'lucide-react';
import type { Block, ElementType, SceneMeta } from '../types';
import { ELEMENT_META, ELEMENT_TYPES } from '../types';
import { activeSceneId, getScenes } from '../lib/screenplay';
import type { HistoryMode } from '../components/BlockEditor';
import { FindBar, type FoundText } from '../components/FindBar';
import { BlockEditor, type FocusRequest } from '../components/BlockEditor';

interface WriteViewProps {
  blocks: Block[];
  sceneMeta: Record<string, SceneMeta>;
  activeBlockId: string | null;
  focusRequest: FocusRequest | null;
  scrollRequest?: { id: string; nonce: number; instant?: boolean } | null;
  voiceDock?: ReactNode;
  /** Search text to start with while find is open, otherwise null. */
  findQuery: string | null;
  onOpenFind: () => void;
  onCloseFind: () => void;
  pageCount: number;
  wordCount: number;
  canUndo: boolean;
  canRedo: boolean;
  onBlocksChange: (next: Block[], history: HistoryMode) => void;
  onActiveBlockChange: (id: string) => void;
  onChangeType: (type: ElementType) => void;
  onAddScene: () => void;
  onRequestFocus: (id: string, caret?: 'start' | 'end' | number) => void;
  onUndo: () => void;
  onRedo: () => void;
}

const MOD = /Mac|iPhone|iPad/i.test(navigator.userAgent) ? '⌘' : 'Ctrl+';

export function WriteView({
  blocks,
  sceneMeta,
  activeBlockId,
  focusRequest,
  scrollRequest,
  voiceDock,
  findQuery,
  onOpenFind,
  onCloseFind,
  pageCount,
  wordCount,
  canUndo,
  canRedo,
  onBlocksChange,
  onActiveBlockChange,
  onChangeType,
  onAddScene,
  onRequestFocus,
  onUndo,
  onRedo,
}: WriteViewProps) {
  const [focusMode, setFocusMode] = useState(false);
  const [found, setFound] = useState<FoundText | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement>(null);

  const scenes = useMemo(() => getScenes({ blocks, sceneMeta }), [blocks, sceneMeta]);
  const currentScene = useMemo(() => activeSceneId(blocks, activeBlockId), [blocks, activeBlockId]);
  const selectedType: ElementType =
    blocks.find((b) => b.id === activeBlockId)?.type ?? blocks[0]?.type ?? 'action';

  useEffect(() => {
    if (!currentScene || !railRef.current) return;
    const item = railRef.current.querySelector<HTMLElement>(`[data-scene-id="${CSS.escape(currentScene)}"]`);
    item?.scrollIntoView({ block: 'nearest' });
  }, [currentScene, scenes.length]);

  useEffect(() => {
    if (!focusMode) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('.modal-card')) setFocusMode(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusMode]);

  // When leaving focus mode, keep the active block in view.
  useEffect(() => {
    if (focusMode) scrollRef.current?.scrollTo({ top: Math.max(0, scrollRef.current.scrollTop - 24), behavior: 'auto' });
  }, [focusMode]);

  const handleSelectScene = (id: string) => {
    onRequestFocus(id, 'end');
  };

  const handleSheetBackground = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      if (target !== event.currentTarget && !target.classList.contains('script-content')) return;
      const last = blocks[blocks.length - 1];
      if (last) onRequestFocus(last.id, 'end');
    },
    [blocks, onRequestFocus],
  );

  const runtime = wordCount > 0 ? Math.max(1, Math.round(pageCount)) : 0;
  const currentMeta = ELEMENT_META[selectedType];

  return (
    <div className={`write-view ${focusMode ? 'is-focus' : ''}`}>
      {!focusMode && (
        <aside className="scene-rail" ref={railRef} aria-label="Scenes">
          <div className="rail-head">
            <div className="rail-head-copy">
              <span className="rail-title">Scenes</span>
              <span className="rail-count">{scenes.length}</span>
            </div>
            <button type="button" className="icon-btn rail-add" onClick={onAddScene} aria-label="Add a scene" title="Add a scene">
              <Plus size={18} />
            </button>
          </div>

          {scenes.length === 0 ? (
            <div className="rail-empty">
              <p>No scenes yet. Start one with a heading like “INT. KITCHEN - NIGHT”.</p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onAddScene}>
                <Plus size={15} /> Add first scene
              </button>
            </div>
          ) : (
            <nav className="rail-list">
              {scenes.map((scene) => {
                const active = currentScene === scene.id;
                return (
                  <button
                    key={scene.id}
                    type="button"
                    data-scene-id={scene.id}
                    className={`rail-item ${active ? 'is-active' : ''}`}
                    onClick={() => handleSelectScene(scene.id)}
                  >
                    <span className="rail-num">{String(scene.number).padStart(2, '0')}</span>
                    <span className="rail-copy">
                      <span className="rail-heading">
                        {scene.intExt && <span className="rail-int">{scene.intExt}</span>}
                        <span className="rail-location">{scene.location || scene.heading}</span>
                      </span>
                      <span className="rail-sub">
                        {[scene.time, scene.synopsis.trim()].filter(Boolean).join(' · ') || 'No synopsis yet'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </nav>
          )}

          <div className="rail-foot">
            <span className="rail-foot-line" />
            <span>
              {scenes.length} {scenes.length === 1 ? 'scene' : 'scenes'}
            </span>
          </div>
        </aside>
      )}

      <div className="write-main">
        <div className="write-toolbar">
          <div className="format-picker">
            <span className="toolbar-label">Format</span>
            <div className="format-select" style={{ ['--format-color' as string]: currentMeta.color }}>
              <span className="format-dot" aria-hidden="true" />
              <select
                value={selectedType}
                onChange={(e) => onChangeType(e.target.value as ElementType)}
                aria-label="Current block format"
              >
                {ELEMENT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {ELEMENT_META[type].label}
                  </option>
                ))}
              </select>
              <ChevronDown size={15} aria-hidden="true" />
            </div>
          </div>

          <div className="toolbar-actions">
            <button
              type="button"
              className="icon-btn toolbar-icon"
              onClick={onOpenFind}
              aria-label="Find and replace"
              title={`Find and replace (${MOD}F)`}
            >
              <Search size={18} />
            </button>
            <button
              type="button"
              className="icon-btn toolbar-icon"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="Undo"
              title={`Undo (${MOD}Z)`}
            >
              <Undo2 size={18} />
            </button>
            <button
              type="button"
              className="icon-btn toolbar-icon"
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="Redo"
              title="Redo"
            >
              <Redo2 size={18} />
            </button>
            <span className="toolbar-divider" aria-hidden="true" />
            <button
              type="button"
              className="toolbar-toggle"
              onClick={() => setFocusMode(true)}
              title="Hide the scene list and toolbar"
            >
              <Maximize2 size={16} /> <span>Focus</span>
            </button>
          </div>
        </div>

        <div className="mobile-format-bar" role="toolbar" aria-label="Block format">
          {ELEMENT_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              className={`format-chip ${selectedType === type ? 'is-active' : ''}`}
              style={{ ['--format-color' as string]: ELEMENT_META[type].color }}
              onClick={() => onChangeType(type)}
              aria-pressed={selectedType === type}
            >
              <span className="format-dot" aria-hidden="true" />
              {ELEMENT_META[type].short}
            </button>
          ))}
        </div>

        {focusMode && (
          <button type="button" className="focus-exit" onClick={() => setFocusMode(false)}>
            <Minimize2 size={16} /> Exit focus
          </button>
        )}

        {findQuery !== null && (
          <FindBar
            blocks={blocks}
            initialQuery={findQuery}
            onFound={setFound}
            onReplace={(next) => onBlocksChange(next, 'push')}
            onClose={(at) => {
              onCloseFind();
              if (at) onRequestFocus(at.id, at.end);
            }}
          />
        )}

        <div className="sheet-scroll" ref={scrollRef}>
          <div className="sheet-wrap">
            <div className="sheet" style={{ ['--page-accent' as string]: currentMeta.color }} onClick={handleSheetBackground}>
              <BlockEditor
                blocks={blocks}
                activeId={activeBlockId}
                onActiveChange={onActiveBlockChange}
                onChange={onBlocksChange}
                focusRequest={focusRequest}
                scrollRequest={scrollRequest}
                found={found}
              />
            </div>
          </div>
        </div>

        {voiceDock}

        <footer className="write-status">
          <div className="status-facts">
            <span>
              {pageCount} {pageCount === 1 ? 'page' : 'pages'}
            </span>
            <i aria-hidden="true" />
            <span>
              {scenes.length} {scenes.length === 1 ? 'scene' : 'scenes'}
            </span>
            <i aria-hidden="true" />
            <span>{wordCount.toLocaleString()} words</span>
            {runtime > 0 && (
              <>
                <i aria-hidden="true" />
                <span>≈ {runtime} min</span>
              </>
            )}
          </div>
          <div className="status-hints">
            <span>
              <kbd>Enter</kbd> next element
            </span>
            <span>
              <kbd>Tab</kbd> change format
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
