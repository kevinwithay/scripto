import { describe, expect, it } from 'vitest';
import type { Block } from '../types';
import { exportFountain, parseFountain } from './fountain';
import { createSampleProject } from '../data/sample';
import { createProject, parseHeading, analyzeScript, normalizeProject } from './screenplay';

describe('scene heading parsing', () => {
  it('splits INT./EXT., location and time', () => {
    expect(parseHeading('INT. FERRY CABIN - NIGHT')).toEqual({
      intExt: 'INT',
      location: 'FERRY CABIN',
      time: 'NIGHT',
    });
    expect(parseHeading('EXT. ISLAND JETTY - DAWN')).toEqual({
      intExt: 'EXT',
      location: 'ISLAND JETTY',
      time: 'DAWN',
    });
    expect(parseHeading('INT./EXT. CAR - MOVING')).toEqual({
      intExt: 'INT/EXT',
      location: 'CAR',
      time: 'MOVING',
    });
    expect(parseHeading('INT. MOM’S DINER - DAY').location).toBe('MOM’S DINER');
  });

  it('reads times beyond single English words', () => {
    const time = (heading: string) => [parseHeading(heading).location, parseHeading(heading).time];
    expect(time('INT. 厨房 - 夜')).toEqual(['厨房', '夜']);
    expect(time('EXT. CAFÉ - CRÉPUSCULE')).toEqual(['CAFÉ', 'CRÉPUSCULE']);
    expect(time('INT. HOUSE - DAY 2')).toEqual(['HOUSE', 'DAY 2']);
    expect(time('INT. LAB - 3:15 AM')).toEqual(['LAB', '3:15 AM']);
    expect(time('INT. FLAT - 4B')).toEqual(['FLAT - 4B', '']);
  });

  it('imports accented and Cyrillic character names', () => {
    const { blocks } = parseFountain('INT. BAR - DAY\n\nJOSÉ\nHola.\n\nМАРИЯ\nПривет.\n');
    expect(blocks.map((b) => b.type)).toEqual(['scene_heading', 'character', 'dialogue', 'character', 'dialogue']);
  });

  it('handles headings with no time or no prefix', () => {
    expect(parseHeading('INT. WAREHOUSE')).toMatchObject({ intExt: 'INT', location: 'WAREHOUSE', time: '' });
    expect(parseHeading('THE OLD HOUSE')).toMatchObject({ intExt: '', location: 'THE OLD HOUSE', time: '' });
  });
});

describe('fountain export and import', () => {
  it('round-trips the sample script back to the same scene count and dialogue', () => {
    const sample = createSampleProject();
    const fountain = exportFountain(sample);
    expect(fountain).toContain('Title: The Last Ferry');
    expect(fountain).toContain('Author: Avery Lim');
    expect(fountain).toContain('EXT. HARBOUR TERMINAL - NIGHT');
    expect(fountain).toContain('DANIEL');

    const parsed = parseFountain(fountain);
    expect(parsed.titlePage.title).toBe('The Last Ferry');
    expect(parsed.titlePage.author).toBe('Avery Lim');
    expect(parsed.titlePage.contact).toContain('AVERY LIM');
    expect(parsed.titlePage.contact).toContain('hello@example.com');
    expect(parsed.titlePage.logline).toContain('final crossing');

    const originalScenes = sample.blocks.filter((b) => b.type === 'scene_heading');
    const importedScenes = parsed.blocks.filter((b) => b.type === 'scene_heading');
    expect(importedScenes.map((b) => b.text)).toEqual(originalScenes.map((b) => b.text.toUpperCase()));

    const originalDialogue = sample.blocks.filter((b) => b.type === 'dialogue');
    const importedDialogue = parsed.blocks.filter((b) => b.type === 'dialogue');
    expect(importedDialogue.length).toBeGreaterThanOrEqual(originalDialogue.length);
    expect(importedDialogue[0].text).toContain('Harbour, this is Kestrel Two.');

    const originalCues = sample.blocks.filter((b) => b.type === 'character').map((b) => b.text);
    const importedCues = parsed.blocks.filter((b) => b.type === 'character').map((b) => b.text);
    expect(importedCues).toEqual(originalCues);
  });

  it('recognises scene headings, transitions, cues and parentheticals in plain Fountain', () => {
    const source = `FADE IN:

EXT. ROOFTOP - SUNSET

Wind pulls at the laundry lines.

MAYA
(quietly)
You came.

DANIEL
I said I would.

CUT TO:

INT. STAIRWELL - CONTINUOUS

Footsteps.

FADE OUT.
`;
    const { blocks } = parseFountain(source);
    expect(blocks.map((b) => b.type)).toEqual([
      'transition',
      'scene_heading',
      'action',
      'character',
      'parenthetical',
      'dialogue',
      'character',
      'dialogue',
      'transition',
      'scene_heading',
      'action',
      'transition',
    ]);
    expect(blocks[4].text).toBe('(quietly)');
    expect(blocks[2].text).toBe('Wind pulls at the laundry lines.');
  });

  it('parses a classic title page and forced elements', () => {
    const source = `Title: Glass House
Credit: Written by
Author: Sam Rivera
Draft date: First draft

.BLACK SCREEN

!AN ALL-CAPS ACTION LINE.

@McQueen
I am forced.

> SMASH TO:
`;
    const parsed = parseFountain(source);
    expect(parsed.titlePage).toMatchObject({ title: 'Glass House', author: 'Sam Rivera' });
    expect(parsed.blocks.map((b) => b.type)).toEqual([
      'scene_heading',
      'action',
      'character',
      'dialogue',
      'transition',
    ]);
    expect(parsed.blocks[0].text).toBe('BLACK SCREEN');
    expect(parsed.blocks[2].text).toBe('MCQUEEN');
  });

  it('protects risky action lines when exporting', () => {
    const project = createProject({ title: 'Edge Cases', template: 'blank' });
    project.blocks = [
      { id: '1', type: 'action', text: 'INT. THIS IS NOT A HEADING\nCUT TO:\nMARA\nA normal line follows.' },
      { id: '2', type: 'scene_heading', text: 'INT. REAL - DAY' },
      { id: '3', type: 'action', text: 'Plain action.' },
    ];
    const parsed = parseFountain(exportFountain(project));
    expect(parsed.blocks[0].type).toBe('action');
    expect(parsed.blocks[0].text).toContain('INT. THIS IS NOT A HEADING');
    expect(parsed.blocks[0].text).toContain('CUT TO:');
    expect(parsed.blocks[0].text).toContain('MARA');
    const headings = parsed.blocks.filter((b) => b.type === 'scene_heading');
    expect(headings.map((h) => h.text)).toEqual(['INT. REAL - DAY']);
  });
});

describe('fountain fidelity', () => {
  const roundTrip = (rows: [Block['type'], string][], synopses: Record<string, string> = {}) => {
    const project = createProject({ title: 'Round trip', template: 'blank' });
    project.blocks = rows.map(([type, text], i) => ({ id: String(i), type, text }));
    for (const [id, synopsis] of Object.entries(synopses)) project.sceneMeta[id] = { synopsis };
    const fountain = exportFountain(project);
    const parsed = parseFountain(fountain);
    return { fountain, parsed, rows: parsed.blocks.map((b) => [b.type, b.text]) };
  };

  it('keeps scene synopses, including several lines', () => {
    const { fountain, parsed } = roundTrip(
      [['scene_heading', 'INT. A - DAY'], ['action', 'One.'], ['scene_heading', 'INT. B - DAY'], ['action', 'Two.']],
      { 0: 'They meet.\nIt goes badly.', 2: 'They part.' },
    );
    expect(fountain).toContain('INT. A - DAY\n= They meet.\n= It goes badly.\n');
    const headings = parsed.blocks.filter((b) => b.type === 'scene_heading');
    expect(headings.map((h) => parsed.sceneMeta[h.id].synopsis)).toEqual(['They meet.\nIt goes badly.', 'They part.']);
    expect(parsed.blocks).toHaveLength(4);
  });

  it('keeps headings and cues Fountain would not recognise by itself', () => {
    const rows: [Block['type'], string][] = [
      ['scene_heading', 'THE OLD HOUSE'],
      ['character', 'DR.'],
      ['dialogue', 'Hello.'],
      ['character', '陈伟'],
      ['dialogue', 'First.\n\nSecond.'],
      ['character', 'MARA'],
      ['action', 'Silence.'],
    ];
    expect(roundTrip(rows).rows).toEqual(rows);
  });

  it('keeps action that looks like Fountain markup', () => {
    const rows: [Block['type'], string][] = [['scene_heading', 'INT. A - DAY'], ['action', '= not a synopsis'], ['action', 'Plain.\nCUT TO:\n# 9']];
    expect(roundTrip(rows).rows).toEqual(rows);
  });

  it('drops page breaks but never drops a synopsis that has no scene', () => {
    const { blocks, sceneMeta } = parseFountain('= A loose note\n\n===\n\nINT. A - DAY\n\nHi.');
    expect(blocks.map((b) => b.text)).toEqual(['= A loose note', 'INT. A - DAY', 'Hi.']);
    expect(sceneMeta).toEqual({});
  });
});

describe('breakdown analysis', () => {
  it('counts characters, words, lines, scenes and locations', () => {
    const sample = createSampleProject();
    const analysis = analyzeScript(sample);
    const daniel = analysis.characters.find((c) => c.name === 'DANIEL');
    const maya = analysis.characters.find((c) => c.name === 'MAYA');
    const harbour = analysis.characters.find((c) => c.name === 'HARBOUR');
    expect(daniel).toBeDefined();
    expect(maya).toBeDefined();
    expect(harbour?.name).toBe('HARBOUR');
    expect(harbour?.lines).toBe(1);
    expect(daniel!.lines).toBeGreaterThanOrEqual(15);
    expect(maya!.lines).toBeGreaterThanOrEqual(15);
    expect(daniel!.words).toBeGreaterThan(100);
    expect(daniel!.scenes[0]).toBe(2);
    expect(daniel!.sceneCount).toBeGreaterThanOrEqual(5);
    expect(analysis.sceneRows).toHaveLength(9);
    expect(analysis.locations).toContain('HARBOUR TERMINAL');
    expect(analysis.sceneRows[0].characters).toEqual([]);
    expect(analysis.sceneRows[1].characters).toContain('DANIEL');
    expect(analysis.sceneRows[1].characters).toContain('HARBOUR');
    expect(analysis.runtimeMinutes).toBeGreaterThanOrEqual(3);
    expect(analysis.sceneRows.at(-1)!.endPage).toBe(analysis.layout.pageCount);
  });
});

describe('project normalisation', () => {
  it('repairs partial objects and drops invalid blocks', () => {
    const project = normalizeProject({
      title: '  Imported  ',
      blocks: [
        { type: 'scene_heading', text: 'INT. HOUSE - DAY' },
        { type: 'bogus', text: 'ignored' },
        { type: 'dialogue', text: 'Hello' },
      ],
      sceneMeta: { nope: { synopsis: 'ignored' } },
      accent: 'not-a-colour',
    });
    expect(project.title).toBe('Imported');
    expect(project.blocks.map((b) => b.type)).toEqual(['scene_heading', 'dialogue']);
    expect(project.accent).toMatch(/^#[0-9a-f]{6}$/i);
    expect(project.includeTitlePage).toBe(true);
  });

  it('rejects non-objects', () => {
    expect(() => normalizeProject(null)).toThrow();
    expect(() => normalizeProject([])).toThrow();
  });

  it('preserves timestamps when loading saved projects', () => {
    const project = normalizeProject({
      id: 'saved-project',
      title: 'Saved',
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-19T12:34:56.000Z',
      blocks: [{ type: 'action', text: 'Hello.' }],
    });
    expect(project.id).toBe('saved-project');
    expect(project.createdAt).toBe('2026-12-01T08:00:00.000Z');
    expect(project.updatedAt).toBe('2026-12-19T12:34:56.000Z');
  });
});
