import { describe, expect, it } from 'vitest';
import type { Block, Shot } from '../types';
import {
  appendShotToScene,
  buildShotListChunks,
  buildShotPrompt,
  createShot,
  fillMissingPrompts,
  groupShotsByScene,
  moveShot,
  normalizeShots,
  parseShotList,
  remapShotsForCopy,
  shotNumberMap,
  shotStats,
  type ShotSceneRef,
} from './shots';
import { fitWithin } from './image';

const scenes: ShotSceneRef[] = [
  { id: 's1', number: 1, heading: 'EXT. HARBOUR - NIGHT', intExt: 'EXT', location: 'HARBOUR', time: 'NIGHT' },
  { id: 's2', number: 2, heading: 'INT. FERRY CABIN - NIGHT', intExt: 'INT', location: 'FERRY CABIN', time: 'NIGHT' },
  { id: 's3', number: 3, heading: 'EXT. OPEN WATER - DAWN', intExt: 'EXT', location: 'OPEN WATER', time: 'DAWN' },
];

function block(id: string, type: Block['type'], text: string): Block {
  return { id, type, text };
}

describe('normalizeShots', () => {
  it('keeps valid fields, defaults missing ones and rejects junk', () => {
    const shots = normalizeShots([
      null,
      'nope',
      {
        id: 'a',
        sceneId: 's1',
        shotType: 'Close-up',
        description: 'Rain on the rope.',
        prompt: 'A prompt',
        visual: 'data:image/jpeg;base64,AAAA',
        visualModel: 'gpt-image',
        done: true,
      },
      {
        id: 'a',
        description: 'Duplicate id',
        visual: 'javascript:alert(1)',
        visualModel: 'should drop',
      },
    ]);
    expect(shots).toHaveLength(2);
    expect(shots[0]).toMatchObject({
      id: 'a',
      sceneId: 's1',
      shotType: 'Close-up',
      description: 'Rain on the rope.',
      prompt: 'A prompt',
      visual: 'data:image/jpeg;base64,AAAA',
      visualModel: 'gpt-image',
      done: true,
      angle: '',
    });
    expect(shots[1].id).not.toBe('a');
    expect(shots[1].visual).toBe('');
    expect(shots[1].visualModel).toBe('');
    expect(shots[1].done).toBe(false);
  });

  it('drops oversized stored visuals', () => {
    const huge = `data:image/jpeg;base64,${'A'.repeat(310_000)}`;
    const [shot] = normalizeShots([{ id: 'a', description: 'x', visual: huge, visualModel: 'm' }]);
    expect(shot.visual).toBe('');
    expect(shot.visualModel).toBe('');
  });

  it('normalises layered visuals: background first, cutouts and SVG models kept, junk dropped', () => {
    const png = 'data:image/png;base64,AAAA';
    const svg = 'data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E';
    const [shot] = normalizeShots([
      {
        id: 'a',
        description: 'Layered',
        layers: [
          { id: 'person-1', kind: 'person', name: 'Daniel', image: png, x: 12, y: 20, width: 22, model: 'person-standing', color: '#d8572a' },
          { id: 'bg-1', kind: 'background', name: 'Background', image: 'data:image/jpeg;base64,BBBB', x: 0, y: 0, width: 100 },
          { id: 'bad', kind: 'object', name: 'Bad', image: 'https://example.com/x.png', x: 10, y: 10, width: 10 },
          { id: 'model-1', kind: 'object', name: 'Chair', image: svg, x: 60, y: 40, width: 18, homeWidth: 20, hidden: true },
          'nope',
        ],
      },
    ]);
    expect(shot.layers).toHaveLength(3);
    expect(shot.layers[0]).toMatchObject({ id: 'bg-1', kind: 'background', x: 0, width: 100, homeX: 0, homeWidth: 100 });
    expect(shot.layers[1]).toMatchObject({
      id: 'person-1',
      kind: 'person',
      model: 'person-standing',
      color: '#d8572a',
      x: 12,
      homeX: 12,
      homeWidth: 22,
    });
    expect(shot.layers[2]).toMatchObject({ id: 'model-1', hidden: true, homeWidth: 20, x: 60 });
    expect(shot.visualModel).toBe('');
  });

  it('drops layers with oversized or malformed images', () => {
    const [shot] = normalizeShots([
      {
        id: 'b',
        layers: [
          { kind: 'person', image: `data:image/png;base64,${'A'.repeat(320_000)}` },
          { kind: 'object', image: 'data:image/gif;base64,AAAA' },
          { kind: 'object', image: `data:image/svg+xml;charset=utf-8,${'x'.repeat(30_000)}` },
        ],
      },
    ]);
    expect(shot.layers).toEqual([]);
  });
});

describe('buildShotListChunks', () => {
  const project = {
    blocks: [
      block('h1', 'scene_heading', 'EXT. HARBOUR TERMINAL - NIGHT'),
      block('a1', 'action', 'Rain needles the empty pier.'),
      block('c1', 'character', 'DANIEL'),
      block('p1', 'parenthetical', '(into the radio)'),
      block('d1', 'dialogue', 'Manifest says one passenger.'),
      block('h2', 'scene_heading', 'INT. FERRY CABIN - NIGHT'),
      block('a2', 'action', 'The cabin smells of diesel.'),
      block('h3', 'scene_heading', 'EXT. OPEN WATER - DAWN'),
      block('a3', 'action', 'The Kestrel pushes away.'),
    ],
    sceneMeta: {
      h1: { synopsis: 'Closing week at the harbour.' },
    },
  };

  it('marks scenes with their numbers and includes synopsis and dialogue', () => {
    const chunks = buildShotListChunks(project, 10_000);
    expect(chunks).toHaveLength(1);
    const [chunk] = chunks;
    expect(chunk.sceneIds).toEqual({ 1: 'h1', 2: 'h2', 3: 'h3' });
    expect(chunk.sceneNumbers).toEqual([1, 2, 3]);
    expect(chunk.text).toContain('[SCENE 1]\nEXT. HARBOUR TERMINAL - NIGHT\nSynopsis: Closing week at the harbour.');
    expect(chunk.text).toContain('DANIEL (into the radio): Manifest says one passenger.');
    expect(chunk.text).toContain('[SCENE 3]\nEXT. OPEN WATER - DAWN');
    expect(chunk.fallbackSceneId).toBeNull();
  });

  it('splits long scripts into scene-aligned chunks that keep global scene numbers', () => {
    const chunks = buildShotListChunks(project, 150);
    expect(chunks.length).toBeGreaterThan(1);
    const numbers = chunks.flatMap((chunk) => chunk.sceneNumbers);
    expect(numbers).toEqual([1, 2, 3]);
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThan(260);
    }
    const single = chunks.find((chunk) => chunk.sceneNumbers.length === 1);
    expect(single?.fallbackSceneId).toBeTruthy();
  });

  it('treats a script without headings as one scene', () => {
    const chunks = buildShotListChunks(
      { blocks: [block('a', 'action', 'A lone boat drifts.')], sceneMeta: {} },
      1000,
    );
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toContain('[SCENE 1]');
    expect(chunks[0].text).toContain('A lone boat drifts.');
    expect(chunks[0].sceneIds).toEqual({});
    expect(chunks[0].fallbackSceneId).toBeNull();
  });

  it('returns nothing for a blank script', () => {
    expect(buildShotListChunks({ blocks: [block('h', 'scene_heading', 'INT. ROOM - DAY')], sceneMeta: {} })).toEqual([]);
    expect(buildShotListChunks({ blocks: [block('a', 'action', '   ')], sceneMeta: {} })).toEqual([]);
  });
});

describe('parseShotList', () => {
  it('parses a fenced JSON answer and maps scene numbers to heading ids', () => {
    const content = '```json\n{"shots":[{"scene":2,"shotType":"Close-up","angle":"Low angle","movement":"Push in","lens":"85mm","equipment":"Tripod","cast":["DANIEL","MAYA"],"description":"Maya watches the dark window.","notes":"Warm lamp key.","prompt":"A cinematic still of Maya at the cabin window."},{"scene":"SCENE 1","description":"Rain on the pier."}]}\n```';
    const shots = parseShotList(content, { 1: 's1', 2: 's2' });
    expect(shots).toHaveLength(2);
    expect(shots[0]).toMatchObject({
      sceneId: 's2',
      shotType: 'Close-up',
      angle: 'Low angle',
      movement: 'Push in',
      lens: '85mm',
      equipment: 'Tripod',
      cast: 'DANIEL, MAYA',
      description: 'Maya watches the dark window.',
      notes: 'Warm lamp key.',
      prompt: 'A cinematic still of Maya at the cabin window.',
      done: false,
    });
    expect(shots[1].sceneId).toBe('s1');
    expect(shots[1].description).toBe('Rain on the pier.');
    expect(shots[1].id).not.toBe(shots[0].id);
  });

  it('accepts alternate keys, nested scene groups and a raw array', () => {
    const nested = JSON.stringify({
      scenes: [
        {
          scene: 1,
          shots: [{ size: 'Wide shot', camera_movement: 'Static', subject: 'The harbour at night.', image_prompt: 'Wide harbour.' }],
        },
      ],
    });
    const [shot] = parseShotList(nested, { 1: 's1' });
    expect(shot).toMatchObject({
      sceneId: 's1',
      shotType: 'Wide shot',
      movement: 'Static',
      description: 'The harbour at night.',
      prompt: 'Wide harbour.',
    });

    const raw = JSON.stringify([{ scene: 99, shotType: 'Insert', description: 'A folded letter.' }]);
    const [fallback] = parseShotList(raw, { 1: 's1' }, 's3');
    expect(fallback.sceneId).toBe('s3');

    const list = JSON.stringify([{ description: 'No scene given.' }]);
    expect(parseShotList(list, { 1: 's1' })[0].sceneId).toBeNull();
  });

  it('returns an empty list for unusable replies', () => {
    expect(parseShotList('I cannot help with that.')).toEqual([]);
    expect(parseShotList('{"shots":[]}')).toEqual([]);
    expect(parseShotList('{"shots":[{"scene":1,"notes":"no content"}]}')).toEqual([]);
    expect(parseShotList('```json\n{"shots":[{"description":\n```')).toEqual([]);
  });
});

describe('concept prompts', () => {
  it('builds a prompt from shot details and scene context', () => {
    const shot = createShot({
      shotType: 'Medium close-up',
      angle: 'Low angle',
      movement: 'Push in',
      description: 'Daniel coils a mooring rope, rain on the pier',
      cast: 'DANIEL',
      notes: 'Single lamp overhead',
    });
    const prompt = buildShotPrompt(shot, { scene: scenes[0] });
    expect(prompt).toContain('Cinematic film still.');
    expect(prompt).toContain('Medium close-up, Low angle, Push in: Daniel coils a mooring rope, rain on the pier.');
    expect(prompt).toContain('Setting: exterior, harbour, night.');
    expect(prompt).toContain('Cast: DANIEL.');
    expect(prompt).toContain('Single lamp overhead.');
    expect(prompt).toContain('no text, no watermarks.');
  });

  it('returns an empty prompt when there is nothing to describe', () => {
    expect(buildShotPrompt(createShot(), { scene: scenes[0] })).toBe('');
  });

  it('fills only missing prompts', () => {
    const written = createShot({ description: 'Keep me', prompt: 'AI written prompt.' });
    const blank = createShot({ sceneId: 's1', shotType: 'Wide shot', description: 'A wide harbour.' });
    const filled = fillMissingPrompts([written, blank], scenes, 'The Last Ferry');
    expect(filled[0].prompt).toBe('AI written prompt.');
    expect(filled[1].prompt).toContain('Wide shot: A wide harbour.');
    expect(filled[1].prompt).toContain('Setting: exterior, harbour, night.');
  });
});

describe('grouping, ordering and copying', () => {
  const a = createShot({ sceneId: 's2', description: 'A' });
  const b = createShot({ sceneId: 's1', description: 'B' });
  const c = createShot({ sceneId: 's2', description: 'C' });
  const orphan = createShot({ sceneId: 'gone', description: 'Orphan' });

  it('groups shots in script scene order with orphans last and numbers them globally', () => {
    const groups = groupShotsByScene([a, b, c, orphan], scenes);
    expect(groups.map((group) => group.scene?.id ?? null)).toEqual(['s1', 's2', null]);
    expect(groups[1].shots.map((shot) => shot.description)).toEqual(['A', 'C']);
    const numbers = shotNumberMap(groups);
    expect(numbers.get(b.id)).toBe(1);
    expect(numbers.get(a.id)).toBe(2);
    expect(numbers.get(c.id)).toBe(3);
    expect(numbers.get(orphan.id)).toBe(4);
  });

  it('moves shots only inside their own scene group', () => {
    const moved = moveShot([a, b, c], scenes, a.id, 1);
    expect(groupShotsByScene(moved, scenes)[1].shots.map((shot) => shot.description)).toEqual(['C', 'A']);
    // First shot of a group cannot move up into the previous scene.
    expect(moveShot([a, b, c], scenes, b.id, -1)).toEqual([a, b, c]);
  });

  it('appends a new shot to the end of its scene', () => {
    const extra = createShot({ sceneId: 's2', description: 'Extra' });
    const next = appendShotToScene([a, b, c], scenes, extra);
    expect(groupShotsByScene(next, scenes)[1].shots.map((shot) => shot.description)).toEqual(['A', 'C', 'Extra']);
    const standalone = createShot({ sceneId: null, description: 'Loose' });
    expect(appendShotToScene([a, b], scenes, standalone).at(-1)?.id).toBe(standalone.id);
  });

  it('remaps shot and scene ids when duplicating a script', () => {
    const map = new Map([
      ['s1', 'new-s1'],
      ['s2', 'new-s2'],
    ]);
    const copied = remapShotsForCopy([b, a, orphan], map);
    expect(copied[0].id).not.toBe(b.id);
    expect(copied[0].sceneId).toBe('new-s1');
    expect(copied[1].sceneId).toBe('new-s2');
    expect(copied[2].sceneId).toBeNull();
    expect(new Set(copied.map((shot) => shot.id)).size).toBe(3);
  });

  it('counts shots, scenes, visuals and filmed shots', () => {
    const shots: Shot[] = [
      { ...a, visual: 'data:image/jpeg;base64,AA', done: true },
      b,
      orphan,
    ];
    expect(shotStats(shots, scenes)).toEqual({ total: 3, filmed: 1, visuals: 1, scenes: 2 });

    const layered: Shot = {
      ...b,
      layers: [
        {
          id: 'bg',
          kind: 'background',
          name: 'Background',
          image: 'data:image/jpeg;base64,AA',
          x: 0,
          y: 0,
          width: 100,
          homeX: 0,
          homeY: 0,
          homeWidth: 100,
        },
        {
          id: 'p',
          kind: 'person',
          name: 'Daniel',
          image: 'data:image/png;base64,AA',
          x: 20,
          y: 20,
          width: 20,
          homeX: 20,
          homeY: 20,
          homeWidth: 20,
        },
      ],
    };
    expect(shotStats([layered], scenes)).toEqual({ total: 1, filmed: 0, visuals: 1, scenes: 1 });
  });
});

describe('fitWithin', () => {
  it('scales down keeping aspect ratio and never upscales', () => {
    expect(fitWithin(1536, 1024, 512)).toEqual({ width: 512, height: 341 });
    expect(fitWithin(1024, 1536, 512)).toEqual({ width: 341, height: 512 });
    expect(fitWithin(400, 300, 512)).toEqual({ width: 400, height: 300 });
    expect(fitWithin(0, 0, 512)).toEqual({ width: 1, height: 1 });
  });
});
