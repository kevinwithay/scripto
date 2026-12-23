import { CornerDownLeft, FileDown, Mic, Plus, Redo2, Search, Undo2, X } from 'lucide-react';
import { Modal } from './Modal';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
  modKey: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNewScript: () => void;
}

export function ShortcutsModal({ open, onClose, modKey, theme, onToggleTheme, onNewScript }: ShortcutsModalProps) {
  return (
    <Modal open={open} onClose={onClose} className="shortcuts-modal" labelledBy="shortcuts-heading" hideClose>
      <header className="modal-head">
        <div>
          <p className="eyebrow">Cheat sheet</p>
          <h2 id="shortcuts-heading">Write without reaching for the mouse.</h2>
        </div>
        <button type="button" className="icon-btn modal-inline-close" onClick={onClose} aria-label="Close">
          <X size={21} />
        </button>
      </header>

      <div className="shortcuts-grid">
        <section className="shortcut-group">
          <h3>Moving through the page</h3>
          <dl>
            <div>
              <dt>
                <kbd>↑</kbd> <kbd>↓</kbd>
              </dt>
              <dd>Move through the page, from one block into the next.</dd>
            </div>
            <div>
              <dt>
                <kbd>Enter</kbd>
              </dt>
              <dd>
                Next element. Character → Dialogue → Character; Scene heading → Action; Transition → Scene heading.
                In the middle of a line it simply splits the block.
              </dd>
            </div>
            <div>
              <dt>
                <kbd>Shift</kbd>
                <kbd>Enter</kbd>
              </dt>
              <dd>Line break inside the same element.</dd>
            </div>
            <div>
              <dt>
                <kbd>Tab</kbd> / <kbd>Shift</kbd>
                <kbd>Tab</kbd>
              </dt>
              <dd>
                Cycle the current block forward or backward through all eight formats. While names or locations are
                suggested, Tab fills in the highlighted one and Esc hides them.
              </dd>
            </div>
            <div>
              <dt>
                <kbd>Backspace</kbd>
              </dt>
              <dd>At the start of an empty block, remove it. At the start of a line, merge upward.</dd>
            </div>
          </dl>
        </section>

        <section className="shortcut-group">
          <h3>Formatting as you type</h3>
          <dl>
            <div>
              <dt>
                <kbd>INT.</kbd> <kbd>EXT.</kbd>
              </dt>
              <dd>Start an empty Action line with INT., EXT. or INT./EXT. and it becomes a Scene heading.</dd>
            </div>
            <div>
              <dt>
                <kbd>&gt;</kbd>
              </dt>
              <dd>Type it at the start of an empty line to make a Transition.</dd>
            </div>
            <div>
              <dt>
                <kbd>MARA</kbd>
                <kbd>
                  <CornerDownLeft size={13} />
                </kbd>
              </dt>
              <dd>
                An ALL-CAPS name in an Action line becomes a Character cue when you press Enter, with a fresh
                Dialogue block waiting underneath.
              </dd>
            </div>
            <div>
              <dt>
                <kbd>Paste</kbd>
              </dt>
              <dd>Paste multi-line text or a Fountain scene into any block. Scripto sorts it into cue, action and dialogue blocks.</dd>
            </div>
          </dl>
        </section>

        <section className="shortcut-group shortcut-group--wide">
          <h3>Around the studio</h3>
          <div className="shortcut-chips">
            <div>
              <span>
                <Undo2 size={15} /> Undo
              </span>
              <span>
                <kbd>{modKey}</kbd>
                <kbd>Z</kbd>
              </span>
            </div>
            <div>
              <span>
                <Redo2 size={15} /> Redo
              </span>
              <span>
                <kbd>{modKey}</kbd>
                <kbd>Shift</kbd>
                <kbd>Z</kbd>
              </span>
            </div>
            <div>
              <span>
                <Search size={15} /> Find and replace
              </span>
              <span>
                <kbd>{modKey}</kbd>
                <kbd>F</kbd>
              </span>
            </div>
            <div>
              <span>
                <Mic size={15} /> Voice dictation
              </span>
              <span>
                <kbd>{modKey}</kbd>
                <kbd>Shift</kbd>
                <kbd>M</kbd>
              </span>
            </div>
            <div>
              <span>
                <FileDown size={15} /> Preview &amp; export
              </span>
              <span>
                <kbd>{modKey}</kbd>
                <kbd>Shift</kbd>
                <kbd>E</kbd>
              </span>
            </div>
            <div>
              <span>
                <Plus size={15} /> New script
              </span>
              <span>
                <kbd>{modKey}</kbd>
                <kbd>N</kbd>
              </span>
            </div>
          </div>
        </section>
      </div>

      <footer className="shortcuts-foot">
        <p>
          Every change saves automatically to this device. Use <strong>Preview &amp; export</strong> to save a
          properly formatted PDF.
        </p>
        <div className="shortcuts-foot-actions">
          <button type="button" className="btn btn-ghost" onClick={onToggleTheme}>
            {theme === 'dark' ? 'Switch to daylight' : 'Switch to night desk'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onClose();
              onNewScript();
            }}
          >
            <Plus size={17} /> New script
          </button>
        </div>
      </footer>
    </Modal>
  );
}
