import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import type { Block } from '../types';
import { findMatches, replaceMatches, type Match } from '../lib/find';

export interface FoundText {
  matches: Match[];
  current: Match | null;
}

interface FindBarProps {
  blocks: Block[];
  initialQuery: string;
  onFound: (found: FoundText | null) => void;
  onReplace: (next: Block[]) => void;
  /** Close and put the caret at the current match, if any. */
  onClose: (at: Match | null) => void;
}

export function FindBar({ blocks, initialQuery, onFound, onReplace, onClose }: FindBarProps) {
  const [query, setQuery] = useState(initialQuery);
  const [replacement, setReplacement] = useState('');
  const [wholeWord, setWholeWord] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(
    () => findMatches(blocks, query, { matchCase, wholeWord }),
    [blocks, query, matchCase, wholeWord],
  );
  const at = matches.length ? Math.min(index, matches.length - 1) : -1;
  const current = matches[at] ?? null;

  useEffect(() => inputRef.current?.select(), []);

  useEffect(() => {
    onFound({ matches, current });
  }, [matches, current, onFound]);
  useEffect(() => () => onFound(null), [onFound]);

  // Bring the match into view after the highlight has been drawn.
  useEffect(() => {
    if (!current) return;
    const frame = requestAnimationFrame(() =>
      document.querySelector('.script-mirror mark.is-current')?.scrollIntoView({ block: 'center', behavior: 'instant' }),
    );
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.start, query]);

  const step = (by: number) => {
    if (matches.length) setIndex((at + by + matches.length) % matches.length);
  };

  const replaceOne = () => {
    if (!current) return;
    const next = replaceMatches(blocks, [current], replacement);
    // Continue after the new text, even when it contains the search words.
    const text = next.find((b) => b.id === current.id)?.text ?? '';
    const before = blocks.find((b) => b.id === current.id)?.text ?? '';
    const resumeAt = current.end + text.length - before.length;
    const order = new Map(next.map((b, i) => [b.id, i]));
    const following = findMatches(next, query, { matchCase, wholeWord }).findIndex(
      (m) =>
        order.get(m.id)! > order.get(current.id)! || (m.id === current.id && m.start >= resumeAt),
    );
    setIndex(Math.max(0, following));
    onReplace(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose(current);
    }
  };

  return (
    <div className="find-bar" role="search" aria-label="Find and replace" onKeyDown={onKeyDown}>
      <div className="find-row">
        <input
          ref={inputRef}
          autoFocus
          value={query}
          placeholder="Find in script"
          aria-label="Find in script"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          }}
        />
        <span className="find-count" role="status">
          {query ? (matches.length ? `${at + 1} of ${matches.length}` : 'No matches') : ''}
        </span>
        <button type="button" className="icon-btn toolbar-icon" onClick={() => step(-1)} disabled={!matches.length} aria-label="Previous match">
          <ArrowUp size={16} />
        </button>
        <button type="button" className="icon-btn toolbar-icon" onClick={() => step(1)} disabled={!matches.length} aria-label="Next match">
          <ArrowDown size={16} />
        </button>
        <button type="button" className="icon-btn toolbar-icon" onClick={() => onClose(current)} aria-label="Close find">
          <X size={16} />
        </button>
      </div>
      <div className="find-row">
        <input
          value={replacement}
          placeholder="Replace with"
          aria-label="Replace with"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setReplacement(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            replaceOne();
          }}
        />
        <button type="button" className="btn btn-secondary btn-sm" onClick={replaceOne} disabled={!current}>
          Replace
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => onReplace(replaceMatches(blocks, matches, replacement))}
          disabled={!matches.length}
        >
          Replace all
        </button>
      </div>
      <div className="find-row find-options">
        <label>
          <input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /> Whole words
        </label>
        <label>
          <input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Match case
        </label>
      </div>
    </div>
  );
}
