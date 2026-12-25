import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CircleAlert,
  Clapperboard,
  Film,
  LoaderCircle,
  Plus,
  Settings,
  Sparkles,
} from 'lucide-react';
import type { AppSettings, Project, Shot, ShotLayer } from '../types';
import type { ScriptAnalysis } from '../lib/screenplay';
import {
  appendShotToScene,
  buildShotListChunks,
  buildShotPrompt,
  createShot,
  fillMissingPrompts,
  groupShotsByScene,
  moveShot,
  padShotNumber,
  parseShotList,
  shotNumberMap,
  shotStats,
  type ShotListChunk,
} from '../lib/shots';
import { uid } from '../lib/id';
import { aiGenerateImage, aiGenerateLayerImage, aiLayerPlan, aiShotList, isTauri } from '../lib/backend';
import { compressConceptVisual } from '../lib/image';
import {
  buildFallbackLayerPlan,
  compressBackgroundPlate,
  parseLayerPlan,
  prepareCutoutLayer,
  type LayerPlan,
} from '../lib/layers';
import { ConfirmModal } from '../components/ConfirmModal';
import { ShotEditor } from '../components/ShotEditor';
import { LayerPreview } from '../components/ShotLayerEditor';
import type { SettingsSection } from '../components/SettingsModal';

interface ShotsViewProps {
  project: Project;
  analysis: ScriptAnalysis;
  settings: AppSettings;
  onChangeShots: (shots: Shot[]) => void;
  onOpenSettings: (section: SettingsSection) => void;
  onOpenScene: (sceneId: string) => void;
  onOpenWrite: () => void;
  onNotify: (message: string, tone?: 'default' | 'error') => void;
}

function errorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return 'Something went wrong.';
}

export function ShotsView({
  project,
  analysis,
  settings,
  onChangeShots,
  onOpenSettings,
  onOpenScene,
  onOpenWrite,
  onNotify,
}: ShotsViewProps) {
  const shots = project.shots;
  const shotsRef = useRef<Shot[]>(shots);
  shotsRef.current = shots;
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollToTop = () => rootRef.current?.scrollTo({ top: 0 });
  const scenes = analysis.sceneRows;
  const tauri = isTauri();
  const hasAiKey = settings.voiceAi.apiKey.trim().length > 0;

  const groups = useMemo(() => groupShotsByScene(shots, scenes), [shots, scenes]);
  const numbers = useMemo(() => shotNumberMap(groups), [groups]);
  const stats = useMemo(() => shotStats(shots, scenes), [shots, scenes]);
  const chunks = useMemo(
    () => buildShotListChunks({ blocks: project.blocks, sceneMeta: project.sceneMeta }),
    [project.blocks, project.sceneMeta],
  );
  const hasScript = chunks.length > 0;

  const [selectedId, setSelectedId] = useState<string | null>(() => shots[0]?.id ?? null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [focusShotId, setFocusShotId] = useState<string | null>(null);

  /* ---------------- shot list generation ---------------- */

  const [generating, setGenerating] = useState<{ part: number; parts: number } | null>(null);
  const generatingRef = useRef(false);
  const [genError, setGenError] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const chunksRef = useRef<ShotListChunk[]>([]);

  /* ---------------- concept visuals ---------------- */

  const [visualJobs, setVisualJobs] = useState<Record<string, string>>({});
  const visualBusyRef = useRef(new Set<string>());
  const [visualErrors, setVisualErrors] = useState<Record<string, string>>({});
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const setVisualJob = (shotId: string, label: string | null) => {
    setVisualJobs((prev) => {
      if (label === null) {
        if (!(shotId in prev)) return prev;
        const next = { ...prev };
        delete next[shotId];
        return next;
      }
      return { ...prev, [shotId]: label };
    });
  };

  const clearVisualError = (shotId: string) => {
    setVisualErrors((prev) => {
      if (!(shotId in prev)) return prev;
      const next = { ...prev };
      delete next[shotId];
      return next;
    });
  };

  /* Keep a valid selection as shots are replaced or deleted. */
  useEffect(() => {
    if (selectedId && shots.some((shot) => shot.id === selectedId)) return;
    setSelectedId(shots[0]?.id ?? null);
    if (!shots.length) setMobileDetailOpen(false);
  }, [shots, selectedId]);

  const updateShot = (id: string, patch: Partial<Shot>) => {
    const next = shotsRef.current.map((shot) => (shot.id === id ? { ...shot, ...patch } : shot));
    shotsRef.current = next;
    onChangeShots(next);
  };

  const selectShot = (id: string) => {
    setSelectedId(id);
    setFocusShotId(null);
    setMobileDetailOpen(true);
    scrollToTop();
  };

  const handleAddShot = (sceneId?: string | null) => {
    const current = shotsRef.current;
    let targetScene = sceneId;
    if (targetScene === undefined) {
      const selected = selectedId ? current.find((shot) => shot.id === selectedId) : undefined;
      const selectedScene = selected?.sceneId && scenes.some((scene) => scene.id === selected.sceneId);
      targetScene = selectedScene ? selected!.sceneId : (scenes[scenes.length - 1]?.id ?? null);
    }
    const shot = createShot({ sceneId: targetScene ?? null });
    const next = appendShotToScene(current, scenes, shot);
    shotsRef.current = next;
    onChangeShots(next);
    setSelectedId(shot.id);
    setFocusShotId(shot.id);
    setMobileDetailOpen(true);
    scrollToTop();
  };

  const handleChangeScene = (shotId: string, sceneId: string | null) => {
    const current = shotsRef.current;
    const target = current.find((shot) => shot.id === shotId);
    if (!target) return;
    const updated = { ...target, sceneId };
    const next = appendShotToScene(
      current.filter((shot) => shot.id !== shotId),
      scenes,
      updated,
    );
    shotsRef.current = next;
    onChangeShots(next);
  };

  const handleDuplicate = (shotId: string) => {
    const current = shotsRef.current;
    const index = current.findIndex((shot) => shot.id === shotId);
    if (index < 0) return;
    const copy: Shot = { ...current[index], id: uid('shot'), done: false };
    const next = [...current.slice(0, index + 1), copy, ...current.slice(index + 1)];
    shotsRef.current = next;
    onChangeShots(next);
    setSelectedId(copy.id);
    setMobileDetailOpen(true);
    scrollToTop();
    onNotify('Shot duplicated.');
  };

  const handleMove = (shotId: string, direction: -1 | 1) => {
    const next = moveShot(shotsRef.current, scenes, shotId, direction);
    shotsRef.current = next;
    onChangeShots(next);
  };

  const confirmDelete = () => {
    if (!deleteId) return;
    const next = shotsRef.current.filter((shot) => shot.id !== deleteId);
    shotsRef.current = next;
    onChangeShots(next);
    if (selectedId === deleteId) {
      setSelectedId(next[0]?.id ?? null);
      setMobileDetailOpen(false);
    }
    setDeleteId(null);
    onNotify('Shot deleted.');
  };

  /* ---------------- generate shot list from script ---------------- */

  const handleGenerateClick = () => {
    if (generatingRef.current) return;
    if (!tauri) {
      onNotify('Generating a shot list is available in the installed Scripto app. You can still add and edit shots here.');
      return;
    }
    if (!hasAiKey) {
      onNotify('Add your AI key in Settings → AI context to generate a shot list.');
      onOpenSettings('ai');
      return;
    }
    const nextChunks = buildShotListChunks({ blocks: project.blocks, sceneMeta: project.sceneMeta });
    if (!nextChunks.length) {
      onNotify('Write a scene first — the shot list is built from your script.', 'error');
      return;
    }
    chunksRef.current = nextChunks;
    if (shotsRef.current.length > 0) {
      setConfirmReplace(true);
      return;
    }
    void runGenerate();
  };

  const runGenerate = async () => {
    const parts = chunksRef.current;
    if (generatingRef.current || !parts.length) return;
    setConfirmReplace(false);
    setGenError('');
    generatingRef.current = true;
    setGenerating({ part: 1, parts: parts.length });
    const collected: Shot[] = [];
    try {
      for (let i = 0; i < parts.length; i += 1) {
        setGenerating({ part: i + 1, parts: parts.length });
        const chunk = parts[i];
        let reply: { content: string; model: string };
        try {
          reply = await aiShotList({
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
        const parsed = parseShotList(reply.content, chunk.sceneIds, chunk.fallbackSceneId);
        if (!parsed.length) {
          const where = parts.length > 1 ? ` for part ${i + 1}` : '';
          throw new Error(`The AI reply${where} didn’t contain any shots Scripto could read. Try again.`);
        }
        collected.push(...parsed);
      }
      const ready = fillMissingPrompts(collected, scenes, project.title);
      shotsRef.current = ready;
      onChangeShots(ready);
      setSelectedId(ready[0]?.id ?? null);
      setMobileDetailOpen(false);
      const sceneCount = shotStats(ready, scenes).scenes;
      onNotify(
        `Shot list ready — ${ready.length} ${ready.length === 1 ? 'shot' : 'shots'}${
          sceneCount ? ` across ${sceneCount} ${sceneCount === 1 ? 'scene' : 'scenes'}` : ''
        }.`,
      );
    } catch (error) {
      const message = errorMessage(error);
      setGenError(message);
      onNotify(`Couldn’t generate the shot list. ${message}`, 'error');
    } finally {
      generatingRef.current = false;
      setGenerating(null);
    }
  };

  /* ---------------- concept visuals ---------------- */

  const handleGenerateVisual = async (shotId: string, promptOverride?: string) => {
    if (visualBusyRef.current.has(shotId)) return;
    const current = shotsRef.current.find((shot) => shot.id === shotId);
    if (!current) return;
    const scene = current.sceneId ? (scenes.find((item) => item.id === current.sceneId) ?? null) : null;
    let prompt = (promptOverride ?? current.prompt).trim();
    if (!prompt) {
      prompt = buildShotPrompt(current, { scene, projectTitle: project.title });
      if (!prompt) {
        onNotify('Describe the shot or write a concept prompt first.', 'error');
        return;
      }
      updateShot(shotId, { prompt });
    }
    if (!tauri) {
      onNotify('Generating visuals runs in the installed Scripto app. Copy the prompt to use any image tool.');
      return;
    }
    if (!hasAiKey) {
      onNotify('Add your AI key in Settings → AI context to generate visuals.');
      onOpenSettings('ai');
      return;
    }
    visualBusyRef.current.add(shotId);
    setVisualJob(shotId, 'Painting the frame…');
    clearVisualError(shotId);
    try {
      const reply = await aiGenerateImage(prompt);
      const visual = await compressConceptVisual(reply.dataUrl);
      updateShot(shotId, { visual, layers: [], visualModel: reply.model || settings.imageAi.model });
      onNotify('Concept visual ready.');
    } catch (error) {
      const message = errorMessage(error);
      setVisualErrors((prev) => ({ ...prev, [shotId]: message }));
      onNotify(`Couldn’t generate the visual. ${message}`, 'error');
    } finally {
      visualBusyRef.current.delete(shotId);
      setVisualJob(shotId, null);
    }
  };

  const handleGenerateLayers = async (shotId: string, promptOverride?: string) => {
    if (visualBusyRef.current.has(shotId)) return;
    const current = shotsRef.current.find((shot) => shot.id === shotId);
    if (!current) return;
    const scene = current.sceneId ? (scenes.find((item) => item.id === current.sceneId) ?? null) : null;
    let prompt = (promptOverride ?? current.prompt).trim();
    if (!prompt) {
      prompt = buildShotPrompt(current, { scene, projectTitle: project.title });
      if (!prompt) {
        onNotify('Describe the shot or write a concept prompt first.', 'error');
        return;
      }
      updateShot(shotId, { prompt });
    }
    if (!tauri) {
      onNotify('Generating layered visuals runs in the installed Scripto app. Add stand-in models by hand or copy the prompt.');
      return;
    }
    if (!hasAiKey) {
      onNotify('Add your AI key in Settings → AI context to generate layered visuals.');
      onOpenSettings('ai');
      return;
    }
    visualBusyRef.current.add(shotId);
    setVisualJob(shotId, 'Planning the layers…');
    clearVisualError(shotId);
    try {
      let plan: LayerPlan | null = null;
      try {
        const reply = await aiLayerPlan({
          prompt,
          description: current.description,
          cast: current.cast,
          scene: scene?.heading ?? '',
        });
        plan = parseLayerPlan(reply.content);
      } catch (error) {
        console.warn('Scripto layer planner fell back to the local plan:', error);
      }
      if (!plan) plan = buildFallbackLayerPlan({ prompt, description: current.description, cast: current.cast });
      const finalPlan: LayerPlan = plan;
      if (!finalPlan.layers.length) {
        throw new Error(
          'No movable people or objects were found for this shot. Name who or what is in the shot (Cast in shot or the description), then try again.',
        );
      }

      const total = 1 + finalPlan.layers.length;
      let finished = 0;
      const progress = () => {
        finished += 1;
        setVisualJobs((prev) =>
          prev[shotId] ? { ...prev, [shotId]: `Painting ${total} layers — ${finished} of ${total} done` } : prev,
        );
      };
      setVisualJob(
        shotId,
        `Painting background + ${finalPlan.layers.length} movable ${finalPlan.layers.length === 1 ? 'layer' : 'layers'}…`,
      );
      const backgroundPromise = aiGenerateLayerImage(finalPlan.background, false).then(
        (reply) => {
          progress();
          return { ok: true as const, reply };
        },
        (error: unknown) => ({ ok: false as const, error }),
      );
      const foregroundPromises = finalPlan.layers.map((layer) =>
        aiGenerateLayerImage(layer.prompt, true).then(
          (reply) => {
            progress();
            return { layer, ok: true as const, reply };
          },
          (error: unknown) => ({ layer, ok: false as const, error }),
        ),
      );
      const [backgroundOutcome, foregroundOutcomes] = await Promise.all([
        backgroundPromise,
        Promise.all(foregroundPromises),
      ]);
      if (!backgroundOutcome.ok) throw backgroundOutcome.error;

      setVisualJob(shotId, 'Cutting out the layers…');
      const backgroundImage = await compressBackgroundPlate(backgroundOutcome.reply.dataUrl);
      const layers: ShotLayer[] = [
        {
          id: uid('layer'),
          kind: 'background',
          name: 'Background',
          image: backgroundImage,
          x: 0,
          y: 0,
          width: 100,
          homeX: 0,
          homeY: 0,
          homeWidth: 100,
        },
      ];
      const failed: string[] = [];
      for (const outcome of foregroundOutcomes) {
        if (!outcome.ok) {
          failed.push(outcome.layer.name);
          console.warn('Layer generation failed for', outcome.layer.name, outcome.error);
          continue;
        }
        try {
          const cutout = await prepareCutoutLayer(outcome.reply.dataUrl);
          layers.push({
            id: uid('layer'),
            kind: outcome.layer.kind,
            name: outcome.layer.name,
            image: cutout.image,
            x: outcome.layer.x,
            y: outcome.layer.y,
            width: outcome.layer.width,
            homeX: outcome.layer.x,
            homeY: outcome.layer.y,
            homeWidth: outcome.layer.width,
          });
        } catch (error) {
          failed.push(`${outcome.layer.name} (${errorMessage(error)})`);
        }
      }
      if (layers.length === 1) {
        throw new Error(
          failed.length
            ? `None of the movable layers could be isolated: ${failed.join('; ')}. Try again or use a flat visual.`
            : 'No movable layers were produced. Try again.',
        );
      }
      updateShot(shotId, {
        layers,
        visual: '',
        visualModel: backgroundOutcome.reply.model || settings.imageAi.model,
      });
      const movable = layers.length - 1;
      if (failed.length) {
        onNotify(
          `Layered visual ready — ${movable} movable ${movable === 1 ? 'layer' : 'layers'}. ${failed.length} couldn’t be cut out.`,
        );
      } else {
        onNotify(
          `Layered visual ready — drag the ${movable === 1 ? 'layer' : 'layers'} to reposition ${movable === 1 ? 'it' : 'them'}.`,
        );
      }
    } catch (error) {
      const message = errorMessage(error);
      setVisualErrors((prev) => ({ ...prev, [shotId]: message }));
      onNotify(`Couldn’t generate the layered visual. ${message}`, 'error');
    } finally {
      visualBusyRef.current.delete(shotId);
      setVisualJob(shotId, null);
    }
  };

  /* ---------------- render ---------------- */

  const selectedShot = selectedId ? (shots.find((shot) => shot.id === selectedId) ?? null) : null;
  const selectedGroup = selectedShot ? groups.find((group) => group.shots.some((shot) => shot.id === selectedShot.id)) : null;
  const selectedIndex = selectedGroup && selectedShot ? selectedGroup.shots.findIndex((shot) => shot.id === selectedShot.id) : -1;
  const canMoveUp = selectedIndex > 0;
  const canMoveDown = Boolean(selectedGroup && selectedIndex >= 0 && selectedIndex < selectedGroup.shots.length - 1);
  const deleteShot = deleteId ? (shots.find((shot) => shot.id === deleteId) ?? null) : null;

  const generateLabel = generating
    ? generating.parts > 1
      ? `Generating ${generating.part}/${generating.parts}…`
      : 'Generating…'
    : shots.length
      ? 'Regenerate from script'
      : 'Generate from script';

  const generateButton = (
    <button
      type="button"
      className="btn btn-primary"
      onClick={handleGenerateClick}
      disabled={Boolean(generating) || (shots.length === 0 && !hasScript)}
      title={
        !tauri
          ? 'Available in the installed Scripto app'
          : !hasAiKey
            ? 'Add your AI key in Settings → AI context'
            : !hasScript
              ? 'Write a scene first'
              : undefined
      }
    >
      {generating ? <LoaderCircle size={17} className="spin" /> : <Sparkles size={17} />}
      {generateLabel}
    </button>
  );

  return (
    <div ref={rootRef} className={`subview shots-view ${mobileDetailOpen && shots.length > 0 ? 'is-detail-open' : ''}`}>
      <div className="subview-inner shots-inner">
        <header className="subview-head shots-head">
          <div>
            <p className="eyebrow">Shot list</p>
            <h2>The film, shot by shot.</h2>
            <p className="subview-sub">
              Plan every setup from your script, edit each shot by hand, and sketch a concept frame for the crew
              before you get to set.
            </p>
            {shots.length > 0 && (
              <div className="shots-summary" aria-label="Shot list summary">
                <span>
                  <strong>{stats.total}</strong> {stats.total === 1 ? 'shot' : 'shots'}
                </span>
                <span>
                  <strong>{stats.scenes}</strong> {stats.scenes === 1 ? 'scene' : 'scenes'}
                </span>
                <span>
                  <strong>{stats.visuals}</strong> {stats.visuals === 1 ? 'visual' : 'visuals'}
                </span>
                <span>
                  <strong>{stats.filmed}</strong> filmed
                </span>
              </div>
            )}
          </div>
          {shots.length > 0 && (
            <div className="shots-head-actions">
              <button type="button" className="btn btn-secondary" onClick={() => handleAddShot()}>
                <Plus size={17} /> Add shot
              </button>
              {generateButton}
            </div>
          )}
        </header>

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
              <span>Planning setups, coverage and a concept prompt for every shot.</span>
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
            {tauri && hasAiKey && chunksRef.current.length > 0 && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void runGenerate()}>
                Try again
              </button>
            )}
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => setGenError('')}>
              Dismiss
            </button>
          </div>
        )}

        {shots.length === 0 ? (
          <div className="subview-empty shots-empty">
            <span className="subview-empty-icon" aria-hidden="true">
              <Clapperboard size={26} />
            </span>
            <h3>No shot list yet.</h3>
            <p>
              Generate one from your script — Scripto reads every scene and plans the setups, coverage and a concept
              prompt for each shot. Or add shots by hand as you plan the shoot.
            </p>
            {!hasScript && (
              <p className="shots-empty-note">Write a scene in the script first, then come back here to build the shot list.</p>
            )}
            <div className="shots-empty-actions">
              {hasScript ? (
                <>
                  {generateButton}
                  <button type="button" className="btn btn-secondary" onClick={() => handleAddShot()}>
                    <Plus size={17} /> Add a shot by hand
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-primary" onClick={onOpenWrite}>
                    Open Write
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => handleAddShot()}>
                    <Plus size={17} /> Add a shot by hand
                  </button>
                </>
              )}
            </div>
            {hasScript && !tauri && (
              <p className="shots-empty-note">
                Generating a shot list runs in the installed Scripto app. You can still add and edit shots here, and
                copy prompts for any image tool.
              </p>
            )}
            {hasScript && tauri && !hasAiKey && (
              <div className="shots-empty-key">
                <span>Generation uses your AI key.</span>
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => onOpenSettings('ai')}>
                  <Settings size={15} /> Open AI settings
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className={`shots-layout ${selectedShot ? 'has-selection' : ''} ${mobileDetailOpen ? 'is-mobile-detail' : ''}`}>
            <aside className="shots-list-panel" aria-label="Shot list">
              {groups.map((group) => {
                const isUnassigned = !group.scene;
                return (
                  <section key={group.scene?.id ?? 'unassigned'} className="shot-group">
                    <header className="shot-group-head">
                      <div className="shot-group-title">
                        <p className="shot-group-kicker">
                          {isUnassigned ? 'Not in a scene' : `Scene ${padShotNumber(group.scene!.number)}`}
                        </p>
                        <h3>{isUnassigned ? 'Unassigned shots' : group.scene!.heading}</h3>
                        <p className="shot-group-meta">
                          {group.shots.length} {group.shots.length === 1 ? 'shot' : 'shots'}
                          {group.scene?.time ? ` · ${group.scene.time}` : ''}
                        </p>
                      </div>
                      <div className="shot-group-actions">
                        {group.scene && (
                          <button
                            type="button"
                            className="btn btn-quiet btn-sm shot-group-open"
                            onClick={() => onOpenScene(group.scene!.id)}
                          >
                            Open scene
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-btn shot-group-add"
                          onClick={() => handleAddShot(group.scene?.id ?? null)}
                          aria-label={isUnassigned ? 'Add an unassigned shot' : `Add a shot to ${group.scene!.heading}`}
                          title="Add a shot here"
                        >
                          <Plus size={17} />
                        </button>
                      </div>
                    </header>
                    <ul className="shot-rows">
                      {group.shots.map((shot) => {
                        const num = numbers.get(shot.id) ?? 1;
                        const active = shot.id === selectedId;
                        const busy = Boolean(visualJobs[shot.id]);
                        return (
                          <li key={shot.id}>
                            <div className={`shot-row ${active ? 'is-active' : ''} ${shot.done ? 'is-done' : ''}`}>
                              <button
                                type="button"
                                className="shot-row-main"
                                onClick={() => selectShot(shot.id)}
                                aria-current={active ? 'true' : undefined}
                              >
                                <span className="shot-row-num">{padShotNumber(num)}</span>
                                <span className={`shot-thumb ${shot.layers.length ? 'has-layers' : ''}`} aria-hidden="true">
                                  {shot.visual ? (
                                    <img src={shot.visual} alt="" />
                                  ) : shot.layers.length ? (
                                    <LayerPreview layers={shot.layers} />
                                  ) : busy ? (
                                    <LoaderCircle size={15} className="spin" />
                                  ) : (
                                    <Film size={16} />
                                  )}
                                </span>
                                <span className="shot-row-copy">
                                  <span className="shot-row-top">
                                    <span className="shot-row-type">{shot.shotType || 'Shot'}</span>
                                    {shot.movement && <span className="shot-row-tag">{shot.movement}</span>}
                                    {shot.lens && <span className="shot-row-tag">{shot.lens}</span>}
                                  </span>
                                  <span className="shot-row-desc">
                                    {shot.description || shot.prompt || 'No description yet'}
                                  </span>
                                </span>
                              </button>
                              <button
                                type="button"
                                className={`shot-row-check ${shot.done ? 'is-done' : ''}`}
                                aria-label={shot.done ? `Mark shot ${num} as not filmed` : `Mark shot ${num} as filmed`}
                                aria-pressed={shot.done}
                                title={shot.done ? 'Filmed — click to reopen' : 'Mark filmed'}
                                onClick={() => updateShot(shot.id, { done: !shot.done })}
                              >
                                {shot.done && <Check size={13} strokeWidth={2.9} />}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </aside>

            <section
              className={`shots-detail-panel ${selectedShot ? 'has-shot' : ''}`}
              aria-label="Shot details"
            >
              {selectedShot ? (
                <ShotEditor
                  key={selectedShot.id}
                  shot={selectedShot}
                  shotNumber={numbers.get(selectedShot.id) ?? 1}
                  scenes={scenes}
                  projectTitle={project.title}
                  hasAiKey={hasAiKey}
                  aiAvailable={tauri}
                  imageModel={settings.imageAi.model}
                  busy={Boolean(visualJobs[selectedShot.id])}
                  busyLabel={visualJobs[selectedShot.id] ?? ''}
                  visualError={visualErrors[selectedShot.id] ?? ''}
                  canMoveUp={canMoveUp}
                  canMoveDown={canMoveDown}
                  focusDescription={focusShotId === selectedShot.id}
                  onPatch={(patch) => updateShot(selectedShot.id, patch)}
                  onChangeScene={(sceneId) => handleChangeScene(selectedShot.id, sceneId)}
                  onMove={(direction) => handleMove(selectedShot.id, direction)}
                  onDuplicate={() => handleDuplicate(selectedShot.id)}
                  onDelete={() => setDeleteId(selectedShot.id)}
                  onGenerateVisual={(prompt) => void handleGenerateVisual(selectedShot.id, prompt)}
                  onGenerateLayers={(prompt) => void handleGenerateLayers(selectedShot.id, prompt)}
                  onOpenSettings={() => onOpenSettings('ai')}
                  onNotify={onNotify}
                  onBackToList={() => {
                    setMobileDetailOpen(false);
                    scrollToTop();
                  }}
                  onOpenScene={onOpenScene}
                />
              ) : (
                <div className="shots-detail-empty">
                  <Film size={22} />
                  <p>Select a shot to edit its details, prompt and concept visual.</p>
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      <ConfirmModal
        open={confirmReplace}
        title="Replace your shot list?"
        body={
          <p>
            Generating from the script replaces the {shots.length} {shots.length === 1 ? 'shot' : 'shots'} you already
            have, including your edits and concept visuals. This can’t be undone.
          </p>
        }
        confirmLabel="Replace & generate"
        destructive
        onCancel={() => setConfirmReplace(false)}
        onConfirm={() => void runGenerate()}
      />

      <ConfirmModal
        open={Boolean(deleteShot)}
        title="Delete this shot?"
        body={
          <p>
            Shot {deleteShot ? padShotNumber(numbers.get(deleteShot.id) ?? 1) : ''} will be removed from the shot
            list{deleteShot?.visual ? ', along with its concept visual' : ''}.
          </p>
        }
        confirmLabel="Delete shot"
        destructive
        onCancel={() => setDeleteId(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
