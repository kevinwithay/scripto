import {
  DEFAULT_CALL_SHEET,
  PRODUCER_CATEGORIES,
  type CallSheetInfo,
  type ProducerCategory,
  type ProductionData,
  type ProductionItem,
  type Project,
  type ShootingDay,
} from '../types';
import type { CharacterRow, SceneRow } from './screenplay';
import { uid } from './id';
import { extractJson } from './shots';

/* ------------------------------------------------------------------ */
/* Normalisation                                                       */
/* ------------------------------------------------------------------ */

const CATEGORY_ORDER: ProducerCategory[] = PRODUCER_CATEGORIES.map((entry) => entry.id);
const CATEGORY_SET = new Set<string>(CATEGORY_ORDER);

const CATEGORY_ALIASES: Record<string, ProducerCategory> = {
  actor: 'cast',
  actors: 'cast',
  talent: 'cast',
  character: 'cast',
  characters: 'cast',
  cast: 'cast',
  location: 'locations',
  locations: 'locations',
  setting: 'locations',
  settings: 'locations',
  prop: 'props',
  props: 'props',
  'set dressing': 'props',
  costume: 'wardrobe',
  costumes: 'wardrobe',
  wardrobe: 'wardrobe',
  makeup: 'makeup',
  'make-up': 'makeup',
  hair: 'makeup',
  'makeup & hair': 'makeup',
  'makeup and hair': 'makeup',
  vehicle: 'vehicles',
  vehicles: 'vehicles',
  car: 'vehicles',
  animal: 'animals',
  animals: 'animals',
  extra: 'extras',
  extras: 'extras',
  'background actors': 'extras',
  atmosphere: 'extras',
  crowd: 'extras',
  stunt: 'stunts',
  stunts: 'stunts',
  safety: 'stunts',
  vfx: 'vfx',
  'visual effects': 'vfx',
  'special effects': 'vfx',
  sfx: 'vfx',
  sound: 'sound',
  playback: 'sound',
  audio: 'sound',
  music: 'sound',
};

export function normalizeProducerCategory(raw: unknown): ProducerCategory | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (CATEGORY_SET.has(key)) return key as ProducerCategory;
  return CATEGORY_ALIASES[key] ?? null;
}

export function categoryLabel(category: ProducerCategory): string {
  return PRODUCER_CATEGORIES.find((entry) => entry.id === category)?.label ?? category;
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeProductionItem(raw: unknown): ProductionItem | null {
  if (!isRecord(raw)) return null;
  const category = normalizeProducerCategory(raw.category ?? raw.type);
  const name = cleanText(raw.name);
  if (!category || !name) return null;
  const sceneIdsRaw = Array.isArray(raw.sceneIds) ? raw.sceneIds : [];
  const sceneIds = Array.from(
    new Set(sceneIdsRaw.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)),
  );
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : uid('item'),
    category,
    name,
    notes: typeof raw.notes === 'string' ? raw.notes.trim() : '',
    sceneIds,
    done: raw.done === true,
  };
}

function padTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return '08:00';
  const h = Math.min(23, Math.max(0, Number.parseInt(match[1], 10)));
  const m = Math.min(59, Math.max(0, Number.parseInt(match[2], 10)));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function normalizeShootingDay(raw: unknown, index: number): ShootingDay | null {
  if (!isRecord(raw)) return null;
  const sceneIdsRaw = Array.isArray(raw.sceneIds) ? raw.sceneIds : [];
  const sceneIds = Array.from(
    new Set(sceneIdsRaw.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)),
  );
  const dateRaw = typeof raw.date === 'string' ? raw.date.trim().slice(0, 10) : '';
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : uid('day'),
    label: cleanText(raw.label) || `Day ${index + 1}`,
    date: /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : '',
    callTime: typeof raw.callTime === 'string' ? padTime(raw.callTime) : '08:00',
    sceneIds,
    notes: typeof raw.notes === 'string' ? raw.notes : '',
  };
}

export function normalizeProduction(raw: unknown): ProductionData {
  const record = isRecord(raw) ? raw : {};
  const items: ProductionItem[] = [];
  if (Array.isArray(record.items)) {
    const ids = new Set<string>();
    for (const entry of record.items) {
      const item = normalizeProductionItem(entry);
      if (!item) continue;
      if (ids.has(item.id)) item.id = uid('item');
      ids.add(item.id);
      items.push(item);
    }
  }
  const days: ShootingDay[] = [];
  if (Array.isArray(record.days)) {
    const ids = new Set<string>();
    record.days.forEach((entry, index) => {
      const day = normalizeShootingDay(entry, index);
      if (!day) return;
      if (ids.has(day.id)) day.id = uid('day');
      ids.add(day.id);
      days.push(day);
    });
  }
  const callSheet: CallSheetInfo = { ...DEFAULT_CALL_SHEET };
  if (isRecord(record.callSheet)) {
    for (const key of Object.keys(DEFAULT_CALL_SHEET) as (keyof CallSheetInfo)[]) {
      if (typeof record.callSheet[key] === 'string') callSheet[key] = record.callSheet[key] as string;
    }
  }
  return { items, days, callSheet };
}

/* ------------------------------------------------------------------ */
/* Baseline sheet (works offline) and AI extraction                    */
/* ------------------------------------------------------------------ */

export function buildBaselineItems(sceneRows: SceneRow[], characters: CharacterRow[]): ProductionItem[] {
  const items: ProductionItem[] = [];
  for (const character of characters) {
    const sceneIds = character.scenes
      .map((number) => sceneRows[number - 1]?.id)
      .filter((id): id is string => Boolean(id));
    items.push({
      id: uid('item'),
      category: 'cast',
      name: character.name,
      notes: `${character.lines} ${character.lines === 1 ? 'line' : 'lines'} · ${character.words} words`,
      sceneIds,
      done: false,
    });
  }

  const locations = new Map<string, { name: string; intExt: string; times: string[]; sceneIds: string[] }>();
  for (const scene of sceneRows) {
    const place = (scene.location || scene.heading || 'Location').trim();
    const key = `${scene.intExt}|${place}`;
    const entry = locations.get(key) ?? { name: place, intExt: scene.intExt, times: [], sceneIds: [] };
    entry.sceneIds.push(scene.id);
    if (scene.time && !entry.times.includes(scene.time)) entry.times.push(scene.time);
    locations.set(key, entry);
  }
  for (const entry of locations.values()) {
    const bits = [entry.intExt, entry.times.join(' / ')].filter(Boolean);
    items.push({
      id: uid('item'),
      category: 'locations',
      name: entry.name,
      notes: bits.join(' · '),
      sceneIds: entry.sceneIds,
      done: false,
    });
  }
  return items;
}

function sceneNumbersFrom(raw: unknown): number[] {
  const out: number[] = [];
  const push = (value: unknown) => {
    if (typeof value === 'number' && Number.isFinite(value)) out.push(Math.trunc(value));
    else if (typeof value === 'string') {
      for (const match of value.matchAll(/\d+/g)) out.push(Number.parseInt(match[0], 10));
    }
  };
  if (Array.isArray(raw)) raw.forEach(push);
  else push(raw);
  return out;
}

/** Parse the model's producer breakdown JSON for one script excerpt. */
export function parseProducerItems(
  content: string,
  sceneIds: Record<number, string> = {},
  fallbackSceneId: string | null = null,
): ProductionItem[] {
  const parsed = extractJson(content);
  if (!parsed) return [];
  let rawItems: unknown[] = [];
  if (Array.isArray(parsed)) rawItems = parsed;
  else if (isRecord(parsed)) {
    for (const key of ['items', 'breakdown', 'requirements', 'needs', 'list']) {
      if (Array.isArray(parsed[key])) {
        rawItems = parsed[key] as unknown[];
        break;
      }
    }
  }
  const items: ProductionItem[] = [];
  for (const entry of rawItems) {
    if (!isRecord(entry)) continue;
    const category = normalizeProducerCategory(entry.category ?? entry.type ?? entry.group);
    const name = cleanText(entry.name ?? entry.item ?? entry.label ?? entry.title);
    if (!category || !name) continue;
    const mapped: string[] = [];
    for (const number of sceneNumbersFrom(
      entry.scenes ?? entry.scene ?? entry.sceneNumbers ?? entry.scene_numbers ?? entry.sceneIndexes,
    )) {
      const id = sceneIds[number];
      if (id && !mapped.includes(id)) mapped.push(id);
    }
    if (!mapped.length && fallbackSceneId) mapped.push(fallbackSceneId);
    items.push({
      id: uid('item'),
      category,
      name,
      notes: cleanText(entry.notes ?? entry.note ?? entry.detail ?? entry.description),
      sceneIds: mapped,
      done: false,
    });
  }
  return items;
}

function itemKey(item: Pick<ProductionItem, 'category' | 'name'>): string {
  return `${item.category}|${item.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
}

/** Merge duplicate requirements, keeping one entry per category + name and unioning scenes/notes. */
export function mergeProducerItems(base: ProductionItem[], extra: ProductionItem[]): ProductionItem[] {
  const merged: ProductionItem[] = [];
  const byKey = new Map<string, ProductionItem>();
  const add = (item: ProductionItem) => {
    const key = itemKey(item);
    const existing = byKey.get(key);
    if (!existing) {
      const copy: ProductionItem = { ...item, sceneIds: [...item.sceneIds] };
      byKey.set(key, copy);
      merged.push(copy);
      return;
    }
    for (const id of item.sceneIds) if (!existing.sceneIds.includes(id)) existing.sceneIds.push(id);
    const incoming = item.notes.trim();
    if (incoming && !existing.notes.includes(incoming)) {
      existing.notes = existing.notes ? `${existing.notes} · ${incoming}` : incoming;
    }
    existing.done = existing.done || item.done;
  };
  base.forEach(add);
  extra.forEach(add);
  return sortProductionItems(merged);
}

export function sortProductionItems(items: ProductionItem[]): ProductionItem[] {
  const order = new Map(CATEGORY_ORDER.map((category, index) => [category, index]));
  return [...items].sort((a, b) => {
    const cat = (order.get(a.category) ?? 99) - (order.get(b.category) ?? 99);
    if (cat !== 0) return cat;
    return a.name.localeCompare(b.name);
  });
}

export function sceneNumberLookup(sceneRows: Pick<SceneRow, 'id' | 'number'>[]): Map<string, number> {
  return new Map(sceneRows.map((scene) => [scene.id, scene.number]));
}

export function itemSceneLabels(item: ProductionItem, lookup: Map<string, number>): string[] {
  return item.sceneIds
    .map((id) => lookup.get(id))
    .filter((number): number is number => typeof number === 'number')
    .sort((a, b) => a - b)
    .map((number) => String(number).padStart(2, '0'));
}

/** Copy producer requirements and shooting days for a duplicated script. */
export function remapProductionForCopy(production: ProductionData, blockIdMap: Map<string, string>): ProductionData {
  const remapIds = (ids: string[]) =>
    Array.from(new Set(ids.map((id) => blockIdMap.get(id)).filter((id): id is string => Boolean(id))));
  return {
    items: production.items.map((item) => ({
      ...item,
      id: uid('item'),
      sceneIds: remapIds(item.sceneIds),
    })),
    days: production.days.map((day) => ({
      ...day,
      id: uid('day'),
      sceneIds: remapIds(day.sceneIds),
    })),
    callSheet: { ...production.callSheet },
  };
}

/* ------------------------------------------------------------------ */
/* Shooting schedule (stripboard)                                      */
/* ------------------------------------------------------------------ */

export function scenePages(scene: Pick<SceneRow, 'startPage' | 'endPage'>): number {
  return Math.max(1, scene.endPage - scene.startPage + 1);
}

/** Rough on-set time for one scene: most of a page per hour, minimum 25 minutes. */
export function sceneShootingMinutes(scene: Pick<SceneRow, 'startPage' | 'endPage'>): number {
  return Math.max(25, Math.round(scenePages(scene) * 55));
}

function timeBucket(time: string): number {
  const upper = time.toUpperCase();
  if (upper.includes('NIGHT') || upper.includes('EVENING') || upper.includes('DUSK')) return 2;
  if (upper.includes('DAWN') || upper.includes('MORNING')) return 0;
  if (upper.includes('DAY') || upper.includes('NOON') || upper.includes('AFTERNOON')) return 1;
  return 1;
}

/**
 * Group scenes by location (set) so the crew shoots each place once, day
 * scenes before night scenes inside a set, then split into days by a rough
 * page and strip budget. Producers can edit every day afterwards.
 */
export function buildShootingSchedule(
  sceneRows: SceneRow[],
  options: { maxPagesPerDay?: number; maxStripsPerDay?: number } = {},
): ShootingDay[] {
  const maxPages = options.maxPagesPerDay ?? 3;
  const maxStrips = options.maxStripsPerDay ?? 8;
  if (!sceneRows.length) return [];
  const sets: SceneRow[][] = [];
  const setIndex = new Map<string, number>();
  for (const scene of sceneRows) {
    const key = `${scene.intExt}|${scene.location || scene.heading}`;
    let index = setIndex.get(key);
    if (index === undefined) {
      index = sets.length;
      setIndex.set(key, index);
      sets.push([]);
    }
    sets[index].push(scene);
  }
  const ordered: SceneRow[] = [];
  for (const set of sets) {
    const sorted = [...set].sort((a, b) => timeBucket(a.time) - timeBucket(b.time) || a.number - b.number);
    ordered.push(...sorted);
  }
  const days: ShootingDay[] = [];
  let current: SceneRow[] = [];
  let pages = 0;
  const flush = () => {
    if (!current.length) return;
    const number = days.length + 1;
    days.push({
      id: uid('day'),
      label: `Day ${number}`,
      date: '',
      callTime: '08:00',
      sceneIds: current.map((scene) => scene.id),
      notes: '',
    });
    current = [];
    pages = 0;
  };
  for (const scene of ordered) {
    const scenePageCount = scenePages(scene);
    if (current.length && (pages + scenePageCount > maxPages || current.length >= maxStrips)) flush();
    current.push(scene);
    pages += scenePageCount;
  }
  flush();
  return days;
}

export function scheduleTotals(day: ShootingDay, sceneRows: SceneRow[]): { scenes: number; pages: number; minutes: number } {
  const byId = new Map(sceneRows.map((scene) => [scene.id, scene]));
  let pages = 0;
  let minutes = 0;
  let scenes = 0;
  for (const id of day.sceneIds) {
    const scene = byId.get(id);
    if (!scene) continue;
    scenes += 1;
    pages += scenePages(scene);
    minutes += sceneShootingMinutes(scene);
  }
  return { scenes, pages, minutes };
}

export function formatMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (!hours) return `${mins} min`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

/* ------------------------------------------------------------------ */
/* Call sheet timeline and cast calls                                  */
/* ------------------------------------------------------------------ */

export function parseTimeToMinutes(value: string, fallback = 8 * 60): number {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return fallback;
  const h = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return fallback;
  return Math.min(23, Math.max(0, h)) * 60 + Math.min(59, Math.max(0, m));
}

/** 24h input minutes → “8:00 AM” style label for the call sheet. */
export function formatClock(totalMinutes: number): string {
  const total = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  const suffix = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${String(mins).padStart(2, '0')} ${suffix}`;
}

export interface CallSheetTimelineRow {
  kind: 'call' | 'scene' | 'lunch' | 'wrap';
  time: string;
  end?: string;
  duration?: string;
  title: string;
  detail: string;
  sceneNumber?: number;
}

/** Build the shooting-day timeline from the call time and each scene's estimate. */
export function buildCallTimeline(day: ShootingDay, sceneRows: SceneRow[]): CallSheetTimelineRow[] {
  const start = parseTimeToMinutes(day.callTime || '08:00');
  const byId = new Map(sceneRows.map((scene) => [scene.id, scene]));
  const scenes = day.sceneIds
    .map((id) => byId.get(id))
    .filter((scene): scene is SceneRow => Boolean(scene));
  const rows: CallSheetTimelineRow[] = [
    {
      kind: 'call',
      time: formatClock(start),
      title: 'Crew call & safety briefing',
      detail: 'Camera, sound, grip and lighting on set.',
    },
  ];
  let cursor = start;
  let lunchDone = start >= 12 * 60;
  const lunchAfter = Math.max(11 * 60 + 30, start + 4 * 60);
  const addLunch = () => {
    rows.push({
      kind: 'lunch',
      time: formatClock(cursor),
      end: formatClock(cursor + 30),
      duration: '30 min',
      title: 'Lunch break',
      detail: 'Crew and cast break.',
    });
    cursor += 30;
    lunchDone = true;
  };
  scenes.forEach((scene, index) => {
    const mins = sceneShootingMinutes(scene);
    if (!lunchDone && index > 0 && cursor >= lunchAfter) addLunch();
    rows.push({
      kind: 'scene',
      time: formatClock(cursor),
      end: formatClock(cursor + mins),
      duration: `${mins} min`,
      title: `Scene ${String(scene.number).padStart(2, '0')} — ${scene.heading}`,
      detail: [scene.intExt, scene.time, scene.characters.length ? `Cast: ${scene.characters.join(', ')}` : '']
        .filter(Boolean)
        .join(' · '),
      sceneNumber: scene.number,
    });
    cursor += mins;
  });
  if (!lunchDone && cursor >= lunchAfter) addLunch();
  rows.push({
    kind: 'wrap',
    time: formatClock(cursor),
    title: 'Camera wrap',
    detail: 'Estimated wrap — de-rig, media backup and location check.',
  });
  return rows;
}

export interface CastCall {
  name: string;
  firstScene: string;
  call: string;
  scenes: string;
}

/** Earliest scene time per cast member in the day, minus a 30-minute prep buffer. */
export function buildCastCalls(day: ShootingDay, sceneRows: SceneRow[], timeline: CallSheetTimelineRow[]): CastCall[] {
  const crewCall = parseTimeToMinutes(day.callTime || '08:00');
  const firstCall = new Map<string, number>();
  const sceneNumbers = new Map<string, string[]>();
  for (const row of timeline) {
    if (row.kind !== 'scene' || row.sceneNumber === undefined) continue;
    const scene = sceneRows.find((entry) => entry.number === row.sceneNumber);
    if (!scene) continue;
    const minutes = parseTimeToMinutes(clockTo24(row.time), crewCall);
    for (const rawName of scene.characters) {
      const name = rawName.trim();
      if (!name) continue;
      if (!firstCall.has(name)) firstCall.set(name, minutes);
      const list = sceneNumbers.get(name) ?? [];
      list.push(String(scene.number).padStart(2, '0'));
      sceneNumbers.set(name, list);
    }
  }
  return Array.from(firstCall.entries())
    .map(([name, minutes]) => ({
      name,
      firstScene: formatClock(minutes),
      call: formatClock(Math.max(crewCall, minutes - 30)),
      scenes: (sceneNumbers.get(name) ?? []).join(', '),
    }))
    .sort((a, b) => parseTimeToMinutes(clockTo24(a.call)) - parseTimeToMinutes(clockTo24(b.call)) || a.name.localeCompare(b.name));
}

/** “8:00 AM” → “08:00” for reuse with parseTimeToMinutes. */
function clockTo24(label: string): string {
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(label.trim());
  if (!match) return label;
  let hours = Number.parseInt(match[1], 10) % 12;
  if (match[3].toUpperCase() === 'PM') hours += 12;
  return `${String(hours).padStart(2, '0')}:${match[2]}`;
}

/** Producer items needed on a given shooting day. */
export function itemsForDay(production: ProductionData, day: ShootingDay): ProductionItem[] {
  const wanted = new Set(day.sceneIds);
  return production.items.filter((item) => item.sceneIds.some((id) => wanted.has(id)));
}

/* ------------------------------------------------------------------ */
/* Text / Markdown exports                                             */
/* ------------------------------------------------------------------ */

function sceneRefs(item: ProductionItem, lookup: Map<string, number>): string {
  const labels = itemSceneLabels(item, lookup);
  return labels.length ? `Sc ${labels.join(', ')}` : 'All scenes';
}

export function buildProducerSheetText(
  project: Pick<Project, 'title' | 'logline'>,
  production: ProductionData,
  sceneRows: SceneRow[],
): string {
  const lookup = sceneNumberLookup(sceneRows);
  const lines: string[] = [`# ${project.title} — Producer sheet`, ''];
  if (project.logline) lines.push(`_${project.logline}_`, '');
  for (const category of PRODUCER_CATEGORIES) {
    const items = production.items.filter((item) => item.category === category.id);
    if (!items.length) continue;
    lines.push(`## ${category.label}`, '');
    for (const item of sortProductionItems(items)) {
      const notes = item.notes ? ` — ${item.notes}` : '';
      lines.push(`- [${item.done ? 'x' : ' '}] **${item.name}**${notes} _(${sceneRefs(item, lookup)})_`);
    }
    lines.push('');
  }
  if (production.items.length === 0) lines.push('_No items yet._', '');
  return lines.join('\n');
}

export function buildStripboardText(
  project: Pick<Project, 'title'>,
  production: ProductionData,
  sceneRows: SceneRow[],
): string {
  const byId = new Map(sceneRows.map((scene) => [scene.id, scene]));
  const lines: string[] = [`# ${project.title} — Shooting schedule`, ''];
  if (!production.days.length) lines.push('_No shooting days planned yet._', '');
  for (const day of production.days) {
    const totals = scheduleTotals(day, sceneRows);
    const meta = [day.date || 'Date TBC', `Call ${formatClock(parseTimeToMinutes(day.callTime))}`, `${totals.pages} p`, formatMinutes(totals.minutes)].join(' · ');
    lines.push(`## ${day.label}`, '', `_${meta}_`, '');
    for (const id of day.sceneIds) {
      const scene = byId.get(id);
      if (!scene) continue;
      lines.push(
        `- **Scene ${String(scene.number).padStart(2, '0')} · ${scene.heading}** — ${scenePages(scene)} p, est. ${sceneShootingMinutes(scene)} min`,
      );
      if (scene.synopsis) lines.push(`  - ${scene.synopsis}`);
    }
    if (day.notes.trim()) lines.push('', `Notes: ${day.notes.trim()}`);
    lines.push('');
  }
  return lines.join('\n');
}

export function buildCallSheetText(
  project: Pick<Project, 'title' | 'logline'>,
  production: ProductionData,
  day: ShootingDay,
  sceneRows: SceneRow[],
): string {
  const info = production.callSheet;
  const byId = new Map(sceneRows.map((scene) => [scene.id, scene]));
  const scenes = day.sceneIds.map((id) => byId.get(id)).filter((scene): scene is SceneRow => Boolean(scene));
  const timeline = buildCallTimeline(day, sceneRows);
  const castCalls = buildCastCalls(day, sceneRows, timeline);
  const dayItems = itemsForDay(production, day);
  const lookup = sceneNumberLookup(sceneRows);
  const lines: string[] = [`# ${project.title} — Call sheet`, ''];
  lines.push(`## ${day.label}${day.date ? ` · ${day.date}` : ''}`, '');
  lines.push(`**General crew call:** ${formatClock(parseTimeToMinutes(day.callTime))}`, '');
  const contactBits = [
    info.productionCompany && `Production: ${info.productionCompany}`,
    info.director && `Director: ${info.director}`,
    info.producer && `Producer: ${info.producer}`,
    info.firstAD && `1st AD: ${info.firstAD}`,
  ].filter(Boolean) as string[];
  if (contactBits.length) lines.push(contactBits.join(' · '), '');
  const locations = Array.from(new Set(scenes.map((scene) => `${scene.intExt ? `${scene.intExt}. ` : ''}${scene.location || scene.heading}`)));
  if (locations.length) lines.push('**Location(s):**', ...locations.map((location) => `- ${location}`), '');
  if (info.locationContact) lines.push(`**Location contact:** ${info.locationContact}`, '');
  if (info.hospital) lines.push(`**Nearest hospital:** ${info.hospital}`, '');
  if (info.weatherNotes) lines.push(`**Weather:** ${info.weatherNotes}`, '');

  lines.push('## Timeline', '');
  for (const row of timeline) {
    lines.push(`- **${row.time}${row.end ? `–${row.end}` : ''}** — ${row.title}${row.detail ? ` _(${row.detail})_` : ''}`);
  }
  lines.push('');

  if (castCalls.length) {
    lines.push('## Cast call times', '');
    for (const cast of castCalls) lines.push(`- **${cast.name}** — call ${cast.call} (first scene ${cast.firstScene}; scenes ${cast.scenes})`);
    lines.push('');
  }

  lines.push('## Scenes', '');
  for (const scene of scenes) {
    lines.push(
      `- **Scene ${String(scene.number).padStart(2, '0')} · ${scene.heading}** — ${scenePages(scene)} p, est. ${sceneShootingMinutes(scene)} min`,
    );
    if (scene.characters.length) lines.push(`  - Cast: ${scene.characters.join(', ')}`);
    if (scene.synopsis) lines.push(`  - ${scene.synopsis}`);
  }
  lines.push('');

  const grouped = PRODUCER_CATEGORIES.map((category) => ({
    category,
    items: dayItems.filter((item) => item.category === category.id),
  })).filter((entry) => entry.items.length);
  if (grouped.length) {
    lines.push('## Notes for this day', '');
    for (const { category, items } of grouped) {
      lines.push(`### ${category.label}`, '');
      for (const item of items) lines.push(`- ${item.name}${item.notes ? ` — ${item.notes}` : ''} _(${sceneRefs(item, lookup)})_`);
      lines.push('');
    }
  }
  if (info.generalNotes.trim()) lines.push('## General notes', '', info.generalNotes.trim(), '');
  if (day.notes.trim()) lines.push('## Day notes', '', day.notes.trim(), '');
  return lines.join('\n');
}
