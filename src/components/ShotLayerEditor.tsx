import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  Image as ImageIcon,
  LoaderCircle,
  Package,
  Plus,
  RotateCcw,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { ShotLayer } from '../types';
import {
  createStandInLayer,
  recolorLayer,
} from '../lib/layers';
import {
  findStandInModel,
  standInDataUrl,
  STAND_IN_COLORS,
  STAND_IN_MODELS,
} from '../lib/standIns';

interface DragState {
  id: string;
  pointerId: number;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  rect: DOMRect;
  origX: number;
  origY: number;
  origWidth: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function layerIcon(layer: ShotLayer) {
  if (layer.kind === 'background') return ImageIcon;
  if (layer.kind === 'person') return User;
  return Package;
}

/** Non-interactive miniature used for shot list thumbnails. */
export function LayerPreview({ layers }: { layers: ShotLayer[] }) {
  const background = layers.find((layer) => layer.kind === 'background' && !layer.hidden);
  const foreground = layers.filter((layer) => layer.kind !== 'background' && !layer.hidden);
  return (
    <div className="layer-preview" aria-hidden="true">
      {background && <img className="layer-preview-bg" src={background.image} alt="" draggable={false} />}
      {foreground.map((layer) => (
        <img
          key={layer.id}
          className="layer-preview-item"
          src={layer.image}
          alt=""
          draggable={false}
          style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.width}%` }}
        />
      ))}
    </div>
  );
}

interface ShotLayerEditorProps {
  layers: ShotLayer[];
  onChange: (layers: ShotLayer[]) => void;
  disabled?: boolean;
  busy?: boolean;
  busyLabel?: string;
}

export function ShotLayerEditor({ layers, onChange, disabled, busy, busyLabel }: ShotLayerEditorProps) {
  const layersRef = useRef(layers);
  layersRef.current = layers;

  const [selectedId, setSelectedId] = useState<string | null>(
    () => layers.find((layer) => layer.kind !== 'background')?.id ?? null,
  );
  const [drag, setDrag] = useState<{ id: string; mode: 'move' | 'resize' } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerColor, setPickerColor] = useState(STAND_IN_COLORS[0].value);
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selectedId && layers.some((layer) => layer.id === selectedId)) return;
    setSelectedId(layers.find((layer) => layer.kind !== 'background')?.id ?? null);
  }, [layers, selectedId]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) setPickerOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setPickerOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pickerOpen]);

  useEffect(() => {
    if (disabled) setPickerOpen(false);
  }, [disabled]);

  const applyLayers = (next: ShotLayer[]) => {
    layersRef.current = next;
    onChange(next);
  };

  const background = layers.find((layer) => layer.kind === 'background');
  const foreground = layers.filter((layer) => layer.kind !== 'background');
  const selected = foreground.find((layer) => layer.id === selectedId) ?? null;
  const selectedIndex = selected ? layers.findIndex((layer) => layer.id === selected.id) : -1;
  const canBringForward = Boolean(selected && selectedIndex >= 0 && selectedIndex < layers.length - 1);
  const canSendBackward = Boolean(
    selected && selectedIndex > 0 && layers[selectedIndex - 1]?.kind !== 'background',
  );

  /* ---------------- dragging and resizing ---------------- */

  const beginDrag = (event: PointerEvent<HTMLElement>, layer: ShotLayer, mode: 'move' | 'resize') => {
    if (disabled || layer.kind === 'background') return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const stage = stageRef.current;
    if (!stage) return;
    event.preventDefault();
    event.stopPropagation();
    setSelectedId(layer.id);
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nicety; dragging still works while the pointer stays over the stage.
    }
    dragRef.current = {
      id: layer.id,
      pointerId: event.pointerId,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      rect: stage.getBoundingClientRect(),
      origX: layer.x,
      origY: layer.y,
      origWidth: layer.width,
    };
    setDrag({ id: layer.id, mode });
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!current.rect.width || !current.rect.height) return;
    const layer = layersRef.current.find((item) => item.id === current.id);
    if (!layer) return;
    const dx = ((event.clientX - current.startX) / current.rect.width) * 100;
    const dy = ((event.clientY - current.startY) / current.rect.height) * 100;
    if (current.mode === 'move') {
      const x = clamp(current.origX + dx, -layer.width * 0.85, 100 - layer.width * 0.15);
      const y = clamp(current.origY + dy, -35, 105);
      applyLayers(
        layersRef.current.map((item) =>
          item.id === current.id ? { ...item, x: round1(x), y: round1(y) } : item,
        ),
      );
    } else {
      const width = clamp(current.origWidth + dx, 5, 140);
      applyLayers(
        layersRef.current.map((item) =>
          item.id === current.id ? { ...item, width: round1(width) } : item,
        ),
      );
    }
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDrag(null);
    try {
      stageRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
  };

  const nudge = (event: KeyboardEvent<HTMLDivElement>, layer: ShotLayer) => {
    if (disabled) return;
    const step = event.shiftKey ? 5 : 1;
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -step;
    else if (event.key === 'ArrowRight') dx = step;
    else if (event.key === 'ArrowUp') dy = -step;
    else if (event.key === 'ArrowDown') dy = step;
    else return;
    event.preventDefault();
    setSelectedId(layer.id);
    applyLayers(
      layersRef.current.map((item) =>
        item.id === layer.id
          ? {
              ...item,
              x: round1(clamp(item.x + dx, -item.width * 0.85, 100 - item.width * 0.15)),
              y: round1(clamp(item.y + dy, -35, 105)),
            }
          : item,
      ),
    );
  };

  /* ---------------- layer actions ---------------- */

  const reorder = (layerId: string, direction: 1 | -1) => {
    const current = layersRef.current;
    const index = current.findIndex((layer) => layer.id === layerId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= current.length) return;
    if (current[target].kind === 'background') return;
    const next = [...current];
    [next[index], next[target]] = [next[target], next[index]];
    applyLayers(next);
  };

  const toggleHidden = (layerId: string) => {
    applyLayers(layersRef.current.map((layer) => (layer.id === layerId ? { ...layer, hidden: !layer.hidden } : layer)));
  };

  const removeLayer = (layerId: string) => {
    const next = layersRef.current.filter((layer) => layer.id !== layerId || layer.kind === 'background');
    if (selectedId === layerId) {
      setSelectedId(next.find((layer) => layer.kind !== 'background')?.id ?? null);
    }
    applyLayers(next);
  };

  const resetLayout = () => {
    applyLayers(
      layersRef.current.map((layer) => ({
        ...layer,
        x: layer.homeX,
        y: layer.homeY,
        width: layer.homeWidth,
        hidden: false,
      })),
    );
  };

  const recolourSelected = (color: string) => {
    if (!selected) return;
    applyLayers(layersRef.current.map((layer) => (layer.id === selected.id ? recolorLayer(layer, color) : layer)));
  };

  const addModel = (modelId: string) => {
    const layer = createStandInLayer(modelId, pickerColor, layersRef.current);
    if (!layer) return;
    applyLayers([...layersRef.current, layer]);
    setSelectedId(layer.id);
    setPickerOpen(false);
  };

  const selectedModel = selected ? findStandInModel(selected.model) : undefined;

  return (
    <div className="layer-editor">
      <div
        ref={stageRef}
        className={`layer-stage ${drag ? 'is-dragging' : ''} ${disabled ? 'is-disabled' : ''}`}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget && !disabled) setSelectedId(null);
        }}
      >
        {!background && <div className="layer-stage-blank" aria-hidden="true" />}
        {background && <img className="layer-bg" src={background.image} alt="" draggable={false} />}
        {foreground.map((layer) => {
          const isSelected = layer.id === selectedId;
          const Icon = layerIcon(layer);
          return (
            <div
              key={layer.id}
              className={`layer-node ${isSelected ? 'is-selected' : ''} ${layer.hidden ? 'is-hidden' : ''} ${
                drag?.id === layer.id ? 'is-dragging' : ''
              } ${layer.model ? 'is-model' : ''}`}
              style={{ left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.width}%` }}
              role="button"
              tabIndex={disabled ? -1 : 0}
              aria-label={`${layer.name} layer — drag or use arrow keys to move`}
              aria-pressed={isSelected}
              onPointerDown={(event) => beginDrag(event, layer, 'move')}
              onFocus={() => setSelectedId(layer.id)}
              onKeyDown={(event) => nudge(event, layer)}
            >
              <img src={layer.image} alt={layer.name} draggable={false} />
              <span className="layer-node-tag" aria-hidden="true">
                <Icon size={11} /> {layer.name}
              </span>
              {isSelected && !disabled && (
                <button
                  type="button"
                  className="layer-resize"
                  aria-label={`Resize ${layer.name}`}
                  title="Drag to resize"
                  onPointerDown={(event) => beginDrag(event, layer, 'resize')}
                >
                  <span />
                </button>
              )}
            </div>
          );
        })}
        {busy && (
          <div className="shot-visual-overlay layer-busy" role="status">
            <LoaderCircle size={22} className="spin" />
            <span>{busyLabel || 'Painting the layers…'}</span>
          </div>
        )}
      </div>

      <div className="layer-toolbar">
        <div className="layer-toolbar-head">
          <div className="layer-chips" role="group" aria-label="Layers, topmost first">
            {[...layers].reverse().map((layer) => {
              const Icon = layerIcon(layer);
              const isSelected = layer.id === selectedId;
              const isForeground = layer.kind !== 'background';
              return (
                <button
                  key={layer.id}
                  type="button"
                  className={`layer-chip ${isSelected ? 'is-active' : ''} ${layer.hidden ? 'is-hidden' : ''}`}
                  onClick={() => setSelectedId(isForeground ? layer.id : null)}
                  aria-pressed={isForeground ? isSelected : undefined}
                  title={isForeground ? `Select ${layer.name}` : 'Background plate (locked)'}
                >
                  <Icon size={13} />
                  <span>{layer.name}</span>
                  {layer.hidden && <EyeOff size={12} />}
                </button>
              );
            })}
          </div>

          <div className="layer-add-wrap" ref={pickerRef}>
            <button
              type="button"
              className="btn btn-secondary btn-sm layer-add-btn"
              onClick={() => setPickerOpen((open) => !open)}
              disabled={disabled}
              aria-expanded={pickerOpen}
              aria-haspopup="dialog"
            >
              <Plus size={15} /> Add model
            </button>
            {pickerOpen && (
              <div className="layer-model-picker" role="dialog" aria-label="Add a stand-in model">
                <div className="layer-model-head">
                  <div>
                    <strong>Stand-in models</strong>
                    <span>Pop a person or object into the frame.</span>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setPickerOpen(false)}
                    aria-label="Close model library"
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="layer-model-colours" role="group" aria-label="Model colour">
                  {STAND_IN_COLORS.map((color) => (
                    <button
                      key={color.id}
                      type="button"
                      className={`layer-swatch ${pickerColor === color.value ? 'is-active' : ''}`}
                      style={{ ['--swatch' as string]: color.value }}
                      onClick={() => setPickerColor(color.value)}
                      aria-label={color.name}
                      aria-pressed={pickerColor === color.value}
                      title={color.name}
                    >
                      {pickerColor === color.value && <Check size={12} strokeWidth={3} />}
                    </button>
                  ))}
                </div>
                <div className="layer-model-grid">
                  {STAND_IN_MODELS.map((model) => (
                    <button
                      key={model.id}
                      type="button"
                      className="layer-model-option"
                      onClick={() => addModel(model.id)}
                      title={`Add ${model.name.toLowerCase()}`}
                    >
                      <span className={`layer-model-art is-${model.kind}`}>
                        <img src={standInDataUrl(model.id, pickerColor)} alt="" draggable={false} />
                      </span>
                      <span>{model.name}</span>
                    </button>
                  ))}
                </div>
                <p className="layer-model-hint">
                  Added on top of the frame. Drag to place, drag the corner dot to resize, or recolour it below.
                </p>
              </div>
            )}
          </div>
        </div>

        {selected && (
          <div className="layer-actions-row">
            <span className="layer-selected-name">{selected.name}</span>
            <div className="layer-actions">
              <button
                type="button"
                className="icon-btn layer-action"
                onClick={() => reorder(selected.id, 1)}
                disabled={disabled || !canBringForward}
                aria-label="Bring layer forward"
                title="Bring forward"
              >
                <ArrowUp size={16} />
              </button>
              <button
                type="button"
                className="icon-btn layer-action"
                onClick={() => reorder(selected.id, -1)}
                disabled={disabled || !canSendBackward}
                aria-label="Send layer backward"
                title="Send backward"
              >
                <ArrowDown size={16} />
              </button>
              <button
                type="button"
                className="icon-btn layer-action"
                onClick={() => toggleHidden(selected.id)}
                disabled={disabled}
                aria-label={selected.hidden ? `Show ${selected.name}` : `Hide ${selected.name}`}
                title={selected.hidden ? 'Show layer' : 'Hide layer'}
              >
                {selected.hidden ? <Eye size={16} /> : <EyeOff size={16} />}
              </button>
              <button
                type="button"
                className="icon-btn layer-action is-danger"
                onClick={() => removeLayer(selected.id)}
                disabled={disabled}
                aria-label={`Remove ${selected.name}`}
                title="Remove layer"
              >
                <Trash2 size={16} />
              </button>
            </div>
            {selectedModel && (
              <div className="layer-recolour" role="group" aria-label="Recolour selected model">
                <span>Colour</span>
                {STAND_IN_COLORS.map((color) => (
                  <button
                    key={color.id}
                    type="button"
                    className={`layer-swatch is-small ${selected.color === color.value ? 'is-active' : ''}`}
                    style={{ ['--swatch' as string]: color.value }}
                    onClick={() => recolourSelected(color.value)}
                    disabled={disabled}
                    aria-label={`Colour ${selected.name} ${color.name.toLowerCase()}`}
                    title={color.name}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        <div className="layer-foot">
          <p>
            Drag a person or object in the frame to move it. Drag the corner dot to resize; arrow keys nudge the
            selected layer.
          </p>
          <button type="button" className="btn btn-quiet btn-sm layer-reset" onClick={resetLayout} disabled={disabled}>
            <RotateCcw size={14} /> Reset layout
          </button>
        </div>
      </div>
    </div>
  );
}
