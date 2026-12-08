import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  GAME_ORDER_MODES,
  profileView,
  type GameEvent,
  type GameOrderMode,
  type Locale as KatanLocale,
  type ProfileView,
  type RoomMemberView,
  type RoomView,
} from '@katan/protocol';
import { PLAYER_COLORS, type GameView, type PlayerColor, type SetupMode } from '@katan/rules';
import { botLevelsFor } from '@katan/bots';
import {
  AudioProvider,
  BOARD_ATLAS_URL,
  BotBadge,
  Dialog,
  EMPTY_SELECTION,
  GameBrand,
  GameIcon,
  GameStatsPanel,
  HelpPanel,
  KatanTable,
  LocaleProvider,
  PortalTargetContext,
  PregameScene,
  ResultScreen,
  RulesetSelector,
  SEAT_COLORS,
  SILENT_AUDIO_ENGINE,
  SeatColorPicker,
  SoundSettings,
  blocksNewCommands,
  browserStorage,
  catalogs,
  createAudioEngine,
  initialTableState,
  resolveRuleset,
  selectionFromProfile,
  tableReducer,
  useAudio,
  useGameSounds,
  useT as useKatanT,
  type AudioEngine,
  type CommandPayload,
  type SeatColor,
  type TableActions,
  type TableController,
} from '@katan/web/hosted';
import {
  PlatformChatDrawer,
  PlatformMenuButton,
  PlatformReplayBar,
  PlatformStatusBanner,
  TimerRing,
  usePlatformHost,
  type GameClientEntry,
  type GameClientModule,
  type Locale,
  type MatchController,
  type ResultsPageProps,
  type ResultsSummarySeat,
  type RoomController,
  type RoomSeatView,
  type TableProps,
  type TableSeat,
} from '@platform/ui-kit';
import type { BotLevel as SdkBotLevel, Outcome, TimingPreset } from '@platform/game-sdk';
import './hosted-pages.css';
import { KATAN_MESSAGES } from './messages.ts';
import {
  ENABLED_PROFILES,
  GAME_ID,
  KATAN_QUICK_PHRASES,
  katanModule,
  profileForRulesetId,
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

export function KatanRulesHelp({
  locale,
  profileId: explicitProfileId,
}: {
  locale: Locale;
  t?: TableProps['t'];
  profileId?: string;
}) {
  const host = usePlatformHost();
  const activeRulesetId = host?.match?.rulesetId ?? host?.room?.room.settings.rulesetId;
  const resolvedProfileId =
    explicitProfileId ?? (activeRulesetId ? profileForRulesetId(activeRulesetId)?.id : undefined) ?? 'base-2025';
  const katanLocale = toKatanLocale(locale);

  return (
    <div className="katan-table-root katan-table-root--summary katan-rules-help" data-testid="katan-rules-help">
      <LocaleProvider locale={katanLocale}>
        <HelpPanel profileId={resolvedProfileId} />
      </LocaleProvider>
    </div>
  );
}

const TIMING_PRESETS: readonly TimingPreset[] = ['untimed', 'relaxed', 'standard', 'fast'];

function isSeatColor(value: unknown): value is SeatColor {
  return typeof value === 'string' && (SEAT_COLORS as readonly string[]).includes(value);
}

function sdkBotToKatan(level: SdkBotLevel): 'easy' | 'standard' | 'hard' {
  return level === 'normal' ? 'standard' : level;
}

function seatMetaColor(seat: RoomSeatView): SeatColor | null {
  const raw = seat.meta?.color;
  return isSeatColor(raw) ? raw : null;
}

function fallbackPreviewColor(seats: readonly RoomSeatView[], seatIndex: number): PlayerColor {
  const used = new Set<string>();
  for (const s of seats) {
    const c = seatMetaColor(s);
    if (c) used.add(c);
  }
  const available = PLAYER_COLORS.filter((c) => !used.has(c));
  const seat = seats.find((s) => s.seat === seatIndex);
  const explicit = seat ? seatMetaColor(seat) : null;
  if (explicit) return explicit;
  let unassignedRank = 0;
  for (const s of seats) {
    if (s.seat === seatIndex) break;
    if ((s.user || s.bot) && !seatMetaColor(s)) unassignedRank += 1;
  }
  return available[unassignedRank] ?? PLAYER_COLORS[seatIndex % PLAYER_COLORS.length]!;
}

const ALL_PROFILE_VIEWS: readonly ProfileView[] = ENABLED_PROFILES.map((profile) =>
  profileView(profile, { botLevels: botLevelsFor(profile) }),
);

function KatanRoomPageInner({ controller }: { controller: RoomController }) {
  const kt = useKatanT();
  const { room, me, selfSeat, isHost, canStart, startBlockers, botLevelsForCurrentRuleset, t } = controller;
  const [chatOpen, setChatOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [copiedMode, setCopiedMode] = useState<'code' | 'link' | null>(null);
  const [selectedBotLevel, setSelectedBotLevel] = useState<SdkBotLevel>(() => botLevelsForCurrentRuleset[0] ?? 'easy');

  const availableProfileViews = useMemo(() => {
    if (!controller.availableRulesets.length) return ALL_PROFILE_VIEWS;
    const allowedIds = new Set(controller.availableRulesets.map((r) => r.id));
    const filtered = ALL_PROFILE_VIEWS.filter((p) => allowedIds.has(rulesetIdForProfile(p.id)));
    return filtered.length > 0 ? filtered : ALL_PROFILE_VIEWS;
  }, [controller.availableRulesets]);

  const currentProfile = useMemo(
    () =>
      profileForRulesetId(room.settings.rulesetId) ??
      ENABLED_PROFILES.find((p) => p.id === 'base-2025') ??
      ENABLED_PROFILES[0]!,
    [room.settings.rulesetId],
  );

  const selection = useMemo(
    () =>
      selectionFromProfile({
        expansions: [...currentProfile.expansions],
        scenario: currentProfile.scenario,
        variants: [...currentProfile.variants],
      }),
    [currentProfile],
  );
  const resolved = useMemo(
    () =>
      resolveRuleset(availableProfileViews, {
        expansionKey: selection.expansionKey,
        scenarioKey: selection.scenarioKey,
        playerCount: room.settings.seats,
      }),
    [availableProfileViews, selection.expansionKey, selection.scenarioKey, room.settings.seats],
  );

  const currentOptions = room.settings.gameOptions ?? {};
  const rawSetupMode = currentOptions.setupMode;
  const currentSetupMode: SetupMode =
    typeof rawSetupMode === 'string' && (currentProfile.setupModes as readonly string[]).includes(rawSetupMode)
      ? (rawSetupMode as SetupMode)
      : currentProfile.setupModes.includes('variable')
        ? 'variable'
        : currentProfile.setupModes[0]!;
  const rawOrderMode = currentOptions.orderMode;
  const currentOrderMode: GameOrderMode =
    rawOrderMode === 'join' || rawOrderMode === 'random' ? rawOrderMode : 'random';

  const effectiveBotLevel: SdkBotLevel | null = botLevelsForCurrentRuleset.includes(selectedBotLevel)
    ? selectedBotLevel
    : (botLevelsForCurrentRuleset[0] ?? null);

  const occupiedSeats = useMemo(() => room.seats.filter((s) => s.user !== null || s.bot !== null), [room.seats]);
  const emptySeats = useMemo(() => room.seats.filter((s) => s.user === null && s.bot === null), [room.seats]);
  const firstEmptySeat = emptySeats[0]?.seat ?? null;
  const isWaiting = room.state === 'waiting';
  const canEditRoom = isWaiting && !room.resume;
  const reservedForSeat = useCallback(
    (seatIndex: number) => room.resume?.reserved.find((r) => r.seat === seatIndex) ?? null,
    [room.resume],
  );

  const applyResolvedRuleset = useCallback(
    (nextSelection: { expansionKey?: string; scenarioKey?: string; playerCount?: number }) => {
      const next = resolveRuleset(availableProfileViews, nextSelection);
      if (!next.profile) return;
      const nextRulesetId = rulesetIdForProfile(next.profile.id);
      const rulesetChanged = nextRulesetId !== room.settings.rulesetId;
      const seatsChanged = next.playerCount !== null && next.playerCount !== room.settings.seats;
      const needsSetupReset = !next.profile.setupModes.includes(currentSetupMode);
      const nextOptions = needsSetupReset
        ? {
            ...currentOptions,
            setupMode: (next.profile.setupModes.includes('variable')
              ? 'variable'
              : next.profile.setupModes[0]!) as SetupMode,
            orderMode: currentOrderMode,
          }
        : undefined;

      if (rulesetChanged && !seatsChanged && !nextOptions) {
        controller.setRuleset(nextRulesetId);
      } else if (!rulesetChanged && seatsChanged && !nextOptions && next.playerCount !== null) {
        controller.setSeats(next.playerCount);
      } else if (rulesetChanged || seatsChanged || nextOptions) {
        controller.setSettings({
          ...(rulesetChanged ? { rulesetId: nextRulesetId } : {}),
          ...(seatsChanged && next.playerCount !== null ? { seats: next.playerCount } : {}),
          ...(nextOptions ? { gameOptions: nextOptions } : {}),
        });
      }
    },
    [
      availableProfileViews,
      controller,
      currentOptions,
      currentOrderMode,
      currentSetupMode,
      room.settings.rulesetId,
      room.settings.seats,
    ],
  );

  const copyInvite = useCallback(
    async (mode: 'code' | 'link') => {
      try {
        if (mode === 'code') await controller.copyInviteCode();
        else await controller.copyInviteLink();
        setCopiedMode(mode);
        window.setTimeout(() => setCopiedMode((prev) => (prev === mode ? null : prev)), 2000);
      } catch {
        setCopiedMode(null);
      }
    },
    [controller],
  );

  const closeRules = useCallback(() => setRulesOpen(false), []);
  const unreadChat = controller.chat.unreadCount;

  return (
    <main className="screen screen--lobby pregame" id="main" data-hosted="true">
      <PregameScene />
      <header className="pregame__topbar">
        <GameBrand compact />
        <div className="pregame__topbar-end katan-room-page__topbar-actions">
          <SoundSettings />
          <button
            type="button"
            className="button button--ghost button--small"
            data-testid="room-open-rules"
            onClick={() => setRulesOpen(true)}
          >
            <GameIcon name="book" size={16} />
            {kt('play.help')}
          </button>
          <button
            type="button"
            className="button button--ghost button--small"
            data-testid="room-open-chat"
            onClick={() => {
              setChatOpen(true);
              controller.chat.markRead();
            }}
          >
            {t('match.chat')}
            {unreadChat > 0 && <span className="katan-room-page__badge">{unreadChat}</span>}
          </button>
        </div>
      </header>

      <div className="lobby__layout">
        {controller.connectionState !== 'open' && (
          <div className="notice notice--warning katan-room-conn" role="status" data-testid="room-connection-banner">
            {t(`conn.${controller.connectionState}`)}
          </div>
        )}

        <div className="lobby__heading">
          <h1 className="lobby__title">{kt('island.lobby.title')}</h1>
          <p className="lobby__description">{kt('island.lobby.description')}</p>
          <ul className="lobby__summary" aria-label={kt('lobby.rulesSummary')}>
            <li><GameIcon name="book" size={15} />{kt(`profile.${currentProfile.id}`)}</li>
            <li><GameIcon name="mountain" size={15} />{kt(`lobby.setupMode.${currentSetupMode}`)}</li>
            <li><GameIcon name="flag" size={15} />{kt('lobby.orderModeSummary', { mode: kt(`lobby.orderMode.${currentOrderMode}`) })}</li>
            <li><GameIcon name={room.settings.visibility === 'public' ? 'globe' : 'key'} size={15} />{kt(`lobby.visibility.${room.settings.visibility}`)}</li>
          </ul>
        </div>

        <div className="lobby__main">
          <section className="plaque lobby-players" aria-labelledby="seats-heading">
            <div className="section-heading">
              <span className="section-heading__icon"><GameIcon name="users" size={25} /></span>
              <div className="section-heading__copy"><h2 id="seats-heading">{kt('lobby.members')}</h2></div>
              <span className="lobby__seat-count">{occupiedSeats.length}/{room.settings.seats}</span>
            </div>

            <div className="lobby__seats">
              <ul className="seat-list lobby__occupied" data-testid="lobby-seats">
                {room.seats.map((seat) => {
                  const occupied = seat.user !== null || seat.bot !== null;
                  if (!occupied) {
                    const reserved = reservedForSeat(seat.seat);
                    const canSitHere =
                      !selfSeat &&
                      isWaiting &&
                      (!room.resume || (reserved !== null && reserved.userId === me.id));
                    return (
                      <li key={seat.seat} className="lobby-seat lobby-seat--empty" data-testid={`empty-seat-${seat.seat}`}>
                        <span className="lobby-seat__avatar"><GameIcon name="users" size={28} /></span>
                        <p className="lobby-seat__number muted">{kt('island.lobby.seatNumber', { number: seat.seat + 1 })}</p>
                        <h3 className="lobby-seat__name">{reserved ? reserved.name : kt('lobby.emptySeat')}</h3>
                        <div className="form-actions">
                          {canSitHere && (
                            <button
                              type="button"
                              className="button button--primary button--small"
                              data-testid={`sit-seat-${seat.seat}`}
                              onClick={() => controller.sit(seat.seat)}
                            >
                              {t('room.sit')}
                            </button>
                          )}
                          {isHost && canEditRoom && effectiveBotLevel && (
                            <button
                              type="button"
                              className="button button--ghost button--small"
                              data-testid={`add-bot-seat-${seat.seat}`}
                              onClick={() => controller.addBot(seat.seat, effectiveBotLevel)}
                            >
                              <GameIcon name="bot" size={14} />{kt('lobby.bots.add')}
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  }

                  const isSelf = seat.user?.id === me.id;
                  const isSeatHost = seat.user?.id === room.hostId;
                  const explicitColor = seatMetaColor(seat);
                  const displayColor = explicitColor ?? fallbackPreviewColor(room.seats, seat.seat);
                  const canPickColor = canEditRoom && (isSelf || (isHost && seat.bot !== null));
                  const takenByOthers = new Set<string>();
                  for (const other of room.seats) {
                    if (other.seat === seat.seat) continue;
                    if (!other.user && !other.bot) continue;
                    const c = seatMetaColor(other);
                    if (c) takenByOthers.add(c);
                  }
                  const name = seat.user?.name ?? `${kt('lobby.bots.title')} #${seat.seat + 1}`;

                  return (
                    <li
                      key={seat.seat}
                      className={`seat lobby-seat lobby-seat--${displayColor}${seat.bot ? ' lobby-seat--bot' : seat.ready ? ' lobby-seat--ready' : ''}${isSelf ? ' lobby-seat--self' : ''}`}
                      data-testid={`member-${seat.seat}`}
                      data-bot={seat.bot ? 'true' : undefined}
                      data-color={explicitColor ?? ''}
                    >
                      <span className="lobby-seat__avatar" aria-hidden="true">
                        {seat.bot
                          ? <GameIcon name="bot" size={26} />
                          : Array.from(name.trim()).slice(0, 2).join('').toUpperCase()}
                      </span>
                      <p className="lobby-seat__number muted">{kt('island.lobby.seatNumber', { number: seat.seat + 1 })}</p>
                      <h3 className="seat__name lobby-seat__name">
                        {name}{isSelf ? ` (${kt('app.you')})` : ''}
                      </h3>
                      <p className="lobby-seat__meta muted">
                        {kt(`lobby.color.${displayColor}`)}
                        {isSeatHost && <span className="lobby-seat__host"><GameIcon name="crown" size={16} />{kt('app.host')}</span>}
                      </p>
                      {seat.bot ? (
                        <div className="lobby-seat__status">
                          <BotBadge level={sdkBotToKatan(seat.bot)} testId={`bot-badge-${seat.seat}`} />
                          {isHost && canEditRoom && (
                            <button
                              type="button"
                              className="button button--ghost button--small lobby-seat__remove"
                              data-testid={`remove-bot-${seat.seat}`}
                              aria-label={kt('lobby.bots.removeLabel', { name })}
                              onClick={() => controller.removeBot(seat.seat)}
                            >
                              <GameIcon name="close" size={14} />{kt('lobby.bots.remove')}
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="lobby-seat__status">
                          <span className={`status-tag${seat.ready ? ' status-tag--ready' : ''}`}>
                            <GameIcon name={seat.ready ? 'check' : 'compass'} size={15} />
                            {seat.ready ? kt('lobby.ready') : kt('lobby.notReady')}
                          </span>
                          <span className="lobby-seat__connection muted">
                            {seat.connected ? kt('lobby.connected') : kt('lobby.disconnected')}
                          </span>
                        </div>
                      )}
                      {canPickColor && (
                        <div className="katan-room-seat-picker">
                          <SeatColorPicker
                            taken={takenByOthers}
                            selected={explicitColor}
                            legend={t('katan.field.preferredColor')}
                            testIdPrefix={`seat-${seat.seat}-color`}
                            onSelect={(color) => controller.setSeatMeta(seat.seat, { color })}
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>

            {isHost && canEditRoom && botLevelsForCurrentRuleset.length > 0 && (
              <div className="lobby-bots" role="group" aria-labelledby="lobby-bots-heading" data-testid="lobby-bots">
                <h3 id="lobby-bots-heading" className="lobby-bots__title">
                  <GameIcon name="bot" size={16} />{kt('lobby.bots.title')}
                </h3>
                <div className="field field--inline">
                  <label htmlFor="lobby-bot-level">{kt('lobby.bots.level')}</label>
                  <select
                    id="lobby-bot-level"
                    data-testid="lobby-bot-level"
                    value={effectiveBotLevel ?? ''}
                    onChange={(event) => setSelectedBotLevel(event.target.value as SdkBotLevel)}
                  >
                    {botLevelsForCurrentRuleset.map((level) => (
                      <option key={level} value={level}>
                        {kt(`bot.level.${sdkBotToKatan(level)}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lobby-bots__actions">
                  <button
                    type="button"
                    className="button"
                    data-testid="add-bot"
                    disabled={firstEmptySeat === null || !effectiveBotLevel}
                    onClick={() => {
                      if (firstEmptySeat !== null && effectiveBotLevel) {
                        controller.addBot(firstEmptySeat, effectiveBotLevel);
                      }
                    }}
                  >
                    <GameIcon name="plus" />{kt('lobby.bots.add')}
                  </button>
                </div>
                {firstEmptySeat === null && <p className="muted lobby-bots__full">{kt('lobby.bots.full')}</p>}
              </div>
            )}

            {selfSeat && isWaiting && (
              <div className="form-actions">
                <button
                  type="button"
                  className={`button${selfSeat.ready ? '' : ' button--primary'}`}
                  data-testid="toggle-ready"
                  aria-pressed={selfSeat.ready}
                  onClick={() => controller.toggleReady()}
                >
                  <GameIcon name="check" />
                  {selfSeat.ready ? kt('lobby.markNotReady') : kt('lobby.markReady')}
                </button>
                <button
                  type="button"
                  className="button button--ghost"
                  data-testid="stand-seat"
                  onClick={() => controller.stand()}
                >
                  {t('room.stand')}
                </button>
              </div>
            )}
          </section>
          {currentProfile.paired && <p className="lobby__paired-note">{kt('lobby.pairedNote')}</p>}
        </div>

        <div className="lobby__aside">
          <section className="lobby-invite" aria-labelledby="invite-heading">
            <h2 id="invite-heading" className="lobby-invite__label">{kt('lobby.inviteCode')}</h2>
            <p className="lobby-invite__code"><code data-testid="room-code">{room.code}</code></p>
            <div className="lobby-invite__actions">
              <button
                type="button"
                className="button button--ghost button--small"
                data-testid="copy-invite-code"
                onClick={() => void copyInvite('code')}
              >
                <GameIcon name={copiedMode === 'code' ? 'check' : 'copy'} size={16} />{kt('lobby.copyInvite')}
              </button>
              <button
                type="button"
                className="button button--ghost button--small"
                data-testid="copy-invite-link"
                onClick={() => void copyInvite('link')}
              >
                <GameIcon name={copiedMode === 'link' ? 'check' : 'copy'} size={16} />{t('room.copyLink')}
              </button>
            </div>
          </section>

          <section className="plaque lobby-start" aria-labelledby="start-heading">
            <h2 id="start-heading">{kt('lobby.start')}</h2>
            {startBlockers.length > 0 ? (
              <div className="lobby-start__blockers" id="start-blockers" data-testid="start-blockers" role="status">
                <p><strong>{kt('lobby.startBlocked')}</strong></p>
                <ul>
                  {startBlockers.map((blockerKey, index) => (
                    <li key={`${blockerKey}-${index}`}>{t(blockerKey)}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="muted">{kt('island.lobby.readyToStart')}</p>
            )}
            {!isHost && <p className="muted">{kt('lobby.notHost')}</p>}
            {room.state === 'finished' && isHost ? (
              <button
                type="button"
                className="button button--primary button--hero"
                data-testid="room-rematch"
                onClick={() => controller.rematch()}
              >
                <GameIcon name="ship" />{kt('play.resultRematch')}
              </button>
            ) : (
              <button
                type="button"
                className="button button--primary button--hero"
                data-testid="start-game"
                disabled={!canStart}
                aria-describedby={startBlockers.length > 0 ? 'start-blockers' : undefined}
                onClick={() => controller.startMatch()}
              >
                <GameIcon name="ship" />{kt('lobby.start')}
              </button>
            )}
            <div className="form-actions lobby-start__leave">
              <button
                type="button"
                className="button button--ghost"
                data-testid="leave-room"
                onClick={() => controller.leaveRoom()}
              >
                {kt('lobby.leave')}
              </button>
            </div>
          </section>
        </div>

        <div className="lobby__config">
          <section className="plaque lobby-settings" aria-labelledby="room-settings-heading">
            <div className="section-heading">
              <span className="section-heading__icon"><GameIcon name="settings" size={23} /></span>
              <div className="section-heading__copy">
                <h2 id="room-settings-heading">{kt('lobby.settingsTitle')}</h2>
                <p className="muted">{kt('lobby.settings.help')}</p>
              </div>
            </div>

            <div className="katan-room-ruleset">
              <RulesetSelector
                profiles={availableProfileViews}
                expansionKey={selection.expansionKey ?? 'base'}
                scenarioKey={selection.scenarioKey ?? 'standard'}
                playerCount={room.settings.seats}
                resolved={resolved}
                minPlayerCount={occupiedSeats.length}
                disabled={!isHost || !canEditRoom}
                idPrefix="hosted-room"
                onExpansionChange={(nextExp) =>
                  applyResolvedRuleset({
                    expansionKey: nextExp,
                    scenarioKey: undefined,
                    playerCount: room.settings.seats,
                  })
                }
                onScenarioChange={(nextScenario) =>
                  applyResolvedRuleset({
                    expansionKey: selection.expansionKey,
                    scenarioKey: nextScenario,
                    playerCount: room.settings.seats,
                  })
                }
                onPlayerCountChange={(nextCount) =>
                  applyResolvedRuleset({
                    expansionKey: selection.expansionKey,
                    scenarioKey: selection.scenarioKey,
                    playerCount: nextCount,
                  })
                }
              />
            </div>

            <div className="lobby-settings__form">
              <div className="field">
                <label htmlFor="hosted-lobby-setup">{kt('lobby.setupMode')}</label>
                <select
                  id="hosted-lobby-setup"
                  data-testid="lobby-setup"
                  value={currentSetupMode}
                  disabled={!isHost || !canEditRoom || currentProfile.setupModes.length <= 1}
                  onChange={(event) =>
                    controller.setOptions({
                      ...currentOptions,
                      setupMode: event.target.value as SetupMode,
                      orderMode: currentOrderMode,
                    })
                  }
                >
                  {currentProfile.setupModes.map((mode) => (
                    <option key={mode} value={mode}>{kt(`lobby.setupMode.${mode}`)}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="hosted-lobby-order">{kt('lobby.orderMode')}</label>
                <select
                  id="hosted-lobby-order"
                  data-testid="lobby-order"
                  value={currentOrderMode}
                  disabled={!isHost || !canEditRoom}
                  onChange={(event) =>
                    controller.setOptions({
                      ...currentOptions,
                      setupMode: currentSetupMode,
                      orderMode: event.target.value as GameOrderMode,
                    })
                  }
                >
                  {GAME_ORDER_MODES.map((mode) => (
                    <option key={mode} value={mode}>{kt(`lobby.orderMode.${mode}`)}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="hosted-lobby-timing">{t('settings.timing')}</label>
                <select
                  id="hosted-lobby-timing"
                  data-testid="lobby-timing"
                  value={room.settings.timing}
                  disabled={!isHost || !canEditRoom}
                  onChange={(event) => controller.setTiming(event.target.value as TimingPreset)}
                >
                  {TIMING_PRESETS.map((preset) => (
                    <option key={preset} value={preset}>{t(`settings.timing.${preset}`)}</option>
                  ))}
                </select>
              </div>
            </div>
          </section>
        </div>
      </div>

      {rulesOpen && (
        <Dialog title={kt('play.help')} onClose={closeRules} testId="room-rules-dialog">
          <HelpPanel profileId={currentProfile.id} />
        </Dialog>
      )}

      <PlatformChatDrawer
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        controller={controller.chat}
        meId={me.id}
      />
    </main>
  );
}

export function KatanRoomPage({ controller }: { controller: RoomController }) {
  const katanLocale = toKatanLocale(controller.locale);
  const storage = useMemo(() => browserStorage(), []);
  const audioEngine = useMemo(() => getAudioEngine(), []);
  const [portalRoot, setPortalRoot] = useState<HTMLDivElement | null>(null);

  return (
    <div ref={setPortalRoot} className="katan-table-root katan-room-page" data-testid="katan-room-page">
      {portalRoot && (
        <PortalTargetContext.Provider value={portalRoot}>
          <LocaleProvider locale={katanLocale}>
            <AudioProvider engine={audioEngine} storage={storage}>
              <KatanRoomPageInner controller={controller} />
            </AudioProvider>
          </LocaleProvider>
        </PortalTargetContext.Provider>
      )}
    </div>
  );
}

export function KatanMatchPage({
  controller,
}: {
  controller: MatchController<KatanHostedView, KatanCommand, GameEvent>;
}) {
  return (
    <div className="katan-match-page" data-testid="katan-match-page" data-mode={controller.mode}>
      <PlatformStatusBanner controller={controller} />
      <PlatformMenuButton controller={controller} position="top-right" />
      <div className="katan-match-page__table">
        <KatanHostedTable
          view={controller.view}
          viewer={controller.viewer}
          legal={controller.legal}
          pending={controller.pending}
          deadlines={controller.deadlines}
          banks={controller.banks}
          timeBankMs={controller.timeBankMs}
          events={controller.events}
          eventSeq={controller.eventSeq}
          queued={controller.queued}
          seats={controller.seats}
          locale={controller.locale}
          t={controller.t}
          serverNow={controller.serverNow}
          send={controller.send}
          mode={controller.mode}
        />
      </div>
      {controller.mode === 'replay' && controller.replay && (
        <PlatformReplayBar controller={controller.replay} onBack={controller.actions.returnToLobby} />
      )}
    </div>
  );
}

const NOOP_ACTIONS: TableActions = {
  bootstrap: async () => undefined,
  setLocale: () => undefined,
  submitNickname: async () => undefined,
  refreshRooms: async () => undefined,
  createRoom: async () => undefined,
  joinRoom: async () => undefined,
  takeSeat: async () => undefined,
  setReady: async () => undefined,
  updateSettings: async () => undefined,
  addBot: async () => null,
  removeBot: async () => undefined,
  proposePolicy: async () => undefined,
  respondPolicy: async () => undefined,
  startGame: async () => undefined,
  leaveRoom: async () => undefined,
  closeRoom: async () => undefined,
  openGame: async () => undefined,
  refreshSnapshot: async () => undefined,
  submitCommand: async () => null,
  resolveCommand: async () => undefined,
  retryCommand: async () => undefined,
  clearCommand: () => undefined,
  saveGame: async () => undefined,
  suspendGame: async () => false,
  respondSuspend: async () => undefined,
  proposeRegenerate: async () => false,
  respondRegenerate: async () => undefined,
  endGame: async () => false,
  respondAbandon: async () => undefined,
  withdrawGame: async () => false,
  retractWithdrawal: async () => false,
  resumeTable: async () => undefined,
  loadChat: async () => undefined,
  sendChat: async () => undefined,
  retryChat: async () => undefined,
  setChatDraft: () => undefined,
  toggleMute: () => undefined,
  setTradeAutoDecline: () => undefined,
  markNewsSeen: () => undefined,
  selectTarget: () => undefined,
  setDevCardChoice: () => undefined,
  cancelSelection: () => undefined,
  confirmSelection: async () => undefined,
  setDrawer: () => undefined,
  reclaimControl: async () => undefined,
};

export function KatanResultsPage(props: ResultsPageProps<KatanHostedView>) {
  const katanLocale = toKatanLocale(props.locale);
  const storage = useMemo(() => browserStorage(), []);
  const audioEngine = useMemo(() => getAudioEngine(), []);
  const [portalRoot, setPortalRoot] = useState<HTMLDivElement | null>(null);
  const view = props.view ?? props.end.view;

  const controller = useMemo<TableController | null>(() => {
    if (!view) return null;
    const tableSeats: TableSeat[] = props.seats.map((s) => ({
      ...s,
      connected: true,
      autopilot: false,
      left: false,
    }));
    const selfSeat = props.meId ? props.seats.find((s) => s.userId === props.meId)?.seat ?? null : null;
    const selfId = selfSeat !== null ? `p${selfSeat}` : null;
    const roomId = `room-${view.matchTag || 'katan'}`;
    const gameId = `hosted-${view.matchTag || 'katan'}:result`;
    const enriched = enrichView(view, tableSeats, view.events ?? [], true);
    const room = buildSyntheticRoom(view, tableSeats, selfId, roomId, gameId, true);
    const base = initialTableState(katanLocale, '');
    return {
      state: {
        ...base,
        locale: katanLocale,
        room,
        game: {
          gameId,
          roomId,
          revision: view.seq,
          view: enriched,
        },
      },
      dispatch: () => undefined,
      actions: NOOP_ACTIONS,
    };
  }, [view, props.seats, props.meId, katanLocale]);

  return (
    <div ref={setPortalRoot} className="katan-table-root katan-results-page" data-testid="katan-results-page">
      {portalRoot && (
        <PortalTargetContext.Provider value={portalRoot}>
          <LocaleProvider locale={katanLocale}>
            <AudioProvider engine={audioEngine} storage={storage}>
              {controller ? (
                <ResultScreen
                  controller={controller}
                  hosted
                  onRematch={props.onRematch}
                  onReplay={props.onReplay}
                  onLeave={props.onReturnToLobby}
                />
              ) : (
                <div className="card katan-results-fallback" data-testid="katan-results-fallback">
                  {props.outcome ? (
                    <KatanResultsSummary
                      outcome={props.outcome}
                      seats={[...props.seats]}
                      locale={props.locale}
                      t={props.t}
                    />
                  ) : (
                    <p>{props.t('match.aborted')}</p>
                  )}
                  <div className="form-actions">
                    {props.onRematch && (
                      <button type="button" className="button button--primary" data-testid="result-rematch" onClick={props.onRematch}>
                        {props.t('results.rematch')}
                      </button>
                    )}
                    <button type="button" className="button" data-testid="result-replay" onClick={props.onReplay}>
                      {props.t('results.replay')}
                    </button>
                    <button type="button" className="button button--ghost" data-testid="back-to-lobby" onClick={props.onReturnToLobby}>
                      {props.t('results.backToLobby')}
                    </button>
                  </div>
                </div>
              )}
            </AudioProvider>
          </LocaleProvider>
        </PortalTargetContext.Provider>
      )}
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
  ui: {
    preset: 'custom',
    RoomPage: KatanRoomPage,
    MatchPage: KatanMatchPage,
    ResultsPage: KatanResultsPage,
    handlesReplayControls: true,
    theme: {
      accent: '#e3bd79',
      surface: '#0c1d27',
    },
  },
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
