import { Component, Suspense, lazy, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useAudio } from '../audio/context.tsx';
import { useT } from '../i18n/context.tsx';
import { buildGeometry } from '../board/geometry.ts';
import { boardIntent } from '../board/intent.ts';
import { seafarersFog, seafarersView } from '../board/seafarers.ts';
import { epView, fogRegions } from '../board/explorersPirates.ts';
import { citiesKnightsView, knightFollowUp } from '../board/citiesKnights.ts';
import { CitiesKnightsBadge } from './CitiesKnightsBadge.tsx';
import type { TargetKind } from '../board/targets.ts';
import { parseViewBox } from '../board/viewport.ts';
import { useBoardAnimation } from '../board/useBoardAnimation.ts';
import { MAX_CAMERA_ELEVATION, MIN_CAMERA_ELEVATION, useBoardViewport } from '../board/useBoardViewport.ts';
import { rendererMode, qualityMode, type RendererMode, type ProjectionSnapshot, type BoardEffectAnchors, type CssRect } from '../board/render-contract.ts';
import { sceneBounds } from '../board/three/bounds.ts';
import { boardHeld, followUpsHeld, nameOf, shownBoardView, shownCitiesKnights } from '../state/table.ts';
import type { TableController } from '../state/useTable.ts';
import { TargetPicker } from './TargetPicker.tsx';
import { BoardTargetOverlay } from './BoardTargetOverlay.tsx';
import { BoardEffects } from './BoardEffects.tsx';
import { DicePresentation } from './DicePresentation.tsx';
import { DieFace } from './DieFace.tsx';
import { Legend } from './Legend.tsx';
import { GameIcon } from './GameArt.tsx';
import { SvgBoard } from './SvgBoard.tsx';
import { BoardInspectionLayer } from './BoardInspection.tsx';
import { PortalTargetContext, ownedFullscreenElement, resolvePortalTarget } from './portalTarget.ts';
import { TOUCH_POINTER_QUERY, useIsMobile } from './useIsMobile.ts';
import '../styles/board-camera-controls.css';

class SceneBoundary extends Component<{ children: ReactNode; onUnavailable: (reason: string) => void }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch() { this.props.onUnavailable('scene-error'); }
  override render() { return this.state.failed ? null : this.props.children; }
}

function cssRect(element: Element): CssRect {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
}

/** One controller, selection, gesture surface and event cursor across renderers. */
export function BoardView({ controller }: { controller: TableController }) {
  const t = useT();
  const portalRoot = useContext(PortalTargetContext);
  const { state, actions } = controller;
  const view = state.game?.view ?? null;
  // 盤面上的棋子與強盜：擲骰演出期間不能先顯示擲骰後的結算（C&K 蠻族攻擊）；
  // 目標、提示與待處理動作仍依即時投影。
  const boardView = shownBoardView(state);
  const boardRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [messageHost, setMessageHost] = useState<HTMLElement | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cluster, setCluster] = useState<number[] | null>(null);
  const [pickerTarget, setPickerTarget] = useState<{ kind: TargetKind; index: number } | null>(null);
  const [requested, setRequested] = useState<RendererMode>(() => {
    const query = new URLSearchParams(globalThis.location.search);
    return rendererMode(query.get('renderer'));
  });
  const [quality, setQuality] = useState(() => qualityMode(new URLSearchParams(globalThis.location.search).get('quality')));
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [projection, setProjection] = useState<ProjectionSnapshot | null>(null);
  const [effective, setEffective] = useState<'svg' | 'r3f'>('svg');
  const Scene = useMemo(() => lazy(() => import('../board/three/BoardScene3D.tsx')), [attempt]);
  const { dispatch } = controller;
  const onDiceChange = useCallback((presenting: boolean) => dispatch({ type: 'dice-presenting', value: presenting }), [dispatch]);
  const { rolls } = useAudio();
  const onDiceQueue = useCallback((ids: readonly string[]) => rolls.setQueue(ids), [rolls]);
  const animation = useBoardAnimation(state.game, state.gameSync, state.connection === 'online',
    !!view?.pending || !!view?.turn.setup || view?.turn.phase === 'preroll', onDiceChange, onDiceQueue, boardHeld(state));
  // Only which hexes are sea shapes the geometry; a stable key keeps it from
  // rebuilding (and re-creating the 3D scene) on every snapshot.
  const seaKey = view?.board.terrain.map((terrain) => (terrain === 'sea' ? 's' : 'l')).join('') ?? '';
  const geometry = useMemo(
    () => buildGeometry(view?.board.topologyId ?? 'hex-r2', 100, seaKey ? [...seaKey].map((kind) => (kind === 's' ? 'sea' : 'land')) : undefined),
    [view?.board.topologyId, seaKey],
  );
  const bounds = useMemo(() => sceneBounds(geometry), [geometry]);
  const controls = useBoardViewport({ geometry, surfaceRef, bounds, projection, renderer: effective,
    sceneKey: `${state.game?.gameId ?? 'none'}:${!!view}` });
  const { zoom } = controls.viewport;
  // 觸控裝置以單指旋轉／俯仰、雙指縮放與平移操作視角；工具列只留重設視角、目標清單、設定與圖例，
  // 縮放與旋轉按鈕改放在設定面板。
  const touch = useIsMobile(TOUCH_POINTER_QUERY);
  const selfId = state.session?.id ?? null;
  const nameResolver = useMemo(() => nameOf(state), [state]);
  // 擲骰演出期間不開放由擲骰帶出的棋盤目標（例如七點後移動強盜）；玩家已選取中的建造不受影響。
  const intent = useMemo(() => followUpsHeld(state) && !state.selection.commandType ? null : boardIntent(state, selfId), [state, selfId]);
  const targets = useMemo(() => controls.projectedTargets(intent), [controls.projectedTargets, intent]);
  const seaView = useMemo(() => seafarersView(boardView), [boardView?.modules, boardView?.hints]);
  const epModule = useMemo(() => epView(boardView), [boardView?.modules]);
  const epFog = useMemo(() => (epModule ? fogRegions(epModule) : seafarersFog(boardView)), [epModule, boardView?.modules]);
  const ckView = useMemo(() => citiesKnightsView(boardView), [boardView?.modules]);
  const pickerAnchor = useMemo(() => pickerTarget
    ? targets.find((target) => target.kind === pickerTarget.kind && target.index === pickerTarget.index) ?? null
    : null, [pickerTarget, targets]);
  const hexTargets = useMemo(() => controls.projectedTargets({ kind: 'hex', commandType: '', labelId: '', fromHints: false, targets: geometry.hexes.map((hex) => hex.index) }), [controls.projectedTargets, geometry]);
  const viewBox = useMemo(() => parseViewBox(geometry.viewBox), [geometry]);
  const viewBoxCenter = { x: viewBox.x + viewBox.width / 2, y: viewBox.y + viewBox.height / 2 };
  const [anchors, setAnchors] = useState<BoardEffectAnchors | null>(null);
  const stage = boardRef.current?.closest<HTMLElement>('[data-board-stage]') ?? boardRef.current;

  useLayoutEffect(() => {
    setMessageHost(boardRef.current?.closest('[data-testid="game-stage"]')?.querySelector<HTMLElement>('.game__messages') ?? null);
  }, [state.game?.gameId]);

  useLayoutEffect(() => {
    if (!stage || !animation.active) return;
    const measure = () => {
      const seats = new Map<string, CssRect>();
      stage.querySelectorAll<HTMLElement>('[data-board-seat]').forEach((node) => {
        if (node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden') {
          seats.set(node.dataset.boardSeat!, cssRect(node));
        }
      });
      const aggregate = boardRef.current?.querySelector('[data-board-aggregate]');
      setAnchors({ stage: cssRect(stage), seats, aggregate: aggregate ? cssRect(aggregate) : null, targets: hexTargets });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    stage.querySelectorAll('[data-board-seat], [data-board-aggregate]').forEach((node) => observer.observe(node));
    globalThis.addEventListener('resize', measure);
    globalThis.addEventListener('scroll', measure, true);
    return () => { observer.disconnect(); globalThis.removeEventListener('resize', measure); globalThis.removeEventListener('scroll', measure, true); };
  }, [stage, animation.active, hexTargets]);

  useLayoutEffect(() => {
    const next = requested !== 'svg' && !failure && ready && !controls.gestureActive ? 'r3f' : 'svg';
    // A pending pointer keeps its projection until pointerup/cancel.
    if (controls.gestureActive && !failure && requested !== 'svg') return;
    if (next !== effective) { animation.resetPresentation(); setEffective(next); }
  }, [requested, failure, ready, controls.gestureActive, effective, animation.resetPresentation]);

  const unavailable = useCallback((reason: string) => {
    animation.resetPresentation();
    setFailure(reason);
    setReady(false);
    setEffective('svg');
    setProjection(null);
  }, [animation.resetPresentation]);
  const sceneReady = useCallback(() => setReady(true), []);
  const changeRenderer = (mode: RendererMode) => {
    animation.resetPresentation();
    setRequested(mode); setReady(false); setFailure(null); setEffective('svg'); setProjection(null); setAttempt((value) => value + 1);
  };
  const selectTarget = useCallback((kind: TargetKind, index: number) => {
    if (!intent || kind !== intent.kind || !intent.targets.includes(index)) return;
    setCluster(null); setPickerOpen(false); setPickerTarget(null);
    // Moving a ship takes two choices: the ship, then its new path.
    if (intent.commandType === 'ship.pick') {
      actions.selectTarget({ kind: 'edge', index: null, commandType: 'ship.move', labelId: 'sf.move.target', params: { from: index }, field: 'to' });
      return;
    }
    // Moving or displacing a knight: the knight first, then where it goes.
    const followUp = knightFollowUp(intent.commandType, index);
    if (followUp) {
      actions.selectTarget(followUp);
      return;
    }
    const carried = state.selection.commandType === intent.commandType ? state.selection : null;
    const params = carried?.params ?? intent.params;
    actions.selectTarget({ kind, index, commandType: intent.commandType, labelId: intent.labelId,
      ...(intent.extra ? { extra: intent.extra } : {}), ...(intent.targetsKey ? { targetsKey: intent.targetsKey } : {}), ...(intent.field ? { field: intent.field } : {}),
      ...(params ? { params } : {}), ...(carried?.field ? { field: carried.field } : {}) });
  }, [actions, intent, state.selection]);
  const focusedRoll = animation.activeDice;
  // 骰子真的出現在畫面上才開始擲骰聲；點數揭曉與後果都以此為起點。
  const focusedRollId = focusedRoll?.id ?? null;
  useEffect(() => {
    if (focusedRollId) rolls.started(focusedRollId);
  }, [focusedRollId, rolls]);
  // 佇列中仍有骰子（例如後一次擲骰排在前一組特效之後）時，靜態點數也先隱藏。
  const hideStaticDice = focusedRoll !== null || state.dicePresenting;
  useEffect(() => { if (!intent) { setPickerOpen(false); setCluster(null); setPickerTarget(null); } }, [intent]);
  // 新世界重新產生版圖：舊圖上開著的目標清單與重疊群組已失效，一併關閉（意圖仍在，只是換了盤面）。
  const redrawKey = `${seaView?.world?.rerolls ?? 0}:${view?.board.terrain.join(',') ?? ''}`;
  useEffect(() => { setPickerOpen(false); setCluster(null); setPickerTarget(null); }, [redrawKey]);

  if (!view || !boardView) return <p className="muted" data-testid="board-missing">{t('app.loading')}</p>;
  const board = view.board;
  const shownBoard = boardView.board;
  const topology = geometry.topology;
  const setup = view.turn.setup;
  const setupActor = setup ? view.players.find((player) => player.seat === setup.seat) : undefined;
  const epStep = epView(view)?.setupStep ?? null;
  const setupPiece = epStep ? t(`ep.setup.${epStep}`) : setup?.stage === 'harbor' ? t('sf.world.harbor') : setup?.stage === 'robber' ? t('sf.cloth.robber.piece') : setup?.stage === 'building' ? t('play.build.settlement') : t('play.build.road');
  const world = seafarersView(view)?.world ?? null;
  const setupMine = setupActor?.id === selfId;
  const selection = intent && state.connection === 'online' && selfId && state.selection.kind === intent.kind && state.selection.index !== null && intent.targets.includes(state.selection.index)
    ? { kind: intent.kind, index: state.selection.index, playerId: selfId, params: state.selection.params } : null;
  const setupGuide = setup && (
    <section className={`board__setup-guide${setupMine ? ' board__setup-guide--mine' : ''}`} data-testid="setup-guide" aria-live="polite">
      <div className="board__setup-title">
        <GameIcon name={setup.stage === 'harbor' ? 'anchor' : setup.stage === 'building' ? 'home' : 'flag'} size={20} />
        <strong>{setupMine ? t('board.setupPlace', { piece: setupPiece }) : t('board.setupWaiting', { player: setupActor ? nameResolver(setupActor.id) : '—', piece: setupPiece })}</strong>
      </div>
      {setup.stage === 'harbor' && world
        ? <span data-testid="setup-harbor-progress">{t('sf.world.progress', { placed: Math.min(world.placed + 1, world.total), total: world.total })}</span>
        : setup.stage === 'robber'
        ? <span data-testid="setup-robber-guide">{t(setupMine ? 'sf.cloth.robber.choose' : 'sf.cloth.robber.wait', { player: setupActor ? nameResolver(setupActor.id) : '—' })}</span>
        : <>
          <span>{t('board.setupGuide', { round: setup.third ? 3 : setup.round })}</span>
          <span>{t('board.setupProgress', { remaining: setup.remaining })}</span>
        </>}
      {setupMine && <p>{t('board.setupPickTarget')}</p>}
    </section>
  );

  // 視角按鈕：桌機放在工具列；觸控裝置移入顯示設定面板，作為雙指縮放與拖曳旋轉的單點替代操作。
  const zoomReadout = <span className="board__zoom-readout" data-testid="zoom-readout">{t('board.zoomLevel', { percent: Math.round(zoom * 100) })}</span>;
  const zoomIn = (
    <button type="button" className="button button--ghost" data-testid="zoom-in"
      aria-label={t('board.zoomIn')} title={t('board.zoomIn')} onClick={() => controls.setZoom(zoom * 1.25)}>
      <GameIcon name="plus" size={18} />
    </button>
  );
  const zoomOut = (
    <button type="button" className="button button--ghost" data-testid="zoom-out"
      aria-label={t('board.zoomOut')} title={t('board.zoomOut')} onClick={() => controls.setZoom(zoom / 1.25)}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M4 12h16" /></svg>
    </button>
  );
  const rotateLeft = (
    <button type="button" className="button button--ghost" data-testid="rotate-left"
      aria-label={t('board.rotateLeft')} aria-keyshortcuts="[" title={t('board.rotateLeftHint')} disabled={controls.gestureActive}
      onClick={() => controls.rotate(-30)}><GameIcon name="refresh" className="board__rotate-left" size={18} /></button>
  );
  const rotateRight = (
    <button type="button" className="button button--ghost" data-testid="rotate-right"
      aria-label={t('board.rotateRight')} aria-keyshortcuts="]" title={t('board.rotateRightHint')} disabled={controls.gestureActive}
      onClick={() => controls.rotate(30)}><GameIcon name="refresh" size={18} /></button>
  );

  return (
    <div className="board board--side-controls" data-testid="board" data-zoom={zoom} data-camera-azimuth={controls.viewport.azimuthDeg}
      data-camera-elevation={controls.viewport.elevationDeg} ref={boardRef}
      data-requested-renderer={requested} data-effective-renderer={effective} data-quality={quality}
      data-renderer-status={failure ? 'failed' : requested === 'svg' ? 'idle' : effective === 'r3f' ? 'ready' : 'loading'} data-fallback-reason={failure ?? undefined}>
      {setupGuide && (messageHost ? createPortal(setupGuide, messageHost) : setupGuide)}
      <div className="board__toolbar board__toolbar--side" role="group" aria-label={t('board.heading')}>
        <span className="visually-hidden" data-board-aggregate="">{t('board.heading')}</span>
        {!touch && <>{zoomIn}{zoomOut}</>}
        {effective === 'r3f' && !touch && <>{rotateLeft}{rotateRight}</>}
        <button
          type="button"
          className="button button--ghost"
          data-testid="reset-view"
          aria-label={t('board.fitBoard')}
          title={t('board.fitBoard')}
          onClick={controls.fit}
        >
          <GameIcon name="compass" size={18} />
        </button>
        {intent && (
          <button
            type="button"
            className="button board__target-picker-toggle"
            data-testid="open-target-picker"
            data-target-picker-ignore=""
            aria-label={t('board.listTargets')}
            title={t('board.listTargets')}
            aria-expanded={pickerOpen}
            onClick={() => {
              setCluster(null);
              setPickerTarget(null);
              setPickerOpen((open) => !open);
            }}
          >
            <GameIcon name="route" size={18} />
          </button>
        )}
        <details className="board__display-settings">
          <summary data-testid="board-display-settings" aria-label={t('board.rendererSettings')} title={t('board.rendererSettings')}><GameIcon name="settings" size={18} /></summary>
          <div className="board__display-settings-panel">
            <strong>{t('board.rendererSettings')}</strong>
            {touch
              ? <div className="board__settings-step">{zoomReadout}{zoomOut}{zoomIn}</div>
              : zoomReadout}
            {touch && effective === 'r3f' && <div className="board__settings-step" role="group" aria-label={t('board.rotateView')}>
              <span>{t('board.rotateView')}</span>{rotateLeft}{rotateRight}
            </div>}
            {effective === 'r3f' && <>
              <label className="board-camera-angle">
                <span>{t('board.viewingAngle')}</span>
                <input type="range" min={MIN_CAMERA_ELEVATION} max={MAX_CAMERA_ELEVATION} step={1}
                  data-testid="camera-elevation" value={controls.viewport.elevationDeg}
                  aria-label={t('board.viewingAngle')} aria-valuetext={t('board.viewingAngleDegrees', { degrees: Math.round(controls.viewport.elevationDeg ?? 50) })}
                  disabled={controls.gestureActive} onChange={(event) => controls.setElevation(Number(event.target.value))} />
                <output>{Math.round(controls.viewport.elevationDeg ?? 50)}°</output>
              </label>
              <p className="board-camera-hint" data-testid="camera-gesture-hint">{t(touch ? 'board.cameraGestureHintTouch' : 'board.cameraGestureHint')}</p>
            </>}
            <label>{t('board.renderer')}<select data-testid="renderer-select" value={requested} onChange={(event) => changeRenderer(rendererMode(event.target.value))}>
              <option value="svg">{t('board.rendererSvg')}</option><option value="r3f">{t('board.renderer3d')}</option><option value="auto">{t('board.rendererAuto')}</option>
            </select></label>
            <label>{t('board.quality')}<select data-testid="quality-select" value={quality} onChange={(event) => setQuality(qualityMode(event.target.value))}>
              <option value="standard">{t('board.qualityStandard')}</option><option value="low">{t('board.qualityLow')}</option>
            </select></label>
            <p role="status" data-testid="renderer-status">{failure ? t('board.rendererFailed') : requested === 'svg' ? t('board.rendererSvg') : effective === 'r3f' ? t('board.rendererReady') : t('board.rendererLoading')}</p>
            {failure && <button type="button" data-testid="renderer-retry" onClick={() => changeRenderer(requested)}>{t('board.rendererRetry')}</button>}
          </div>
        </details>
        <Legend />
      </div>

      {view.turn.dice && (
        <span className="board__dice" data-presenting={hideStaticDice ? 'true' : undefined} aria-hidden={hideStaticDice ? true : undefined} role="img" aria-label={`${t('play.dice')}: ${view.turn.dice.join(' + ')}`} data-testid="dice-roll-animation">
          {view.turn.dice.map((value, index) => <DieFace className={`board__die${ckView && index === 1 ? ' board__die--red' : ''}`} key={index} value={value} />)}
          <span className="visually-hidden">{t('play.diceResult', { first: view.turn.dice[0], second: view.turn.dice[1], total: view.turn.dice[0] + view.turn.dice[1] })}</span>
        </span>
      )}

      <CitiesKnightsBadge ck={citiesKnightsView(shownCitiesKnights(state))} />

      {focusedRoll && createPortal(
        <DicePresentation key={focusedRoll.id} dice={focusedRoll.dice} mandatory={!!view.pending} />,
        ownedFullscreenElement(boardRef.current, portalRoot) ?? boardRef.current?.closest('[data-testid="game-stage"]') ?? resolvePortalTarget(boardRef.current, portalRoot),
      )}
      <div ref={surfaceRef} className="board__surface" data-testid="board-surface" role="region"
        aria-label={t(effective === 'r3f' ? 'a11y.boardRegion3d' : 'a11y.boardRegion')} tabIndex={0} {...controls.surfaceProps}>
        {requested !== 'svg' && !failure && <div className="board__scene" aria-hidden="true" style={{ opacity: effective === 'r3f' ? 1 : 0 }}>
          <SceneBoundary key={attempt} onUnavailable={unavailable}><Suspense fallback={null}>
            <Scene geometry={geometry} board={shownBoard} players={view.players.map(({ id, seat, color }) => ({ id, seat, color }))} seafarers={seaView} citiesKnights={ckView} explorersPirates={epModule}
              intent={intent} selection={selection} arrivals={animation.arrivals} active={animation.active} viewport={controls.viewport} quality={quality}
              motionAllowed={animation.arrivals.length > 0 || animation.active !== null} onProjection={setProjection} onReady={sceneReady} onUnavailable={unavailable} {...(boardView.modules ? { modules: boardView.modules } : {})} />
          </Suspense></SceneBoundary>
        </div>}
        {effective === 'svg' && <SvgBoard svgRef={svgRef} geometry={geometry} view={boardView} arrivals={animation.arrivals} active={animation.active}
          selection={selection ? state.selection : { ...state.selection, index: null }} selfId={selfId} intent={intent}
          pan={controls.pan} zoom={zoom} viewBoxCenter={viewBoxCenter} nameResolver={nameResolver} />}
        <BoardInspectionLayer key={`${state.game?.gameId}:${geometry.topologyId}:${effective}`}
          geometry={geometry} board={shownBoard} renderer={effective} controls={controls}
          nameOf={nameResolver} fallbackFocusRef={surfaceRef} fog={epFog} />
        <BoardTargetOverlay targets={targets} rect={controls.viewport.rect} selection={selection} board={board} topology={topology} nameOf={nameResolver}
          fog={epFog} renderer={effective} onSelect={selectTarget} consumeSuppressedClick={controls.consumeSuppressedClick}
          fallbackFocusRef={surfaceRef} onCancel={actions.cancelSelection}
          onAmbiguous={(kind, index, candidates) => {
            setPickerTarget({ kind, index });
            setCluster([...candidates]); setPickerOpen(true);
          }} />
      </div>
      {stage && animation.active && anchors && createPortal(<BoardEffects group={animation.active} geometry={geometry} view={view} anchors={anchors} />, stage)}
      {pickerOpen && intent && <TargetPicker geometry={geometry} board={board} topology={topology} kind={intent.kind}
        targets={intent.targets} nameOf={nameResolver} {...(cluster ? { ambiguousOnly: cluster } : {})}
        fog={epFog}
        {...(pickerAnchor ? { anchor: pickerAnchor } : {})}
        onCancel={() => { setPickerOpen(false); setCluster(null); setPickerTarget(null); }}
        onChoose={(index) => selectTarget(intent.kind, index)} />}
    </div>
  );
}
