import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CircleHelp,
  Clock,
  Cloud,
  Copy,
  FileDown,
  FileText,
  FileUp,
  Film,
  MoreHorizontal,
  Moon,
  Pencil,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { Project, Theme } from '../types';
import { getTemplate } from '../data/templates';
import { formatPages, relativeTime } from '../lib/screenplay';
import { paginateScript } from '../lib/pagination';
import { Brand } from '../components/Brand';
import { RenameModal } from '../components/RenameModal';
import { ConfirmModal } from '../components/ConfirmModal';
import type { SettingsSection } from '../components/SettingsModal';

export type LibrarySort = 'recent' | 'title' | 'pages';

interface LibraryViewProps {
  projects: Project[];
  loading: boolean;
  dataDir?: string;
  theme: Theme;
  modKey: string;
  onOpen: (id: string) => void;
  onNew: () => void;
  onImport: () => void;
  onRename: (id: string, title: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onExportFountain: (project: Project) => void;
  onRestoreSample: () => void;
  onToggleTheme: () => void;
  onShowHelp: () => void;
  onOpenSettings: (section?: SettingsSection) => void;
}

interface ProjectStats {
  pages: number;
  scenes: number;
  words: number;
}

function EmptyArt() {
  return (
    <div className="empty-art" aria-hidden="true">
      <div className="empty-sheet empty-sheet--back" />
      <div className="empty-sheet empty-sheet--mid" />
      <div className="empty-sheet empty-sheet--front">
        <span className="empty-sheet-kicker">INT. NEW STORY - DAY</span>
        <span className="empty-sheet-line empty-sheet-line--long" />
        <span className="empty-sheet-line" />
        <span className="empty-sheet-line empty-sheet-line--short" />
        <span className="empty-sheet-caret" />
      </div>
    </div>
  );
}

export function LibraryView({
  projects,
  loading,
  dataDir,
  theme,
  modKey,
  onOpen,
  onNew,
  onImport,
  onRename,
  onDuplicate,
  onDelete,
  onExportFountain,
  onRestoreSample,
  onToggleTheme,
  onShowHelp,
  onOpenSettings,
}: LibraryViewProps) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<LibrarySort>('recent');
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<Project | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const cloudOn = Boolean(dataDir && dataDir.toLowerCase().startsWith('cloud sync'));
  const offlineCopy = cloudOn && Boolean(dataDir?.includes('offline'));
  const browserOnly = dataDir === 'Saved in this browser';

  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menuFor]);

  const statsById = useMemo(() => {
    const map = new Map<string, ProjectStats>();
    for (const project of projects) {
      const layout = paginateScript(project.blocks);
      map.set(project.id, { pages: layout.pageCount, scenes: layout.sceneCount, words: layout.wordCount });
    }
    return map;
  }, [projects]);

  const recent = useMemo(
    () => [...projects].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)),
    [projects],
  );

  const ordered = useMemo(() => {
    const list = [...projects];
    if (sort === 'title') list.sort((a, b) => a.title.localeCompare(b.title));
    else if (sort === 'pages') {
      list.sort((a, b) => (statsById.get(b.id)?.pages ?? 0) - (statsById.get(a.id)?.pages ?? 0));
    } else list.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
    return list;
  }, [projects, sort, statsById]);

  const trimmedQuery = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!trimmedQuery) return ordered;
    return ordered.filter((p) => {
      const template = getTemplate(p.template).name.toLowerCase();
      return (
        p.title.toLowerCase().includes(trimmedQuery) ||
        p.logline.toLowerCase().includes(trimmedQuery) ||
        p.titlePage.author.toLowerCase().includes(trimmedQuery) ||
        template.includes(trimmedQuery)
      );
    });
  }, [ordered, trimmedQuery]);

  const latest = recent[0] ?? null;
  const stats = (id: string): ProjectStats => statsById.get(id) ?? { pages: 0, scenes: 0, words: 0 };

  const handleDelete = () => {
    if (!deleteTarget) return;
    onDelete(deleteTarget.id);
    setDeleteTarget(null);
  };

  return (
    <div className="library">
      <aside className="sidebar">
        <Brand size={36} className="sidebar-brand" />

        <button type="button" className="btn btn-primary sidebar-new" onClick={onNew}>
          <Plus size={18} strokeWidth={2.4} />
          <span>New script</span>
          <kbd>{modKey}N</kbd>
        </button>

        <div className="sidebar-section">
          <p className="sidebar-label">On your desk</p>
          {recent.length === 0 ? (
            <p className="sidebar-empty">Nothing yet. Your first script will show up here.</p>
          ) : (
            <ul className="sidebar-list">
              {recent.slice(0, 5).map((project) => {
                const s = stats(project.id);
                return (
                  <li key={project.id}>
                    <button type="button" className="sidebar-project" onClick={() => onOpen(project.id)}>
                      <span className="sidebar-project-dot" style={{ background: project.accent }} />
                      <span className="sidebar-project-copy">
                        <span className="sidebar-project-title">{project.title}</span>
                        <span className="sidebar-project-meta">
                          {getTemplate(project.template).name} · {formatPages(s.pages)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="sidebar-foot">
          <button type="button" className="side-action" onClick={onImport}>
            <FileUp size={17} /> Import a script
          </button>
          <button type="button" className="side-action" onClick={() => onOpenSettings('sync')}>
            <Cloud size={17} /> Cloud sync
          </button>
          <button type="button" className="side-action" onClick={() => onOpenSettings()}>
            <Settings size={17} /> Voice, AI &amp; updates
          </button>
          <button type="button" className="side-action" onClick={onToggleTheme}>
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            {theme === 'dark' ? 'Daylight' : 'Night desk'}
          </button>
          <button type="button" className="side-action" onClick={onShowHelp}>
            <CircleHelp size={17} /> Shortcuts
          </button>
          <div className="sidebar-meta" title={dataDir || undefined}>
            <span className="status-dot" />
            {dataDir && dataDir.toLowerCase().startsWith('cloud sync')
              ? dataDir.includes('offline')
                ? 'Cloud sync · offline copy'
                : 'Synced to your cloud'
              : dataDir === 'Saved in this browser'
                ? 'Stored in this browser'
                : 'Stored on this device'}
          </div>
        </div>
      </aside>

      <main className="library-main">
        <header className="mobile-topbar">
          <Brand size={30} />
          <div className="mobile-topbar-actions">
            <button type="button" className="icon-btn" onClick={onImport} aria-label="Import a script">
              <FileUp size={19} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to daylight' : 'Switch to night desk'}
            >
              {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <button type="button" className="icon-btn" onClick={onShowHelp} aria-label="Keyboard shortcuts">
              <CircleHelp size={19} />
            </button>
            <button type="button" className="icon-btn" onClick={() => onOpenSettings()} aria-label="Settings">
              <Settings size={19} />
            </button>
            <button type="button" className="btn btn-primary mobile-new" onClick={onNew} aria-label="New script">
              <Plus size={20} strokeWidth={2.5} />
            </button>
          </div>
        </header>

        <div className="library-inner">
          <header className="library-head">
            <div className="library-heading">
              <p className="eyebrow">Library</p>
              <h1>Your scripts</h1>
              <p className="library-sub">
                {cloudOn
                  ? offlineCopy
                    ? 'Cloud sync is offline right now. Keep writing — changes are kept here and pushed when you reconnect.'
                    : 'Every change autosaves to your private cloud workspace. Continue on any browser or in the Scripto app.'
                  : browserOnly
                    ? 'Every draft stays in this browser. Turn on cloud sync to continue on your other devices.'
                    : 'Every draft stays on this device. Pick up where you left off, or start something new.'}
              </p>
              {!cloudOn && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm library-sync-cta"
                  onClick={() => onOpenSettings('sync')}
                  data-testid="library-sync-cta"
                >
                  <Cloud size={15} /> Turn on cloud sync
                </button>
              )}
            </div>
            {projects.length > 0 && (
              <div className="library-tools">
                <label className="search-box">
                  <Search size={17} aria-hidden="true" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search scripts"
                    aria-label="Search scripts"
                    spellCheck={false}
                  />
                  {query && (
                    <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="Clear search">
                      <X size={15} />
                    </button>
                  )}
                </label>
                <label className="sort-box">
                  <span className="sr-only">Sort scripts</span>
                  <select value={sort} onChange={(e) => setSort(e.target.value as LibrarySort)}>
                    <option value="recent">Last edited</option>
                    <option value="title">Title A–Z</option>
                    <option value="pages">Most pages</option>
                  </select>
                </label>
              </div>
            )}
          </header>

          {loading ? (
            <div className="library-loading" aria-live="polite">
              <span className="spinner" /> Opening your library…
            </div>
          ) : projects.length === 0 ? (
            <section className="empty-library">
              <EmptyArt />
              <p className="eyebrow">A blank page, wide open</p>
              <h2>Start with a first scene.</h2>
              <p className="empty-copy">
                Scripto handles the margins, capitals and cue spacing so you can stay with the story. Type, rearrange,
                and save a properly formatted PDF whenever you are ready.
              </p>
              <div className="empty-actions">
                <button type="button" className="btn btn-primary btn-lg" onClick={onNew}>
                  <Plus size={19} /> New script
                </button>
                <button type="button" className="btn btn-ghost btn-lg" onClick={onRestoreSample}>
                  <FileText size={18} /> Open the sample script
                </button>
              </div>
              <p className="empty-hint">Feature, short film, TV pilot, stage play or a blank page. No account needed.</p>
            </section>
          ) : (
            <>
              {latest && !trimmedQuery && (
                <ContinueCard
                  project={latest}
                  stats={stats(latest.id)}
                  onOpen={() => onOpen(latest.id)}
                />
              )}

              <section className="all-scripts" aria-labelledby="all-scripts-title">
                <div className="section-head">
                  <div className="section-heading">
                    <h2 id="all-scripts-title">{trimmedQuery ? 'Search results' : 'All scripts'}</h2>
                    <span className="count-pill">{filtered.length}</span>
                  </div>
                  {!trimmedQuery && projects.length > 1 && <span className="section-note">Sorted by {sortLabel(sort)}</span>}
                </div>

                {filtered.length === 0 ? (
                  <div className="no-results">
                    <span className="no-results-icon">
                      <Search size={22} />
                    </span>
                    <h3>No scripts match “{query.trim()}”.</h3>
                    <p>Try another title, character, or format.</p>
                    <button type="button" className="btn btn-ghost" onClick={() => setQuery('')}>
                      Clear search
                    </button>
                  </div>
                ) : (
                  <div className="project-grid">
                    {filtered.map((project) => (
                      <ProjectCard
                        key={project.id}
                        project={project}
                        stats={stats(project.id)}
                        menuOpen={menuFor === project.id}
                        onOpen={() => onOpen(project.id)}
                        onToggleMenu={() => setMenuFor((cur) => (cur === project.id ? null : project.id))}
                        onRename={() => {
                          setMenuFor(null);
                          setRenameTarget(project);
                        }}
                        onDuplicate={() => {
                          setMenuFor(null);
                          onDuplicate(project.id);
                        }}
                        onExport={() => {
                          setMenuFor(null);
                          onExportFountain(project);
                        }}
                        onDelete={() => {
                          setMenuFor(null);
                          setDeleteTarget(project);
                        }}
                      />
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </main>

      <RenameModal
        open={!!renameTarget}
        initial={renameTarget?.title ?? ''}
        onClose={() => setRenameTarget(null)}
        onRename={(title) => {
          if (renameTarget) onRename(renameTarget.id, title);
          setRenameTarget(null);
        }}
      />

      <ConfirmModal
        open={!!deleteTarget}
        title="Delete this script?"
        body={
          <>
            <strong>{deleteTarget?.title}</strong> and its title page, scenes and notes will be removed from this device.
            This can’t be undone.
          </>
        }
        confirmLabel="Delete script"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}

function sortLabel(sort: LibrarySort): string {
  if (sort === 'title') return 'title';
  if (sort === 'pages') return 'page count';
  return 'last edited';
}

interface ContinueCardProps {
  project: Project;
  stats: ProjectStats;
  onOpen: () => void;
}

function ContinueCard({ project, stats, onOpen }: ContinueCardProps) {
  const template = getTemplate(project.template);
  const excerpt = useMemo(() => {
    const picked: typeof project.blocks = [];
    for (const block of project.blocks) {
      if (block.text.trim()) picked.push(block);
      if (picked.length >= 8) break;
    }
    return picked;
  }, [project.blocks]);

  const authorLine = [project.titlePage.credit, project.titlePage.author].filter(Boolean).join(' ');

  return (
    <article
      className="continue-card"
      style={{ ['--card-accent' as string]: project.accent }}
      role="button"
      tabIndex={0}
      aria-label={`Continue writing ${project.title}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <div className="continue-copy">
        <span className="continue-kicker">
          <span className="pulse-dot" aria-hidden="true" /> Continue writing
        </span>
        <h2>{project.title}</h2>
        <p className="continue-logline">
          {project.logline.trim()
            ? project.logline
            : 'No logline yet. Add one from Title page so future you remembers the pitch.'}
        </p>
        <div className="continue-meta">
          <span>{template.name}</span>
          <span>{formatPages(stats.pages)}</span>
          <span>
            {stats.scenes} {stats.scenes === 1 ? 'scene' : 'scenes'}
          </span>
          <span>Edited {relativeTime(project.updatedAt)}</span>
        </div>
        <span className="btn btn-primary continue-cta">
          Open script <ArrowRight size={17} />
        </span>
      </div>

      <div className="continue-art" aria-hidden="true">
        <div className="hero-sheet hero-sheet--back" />
        <div className="hero-sheet hero-sheet--mid" />
        <div className="hero-sheet hero-sheet--front">
          <div className="hero-sheet-head">
            <span className="hero-sheet-title">{project.title}</span>
            {authorLine && <span className="hero-sheet-credit">{authorLine}</span>}
          </div>
          <div className="hero-sheet-body">
            {excerpt.length === 0 ? (
              <p className="hero-sheet-empty">INT. A NEW STORY - DAY</p>
            ) : (
              excerpt.map((block) => (
                <p key={block.id} className="hero-script-line" data-type={block.type}>
                  {block.text.replace(/\s+/g, ' ').trim()}
                </p>
              ))
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

interface ProjectCardProps {
  project: Project;
  stats: ProjectStats;
  menuOpen: boolean;
  onOpen: () => void;
  onToggleMenu: () => void;
  onRename: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onDelete: () => void;
}

function ProjectCard({
  project,
  stats,
  menuOpen,
  onOpen,
  onToggleMenu,
  onRename,
  onDuplicate,
  onExport,
  onDelete,
}: ProjectCardProps) {
  const template = getTemplate(project.template);
  const initial = (project.title.trim()[0] || 'S').toUpperCase();

  return (
    <article
      className="project-card"
      style={{ ['--card-accent' as string]: project.accent }}
      onClick={onOpen}
    >
      <div className="card-art">
        <span className="card-template">
          <Film size={14} /> {template.name}
        </span>
        <span className="card-monogram" aria-hidden="true">
          {initial}
        </span>
        <span className="card-stats">
          {formatPages(stats.pages)} <i /> {stats.scenes} {stats.scenes === 1 ? 'scene' : 'scenes'}
        </span>
        <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={`icon-btn card-menu-btn ${menuOpen ? 'is-open' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleMenu();
            }}
            aria-label={`More options for ${project.title}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <MoreHorizontal size={19} />
          </button>
          {menuOpen && (
            <div className="project-menu" role="menu" onPointerDown={(e) => e.stopPropagation()}>
              <button type="button" role="menuitem" onClick={onRename}>
                <Pencil size={15} /> Rename
              </button>
              <button type="button" role="menuitem" onClick={onDuplicate}>
                <Copy size={15} /> Duplicate
              </button>
              <button type="button" role="menuitem" onClick={onExport}>
                <FileDown size={15} /> Export Fountain
              </button>
              <div className="menu-sep" />
              <button type="button" role="menuitem" className="danger" onClick={onDelete}>
                <Trash2 size={15} /> Delete
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="card-body">
        <button
          type="button"
          className="project-title-btn"
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
        >
          {project.title}
        </button>
        <p className={`card-logline ${project.logline.trim() ? '' : 'is-empty'}`}>
          {project.logline.trim() || 'No logline yet.'}
        </p>
        <div className="card-foot">
          <span className="card-edited">
            <Clock size={13} /> {relativeTime(project.updatedAt)}
          </span>
          <span className="card-open-hint">
            Open <ArrowUpRight size={15} />
          </span>
        </div>
      </div>
    </article>
  );
}
