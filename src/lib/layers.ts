import type { ShotLayer } from '../types';
import { uid } from './id';
import { extractJson } from './shots';
import { compressConceptVisual } from './image';
import { findStandInModel, standInDataUrl, STAND_IN_COLORS } from './standIns';

/* ------------------------------------------------------------------ */
/* Layer plans (from the AI planner or a local fallback)               */
/* ------------------------------------------------------------------ */

export interface PlannedLayer {
  name: string;
  kind: 'person' | 'object';
  prompt: string;
  /** Placement as percentages of the 16:9 frame. */
  x: number;
  y: number;
  width: number;
}

export interface LayerPlan {
  background: string;
  layers: PlannedLayer[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value.replace('%', ''));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function titleCaseName(raw: string): string {
  const clean = raw.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Person';
  if (clean === clean.toUpperCase() || clean === clean.toLowerCase()) {
    return clean
      .toLowerCase()
      .replace(/\b[a-z]/g, (char) => char.toUpperCase());
  }
  return clean;
}

/**
 * Parse the layer planner's JSON. Returns null when the reply cannot be used
 * so the caller can fall back to a local plan.
 */
export function parseLayerPlan(content: string): LayerPlan | null {
  const parsed = extractJson(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const background = cleanText(record.background ?? record.backgroundPrompt ?? record.background_prompt ?? record.plate);
  if (!background) return null;
  const rawLayers = Array.isArray(record.layers)
    ? record.layers
    : Array.isArray(record.elements)
      ? record.elements
      : Array.isArray(record.subjects)
        ? record.subjects
        : [];
  const layers: PlannedLayer[] = [];
  for (const item of rawLayers) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const prompt = cleanText(raw.prompt ?? raw.layerPrompt ?? raw.layer_prompt ?? raw.imagePrompt ?? raw.image_prompt);
    const name = cleanText(raw.name ?? raw.label ?? raw.subject ?? raw.title);
    if (!prompt) continue;
    const kindRaw = cleanText(raw.kind ?? raw.type ?? raw.role).toLowerCase();
    const kind: PlannedLayer['kind'] =
      kindRaw.startsWith('p') || kindRaw.includes('char') || kindRaw.includes('actor') || kindRaw.includes('talent')
        ? 'person'
        : 'object';
    const x = clamp(toNumber(raw.x) ?? (layers.length ? 15 + layers.length * 28 : 39), -20, 100);
    const y = clamp(toNumber(raw.y) ?? 18, -20, 100);
    const width = clamp(toNumber(raw.width) ?? (kind === 'person' ? 22 : 20), 4, 90);
    layers.push({
      name: name || (kind === 'person' ? 'Person' : 'Object'),
      kind,
      prompt,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      width: Math.round(width * 10) / 10,
    });
    if (layers.length >= 4) break;
  }
  return { background, layers };
}

const FALLBACK_PLACEMENTS: { x: number; y: number; width: number }[] = [
  { x: 39, y: 14, width: 22 },
  { x: 13, y: 18, width: 21 },
  { x: 60, y: 16, width: 22 },
  { x: 34, y: 22, width: 20 },
];

/**
 * Build a sensible plan without the planner model: the background keeps the
 * shot's prompt and each named cast member becomes a movable cutout.
 */
export function buildFallbackLayerPlan(input: {
  prompt: string;
  description: string;
  cast: string;
}): LayerPlan {
  const basePrompt = cleanText(input.prompt) || cleanText(input.description);
  const description = cleanText(input.description) || 'the subject of this shot';
  const prompt = cleanText(input.prompt) || description;
  const cast = input.cast
    .split(/[,;/]+|\s+&\s+|\s+and\s+/i)
    .map((name) => name.trim())
    .filter(Boolean)
    .slice(0, 4);

  const layers: PlannedLayer[] = cast.map((rawName, index) => {
    const name = titleCaseName(rawName);
    const spot = FALLBACK_PLACEMENTS[index % FALLBACK_PLACEMENTS.length];
    return {
      name,
      kind: 'person',
      prompt: `Isolated full-body cutout of ${name} from this shot: ${description}. ${prompt} One person only, complete figure fully visible and centred, matching the scene's lighting and film style, plain transparent background, no scenery, no ground, no shadow, no other people, no text.`,
      ...spot,
    };
  });

  return {
    background: `${basePrompt} Empty environment plate: no people, no main movable objects.`,
    layers,
  };
}

/* ------------------------------------------------------------------ */
/* Stock stand-in models                                               */
/* ------------------------------------------------------------------ */

export function createStandInLayer(modelId: string, color: string, existing: ShotLayer[]): ShotLayer | null {
  const model = findStandInModel(modelId);
  if (!model) return null;
  const tint = STAND_IN_COLORS.some((entry) => entry.value.toLowerCase() === color.toLowerCase())
    ? color
    : STAND_IN_COLORS[0].value;
  const sameSpot = existing.filter(
    (layer) => layer.kind !== 'background' && Math.abs(layer.x - model.x) < 4 && Math.abs(layer.homeY - model.y) < 4,
  ).length;
  const x = clamp(model.x + (sameSpot % 3) * 8, 2, 86);
  const y = clamp(model.y - (sameSpot % 2 === 0 ? 0 : 2), 0, 96);
  return {
    id: uid('layer'),
    kind: model.kind,
    name: model.name,
    image: standInDataUrl(model.id, tint),
    x,
    y,
    width: model.width,
    homeX: x,
    homeY: y,
    homeWidth: model.width,
    model: model.id,
    color: tint,
  };
}

export function recolorLayer(layer: ShotLayer, color: string): ShotLayer {
  if (!layer.model || !findStandInModel(layer.model)) return layer;
  if (!STAND_IN_COLORS.some((entry) => entry.value.toLowerCase() === color.toLowerCase())) return layer;
  return { ...layer, color, image: standInDataUrl(layer.model, color) };
}

/* ------------------------------------------------------------------ */
/* Image processing for generated layers                               */
/* ------------------------------------------------------------------ */

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The layer image could not be read.'));
    img.src = src;
  });
}

/** Background plates keep the shot's aspect; compress to a compact JPEG. */
export function compressBackgroundPlate(dataUrl: string): Promise<string> {
  return compressConceptVisual(dataUrl, {
    maxEdge: 640,
    maxChars: 46_000,
    qualities: [0.74, 0.64, 0.54, 0.44, 0.36],
  });
}

/**
 * Remove a plain, near-uniform backdrop that touches the image border (used
 * when an endpoint ignores the transparent-background request and paints the
 * cutout on a flat white/green/coloured backdrop). Returns how many pixels
 * became transparent.
 */
export function removeFlatBackdrop(data: Uint8ClampedArray, width: number, height: number): number {
  const borderPixels: number[] = [];
  for (let x = 0; x < width; x += 1) {
    borderPixels.push(x, (height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    borderPixels.push(y * width, y * width + width - 1);
  }
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (const index of borderPixels) {
    const i = index * 4;
    if (data[i + 3] < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bucket.n += 1;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    buckets.set(key, bucket);
  }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const bucket of buckets.values()) if (!best || bucket.n > best.n) best = bucket;
  if (!best) return 0;
  // A real backdrop covers most of the border; a busy full-scene photo does not.
  if (best.n < borderPixels.length * 0.28) return 0;
  const bgR = best.r / best.n;
  const bgG = best.g / best.n;
  const bgB = best.b / best.n;
  const tolerance = 46;
  const close = (i: number) =>
    Math.abs(data[i] - bgR) <= tolerance &&
    Math.abs(data[i + 1] - bgG) <= tolerance &&
    Math.abs(data[i + 2] - bgB) <= tolerance;

  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const push = (index: number) => {
    if (visited[index]) return;
    const i = index * 4;
    if (data[i + 3] === 0) return;
    if (!close(i)) return;
    visited[index] = 1;
    queue[tail++] = index;
  };
  for (const index of borderPixels) push(index);
  while (head < tail) {
    const index = queue[head++];
    data[index * 4 + 3] = 0;
    const x = index % width;
    const y = (index - x) / width;
    if (x > 0) push(index - 1);
    if (x < width - 1) push(index + 1);
    if (y > 0) push(index - width);
    if (y < height - 1) push(index + width);
  }
  if (tail === 0) return 0;

  // Soften the one-pixel fringe next to the removed backdrop.
  const fringeTolerance = tolerance * 1.5;
  for (let index = 0; index < total; index += 1) {
    if (visited[index]) continue;
    const i = index * 4;
    if (data[i + 3] === 0) continue;
    const x = index % width;
    const y = (index - x) / width;
    const touchesRemoved =
      (x > 0 && visited[index - 1]) ||
      (x < width - 1 && visited[index + 1]) ||
      (y > 0 && visited[index - width]) ||
      (y < height - 1 && visited[index + width]);
    if (!touchesRemoved) continue;
    const near =
      Math.abs(data[i] - bgR) <= fringeTolerance &&
      Math.abs(data[i + 1] - bgG) <= fringeTolerance &&
      Math.abs(data[i + 2] - bgB) <= fringeTolerance;
    if (near) data[i + 3] = Math.round(data[i + 3] * 0.4);
  }
  return tail;
}

function canvasWithSize(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function scaleCanvas(source: HTMLCanvasElement, maxEdge: number): HTMLCanvasElement {
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  const out = canvasWithSize(w, h);
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Could not prepare the layer for saving.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  return out;
}

/** Encode a transparent canvas, preferring WebP with alpha and falling back to PNG. */
export function encodeAlphaLayer(source: HTMLCanvasElement, maxEdge: number, maxChars: number): string {
  let edge = maxEdge;
  let fallback = '';
  let webpSupported = true;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const canvas = scaleCanvas(source, edge);
    if (webpSupported) {
      for (const quality of [0.8, 0.68, 0.56, 0.44, 0.34]) {
        const out = canvas.toDataURL('image/webp', quality);
        if (!out.startsWith('data:image/webp')) {
          webpSupported = false;
          break;
        }
        fallback = out;
        if (out.length <= maxChars) return out;
      }
    }
    if (!webpSupported) {
      const png = canvas.toDataURL('image/png');
      fallback = png;
      if (png.length <= maxChars) return png;
    }
    edge = Math.max(120, Math.round(edge * 0.8));
  }
  return fallback;
}

export interface CutoutResult {
  image: string;
  isolated: boolean;
}

/**
 * Turn a generated layer image into a transparent, tightly cropped cutout.
 * Works with images that already carry alpha and with cutouts painted on a
 * plain backdrop. Throws when no subject can be isolated.
 */
export async function prepareCutoutLayer(
  dataUrl: string,
  options: { maxEdge?: number; maxChars?: number } = {},
): Promise<CutoutResult> {
  const { maxEdge = 380, maxChars = 38_000 } = options;
  const img = await loadImage(dataUrl);
  const sourceW = img.naturalWidth || img.width;
  const sourceH = img.naturalHeight || img.height;
  if (!sourceW || !sourceH) throw new Error('The layer image had no size.');

  const workScale = Math.min(1, 640 / Math.max(sourceW, sourceH));
  const w = Math.max(1, Math.round(sourceW * workScale));
  const h = Math.max(1, Math.round(sourceH * workScale));
  const canvas = canvasWithSize(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not prepare the layer image.');
  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;
  const total = w * h;

  let transparent = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 24) transparent += 1;
  let isolated = transparent / total > 0.025;
  if (!isolated) {
    const removed = removeFlatBackdrop(data, w, h);
    isolated = removed / total > 0.025;
  }
  if (!isolated) {
    throw new Error('the image came back as a full scene, not an isolated cutout');
  }
  ctx.putImageData(imageData, 0, 0);

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const alpha = data[(y * w + x) * 4 + 3];
      if (alpha < 12) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) throw new Error('the layer came back empty');

  const pad = 2;
  const bx = Math.max(0, minX - pad);
  const by = Math.max(0, minY - pad);
  const bw = Math.min(w, maxX + pad + 1) - bx;
  const bh = Math.min(h, maxY + pad + 1) - by;
  const cropped = canvasWithSize(bw, bh);
  const cropCtx = cropped.getContext('2d');
  if (!cropCtx) throw new Error('Could not crop the layer image.');
  cropCtx.drawImage(canvas, bx, by, bw, bh, 0, 0, bw, bh);

  return { image: encodeAlphaLayer(cropped, maxEdge, maxChars), isolated: true };
}
