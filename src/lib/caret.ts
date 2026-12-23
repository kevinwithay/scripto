/**
 * Caret geometry for auto-growing textareas. Browsers do not expose where a
 * soft-wrapped line begins, so the text is laid out in a hidden twin.
 */
const COPIED = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing',
  'textTransform', 'textAlign', 'tabSize',
] as const;

interface Point {
  x: number;
  top: number;
}

function withTwin<T>(el: HTMLTextAreaElement, run: (pointAt: (offset: number) => Point) => T): T {
  const style = getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  const twin = document.createElement('div');
  for (const key of COPIED) twin.style[key] = style[key];
  Object.assign(twin.style, {
    position: 'fixed',
    top: '0',
    left: `${rect.left}px`,
    width: `${rect.width}px`,
    visibility: 'hidden',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
  });
  // The zero-width space gives the end of the text a position of its own.
  const node = document.createTextNode(`${el.value}\u200b`);
  twin.append(node);
  document.body.append(twin);
  try {
    const range = document.createRange();
    return run((offset) => {
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      const box = range.getClientRects()[0] ?? range.getBoundingClientRect();
      return { x: box.left, top: box.top };
    });
  } finally {
    twin.remove();
  }
}

const sameLine = (a: number, b: number) => Math.abs(a - b) < 4;

/** The caret's x position when it sits on the first/last visual line, else null. */
export function caretXAtEdge(el: HTMLTextAreaElement, edge: 'first' | 'last'): number | null {
  const caret = el.selectionStart;
  return withTwin(el, (pointAt) => {
    const here = pointAt(caret);
    const line = pointAt(edge === 'first' ? 0 : el.value.length);
    return sameLine(here.top, line.top) ? here.x : null;
  });
}

/** The text offset on the first/last visual line closest to x. */
export function offsetNearX(el: HTMLTextAreaElement, edge: 'first' | 'last', x: number): number {
  const length = el.value.length;
  return withTwin(el, (pointAt) => {
    const step = edge === 'first' ? 1 : -1;
    let offset = edge === 'first' ? 0 : length;
    const { top } = pointAt(offset);
    let best = offset;
    let distance = Infinity;
    for (; offset >= 0 && offset <= length; offset += step) {
      const point = pointAt(offset);
      if (!sameLine(point.top, top)) break;
      const gap = Math.abs(point.x - x);
      if (gap < distance) {
        distance = gap;
        best = offset;
      }
    }
    return best;
  });
}
