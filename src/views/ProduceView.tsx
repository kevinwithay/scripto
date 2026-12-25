import { useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  CircleAlert,
  ClipboardList,
  FileText,
  LoaderCircle,
  Sparkles,
} from 'lucide-react';
import {
  PRODUCER_CATEGORIES,
  type AppSettings,
  type CallSheetInfo,
  type ProductionData,
  type ProductionItem,
  type Project,
  type ShootingDay,
} from '../types';
import { safeFileName, type ScriptAnalysis } from '../lib/screenplay';
import type { SettingsSection } from '../components/SettingsModal';
import { aiProducerSheet, chooseSavePath, isTauri, writeTextFile } from '../lib/backend';
import { buildShotListChunks, type ShotListChunk } from '../lib/shots';
import {
  buildBaselineItems,
  buildCallSheetText,
  buildProducerSheetText,
  buildShootingSchedule,
  buildStripboardText,
  mergeProducerItems,
  parseProducerItems,
} from '../lib/producer';
import { copyToClipboard } from '../lib/clipboard';
import { ConfirmModal } from '../components/ConfirmModal';
import { ProducerSheetPanel } from '../components/produce/ProducerSheetPanel';
import { StripboardPanel } from '../components/produce/StripboardPanel';
import { CallSheetPanel } from '../components/produce/CallSheetPanel';

interface ProduceViewProps {
  project: Project;
  analysis: ScriptAnalysis;
  settings: AppSettings;
  onChangeProduction: (production: ProductionData) => void;
  onOpenSettings: (section: SettingsSection) => void;
  onOpenScene: (sceneId: string) => void;
  onOpenWrite: () => void;
  onNotify: (message: string, tone?: 'default' | 'error') => void;
}

type ProduceSection = 'sheet' | 'stripboard' | 'call';
type GenerateMode = 'ai' | 'baseline';

const SECTIONS: { id: ProduceSection; label: string; icon: typeof ClipboardList }[] = [
  { id: 'sheet', label: 'Producer sheet', icon: ClipboardList },
  { id: 'stripboard', label: 'Stripboard', icon: CalendarDays },
  { id: 'call', label: 'Call sheet', icon: FileText },
];

function errorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return 'Something went wrong.';
}

export function ProduceView({
  project,
  analysis,
  settings,
  onChangeProduction,
  onOpenSettings,
  onOpenScene,
  onOpenWrite,
  onNotify,
}: ProduceViewProps) {
  const production = project.production;
  const productionRef = useRef(production);
  productionRef.current = production;

  const scenes = analysis.sceneRows;
  const tauri = isTauri();
  const hasAiKey = settings.voiceAi.apiKey.trim().length > 0;
  const canUseAi = tauri && hasAiKey;
  const chunks = useMemo(
    () => buildShotListChunks({ blocks: project.blocks, sceneMeta: project.sceneMeta }),
    [project.blocks, project.sceneMeta],
  );
  const hasScript = chunks.length > 0;
  const chunksRef = useRef<ShotListChunk[]>([]);

  const [section, setSection] = useState<ProduceSection>('sheet');
  const rootRef = useRef<HTMLDivElement>(null);
  const selectSection = (next: ProduceSection) => {
    setSection(next);
    rootRef.current?.scrollTo({ top: 0 });
  };
  const [generating, setGenerating] = useState<{ part: number; parts: number } | null>(null);
  const generatingRef = useRef(false);
  const [genError, setGenError] = useState('');
  const [confirmMode, setConfirmMode] = useState<GenerateMode | null>(null);
  const [activeDayId, setActiveDayId] = useState<string | null>(null);

  const items = production.items;
  const days = production.days;
  const activeDay = days.find((day) => day.id === activeDayId) ?? days[0] ?? null;

  const applyProduction = (next: ProductionData) => {
    productionRef.current = next;
    onChangeProduction(next);
  };
  const patchProduction = (patch: Partial<ProductionData>) => {
    applyProduction({ ...productionRef.current, ...patch });
  };

  const daysUsable = (candidate: ShootingDay[]) => {
    const ids = new Set(scenes.map((scene) => scene.id));
    return candidate.some((day) => day.sceneIds.some((id) => ids.has(id)));
  };

  const handleGenerateClick = () => {
    if (generatingRef.current) return;
    if (!hasScript) {
      onNotify('Write a scene first — the producer sheet is built from your script.', 'error');
      return;
    }
    const mode: GenerateMode = canUseAi ? 'ai' : 'baseline';
    chunksRef.current = chunks;
    if (productionRef.current.items.length > 0) {
      setConfirmMode(mode);
      return;
    }
    void runGenerate(mode);
  };

  const runGenerate = async (mode: GenerateMode) => {
    if (generatingRef.current) return;
    setConfirmMode(null);
    const parts = chunksRef.current.length ? chunksRef.current : chunks;
    if (!hasScript || !parts.length) {
      onNotify('Write a scene first — the producer sheet is built from your script.', 'error');
      return;
    }

    if (mode === 'baseline') {
      const baseline = buildBaselineItems(scenes, analysis.characters);
      const current = productionRef.current;
      const nextDays = daysUsable(current.days) ? current.days : buildShootingSchedule(scenes);
      applyProduction({ ...current, items: baseline, days: nextDays });
      onNotify(
        tauri && !hasAiKey
          ? 'Cast and locations built from the script. Add your AI key in Settings → AI context for props, wardrobe, effects and more.'
          : 'Cast and locations built from the script. The full AI producer sheet runs in the installed app with an AI key.',
      );
      return;
    }

    generatingRef.current = true;
    setGenError('');
    setGenerating({ part: 1, parts: parts.length });
    try {
      const collected: ProductionItem[] = [];
      for (let i = 0; i < parts.length; i += 1) {
        setGenerating({ part: i + 1, parts: parts.length });
        const chunk = parts[i];
        let reply: { content: string; model: string };
        try {
          reply = await aiProducerSheet({
            title: project.title,
            logline: project.logline,
            script: chunk.text,
            part: i + 1,
            parts: parts.length,
          });
        } catch (error) {
          const prefix = parts.length > 1 ? `Part ${i + 1} of ${parts.length}: ` : '';
          throw new Error(`${prefix}${errorMessage(error)}`);
        }
        collected.push(...parseProducerItems(reply.content, chunk.sceneIds, chunk.fallbackSceneId));
      }
      if (!collected.length) {
        throw new Error('The AI reply didn’t contain any production items Scripto could read. Try again.');
      }
      const baseline = buildBaselineItems(scenes, analysis.characters);
      const merged = mergeProducerItems(baseline, mergeProducerItems([], collected));
      const current = productionRef.current;
      const needsSchedule = !daysUsable(current.days);
      const next: ProductionData = {
        ...current,
        items: merged,
        days: needsSchedule ? buildShootingSchedule(scenes) : current.days,
      };
      applyProduction(next);
      const categoryCount = new Set(merged.map((item) => item.category)).size;
      onNotify(
        `Producer sheet ready — ${merged.length} ${merged.length === 1 ? 'item' : 'items'} across ${categoryCount} ${
          categoryCount === 1 ? 'category' : 'categories'
        }${needsSchedule ? ', plus a shooting schedule' : ''}.`,
      );
    } catch (error) {
      const message = errorMessage(error);
      setGenError(message);
      onNotify(`Couldn’t generate the producer sheet. ${message}`, 'error');
    } finally {
      generatingRef.current = false;
      setGenerating(null);
    }
  };

  const handleChangeItems = (next: ProductionItem[]) => patchProduction({ items: next });
  const handleChangeDays = (next: ShootingDay[]) => patchProduction({ days: next });
  const handleChangeCallSheet = (callSheet: CallSheetInfo) => patchProduction({ callSheet });
  const handleChangeDay = (id: string, patch: Partial<ShootingDay>) => {
    patchProduction({
      days: productionRef.current.days.map((day) => (day.id === id ? { ...day, ...patch } : day)),
    });
  };

  const exportText = async (suffix: string, content: string) => {
    try {
      const name = safeFileName(`${project.title} - ${suffix}`, 'md');
      const path = await chooseSavePath(name, 'Markdown', 'md');
      if (!path) return;
      await writeTextFile(path, content);
      onNotify(`Exported: ${path.split(/[\\/]/).pop() || path}`);
    } catch (error) {
      onNotify(`Couldn’t export the file. ${errorMessage(error)}`, 'error');
    }
  };

  const copyText = async (label: string, content: string) => {
    const ok = await copyToClipboard(content);
    if (ok) onNotify(`${label} copied.`);
    else onNotify('Couldn’t copy automatically.', 'error');
  };

  const generateLabel = generating
    ? generating.parts > 1
      ? `Generating ${generating.part}/${generating.parts}…`
      : 'Generating…'
    : canUseAi
      ? items.length
        ? 'Regenerate from script'
        : 'Generate from script'
      : items.length
        ? 'Rebuild from script'
        : 'Build from script';

  const generateButton = (
    <button
      type="button"
      className="btn btn-primary"
      onClick={handleGenerateClick}
      disabled={Boolean(generating) || !hasScript}
      title={
        !hasScript
          ? 'Write a scene first'
          : !tauri
            ? 'Full AI breakdown runs in the installed Scripto app'
            : !hasAiKey
              ? 'Add your AI key in Settings → AI context for props, wardrobe and more'
              : undefined
      }
    >
      {generating ? (
        <LoaderCircle size={17} className="spin" />
      ) : canUseAi ? (
        <Sparkles size={17} />
      ) : (
        <ClipboardList size={17} />
      )}
      {generateLabel}
    </button>
  );

  const categoryCount = new Set(items.map((item) => item.category)).size;

  return (
    <div ref={rootRef} className="subview produce-view">
      <div className="subview-inner produce-inner">
        <header className="subview-head produce-head">
          <div>
            <p className="eyebrow">Producer</p>
            <h2>Everything the shoot needs.</h2>
            <p className="subview-sub">
              Turn the script into a producer sheet, a location-grouped shooting schedule and a call sheet for every
              day — all from this one project.
            </p>
            {(items.length > 0 || days.length > 0) && (
              <div className="shots-summary produce-summary" aria-label="Production summary">
                <span>
                  <strong>{items.length}</strong> {items.length === 1 ? 'item' : 'items'}
                </span>
                <span>
                  <strong>{categoryCount}</strong> {categoryCount === 1 ? 'category' : 'categories'}
                </span>
                <span>
                  <strong>{days.length}</strong> shooting {days.length === 1 ? 'day' : 'days'}
                </span>
                {PRODUCER_CATEGORIES.filter((category) => category.id === 'props' || category.id === 'locations').map(
                  (category) => {
                    const count = items.filter((item) => item.category === category.id).length;
                    return count > 0 ? (
                      <span key={category.id}>
                        <strong>{count}</strong> {category.id}
                      </span>
                    ) : null;
                  },
                )}
              </div>
            )}
          </div>
          <div className="shots-head-actions produce-head-actions">{generateButton}</div>
        </header>

        {!canUseAi && (
          <p className="produce-ai-note">
            <Sparkles size={14} />
            <span>
              {tauri
                ? 'Without an AI key, Scripto builds cast and locations from the script. Add your key in Settings → AI context to extract props, wardrobe, makeup, vehicles, extras, stunts, VFX and sound too.'
                : 'You can edit every document and build a basic cast and locations sheet in the browser. Full AI extraction and generation run in the installed Scripto app.'}
            </span>
            {tauri && !hasAiKey && (
              <button type="button" className="btn btn-quiet btn-sm" onClick={() => onOpenSettings('ai')}>
                Open AI settings
              </button>
            )}
          </p>
        )}

        <div className="produce-tabs" role="tablist" aria-label="Production documents">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={section === id}
              className={`produce-tab ${section === id ? 'is-active' : ''}`}
              onClick={() => selectSection(id)}
            >
              <Icon size={16} />
              <span>{label}</span>
              {id === 'sheet' && items.length > 0 && <span className="produce-tab-count">{items.length}</span>}
              {id === 'stripboard' && days.length > 0 && <span className="produce-tab-count">{days.length}</span>}
              {id === 'call' && activeDay && <span className="produce-tab-count">{activeDay.label}</span>}
            </button>
          ))}
        </div>

        {generating && (
          <div className="shots-progress" role="status" aria-live="polite">
            <span className="shots-progress-icon">
              <LoaderCircle size={19} className="spin" />
            </span>
            <div className="shots-progress-copy">
              <strong>
                {generating.parts > 1
                  ? `Reading your script — part ${generating.part} of ${generating.parts}`
                  : 'Reading your script…'}
              </strong>
              <span>Listing cast, locations, props, wardrobe, effects and everything else the shoot needs.</span>
            </div>
            <div className="shots-progress-bar" aria-hidden="true">
              <span style={{ width: `${Math.round(((generating.part - 0.5) / generating.parts) * 100)}%` }} />
            </div>
          </div>
        )}

        {genError && !generating && (
          <div className="shots-error" role="alert">
            <CircleAlert size={17} />
            <span className="shots-error-text">{genError}</span>
            {hasScript && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void runGenerate(canUseAi ? 'ai' : 'baseline')}
              >
                Try again
              </button>
            )}
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => setGenError('')}>
              Dismiss
            </button>
          </div>
        )}

        {section === 'sheet' &&
          (items.length === 0 ? (
            <div className="subview-empty produce-empty">
              <span className="subview-empty-icon" aria-hidden="true">
                <ClipboardList size={26} />
              </span>
              <h3>No producer sheet yet.</h3>
              <p>
                Build a list of everything the shoot needs from your script — cast, locations, props, wardrobe, makeup,
                vehicles, animals, extras, stunts, VFX and sound — then group the scenes into shooting days and print a
                call sheet.
              </p>
              <div className="shots-empty-actions produce-empty-actions">
                {hasScript ? (
                  generateButton
                ) : (
                  <button type="button" className="btn btn-primary" onClick={onOpenWrite}>
                    Open Write
                  </button>
                )}
              </div>
              {hasScript && (
                <p className="shots-empty-note">
                  {canUseAi
                    ? 'AI reads the script in scene-sized parts. Every item stays editable, and the shooting schedule is drafted at the same time.'
                    : 'Cast and locations are pulled straight from your script. You can add or edit any item by hand.'}
                </p>
              )}
            </div>
          ) : (
            <ProducerSheetPanel
              items={items}
              sceneRows={scenes}
              onChangeItems={handleChangeItems}
              onOpenScene={onOpenScene}
              onCopy={() => void copyText('Producer sheet', buildProducerSheetText(project, production, scenes))}
              onExport={() => void exportText('Producer sheet', buildProducerSheetText(project, production, scenes))}
            />
          ))}

        {section === 'stripboard' && (
          <StripboardPanel
            days={days}
            scenes={scenes}
            onChangeDays={handleChangeDays}
            onOpenScene={onOpenScene}
            onCopy={() => void copyText('Shooting schedule', buildStripboardText(project, production, scenes))}
            onExport={() => void exportText('Shooting schedule', buildStripboardText(project, production, scenes))}
          />
        )}

        {section === 'call' && (
          <CallSheetPanel
            projectTitle={project.title}
            production={production}
            scenes={scenes}
            activeDay={activeDay}
            onSelectDay={setActiveDayId}
            onChangeCallSheet={handleChangeCallSheet}
            onChangeDay={handleChangeDay}
            onCopy={() => {
              if (activeDay) void copyText(`Call sheet (${activeDay.label})`, buildCallSheetText(project, production, activeDay, scenes));
            }}
            onExport={() => {
              if (activeDay) void exportText(`Call sheet - ${activeDay.label}`, buildCallSheetText(project, production, activeDay, scenes));
            }}
            onGoToStripboard={() => selectSection('stripboard')}
          />
        )}
      </div>

      <ConfirmModal
        open={confirmMode !== null}
        title={confirmMode === 'ai' ? 'Replace your producer sheet?' : 'Rebuild your producer sheet?'}
        body={
          <p>
            {confirmMode === 'ai' ? 'Generating from the script replaces' : 'Rebuilding replaces'} the {items.length}{' '}
            {items.length === 1 ? 'item' : 'items'} you already have, including your edits. Shooting days and call sheet
            details stay as they are.
          </p>
        }
        confirmLabel={confirmMode === 'ai' ? 'Replace & generate' : 'Replace & build'}
        destructive
        onCancel={() => setConfirmMode(null)}
        onConfirm={() => {
          if (confirmMode) void runGenerate(confirmMode);
        }}
      />
    </div>
  );
}
