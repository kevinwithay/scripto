import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  CircleAlert,
  Copy,
  Image as ImageIcon,
  Layers,
  LoaderCircle,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { Shot, ShotLayer } from '../types';
import type { SceneRow } from '../lib/screenplay';
import {
  buildShotPrompt,
  padShotNumber,
  SHOT_ANGLE_OPTIONS,
  SHOT_EQUIPMENT_OPTIONS,
  SHOT_LENS_OPTIONS,
  SHOT_MOVEMENT_OPTIONS,
  SHOT_TYPE_OPTIONS,
} from '../lib/shots';
import { copyToClipboard } from '../lib/clipboard';
import { uid } from '../lib/id';
import { createStandInLayer } from '../lib/layers';
import { STAND_IN_COLORS } from '../lib/standIns';
import { ShotLayerEditor } from './ShotLayerEditor';

interface ShotEditorProps {
  shot: Shot;
  shotNumber: number;
  scenes: SceneRow[];
  projectTitle: string;
  hasAiKey: boolean;
  aiAvailable: boolean;
  imageModel: string;
  busy: boolean;
  busyLabel: string;
  visualError: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  focusDescription?: boolean;
  onPatch: (patch: Partial<Shot>) => void;
  onChangeScene: (sceneId: string | null) => void;
  onMove: (direction: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onGenerateVisual: (prompt: string) => void;
  onGenerateLayers: (prompt: string) => void;
  onOpenSettings: () => void;
  onNotify: (message: string, tone?: 'default' | 'error') => void;
  onBackToList: () => void;
  onOpenScene: (sceneId: string) => void;
}

function AutoTextarea({
  value,
  onChange,
  placeholder,
  className,
  minHeight = 0,
  ariaLabel,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className: string;
  minHeight?: number;
  ariaLabel: string;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const ref = inputRef ?? ownRef;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, minHeight)}px`;
  }, [value, minHeight, ref]);

  return (
    <textarea
      ref={ref}
      className={className}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      rows={2}
      spellCheck
      aria-label={ariaLabel}
    />
  );
}

export function ShotEditor({
  shot,
  shotNumber,
  scenes,
  projectTitle,
  hasAiKey,
  aiAvailable,
  imageModel,
  busy,
  busyLabel,
  visualError,
  canMoveUp,
  canMoveDown,
  focusDescription,
  onPatch,
  onChangeScene,
  onMove,
  onDuplicate,
  onDelete,
  onGenerateVisual,
  onGenerateLayers,
  onOpenSettings,
  onNotify,
  onBackToList,
  onOpenScene,
}: ShotEditorProps) {
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);

  useEffect(
    () => () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (focusDescription) descRef.current?.focus({ preventScroll: true });
    // Only when this editor mounts for a freshly added shot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scene = shot.sceneId ? (scenes.find((item) => item.id === shot.sceneId) ?? null) : null;
  const sceneValue = scene ? scene.id : '';
  const promptText = shot.prompt.trim();

  const draftPrompt = () => buildShotPrompt(shot, { scene, projectTitle });

  const handleCopy = async () => {
    let text = promptText;
    if (!text) {
      text = draftPrompt();
      if (!text) {
        onNotify('Add a description or write a concept prompt first.');
        return;
      }
      onPatch({ prompt: text });
    }
    const ok = await copyToClipboard(text);
    if (!ok) {
      onNotify('Couldn’t copy automatically. Select the prompt text and copy it.', 'error');
      return;
    }
    setCopied(true);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
    onNotify('Concept prompt copied.');
  };

  const handleRebuild = () => {
    const next = draftPrompt();
    if (!next) {
      onNotify('Add a description or some shot detail first.');
      return;
    }
    onPatch({ prompt: next });
    onNotify('Prompt rebuilt from the shot details.');
  };

  const hasLayers = shot.layers.length > 0;

  const ensurePrompt = (): string | null => {
    let prompt = promptText;
    if (!prompt) {
      prompt = draftPrompt();
      if (!prompt) {
        onNotify('Describe the shot or write a concept prompt first.');
        return null;
      }
      onPatch({ prompt });
    }
    return prompt;
  };

  const checkGenerationReady = (): boolean => {
    if (!aiAvailable) {
      onNotify('Generating visuals runs in the installed Scripto app. Copy the prompt to use any image tool.');
      return false;
    }
    if (!hasAiKey) {
      onNotify('Add your AI key in Settings → AI context to generate visuals.');
      onOpenSettings();
      return false;
    }
    return true;
  };

  const handleGenerate = () => {
    if (busy) return;
    const prompt = ensurePrompt();
    if (!prompt) return;
    if (!checkGenerationReady()) return;
    onGenerateVisual(prompt);
  };

  const handleGenerateLayers = () => {
    if (busy) return;
    const prompt = ensurePrompt();
    if (!prompt) return;
    if (!checkGenerationReady()) return;
    onGenerateLayers(prompt);
  };

  /** Start a layered frame by hand; an existing flat visual becomes the background plate. */
  const handleAddFirstModel = () => {
    if (busy) return;
    const base: ShotLayer[] = shot.visual
      ? [
          {
            id: uid('layer'),
            kind: 'background',
            name: 'Background',
            image: shot.visual,
            x: 0,
            y: 0,
            width: 100,
            homeX: 0,
            homeY: 0,
            homeWidth: 100,
          },
        ]
      : [];
    const layer = createStandInLayer('person-standing', STAND_IN_COLORS[0].value, base);
    if (!layer) return;
    onPatch({ layers: [...base, layer], visual: '', visualModel: shot.visualModel });
    onNotify('Stand-in model added — drag it to place it, or use Add model for more.');
  };

  const hint = !aiAvailable
    ? 'Generating runs in the installed Scripto app — add models by hand, or copy the prompt for any image tool.'
    : !hasAiKey
      ? hasLayers
        ? 'Stand-in models work without AI. Add your AI key in Settings to generate or regenerate layers.'
        : 'Add your AI key in Settings → AI context to generate visuals, or add stand-in models by hand.'
      : hasLayers
        ? `Layers use ${imageModel || 'your image model'}. Drag to arrange; regenerating rebuilds every layer.`
        : `Uses ${imageModel || 'your image model'}. Generate layered makes a background plus movable cutouts (one image call per layer).`;

  const canGenerate = Boolean(promptText || shot.description.trim() || draftPrompt());

  return (
    <article className="shot-editor" aria-label={`Shot ${padShotNumber(shotNumber)} details`}>
      <header className="shot-editor-head">
        <button type="button" className="btn btn-quiet btn-sm shot-back" onClick={onBackToList}>
          <ChevronLeft size={16} /> All shots
        </button>
        <div className="shot-editor-title">
          <p className="eyebrow">Shot {padShotNumber(shotNumber)}</p>
          <div className="shot-scene-row">
            <label className="sr-only" htmlFor={`shot-scene-${shot.id}`}>
              Scene
            </label>
            <select
              id={`shot-scene-${shot.id}`}
              className="shot-scene-select"
              value={sceneValue}
              onChange={(e) => onChangeScene(e.target.value || null)}
            >
              <option value="">No scene</option>
              {scenes.map((item) => (
                <option key={item.id} value={item.id}>
                  Scene {padShotNumber(item.number)} · {item.heading}
                </option>
              ))}
            </select>
            {scene && (
              <button type="button" className="shot-open-scene" onClick={() => onOpenScene(scene.id)}>
                Open scene
              </button>
            )}
          </div>
        </div>
        <div className="shot-editor-actions">
          <button
            type="button"
            className={`shot-done-btn ${shot.done ? 'is-done' : ''}`}
            onClick={() => onPatch({ done: !shot.done })}
            aria-pressed={shot.done}
            title={shot.done ? 'Filmed — click to reopen' : 'Mark this shot as filmed'}
          >
            <Check size={14} strokeWidth={2.8} />
            {shot.done ? 'Filmed' : 'Mark filmed'}
          </button>
          <button
            type="button"
            className="icon-btn shot-tool"
            onClick={() => onMove(-1)}
            disabled={!canMoveUp}
            aria-label="Move shot up"
            title="Move up in this scene"
          >
            <ArrowUp size={17} />
          </button>
          <button
            type="button"
            className="icon-btn shot-tool"
            onClick={() => onMove(1)}
            disabled={!canMoveDown}
            aria-label="Move shot down"
            title="Move down in this scene"
          >
            <ArrowDown size={17} />
          </button>
          <button
            type="button"
            className="icon-btn shot-tool"
            onClick={onDuplicate}
            aria-label="Duplicate shot"
            title="Duplicate shot"
          >
            <Copy size={16} />
          </button>
          <button
            type="button"
            className="icon-btn shot-tool is-danger"
            onClick={onDelete}
            aria-label="Delete shot"
            title="Delete shot"
          >
            <Trash2 size={16} />
          </button>
        </div>
      </header>

      <section className="shot-visual-section" aria-label="Concept visual">
        {hasLayers ? (
          <ShotLayerEditor
            layers={shot.layers}
            onChange={(layers) => onPatch({ layers })}
            disabled={busy}
            busy={busy}
            busyLabel={busyLabel}
          />
        ) : (
          <div className={`shot-visual-frame ${busy ? 'is-busy' : ''}`}>
            {shot.visual ? (
              <img src={shot.visual} alt={`Concept visual for shot ${padShotNumber(shotNumber)}`} />
            ) : (
              <div className="shot-visual-empty">
                {busy ? <LoaderCircle size={26} className="spin" /> : <ImageIcon size={26} />}
                <p>{busy ? 'Painting the frame…' : 'No concept visual yet'}</p>
                <span>
                  {busy
                    ? 'This usually takes ten to thirty seconds. You can keep editing other shots meanwhile.'
                    : 'Write or rebuild a prompt below, then generate a reference frame with your AI key — or add stand-in models you can move around.'}
                </span>
              </div>
            )}
            {busy && shot.visual && (
              <div className="shot-visual-overlay" role="status">
                <LoaderCircle size={22} className="spin" />
                <span>{busyLabel || 'Repainting the frame…'}</span>
              </div>
            )}
            {shot.visual && !busy && shot.visualModel && (
              <span className="shot-visual-badge">{shot.visualModel}</span>
            )}
          </div>
        )}

        {visualError && (
          <p className="shot-visual-error" role="alert">
            <CircleAlert size={15} />
            <span>{visualError}</span>
          </p>
        )}

        <div className="shot-visual-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={hasLayers ? handleGenerateLayers : handleGenerate}
            disabled={busy || !canGenerate}
          >
            {busy ? (
              <LoaderCircle size={15} className="spin" />
            ) : hasLayers ? (
              <RefreshCw size={15} />
            ) : shot.visual ? (
              <RefreshCw size={15} />
            ) : (
              <Sparkles size={15} />
            )}
            {busy
              ? hasLayers
                ? 'Building layers…'
                : 'Generating…'
              : hasLayers
                ? 'Regenerate layers'
                : shot.visual
                  ? 'Regenerate visual'
                  : 'Generate visual'}
          </button>
          {!hasLayers && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleGenerateLayers}
              disabled={busy || !canGenerate}
              title="A background plate plus separate, movable people and objects — one image call per layer"
            >
              <Layers size={15} /> Generate layered
            </button>
          )}
          {!hasLayers && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={handleAddFirstModel}
              disabled={busy}
              title="Add a movable stand-in person you can recolour and reposition"
            >
              <Plus size={15} /> Add model
            </button>
          )}
          {(shot.visual || hasLayers) && !busy && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => onPatch({ visual: '', visualModel: '', layers: [] })}
            >
              <Trash2 size={15} /> Remove visual
            </button>
          )}
          <span className="shot-visual-hint">{hint}</span>
        </div>
      </section>

      <section className="shot-prompt-block" aria-label="Concept prompt">
        <div className="shot-prompt-head">
          <label className="field-label" htmlFor={`shot-prompt-${shot.id}`}>
            Concept prompt
          </label>
          <div className="shot-prompt-actions">
            <button type="button" className="btn btn-quiet btn-sm" onClick={handleRebuild} title="Draft a prompt from this shot's details">
              <Wand2 size={15} /> Rebuild from details
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleCopy()}>
              {copied ? <Check size={15} strokeWidth={2.6} /> : <Copy size={15} />}
              {copied ? 'Copied' : 'Copy prompt'}
            </button>
          </div>
        </div>
        <textarea
          id={`shot-prompt-${shot.id}`}
          className="text-input shot-prompt-input"
          value={shot.prompt}
          onChange={(e) => onPatch({ prompt: e.target.value })}
          placeholder="Describe the frame for a concept visual: subject, framing, setting, light and mood…"
          rows={3}
          spellCheck
        />
        <p className="shot-prompt-hint">
          Edit freely. The prompt is sent to your image model as written, or copy it into any other AI image tool.
        </p>
      </section>

      <section className="shot-fields" aria-label="Shot details">
        <div className="field shot-desc-field">
          <label className="field-label" htmlFor={`shot-desc-${shot.id}`}>
            Shot description
          </label>
          <AutoTextarea
            inputRef={descRef}
            value={shot.description}
            onChange={(value) => onPatch({ description: value })}
            placeholder="What the camera sees in this shot: subject, action and framing."
            className="text-input shot-desc-input"
            ariaLabel="Shot description"
            minHeight={74}
          />
        </div>

        <div className="shot-field-grid">
          <label className="field">
            <span className="field-label">Shot type</span>
            <input
              className="text-input"
              list="shot-options-types"
              value={shot.shotType}
              onChange={(e) => onPatch({ shotType: e.target.value })}
              placeholder="e.g. Close-up"
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span className="field-label">Angle</span>
            <input
              className="text-input"
              list="shot-options-angles"
              value={shot.angle}
              onChange={(e) => onPatch({ angle: e.target.value })}
              placeholder="e.g. Eye level"
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span className="field-label">Movement</span>
            <input
              className="text-input"
              list="shot-options-movements"
              value={shot.movement}
              onChange={(e) => onPatch({ movement: e.target.value })}
              placeholder="e.g. Static"
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span className="field-label">Lens</span>
            <input
              className="text-input"
              list="shot-options-lenses"
              value={shot.lens}
              onChange={(e) => onPatch({ lens: e.target.value })}
              placeholder="e.g. 35mm"
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span className="field-label">Equipment</span>
            <input
              className="text-input"
              list="shot-options-equipment"
              value={shot.equipment}
              onChange={(e) => onPatch({ equipment: e.target.value })}
              placeholder="e.g. Tripod"
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span className="field-label">Cast in shot</span>
            <input
              className="text-input"
              value={shot.cast}
              onChange={(e) => onPatch({ cast: e.target.value })}
              placeholder="e.g. DANIEL, MAYA"
              autoComplete="off"
            />
          </label>
        </div>

        <label className="field">
          <span className="field-label">Notes</span>
          <AutoTextarea
            value={shot.notes}
            onChange={(value) => onPatch({ notes: value })}
            placeholder="Lighting, props, sound, continuity, safety or VFX notes for the crew."
            className="text-input shot-notes-input"
            ariaLabel="Shot notes"
            minHeight={58}
          />
        </label>
      </section>

      <datalist id="shot-options-types">
        {SHOT_TYPE_OPTIONS.map((option) => (
          <option key={option} value={option} />
        ))}
      </datalist>
      <datalist id="shot-options-angles">
        {SHOT_ANGLE_OPTIONS.map((option) => (
          <option key={option} value={option} />
        ))}
      </datalist>
      <datalist id="shot-options-movements">
        {SHOT_MOVEMENT_OPTIONS.map((option) => (
          <option key={option} value={option} />
        ))}
      </datalist>
      <datalist id="shot-options-lenses">
        {SHOT_LENS_OPTIONS.map((option) => (
          <option key={option} value={option} />
        ))}
      </datalist>
      <datalist id="shot-options-equipment">
        {SHOT_EQUIPMENT_OPTIONS.map((option) => (
          <option key={option} value={option} />
        ))}
      </datalist>
    </article>
  );
}
