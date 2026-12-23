import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { Block, ElementType } from '../types';
import { ELEMENT_META, ELEMENT_TYPES } from '../types';
import { uid } from '../lib/screenplay';
import { parseFountainBody } from '../lib/fountain';
import { suggestFor } from '../lib/suggest';
import type { Match } from '../lib/find';
import type { FoundText } from './FindBar';
import { caretXAtEdge, offsetNearX } from '../lib/caret';

export type HistoryMode = 'coalesce' | 'push';

export interface FocusRequest {
  id: string;
  caret?: 'start' | 'end' | number;
  nonce: number;
  /** Jump straight there instead of scrolling smoothly. */
  instant?: boolean;
}

interface BlockEditorProps {
  blocks: Block[];
  activeId: string | null;
  onActiveChange: (id: string) => void;
  onChange: (next: Block[], history: HistoryMode) => void;
  focusRequest: FocusRequest | null;
  scrollRequest?: { id: string; nonce: number; instant?: boolean } | null;
  /** Search results to highlight. */
  found?: FoundText | null;
}

type Caret = 'start' | 'end' | number;

interface LocalFocus {
  id: string;
  caret: Caret;
}

const NEXT_ON_ENTER: Record<ElementType, ElementType> = {
  scene_heading: 'action',
  action: 'action',
  character: 'dialogue',
  dialogue: 'character',
  parenthetical: 'dialogue',
  transition: 'scene_heading',
  shot: 'action',
  general: 'action',
};

function setCaret(el: HTMLTextAreaElement, caret: Caret | undefined) {
  const fallback = 'end';
  const value = caret ?? fallback;
  const pos = value === 'start' ? 0 : value === 'end' ? el.value.length : Math.max(0, Math.min(value, el.value.length));
  try {
    el.setSelectionRange(pos, pos);
  } catch {
    // Some embedded webviews refuse selection changes before focus; harmless.
  }
}

/** Would pressing Enter on this action line naturally start a speech? */
function looksLikeCharacterCue(text: string): boolean {
  const t = text.trim();
  if (t !== text || t.length < 2 || t.length > 28) return false;
  if (t.includes('\n')) return false;
  if (/\p{Ll}/u.test(t)) return false;
  if (!/\p{Lu}{2}/u.test(t)) return false;
  if (/[.!?,;:]$/.test(t)) return false;
  if (t.split(/\s+/).length > 4) return false;
  if (/^(INT|EXT|EST|INT\/EXT|EXT\/INT|I\/E)[.\s]/.test(t)) return false;
  return /^[\p{Lu}0-9][\p{Lu}\p{M}0-9 .'’()#&/-]*$/u.test(t);
}

const NO_SUGGESTIONS: string[] = [];

/** Textareas cannot mark part of their text, so the marks sit on an identical copy behind them. */
function Highlights({ text, matches, current }: { text: string; matches: Match[]; current: Match | null }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const match of matches) {
    parts.push(
      text.slice(from, match.start),
      <mark key={match.start} className={match === current ? 'is-current' : undefined}>
        {text.slice(match.start, match.end)}
      </mark>,
    );
    from = match.end;
  }
  return (
    <div className="script-mirror" aria-hidden="true">
      {parts}
      {text.slice(from)}
    </div>
  );
}

interface BlockRowProps {
  block: Block;
  active: boolean;
  sceneNumber: number | null;
  suggestions: string[];
  suggestionIndex: number;
  matches?: Match[];
  currentMatch: Match | null;
  registerRef: (id: string, el: HTMLTextAreaElement | null) => void;
  onTextChange: (id: string, value: string, caretAtEnd: boolean) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>, id: string) => void;
  onFocus: (id: string) => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>, id: string) => void;
  onBlur: () => void;
  onAcceptSuggestion: (id: string, text: string) => void;
}

const BlockRow = memo(function BlockRow({
  block,
  active,
  sceneNumber,
  suggestions,
  suggestionIndex,
  matches,
  currentMatch,
  registerRef,
  onTextChange,
  onKeyDown,
  onFocus,
  onPaste,
  onBlur,
  onAcceptSuggestion,
}: BlockRowProps) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const meta = ELEMENT_META[block.type];
  const listId = `suggest-${block.id}`;
  const suggesting = suggestions.length > 0;

  useLayoutEffect(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [block.text, block.type]);

  const attach = useCallback(
    (el: HTMLTextAreaElement | null) => {
      localRef.current = el;
      registerRef(block.id, el);
    },
    [block.id, registerRef],
  );

  return (
    <div className={`script-block ${active ? 'is-active' : ''}`} data-type={block.type}>
      {block.type === 'scene_heading' && sceneNumber !== null && (
        <span className="block-scene-no" aria-hidden="true">
          {sceneNumber}
        </span>
      )}
      {active && block.type !== 'scene_heading' && (
        <span className="block-type-tag" aria-hidden="true" style={{ color: meta.color }}>
          {meta.label}
        </span>
      )}
      {matches && <Highlights text={block.text} matches={matches} current={currentMatch} />}
      <textarea
        ref={attach}
        className="script-input"
        value={block.text}
        rows={1}
        wrap="soft"
        spellCheck
        autoCorrect="off"
        autoCapitalize="off"
        autoComplete="off"
        enterKeyHint="next"
        placeholder={meta.placeholder}
        aria-label={
          sceneNumber !== null ? `Scene ${sceneNumber} heading` : `${meta.label} block`
        }
        aria-autocomplete={suggesting ? 'list' : undefined}
        aria-controls={suggesting ? listId : undefined}
        aria-activedescendant={suggesting && suggestionIndex >= 0 ? `${listId}-${suggestionIndex}` : undefined}
        onChange={(e) => onTextChange(block.id, e.target.value, e.target.selectionStart === e.target.value.length)}
        onKeyDown={(e) => onKeyDown(e, block.id)}
        onFocus={() => onFocus(block.id)}
        onPaste={(e) => onPaste(e, block.id)}
        onBlur={onBlur}
      />
      {suggesting && (
        <div className="suggest-list" id={listId} role="listbox" aria-label="Suggestions">
          {suggestions.map((text, i) => (
            <div
              key={text}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === suggestionIndex}
              className={`suggest-item ${i === suggestionIndex ? 'is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onAcceptSuggestion(block.id, text)}
            >
              <span>{text}</span>
              {i === Math.max(0, suggestionIndex) && <kbd>Tab</kbd>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

export function BlockEditor({
  blocks,
  activeId,
  onActiveChange,
  onChange,
  focusRequest,
  scrollRequest,
  found,
}: BlockEditorProps) {
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const nodeRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const pendingLocal = useRef<LocalFocus | null>(null);

  const registerRef = useCallback((id: string, el: HTMLTextAreaElement | null) => {
    if (el) nodeRefs.current.set(id, el);
    else nodeRefs.current.delete(id);
  }, []);

  // Completions appear only while typing, never just from moving the caret.
  const [suggest, setSuggest] = useState<{ id: string; index: number } | null>(null);
  const suggestId = suggest?.id;
  const suggestions = useMemo(
    () => (suggestId ? suggestFor(blocks, suggestId) : NO_SUGGESTIONS),
    [blocks, suggestId],
  );
  const suggestRef = useRef({ suggest, suggestions });
  suggestRef.current = { suggest, suggestions };
  const closeSuggestions = useCallback(() => setSuggest(null), []);

  const focusLocal = (id: string, caret: Caret = 'end') => {
    pendingLocal.current = { id, caret };
  };

  // Apply focus/caret changes after React has committed the new block list.
  useLayoutEffect(() => {
    const pending = pendingLocal.current;
    if (!pending) return;
    const el = nodeRefs.current.get(pending.id);
    if (!el) return;
    pendingLocal.current = null;
    el.focus({ preventScroll: true });
    setCaret(el, pending.caret);
    const rect = el.getBoundingClientRect();
    const viewport = window.innerHeight;
    if (rect.top < 90 || rect.bottom > viewport - 120) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [blocks]);

  // External navigation (scene rail, outline, add scene).
  useEffect(() => {
    if (!focusRequest) return;
    const el = nodeRefs.current.get(focusRequest.id);
    if (!el) return;
    el.focus({ preventScroll: true });
    setCaret(el, focusRequest.caret);
    el.scrollIntoView({ block: 'center', behavior: focusRequest.instant ? 'instant' : 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.nonce]);

  // Voice dictation places blocks without stealing focus; just keep the newest
  // block in view.
  useEffect(() => {
    if (!scrollRequest) return;
    const el = nodeRefs.current.get(scrollRequest.id);
    if (!el) return;
    el.scrollIntoView(
      scrollRequest.instant ? { block: 'center', behavior: 'instant' } : { block: 'nearest', behavior: 'smooth' },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRequest?.nonce]);

  useEffect(() => {
    // Drop refs for removed blocks.
    const alive = new Set(blocks.map((b) => b.id));
    for (const id of Array.from(nodeRefs.current.keys())) {
      if (!alive.has(id)) nodeRefs.current.delete(id);
    }
  }, [blocks]);

  const matchesByBlock = useMemo(() => {
    const map = new Map<string, Match[]>();
    for (const match of found?.matches ?? []) {
      const list = map.get(match.id);
      if (list) list.push(match);
      else map.set(match.id, [match]);
    }
    return map;
  }, [found?.matches]);

  const sceneNumbers = new Map<string, number>();
  let sceneCounter = 0;
  for (const block of blocks) {
    if (block.type === 'scene_heading' && block.text.trim()) {
      sceneCounter += 1;
      sceneNumbers.set(block.id, sceneCounter);
    }
  }

  const handleTextChange = useCallback(
    (id: string, value: string, caretAtEnd: boolean) => {
      const cur = blocksRef.current;
      const block = cur.find((b) => b.id === id);
      if (!block) return;
      let type = block.type;
      let text = value;

      // On-the-fly element shortcuts, only from an empty line.
      if (block.text === '') {
        if (value.startsWith('>')) {
          type = 'transition';
          text = value.slice(1);
        } else if (/^(INT\.|EXT\.|EST\.|INT\.\/EXT\.|EXT\.\/INT\.|I\/E\.)/i.test(value)) {
          type = 'scene_heading';
        }
      }

      if (type === block.type && text === block.text) return;
      const next = cur.map((b) => (b.id === id ? { ...b, type, text } : b));
      onChange(next, 'coalesce');
      setSuggest(caretAtEnd ? { id, index: -1 } : null);
    },
    [onChange],
  );

  const acceptSuggestion = useCallback(
    (id: string, text: string) => {
      setSuggest(null);
      focusLocal(id, 'end');
      onChange(blocksRef.current.map((b) => (b.id === id ? { ...b, text } : b)), 'push');
    },
    [onChange],
  );

  const handleFocus = useCallback(
    (id: string) => {
      onActiveChange(id);
    },
    [onActiveChange],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>, id: string) => {
      const el = event.currentTarget;
      const cur = blocksRef.current;
      const index = cur.findIndex((b) => b.id === id);
      if (index < 0) return;
      const block = cur[index];

      // Let the IME finish composing on Android, macOS and Windows.
      const composing = event.nativeEvent.isComposing || event.keyCode === 229;
      const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;

      // Completion list: Tab takes the top match, arrows pick another. Enter
      // only accepts after an explicit pick, so new names are never replaced.
      const { suggest: open, suggestions: options } = suggestRef.current;
      if (open?.id === id && options.length && plain && !composing) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const step = event.key === 'ArrowDown' ? 1 : -1;
          const from = open.index < 0 && step < 0 ? 0 : open.index;
          setSuggest({ id, index: (from + step + options.length) % options.length });
          return;
        }
        if (event.key === 'Tab' || (event.key === 'Enter' && open.index >= 0)) {
          event.preventDefault();
          acceptSuggestion(id, options[Math.max(0, open.index)]);
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setSuggest(null);
          return;
        }
      }
      // Any other non-typing key (Enter, arrows, shortcuts) closes the list.
      if (open && event.key.length > 1 && event.key !== 'Backspace' && event.key !== 'Shift') setSuggest(null);

      // Let the caret flow between blocks as if the page were one document.
      if (plain && !composing && el.selectionStart === el.selectionEnd && event.key.startsWith('Arrow')) {
        const up = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
        const target = cur[index + (up ? -1 : 1)];
        const targetEl = target && nodeRefs.current.get(target.id);
        if (!targetEl) return;
        let caret: number;
        if (event.key === 'ArrowLeft') {
          if (el.selectionStart !== 0) return;
          caret = targetEl.value.length;
        } else if (event.key === 'ArrowRight') {
          if (el.selectionStart !== el.value.length) return;
          caret = 0;
        } else {
          const x = caretXAtEdge(el, up ? 'first' : 'last');
          if (x === null) return; // still inside a wrapped block
          caret = offsetNearX(targetEl, up ? 'last' : 'first', x);
        }
        event.preventDefault();
        targetEl.focus({ preventScroll: true });
        setCaret(targetEl, caret);
        targetEl.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        return;
      }

      if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
        if (composing) return;
        event.preventDefault();

        const start = el.selectionStart ?? block.text.length;
        const end = el.selectionEnd ?? start;
        const before = block.text.slice(0, start);
        const after = block.text.slice(end);
        const atEnd = after.length === 0;

        if (!atEnd) {
          // Split the block in two, exactly like a text editor would.
          const split: Block = { id: uid('b'), type: block.type, text: after };
          const next = [...cur];
          next.splice(index, 1, { ...block, text: before }, split);
          focusLocal(split.id, 'start');
          onActiveChange(split.id);
          onChange(next, 'push');
          return;
        }

        // ALL-CAPS name typed in an Action line becomes a Character cue.
        if (block.type === 'action' && looksLikeCharacterCue(before)) {
          const dialogue: Block = { id: uid('b'), type: 'dialogue', text: '' };
          const next = [...cur];
          next.splice(index, 1, { ...block, type: 'character', text: before }, dialogue);
          focusLocal(dialogue.id, 'start');
          onActiveChange(dialogue.id);
          onChange(next, 'push');
          return;
        }

        const nextType = NEXT_ON_ENTER[block.type];
        const created: Block = { id: uid('b'), type: nextType, text: '' };
        const next = [...cur];
        next.splice(index, 1, { ...block, text: before }, created);
        focusLocal(created.id, 'start');
        onActiveChange(created.id);
        onChange(next, 'push');
        return;
      }

      if (event.key === 'Tab' && !event.altKey && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        const dir = event.shiftKey ? -1 : 1;
        const currentType = ELEMENT_TYPES.indexOf(block.type);
        const nextType = ELEMENT_TYPES[(currentType + dir + ELEMENT_TYPES.length) % ELEMENT_TYPES.length];
        const next = cur.map((b) => (b.id === id ? { ...b, type: nextType } : b));
        focusLocal(id, el.selectionStart ?? 0);
        onActiveChange(id);
        onChange(next, 'push');
        return;
      }

      if (event.key === 'Backspace' && el.selectionStart === 0 && el.selectionEnd === 0) {
        if (block.text.length === 0) {
          event.preventDefault();
          if (cur.length === 1) {
            if (block.type !== 'action') {
              onChange([{ ...block, type: 'action' }], 'push');
            }
            return;
          }
          const next = cur.filter((b) => b.id !== id);
          const target = index > 0 ? next[index - 1] : next[0];
          focusLocal(target.id, index > 0 ? 'end' : 'start');
          onActiveChange(target.id);
          onChange(next, 'push');
          return;
        }

        event.preventDefault();
        // Never swallow dialogue into its character cue.
        if (block.type === 'dialogue' || block.type === 'parenthetical') {
          const next = cur.map<Block>((b) => (b.id === id ? { ...b, type: 'action' } : b));
          focusLocal(id, 0);
          onChange(next, 'push');
          return;
        }
        if (index === 0) {
          if (block.type !== 'action') {
            const next = cur.map<Block>((b) => (b.id === id ? { ...b, type: 'action' } : b));
            focusLocal(id, 0);
            onChange(next, 'push');
          }
          return;
        }
        const prev = cur[index - 1];
        const mergedText = prev.text + block.text;
        const next = [...cur];
        next.splice(index - 1, 2, { ...prev, text: mergedText });
        focusLocal(prev.id, prev.text.length);
        onActiveChange(prev.id);
        onChange(next, 'push');
      }
    },
    [acceptSuggestion, onActiveChange, onChange],
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>, id: string) => {
      const raw = event.clipboardData.getData('text/plain');
      if (!raw || !/\r?\n/.test(raw.trim())) return; // single line: native paste
      const text = raw.replace(/\r\n?/g, '\n').trim();
      if (!text) return;
      event.preventDefault();

      const el = event.currentTarget;
      const cur = blocksRef.current;
      const index = cur.findIndex((b) => b.id === id);
      if (index < 0) return;
      const block = cur[index];
      const start = el.selectionStart ?? block.text.length;
      const end = el.selectionEnd ?? start;
      const prefix = block.text.slice(0, start);
      const suffix = block.text.slice(end);

      // Pasting into dialogue keeps it as dialogue, line breaks included.
      if (block.type === 'dialogue' || block.type === 'parenthetical') {
        const merged = `${prefix}${text}${suffix}`;
        const next = cur.map((b) => (b.id === id ? { ...b, text: merged } : b));
        focusLocal(id, prefix.length + text.length);
        onChange(next, 'push');
        return;
      }

      const parsed = parseFountainBody(text.split('\n'));
      if (!parsed.length) return;

      const replacement: Block[] = [];
      if (prefix.trim()) replacement.push({ id: uid('b'), type: block.type, text: prefix });
      replacement.push(...parsed);
      let suffixBlock: Block | null = null;
      if (suffix.trim()) {
        suffixBlock = { id: uid('b'), type: block.type, text: suffix };
        replacement.push(suffixBlock);
      }

      const next = [...cur.slice(0, index), ...replacement, ...cur.slice(index + 1)];
      const lastParsed = parsed[parsed.length - 1];
      if (suffixBlock) {
        focusLocal(suffixBlock.id, 'start');
        onActiveChange(suffixBlock.id);
      } else {
        focusLocal(lastParsed.id, 'end');
        onActiveChange(lastParsed.id);
      }
      onChange(next, 'push');
    },
    [onActiveChange, onChange],
  );

  return (
    <div className="script-content" role="group" aria-label="Screenplay">
      {blocks.map((block) => (
        <BlockRow
          key={block.id}
          block={block}
          active={activeId === block.id}
          sceneNumber={sceneNumbers.get(block.id) ?? null}
          suggestions={suggestId === block.id ? suggestions : NO_SUGGESTIONS}
          suggestionIndex={suggestId === block.id ? (suggest?.index ?? -1) : -1}
          matches={matchesByBlock.get(block.id)}
          currentMatch={found?.current?.id === block.id ? found.current : null}
          registerRef={registerRef}
          onTextChange={handleTextChange}
          onKeyDown={handleKeyDown}
          onFocus={handleFocus}
          onPaste={handlePaste}
          onBlur={closeSuggestions}
          onAcceptSuggestion={acceptSuggestion}
        />
      ))}
    </div>
  );
}
