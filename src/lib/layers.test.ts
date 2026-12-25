import { describe, expect, it } from 'vitest';
import {
  buildFallbackLayerPlan,
  createStandInLayer,
  parseLayerPlan,
  recolorLayer,
  removeFlatBackdrop,
} from './layers';
import { STAND_IN_COLORS, STAND_IN_MODELS, standInDataUrl } from './standIns';

describe('parseLayerPlan', () => {
  it('reads a fenced plan, keeps kinds and clamps placement', () => {
    const content = `\`\`\`json
    {"background":"An empty harbour at night in the rain.","layers":[
      {"name":"Daniel","kind":"person","prompt":"A weathered captain cutout","x":12,"y":20,"width":22},
      {"name":"Car","kind":"object","prompt":"A small hatchback cutout","x":"70%","y":-5,"width":200},
      {"name":"No prompt","kind":"person"},
      {"name":"Extra","kind":"actor","prompt":"An extra cutout","x":40,"y":30,"width":20},
      {"name":"Fifth","kind":"person","prompt":"Should be dropped","x":10,"y":10,"width":10}
    ]}`;
    const plan = parseLayerPlan(content);
    expect(plan).not.toBeNull();
    expect(plan!.background).toContain('empty harbour');
    expect(plan!.layers).toHaveLength(4);
    expect(plan!.layers[0]).toMatchObject({ name: 'Daniel', kind: 'person', x: 12, y: 20, width: 22 });
    expect(plan!.layers[1]).toMatchObject({ name: 'Car', kind: 'object', x: 70, y: -5, width: 90 });
    expect(plan!.layers[2]).toMatchObject({ name: 'Extra', kind: 'person', x: 40, y: 30, width: 20 });
  });

  it('returns null when the reply is unusable', () => {
    expect(parseLayerPlan('no json here')).toBeNull();
    expect(parseLayerPlan('{"layers":[]}')).toBeNull();
    expect(parseLayerPlan('{"background":""}')).toBeNull();
  });

  it('accepts a plan with no movable layers so the caller can explain it', () => {
    expect(parseLayerPlan('{"background":"An empty pier.","layers":[]}')).toEqual({
      background: 'An empty pier.',
      layers: [],
    });
  });
});

describe('buildFallbackLayerPlan', () => {
  it('turns cast names into separated foreground layers with an empty-plate background', () => {
    const plan = buildFallbackLayerPlan({
      prompt: 'Cinematic still of the harbour at night.',
      description: 'Daniel and Maya stand on the wet pier.',
      cast: 'DANIEL, MAYA',
    });
    expect(plan.background).toContain('Empty environment plate');
    expect(plan.layers).toHaveLength(2);
    expect(plan.layers[0]).toMatchObject({ name: 'Daniel', kind: 'person' });
    expect(plan.layers[1]).toMatchObject({ name: 'Maya', kind: 'person' });
    expect(plan.layers[0].prompt).toContain('Daniel');
    expect(plan.layers[0].prompt).toContain('transparent background');
    expect(plan.layers[0].x).not.toBe(plan.layers[1].x);
  });

  it('returns no movable layers when nobody is named', () => {
    const plan = buildFallbackLayerPlan({ prompt: 'An empty pier.', description: 'An empty pier.', cast: '' });
    expect(plan.layers).toEqual([]);
    expect(plan.background).toContain('An empty pier.');
  });
});

describe('stand-in models', () => {
  it('ships several people and objects with colour options', () => {
    expect(STAND_IN_MODELS.filter((model) => model.kind === 'person').length).toBeGreaterThanOrEqual(3);
    expect(STAND_IN_MODELS.filter((model) => model.kind === 'object').length).toBeGreaterThanOrEqual(3);
    expect(STAND_IN_COLORS.length).toBeGreaterThanOrEqual(6);
    for (const model of STAND_IN_MODELS) {
      const url = standInDataUrl(model.id, '#d8572a');
      expect(url.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
      expect(decodeURIComponent(url.split(',')[1])).toContain('#d8572a');
    }
  });

  it('creates a movable layer with home placement and recolours it', () => {
    const first = createStandInLayer('person-standing', '#d8572a', []);
    expect(first).not.toBeNull();
    expect(first).toMatchObject({
      kind: 'person',
      model: 'person-standing',
      color: '#d8572a',
      homeX: first!.x,
      homeY: first!.y,
      homeWidth: first!.width,
    });
    expect(first!.image.startsWith('data:image/svg+xml')).toBe(true);

    const recoloured = recolorLayer(first!, '#3f6b58');
    expect(recoloured.color).toBe('#3f6b58');
    expect(recoloured.image).not.toBe(first!.image);
    expect(decodeURIComponent(recoloured.image.split(',')[1])).toContain('#3f6b58');
    // Invalid colours leave the layer untouched.
    expect(recolorLayer(first!, 'red')).toBe(first!);
    // Unknown model ids produce nothing.
    expect(createStandInLayer('unknown-model', '#d8572a', [])).toBeNull();
  });

  it('offsets duplicate models so they do not stack exactly', () => {
    const first = createStandInLayer('chair', '#b1842c', []);
    const second = createStandInLayer('chair', '#b1842c', [first!]);
    expect(second!.x).not.toBe(first!.x);
  });

  it('only recolours layers that came from the model library', () => {
    const generated = {
      id: 'g',
      kind: 'person' as const,
      name: 'Daniel',
      image: 'data:image/png;base64,AA',
      x: 10,
      y: 10,
      width: 20,
      homeX: 10,
      homeY: 10,
      homeWidth: 20,
    };
    expect(recolorLayer(generated, '#d8572a')).toBe(generated);
  });
});

describe('removeFlatBackdrop', () => {
  function makeImage(width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const [r, g, b, a] = paint(x, y);
        const i = (y * width + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
      }
    }
    return data;
  }

  it('removes a plain white border-connected backdrop and keeps the subject', () => {
    const width = 12;
    const height = 12;
    const data = makeImage(width, height, (x, y) =>
      x >= 4 && x <= 7 && y >= 4 && y <= 8 ? [200, 60, 40, 255] : [250, 250, 250, 255],
    );
    const removed = removeFlatBackdrop(data, width, height);
    expect(removed).toBe(width * height - 5 * 4);
    const subject = (5 * width + 5) * 4;
    expect(data[subject + 3]).toBe(255);
    const corner = 0;
    expect(data[corner + 3]).toBe(0);
  });

  it('leaves busy borders alone', () => {
    let n = 0;
    const data = makeImage(10, 10, () => {
      n += 1;
      return [n % 255, (n * 7) % 255, (n * 13) % 255, 255];
    });
    expect(removeFlatBackdrop(data, 10, 10)).toBe(0);
  });
});
