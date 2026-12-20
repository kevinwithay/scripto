import type { ReactNode } from 'react';
import { Modal } from './Modal';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmModal({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive,
  busy,
  onCancel,
  onConfirm,
}: ConfirmModalProps) {
  return (
    <Modal open={open} onClose={onCancel} className="small-modal confirm-modal" labelledBy="confirm-title" hideClose>
      <header className="modal-head">
        <div>
          <p className="eyebrow">{destructive ? 'Please confirm' : 'One moment'}</p>
          <h2 id="confirm-title">{title}</h2>
        </div>
      </header>
      <div className="confirm-body">{body}</div>
      <footer className="modal-actions">
        <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={busy}>
          {cancelLabel}
        </button>
        <button
          type="button"
          data-autofocus
          className={`btn ${destructive ? 'btn-danger' : 'btn-primary'}`}
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? 'Working…' : confirmLabel}
        </button>
      </footer>
    </Modal>
  );
}
