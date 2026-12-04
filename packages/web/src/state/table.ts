/**
 * Whole-application state and its pure reducer.
 *
 * Keeping the reducer pure means the interesting rules — "a locale switch must
 * not drop a draft", "a rejected command keeps the draft", "an unknown outcome
 * blocks a retry" — are unit-testable without React, a server or a socket.
 */

import type {
  GameEvent,
  GameSnapshot,
  Locale,
  Notice,
  PlayerIdentity,
  ProfileView,
  ResumableGameView,
  RoomSummaryView,
  RoomView,
  ServerConfigView,
} from '@katan/protocol';
import type { CardKind, Resource } from '@katan/rules';
import type { RoomQuery } from '../api/client.ts';
import { diceRollPresentations } from '../board/animation.ts';
import { citiesKnightsView } from '../board/citiesKnights.ts';
import type { SocketStatus } from '../api/socket.ts';
import { chatReducer, initialChatState, type ChatEvent, type ChatState } from './chat.ts';
import { initialBootProgress, type BootProgress, type BootStepId, type BootStepStatus } from './boot.ts';
import { t } from '../i18n/index.ts';
import {
  commandReducer,
  type CommandEvent,
  type PendingCommand,
} from './commands.ts';

export type Screen = 'entry' | 'home' | 'lobby' | 'game' | 'result';

export interface RollHold {
  /** 擲骰前的本人資源與商品手牌；手牌不可見時為 null。 */
  hand: Partial<Record<CardKind, number>> | null;
  /** 擲骰前各玩家公開的手牌張數。 */
  handSizes: Readonly<Record<string, number>>;
  /** 擲骰前的資源銀行（投影只到上限，#137）：產出會讓某堆歸零，不能先於點數顯示。 */
  bank: Readonly<Record<Resource, number>>;
  /** C&K 面板的擲骰前投影，含 module、進步手牌及玩家分數。 */
  citiesKnights: GameSnapshot['view'] | null;
  /** T&B 擲骰前的投影，包含魚牌、舊靴子、金幣與分數。 */
  tradersBarbarians?: GameSnapshot['view'] | null;
  /** E&P 擲骰前的公開狀態，包括金幣與分數。 */
  explorersPirates?: GameSnapshot['view'] | null;
  /** 布匹產地擲骰前的投影：部落布匹、各玩家布匹與分數（擲骰會當場產出布匹）；其他規則為 null。 */
  seafarers?: GameSnapshot['view'] | null;
  /** 擲骰會當場改變盤面時（C&K 蠻族攻擊）的擲骰前投影；其他規則為 null。 */
  board?: GameSnapshot['view'] | null;
  /** 擲骰前已知的最後事件序號。 */
  eventSeq: number;
}
export type ConnectionState = 'online' | 'offline' | 'reconnecting';
export type DrawerPanel = 'none' | 'hand' | 'trade' | 'exchange' | 'chat' | 'help';

export type GameSyncCause = 'open' | 'resume' | 'reconnect' | 'gap' | 'snapshot' | 'command' | 'refresh' | 'events';
export type GameSyncBoundary = Extract<GameSyncCause, 'open' | 'resume' | 'reconnect' | 'gap'>;
export interface GameSyncMetadata {
  generation: number;
  cause: GameSyncCause;
}

export interface Selection {
  kind: 'vertex' | 'edge' | 'hex' | null;
  index: number | null;
  commandType: string | null;
  /** Message id describing the intended action, for the preview panel. */
  labelId: string | null;
  /**
   * Extra command fields a rules-module target needs besides the picked
   * index (for example the knight being moved). Omitted for base commands.
   */
  extra?: Record<string, unknown>;
  /** Command field that receives the picked index (default: by `kind`). */
  /** Key of the module target list to use instead of the command type. */
  targetsKey?: string;
  /** Extra command fields chosen in an earlier step (e.g. the ship to move). */
  params?: Record<string, unknown>;
  /** Command field that receives `index` (default: `vertex` / `edge` / `hex`). */
  field?: string;
}

/**
 * 需要先選資源的發展卡（壟斷、豐收之年）：拖到桌面中央後先在上方選資源，確認才真正打出。
 * `queued` 是豐收之年已確認、等伺服器開啟領取步驟後依序送出的資源。
 */
export interface DevCardChoice {
  card: 'monopoly' | 'yearOfPlenty';
  queued: Resource[];
}

export const EMPTY_SELECTION: Selection = {
  kind: null,
  index: null,
  commandType: null,
  labelId: null,
};

export type SaveState =
  | { status: 'idle' }
  | { status: 'pending'; requestId: string }
  | { status: 'saved'; requestId: string; savedAt: string; revision: number }
  | { status: 'failed'; requestId: string; error: Notice | null };

export interface Announcement {
  messageId: string;
  params?: Record<string, unknown>;
}

/** Lifecycle of the public room list; only the newest request may settle it. */
export type RoomListStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface TableState {
  screen: Screen;
  locale: Locale;
  bootstrapped: boolean;
  /** 啟動期間各請求的進度，供啟動畫面顯示。 */
  boot: BootProgress;
  /** Committed display name; `draftNickname` is the un-submitted entry draft. */
  nickname: string;
  draftNickname: string;
  session: PlayerIdentity | null;
  config: ServerConfigView | null;
  profiles: ProfileView[];
  rooms: RoomSummaryView[];
  roomQuery: RoomQuery;
  roomsStatus: RoomListStatus;
  roomsError: Notice | null;
  room: RoomView | null;
  roomError: Notice | null;
  games: ResumableGameView[];
  game: GameSnapshot | null;
  gameSync: GameSyncMetadata;
  /** 下一個有效投影建立演出 baseline。 */
  gameSyncPending: boolean;
  connection: ConnectionState;
  socketStatus: SocketStatus;
  /** docs/SPEC.md §8.4: newest connection controls the seat. */
  activeElsewhere: boolean;
  command: PendingCommand | null;
  save: SaveState;
  chat: ChatState;
  /** 本地交易偏好：自己資源不足的提案由客戶端代為拒絕（docs/SPEC.md §4.5）。 */
  tradeAutoDecline: boolean;
  /** 首頁公告牌最後看過的版號，用來判斷是否顯示「新」標記。 */
  newsSeen: string | null;
  drawer: DrawerPanel;
  selection: Selection;
  devCardChoice: DevCardChoice | null;
  /**
   * 開啟對局時這一局的房間還沒載入（例如從首頁續玩）：等待中的房間 id。房間到達前
   * 不知道能不能下，見 `tableHold`。
   */
  awaitingRoomId: string | null;
  /** 擲骰演出進行中（含排隊中的骰子）；後續動作選項與資源演出等它結束才出現。 */
  dicePresenting: boolean;
  /** 擲骰演出期間凍結的擲骰前狀態，點數揭曉前不從手牌、玩家列表或紀錄透露結果。 */
  rollHold: RollHold | null;
  toast: Notice | null;
  /** Monotonic identity for the current toast; a repeated message gets a new run. */
  toastId: number;
  announcement: Announcement | null;
  fatal: Notice | null;
}

export function initialTableState(locale: Locale, nickname = ''): TableState {
  return {
    screen: 'entry',
    locale,
    bootstrapped: false,
    boot: initialBootProgress(),
    nickname,
    draftNickname: nickname,
    session: null,
    config: null,
    profiles: [],
    rooms: [],
    roomQuery: {},
    roomsStatus: 'idle',
    roomsError: null,
    room: null,
    roomError: null,
    games: [],
    game: null,
    gameSync: { generation: 0, cause: 'open' },
    gameSyncPending: false,
    connection: 'online',
    socketStatus: 'closed',
    activeElsewhere: false,
    command: null,
    save: { status: 'idle' },
    chat: initialChatState(),
    tradeAutoDecline: false,
    newsSeen: null,
    drawer: 'none',
    selection: EMPTY_SELECTION,
    devCardChoice: null,
    awaitingRoomId: null,
    dicePresenting: false,
    rollHold: null,
    toast: null,
    toastId: 0,
    announcement: null,
    fatal: null,
  };
}

export type TableAction =
  | { type: 'bootstrapped'; session: PlayerIdentity | null; config: ServerConfigView; profiles: ProfileView[]; games: ResumableGameView[]; locale: Locale; nickname: string }
  | { type: 'boot-step'; step: BootStepId; status: BootStepStatus }
  | { type: 'locale'; locale: Locale }
  | { type: 'draft-nickname'; value: string }
  | { type: 'nickname'; value: string }
  | { type: 'session'; player: PlayerIdentity | null }
  | { type: 'screen'; screen: Screen }
  | { type: 'rooms'; rooms: RoomSummaryView[] }
  | { type: 'rooms-request' }
  | { type: 'rooms-error'; error: Notice }
  | { type: 'room-query'; query: RoomQuery }
  | { type: 'room'; room: RoomView | null }
  | { type: 'room-awaited'; roomId: string }
  | { type: 'room-error'; error: Notice | null }
  | { type: 'games'; games: ResumableGameView[] }
  | { type: 'game-sync'; cause: GameSyncBoundary; generation: number }
  | { type: 'snapshot'; snapshot: GameSnapshot | null; cause?: GameSyncCause; generation?: number }
  | { type: 'events'; events: GameEvent[]; gameId?: string; revision?: number }
  | { type: 'connection'; connection: ConnectionState }
  | { type: 'socket-status'; status: SocketStatus }
  | { type: 'active-elsewhere'; value: boolean }
  | { type: 'command'; event: CommandEvent }
  | { type: 'save'; state: SaveState }
  | { type: 'chat'; event: ChatEvent }
  | { type: 'trade-auto-decline'; value: boolean }
  | { type: 'news-seen'; version: string | null }
  | { type: 'drawer'; drawer: DrawerPanel }
  | { type: 'selection'; selection: Selection }
  | { type: 'dev-card-choice'; choice: DevCardChoice | null }
  | { type: 'dice-presenting'; value: boolean }
  | { type: 'toast'; notice: Notice | null }
  | { type: 'announce'; announcement: Announcement | null }
  | { type: 'fatal'; error: Notice | null };

/**
 * 新進的權威資料帶來尚未見過的擲骰時，先暫定進入擲骰演出並凍結擲骰前的本人手牌，
 * 讓這筆更新的第一次繪製就不會透露點數；是否真的演出由盤面動畫在同次繪製前校正。
 */
function holdForRoll(state: TableState, events: readonly GameEvent[]): Partial<TableState> {
  const current = state.game;
  if (!current) return {};
  const lastSeq = Math.max(current.view.seq, ...current.view.events.map((event) => event.seq));
  const fresh = events.filter((event) => event.seq > lastSeq);
  if (diceRollPresentations(current.gameId, fresh).length === 0) return {};
  if (state.dicePresenting) return {};
  const own = current.view.players.find((player) => player.id === state.session?.id);
  return {
    dicePresenting: true,
    rollHold: {
      hand: own?.resources ? { ...own.resources, ...own.commodities } : null,
      handSizes: Object.fromEntries(current.view.players.map((player) => [player.id, player.handSize])),
      bank: { ...current.view.bank },
      citiesKnights: citiesKnightsView(current.view) ? current.view : null,
      tradersBarbarians: current.view.modules?.tradersBarbarians ? current.view : null,
      explorersPirates: current.view.modules?.explorersPirates ? current.view : null,
      // 布匹產地的布匹與喀坦奇觀的可負擔層數都會隨擲骰改變，演出期間用擲骰前的投影。
      // 海盜巢穴：玩家面板的被圍住提示（`pirateLine.backtrackBlocked: 'pirate'`）會透露海盜的新落點，也用擲骰前的投影與提示。
      seafarers: current.view.modules?.seafarers && ((current.view.modules.seafarers as { cloth?: unknown; wonders?: unknown; pirateIslands?: unknown }).cloth || (current.view.modules.seafarers as { wonders?: unknown }).wonders || (current.view.modules.seafarers as { pirateIslands?: unknown }).pirateIslands) ? current.view : null,
      board: rollChangesBoard(current.view) ? current.view : null,
      eventSeq: lastSeq,
    },
  };
}

/**
 * C&K 的事件骰在擲骰當下結算蠻族攻擊：騎士全數翻倒、首次攻擊時強盜進入沙漠、
 * 城市遭掠奪降為村莊或倒下並失去城牆。布匹產地的部落布匹也在擲骰當下改變（SVG 與 3D 的部落標記）。
 * 海盜巢穴的海盜在擲骰當下沿航道前進，新位置會透露較小的骰值，演出期間也用擲骰前的投影。
 * 其他規則擲骰時盤面不變，不需凍結。
 */
function rollChangesBoard(view: GameSnapshot['view']): boolean {
  const sea = view.modules?.seafarers as { cloth?: unknown; pirateIslands?: unknown } | undefined;
  return citiesKnightsView(view) !== null || !!sea?.cloth || !!sea?.pirateIslands;
}

function activeHold(state: TableState): RollHold | null {
  return state.dicePresenting ? state.rollHold : null;
}

/**
 * 已收到權威事件、但投影尚未追上（事件先於投影抵達）。此時畫面上的提示與按鈕
 * 都來自過時的投影，依它送出的指令必然被拒。
 */
export function awaitingProjection(state: TableState): boolean {
  const game = state.game;
  return !!game && game.view.events.some((event) => event.seq > game.view.seq);
}

/**
 * 牌桌層級暫停操作的原因：`suspended` 全桌已保存並暫停（SPEC §4.8），伺服器以
 * `E_GAME_SUSPENDED` 拒絕所有遊戲指令；`room` 這一局的房間尚未載入，還不知道能不能下。
 *
 * 以這一局的房間為準。從首頁續玩時投影會先到、房間稍後才載入（`awaitingRoomId`）：這段期間
 * 清單上的「已暫停」可以先採用（自己不在牌桌時無法繼續），清單上的「進行中」則可能已過時
 * （同意暫停後先離開，其他人才完成暫停），所以等房間確認前一律暫停操作。
 */
export type TableHold = 'suspended' | 'room';

export function tableHold(state: TableState): TableHold | null {
  const game = state.game;
  if (game && state.awaitingRoomId === game.roomId) {
    return state.games.some((entry) => entry.gameId === game.gameId && entry.status === 'suspended') ? 'suspended' : 'room';
  }
  const room = state.room;
  if (room && (!game || room.id === game.roomId)) return room.status === 'suspended' ? 'suspended' : null;
  return null;
}

/** 全桌已保存並暫停（或房間尚未載入、但續玩清單記為已暫停）。 */
/** 新世界的版圖被重新產生（`world.rerolls` 變了，或地形不同）：任何依舊圖選的目標都已失效。 */
function boardRedrawn(before: GameSnapshot | null, after: GameSnapshot): boolean {
  if (!before) return false;
  const rerolls = (view: GameSnapshot['view']) => (view.modules?.seafarers as { world?: { rerolls?: number } } | undefined)?.world?.rerolls ?? 0;
  return rerolls(before.view) !== rerolls(after.view) || before.view.board.terrain.join() !== after.view.board.terrain.join();
}

export function tableSuspended(state: TableState): boolean {
  return tableHold(state) === 'suspended';
}

/** 這一局的房間尚未載入，狀態未定。 */
export function awaitingRoom(state: TableState): boolean {
  return tableHold(state) === 'room';
}

/** 牌桌層級暫停操作時給玩家看的原因；可以操作時為 null。 */
export function tableHoldReason(state: TableState): string | null {
  const hold = tableHold(state);
  if (hold === 'suspended') return 'play.disabled.suspended';
  if (hold === 'room') return 'play.disabled.syncing';
  return null;
}

/** 後續操作是否暫停：擲骰演出中、投影尚未追上已知事件、全桌已暫停，或房間尚未載入。 */
export function followUpsHeld(state: TableState): boolean {
  return state.dicePresenting || awaitingProjection(state) || tableHold(state) !== null;
}

/** 畫面上顯示的本人資源與商品：擲骰演出期間用擲骰前的數量。手牌不可見時為 undefined。 */
export function shownHand(state: TableState): Partial<Record<CardKind, number>> | undefined {
  const own = state.game?.view.players.find((player) => player.id === state.session?.id);
  if (!own?.resources) return undefined;
  return activeHold(state)?.hand ?? { ...own.resources, ...own.commodities };
}

/** 玩家公開的手牌張數：擲骰演出期間用擲骰前的張數。 */
export function shownHandSize(state: TableState, player: { id: string; handSize: number }): number {
  return activeHold(state)?.handSizes[player.id] ?? player.handSize;
}

/**
 * 畫面上顯示的資源銀行：擲骰演出期間用擲骰前的存量，產出讓某堆變少或歸零時不會先透露點數。
 * 依銀行存量顯示或停用的介面都要讀這裡；C&K 商品供應區隨 `shownCitiesKnights` 凍結。
 */
export function shownBank(state: TableState): Readonly<Record<Resource, number>> | null {
  return activeHold(state)?.bank ?? state.game?.view.bank ?? null;
}

/** C&K 狀態顯示共用擲骰前投影；手牌與 defender 分數也在 players，不能只凍結 module。 */
export function shownCitiesKnights(state: TableState): GameSnapshot['view'] | null {
  const hold = activeHold(state);
  if (hold) return hold.citiesKnights;
  const view = state.game?.view ?? null;
  return citiesKnightsView(view) ? view : null;
}

/** T&B 狀態共用擲骰前投影，避免魚牌或舊靴子先洩漏骰子結果。 */
export function shownTradersBarbarians(state: TableState): GameSnapshot['view'] | null {
  const hold = activeHold(state);
  if (hold) return hold.tradersBarbarians ?? null;
  const view = state.game?.view ?? null;
  return view?.modules?.tradersBarbarians ? view : null;
}

/** E&P 金幣與任務面板在擲骰演出期間使用擲骰前投影。 */
export function shownExplorersPirates(state: TableState): GameSnapshot['view'] | null {
  const hold = activeHold(state);
  if (hold) return hold.explorersPirates ?? null;
  const view = state.game?.view ?? null;
  return view?.modules?.explorersPirates ? view : null;
}

/** 布匹產地的布匹與分數顯示共用擲骰前投影，避免產出的布匹與分數先於點數揭曉。 */
export function shownSeafarers(state: TableState): GameSnapshot['view'] | null {
  const hold = activeHold(state);
  if (hold) return hold.seafarers ?? null;
  return null;
}

/** 棋盤（SVG 與 3D）顯示的投影：擲骰會改變盤面時，演出期間用擲骰前投影。 */
export function shownBoardView(state: TableState): GameSnapshot['view'] | null {
  return activeHold(state)?.board ?? state.game?.view ?? null;
}

/** 棋盤是否正停在擲骰前投影；期間新落下的棋子要等盤面放行才播放。 */
export function boardHeld(state: TableState): boolean {
  return !!activeHold(state)?.board;
}

/** 事件紀錄：擲骰演出期間只列出擲骰前已知的事件，並隱藏最新點數。 */
export function shownEvents(state: TableState): { events: readonly GameEvent[]; diceHidden: boolean } {
  const events = state.game?.view.events ?? [];
  const hold = activeHold(state);
  return hold ? { events: events.filter((event) => event.seq <= hold.eventSeq), diceHidden: true } : { events, diceHidden: false };
}

/** Screens are derived from authoritative room/game status, never guessed. */
export function screenForRoom(room: RoomView | null): Screen {
  if (!room) return 'home';
  switch (room.status) {
    case 'lobby':
      return 'lobby';
    case 'playing':
    case 'suspended':
      return 'game';
    case 'completed':
    case 'abandoned':
      return 'result';
    default:
      return 'lobby';
  }
}

export function tableReducer(state: TableState, action: TableAction): TableState {
  switch (action.type) {
    case 'bootstrapped':
      return {
        ...state,
        bootstrapped: true,
        session: action.session,
        config: action.config,
        profiles: action.profiles,
        games: action.games,
        locale: action.locale,
        nickname: action.nickname,
        draftNickname: state.draftNickname === '' ? action.nickname : state.draftNickname,
        screen: action.session ? 'home' : 'entry',
      };
    case 'boot-step':
      return { ...state, boot: { ...state.boot, [action.step]: action.status } };
    case 'locale':
      // Locale is display-only: drafts, selections and command ids survive.
      return { ...state, locale: action.locale };
    case 'draft-nickname':
      return { ...state, draftNickname: action.value };
    case 'nickname':
      return { ...state, nickname: action.value, draftNickname: action.value };
    case 'session':
      return {
        ...state,
        session: action.player,
        activeElsewhere: action.player ? state.activeElsewhere : false,
        nickname: action.player?.nickname ?? state.nickname,
        draftNickname: action.player?.nickname ?? state.draftNickname,
        screen: action.player ? (state.screen === 'entry' ? 'home' : state.screen) : 'entry',
      };
    case 'screen':
      return { ...state, screen: action.screen };
    case 'rooms':
      return { ...state, rooms: action.rooms, roomsStatus: 'ready', roomsError: null };
    case 'rooms-request':
      return { ...state, roomsStatus: 'loading', roomsError: null };
    case 'rooms-error':
      return { ...state, roomsStatus: 'error', roomsError: action.error };
    case 'room-query':
      return { ...state, roomQuery: action.query };
    case 'room': {
      const room = action.room;
      const nextScreen: Screen = room
        ? room.status === 'lobby'
          ? 'lobby'
          : room.status === 'completed' || room.status === 'abandoned'
            ? 'result'
            : 'game'
        : 'home';
      return {
        ...state,
        room,
        roomError: null,
        activeElsewhere: !room ? false : (state.room && room.id !== state.room.id ? false : state.activeElsewhere),
        devCardChoice: room ? state.devCardChoice : null,
        // 全桌暫停後不再保留棋盤上選到一半的目標，免得暫停中還能確認送出。
        selection: room?.status === 'suspended' ? EMPTY_SELECTION : state.selection,
        awaitingRoomId: room && room.id === state.awaitingRoomId ? null : state.awaitingRoomId,
        screen: state.screen === 'entry' ? state.screen : nextScreen,
      };
    }
    case 'room-awaited':
      return { ...state, awaitingRoomId: action.roomId };
    case 'room-error':
      return { ...state, roomError: action.error };
    case 'games':
      return { ...state, games: action.games };
    case 'game-sync':
      if (action.generation <= state.gameSync.generation) return state;
      return { ...state, gameSync: { generation: action.generation, cause: action.cause }, gameSyncPending: true };
    case 'snapshot': {
      const snapshot = action.snapshot;
      const generation = action.generation ?? state.gameSync.generation;
      if (generation < state.gameSync.generation) return state;
      const current = state.game;
      if (snapshot && current?.gameId === snapshot.gameId &&
          (snapshot.revision < current.revision || snapshot.view.seq < current.view.seq)) return state;
      const terminal = snapshot?.view.result != null;
      const sameGame = !!snapshot && current?.gameId === snapshot.gameId;
      return {
        ...state,
        // 換局時上一局的擲骰前投影不能套到新棋盤上。
        ...(sameGame ? holdForRoll(state, snapshot.view.events) : { dicePresenting: false, rollHold: null }),
        game: snapshot,
        // 新世界重新產生版圖：舊圖上選好的港口邊不能帶到新圖。
        selection: sameGame && boardRedrawn(current, snapshot) ? EMPTY_SELECTION : state.selection,
        // 換局或離開對局時，上一局未完成的發展卡資源選擇不能帶到下一局。
        devCardChoice: sameGame ? state.devCardChoice : null,
        awaitingRoomId: sameGame ? state.awaitingRoomId : null,
        gameSync: { generation, cause: state.gameSyncPending ? state.gameSync.cause : (action.cause ?? 'snapshot') },
        gameSyncPending: false,
        screen: snapshot ? (terminal ? 'result' : 'game') : state.screen,
      };
    }
    case 'events': {
      const current = state.game;
      if (!current) return state;
      if (action.gameId && action.gameId !== current.gameId) return state;
      if (action.revision !== undefined && action.revision < current.revision) return state;
      const lastSeq = Math.max(current.view.seq, ...current.view.events.map((event) => event.seq));
      const incoming = [...new Map(action.events.filter((event) => event.seq > lastSeq)
        .map((event) => [event.seq, event])).values()].sort((a, b) => a.seq - b.seq);
      if (incoming.length === 0) return state;
      const events = [...current.view.events, ...incoming].slice(-200);
      return {
        ...state,
        ...holdForRoll(state, incoming),
        gameSync: state.gameSyncPending ? state.gameSync : { ...state.gameSync, cause: 'events' },
        game: {
          ...current,
          revision: action.revision ?? current.revision,
          view: { ...current.view, events },
        },
      };
    }
    case 'connection':
      return { ...state, connection: action.connection };
    case 'socket-status':
      return { ...state, socketStatus: action.status };
    case 'active-elsewhere':
      return { ...state, activeElsewhere: action.value };
    case 'command':
      return { ...state, command: commandReducer(state.command, action.event) };
    case 'save':
      return { ...state, save: action.state };
    case 'chat':
      return { ...state, chat: chatReducer(state.chat, action.event) };
    case 'trade-auto-decline':
      return state.tradeAutoDecline === action.value ? state : { ...state, tradeAutoDecline: action.value };
    case 'news-seen':
      return state.newsSeen === action.version ? state : { ...state, newsSeen: action.version };
    case 'drawer':
      return {
        ...state,
        drawer: action.drawer,
        chat: chatReducer(state.chat, { kind: action.drawer === 'chat' ? 'open' : 'close' }),
      };
    case 'selection':
      return { ...state, selection: action.selection };
    case 'dev-card-choice':
      return { ...state, devCardChoice: action.choice };
    case 'dice-presenting':
      if (state.dicePresenting === action.value) return state;
      return action.value ? { ...state, dicePresenting: true } : { ...state, dicePresenting: false, rollHold: null };
    case 'toast':
      return { ...state, toast: action.notice, toastId: state.toastId + 1 };
    case 'announce':
      return { ...state, announcement: action.announcement };
    case 'fatal':
      return { ...state, fatal: action.error };
    default:
      return state;
  }
}

/** Convenience selectors used by several components. */
export function selfPlayerId(state: TableState): string | null {
  return state.session?.id ?? null;
}

export function selfPlayer(state: TableState) {
  const id = selfPlayerId(state);
  if (!id || !state.game) return null;
  return state.game.view.players.find((player) => player.id === id) ?? null;
}

/** Identity of the active turn instance; feedback from an older turn clears. */
export function activeTurnKey(state: TableState): string | null {
  const game = state.game;
  if (!game) return null;
  // `windowId` advances on every normal action window (including paired actors
  // and a reconnect that skipped a round). Setup does not open a window, so its
  // decreasing remaining-step count supplies the same boundary.
  const setup = game.view.turn.setup;
  // 新世界的港口階段 `remaining` 不變：把階段與已放港口數、重排次數納入，逐一放置、重排與
  // 港口轉起始村落都是新的一步（其他劇本沒有 `world`，key 不變）。
  const world = (game.view.modules?.seafarers as { world?: { placed: number; rerolls: number } } | undefined)?.world;
  const worldStep = setup && world ? `:${setup.stage}:${world.placed}:${world.rerolls}` : '';
  // 布匹產地 variable 的選強盜階段同樣不動 `remaining`：加上階段名，選完進起始村落才是新的一步。
  const robberStep = setup?.stage === 'robber' ? ':robber' : '';
  const setupStep = setup ? `${setup.round}:${setup.remaining}${worldStep}${robberStep}` : 'play';
  return `${game.gameId}:${game.view.windowId}:${setupStep}`;
}

/**
 * 事件、提示與棋盤說明共用的名稱解析。電腦座位顯示為「Ada（電腦）」；房間資料
 * 尚未載入時（例如離線恢復）無從得知是否為電腦，維持原名。
 */
export function nameOf(state: TableState): (playerId: string) => string {
  const players = state.game?.view.players ?? [];
  const room = state.room;
  return (playerId: string) => {
    const member = room?.members.find((candidate) => candidate.playerId === playerId);
    const player = players.find((candidate) => candidate.id === playerId);
    const nickname = player?.nickname ?? member?.nickname;
    if (nickname === undefined) return playerId;
    return member?.bot ? t(state.locale, 'bot.playerName', { name: nickname }) : nickname;
  };
}
