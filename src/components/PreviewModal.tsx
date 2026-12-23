import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  FileDown,
  FileText,
  LoaderCircle,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { Project } from '../types';
import { Modal } from './Modal';
import { PaperPage } from './PaperPage';
import { buildTitlePage, paginateScript } from '../lib/pagination';
import {
  chooseSavePath,
  exportPdf,
  isTauri,
  writeTextFile,
} from '../lib/backend';
import { exportFountain } from '../lib/fountain';
import { safeFileName, serializeProject } from '../lib/screenplay';

interface PreviewModalProps {
  open: boolean;
  project: Project;
  onClose: () => void;
  onUpdateIncludeTitle: (include: boolean) => void;
  onToast: (message: string, tone?: 'default' | 'error') => void;
}

type BusyKind = 'pdf' | 'fountain' | 'backup' | null;

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/** Android hands back a content:// URI instead of a readable path. */
function displayName(path: string, fallback: string): string {
  if (path.startsWith('content://') || path.startsWith('file://')) return fallback;
  return baseName(path);
}

function errorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return 'Something went wrong.';
}

export function PreviewModal({
  open,
  project,
  onClose,
  onUpdateIncludeTitle,
  onToast,
}: PreviewModalProps) {
  const [busy, setBusy] = useState<BusyKind>(null);
  const [saved, setSaved] = useState<{ label: string; name: string } | null>(null);

  useEffect(() => {
    if (!open) {
      setBusy(null);
      setSaved(null);
    }
  }, [open]);

  const layout = useMemo(() => paginateScript(project.blocks), [project.blocks]);
  const titleLines = useMemo(
    () => buildTitlePage({ title: project.title, titlePage: project.titlePage }),
    [project.title, project.titlePage],
  );
  const includeTitle = project.includeTitlePage;
  const pdfPageCount = layout.pageCount + (includeTitle && titleLines.length ? 1 : 0);
  const pages = useMemo(() => {
    const list: { lines: typeof titleLines; label: string; kind: 'title' | 'script' }[] = [];
    if (includeTitle && titleLines.length) list.push({ lines: titleLines, label: 'Title page', kind: 'title' });
    layout.pages.forEach((lines, idx) => list.push({ lines, label: `Page ${idx + 1}`, kind: 'script' }));
    return list;
  }, [includeTitle, layout.pages, titleLines]);

  const savePdf = async () => {
    if (busy) return;
    if (!isTauri()) {
      onToast('Choose “Save as PDF” in the print dialog.');
      window.print();
      return;
    }
    try {
      setBusy('pdf');
      const suggested = safeFileName(project.title, 'pdf');
      const path = await chooseSavePath(suggested, 'PDF document', 'pdf');
      if (!path) return;
      const result = await exportPdf(path, project, includeTitle);
      const name = displayName(result.path, suggested);
      setSaved({ label: `PDF saved · ${result.pages} page${result.pages === 1 ? '' : 's'}`, name });
      if (result.missing) {
        const shown = Array.from(result.missing).slice(0, 8).join(' ');
        onToast(`PDF saved, but no font on this device has: ${shown}. They print as “?”.`, 'error');
      } else {
        onToast(`PDF saved: ${name}`);
      }
    } catch (error) {
      onToast(`Could not save the PDF. ${errorText(error)}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveFountain = async () => {
    if (busy) return;
    try {
      setBusy('fountain');
      const suggested = safeFileName(project.title, 'fountain');
      const path = await chooseSavePath(suggested, 'Fountain screenplay', 'fountain');
      if (!path) return;
      await writeTextFile(path, exportFountain(project));
      const name = displayName(path, suggested);
      setSaved({ label: 'Fountain file exported', name });
      onToast(`Exported: ${name}`);
    } catch (error) {
      onToast(`Could not export Fountain. ${errorText(error)}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveBackup = async () => {
    if (busy) return;
    try {
      setBusy('backup');
      const suggested = safeFileName(project.title, 'scripto');
      const path = await chooseSavePath(suggested, 'Scripto project backup', 'scripto');
      if (!path) return;
      await writeTextFile(path, serializeProject(project));
      const name = displayName(path, suggested);
      setSaved({ label: 'Project backup saved', name });
      onToast(`Backup saved: ${name}`);
    } catch (error) {
      onToast(`Could not save the backup. ${errorText(error)}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal open={open} onClose={onClose} className="preview-modal" labelledBy="preview-heading" hideClose>
      <header className="preview-head">
        <div className="preview-head-copy">
          <span className="preview-head-icon" aria-hidden="true">
            <FileText size={19} />
          </span>
          <div>
            <h2 id="preview-heading">Preview &amp; export</h2>
            <p>{project.title}</p>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close preview">
          <X size={21} />
        </button>
      </header>

      <div className="preview-body">
        <div className="preview-pages-scroll" tabIndex={0} aria-label="Script preview">
          <div className="preview-pages">
            {pages.map((page, idx) => (
              <div className="preview-page-block" key={`${page.kind}-${idx}`}>
                <PaperPage lines={page.lines} label={page.label} />
                <span className="preview-caption">{page.label}</span>
              </div>
            ))}
          </div>
        </div>

        <aside className="export-panel" aria-label="Export options">
          <div className="export-panel-top">
            <p className="eyebrow">Final draft</p>
            <h3>Take it with you.</h3>
            <p className="export-intro">
              Your script is laid out in standard screenplay format, ready to read, print or share.
            </p>

            <dl className="export-facts">
              <div>
                <dt>Pages</dt>
                <dd>{pdfPageCount}</dd>
              </div>
              <div>
                <dt>Words</dt>
                <dd>{layout.wordCount.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Paper</dt>
                <dd>US Letter</dd>
              </div>
              <div>
                <dt>Typeface</dt>
                <dd>Courier 12</dd>
              </div>
            </dl>

            <label className="check-row export-toggle">
              <input
                type="checkbox"
                checked={includeTitle}
                onChange={(e) => onUpdateIncludeTitle(e.target.checked)}
              />
              <span>
                <strong>Include title page</strong>
                <small>{includeTitle ? `Counts as page 1 of ${pdfPageCount}` : 'PDF starts on script page 1'}</small>
              </span>
            </label>

            <div className="export-buttons">
              <button type="button" className="btn btn-primary btn-export" onClick={savePdf} disabled={!!busy}>
                {busy === 'pdf' ? <LoaderCircle size={18} className="spin" /> : <FileDown size={18} />}
                {busy === 'pdf' ? 'Building your PDF…' : 'Save as PDF'}
              </button>
              <button type="button" className="btn btn-secondary btn-export" onClick={saveFountain} disabled={!!busy}>
                {busy === 'fountain' ? <LoaderCircle size={18} className="spin" /> : <FileText size={18} />}
                Export Fountain
              </button>
              <button type="button" className="btn btn-quiet btn-export btn-backup" onClick={saveBackup} disabled={!!busy}>
                {busy === 'backup' ? <LoaderCircle size={18} className="spin" /> : <Download size={18} />}
                Save project backup
              </button>
            </div>

            {saved && (
              <div className="export-success" role="status">
                <span className="export-success-icon">
                  <Check size={15} strokeWidth={2.6} />
                </span>
                <span>
                  <strong>{saved.label}</strong>
                  <small>{saved.name}</small>
                </span>
              </div>
            )}
          </div>

          <p className="export-privacy">
            <ShieldCheck size={16} /> Files are written straight to your device. Nothing is uploaded.
          </p>
        </aside>
      </div>
    </Modal>
  );
}
