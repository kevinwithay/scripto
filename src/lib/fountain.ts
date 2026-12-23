import type { Block, ElementType, Project, SceneMeta, TitlePageData } from '../types';
import { uid } from './screenplay';

/* ------------------------------------------------------------------ */
/* Shared heuristics                                                   */
/* ------------------------------------------------------------------ */

const SCENE_PREFIX =
  /^(?:INT\.?\/EXT\.?|EXT\.?\/INT\.?|INT\/EXT|EXT\/INT|I\/E\.?|INT\.?|EXT\.?|EST\.?)(?=\s)/i;

export function isSceneHeadingLine(raw: string): boolean {
  const line = raw.trim();
  if (!line) return false;
  if (/^\.(?!\.)/.test(line)) return true; // forced scene heading
  return SCENE_PREFIX.test(line) && line.length > 4;
}

export function isTransitionLine(raw: string): boolean {
  const line = raw.trim();
  if (!line) return false;
  if (/^>.*<$/.test(line)) return false; // centred text
  if (/^>/.test(line)) return true; // forced transition
  if (!/[A-Z]/.test(line) || line !== line.toUpperCase()) return false;
  if (/^[A-Z0-9 .,'\-]+TO:$/.test(line) && line.split(/\s+/).length <= 6) return true;
  if (
    /^(FADE (IN|OUT)|FADE TO BLACK|FADE TO WHITE|CUT TO BLACK|SMASH CUT( TO [A-Z ]+)?|DISSOLVE TO( [A-Z ]+)?|MATCH CUT( TO [A-Z ]+)?|HARD CUT( TO [A-Z ]+)?)[.:]?$/.test(
      line,
    )
  ) {
    return true;
  }
  return false;
}

export function isParentheticalLine(raw: string): boolean {
  const line = raw.trim();
  return line.length >= 2 && line.startsWith('(') && line.endsWith(')');
}

function isCharacterCandidate(raw: string): boolean {
  let line = raw.trim();
  if (line.startsWith('@')) line = line.slice(1).trim();
  if (!line || line.length > 40) return false;
  if (/^[>!.]/.test(line)) return false;
  if (/\p{Ll}/u.test(line)) return false;
  if (!/\p{Lu}{2}/u.test(line)) return false;
  if (/[.!?,;:]$/.test(line)) return false;
  if (isSceneHeadingLine(line) || isTransitionLine(line)) return false;
  return true;
}

function cleanCue(raw: string): string {
  let name = raw.trim().replace(/^@/, '').trim().replace(/\^+\s*$/, '').trim();
  name = name.replace(/\s*\(CONT'D\)\s*$/i, '').trim();
  return name.toUpperCase();
}

/* ------------------------------------------------------------------ */
/* Fountain → blocks                                                   */
/* ------------------------------------------------------------------ */

export interface ParsedFountain {
  titlePage: Partial<TitlePageData> & { title?: string; logline?: string };
  blocks: Block[];
  /** Synopses ("= …" lines), keyed by the scene heading they belong to. */
  sceneMeta: Record<string, SceneMeta>;
}

const TITLE_KEYS: Record<string, string> = {
  title: 'title',
  credit: 'credit',
  author: 'author',
  authors: 'author',
  'based on': 'basedOn',
  basedon: 'basedOn',
  'draft date': 'draftDate',
  draft: 'draftDate',
  date: 'draftDate',
  contact: 'contact',
  logline: 'logline',
  notes: 'notes',
};

function titleKey(line: string): { key: string; value: string } | null {
  const m = line.match(/^([A-Za-z][A-Za-z ]*?):\s*(.*)$/);
  if (!m) return null;
  const key = TITLE_KEYS[m[1].trim().toLowerCase()];
  if (!key) return null;
  return { key, value: m[2] };
}

function splitTitlePage(lines: string[]): { fields: Record<string, string>; bodyStart: number } {
  if (!lines.length) return { fields: {}, bodyStart: 0 };
  const first = titleKey(lines[0]);
  if (!first) return { fields: {}, bodyStart: 0 };

  const fields: Record<string, string[]> = {};
  let current: string | null = null;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const keyed = titleKey(line);
    if (keyed) {
      current = keyed.key;
      fields[current] = [keyed.value];
      i += 1;
      continue;
    }
    if (!line.trim()) {
      // A blank line stays inside the title page only when the next line is
      // an indented continuation of the current field.
      const next = lines[i + 1];
      if (current && next !== undefined && /^\s+\S/.test(next)) {
        fields[current].push('');
        i += 1;
        continue;
      }
      break;
    }
    if (/^\s+\S/.test(line) && current) {
      fields[current].push(line.trim());
      i += 1;
      continue;
    }
    // Non-indented continuation lines (some writers don't indent Contact).
    if (current && !titleKey(line)) {
      fields[current].push(line);
      i += 1;
      continue;
    }
    break;
  }

  if (Object.keys(fields).length === 0) return { fields: {}, bodyStart: 0 };

  const out: Record<string, string> = {};
  for (const [key, parts] of Object.entries(fields)) {
    out[key] = parts.join('\n').trim();
  }
  while (i < lines.length && !lines[i].trim()) i += 1;
  return { fields: out, bodyStart: i };
}

/**
 * Pass `sceneMeta` when reading a whole file to collect synopses and drop page
 * breaks. Without it (pasting), those lines stay on the page as plain text.
 */
export function parseFountainBody(lines: string[], sceneMeta?: Record<string, SceneMeta>): Block[] {
  const blocks: Block[] = [];
  const push = (type: ElementType, text: string) => {
    blocks.push({ id: uid('b'), type, text });
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i += 1;
      continue;
    }

    if (sceneMeta) {
      if (/^={3,}$/.test(line)) {
        i += 1;
        continue;
      }
      const synopsis = line.match(/^=(?!=)\s*(.+)$/)?.[1];
      const scene = synopsis && [...blocks].reverse().find((b) => b.type === 'scene_heading');
      if (scene) {
        const earlier = sceneMeta[scene.id]?.synopsis;
        sceneMeta[scene.id] = { synopsis: earlier ? `${earlier}\n${synopsis}` : synopsis };
        i += 1;
        continue;
      }
    }

    // Forced action lines: one "!" applies to its own line; consecutive
    // non-blank action lines remain a single paragraph.
    if (line.startsWith('!')) {
      const paragraph: string[] = [line.slice(1)];
      i += 1;
      while (i < lines.length && lines[i].trim()) {
        paragraph.push(lines[i].trim().replace(/^!/, ''));
        i += 1;
      }
      push('action', paragraph.join('\n'));
      continue;
    }

    // Forced scene heading.
    if (/^\.(?!\.)/.test(line)) {
      push('scene_heading', line.slice(1).trim());
      i += 1;
      continue;
    }

    // Standard scene heading.
    if (isSceneHeadingLine(line)) {
      push('scene_heading', line);
      i += 1;
      continue;
    }

    // Forced transition.
    if (/^>/.test(line)) {
      if (/^>.*<$/.test(line)) {
        push('general', line.slice(1, -1).trim());
      } else {
        push('transition', line.slice(1).replace(/<$/, '').trim());
      }
      i += 1;
      continue;
    }

    if (isTransitionLine(line)) {
      push('transition', line);
      i += 1;
      continue;
    }

    // Character cue: forced with "@" or an ALL-CAPS line followed directly by
    // dialogue / parenthetical text.
    const next = i + 1 < lines.length ? lines[i + 1].trim() : '';
    const forcedCue = line.startsWith('@') && line.length > 1;
    if (forcedCue && !next) {
      push('character', cleanCue(line));
      i += 1;
      continue;
    }
    if ((forcedCue || isCharacterCandidate(line)) && next) {
      const isNextHeading = isSceneHeadingLine(next);
      const isNextTransition = !next.startsWith('(') && isTransitionLine(next);
      if (!isNextHeading && !isNextTransition) {
        push('character', cleanCue(line));
        i += 1;
        let dialogue = '';
        while (i < lines.length && (lines[i].trim() || (lines[i] === '  ' && lines[i + 1]?.trim()))) {
          const t = lines[i].trim();
          if (!t) {
            // Two spaces on their own line: a blank line inside the speech.
            if (dialogue) dialogue += '\n\n';
            i += 1;
            continue;
          }
          if (isParentheticalLine(t)) {
            if (dialogue.trim()) {
              push('dialogue', dialogue.trim());
              dialogue = '';
            }
            push('parenthetical', t);
          } else {
            dialogue += (dialogue && !dialogue.endsWith('\n') ? ' ' : '') + t;
          }
          i += 1;
        }
        if (dialogue.trim()) push('dialogue', dialogue.trim());
        continue;
      }
    }

    // Action paragraph: consecutive non-blank lines stay together.
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim()) {
      paragraph.push(lines[i].trim().replace(/^!/, ''));
      i += 1;
    }
    push('action', paragraph.join('\n'));
  }

  return blocks;
}

export function parseFountain(source: string): ParsedFountain {
  const norm = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = norm.split('\n');
  const { fields, bodyStart } = splitTitlePage(lines);
  const sceneMeta: ParsedFountain['sceneMeta'] = {};
  const blocks = parseFountainBody(lines.slice(bodyStart), sceneMeta);
  const titlePage: ParsedFountain['titlePage'] = {};
  if (fields.title) titlePage.title = fields.title;
  if (fields.credit) titlePage.credit = fields.credit;
  if (fields.author) titlePage.author = fields.author;
  if (fields.basedOn) titlePage.basedOn = fields.basedOn;
  if (fields.draftDate) titlePage.draftDate = fields.draftDate;
  if (fields.contact) titlePage.contact = fields.contact;
  if (fields.logline) titlePage.logline = fields.logline;
  return { titlePage, blocks, sceneMeta };
}

/** Elements that are safe to export as plain action text. */
function actionLineSafe(line: string): boolean {
  const t = line.trim();
  if (!t) return true;
  if (/^[.!@>=#~]/.test(t)) return false;
  if (isSceneHeadingLine(t) || isTransitionLine(t)) return false;
  // An ALL-CAPS line without closing punctuation could be read as a cue.
  if (isCharacterCandidate(t) && !/[.!?]$/.test(t) && t === t.toUpperCase()) return false;
  return true;
}

function protectActionLines(text: string): string[] {
  return text.split('\n').map((l) => {
    const t = l.trim();
    return actionLineSafe(t) ? t : `!${t}`;
  });
}

export function exportFountain(project: Project): string {
  const out: string[] = [];
  const tp = project.titlePage;
  const tpLines: string[] = [];
  tpLines.push(`Title: ${project.title.trim() || 'Untitled screenplay'}`);
  if (tp.credit.trim()) tpLines.push(`Credit: ${tp.credit.trim()}`);
  if (tp.author.trim()) tpLines.push(`Author: ${tp.author.trim()}`);
  if (tp.basedOn.trim()) tpLines.push(`Based on: ${tp.basedOn.trim()}`);
  if (tp.draftDate.trim()) tpLines.push(`Draft date: ${tp.draftDate.trim()}`);
  if (tp.contact.trim()) {
    const contact = tp.contact.replace(/\r\n?/g, '\n').trim().split('\n');
    contact.forEach((line, idx) => {
      if (idx === 0) tpLines.push(`Contact: ${line}`);
      else tpLines.push(`    ${line}`);
    });
  }
  if (project.logline.trim()) tpLines.push(`Logline: ${project.logline.trim().replace(/\s*\n\s*/g, ' ')}`);
  out.push(...tpLines, '');

  const blank = () => {
    if (out.length && out[out.length - 1] !== '') out.push('');
  };

  const blocks = project.blocks;
  let i = 0;
  while (i < blocks.length) {
    const block = blocks[i];
    const text = block.text.replace(/\r\n?/g, '\n').trim();
    if (!text) {
      i += 1;
      continue;
    }

    switch (block.type) {
      case 'scene_heading': {
        blank();
        const heading = text.toUpperCase().replace(/\s+/g, ' ');
        out.push(isSceneHeadingLine(heading) ? heading : `.${heading}`);
        const synopsis = (project.sceneMeta[block.id]?.synopsis ?? '').split(/\r\n?|\n/);
        for (const line of synopsis) if (line.trim()) out.push(`= ${line.trim()}`);
        i += 1;
        break;
      }

      case 'action': {
        blank();
        out.push(...protectActionLines(text));
        i += 1;
        break;
      }

      case 'character': {
        blank();
        const cue = text.toUpperCase().replace(/\s+/g, ' ');
        const cueAt = out.push(cue) - 1;
        i += 1;
        // Attach the speech that belongs to this cue.
        let wroteSpeech = false;
        while (i < blocks.length && (blocks[i].type === 'dialogue' || blocks[i].type === 'parenthetical')) {
          const child = blocks[i];
          const childText = child.text.replace(/\r\n?/g, '\n').trim();
          if (childText) {
            if (child.type === 'parenthetical') {
              out.push(isParentheticalLine(childText) ? childText : `(${childText})`);
            } else {
              out.push(...childText.split('\n').map((l) => l.trim() || '  '));
            }
            wroteSpeech = true;
          }
          i += 1;
        }
        // "@" forces cues that Fountain would otherwise read as action.
        if (!wroteSpeech || !isCharacterCandidate(cue)) out[cueAt] = `@${cue.replace(/^@/, '')}`;
        break;
      }

      case 'dialogue':
      case 'parenthetical': {
        blank();
        out.push(block.type === 'parenthetical' && !isParentheticalLine(text) ? `(${text})` : text);
        i += 1;
        break;
      }

      case 'transition': {
        blank();
        const upper = text.toUpperCase();
        out.push(isTransitionLine(upper) && !upper.startsWith('>') ? upper : `> ${upper}`);
        i += 1;
        break;
      }

      case 'shot': {
        blank();
        out.push(`!${text.toUpperCase()}`);
        i += 1;
        break;
      }

      case 'general':
      default: {
        blank();
        out.push(...protectActionLines(text));
        i += 1;
        break;
      }
    }
  }

  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}
