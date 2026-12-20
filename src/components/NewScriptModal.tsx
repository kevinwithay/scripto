import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Clapperboard, FileText, Film, Plus, Theater, Tv } from 'lucide-react';
import { Modal } from './Modal';
import { ACCENTS, TEMPLATES, getTemplate } from '../data/templates';

interface NewScriptModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (input: { title: string; template: string; accent: string }) => void;
}

const TEMPLATE_ICONS: Record<string, typeof Film> = {
  feature: Clapperboard,
  short: Film,
  tv: Tv,
  stage: Theater,
  blank: FileText,
};

export function NewScriptModal({ open, onClose, onCreate }: NewScriptModalProps) {
  const [title, setTitle] = useState('');
  const [templateId, setTemplateId] = useState('feature');
  const [accent, setAccent] = useState(getTemplate('feature').accent);

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setTemplateId('feature');
    setAccent(getTemplate('feature').accent);
  }, [open]);

  const chooseTemplate = (id: string) => {
    setTemplateId(id);
    setAccent(getTemplate(id).accent);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onCreate({ title: title.trim() || 'Untitled screenplay', template: templateId, accent });
  };

  return (
    <Modal open={open} onClose={onClose} className="new-script-modal" labelledBy="new-script-title" hideClose>
      <form onSubmit={submit}>
        <header className="modal-head">
          <div>
            <p className="eyebrow">New script</p>
            <h2 id="new-script-title">What are we writing?</h2>
          </div>
          <button type="button" className="icon-btn modal-inline-close" onClick={onClose} aria-label="Close">
            <Plus size={22} style={{ transform: 'rotate(45deg)' }} />
          </button>
        </header>

        <label className="field">
          <span className="field-label">Working title</span>
          <input
            data-autofocus
            className="text-input title-input"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Untitled screenplay"
            maxLength={120}
            autoComplete="off"
          />
        </label>

        <fieldset className="field">
          <legend className="field-label">Format</legend>
          <div className="template-grid" role="radiogroup" aria-label="Script format">
            {TEMPLATES.map((tpl) => {
              const Icon = TEMPLATE_ICONS[tpl.id] ?? FileText;
              const selected = templateId === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`template-option ${selected ? 'is-selected' : ''}`}
                  style={{ ['--tpl-accent' as string]: tpl.accent }}
                  onClick={() => chooseTemplate(tpl.id)}
                >
                  <span className="template-icon">
                    <Icon size={18} strokeWidth={1.8} />
                  </span>
                  <span className="template-copy">
                    <strong>{tpl.name}</strong>
                    <span>{tpl.blurb}</span>
                  </span>
                  <span className="template-length">{tpl.length}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="field accent-field">
          <legend className="field-label">Cover colour</legend>
          <div className="accent-row">
            {ACCENTS.map((a) => (
              <button
                key={a.value}
                type="button"
                className={`accent-swatch ${accent.toLowerCase() === a.value.toLowerCase() ? 'is-selected' : ''}`}
                style={{ ['--swatch' as string]: a.value }}
                onClick={() => setAccent(a.value)}
                aria-label={a.name}
                aria-pressed={accent.toLowerCase() === a.value.toLowerCase()}
                title={a.name}
              />
            ))}
          </div>
        </fieldset>

        <footer className="modal-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Start writing <ArrowRight size={17} />
          </button>
        </footer>
      </form>
    </Modal>
  );
}
