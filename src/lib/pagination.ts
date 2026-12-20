import type { Block, ElementType, Project } from '../types';

/**
 * Screenplay pagination engine.
 *
 * This mirrors src-tauri/src/pdf.rs line for line. Both sides work in PDF
 * points on US Letter (612 × 792), Courier 12 pt, 54 lines to a page.
 * If you change one, change the other and update tests/pagination.test.ts.
 */
export const PAGE_W = 612;
export const PAGE_H = 792;
export const LINE_H = 12;
export const LINES_PER_PAGE = 54;
export const PAGE_NUMBER_Y = 36;
export const BODY_TOP = 72;
export const CHAR_W = 7.2;

export interface PageLine {
  text: string;
  x: number;
  y: number;
  align: 'left' | 'right' | 'center';
  bold: boolean;
  italic: boolean;
  kind: 'text' | 'page_number';
  blockId?: string;
}

export interface ScriptLayout {
  pages: PageLine[][];
  blockPages: Record<string, { start: number; end: number }>;
  pageCount: number;
  wordCount: number;
  sceneCount: number;
}

interface ElementGeometry {
  x: number;
  chars: number;
  align: 'left' | 'right' | 'center';
}

export const GEOMETRY: Record<ElementType, ElementGeometry> = {
  scene_heading: { x: 108, chars: 60, align: 'left' },
  action: { x: 108, chars: 60, align: 'left' },
  shot: { x: 108, chars: 60, align: 'left' },
  general: { x: 108, chars: 60, align: 'left' },
  character: { x: 266.4, chars: 23, align: 'left' },
  dialogue: { x: 180, chars: 35, align: 'left' },
  parenthetical: { x: 223.2, chars: 25, align: 'left' },
  transition: { x: 540, chars: 30, align: 'right' },
};

const UPPERCASE_TYPES: ElementType[] = ['scene_heading', 'character', 'transition', 'shot'];
const SPEECH_CHILD: ElementType[] = ['dialogue', 'parenthetical'];

export function isUppercaseType(type: ElementType): boolean {
  return UPPERCASE_TYPES.includes(type);
}

export function displayText(type: ElementType, text: string): string {
  return isUppercaseType(type) ? text.toUpperCase() : text;
}

/**
 * Reduce typography to characters the PDF's built-in Courier can draw.
 * Expanded to the same number of characters wherever possible (… becomes ...).
 * The Rust exporter applies the identical mapping; keep them in sync.
 */
export function sanitizeForLayout(raw: string): string {
  let out = '';
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '\u2014' || ch === '\u2013') out += '-';
    else if (ch === '\n' || ch === '\r') out += ch;
    else if (ch === '\u2018' || ch === '\u2019' || ch === '\u201A' || ch === '\u201B') out += "'";
    else if (ch === '\u201C' || ch === '\u201D' || ch === '\u201E') out += '"';
    else if (ch === '\u2026') out += '...';
    else if (ch === '\u00A0' || ch === '\u2007' || ch === '\u202F' || ch === '\t') out += ' ';
    else if (ch === '\u200B' || ch === '\uFEFF') continue;
    else if (code >= 0x20 && code <= 0x7e) out += ch;
    else if (code >= 0xa0 && code <= 0xff) out += ch;
    else out += '?';
  }
  return out;
}

/** Word-wrap a single logical line to a fixed character width. */
export function wrapLine(raw: string, maxChars: number): string[] {
  const line = sanitizeForLayout(raw).replace(/\s+/g, ' ').trim();
  if (!line) return [''];
  const words: string[] = [];
  for (const word of line.split(' ')) {
    if (word.length <= maxChars) {
      words.push(word);
    } else {
      // Hard-break an over-long word (a URL, an unbroken sound effect).
      for (let i = 0; i < word.length; i += maxChars) {
        words.push(word.slice(i, i + maxChars));
      }
    }
  }
  const out: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      out.push(current);
      current = word;
    }
  }
  if (current) out.push(current);
  return out.length ? out : [''];
}

/** Wrap a block into lines, keeping typed line breaks and inner blank lines. */
export function wrapBlock(raw: string, maxChars: number, uppercase: boolean): string[] {
  let text = sanitizeForLayout(raw).replace(/\r\n?/g, '\n').trim();
  if (!text) return [];
  if (uppercase) text = text.toUpperCase();
  const out: string[] = [];
  for (const logical of text.split('\n')) {
    out.push(...wrapLine(logical, maxChars));
  }
  while (out.length && out[0] === '') out.shift();
  while (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

function blockLines(block: Block): string[] {
  if (!block.text.trim()) return [];
  const geo = GEOMETRY[block.type];
  return wrapBlock(block.text, geo.chars, isUppercaseType(block.type));
}

function stripContd(name: string): string {
  return name.replace(/\s*\(CONT'D\)\s*$/i, '').trim();
}

function cueLines(name: string, continued: boolean): string[] {
  const base = continued ? `${stripContd(name)} (CONT'D)` : name.trim();
  return wrapBlock(base, GEOMETRY.character.chars, true);
}

/** Blank lines before every non-empty block. Speech children are laid out with their cue. */
export function spaceBefore(_type: ElementType): number {
  return 1;
}

interface Placed {
  text: string;
  x: number;
  align: 'left' | 'right' | 'center';
  bold: boolean;
  italic: boolean;
  slot: number;
  kind: 'text' | 'page_number';
  blockId?: string;
}

interface SpeechGroup {
  cueLines: string[];
  children: {
    blockId: string;
    type: ElementType;
    lines: string[];
  }[];
  totalLines: number;
}

/** Lay out the screenplay into pages. Page numbers are 1-based script pages. */
export function paginateScript(blocks: Block[]): ScriptLayout {
  const pages: Placed[][] = [];
  const blockPages: Record<string, { start: number; end: number }> = {};
  let current: Placed[] = [];
  let cursor = 0;

  const pageNo = () => pages.length + 1;

  const flush = () => {
    if (current.length) {
      pages.push(current);
      current = [];
    }
    cursor = 0;
  };

  const newPage = () => {
    flush();
  };

  const place = (
    text: string,
    x: number,
    align: 'left' | 'right' | 'center',
    bold: boolean,
    italic: boolean,
    blockId?: string,
  ) => {
    if (cursor >= LINES_PER_PAGE) newPage();
    current.push({ text, x, align, bold, italic, slot: cursor, kind: 'text', blockId });
    cursor += 1;
    if (blockId) {
      const n = pageNo();
      const meta = blockPages[blockId];
      if (!meta) blockPages[blockId] = { start: n, end: n };
      else meta.end = n;
    }
  };

  const markBlockPage = (blockId: string, page: number) => {
    const meta = blockPages[blockId];
    if (!meta) blockPages[blockId] = { start: page, end: page };
    else meta.end = page;
  };

  const regularLines = (block: Block) => {
    if (!block.text.trim()) return [];
    const geo = GEOMETRY[block.type];
    return blockLines(block).map((text) => ({
      text,
      x: geo.x,
      align: geo.align,
      bold: isUppercaseType(block.type) || block.type === 'character',
      italic: block.type === 'parenthetical',
    }));
  };

  const speechGroupAt = (i: number): SpeechGroup | null => {
    const cue = blocks[i];
    if (cue.type !== 'character' || !cue.text.trim()) return null;
    const cueL = cueLines(cue.text, false);
    const children: SpeechGroup['children'] = [];
    let j = i + 1;
    while (j < blocks.length && SPEECH_CHILD.includes(blocks[j].type)) {
      const child = blocks[j];
      const lines = blockLines(child);
      if (lines.length) children.push({ blockId: child.id, type: child.type, lines });
      j += 1;
    }
    if (!children.length) return null;
    return {
      cueLines: cueL,
      children,
      totalLines: children.reduce((n, c) => n + c.lines.length, 0),
    };
  };

  const lineCountAt = (i: number): number => {
    const group = speechGroupAt(i);
    if (group) return group.cueLines.length + group.totalLines;
    return blockLines(blocks[i]).length;
  };

  let i = 0;
  while (i < blocks.length) {
    const block = blocks[i];
    if (!block.text.trim()) {
      i += 1;
      continue;
    }

    const group = speechGroupAt(i);
    if (group) {
      // Keep the character cue with at least two lines of the speech.
      const minFirst = Math.min(2, group.totalLines);
      if (cursor > 0 && cursor + 1 + group.cueLines.length + minFirst > LINES_PER_PAGE) {
        newPage();
      }

      // Place the opening cue.
      if (cursor > 0) cursor += 1; // one blank line before a character cue
      let cue = cueLines(block.text, false);
      if (cursor + cue.length > LINES_PER_PAGE) {
        newPage();
        cue = cueLines(block.text, true);
      }
      for (const text of cue) {
        current.push({
          text,
          x: GEOMETRY.character.x,
          align: 'left',
          bold: true,
          italic: false,
          slot: cursor,
          kind: 'text',
          blockId: block.id,
        });
        cursor += 1;
      }
      markBlockPage(block.id, pageNo());

      let childIndex = 0;
      let lineIndex = 0;
      while (childIndex < group.children.length) {
        const child = group.children[childIndex];
        const geo = GEOMETRY[child.type];
        if (cursor >= LINES_PER_PAGE) {
          newPage();
          const contCue = cueLines(block.text, true);
          for (const text of contCue) {
            current.push({
              text,
              x: GEOMETRY.character.x,
              align: 'left',
              bold: true,
              italic: false,
              slot: cursor,
              kind: 'text',
              blockId: block.id,
            });
            cursor += 1;
          }
          markBlockPage(block.id, pageNo());
        }
        const text = child.lines[lineIndex];
        current.push({
          text,
          x: geo.x,
          align: geo.align,
          bold: false,
          italic: child.type === 'parenthetical',
          slot: cursor,
          kind: 'text',
          blockId: child.blockId,
        });
        markBlockPage(child.blockId, pageNo());
        cursor += 1;
        lineIndex += 1;
        if (lineIndex >= child.lines.length) {
          childIndex += 1;
          lineIndex = 0;
        }
      }

      // Skip all speech children (including empty ones) consumed by the group.
      i += 1;
      while (i < blocks.length && SPEECH_CHILD.includes(blocks[i].type)) i += 1;
      continue;
    }

    const lines = regularLines(block);
    if (!lines.length) {
      i += 1;
      continue;
    }

    let before = cursor === 0 ? 0 : spaceBefore(block.type);

    // Scene headings must not be stranded at the foot of a page.
    if (block.type === 'scene_heading' && cursor > 0) {
      let nextLines = 0;
      for (let j = i + 1; j < blocks.length; j += 1) {
        nextLines = lineCountAt(j);
        if (nextLines > 0) break;
      }
      const need = before + lines.length + (nextLines > 0 ? 1 + Math.min(2, nextLines) : 0);
      if (cursor + need > LINES_PER_PAGE) {
        newPage();
        before = 0;
      }
    }

    // Avoid a widow: two-line paragraphs should not leave one line alone.
    if (lines.length >= 2 && block.type !== 'scene_heading' && cursor > 0) {
      if (cursor + before + 2 > LINES_PER_PAGE) {
        newPage();
        before = 0;
      }
    }

    if (cursor > 0 && cursor + before + lines.length > LINES_PER_PAGE) {
      newPage();
      before = 0;
    }

    if (cursor === 0) before = 0;
    cursor += before; // blank lines carry no content

    for (const line of lines) {
      if (cursor >= LINES_PER_PAGE) newPage();
      place(line.text, line.x, line.align, line.bold, line.italic, block.id);
    }

    i += 1;
  }

  flush();
  if (!pages.length) pages.push([]);

  const outPages: PageLine[][] = pages.map((placed, idx) => {
    const numbered: PageLine[] = placed.map((p) => ({
      text: p.text,
      x: p.x,
      y: BODY_TOP + p.slot * LINE_H,
      align: p.align,
      bold: p.bold,
      italic: p.italic,
      kind: p.kind,
      blockId: p.blockId,
    }));
    numbered.push({
      text: `${idx + 1}.`,
      x: 540,
      y: PAGE_NUMBER_Y,
      align: 'right',
      bold: false,
      italic: false,
      kind: 'page_number',
    });
    return numbered;
  });

  let wordCount = 0;
  let sceneCount = 0;
  for (const block of blocks) {
    const trimmed = block.text.trim();
    if (!trimmed) continue;
    wordCount += trimmed.split(/\s+/).length;
    if (block.type === 'scene_heading') sceneCount += 1;
  }

  return {
    pages: outPages,
    blockPages,
    pageCount: outPages.length,
    wordCount,
    sceneCount,
  };
}

/**
 * Build the title page using the same 612 × 792 Courier grid as the PDF.
 * Lines carry absolute y positions (top of each 12 pt line).
 */
export function buildTitlePage(project: Pick<Project, 'title' | 'titlePage'>): PageLine[] {
  const lines: PageLine[] = [];
  const center = (text: string, y: number, bold: boolean, x = 306) => {
    lines.push({ text, x, y, align: 'center', bold, italic: false, kind: 'text' });
  };
  const left = (text: string, y: number, bold: boolean) => {
    lines.push({ text, x: 108, y, align: 'left', bold, italic: false, kind: 'text' });
  };

  const title = (project.title || 'Untitled screenplay').trim().toUpperCase();
  const titleLines = wrapBlock(title, 54, true);
  let y = 234;
  for (const line of titleLines) {
    center(line, y, true);
    y += LINE_H;
  }

  y += 36;
  const credit = project.titlePage.credit.trim() || 'Written by';
  for (const line of wrapBlock(credit, 54, false)) {
    center(line, y, false);
    y += LINE_H;
  }
  y += LINE_H;

  const author = project.titlePage.author.trim();
  if (author) {
    for (const line of wrapBlock(author, 54, false)) {
      center(line, y, false);
      y += LINE_H;
    }
    y += LINE_H;
  }

  const basedOn = project.titlePage.basedOn.trim();
  if (basedOn) {
    for (const line of wrapBlock(basedOn, 54, false)) {
      center(line, y, false);
      y += LINE_H;
    }
    y += LINE_H;
  }

  const draftDate = project.titlePage.draftDate.trim();
  if (draftDate) {
    for (const line of wrapBlock(draftDate, 54, false)) {
      center(line, y, false);
      y += LINE_H;
    }
  }

  const contactRaw = project.titlePage.contact.replace(/\r\n?/g, '\n').trim();
  if (contactRaw) {
    const contactLines: string[] = [];
    for (const logical of contactRaw.split('\n')) contactLines.push(...wrapLine(logical, 60));
    while (contactLines.length && contactLines[0] === '') contactLines.shift();
    while (contactLines.length && contactLines[contactLines.length - 1] === '') contactLines.pop();
    if (contactLines.length) {
      let startY = 708 - (contactLines.length - 1) * LINE_H;
      if (startY < y + 24) startY = y + 24;
      contactLines.forEach((text, idx) => left(text, startY + idx * LINE_H, false));
    }
  }

  return lines;
}
