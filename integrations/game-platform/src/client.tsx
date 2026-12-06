import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { GameEvent, Locale as KatanLocale, RoomMemberView, RoomView } from '@katan/protocol';
import type { GameView } from '@katan/rules';
import {
  AudioProvider,
  BOARD_ATLAS_URL,
  EMPTY_SELECTION,
  KatanTable,
  GameStatsPanel,
  LocaleProvider,
  PortalTargetContext,
  SILENT_AUDIO_ENGINE,
  blocksNewCommands,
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
import {
  TimerRing,
  type GameClientEntry,
  type GameClientModule,
  type Locale,
  type ResultsSummarySeat,
  type TableProps,
  type TableSeat,
} from '@platform/ui-kit';
import type { Outcome } from '@platform/game-sdk';
import { KATAN_MESSAGES } from './messages.ts';
import {
  ENABLED_PROFILES,
  GAME_ID,
  KATAN_QUICK_PHRASES,
  katanModule,
  rulesetIdForProfile,
  type KatanCommand,
  type KatanHostedView,
} from './module.ts';

let sharedAudioEngine: AudioEngine | null = null;
const activeLiveTables = new Set<symbol>();

export function getAudioEngine(): AudioEngine {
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

function enrichView(
  view: KatanHostedView,
  seats: readonly TableSeat[],
  events: GameEvent[],
  readOnly = false,
): GameView {
  const byId = new Map<string, TableSeat>();
  for (const s of seats) byId.set(`p${s.seat}`, s);
  const next: GameView = {
    ...view,
    players: view.players.map((player) => {
      const seat = byId.get(player.id);
      return seat ? { ...player, nickname: seat.name } : player;
    }),
    events,
  };
  if (readOnly) delete next.hints;
  return next;
}

function buildSyntheticRoom(
  view: KatanHostedView,
  seats: readonly TableSeat[],
  selfId: string | null,
  roomId: string,
  gameId: string,
  readOnly = false,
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
    status: readOnly ? 'suspended' : view.result ? 'completed' : 'playing',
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

function mapHostedErrorMessageId(messageKey: string, locale: KatanLocale): string {
  if (messageKey === 'katan.err.E_ALREADY_RESPONDED') return 'error.E_INVALID_COMMAND';
  if (messageKey.startsWith('katan.err.')) {
    const raw = messageKey.slice('katan.err.'.length);
    if (raw === 'bad-command' || raw === 'illegal') return 'error.E_INVALID_COMMAND';
    if (`error.${raw}` in catalogs[locale]) return `error.${raw}`;
  }
  switch (messageKey) {
    case 'platform.err.not-pending':
      return 'error.E_NOT_YOUR_TURN';
    case 'platform.err.not-seated':
      return 'error.E_NOT_SEATED';
    case 'platform.err.left-match':
      return 'error.E_SEAT_WITHDRAWN';
    case 'platform.err.stale-version':
      return 'error.E_STALE_REVISION';
    default:
      return 'error.E_INTERNAL';
  }
}

const RECENT_ACCEPTED_LIMIT = 64;

function resolveAgainstView(
  pending: { commandId: string; baseRevision: number },
  view: KatanHostedView,
  seat: number | null,
): { outcome: 'accepted'; revision: number } | { outcome: 'stale'; revision: number } | null {
  const hit = view.recentAccepted?.find(
    (entry) =>
      entry.opId !== null &&
      entry.opId === pending.commandId &&
      (seat === null || entry.actorSeat === seat) &&
      entry.baseSeq === pending.baseRevision,
  );
  if (hit) return { outcome: 'accepted', revision: hit.seq };
  if (view.seq > pending.baseRevision) {
    const recent = view.recentAccepted ?? [];
    if (
      recent.length < RECENT_ACCEPTED_LIMIT ||
      (recent[0]?.baseSeq ?? view.seq) <= pending.baseRevision
    ) {
      return { outcome: 'stale', revision: view.seq };
    }
  }
  return null;
}

let bridgeNonce = 0;
let commandNonce = 0;

function HostedTableBridge(props: TableProps<KatanHostedView, KatanCommand, GameEvent>) {
  const katanLocale = toKatanLocale(props.locale);
  const mySeat = props.viewer.kind === 'seat' ? props.viewer.seat : null;
  const selfId = mySeat !== null ? `p${mySeat}` : null;
  const readOnly = props.mode === 'replay' || props.viewer.kind !== 'seat';

  const [state, dispatch] = useReducer(tableReducer, undefined, () => initialTableState(katanLocale, ''));
  const stateRef = useRef(state);
  stateRef.current = state;

  const propsRef = useRef(props);
  propsRef.current = props;

  const bridgeIdRef = useRef<string | null>(null);
  if (bridgeIdRef.current === null) {
    bridgeIdRef.current =
      typeof globalThis.crypto?.randomUUID === 'function'
        ? globalThis.crypto.randomUUID()
        : `bridge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${++bridgeNonce}`;
  }
  const inFlightRef = useRef(false);
  const matchEpochRef = useRef(0);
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
    const viewEvents = props.view.events ?? [];
    if (props.mode === 'replay') {
      const merged = mergeEvents(initial, [...viewEvents, ...props.events], props.view.seq);
      liveEventsRef.current = merged;
      return merged;
    }
    if (lastCommittedRef.current.matchTag !== props.view.matchTag || lastCommittedRef.current.mode !== 'live') {
      liveEventsRef.current = mergeEvents(initial, [...viewEvents, ...props.events]);
    } else {
      liveEventsRef.current = mergeEvents(liveEventsRef.current, [...initial, ...viewEvents, ...props.events]);
    }
    return liveEventsRef.current;
  }, [props.view.matchTag, props.view.seq, props.view.initialEvents, props.view.events, props.events, props.eventSeq, props.mode]);

  const enrichedView = useMemo(
    () => enrichView(props.view, props.seats, accumulatedEvents, readOnly),
    [props.view, props.seats, accumulatedEvents, readOnly],
  );

  const syntheticRoom = useMemo(
    () => buildSyntheticRoom(props.view, props.seats, selfId, roomId, gameId, readOnly),
    [props.view, props.seats, selfId, roomId, gameId, readOnly],
  );

  // 將平台傳入的 view / viewer / seats / locale / mode 同步進 Katan 的 TableState
  useLayoutEffect(() => {
    const matchOrModeChanged =
      lastCommittedRef.current.matchTag !== props.view.matchTag ||
      lastCommittedRef.current.mode !== props.mode;
    const resetEpoch =
      matchOrModeChanged ||
      (props.mode === 'replay' && props.view.seq < lastCommittedRef.current.seq);
    if (matchOrModeChanged) {
      matchEpochRef.current += 1;
      inFlightRef.current = false;
      dispatch({ type: 'command', event: { kind: 'clear' } });
      dispatch({ type: 'selection', selection: EMPTY_SELECTION });
    }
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
    const currentCmd = stateRef.current.command;
    if (!matchOrModeChanged && currentCmd?.status === 'unknown') {
      const resolved = resolveAgainstView(currentCmd, props.view, mySeat);
      if (resolved?.outcome === 'accepted') {
        dispatch({
          type: 'command',
          event: {
            kind: 'receipt',
            receipt: {
              commandId: currentCmd.commandId,
              outcome: 'accepted',
              revision: resolved.revision,
              events: [],
            },
          },
        });
        dispatch({ type: 'selection', selection: EMPTY_SELECTION });
      } else if (resolved?.outcome === 'stale') {
        dispatch({
          type: 'command',
          event: {
            kind: 'receipt',
            receipt: {
              commandId: currentCmd.commandId,
              outcome: 'rejected',
              revision: resolved.revision,
              error: { messageId: 'error.E_STALE_REVISION' },
              events: [],
            },
          },
        });
      }
    }
    const handOwnerId =
      selfId ?? (props.viewer.kind === 'omniscient' ? props.view.turn.playerId : null);
    dispatch({ type: 'locale', locale: katanLocale });
    dispatch({
      type: 'session',
      player: handOwnerId
        ? {
            id: handOwnerId,
            nickname: props.seats.find((s) => `p${s.seat}` === handOwnerId)?.name ?? handOwnerId,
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
    mySeat,
    selfId,
    gameId,
    roomId,
    effectiveEpoch,
    syntheticRoom,
    enrichedView,
    props.mode,
    props.view,
    props.events,
    props.eventSeq,
    props.seats,
  ]);

  const audio = useAudio();
  useGameSounds(state, audio);

  const submitCommand = useCallback(async (command: CommandPayload, labelId: string) => {
    const currentProps = propsRef.current;
    const current = stateRef.current;
    if (
      inFlightRef.current ||
      blocksNewCommands(current.command) ||
      currentProps.mode !== 'live' ||
      currentProps.viewer.kind !== 'seat' ||
      current.dicePresenting
    ) {
      return null;
    }
    inFlightRef.current = true;
    const submittedMatchEpoch = matchEpochRef.current;
    const submittedMatchTag = currentProps.view.matchTag;
    const isStaleMatch = () =>
      matchEpochRef.current !== submittedMatchEpoch ||
      propsRef.current.view.matchTag !== submittedMatchTag ||
      propsRef.current.mode !== 'live';
    const baseRevision = current.game?.revision ?? currentProps.view.seq;
    const commandId = `${bridgeIdRef.current}-${++commandNonce}`;
    // 初次送出同意或結算時鎖定當下看到的 offerRevision，確保遇 stale 重試不會靜默套用到改版後的新條款。
    let outboundCommand: CommandPayload = command;
    if (
      (command.type === 'trade.settle' ||
        (command.type === 'trade.respond' && command.response === 'consented')) &&
      command.offerRevision === undefined
    ) {
      const offerId = typeof command.offerId === 'string' ? command.offerId : null;
      const offer = offerId
        ? (current.game?.view.offers ?? currentProps.view.offers).find((candidate) => candidate.id === offerId)
        : undefined;
      if (offer) {
        outboundCommand = { ...command, offerRevision: offer.revision };
      }
    }
    dispatch({
      type: 'command',
      event: { kind: 'begin', commandId, labelId, command: outboundCommand, baseRevision },
    });
    const finishAmbiguousAck = () => {
      if (isStaleMatch()) return null;
      const latestProps = propsRef.current;
      const latestSeat = latestProps.viewer.kind === 'seat' ? latestProps.viewer.seat : null;
      const resolved = resolveAgainstView({ commandId, baseRevision }, latestProps.view, latestSeat);
      if (resolved?.outcome === 'accepted') {
        const receipt = { commandId, outcome: 'accepted' as const, revision: resolved.revision, events: [] };
        dispatch({ type: 'command', event: { kind: 'receipt', receipt } });
        dispatch({ type: 'selection', selection: EMPTY_SELECTION });
        return receipt;
      }
      if (resolved?.outcome === 'stale') {
        const receipt = {
          commandId,
          outcome: 'rejected' as const,
          revision: resolved.revision,
          error: { messageId: 'error.E_STALE_REVISION' },
          events: [],
        };
        dispatch({ type: 'command', event: { kind: 'receipt', receipt } });
        return receipt;
      }
      dispatch({
        type: 'command',
        event: { kind: 'transport-failure', error: { messageId: 'error.E_INTERNAL' } },
      });
      return null;
    };
    try {
      const res = await currentProps.send({ ...outboundCommand, opId: commandId } as KatanCommand);
      if (isStaleMatch()) return null;
      if (res.ok) {
        const receipt = { commandId, outcome: 'accepted' as const, revision: baseRevision, events: [] };
        dispatch({ type: 'command', event: { kind: 'receipt', receipt } });
        dispatch({ type: 'selection', selection: EMPTY_SELECTION });
        return receipt;
      }
      if (res.messageKey === 'platform.err.timeout' || res.messageKey === 'platform.err.network') {
        return finishAmbiguousAck();
      }
      const localeKey = toKatanLocale(propsRef.current.locale);
      const katanMsgKey = mapHostedErrorMessageId(res.messageKey, localeKey);
      const receipt = {
        commandId,
        outcome: 'rejected' as const,
        revision:
          katanMsgKey === 'error.E_STALE_REVISION'
            ? Math.max(
                baseRevision + 1,
                propsRef.current.view.seq + (propsRef.current.view.seq === baseRevision ? 1 : 0),
              )
            : baseRevision,
        error: { messageId: katanMsgKey },
        events: [],
      };
      dispatch({ type: 'command', event: { kind: 'receipt', receipt } });
      return receipt;
    } catch {
      if (isStaleMatch()) return null;
      return finishAmbiguousAck();
    } finally {
      if (matchEpochRef.current === submittedMatchEpoch) {
        inFlightRef.current = false;
      }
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
      refreshSnapshot: async () => {
        const currentCmd = stateRef.current.command;
        if (currentCmd && propsRef.current.view.seq > currentCmd.baseRevision) {
          dispatch({ type: 'command', event: { kind: 'refreshed' } });
        }
      },
      submitCommand,
      resolveCommand: async () => {
        const currentCmd = stateRef.current.command;
        if (!currentCmd || currentCmd.status !== 'unknown') return;
        const latestProps = propsRef.current;
        const latestSeat = latestProps.viewer.kind === 'seat' ? latestProps.viewer.seat : null;
        const resolved = resolveAgainstView(currentCmd, latestProps.view, latestSeat);
        if (resolved?.outcome === 'accepted') {
          dispatch({
            type: 'command',
            event: {
              kind: 'receipt',
              receipt: { commandId: currentCmd.commandId, outcome: 'accepted', revision: resolved.revision, events: [] },
            },
          });
          dispatch({ type: 'selection', selection: EMPTY_SELECTION });
          return;
        }
        if (resolved?.outcome === 'stale') {
          dispatch({
            type: 'command',
            event: {
              kind: 'receipt',
              receipt: {
                commandId: currentCmd.commandId,
                outcome: 'rejected',
                revision: resolved.revision,
                error: { messageId: 'error.E_STALE_REVISION' },
                events: [],
              },
            },
          });
          return;
        }
        // 無法從 recentAccepted 確認（閒置不計時局或環形緩衝已溢位）時清除卡住的 unknown 狀態，避免誤導重試或死鎖。
        dispatch({ type: 'command', event: { kind: 'clear' } });
      },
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

  return (
    <KatanTable
      controller={controller}
      hosted
      readOnly={readOnly}
      revealAllScores={props.viewer.kind === 'omniscient'}
      hostedOverlay={
        <HostedTurnTimers
          mode={props.mode}
          deadlines={props.deadlines}
          banks={props.banks}
          timeBankMs={props.timeBankMs ?? 300_000}
          seats={props.seats}
          serverNow={props.serverNow}
        />
      }
    />
  );
}

function SeatDeadlineBadge({
  name,
  deadline,
  bank,
  bankTotal,
  serverNow,
}: {
  name: string;
  deadline: number;
  bank: number | undefined;
  bankTotal: number;
  serverNow: () => number;
}) {
  const initialTotalRef = useRef<{ deadline: number; total: number }>({
    deadline,
    total: Math.max(1, deadline - serverNow()),
  });
  if (initialTotalRef.current.deadline !== deadline) {
    initialTotalRef.current = { deadline, total: Math.max(1, deadline - serverNow()) };
  }
  // 首次掛載（或換新 deadline）時自 deadline 起算以反映實際已消耗的時間銀行；
  // 僅當同一 deadline 之下伺服器扣款更新了 bank，才將起算點改為 serverNow() 避免雙重扣除。
  // 註：上游平台 MatchActor.deadlines() 目前只下發 (deadline, bank) 而未帶 c.charged，
  // 因此逾期後若於同回合內執行一次動作並立即重新整理網頁，首次掛載無法區分 bank 是否已扣款。
  const anchorRef = useRef<{ deadline: number; bank: number | undefined; since: number }>({
    deadline,
    bank,
    since: deadline,
  });
  if (anchorRef.current.deadline !== deadline) {
    anchorRef.current = {
      deadline,
      bank,
      since: deadline,
    };
  } else if (anchorRef.current.bank !== bank) {
    anchorRef.current = {
      deadline,
      bank,
      since: Math.max(deadline, serverNow()),
    };
  }
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    setNow(serverNow());
    const handle = setInterval(() => setNow(serverNow()), 250);
    return () => clearInterval(handle);
  }, [deadline, bank, serverNow]);

  const remaining = Math.max(0, deadline - now);
  const overtimeSinceAnchor = Math.max(0, now - anchorRef.current.since);
  const liveBank = bank !== undefined ? Math.max(0, bank - overtimeSinceAnchor) : undefined;
  return (
    <div className="hosted-turn-timer__item">
      <TimerRing
        remaining={remaining}
        total={initialTotalRef.current.total}
        bank={liveBank}
        bankTotal={bankTotal}
        size={34}
        label={name}
      />
      <span className="hosted-turn-timer__name">{name}</span>
    </div>
  );
}

function HostedTurnTimers({
  mode,
  deadlines,
  banks,
  timeBankMs,
  seats,
  serverNow,
}: {
  mode: 'live' | 'replay';
  deadlines: Record<number, number>;
  banks: Record<number, number>;
  timeBankMs: number;
  seats: readonly TableSeat[];
  serverNow: () => number;
}) {
  if (mode !== 'live') return null;
  const active = Object.entries(deadlines)
    .map(([key, deadline]) => ({ seat: Number(key), deadline }))
    .filter((entry) => Number.isInteger(entry.seat) && typeof entry.deadline === 'number' && entry.deadline > 0)
    .sort((a, b) => a.seat - b.seat);
  if (active.length === 0) return null;
  return (
    <div className="hosted-turn-timer" data-testid="hosted-turn-timer" aria-live="off">
      {active.map(({ seat, deadline }) => {
        const name = seats.find((s) => s.seat === seat)?.name ?? `#${seat + 1}`;
        return (
          <SeatDeadlineBadge
            key={seat}
            name={name}
            deadline={deadline}
            bank={banks[seat]}
            bankTotal={timeBankMs}
            serverNow={serverNow}
          />
        );
      })}
    </div>
  );
}

export function KatanHostedTable(props: TableProps<KatanHostedView, KatanCommand, GameEvent>) {
  const katanLocale = toKatanLocale(props.locale);
  const storage = useMemo(() => browserStorage(), []);
  const audioEngine = useMemo(() => getAudioEngine(), []);
  const [portalRoot, setPortalRoot] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (props.mode !== 'live') return;
    const token = Symbol('katan-live-table');
    activeLiveTables.add(token);
    audioEngine.setScene('island');
    return () => {
      activeLiveTables.delete(token);
      if (activeLiveTables.size === 0) {
        audioEngine.setScene(null);
      }
    };
  }, [audioEngine, props.mode]);

  return (
    <div ref={setPortalRoot} className="katan-table-root" data-testid="katan-table-root">
      {portalRoot && (
        <PortalTargetContext.Provider value={portalRoot}>
          <LocaleProvider locale={katanLocale}>
            <AudioProvider engine={audioEngine} storage={storage}>
              <HostedTableBridge {...props} />
            </AudioProvider>
          </LocaleProvider>
        </PortalTargetContext.Provider>
      )}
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
  const winnerSeats = outcome.seats.filter((s) => s.result === 'win');
  const winnerSeat = winnerSeats.length === 1 ? winnerSeats[0] : undefined;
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
        {
          value: 'variable',
          labelKey: 'katan.option.setupMode.variable',
          rulesets: ENABLED_PROFILES.filter((p) => p.setupModes.includes('variable')).map((p) => rulesetIdForProfile(p.id)),
        },
        {
          value: 'fixed',
          labelKey: 'katan.option.setupMode.fixed',
          rulesets: ENABLED_PROFILES.filter((p) => p.setupModes.includes('fixed')).map((p) => rulesetIdForProfile(p.id)),
        },
        {
          value: 'official',
          labelKey: 'katan.option.setupMode.official',
          rulesets: ENABLED_PROFILES.filter((p) => p.setupModes.includes('official')).map((p) => rulesetIdForProfile(p.id)),
        },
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
    const titleKey = `katan.ruleset.${view.profileId}`;
    const title = t(titleKey);
    const phaseKey = `katan.summary.phase.${view.turn.phase}`;
    const phase = t(phaseKey);
    return {
      title: title === titleKey ? view.profileId : title,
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
