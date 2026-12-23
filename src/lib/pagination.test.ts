import { describe, expect, it } from 'vitest';
import {
  countWords,
  buildTitlePage,
  paginateScript,
  sanitizeForLayout,
  wrapBlock,
  wrapLine,
} from './pagination';
import type { Block } from '../types';
import fixtures from './wrap-fixtures.json';
import { createSampleProject } from '../data/sample';

const b = (id: string, type: Block['type'], text: string): Block => ({ id, type, text });

describe('text wrapping', () => {
  it('maps typography to PDF-safe characters in lockstep with Rust', () => {
    expect(sanitizeForLayout('A — B…')).toBe('A - B...');
    expect(sanitizeForLayout('“Hi” ‘there’')).toBe('"Hi" \'there\'');
    expect(sanitizeForLayout('line\r\nnext')).toBe('line\r\nnext');
    expect(sanitizeForLayout('tide\u00A0chart')).toBe('tide chart');
    expect(sanitizeForLayout('你好 Привет')).toBe('你好 Привет');
  });

  // The Rust exporter runs the same file, so preview and PDF break alike.
  it.each(fixtures)('wraps like the PDF: $name', ({ text, max, lines }) => {
    expect(wrapLine(text, max)).toEqual(lines);
  });

  it('wraps dialogue at 35 characters without losing words', () => {
    const text = 'Harbour, this is Kestrel Two. Manifest says one passenger. Confirm?';
    const lines = wrapBlock(text, 35, false);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(35);
    expect(lines.join(' ')).toBe(text);
  });

  it('hard-breaks over-long words', () => {
    expect(wrapLine('abcdefghijkl', 5)).toEqual(['abcde', 'fghij', 'kl']);
  });

  it('keeps inner blank lines and drops outer ones', () => {
    expect(wrapBlock('  First para.\n\nSecond para.  ', 60, false)).toEqual([
      'First para.',
      '',
      'Second para.',
    ]);
    expect(wrapBlock('   \n  ', 60, false)).toEqual([]);
  });
});

describe('word count', () => {
  it('counts Chinese and Japanese by character', () => {
    expect(countWords('She waits - alone.')).toBe(4);
    expect(countWords('陈伟走进厨房，看见 a letter。')).toBe(10);
    expect(countWords('안녕하세요 여러분')).toBe(2);
    expect(countWords('  ')).toBe(0);
  });
});

describe('script pagination', () => {
  it('fills a page with 54 lines and numbers every page', () => {
    const blocks: Block[] = [];
    for (let i = 0; i < 20; i += 1) {
      blocks.push(b(`h${i}`, 'scene_heading', `INT. ROOM ${i} - DAY`));
      blocks.push(b(`a${i}`, 'action', 'A line of action that takes up some room on the page.'));
    }
    const layout = paginateScript(blocks);
    expect(layout.pageCount).toBeGreaterThan(1);
    for (let p = 0; p < layout.pages.length; p += 1) {
      const page = layout.pages[p];
      const number = page.find((l) => l.kind === 'page_number');
      expect(number?.text).toBe(`${p + 1}.`);
      expect(number?.align).toBe('right');
      expect(number?.x).toBe(540);
      // At most 54 lines of body text (page number sits in the header).
      const body = page.filter((l) => l.kind === 'text');
      expect(body.length).toBeLessThanOrEqual(54);
      for (const line of body) {
        expect(line.y).toBeGreaterThanOrEqual(72);
        expect(line.y).toBeLessThanOrEqual(72 + 53 * 12);
      }
    }
  });

  it('wraps dialogue at the 35-character column and adds (CONT\'D) after a page break', () => {
    const speech = Array.from({ length: 360 }, (_, n) => `word${n}`).join(' ');
    const blocks = [
      b('h', 'scene_heading', 'INT. FERRY CABIN - NIGHT'),
      b('c', 'character', 'DANIEL'),
      b('d', 'dialogue', speech),
    ];
    const layout = paginateScript(blocks);
    expect(layout.pageCount).toBeGreaterThanOrEqual(2);
    const page2 = layout.pages[1];
    expect(page2.some((l) => l.text.includes("(CONT'D)") && l.x === 266.4 && l.bold)).toBe(true);
    expect(page2.some((l) => l.kind === 'page_number' && l.text === '2.')).toBe(true);
    const dialogueLines = layout.pages
      .flat()
      .filter((l) => l.kind === 'text' && l.blockId === 'd');
    for (const line of dialogueLines) expect(line.text.length).toBeLessThanOrEqual(35);
    expect(dialogueLines.every((l) => l.x === 180)).toBe(true);
  });

  it('never leaves a character cue alone at the bottom of a page', () => {
    const blocks: Block[] = [];
    for (let i = 0; i < 24; i += 1) {
      blocks.push(b(`a${i}`, 'action', `Short action line number ${i}.`));
    }
    blocks.push(b('c', 'character', 'MARA'));
    blocks.push(b('d', 'dialogue', 'This should stay with the cue.'));

    const layout = paginateScript(blocks);
    const cuePage = layout.pages.findIndex((page) => page.some((l) => l.blockId === 'c'));
    const dialoguePage = layout.pages.findIndex((page) => page.some((l) => l.blockId === 'd'));
    expect(cuePage).toBe(dialoguePage);
    expect(cuePage).toBeGreaterThanOrEqual(0);
  });

  it('keeps a scene heading with at least part of the scene below it', () => {
    const blocks: Block[] = [];
    for (let i = 0; i < 26; i += 1) {
      blocks.push(b(`a${i}`, 'action', `Short action line number ${i}.`));
    }
    blocks.push(b('h', 'scene_heading', 'INT. LATE SCENE - NIGHT'));
    blocks.push(b('after', 'action', 'One line that follows the heading.'));

    const layout = paginateScript(blocks);
    const headingPage = layout.pages.findIndex((page) => page.some((l) => l.blockId === 'h'));
    const afterPage = layout.pages.findIndex((page) => page.some((l) => l.blockId === 'after'));
    expect(headingPage).toBe(afterPage);
  });

  it('marks parentheticals as italic and uppercase cues as bold', () => {
    const layout = paginateScript([
      b('h', 'scene_heading', 'int. room - day'),
      b('c', 'character', 'mara'),
      b('p', 'parenthetical', '(quietly)'),
      b('d', 'dialogue', 'hello.'),
    ]);
    const lines = layout.pages[0];
    expect(lines.find((l) => l.blockId === 'h')?.text).toBe('INT. ROOM - DAY');
    expect(lines.find((l) => l.blockId === 'h')?.bold).toBe(true);
    expect(lines.find((l) => l.blockId === 'c')?.text).toBe('MARA');
    expect(lines.find((l) => l.blockId === 'p')?.italic).toBe(true);
    expect(lines.find((l) => l.blockId === 'd')?.italic).toBe(false);
  });

  it('always returns at least one numbered page for an empty script', () => {
    const layout = paginateScript([]);
    expect(layout.pageCount).toBe(1);
    expect(layout.pages[0].map((l) => l.text)).toEqual(['1.']);
    expect(layout.wordCount).toBe(0);
  });

  it('paginates the sample script into a multi-page screenplay', () => {
    const sample = createSampleProject();
    const layout = paginateScript(sample.blocks);
    expect(layout.pageCount).toBeGreaterThanOrEqual(3);
    expect(layout.sceneCount).toBe(9);
    expect(layout.wordCount).toBeGreaterThan(700);
    for (let p = 0; p < layout.pageCount; p += 1) {
      expect(layout.pages[p].some((l) => l.kind === 'page_number' && l.text === `${p + 1}.`)).toBe(true);
    }
  });
});

describe('title page', () => {
  it('centres the title, credit and author, and anchors contact lower left', () => {
    const sample = createSampleProject();
    const lines = buildTitlePage(sample);
    expect(lines[0].text).toBe('THE LAST FERRY');
    expect(lines[0].align).toBe('center');
    expect(lines[0].bold).toBe(true);
    expect(lines.some((l) => l.text === 'Written by')).toBe(true);
    expect(lines.some((l) => l.text === 'Avery Lim')).toBe(true);
    const contact = lines.find((l) => l.text === 'AVERY LIM');
    expect(contact?.x).toBe(108);
    expect(contact?.align).toBe('left');
  });

  it('wraps a long title inside the 54-character centred column', () => {
    const lines = buildTitlePage({
      title: 'A Very Long Screenplay Title That Keeps Going Well Past The Edge Of The Page',
      titlePage: { author: 'A', credit: 'Written by', basedOn: '', draftDate: '', contact: '' },
    });
    for (const line of lines) {
      expect(line.text.length).toBeLessThanOrEqual(54);
      expect(line.x).toBe(306);
    }
  });
});
