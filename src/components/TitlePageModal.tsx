import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { Project, TitlePageData } from '../types';
import { Modal } from './Modal';
import { PaperPage } from './PaperPage';
import { buildTitlePage } from '../lib/pagination';

interface TitlePageModalProps {
  open: boolean;
  project: Project;
  onClose: () => void;
  onSave: (patch: {
    title: string;
    logline: string;
    titlePage: TitlePageData;
    includeTitlePage: boolean;
  }) => void;
}

export function TitlePageModal({ open, project, onClose, onSave }: TitlePageModalProps) {
  const [title, setTitle] = useState(project.title);
  const [logline, setLogline] = useState(project.logline);
  const [titlePage, setTitlePage] = useState<TitlePageData>(project.titlePage);
  const [includeTitlePage, setIncludeTitlePage] = useState(project.includeTitlePage);

  useEffect(() => {
    if (!open) return;
    setTitle(project.title);
    setLogline(project.logline);
    setTitlePage(project.titlePage);
    setIncludeTitlePage(project.includeTitlePage);
  }, [open, project]);

  const previewLines = useMemo(
    () => buildTitlePage({ title: title.trim() || 'Untitled screenplay', titlePage }),
    [title, titlePage],
  );

  const setField = (field: keyof TitlePageData, value: string) => {
    setTitlePage((current) => ({ ...current, [field]: value }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave({
      title: title.trim() || 'Untitled screenplay',
      logline: logline.replace(/\s+/g, ' ').trim(),
      titlePage: {
        author: titlePage.author.trim(),
        credit: titlePage.credit.trim(),
        basedOn: titlePage.basedOn.trim(),
        draftDate: titlePage.draftDate.trim(),
        contact: titlePage.contact.replace(/\r\n?/g, '\n').trim(),
      },
      includeTitlePage,
    });
  };

  return (
    <Modal open={open} onClose={onClose} className="title-modal" labelledBy="title-page-heading" hideClose>
      <form onSubmit={submit} className="title-modal-form">
        <header className="modal-head title-modal-head">
          <div>
            <p className="eyebrow">Front matter</p>
            <h2 id="title-page-heading">Title page</h2>
            <p className="modal-sub">
              This is the first page of your PDF. Leave anything blank and it simply won’t appear.
            </p>
          </div>
          <button type="button" className="icon-btn modal-inline-close" onClick={onClose} aria-label="Close">
            <X size={21} />
          </button>
        </header>

        <div className="title-modal-body">
          <div className="title-form">
            <label className="field">
              <span className="field-label">Title</span>
              <input
                data-autofocus
                className="text-input title-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Untitled screenplay"
                maxLength={120}
                autoComplete="off"
              />
            </label>

            <label className="field">
              <span className="field-label">
                Logline <span className="field-optional">shown in your library</span>
              </span>
              <textarea
                className="text-input text-area"
                value={logline}
                onChange={(e) => setLogline(e.target.value)}
                rows={2}
                placeholder="One or two sentences that capture the story."
              />
            </label>

            <div className="field-row">
              <label className="field">
                <span className="field-label">Author</span>
                <input
                  className="text-input"
                  value={titlePage.author}
                  onChange={(e) => setField('author', e.target.value)}
                  placeholder="Your name"
                  autoComplete="off"
                />
              </label>
              <label className="field">
                <span className="field-label">Credit line</span>
                <input
                  className="text-input"
                  value={titlePage.credit}
                  onChange={(e) => setField('credit', e.target.value)}
                  placeholder="Written by"
                  autoComplete="off"
                />
              </label>
            </div>

            <div className="field-row">
              <label className="field">
                <span className="field-label">Based on</span>
                <input
                  className="text-input"
                  value={titlePage.basedOn}
                  onChange={(e) => setField('basedOn', e.target.value)}
                  placeholder="Optional source material"
                  autoComplete="off"
                />
              </label>
              <label className="field">
                <span className="field-label">Draft / date</span>
                <input
                  className="text-input"
                  value={titlePage.draftDate}
                  onChange={(e) => setField('draftDate', e.target.value)}
                  placeholder="First draft · December 2026"
                  autoComplete="off"
                />
              </label>
            </div>

            <label className="field">
              <span className="field-label">Contact</span>
              <textarea
                className="text-input text-area"
                value={titlePage.contact}
                onChange={(e) => setField('contact', e.target.value)}
                rows={3}
                placeholder={'Name\nemail@example.com\nPhone'}
              />
            </label>

            <label className="check-row">
              <input
                type="checkbox"
                checked={includeTitlePage}
                onChange={(e) => setIncludeTitlePage(e.target.checked)}
              />
              <span>
                <strong>Include title page in PDF</strong>
                <small>Uncheck to start the PDF on page one of the script.</small>
              </span>
            </label>
          </div>

          <aside className="title-preview-pane" aria-label="Title page preview">
            <div className="preview-pane-head">
              <span className="preview-label">Live preview</span>
              <span className="preview-tag">US Letter · 8.5 × 11 in</span>
            </div>
            <div className={`title-preview-sheet ${includeTitlePage ? '' : 'is-muted'}`}>
              <PaperPage lines={previewLines} label="Title page preview" />
            </div>
            <p className="preview-note">
              {includeTitlePage
                ? 'This page will appear before page 1 of your script.'
                : 'The title page is currently excluded from PDF exports.'}
            </p>
          </aside>
        </div>

        <footer className="modal-actions title-modal-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Save title page
          </button>
        </footer>
      </form>
    </Modal>
  );
}
