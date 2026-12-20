import { useEffect, useState, type FormEvent } from 'react';
import { Modal } from './Modal';

interface RenameModalProps {
  open: boolean;
  initial: string;
  onClose: () => void;
  onRename: (title: string) => void;
}

export function RenameModal({ open, initial, onClose, onRename }: RenameModalProps) {
  const [title, setTitle] = useState(initial);

  useEffect(() => {
    if (open) setTitle(initial);
  }, [open, initial]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const clean = title.trim();
    if (clean) onRename(clean);
  };

  return (
    <Modal open={open} onClose={onClose} className="small-modal" labelledBy="rename-title">
      <form onSubmit={submit}>
        <header className="modal-head">
          <div>
            <p className="eyebrow">Rename</p>
            <h2 id="rename-title">Project title</h2>
          </div>
        </header>
        <label className="field">
          <span className="field-label sr-only">Title</span>
          <input
            data-autofocus
            className="text-input title-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            autoComplete="off"
          />
        </label>
        <footer className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!title.trim()}>
            Save name
          </button>
        </footer>
      </form>
    </Modal>
  );
}
