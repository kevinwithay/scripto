import {
  ELEMENT_TYPES,
  createEmptyProduction,
  type Block,
  type ElementType,
  type Project,
  type SceneMeta,
  type TitlePageData,
} from '../types';
import { getTemplate } from '../data/templates';
import { countWords, paginateScript, type ScriptLayout } from './pagination';
import { uid } from './id';
import { normalizeShots } from './shots';
import { normalizeProduction } from './producer';

export { uid } from './id';

export function safeFileName(title: string, ext: string): string {
  const clean = title
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${clean || 'Untitled screenplay'}.${ext}`;
}

export function draftDateNow(now = new Date()): string {
  const month = now.toLocaleString('en-US', { month: 'long' });
  return `First draft · ${month} ${now.getFullYear()}`;
}

export function createProject(input: {
  title: string;
  template: string;
  accent?: string;
  now?: Date;
}): Project {
  const now = input.now ?? new Date();
  const template = getTemplate(input.template);
  const iso = now.toISOString();
  return {
    id: uid('script'),
    title: input.title.trim() || 'Untitled screenplay',
    template: template.id,
    accent: input.accent || template.accent,
    logline: '',
    titlePage: {
      author: '',
      credit: template.credit,
      basedOn: '',
      draftDate: draftDateNow(now),
      contact: '',
    },
    includeTitlePage: true,
    blocks: [
      { id: uid('b'), type: 'scene_heading', text: '' },
      { id: uid('b'), type: 'action', text: '' },
    ],
    sceneMeta: {},
    shots: [],
    production: createEmptyProduction(),
    createdAt: iso,
    updatedAt: iso,
    schemaVersion: 1,
  };
}

/* ------------------------------------------------------------------ */
/* Scene headings                                                      */
/* ------------------------------------------------------------------ */

export interface ParsedHeading {
  intExt: string;
  location: string;
  time: string;
}

const PREFIX_RE = /^(INT\.?\/EXT\.?|EXT\.?\/INT\.?|INT\/EXT|EXT\/INT|I\/E\.?|INT\.?|EXT\.?|EST\.?)\s+(.*)$/i;

/** "- NIGHT", "- DAY 2", "- 3 AM", "- 夜": after the last dash, starting with a letter or a clock time. */
const TIME_OF_DAY =
  /^(.*?)\s+[-–—]\s+((?:\p{L}|\d{1,2}(?:[:.]\d\d)?\s*[AP]\.?M\b)[\p{L}\p{M}\p{N} .,:'’]*)$/iu;

export function normalizeIntExt(raw: string): string {
  const v = raw.toUpperCase().replace(/\s+/g, '').replace(/\./g, '');
  if (v === 'INT/EXT' || v === 'EXT/INT' || v === 'I/E' || v === 'IE') return 'INT/EXT';
  if (v.startsWith('INT')) return 'INT';
  if (v.startsWith('EXT')) return 'EXT';
  if (v.startsWith('EST')) return 'EST';
  return raw.toUpperCase().replace(/\.$/, '');
}

export function parseHeading(text: string): ParsedHeading {
  const raw = text.replace(/\s+/g, ' ').trim();
  if (!raw) return { intExt: '', location: '', time: '' };
  const m = raw.match(PREFIX_RE);
  const intExt = m ? normalizeIntExt(m[1]) : '';
  const rest = m ? m[2].trim() : raw;
  const dash = rest.match(TIME_OF_DAY);
  if (dash) {
    return {
      intExt,
      location: dash[1].replace(/[-–—\s]+$/, '').trim().toUpperCase(),
      time: dash[2].trim().toUpperCase(),
    };
  }
  return { intExt, location: rest.replace(/[-–—\s]+$/, '').trim().toUpperCase(), time: '' };
}

export interface SceneInfo extends ParsedHeading {
  id: string;
  number: number;
  heading: string;
  blockIndex: number;
  synopsis: string;
}

export function getScenes(project: Pick<Project, 'blocks' | 'sceneMeta'>): SceneInfo[] {
  const scenes: SceneInfo[] = [];
  project.blocks.forEach((block, index) => {
    if (block.type !== 'scene_heading') return;
    const heading = block.text.replace(/\s+/g, ' ').trim();
    if (!heading) return;
    const parsed = parseHeading(heading);
    scenes.push({
      id: block.id,
      number: scenes.length + 1,
      heading: heading.toUpperCase(),
      blockIndex: index,
      synopsis: project.sceneMeta[block.id]?.synopsis ?? '',
      ...parsed,
    });
  });
  return scenes;
}

/** The scene that contains block `activeId` (or null when before any scene). */
export function activeSceneId(blocks: Block[], activeId: string | null): string | null {
  if (!activeId) return null;
  let found: string | null = null;
  for (const block of blocks) {
    if (block.type === 'scene_heading' && block.text.trim()) found = block.id;
    if (block.id === activeId) return found;
  }
  return found;
}

/* ------------------------------------------------------------------ */
/* Breakdown                                                           */
/* ------------------------------------------------------------------ */

export interface CharacterRow {
  name: string;
  lines: number;
  words: number;
  scenes: number[];
  sceneCount: number;
}

export interface SceneRow extends SceneInfo {
  startPage: number;
  endPage: number;
  characters: string[];
}

export interface ScriptAnalysis {
  layout: ScriptLayout;
  scenes: SceneInfo[];
  sceneRows: SceneRow[];
  characters: CharacterRow[];
  locations: string[];
  runtimeMinutes: number;
}

export function rosterName(cue: string): string {
  const upper = cue.replace(/\s+/g, ' ').trim().toUpperCase();
  const stripped = upper.replace(/(\s*\([^)]*\))+\s*$/g, '').trim();
  return stripped || upper;
}

const SPEECH_CHILD: ElementType[] = ['dialogue', 'parenthetical'];

export function analyzeScript(project: Project, precomputed?: ScriptLayout): ScriptAnalysis {
  const layout = precomputed ?? paginateScript(project.blocks);
  const scenes = getScenes(project);
  const sceneRows: SceneRow[] = scenes.map((scene) => {
    const pages = layout.blockPages[scene.id];
    return {
      ...scene,
      startPage: pages?.start ?? 1,
      endPage: pages?.start ?? 1,
      characters: [],
    };
  });
  // A scene runs until the page before the next scene starts (or the last page).
  for (let i = 0; i < sceneRows.length; i += 1) {
    const start = sceneRows[i].startPage;
    const nextStart = sceneRows[i + 1]?.startPage;
    if (nextStart === undefined) sceneRows[i].endPage = Math.max(start, layout.pageCount);
    else sceneRows[i].endPage = nextStart > start ? nextStart - 1 : start;
  }

  const byId = new Map(sceneRows.map((row) => [row.id, row]));
  const characterMap = new Map<string, CharacterRow>();
  let currentScene: SceneRow | null = null;

  for (let i = 0; i < project.blocks.length; i += 1) {
    const block = project.blocks[i];
    if (block.type === 'scene_heading') {
      if (block.text.trim()) currentScene = byId.get(block.id) ?? currentScene;
      continue;
    }
    if (block.type !== 'character') continue;
    const raw = block.text.trim();
    if (!raw) continue;
    const name = rosterName(raw);
    let row = characterMap.get(name);
    if (!row) {
      row = { name, lines: 0, words: 0, scenes: [], sceneCount: 0 };
      characterMap.set(name, row);
    }
    if (currentScene) {
      if (!currentScene.characters.includes(name)) currentScene.characters.push(name);
      if (!row.scenes.includes(currentScene.number)) row.scenes.push(currentScene.number);
    }
    let j = i + 1;
    while (j < project.blocks.length && SPEECH_CHILD.includes(project.blocks[j].type)) {
      const child = project.blocks[j];
      if (child.type === 'dialogue' && child.text.trim()) {
        row.lines += 1;
        row.words += countWords(child.text);
      }
      j += 1;
    }
  }

  const characters = [...characterMap.values()]
    .map((c) => ({ ...c, scenes: [...c.scenes].sort((a, b) => a - b), sceneCount: c.scenes.length }))
    .sort((a, b) => b.words - a.words || b.lines - a.lines || a.name.localeCompare(b.name));

  const locationSet = new Set<string>();
  for (const row of sceneRows) {
    if (row.location) locationSet.add(`${row.intExt}|${row.location.toUpperCase()}`);
  }

  const runtimeMinutes = layout.wordCount > 0 ? Math.max(1, Math.round(layout.pageCount)) : 0;

  return {
    layout,
    scenes,
    sceneRows,
    characters,
    locations: [...locationSet].map((k) => k.split('|').slice(1).join('|')),
    runtimeMinutes,
  };
}

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

export function relativeTime(iso: string, now = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return '';
  const diff = now.getTime() - then.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatPages(n: number): string {
  return `${n} page${n === 1 ? '' : 's'}`;
}

export function wordCountOf(blocks: Block[]): number {
  let n = 0;
  for (const b of blocks) n += countWords(b.text);
  return n;
}

/* ------------------------------------------------------------------ */
/* Normalisation / imports                                             */
/* ------------------------------------------------------------------ */

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function normalizeTitlePage(raw: unknown): TitlePageData {
  const r = isRecord(raw) ? raw : {};
  return {
    author: str(r.author),
    credit: str(r.credit, 'Written by'),
    basedOn: str(r.basedOn),
    draftDate: str(r.draftDate, draftDateNow()),
    contact: str(r.contact),
  };
}

/** Accept an untrusted object (e.g. a .scripto backup) and return a valid project. */
export function normalizeProject(raw: unknown, opts: { title?: string; newId?: boolean } = {}): Project {
  if (!isRecord(raw)) throw new Error('That file does not look like a Scripto project.');
  const template = str(raw.template, 'feature');
  const tpl = getTemplate(template);
  const blocksRaw = Array.isArray(raw.blocks) ? raw.blocks : [];
  const blocks: Block[] = [];
  for (const item of blocksRaw) {
    if (!isRecord(item)) continue;
    const type = str(item.type) as ElementType;
    if (!ELEMENT_TYPES.includes(type)) continue;
    const text = str(item.text);
    if (!text.trim() && !blocks.length) {
      blocks.push({ id: str(item.id) || uid('b'), type: type === 'scene_heading' ? 'scene_heading' : 'action', text: '' });
      continue;
    }
    blocks.push({ id: str(item.id) || uid('b'), type, text });
  }
  if (!blocks.length) {
    blocks.push({ id: uid('b'), type: 'scene_heading', text: '' }, { id: uid('b'), type: 'action', text: '' });
  }
  // Guarantee unique block ids.
  const seen = new Set<string>();
  for (const block of blocks) {
    if (seen.has(block.id)) block.id = uid('b');
    seen.add(block.id);
  }
  const metaRaw = isRecord(raw.sceneMeta) ? raw.sceneMeta : {};
  const sceneMeta: Record<string, SceneMeta> = {};
  for (const [key, value] of Object.entries(metaRaw)) {
    if (!seen.has(key)) continue;
    if (isRecord(value) && typeof value.synopsis === 'string') sceneMeta[key] = { synopsis: value.synopsis };
  }
  const nowIso = new Date().toISOString();
  const accentRaw = str(raw.accent);
  const accent = /^#[0-9a-fA-F]{6}$/.test(accentRaw) ? accentRaw : tpl.accent;
  const title = (opts.title ?? str(raw.title)).trim() || 'Untitled screenplay';
  const created = str(raw.createdAt, nowIso);
  return {
    id: opts.newId || !str(raw.id) ? uid('script') : str(raw.id),
    title,
    template: tpl.id,
    accent,
    logline: str(raw.logline),
    titlePage: normalizeTitlePage(raw.titlePage),
    includeTitlePage: raw.includeTitlePage !== false,
    blocks,
    sceneMeta,
    shots: normalizeShots(raw.shots),
    production: normalizeProduction(raw.production),
    createdAt: created,
    updatedAt: str(raw.updatedAt, created),
    schemaVersion: 1,
  };
}

export function serializeProject(project: Project): string {
  return JSON.stringify(project, null, 2);
}
