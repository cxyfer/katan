import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import type { GameEvent, Locale as KatanLocale, RoomMemberView, RoomView } from '@katan/protocol';
import type { GameView } from '@katan/rules';
import {
  AudioProvider,
  BOARD_ATLAS_URL,
  EMPTY_SELECTION,
  KatanTable,
  GameStatsPanel,
  LocaleProvider,
  SILENT_AUDIO_ENGINE,
  browserStorage,
  catalogs,
  createAudioEngine,
  initialTableState,
  tableReducer,
  useAudio,
  useGameSounds,
  type AudioEngine,
  type CommandPayload,
  type TableActions,
  type TableController,
} from '@katan/web/hosted';
import type {
  GameClientEntry,
  GameClientModule,
  Locale,
  ResultsSummarySeat,
  TableProps,
  TableSeat,
} from '@platform/ui-kit';
import type { Outcome } from '@platform/game-sdk';
import { KATAN_MESSAGES } from './messages.ts';
import {
  GAME_ID,
  KATAN_QUICK_PHRASES,
  RULESET_PAIRED,
  katanModule,
  type KatanCommand,
  type KatanHostedView,
} from './module.ts';

let sharedAudioEngine: AudioEngine | null = null;

function getAudioEngine(): AudioEngine {
  if (typeof window === 'undefined') return SILENT_AUDIO_ENGINE;
  if (!sharedAudioEngine) sharedAudioEngine = createAudioEngine();
  return sharedAudioEngine;
}

function toKatanLocale(locale: Locale): KatanLocale {
  return locale === 'zh-TW' ? 'zh-Hant' : 'en';
}

function platformSeatOf(playerId: string): number {
  const n = Number.parseInt(playerId.slice(1), 10);
  return playerId.startsWith('p') && Number.isInteger(n) ? n : 0;
}

function enrichView(view: KatanHostedView, seats: readonly TableSeat[], events: GameEvent[]): GameView {
  const byId = new Map<string, TableSeat>();
  for (const s of seats) byId.set(`p${s.seat}`, s);
  return {
    ...view,
    players: view.players.map((player) => {
      const seat = byId.get(player.id);
      return seat ? { ...player, nickname: seat.name } : player;
    }),
    events,
  };
}

function buildSyntheticRoom(
  view: KatanHostedView,
  seats: readonly TableSeat[],
  selfId: string | null,
  roomId: string,
  gameId: string,
): RoomView {
  const members: RoomMemberView[] = seats.map((s) => {
    const playerId = `p${s.seat}`;
    const gp = view.players.find((p) => p.id === playerId);
    const botLevel = s.bot === 'normal' ? 'standard' : s.bot;
    return {
      playerId,
      nickname: s.name,
      seat: gp?.seat ?? s.seat,
      color: gp?.color ?? 'red',
      ready: true,
      connected: s.connected,
      host: s.seat === 0,
      joinedAt: '',
      bot: s.bot !== null,
      ...(botLevel ? { botLevel } : {}),
      self: playerId === selfId,
    };
  });
  return {
    id: roomId,
    code: 'HOSTED',
    visibility: 'private',
    status: view.result ? 'completed' : 'playing',
    hostId: members[0]?.playerId ?? 'p0',
    profileId: view.profileId,
    setupMode: view.setupMode,
    orderMode: view.orderMode,
    capacity: seats.length,
    policy: {
      turnClockSeconds: 0,
      disconnectGraceSeconds: 120,
      allowAbandonment: true,
      hostSuccession: 'automatic',
    },
    policyRevision: 1,
    members,
    gameId,
    createdAt: '',
    updatedAt: '',
    startBlockers: [],
    pendingPolicy: null,
  };
}

function mergeEvents(existing: readonly GameEvent[], incoming: readonly GameEvent[], maxSeq?: number): GameEvent[] {
  const bySeq = new Map<number, GameEvent>();
  const accept = (ev: GameEvent | undefined): ev is GameEvent =>
    !!ev && typeof ev.seq === 'number' && (maxSeq === undefined || ev.seq <= maxSeq);
  for (const ev of existing) {
    if (accept(ev)) bySeq.set(ev.seq, ev);
  }
  for (const ev of incoming) {
    if (accept(ev)) bySeq.set(ev.seq, ev);
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-200);
}

let commandNonce = 0;

function HostedTableBridge(props: TableProps<KatanHostedView, KatanCommand, GameEvent>) {
  const katanLocale = toKatanLocale(props.locale);
  const selfId = props.viewer.kind === 'seat' ? `p${props.viewer.seat}` : null;

  const [state, dispatch] = useReducer(tableReducer, undefined, () => initialTableState(katanLocale, ''));
  const stateRef = useRef(state);
  stateRef.current = state;

  const propsRef = useRef(props);
  propsRef.current = props;

  const liveEventsRef = useRef<GameEvent[]>([]);
  const lastCommittedRef = useRef<{ matchTag: string; mode: 'live' | 'replay'; seq: number }>({
    matchTag: props.view.matchTag,
    mode: props.mode,
    seq: props.view.seq,
  });
  const replayEpochRef = useRef(0);
  const syncGenRef = useRef(0);

  // 重播往回跳步（view.seq 變小）或切換模式/對局時遞增 epoch，避免 tableReducer 依同 gameId 丟棄舊 seq 快照。
  const needsEpochReset =
    lastCommittedRef.current.matchTag !== props.view.matchTag ||
    lastCommittedRef.current.mode !== props.mode ||
    (props.mode === 'replay' && props.view.seq < lastCommittedRef.current.seq);
  const effectiveEpoch = replayEpochRef.current + (needsEpochReset ? 1 : 0);

  const gameId =
    props.mode === 'replay'
      ? `hosted-${props.view.matchTag || 'katan'}:replay-${effectiveEpoch}`
      : `hosted-${props.view.matchTag || 'katan'}`;
  const roomId = `room-${props.view.matchTag || 'katan'}`;

  const accumulatedEvents = useMemo(() => {
    const initial = props.view.initialEvents ?? [];
    if (props.mode === 'replay') {
      const merged = mergeEvents(initial, props.events, props.view.seq);
      liveEventsRef.current = merged;
      return merged;
    }
    if (lastCommittedRef.current.matchTag !== props.view.matchTag || lastCommittedRef.current.mode !== 'live') {
      liveEventsRef.current = mergeEvents(initial, props.events);
    } else {
      liveEventsRef.current = mergeEvents(liveEventsRef.current, [...initial, ...props.events]);
    }
    return liveEventsRef.current;
  }, [props.view.matchTag, props.view.seq, props.view.initialEvents, props.events, props.eventSeq, props.mode]);

  const enrichedView = useMemo(
    () => enrichView(props.view, props.seats, accumulatedEvents),
    [props.view, props.seats, accumulatedEvents],
  );

  const syntheticRoom = useMemo(
    () => buildSyntheticRoom(props.view, props.seats, selfId, roomId, gameId),
    [props.view, props.seats, selfId, roomId, gameId],
  );

  // 將平台傳入的 view / viewer / seats / locale / mode 同步進 Katan 的 TableState
  useEffect(() => {
    const resetEpoch =
      lastCommittedRef.current.matchTag !== props.view.matchTag ||
      lastCommittedRef.current.mode !== props.mode ||
      (props.mode === 'replay' && props.view.seq < lastCommittedRef.current.seq);
    if (resetEpoch) {
      replayEpochRef.current = effectiveEpoch;
      syncGenRef.current += 1;
      dispatch({ type: 'game-sync', cause: 'open', generation: syncGenRef.current });
    }
    lastCommittedRef.current = {
      matchTag: props.view.matchTag,
      mode: props.mode,
      seq: props.view.seq,
    };
    dispatch({ type: 'locale', locale: katanLocale });
    dispatch({
      type: 'session',
      player: selfId
        ? {
            id: selfId,
            nickname: props.seats.find((s) => `p${s.seat}` === selfId)?.name ?? selfId,
            locale: katanLocale,
            createdAt: '',
          }
        : null,
    });
    dispatch({
      type: 'connection',
      connection: props.mode === 'replay' ? 'offline' : 'online',
    });
    dispatch({ type: 'room', room: syntheticRoom });
    dispatch({
      type: 'snapshot',
      snapshot: {
        gameId,
        roomId,
        revision: props.view.seq,
        view: enrichedView,
      },
      cause: resetEpoch ? 'open' : 'snapshot',
      generation: syncGenRef.current,
    });
    if (props.mode === 'live' && props.events.length > 0) {
      dispatch({
        type: 'events',
        events: props.events,
        gameId,
        revision: props.view.seq,
      });
    }
  }, [
    katanLocale,
    selfId,
    gameId,
    roomId,
    effectiveEpoch,
    syntheticRoom,
    enrichedView,
    props.mode,
    props.view.matchTag,
    props.view.seq,
    props.events,
    props.eventSeq,
    props.seats,
  ]);

  const audio = useAudio();
  useGameSounds(state, audio);

  const submitCommand = useCallback(async (command: CommandPayload, labelId: string) => {
    const currentProps = propsRef.current;
    if (currentProps.mode === 'replay') return null;
    const current = stateRef.current;
    if (current.dicePresenting) return null;
    const baseRevision = current.game?.revision ?? currentProps.view.seq;
    const commandId = `hosted-cmd-${++commandNonce}`;
    dispatch({
      type: 'command',
      event: { kind: 'begin', commandId, labelId, command, baseRevision },
    });
    try {
      const res = await currentProps.send(command as KatanCommand);
      if (res.ok) {
        const receipt = { commandId, outcome: 'accepted' as const, revision: baseRevision, events: [] };
        dispatch({ type: 'command', event: { kind: 'receipt', receipt } });
        dispatch({ type: 'selection', selection: EMPTY_SELECTION });
        return receipt;
      }
      const localeKey = toKatanLocale(currentProps.locale);
      const rawCode = res.messageKey.startsWith('katan.err.') ? res.messageKey.slice('katan.err.'.length) : null;
      const katanMsgKey = rawCode && `error.${rawCode}` in catalogs[localeKey] ? `error.${rawCode}` : currentProps.t(res.messageKey);
      const receipt = {
        commandId,
        outcome: 'rejected' as const,
        revision: baseRevision,
        error: { messageId: katanMsgKey },
        events: [],
      };
      dispatch({ type: 'command', event: { kind: 'receipt', receipt } });
      return receipt;
    } catch {
      dispatch({
        type: 'command',
        event: { kind: 'transport-failure', error: { messageId: 'error.E_NETWORK' } },
      });
      return null;
    }
  }, []);

  const confirmSelection = useCallback(async () => {
    const { selection } = stateRef.current;
    if (!selection.commandType || selection.index === null || !selection.kind) return;
    const field = selection.field ?? (selection.kind === 'vertex' ? 'vertex' : selection.kind === 'edge' ? 'edge' : 'hex');
    const payload: CommandPayload = {
      ...selection.extra,
      ...selection.params,
      type: selection.commandType,
      [field]: selection.index,
    };
    await submitCommand(payload, selection.labelId ?? selection.commandType);
  }, [submitCommand]);

  const actions = useMemo<TableActions>(() => {
    const noopAsync = async () => undefined;
    const noopBool = async () => false;
    return {
      bootstrap: noopAsync,
      setLocale: () => undefined,
      submitNickname: noopAsync,
      refreshRooms: noopAsync,
      createRoom: noopAsync,
      joinRoom: noopAsync,
      takeSeat: noopAsync,
      setReady: noopAsync,
      updateSettings: noopAsync,
      addBot: async () => null,
      removeBot: noopAsync,
      proposePolicy: noopAsync,
      respondPolicy: noopAsync,
      startGame: noopAsync,
      leaveRoom: noopAsync,
      closeRoom: noopAsync,
      openGame: noopAsync,
      refreshSnapshot: noopAsync,
      submitCommand,
      resolveCommand: noopAsync,
      retryCommand: async () => {
        const pending = stateRef.current.command;
        if (pending?.status === 'rejected') {
          await submitCommand(pending.command, pending.labelId);
        }
      },
      clearCommand: () => dispatch({ type: 'command', event: { kind: 'clear' } }),
      saveGame: noopAsync,
      suspendGame: noopBool,
      respondSuspend: noopAsync,
      proposeRegenerate: noopBool,
      respondRegenerate: noopAsync,
      endGame: noopBool,
      respondAbandon: noopAsync,
      withdrawGame: noopBool,
      retractWithdrawal: noopBool,
      resumeTable: noopAsync,
      loadChat: noopAsync,
      sendChat: noopAsync,
      retryChat: noopAsync,
      setChatDraft: () => undefined,
      toggleMute: (playerId) =>
        dispatch({
          type: 'chat',
          event: { kind: stateRef.current.chat.muted.includes(playerId) ? 'unmute' : 'mute', playerId },
        }),
      setTradeAutoDecline: (value) => dispatch({ type: 'trade-auto-decline', value }),
      markNewsSeen: () => undefined,
      selectTarget: (selection) => dispatch({ type: 'selection', selection }),
      setDevCardChoice: (choice) => dispatch({ type: 'dev-card-choice', choice }),
      cancelSelection: () => dispatch({ type: 'selection', selection: EMPTY_SELECTION }),
      confirmSelection,
      setDrawer: (drawer) => dispatch({ type: 'drawer', drawer }),
      reclaimControl: noopAsync,
    };
  }, [submitCommand, confirmSelection]);

  const controller = useMemo<TableController>(() => ({ state, dispatch, actions }), [state, actions]);

  return <KatanTable controller={controller} hosted />;
}

export function KatanHostedTable(props: TableProps<KatanHostedView, KatanCommand, GameEvent>) {
  const katanLocale = toKatanLocale(props.locale);
  const storage = useMemo(() => browserStorage(), []);
  const audioEngine = useMemo(() => getAudioEngine(), []);

  return (
    <div className="katan-table-root" data-testid="katan-table-root">
      <LocaleProvider locale={katanLocale}>
        <AudioProvider engine={audioEngine} storage={storage} scene={props.mode === 'live' ? 'island' : null}>
          <HostedTableBridge {...props} />
        </AudioProvider>
      </LocaleProvider>
    </div>
  );
}

export function KatanResultsSummary({
  outcome,
  seats,
  view,
  locale,
  t,
}: {
  outcome: Outcome;
  seats: ResultsSummarySeat[];
  view?: KatanHostedView;
  locale: Locale;
  t: TableProps['t'];
}) {
  const katanLocale = toKatanLocale(locale);
  const winnerSeat = outcome.seats.find((s) => s.result === 'win');
  const winnerName = winnerSeat ? (seats.find((s) => s.seat === winnerSeat.seat)?.name ?? `#${winnerSeat.seat + 1}`) : null;
  const winnerScore = winnerSeat ? (outcome.stats?.[winnerSeat.seat]?.victoryPoints ?? 10) : null;

  const bots = useMemo(() => {
    const map = new Map<string, 'easy' | 'standard' | 'hard' | null>();
    for (const s of seats) {
      if (s.bot !== null) map.set(`p${s.seat}`, s.bot === 'normal' ? 'standard' : s.bot);
    }
    return map;
  }, [seats]);

  const enriched = useMemo(
    () =>
      view
        ? enrichView(
            view,
            seats.map((s) => ({ ...s, connected: true, autopilot: false, left: false })),
            view.events ?? [],
          )
        : null,
    [view, seats],
  );

  return (
    <div className="katan-table-root katan-table-root--summary" data-testid="katan-results-summary">
      <p className="results__summary">
        {winnerName !== null && winnerScore !== null
          ? t('katan.summary.winner', { name: winnerName, score: winnerScore })
          : t(outcome.summaryKey)}
      </p>
      {enriched?.stats && (
        <LocaleProvider locale={katanLocale}>
          <GameStatsPanel view={enriched} bots={bots} />
        </LocaleProvider>
      )}
    </div>
  );
}

export function KatanRulesHelp({ t }: { locale: Locale; t: TableProps['t'] }) {
  return (
    <div className="katan-table-root katan-table-root--summary katan-rules-help" data-testid="katan-rules-help">
      <h3>{t('katan.rules.title')}</h3>
      <ul>
        <li>{t('katan.rules.goal')}</li>
        <li>{t('katan.rules.setup')}</li>
        <li>{t('katan.rules.turn')}</li>
        <li>{t('katan.rules.seven')}</li>
        <li>{t('katan.rules.costs')}</li>
        <li>{t('katan.rules.awards')}</li>
        <li>{t('katan.rules.paired')}</li>
      </ul>
    </div>
  );
}

export const katanClient: GameClientModule<KatanHostedView, KatanCommand, GameEvent> = {
  id: GAME_ID,
  nameKey: 'katan.name',
  taglineKey: 'katan.tagline',
  Table: KatanHostedTable,
  RulesHelp: KatanRulesHelp,
  ResultsSummary: KatanResultsSummary,
  messages: KATAN_MESSAGES,
  quickPhrases: KATAN_QUICK_PHRASES,
  optionFields: [
    {
      key: 'setupMode',
      labelKey: 'katan.option.setupMode',
      type: 'select',
      default: 'variable',
      options: [
        { value: 'variable', labelKey: 'katan.option.setupMode.variable' },
        { value: 'fixed', labelKey: 'katan.option.setupMode.fixed' },
        { value: 'official', labelKey: 'katan.option.setupMode.official', rulesets: [RULESET_PAIRED] },
      ],
    },
    {
      key: 'orderMode',
      labelKey: 'katan.option.orderMode',
      type: 'select',
      default: 'random',
      options: [
        { value: 'random', labelKey: 'katan.option.orderMode.random' },
        { value: 'join', labelKey: 'katan.option.orderMode.join' },
      ],
    },
  ],
  async preload(): Promise<void> {
    if (typeof Image === 'undefined') return;
    await new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => resolve();
      img.onerror = () => resolve();
      img.src = BOARD_ATLAS_URL;
    });
  },
  formatStat(_key, value, locale) {
    if (typeof value === 'number') return value.toLocaleString(locale);
    return String(value);
  },
  summary(view, t) {
    const title = t(view.rulesetId === RULESET_PAIRED ? 'katan.ruleset.base-paired-2025' : 'katan.ruleset.base-2025');
    const phaseKey = `katan.summary.phase.${view.turn.phase}`;
    const phase = t(phaseKey);
    return {
      title,
      detail: t('katan.summary.detail', {
        target: view.victoryTarget,
        phase: phase === phaseKey ? view.turn.phase : phase,
      }),
    };
  },
};

export { platformSeatOf };

const entry: GameClientEntry = {
  client: katanClient,
  rules: [katanModule],
};

export default entry;
