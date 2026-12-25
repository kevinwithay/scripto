import type { Block, Project, Shot, ShotLayer } from '../types';
import { uid } from './id';

/** Suggested values for the shot detail fields (used by datalists). */
export const SHOT_TYPE_OPTIONS = [
  'Establishing shot',
  'Wide shot',
  'Full shot',
  'Medium wide shot',
  'Medium shot',
  'Medium close-up',
  'Close-up',
  'Extreme close-up',
  'Over-the-shoulder',
  'Two-shot',
  'Point of view',
  'Insert',
  'Tracking shot',
  'Aerial shot',
  'Montage',
];

export const SHOT_ANGLE_OPTIONS = [
  'Eye level',
  'High angle',
  'Low angle',
  'Dutch angle',
  'Overhead',
  "Bird's-eye",
  "Worm's-eye",
  'Profile',
];

export const SHOT_MOVEMENT_OPTIONS = [
  'Static',
  'Push in',
  'Pull out',
  'Pan',
  'Tilt',
  'Tracking',
  'Handheld',
  'Dolly',
  'Crane',
  'Drone',
  'Whip pan',
  'Zoom',
];

export const SHOT_LENS_OPTIONS = [
  '16mm',
  '24mm',
  '28mm',
  '35mm',
  '50mm',
  '85mm',
  '100mm macro',
  '135mm',
  '18-55mm',
  '24-70mm',
  '70-200mm',
];

export const SHOT_EQUIPMENT_OPTIONS = [
  'Tripod',
  'Handheld',
  'Gimbal',
  'Shoulder rig',
  'Slider',
  'Jib',
  'Crane',
  'Drone',
  'Steadicam',
  'Car mount',
];

export interface ShotSceneRef {
  id: string;
  heading: string;
  number: number;
  intExt?: string;
  location?: string;
  time?: string;
}

export function padShotNumber(n: number): string {
  return String(Math.max(1, Math.floor(n))).padStart(2, '0');
}

/* ------------------------------------------------------------------ */
/* Creating, normalising and copying shots                             */
/* ------------------------------------------------------------------ */

export function createShot(input: Partial<Shot> = {}): Shot {
  return {
    id: uid('shot'),
    sceneId: input.sceneId ?? null,
    shotType: input.shotType ?? '',
    angle: input.angle ?? '',
    movement: input.movement ?? '',
    lens: input.lens ?? '',
    equipment: input.equipment ?? '',
    cast: input.cast ?? '',
    description: input.description ?? '',
    notes: input.notes ?? '',
    prompt: input.prompt ?? '',
    visual: input.visual ?? '',
    layers: input.layers ?? [],
    visualModel: input.visualModel ?? '',
    done: input.done ?? false,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Stored visuals are compact data URLs; anything larger or malformed is ignored. */
export const MAX_STORED_VISUAL_CHARS = 300_000;
export const MAX_STORED_LAYER_CHARS = 300_000;
export const MAX_STORED_LAYERS = 10;

const RASTER_IMAGE_RE = /^data:image\/(?:png|jpe?g|webp);base64,/i;
const SVG_IMAGE_RE = /^data:image\/svg\+xml(?:;utf8|;charset=utf-8)?,/i;

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/** Validate one stored layer (generated cutout, background plate or stand-in model). */
export function normalizeShotLayer(raw: unknown): ShotLayer | null {
  if (!isRecord(raw)) return null;
  const text = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string) : '');
  const image = text('image');
  const isRaster = RASTER_IMAGE_RE.test(image) && image.length <= MAX_STORED_LAYER_CHARS;
  const isSvg = SVG_IMAGE_RE.test(image) && image.length <= 24_000;
  if (!isRaster && !isSvg) return null;
  const kind: ShotLayer['kind'] = raw.kind === 'background' ? 'background' : raw.kind === 'person' ? 'person' : 'object';
  const x = clampNumber(raw.x, 20, -200, 200);
  const y = clampNumber(raw.y, 20, -200, 200);
  const width = clampNumber(raw.width, 24, 2, 200);
  const layer: ShotLayer = {
    id: text('id') || uid('layer'),
    kind,
    name: text('name').replace(/\s+/g, ' ').trim() || (kind === 'background' ? 'Background' : kind === 'person' ? 'Person' : 'Object'),
    image,
    x,
    y,
    width,
    homeX: clampNumber(raw.homeX, x, -200, 200),
    homeY: clampNumber(raw.homeY, y, -200, 200),
    homeWidth: clampNumber(raw.homeWidth, width, 2, 200),
    hidden: raw.hidden === true,
  };
  const model = text('model');
  const color = text('color');
  if (model) layer.model = model;
  if (/^#[0-9a-fA-F]{6}$/.test(color)) layer.color = color;
  return layer;
}

export function normalizeShotLayers(raw: unknown): ShotLayer[] {
  if (!Array.isArray(raw)) return [];
  const layers: ShotLayer[] = [];
  const seen = new Set<string>();
  let background: ShotLayer | null = null;
  for (const item of raw) {
    const layer = normalizeShotLayer(item);
    if (!layer) continue;
    if (seen.has(layer.id)) layer.id = uid('layer');
    seen.add(layer.id);
    if (layer.kind === 'background') {
      if (!background) background = layer;
      continue;
    }
    layers.push(layer);
  }
  const result = background ? [background, ...layers] : layers;
  return result.slice(0, MAX_STORED_LAYERS);
}

export function hasShotVisual(shot: Pick<Shot, 'visual' | 'layers'>): boolean {
  return Boolean(shot.visual || (shot.layers && shot.layers.length > 0));
}

export function normalizeShot(raw: unknown): Shot | null {
  if (!isRecord(raw)) return null;
  const text = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string) : '');
  const visualRaw = text('visual');
  const visual =
    /^data:image\/(?:png|jpe?g|webp);base64,/i.test(visualRaw) && visualRaw.length <= MAX_STORED_VISUAL_CHARS
      ? visualRaw
      : '';
  const layers = normalizeShotLayers(raw.layers);
  const sceneRaw = raw.sceneId;
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : uid('shot'),
    sceneId: typeof sceneRaw === 'string' && sceneRaw.trim() ? sceneRaw : null,
    shotType: text('shotType'),
    angle: text('angle'),
    movement: text('movement'),
    lens: text('lens'),
    equipment: text('equipment'),
    cast: text('cast'),
    description: text('description'),
    notes: text('notes'),
    prompt: text('prompt'),
    visual,
    layers,
    visualModel: visual || layers.length ? text('visualModel') : '',
    done: raw.done === true,
  };
}

export function normalizeShots(raw: unknown): Shot[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const shots: Shot[] = [];
  for (const item of raw) {
    const shot = normalizeShot(item);
    if (!shot) continue;
    if (seen.has(shot.id)) shot.id = uid('shot');
    seen.add(shot.id);
    shots.push(shot);
  }
  return shots;
}

/** Copy shots for a duplicated script, following the remapped scene heading ids. */
export function remapShotsForCopy(shots: Shot[], blockIdMap: Map<string, string>): Shot[] {
  return shots.map((shot) => ({
    ...shot,
    id: uid('shot'),
    sceneId: shot.sceneId ? (blockIdMap.get(shot.sceneId) ?? null) : null,
  }));
}

/* ------------------------------------------------------------------ */
/* Grouping and ordering                                               */
/* ------------------------------------------------------------------ */

export interface ShotGroup {
  scene: ShotSceneRef | null;
  shots: Shot[];
}

/** Shots grouped under their scene in script order; orphaned shots go last. */
export function groupShotsByScene(shots: Shot[], scenes: ShotSceneRef[]): ShotGroup[] {
  const groups: ShotGroup[] = scenes.map((scene) => ({ scene, shots: [] }));
  const byId = new Map(groups.map((group) => [group.scene!.id, group]));
  const unassigned: Shot[] = [];
  for (const shot of shots) {
    const group = shot.sceneId ? byId.get(shot.sceneId) : undefined;
    if (group) group.shots.push(shot);
    else unassigned.push(shot);
  }
  const result = groups.filter((group) => group.shots.length > 0);
  if (unassigned.length) result.push({ scene: null, shots: unassigned });
  return result;
}

/** Global shot numbers (1-based) in display order. */
export function shotNumberMap(groups: ShotGroup[]): Map<string, number> {
  const map = new Map<string, number>();
  let n = 0;
  for (const group of groups) {
    for (const shot of group.shots) {
      n += 1;
      map.set(shot.id, n);
    }
  }
  return map;
}

export function flatShotOrder(shots: Shot[], scenes: ShotSceneRef[]): Shot[] {
  return groupShotsByScene(shots, scenes).flatMap((group) => group.shots);
}

/** Whether the shot can move up or down inside its own scene group. */
export function moveShot(shots: Shot[], scenes: ShotSceneRef[], id: string, direction: -1 | 1): Shot[] {
  const groups = groupShotsByScene(shots, scenes);
  const group = groups.find((item) => item.shots.some((shot) => shot.id === id));
  if (!group) return shots;
  const index = group.shots.findIndex((shot) => shot.id === id);
  const target = index + direction;
  if (target < 0 || target >= group.shots.length) return shots;
  const next = [...group.shots];
  [next[index], next[target]] = [next[target], next[index]];
  group.shots = next;
  return groups.flatMap((item) => item.shots);
}

/** Insert a new shot after the last shot already assigned to that scene. */
export function appendShotToScene(shots: Shot[], scenes: ShotSceneRef[], shot: Shot): Shot[] {
  if (!shot.sceneId || !scenes.some((scene) => scene.id === shot.sceneId)) return [...shots, shot];
  const next = [...shots];
  let insertAt = -1;
  for (let i = 0; i < next.length; i += 1) {
    if (next[i].sceneId === shot.sceneId) insertAt = i;
  }
  if (insertAt < 0) return [...next, shot];
  next.splice(insertAt + 1, 0, shot);
  return next;
}

export interface ShotStats {
  total: number;
  filmed: number;
  visuals: number;
  scenes: number;
}

export function shotStats(shots: Shot[], scenes: ShotSceneRef[]): ShotStats {
  const knownScenes = new Set(scenes.map((scene) => scene.id));
  const sceneIds = new Set<string>();
  let filmed = 0;
  let visuals = 0;
  for (const shot of shots) {
    if (shot.done) filmed += 1;
    if (hasShotVisual(shot)) visuals += 1;
    if (shot.sceneId && knownScenes.has(shot.sceneId)) sceneIds.add(shot.sceneId);
  }
  return { total: shots.length, filmed, visuals, scenes: sceneIds.size };
}

/* ------------------------------------------------------------------ */
/* Concept visual prompts                                              */
/* ------------------------------------------------------------------ */

export interface ShotPromptContext {
  scene?: ShotSceneRef | null;
  projectTitle?: string;
}

function tidySentence(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return /[.!?…]["'”’)]?$/.test(clean) ? clean : `${clean}.`;
}

function capitalize(text: string): string {
  if (!text) return text;
  const first = text[0];
  return first === first.toLowerCase() && first !== first.toUpperCase() ? first.toUpperCase() + text.slice(1) : text;
}

/**
 * Draft a text-to-image prompt from the shot's own details. Returns '' when
 * the shot has nothing to describe yet.
 */
export function buildShotPrompt(shot: Pick<Shot, 'shotType' | 'angle' | 'movement' | 'description' | 'notes' | 'cast'>, ctx: ShotPromptContext = {}): string {
  const hasDetail = [shot.description, shot.shotType, shot.angle, shot.movement, shot.notes, shot.cast].some(
    (value) => value.trim().length > 0,
  );
  if (!hasDetail) return '';

  const parts: string[] = ['Cinematic film still.'];
  const camera = [shot.shotType, shot.angle, shot.movement]
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => (value.toLowerCase() === 'static' ? 'static camera' : value))
    .join(', ');
  const description = shot.description.replace(/\s+/g, ' ').trim();
  if (camera && description) parts.push(`${capitalize(camera)}: ${tidySentence(description)}`);
  else if (camera) parts.push(`${capitalize(camera)}.`);
  else if (description) parts.push(tidySentence(description));

  const scene = ctx.scene;
  if (scene) {
    const setting: string[] = [];
    if (scene.intExt === 'INT') setting.push('interior');
    else if (scene.intExt === 'EXT') setting.push('exterior');
    else if (scene.intExt === 'INT/EXT') setting.push('interior/exterior');
    if (scene.location) setting.push(scene.location.toLowerCase());
    if (scene.time) setting.push(scene.time.toLowerCase());
    if (setting.length) parts.push(`Setting: ${setting.join(', ')}.`);
  }
  if (shot.cast.trim()) parts.push(`Cast: ${shot.cast.replace(/\s+/g, ' ').trim()}.`);
  const notes = tidySentence(shot.notes);
  if (notes) parts.push(notes);
  parts.push('Photorealistic, natural light, shallow depth of field, cinematic colour grade, widescreen composition, no text, no watermarks.');
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/** Fill in any missing prompts (without touching prompts the writer or AI wrote). */
export function fillMissingPrompts(shots: Shot[], scenes: ShotSceneRef[], projectTitle = ''): Shot[] {
  const byId = new Map(scenes.map((scene) => [scene.id, scene]));
  return shots.map((shot) => {
    if (shot.prompt.trim()) return shot;
    const scene = shot.sceneId ? (byId.get(shot.sceneId) ?? null) : null;
    return { ...shot, prompt: buildShotPrompt(shot, { scene, projectTitle }) };
  });
}

/* ------------------------------------------------------------------ */
/* Script excerpting for AI shot-list generation                       */
/* ------------------------------------------------------------------ */

/** Small readable transcript of a scene's blocks (heading excluded). */
function formatBlocksForShots(blocks: Block[], start: number, end: number): string {
  const lines: string[] = [];
  let i = start;
  while (i < end) {
    const block = blocks[i];
    const text = block.text.trim();
    if (!text) {
      i += 1;
      continue;
    }
    if (block.type === 'character') {
      const name = text.replace(/\s+/g, ' ').toUpperCase();
      let j = i + 1;
      let paren = '';
      const speech: string[] = [];
      while (j < end && (blocks[j].type === 'dialogue' || blocks[j].type === 'parenthetical')) {
        const t = blocks[j].text.replace(/\s+/g, ' ').trim();
        if (blocks[j].type === 'parenthetical') {
          if (t) paren = t.startsWith('(') ? t : `(${t})`;
        } else if (t) {
          speech.push(t);
        }
        j += 1;
      }
      if (speech.length) lines.push(`${name}${paren ? ` ${paren}` : ''}: ${speech.join(' ')}`);
      else lines.push(name);
      i = j;
      continue;
    }
    if (block.type === 'shot') lines.push(`SHOT: ${text}`);
    else if (block.type === 'transition' || block.type === 'general') lines.push(text);
    else lines.push(text.replace(/\s+/g, ' '));
    i += 1;
  }
  return lines.join('\n').trim();
}

export interface ShotListChunk {
  /** Script excerpt sent to the model, with [SCENE n] markers. */
  text: string;
  /** Scene number (1-based) → scene heading block id. */
  sceneIds: Record<number, string>;
  sceneNumbers: number[];
  /** Used when the model omits or garbles a scene number and the chunk holds one scene. */
  fallbackSceneId: string | null;
}

export const SHOT_LIST_CHUNK_CHARS = 14_000;

/**
 * Split the script into scene-aligned excerpts small enough for one model
 * call each. Returns [] when there is no script content to work from yet.
 */
export function buildShotListChunks(
  project: Pick<Project, 'blocks' | 'sceneMeta'>,
  maxChars = SHOT_LIST_CHUNK_CHARS,
): ShotListChunk[] {
  const { blocks } = project;
  const hasContent = blocks.some((block) => block.type !== 'scene_heading' && block.text.trim().length > 0);
  if (!hasContent) return [];

  const headings: { block: Block; index: number }[] = [];
  blocks.forEach((block, index) => {
    if (block.type === 'scene_heading' && block.text.trim()) headings.push({ block, index });
  });

  const entries: { number: number; sceneId: string | null; text: string }[] = [];
  if (headings.length) {
    headings.forEach((heading, idx) => {
      const end = idx + 1 < headings.length ? headings[idx + 1].index : blocks.length;
      const synopsis = project.sceneMeta?.[heading.block.id]?.synopsis?.trim();
      const title = heading.block.text.replace(/\s+/g, ' ').trim().toUpperCase();
      const body = formatBlocksForShots(blocks, heading.index + 1, end);
      const parts = [`[SCENE ${idx + 1}]`, title];
      if (synopsis) parts.push(`Synopsis: ${synopsis.replace(/\s+/g, ' ')}`);
      if (body) parts.push(body);
      entries.push({ number: idx + 1, sceneId: heading.block.id, text: parts.join('\n') });
    });
  } else {
    const body = formatBlocksForShots(blocks, 0, blocks.length);
    entries.push({
      number: 1,
      sceneId: null,
      text: `[SCENE 1]\n(No scene heading yet — treat this as one scene.)\n${body}`,
    });
  }

  const chunks: ShotListChunk[] = [];
  let current: typeof entries = [];
  let currentChars = 0;
  const flush = () => {
    if (!current.length) return;
    const sceneIds: Record<number, string> = {};
    for (const entry of current) {
      if (entry.sceneId) sceneIds[entry.number] = entry.sceneId;
    }
    chunks.push({
      text: current.map((entry) => entry.text).join('\n\n'),
      sceneIds,
      sceneNumbers: current.map((entry) => entry.number),
      fallbackSceneId: current.length === 1 ? (current[0].sceneId ?? null) : null,
    });
    current = [];
    currentChars = 0;
  };
  for (const entry of entries) {
    const size = entry.text.length + 2;
    if (current.length && currentChars + size > maxChars) flush();
    current.push(entry);
    currentChars += size;
  }
  flush();
  return chunks;
}

/* ------------------------------------------------------------------ */
/* Parsing the model's shot list JSON                                  */
/* ------------------------------------------------------------------ */

export function extractJson(content: string): unknown | null {
  let text = content.trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const candidates = [text];
  const objStart = text.indexOf('{');
  const objEnd = text.lastIndexOf('}');
  if (objStart >= 0 && objEnd > objStart) candidates.push(text.slice(objStart, objEnd + 1));
  const arrStart = text.indexOf('[');
  const arrEnd = text.lastIndexOf(']');
  if (arrStart >= 0 && arrEnd > arrStart) candidates.push(text.slice(arrStart, arrEnd + 1));
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // try the next candidate slice
    }
  }
  return null;
}

interface RawShotItem {
  raw: Record<string, unknown>;
  sceneHint?: unknown;
}

function rawShotItems(parsed: unknown): RawShotItem[] {
  const out: RawShotItem[] = [];
  const addArray = (value: unknown, sceneHint?: unknown) => {
    if (!Array.isArray(value)) return;
    for (const item of value) {
      if (isRecord(item)) out.push({ raw: item, sceneHint });
    }
  };
  if (Array.isArray(parsed)) {
    addArray(parsed);
    return out;
  }
  if (!isRecord(parsed)) return out;
  for (const key of ['shots', 'shotList', 'shot_list', 'items', 'list']) {
    if (Array.isArray(parsed[key])) {
      addArray(parsed[key]);
      if (out.length) return out;
    }
  }
  if (Array.isArray(parsed.scenes)) {
    for (const scene of parsed.scenes) {
      if (!isRecord(scene)) continue;
      const hint = scene.scene ?? scene.sceneNumber ?? scene.scene_number ?? scene.number ?? scene.sceneIndex;
      const nested = scene.shots ?? scene.shotList ?? scene.shot_list ?? scene.items;
      if (Array.isArray(nested)) addArray(nested, hint);
      else if (scene.description || scene.shot || scene.shotType || scene.shot_type) out.push({ raw: scene, sceneHint: hint });
    }
    return out;
  }
  if (parsed.description || parsed.shot || parsed.shotType || parsed.shot_type || parsed.prompt) out.push({ raw: parsed });
  return out;
}

function pickText(raw: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === 'string' && value.trim()) return value.replace(/\s+/g, ' ').trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (Array.isArray(value)) {
      const joined = value
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.replace(/\s+/g, ' ').trim())
        .join(', ');
      if (joined) return joined;
    }
  }
  return '';
}

function sceneNumberFrom(hint: unknown): number | null {
  if (typeof hint === 'number' && Number.isFinite(hint)) return Math.trunc(hint);
  if (typeof hint === 'string') {
    const match = hint.match(/\d+/);
    if (match) return Number.parseInt(match[0], 10);
  }
  return null;
}

/**
 * Parse the JSON returned by the model into shots. Returns [] when the answer
 * has no usable shot data so the caller can show a clear retry message.
 */
export function parseShotList(
  content: string,
  sceneIds: Record<number, string> = {},
  fallbackSceneId: string | null = null,
): Shot[] {
  const parsed = extractJson(content);
  if (!parsed) return [];
  const items = rawShotItems(parsed);
  const shots: Shot[] = [];
  for (const { raw, sceneHint } of items) {
    const description = pickText(raw, ['description', 'shot', 'action', 'subject', 'summary', 'what']);
    const prompt = pickText(raw, [
      'prompt',
      'conceptPrompt',
      'concept_prompt',
      'imagePrompt',
      'image_prompt',
      'visualPrompt',
      'visual_prompt',
      'conceptVisual',
      'concept_visual',
    ]);
    const shotType = pickText(raw, ['shotType', 'shot_type', 'type', 'size', 'framing']);
    if (!description && !prompt && !shotType) continue;
    const rawScene =
      raw.scene ?? raw.sceneNumber ?? raw.scene_number ?? raw.sceneIndex ?? raw.scene_index ?? raw.sceneNo ?? sceneHint;
    const sceneNumber = sceneNumberFrom(rawScene);
    const sceneId = (sceneNumber !== null ? sceneIds[sceneNumber] : undefined) ?? fallbackSceneId ?? null;
    shots.push(
      createShot({
        sceneId,
        shotType,
        angle: pickText(raw, ['angle', 'cameraAngle', 'camera_angle', 'camera']),
        movement: pickText(raw, ['movement', 'cameraMovement', 'camera_movement', 'move']),
        lens: pickText(raw, ['lens', 'focalLength', 'focal_length']),
        equipment: pickText(raw, ['equipment', 'gear', 'rig', 'support']),
        cast: pickText(raw, ['cast', 'characters', 'talent', 'subjects']),
        description,
        notes: pickText(raw, ['notes', 'note', 'productionNotes', 'production_notes', 'lighting', 'comments']),
        prompt,
      }),
    );
  }
  return shots;
}
