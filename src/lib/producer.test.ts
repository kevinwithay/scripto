import { describe, expect, it } from 'vitest';
import type { ProductionData, ProductionItem, Project, ShootingDay } from '../types';
import type { CharacterRow, SceneRow } from './screenplay';
import {
  buildBaselineItems,
  buildCallSheetText,
  buildCallTimeline,
  buildCastCalls,
  buildProducerSheetText,
  buildShootingSchedule,
  buildStripboardText,
  formatClock,
  formatMinutes,
  itemsForDay,
  mergeProducerItems,
  normalizeProduction,
  parseProducerItems,
  parseTimeToMinutes,
  remapProductionForCopy,
  scheduleTotals,
} from './producer';

function scene(
  number: number,
  heading: string,
  intExt: string,
  location: string,
  time: string,
  startPage: number,
  endPage: number,
  characters: string[] = [],
  synopsis = '',
): SceneRow {
  return {
    id: `scene-${number}`,
    number,
    heading,
    intExt,
    location,
    time,
    blockIndex: number * 5,
    synopsis,
    startPage,
    endPage,
    characters,
  };
}

const scenes: SceneRow[] = [
  scene(1, 'EXT. HARBOUR TERMINAL - NIGHT', 'EXT', 'HARBOUR TERMINAL', 'NIGHT', 1, 2, ['DANIEL'], 'Closing week.'),
  scene(2, 'INT. FERRY CABIN - NIGHT', 'INT', 'FERRY CABIN', 'NIGHT', 2, 2, ['DANIEL', 'MAYA'], 'The crossing.'),
  scene(3, 'EXT. HARBOUR TERMINAL - DAY', 'EXT', 'HARBOUR TERMINAL', 'DAY', 3, 4, [], 'Morning after.'),
  scene(4, 'EXT. OPEN WATER - DAY', 'EXT', 'OPEN WATER', 'DAY', 4, 6, ['MAYA'], 'The ferry leaves.'),
];

const characters: CharacterRow[] = [
  { name: 'MAYA', lines: 4, words: 30, scenes: [2, 4], sceneCount: 2 },
  { name: 'DANIEL', lines: 6, words: 50, scenes: [1, 2], sceneCount: 2 },
];

describe('normalizeProduction', () => {
  it('fills defaults for legacy projects', () => {
    const production = normalizeProduction(undefined);
    expect(production.items).toEqual([]);
    expect(production.days).toEqual([]);
    expect(production.callSheet.director).toBe('');
    expect(Object.keys(production.callSheet)).toContain('hospital');
  });

  it('sanitises items, days and call sheet fields', () => {
    const production = normalizeProduction({
      items: [
        { id: 'a', category: 'Props', name: '  Mooring   rope ', notes: ' hero ', sceneIds: ['scene-1', 'scene-1', 4], done: true },
        { category: 'costume', name: 'Oilskin' },
        { category: 'nonsense', name: 'Drop me' },
        { category: 'props', name: '   ' },
      ],
      days: [
        { id: 'd1', label: 'Night one', date: '2026-12-25', callTime: '6:05', sceneIds: ['scene-1', 'scene-1'] },
        { label: '', date: 'not-a-date', sceneIds: [] },
        { id: 'd1', label: 'Duplicate id', sceneIds: [] },
      ],
      callSheet: { director: 'Avery Lim', hospital: 'General', unknown: 'ignored' },
    });
    expect(production.items).toHaveLength(2);
    expect(production.items[0]).toMatchObject({ id: 'a', category: 'props', name: 'Mooring rope', notes: 'hero', sceneIds: ['scene-1'], done: true });
    expect(production.items[1]).toMatchObject({ category: 'wardrobe', name: 'Oilskin', done: false });
    expect(production.days).toHaveLength(3);
    expect(production.days[0]).toMatchObject({ id: 'd1', label: 'Night one', date: '2026-12-25', callTime: '06:05', sceneIds: ['scene-1'] });
    expect(production.days[1]).toMatchObject({ label: 'Day 2', date: '', callTime: '08:00' });
    expect(production.days[2].id).not.toBe('d1');
    expect(production.callSheet).toMatchObject({ director: 'Avery Lim', hospital: 'General' });
  });
});

describe('buildBaselineItems', () => {
  it('lists the speaking cast and each distinct INT/EXT location', () => {
    const items = buildBaselineItems(scenes, characters);
    const cast = items.filter((item) => item.category === 'cast');
    const locations = items.filter((item) => item.category === 'locations');
    expect(cast.map((item) => item.name).sort()).toEqual(['DANIEL', 'MAYA']);
    expect(cast.find((item) => item.name === 'DANIEL')).toMatchObject({
      sceneIds: ['scene-1', 'scene-2'],
      notes: '6 lines · 50 words',
    });
    expect(locations).toHaveLength(3);
    const harbour = locations.find((item) => item.name === 'HARBOUR TERMINAL');
    expect(harbour).toMatchObject({ sceneIds: ['scene-1', 'scene-3'], notes: 'EXT · NIGHT / DAY' });
  });
});

describe('parseProducerItems', () => {
  it('maps categories, aliases and scene numbers to scene ids', () => {
    const content = '```json\n{"items":[' +
      '{"category":"props","name":"Mooring rope","scenes":[1,3],"notes":"Hero rope"},' +
      '{"category":"wardrobe","item":"Oilskin coat","scene":"Scene 2"},' +
      '{"category":"visual effects","name":"Harbour extension","scenes":"1, 4"},' +
      '{"category":"sound","name":"Radio static","scene":99},' +
      '{"category":"unknown","name":"Nope","scenes":[1]},' +
      '{"category":"animals","name":"  "}' +
      ']}\n```';
    const items = parseProducerItems(content, { 1: 'scene-1', 2: 'scene-2', 3: 'scene-3', 4: 'scene-4' });
    expect(items).toHaveLength(4);
    expect(items[0]).toMatchObject({ category: 'props', name: 'Mooring rope', sceneIds: ['scene-1', 'scene-3'], notes: 'Hero rope' });
    expect(items[1]).toMatchObject({ category: 'wardrobe', name: 'Oilskin coat', sceneIds: ['scene-2'] });
    expect(items[2]).toMatchObject({ category: 'vfx', name: 'Harbour extension', sceneIds: ['scene-1', 'scene-4'] });
    expect(items[3]).toMatchObject({ category: 'sound', name: 'Radio static', sceneIds: [] });
  });

  it('uses the fallback scene and tolerates raw arrays', () => {
    const items = parseProducerItems('[{"category":"extras","name":"Passengers","scenes":[]}]', {}, 'scene-2');
    expect(items[0].sceneIds).toEqual(['scene-2']);
    expect(parseProducerItems('not json')).toEqual([]);
    expect(parseProducerItems('{"items":[{"category":"props","name":"x"},{"category":"bad","name":"y"}]}')).toHaveLength(1);
  });
});

describe('mergeProducerItems', () => {
  it('deduplicates by category and name, unions scenes and joins notes', () => {
    const base: ProductionItem[] = [
      { id: 'a', category: 'cast', name: 'DANIEL', notes: '6 lines · 50 words', sceneIds: ['scene-1', 'scene-2'], done: false },
    ];
    const extra: ProductionItem[] = [
      { id: 'b', category: 'cast', name: 'daniel', notes: 'Weathered, 60s', sceneIds: ['scene-2', 'scene-3'], done: true },
      { id: 'c', category: 'props', name: 'Mooring rope', notes: 'Hero rope', sceneIds: ['scene-1'], done: false },
    ];
    const merged = mergeProducerItems(base, extra);
    const cast = merged.find((item) => item.category === 'cast')!;
    expect(cast).toMatchObject({ name: 'DANIEL', notes: '6 lines · 50 words · Weathered, 60s', done: true });
    expect(cast.sceneIds).toEqual(['scene-1', 'scene-2', 'scene-3']);
    // Cast sorts before props.
    expect(merged.map((item) => item.category)).toEqual(['cast', 'props']);
  });
});

describe('shooting schedule', () => {
  it('groups scenes by location, day scenes before night scenes, and splits into days', () => {
    const days = buildShootingSchedule(scenes, { maxPagesPerDay: 3, maxStripsPerDay: 8 });
    // HARBOUR TERMINAL set has 4 pages (scene 3 DAY = 2 p, scene 1 NIGHT = 2 p); FERRY CABIN 1 p; OPEN WATER 3 p.
    const scheduled = days.flatMap((day) => day.sceneIds);
    expect(scheduled.sort()).toEqual(scenes.map((s) => s.id).sort());
    expect(days[0].label).toBe('Day 1');
    expect(days[0].callTime).toBe('08:00');
    // First set is HARBOUR TERMINAL with the DAY scene (3) before the NIGHT scene (1).
    expect(days[0].sceneIds).toEqual(['scene-3']);
    expect(days[1].sceneIds).toEqual(['scene-1', 'scene-2']);
    expect(days[2].sceneIds).toEqual(['scene-4']);
    for (const day of days) expect(scheduleTotals(day, scenes).pages).toBeLessThanOrEqual(3);
  });

  it('returns no days without scenes and totals up correctly', () => {
    expect(buildShootingSchedule([])).toEqual([]);
    const day: ShootingDay = { id: 'd', label: 'Day 1', date: '', callTime: '08:00', sceneIds: ['scene-1', 'scene-2', 'gone'], notes: '' };
    expect(scheduleTotals(day, scenes)).toEqual({ scenes: 2, pages: 3, minutes: 110 + 55 });
    expect(formatMinutes(55)).toBe('55 min');
    expect(formatMinutes(165)).toBe('2h 45m');
  });
});

describe('call sheet timeline', () => {
  it('parses and formats times', () => {
    expect(parseTimeToMinutes('08:30')).toBe(510);
    expect(parseTimeToMinutes('nope', 480)).toBe(480);
    expect(formatClock(480)).toBe('8:00 AM');
    expect(formatClock(12 * 60)).toBe('12:00 PM');
    expect(formatClock(13 * 60 + 5)).toBe('1:05 PM');
    expect(formatClock(0)).toBe('12:00 AM');
  });

  it('builds crew call, scene blocks, lunch and wrap in order', () => {
    const day: ShootingDay = { id: 'd', label: 'Day 1', date: '', callTime: '08:00', sceneIds: ['scene-1', 'scene-2', 'scene-4'], notes: '' };
    const rows = buildCallTimeline(day, scenes);
    expect(rows[0]).toMatchObject({ kind: 'call', time: '8:00 AM' });
    expect(rows.filter((row) => row.kind === 'scene')).toHaveLength(3);
    const lunchIndex = rows.findIndex((row) => row.kind === 'lunch');
    expect(lunchIndex).toBeGreaterThan(0);
    expect(rows[lunchIndex]).toMatchObject({ time: '1:30 PM', end: '2:00 PM' });
    expect(rows[rows.length - 1].kind).toBe('wrap');
    // Scene 1: 2 pages = 110 min, scene 2: 1 page = 55 min → 8:00 + 165 min = 10:45; scene 4: 3 pages = 165 min → 1:20 PM + 30 lunch → wrap 4:35 PM.
    const sceneRows = rows.filter((row) => row.kind === 'scene');
    expect(sceneRows.map((row) => row.time)).toEqual(['8:00 AM', '9:50 AM', '10:45 AM']);
    expect(rows[rows.length - 1].time).toBe('2:00 PM');
  });

  it('gives cast members a call 30 minutes before their first scene, never before crew call', () => {
    const day: ShootingDay = { id: 'd', label: 'Day 1', date: '', callTime: '08:00', sceneIds: ['scene-1', 'scene-2'], notes: '' };
    const timeline = buildCallTimeline(day, scenes);
    const calls = buildCastCalls(day, scenes, timeline);
    expect(calls).toEqual([
      { name: 'DANIEL', firstScene: '8:00 AM', call: '8:00 AM', scenes: '01, 02' },
      { name: 'MAYA', firstScene: '9:50 AM', call: '9:20 AM', scenes: '02' },
    ]);
  });

  it('filters producer items for the day and builds readable documents', () => {
    const production: ProductionData = {
      items: [
        { id: 'i1', category: 'cast', name: 'DANIEL', notes: 'Lead', sceneIds: ['scene-1', 'scene-2'], done: false },
        { id: 'i2', category: 'props', name: 'Mooring rope', notes: 'Hero rope', sceneIds: ['scene-1'], done: true },
        { id: 'i3', category: 'props', name: 'Duffel bag', notes: '', sceneIds: ['scene-4'], done: false },
      ],
      days: [
        { id: 'd1', label: 'Day 1', date: '2026-12-25', callTime: '08:00', sceneIds: ['scene-1'], notes: 'Rain cover.' },
        { id: 'd2', label: 'Day 2', date: '', callTime: '09:00', sceneIds: ['scene-4'], notes: '' },
      ],
      callSheet: {
        productionCompany: 'Last Ferry Films',
        director: 'Avery Lim',
        producer: 'Jo Tan',
        firstAD: '',
        locationContact: 'Harbour office',
        hospital: 'General Hospital',
        weatherNotes: 'Light rain',
        generalNotes: 'Safety briefing at call.',
      },
    };
    const project: Pick<Project, 'title' | 'logline'> = { title: 'The Last Ferry', logline: 'One last crossing.' };

    expect(itemsForDay(production, production.days[0]).map((item) => item.name)).toEqual(['DANIEL', 'Mooring rope']);

    const sheetText = buildProducerSheetText(project, production, scenes);
    expect(sheetText).toContain('# The Last Ferry — Producer sheet');
    expect(sheetText).toContain('- [x] **Mooring rope** — Hero rope _(Sc 01)_');
    expect(sheetText).toContain('**DANIEL** — Lead _(Sc 01, 02)_');
    expect(sheetText).toContain('Duffel bag');

    const stripText = buildStripboardText(project, production, scenes);
    expect(stripText).toContain('## Day 1');
    expect(stripText).toContain('Scene 01 · EXT. HARBOUR TERMINAL - NIGHT');
    expect(stripText).toContain('Rain cover.');

    const callText = buildCallSheetText(project, production, production.days[0], scenes);
    expect(callText).toContain('Crew call & safety briefing');
    expect(callText).toContain('**DANIEL** — call 8:00 AM');
    expect(callText).toContain('Mooring rope');
    expect(callText).not.toContain('Duffel bag');
    expect(callText).toContain('Avery Lim');
    expect(callText).toContain('Safety briefing at call.');
    expect(callText).toContain('Rain cover.');
  });

  it('remaps item and day scene ids when duplicating a script', () => {
    const production: ProductionData = {
      items: [{ id: 'i1', category: 'props', name: 'Rope', notes: '', sceneIds: ['s1', 's2'], done: true }],
      days: [{ id: 'd1', label: 'Day 1', date: '', callTime: '08:00', sceneIds: ['s1', 's9'], notes: 'n' }],
      callSheet: { ...normalizeProduction(undefined).callSheet, director: 'Avery' },
    };
    const copy = remapProductionForCopy(production, new Map([['s1', 'n1'], ['s2', 'n2']]));
    expect(copy.items[0].id).not.toBe('i1');
    expect(copy.items[0].sceneIds).toEqual(['n1', 'n2']);
    expect(copy.items[0].done).toBe(true);
    expect(copy.days[0].id).not.toBe('d1');
    expect(copy.days[0].sceneIds).toEqual(['n1']);
    expect(copy.callSheet.director).toBe('Avery');
  });
});
