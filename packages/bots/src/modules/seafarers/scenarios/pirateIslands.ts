/**
 * 海盜巢穴（劇本 bot spec §5.6）：西島船線、堡壘、戰船與進攻時機，以及兩個劇本 frame。只在 `pirate-islands`
 * 生效（SB-D7）。
 *
 * - 船線模型（`lineContext`、`lineShip`）：用投影重算規則端的同名函式（rules 的 `pirateIslands.ts`）。hints 沒有
 *   距離表，`legalShips` 也混著自由沿岸邊，所以哪一艘船算延伸要自己判定；`sf-pirate-line-parity.test.ts` 逐分支
 *   比對兩邊。分支：一般延伸、空線起步、重開（只有放置）、移船後延伸（移出的邊視為空，移出末端船時先截短）。
 * - 放置的共用入口（`admitShip`）：付費、免費（Road Building）與移船都經它。自由沿岸船要花存量時，只在存量比
 *   完成船線還需要的船多 `SPARE_SHIPS` 艘以上才列出；戰船不到進攻門檻時，會讓船線接上堡壘的放置一律不列出。
 *   保底（`duty.ts`）不受這兩項限制。
 * - 計畫 `seafarers.line`：到過 beachhead 而且現在能蓋就先蓋村落，否則沿船線造下一艘；戰船不到門檻時只規劃到
 *   接上堡壘的前一格。
 * - 進攻門檻（`warshipOutlook`）：`W_eff = max(2, min(W, 船線戰船 + 手上的騎士 + 牌堆可能剩下的騎士))`，`W` 是
 *   `W_STD`／`W_EASY`。
 * - 戰船：能改裝就打騎士（`pirateWarshipPlay`，`hex: null`）；計畫 `seafarers.warship` 買發展卡補足門檻。
 * - 做了就獲勝的一步（`pirateWinningStep`）由行動階段接管直接送出。
 * - 移船（`pirateLineMoves`）：自由船能移成延伸時移過去；被圍死（`stuck`）時退回末端船（端點停在自己的
 *   beachhead 時不退），端點接著自己的自由船（`attached`）時先把那艘移開，下一回合再處理船線。
 * - `siteBlocked`：東島以外一律不能蓋，自己的 beachhead 也算（計畫不以它為目標；到達後它進 `legalSettlements`）。
 * - `vertexLocked`：還沒收復的堡壘不產出、不能升級。
 * - `seven.steal`、`pirate.gift`。
 *
 * 合法性一律取自 hints（`legalShips`、`movableShips`、`legalSettlements`、`legalCities`、`pirateLine`、
 * `sevenSteal`、`pirateGift`），這裡的模型只用來規劃與估值。決定性（P4）：不讀事件；亂數只經 `turn.pick`。
 */

import {
  COSTS,
  MAIN_ISLAND,
  PIRATE_GIFT_COMMAND,
  RESOURCES,
  SEVEN_STEAL_COMMAND,
  SHIP_COST,
  type ModuleViewMap,
  type Resource,
} from '@katan/rules';
import { canPlay, plentyPick } from '../../../base/cards.ts';
import { isLandHex, isSeaEdge, playerYield, targetOf, type BoardModel } from '../../../board.ts';
import { addCosts, canAfford, etaRounds, handSize, PIP_VALUE, scaleCost, settlementSpotValue, type Plan } from '../../../economy.ts';
import { islandsAt, shipsLeft } from '../../../sea.ts';
import type { BotLevel } from '../../../types.ts';
import type { BotCommand, PlanInput, Scored, TurnContext } from '../../types.ts';
import { moduleHints, moduleView } from '../../view.ts';
import { ETA_PER_SHIP } from '../plan.ts';

/** 沿西島船線前進（以及在 beachhead 蓋村落）的計畫種類。 */
export const PIRATE_LINE = 'seafarers.line' as const;

/** 買發展卡補戰船的計畫種類。 */
export const PIRATE_WARSHIP = 'seafarers.warship' as const;

/**
 * 往堡壘前進的計畫價值（勝利分當量）：收復堡壘是勝利的必要條件，收復後它也是一座計分的村落。未經對局調校。
 */
export const LINE_VALUE = 2;

/**
 * 戰船計畫的價值上限（勝利分當量）：船線停在接上堡壘的前一格時取全額，也就是被它取代的船線計畫的價值；還沒停下
 * 來時打折（見 `pirateWarshipPlans`）。未經對局調校。
 */
export const WARSHIP_VALUE = LINE_VALUE;

/** 接上堡壘前想要的戰船數（劇本 bot spec §5.6）；easy 較低，比較早、也比較常打輸。 */
export const W_STD = 4;
export const W_EASY = 3;

/** 門檻的下限：一艘戰船永遠打不贏（要大於骰值才贏）。 */
export const MIN_WARSHIPS = 2;

/** 打騎士改裝戰船的候選分數：不花資源，排在立即建造（≥ 1）之後、移船（0.9）之前，移船判定時戰船已經算進去。 */
const WARSHIP_PLAY_SCORE = 0.95;

/** 戰船數比任何骰值都大：進攻必勝。 */
const SURE_WARSHIPS = 7;

/** 巡弋海盜防禦估值：預期保護的輪數與每張手牌的勝利分當量（spec §5.6）。 */
const DEFENSE_ROUNDS = 10;
const DEFENSE_CARD_VP = 0.15;

/** 缺少可改裝的船時，讓船線計畫略高於發展卡計畫的分數差，避免弱勢座位空買騎士。 */
const LINE_PRIORITY_EPSILON = 1e-4;

/** 造自由沿岸船之後，存量要比完成船線還需要的船多幾艘以上（劇本 bot spec §5.6）。 */
export const SPARE_SHIPS = 2;

/** 移船推進船線的候選分數：與島嶼計畫的移船相同，低於立即建造，兩者在同一視窗內完成。 */
const LINE_MOVE_SCORE = 0.9;

type PirateView = NonNullable<ModuleViewMap['seafarers']['pirateIslands']>;

export function isPirateScenario(model: BoardModel): boolean {
  return model.profile.scenario === 'pirate-islands';
}

function pirateView(model: BoardModel): PirateView | undefined {
  return isPirateScenario(model) ? moduleView(model.view, 'seafarers')?.pirateIslands : undefined;
}

/** 東島以外的路口不能當聚落目標，自己的 beachhead 也一樣；其他劇本一律不擋。 */
export function pirateSiteBlocked(model: BoardModel, vertex: number): boolean {
  return isPirateScenario(model) && islandsAt(model, vertex).some((island) => island !== MAIN_ISLAND);
}

/** 還沒收復（`lairs > 0`）的堡壘：不產出資源（金礦也一樣）、不能升級。任何玩家的都算。 */
export function pirateVertexLocked(model: BoardModel, vertex: number): boolean {
  return pirateView(model)?.fortresses.some((fortress) => fortress.vertex === vertex && fortress.lairs > 0) ?? false;
}

// ---------------------------------------------------------------------------
// 船線模型（對應 rules 的 `lineContext`、`lineShip`）
// ---------------------------------------------------------------------------

/** 依序的船（邊）與起點；沒有船時 `start` 為 null。 */
export interface ShipLine {
  readonly start: number | null;
  readonly edges: readonly number[];
}

export interface LineContext {
  readonly line: ShipLine;
  /** 船線目前的端點；沒有船線時為 null。 */
  readonly end: number | null;
  readonly next: 'beachhead' | 'fortress' | 'done';
  readonly targetVertex: number | null;
  /** 每個路口沿空海邊到目標還要幾艘船；到不了為 -1。 */
  readonly dist: readonly number[];
}

export type LineShip =
  | { readonly kind: 'free' }
  | { readonly kind: 'line'; readonly from: number; readonly to: number; readonly restart?: true }
  | { readonly kind: 'refused' };

const EMPTY_LINE: ShipLine = { start: null, edges: [] };
/** 重開時用的假設船線：完全沒有船。 */
const EMPTY_RESTART = { start: null } as const;

/** 沿船線依序經過的路口（含起點）。 */
export function lineVertices(model: BoardModel, line: ShipLine): number[] {
  if (line.start === null) return [];
  const out = [line.start];
  let vertex = line.start;
  for (const edge of line.edges) {
    const [a, b] = model.topo.edges[edge]!.vertices;
    vertex = a === vertex ? b : a;
    out.push(vertex);
  }
  return out;
}

/** 別人的建築（或模組的棋子）擋住船線的通行；自己的不擋。 */
function blockedFor(model: BoardModel, vertex: number, playerId: string): boolean {
  const building = model.view.board.buildings[vertex];
  if (building) return building.player !== playerId;
  const owner = model.blocker?.(model, vertex) ?? null;
  return owner !== null && owner !== playerId;
}

/** 一次決策裡同一份船線狀態會問很多次（每條邊一次）；模型不可變，換盤面就是另一個物件。 */
const contextCache = new WeakMap<BoardModel, Map<string, LineContext>>();

/**
 * 船線狀態：端點、下一個目標，以及到目標的距離表。`vacated` 是正要移走的船的邊（視為空；是末端船時先截短）。
 * 距離只走空著的海邊（不看海盜），不經過別人的建築與自己船線上端點以外的路口；目標是 beachhead 時避開堡壘。
 * `restartAt` 是假設的船線：沒有任何船、停在 `start`（null 是完全沒有船線）。不是海盜巢穴時回 null。
 */
export function lineContext(
  model: BoardModel,
  playerId: string = model.selfId,
  vacated?: number,
  restartAt?: { readonly start: number | null },
): LineContext | null {
  const slot = pirateView(model);
  if (!slot) return null;
  let cache = contextCache.get(model);
  if (!cache) contextCache.set(model, (cache = new Map()));
  const key = `${playerId}/${vacated ?? ''}/${restartAt ? String(restartAt.start) : 'line'}`;
  const known = cache.get(key);
  if (known) return known;
  const full: ShipLine = restartAt ? { start: restartAt.start, edges: [] } : (slot.lines[playerId] ?? EMPTY_LINE);
  const lastVacated = vacated !== undefined && full.edges[full.edges.length - 1] === vacated;
  const edges = lastVacated ? full.edges.slice(0, -1) : full.edges;
  const line: ShipLine = lastVacated ? { start: edges.length > 0 ? full.start : null, edges } : full;
  const vertices = lineVertices(model, line);
  const end = vertices.length > 0 ? vertices[vertices.length - 1]! : null;

  const beachhead = slot.beachheads.find((entry) => entry.player === playerId)?.vertex ?? null;
  const fortress = slot.fortresses.find((entry) => entry.player === playerId)?.vertex ?? null;
  const reached = beachhead === null ? 0 : vertices.indexOf(beachhead);
  // 堡壘要在 beachhead 之後到達才算完成。
  const next: LineContext['next'] =
    beachhead !== null && reached < 0
      ? 'beachhead'
      : fortress === null || vertices.indexOf(fortress, Math.max(reached, 0)) >= 0
        ? 'done'
        : 'fortress';
  const targetVertex = next === 'beachhead' ? beachhead : next === 'fortress' ? fortress : null;

  const avoid = new Set(vertices);
  if (end !== null) avoid.delete(end);
  if (next === 'beachhead' && fortress !== null) avoid.add(fortress);
  const dist = new Array<number>(model.topo.vertices.length).fill(-1);
  if (targetVertex !== null) {
    const { roads } = model.view.board;
    dist[targetVertex] = 0;
    const queue = [targetVertex];
    for (let head = 0; head < queue.length; head++) {
      const vertex = queue[head]!;
      for (const edge of model.topo.vertices[vertex]!.edges) {
        if ((roads[edge] && edge !== vacated) || !isSeaEdge(model, edge)) continue;
        const [a, b] = model.topo.edges[edge]!.vertices;
        const other = a === vertex ? b : a;
        if (dist[other]! >= 0 || avoid.has(other) || blockedFor(model, other, playerId)) continue;
        dist[other] = dist[vertex]! + 1;
        queue.push(other);
      }
    }
  }
  const context: LineContext = { line, end, next, targetVertex, dist };
  cache.set(key, context);
  return context;
}

/** 不碰東島陸地格的邊：只能放船線的船。 */
export function isLineEdge(model: BoardModel, edge: number): boolean {
  return !model.topo.edges[edge]!.hexes.some(
    (hex) => isLandHex(model, hex) && model.view.board.islands[hex] === MAIN_ISLAND,
  );
}

/** 空線起步與重開只能從自己在東島的海岸建築出發。 */
function canStartAt(model: BoardModel, playerId: string, vertex: number): boolean {
  return (
    model.view.board.buildings[vertex]?.player === playerId && islandsAt(model, vertex).includes(MAIN_ISLAND)
  );
}

/**
 * 一艘船放到（`moving` 時是移到）`edge` 的船線判定，只看船線規則（占用、連接、海盜由 hints 決定）：
 * 延伸（`line`）、自由沿岸船（`free`），或規則不收（`refused`）。非設置階段。
 */
export function lineShip(
  model: BoardModel,
  playerId: string,
  edge: number,
  options: { readonly moving?: number } = {},
): LineShip {
  const ctx = lineContext(model, playerId, options.moving);
  if (!ctx) return { kind: 'free' };
  const coastal = !isLineEdge(model, edge);
  const otherwise: LineShip = coastal ? { kind: 'free' } : { kind: 'refused' };
  if (ctx.next === 'done') return otherwise;
  const [a, b] = model.topo.edges[edge]!.vertices;
  const directions = [
    [a, b],
    [b, a],
  ] as const;
  // 新端點不能是自己船線上已有的路口（不成環）。
  const onLine = new Set(lineVertices(model, ctx.line));
  let best: { from: number; to: number } | null = null;
  for (const [from, to] of directions) {
    if (ctx.end !== null ? from !== ctx.end : !canStartAt(model, playerId, from)) continue;
    const here = ctx.dist[from]!;
    if (here <= 0 || ctx.dist[to] !== here - 1 || onLine.has(to)) continue;
    // 兩端都接得上（空線起步）時，從離目標較遠的一端出發。
    if (!best || here > ctx.dist[best.from]!) best = { from, to };
  }
  if (best) return { kind: 'line', ...best };
  // 重開：船線只有一艘沿岸船時，可改從任一個東島海岸建築走最短路徑的第一步，而且要比現在的端點嚴格更近
  // （端點已經不通時任何第一步都行）。移船不會重開。
  if (options.moving === undefined && ctx.line.edges.length === 1 && !isLineEdge(model, ctx.line.edges[0]!)) {
    const fresh = lineContext(model, playerId, undefined, EMPTY_RESTART)!;
    if (fresh.next !== 'done') {
      const current = ctx.end === null ? -1 : ctx.dist[ctx.end]!;
      for (const [from, to] of directions) {
        if (!canStartAt(model, playerId, from)) continue;
        const here = fresh.dist[from]!;
        if (here > 0 && fresh.dist[to] === here - 1 && (current < 0 || fresh.dist[to]! < current)) {
          return { kind: 'line', from, to, restart: true };
        }
      }
    }
  }
  return otherwise;
}

/**
 * 完成船線還要幾艘船：到目前目標的距離，目標是 beachhead 時再加上 beachhead 到堡壘那一段（以現在的空海邊
 * 估計）。現在走不通時為 Infinity。
 */
export function lineRemaining(model: BoardModel, playerId: string = model.selfId): number {
  const ctx = lineContext(model, playerId);
  if (!ctx || ctx.next === 'done') return 0;
  const starts =
    ctx.end !== null
      ? [ctx.end]
      : ctx.dist.flatMap((_, vertex) => (canStartAt(model, playerId, vertex) ? [vertex] : []));
  const distances = starts.map((vertex) => ctx.dist[vertex]!).filter((distance) => distance >= 0);
  if (distances.length === 0) return Infinity;
  const first = Math.min(...distances);
  if (ctx.next === 'fortress') return first;
  const beyond = lineContext(model, playerId, undefined, { start: ctx.targetVertex })!;
  const second = beyond.dist[ctx.targetVertex!]!;
  return second < 0 ? Infinity : first + second;
}

/**
 * 付費、免費與移船三個入口共用的判定：自己的船放到（`moving` 時是移到）`edge` 要不要列出；不列出回 null。
 * 規則不收的邊一律不列出；花存量的自由沿岸船（不是移船）另外要有多餘的船。移船不花存量，而且退回與解圍
 * 只有自由落點可選時擋掉會讓船線永遠卡住，所以不受存量限制。戰船不到 `level` 的進攻門檻時，會讓船線接上堡壘的
 * 放置（三個入口都算）不列出：只壓低分數不夠，全部候選都是 0 分時 `turn.pick` 仍會挑一個。合法性仍以 hints 為準。
 */
export function admitShip(model: BoardModel, level: BotLevel, edge: number, moving?: number): LineShip | null {
  const ship = lineShip(model, model.selfId, edge, moving === undefined ? {} : { moving });
  if (ship.kind === 'refused') return null;
  if (ship.kind === 'free' && moving === undefined && !(shipsLeft(model) > lineRemaining(model) + SPARE_SHIPS)) {
    return null;
  }
  if (ship.kind === 'line' && reachesFortress(model, ship, moving) && holdsShort(model, level)) return null;
  return ship;
}

/** 這一步延伸放下之後，船線是不是接上了堡壘（重開的船線要重新先到 beachhead，不會直接接上）。 */
function reachesFortress(model: BoardModel, ship: Extract<LineShip, { kind: 'line' }>, moving?: number): boolean {
  const ctx = lineContext(model, model.selfId, moving)!;
  return !ship.restart && ctx.next === 'fortress' && ship.to === ctx.targetVertex;
}

// ---------------------------------------------------------------------------
// 戰船與進攻門檻
// ---------------------------------------------------------------------------

export interface WarshipOutlook {
  /** 自己船線上的戰船數（進攻堡壘的戰力）。 */
  readonly lineWarships: number;
  /** 船線上還沒改裝的船數。 */
  readonly convertible: number;
  /** 自己手上的騎士牌，含本回合剛買、下回合才能打的。 */
  readonly handKnights: number;
  /** 牌堆可能剩下的騎士：配件表騎士數扣掉所有人打過的與自己手上的，不超過牌堆張數。 */
  readonly deckKnights: number;
  /** 接上堡壘需要的戰船數（`W_eff`）。 */
  readonly threshold: number;
}

/**
 * 配件表的騎士牌數（公開資訊，SB-D6）：3 人局移除分數牌，4 人局的分數牌換成騎士（rules 的 `initPirateIslands`）。
 */
function knightSupply(model: BoardModel): number {
  const four = model.view.players.length > 3;
  return model.profile.devDeck.filter((card) => card === 'knight' || (four && card === 'victoryPoint')).length;
}

/**
 * 自己的戰船現況與進攻門檻：`W_eff = max(2, min(W, 船線戰船 + 手上的騎士 + 牌堆可能剩下的騎士))`。湊得到的戰船
 * 比 `W` 少時門檻跟著降低，免得永遠等不到。戰船讀投影（與 hints 的 `lineWarships` 相同，不是自己的回合也算得出）。
 * 不是海盜巢穴時回 null。
 */
export function warshipOutlook(model: BoardModel, level: BotLevel): WarshipOutlook | null {
  const slot = pirateView(model);
  if (!slot) return null;
  const edges = (slot.lines[model.selfId] ?? EMPTY_LINE).edges;
  const warships = slot.warships[model.selfId] ?? [];
  const lineWarships = edges.filter((edge) => warships.includes(edge)).length;
  const me = model.view.players.find((player) => player.id === model.selfId);
  const handKnights = [...(me?.devCards ?? []), ...(me?.newDevCards ?? [])].filter((card) => card === 'knight').length;
  const played = model.view.players.reduce((sum, player) => sum + player.playedKnights, 0);
  const deckKnights = Math.min(
    model.view.devDeckSize,
    Math.max(0, knightSupply(model) - played - handKnights),
  );
  const wanted = level === 'easy' ? W_EASY : W_STD;
  const threshold = Math.max(MIN_WARSHIPS, Math.min(wanted, lineWarships + handKnights + deckKnights));
  return { lineWarships, convertible: edges.length - lineWarships, handKnights, deckKnights, threshold };
}

/** 自己的堡壘還沒收復。 */
function fortressStanding(model: BoardModel): boolean {
  return pirateView(model)?.fortresses.some((entry) => entry.player === model.selfId && entry.lairs > 0) ?? false;
}

/** 戰船還不夠、船線不該接上堡壘。 */
function holdsShort(model: BoardModel, level: BotLevel): boolean {
  const outlook = warshipOutlook(model, level);
  return outlook !== null && fortressStanding(model) && outlook.lineWarships < outlook.threshold;
}

// ---------------------------------------------------------------------------
// 船線計畫
// ---------------------------------------------------------------------------

/** 一個延伸船線的放置：依放置後到目標還要的船數排序用。 */
interface LineStep {
  readonly edge: number;
  /** 放下之後到目前目標還要幾艘船。 */
  readonly after: number;
  readonly restart: boolean;
  /** 放下之後到目標的最短路徑（不含這一艘）。 */
  readonly rest: () => number[];
}

/** 沿距離表從 `vertex` 走到目標的空海邊，每一步取 edge 最小者。 */
function pathToTarget(model: BoardModel, dist: readonly number[], vertex: number): number[] {
  const path: number[] = [];
  let at = vertex;
  while (dist[at]! > 0) {
    let step: { edge: number; to: number } | null = null;
    for (const edge of model.topo.vertices[at]!.edges) {
      if (model.view.board.roads[edge] || !isSeaEdge(model, edge)) continue;
      const [a, b] = model.topo.edges[edge]!.vertices;
      const to = a === at ? b : a;
      if (dist[to] === dist[at]! - 1 && (step === null || edge < step.edge)) step = { edge, to };
    }
    if (!step) break;
    path.push(step.edge);
    at = step.to;
  }
  return path;
}

/**
 * 現在能延伸船線的空海邊（不看海盜與費用）：離目標近的在前，同距離時一般延伸先於重開（重開會把原來那艘
 * 變成自由船），再取 edge 較小者。
 */
function lineSteps(model: BoardModel, level: BotLevel): LineStep[] {
  const ctx = lineContext(model);
  if (!ctx || ctx.next === 'done') return [];
  const out: LineStep[] = [];
  for (let edge = 0; edge < model.topo.edges.length; edge++) {
    if (model.view.board.roads[edge] || !isSeaEdge(model, edge)) continue;
    const ship = admitShip(model, level, edge);
    if (ship?.kind !== 'line') continue;
    const restart = ship.restart === true;
    const dist = restart ? lineContext(model, model.selfId, undefined, EMPTY_RESTART)!.dist : ctx.dist;
    out.push({ edge, after: dist[ship.to]!, restart, rest: () => pathToTarget(model, dist, ship.to) });
  }
  return out.sort((a, b) => a.after - b.after || Number(a.restart) - Number(b.restart) || a.edge - b.edge);
}

/** 自己現在是不是在沒有待決效果的行動階段：只有這時 `legalShips`、`legalSettlements` 代表能不能做。 */
function acting(model: BoardModel): boolean {
  const { view, selfId } = model;
  return view.hints !== undefined && view.turn.playerId === selfId && view.turn.phase === 'action' && !view.pending;
}

/** 船線到過、現在可以蓋村落的 beachhead；沒有時回 null。 */
function openBeachhead(model: BoardModel, settlementsLeft: number): number | null {
  const { view, selfId } = model;
  const slot = pirateView(model);
  const vertex = slot?.beachheads.find((entry) => entry.player === selfId)?.vertex;
  if (slot === undefined || vertex === undefined || settlementsLeft <= 0) return null;
  if (!lineVertices(model, slot.lines[selfId] ?? EMPTY_LINE).includes(vertex)) return null;
  const { buildings } = view.board;
  if (buildings[vertex] || model.neighbors[vertex]!.some((neighbor) => buildings[neighbor])) return null;
  // 行動階段以 hints 為準（例如蓋下去會擋死別人的船線時不在清單裡）。
  if (acting(model) && !view.hints!.legalSettlements.includes(vertex)) return null;
  return vertex;
}

/**
 * 船線缺少可改裝的船（`convertible === 0` 或手上騎士已經足夠改裝全部現有船）時，確保 `seafarers.line`
 * 排在 `devCard` 之前，避免沒有船可改的弱勢座位先把牌堆的騎士買光。
 */
function linePlanScore(model: BoardModel, level: BotLevel, base: PlanInput['base'], baseScore: number): number {
  const outlook = warshipOutlook(model, level);
  if (!outlook || !fortressStanding(model)) return baseScore;
  if (outlook.convertible > 0 && outlook.handKnights < outlook.convertible) return baseScore;
  const devCardScore = base.plans.find((plan) => plan.kind === 'devCard')?.score ?? 0;
  return Math.max(baseScore, devCardScore + LINE_PRIORITY_EPSILON);
}

/**
 * 船線計畫（最多一個）。船線到過 beachhead、而且那裡可以蓋時是蓋村落（`siteBlocked` 擋掉了其他以它為目標的
 * 計畫）；否則是沿最短路徑造船到目前的目標，成本是這一段的船。自己的行動階段只考慮 `legalShips` 裡的第一步，
 * 這一刻放不了（海盜擋住）就不產生，免得為做不了的一步存牌。戰船不到門檻時只規劃到接上堡壘的前一格；已經停在
 * 前一格就沒有造船計畫：否則它排上主要計畫，換牌與保留的資源會擋掉同樣要羊毛的戰船計畫。
 */
export function pirateLinePlans({ model, level, base }: PlanInput): Plan[] {
  if (!isPirateScenario(model)) return [];
  const players = model.view.players.length;
  const eta = (cost: Plan['cost']): number => etaRounds(base.hand, cost, base.yield, base.rates, players, base.kinds);
  const beachhead = openBeachhead(model, base.left.settlements);
  if (beachhead !== null) {
    const longTerm = playerYield(model, model.selfId, true);
    const value = 1 + PIP_VALUE * settlementSpotValue(model, beachhead, base.weights, longTerm);
    const cost = addCosts(COSTS.settlement);
    const rounds = eta(cost);
    return [
      {
        kind: PIRATE_LINE,
        vertex: beachhead,
        roads: [],
        ships: [],
        cost,
        nextCost: COSTS.settlement,
        value,
        eta: rounds,
        score: linePlanScore(model, level, base, value / (1 + rounds)),
        immediate: true,
      },
    ];
  }
  if (base.left.ships <= 0) return [];
  const legal = acting(model) ? (moduleHints(model.view.hints, 'seafarers')?.legalShips ?? []) : null;
  // 會接上堡壘的那一艘在戰船不夠時不在 `lineSteps` 裡，所以停在前一格時這裡找不到下一步。
  const step = lineSteps(model, level).find((entry) => legal === null || legal.includes(entry.edge));
  if (!step) return [];
  const ctx = lineContext(model)!;
  const ships = [step.edge, ...step.rest()];
  // 往堡壘的路徑最後一艘就是接上堡壘的那一艘（重開的路徑是往 beachhead，不在此列）。
  if (!step.restart && ctx.next === 'fortress' && holdsShort(model, level)) ships.pop();
  const cost = scaleCost(SHIP_COST, ships.length);
  const rounds = eta(cost) + ships.length * ETA_PER_SHIP;
  return [
    {
      kind: PIRATE_LINE,
      vertex: ctx.targetVertex,
      roads: [],
      ships,
      cost,
      nextCost: SHIP_COST,
      value: LINE_VALUE,
      eta: rounds,
      score: linePlanScore(model, level, base, LINE_VALUE / (1 + rounds)),
      immediate: false,
    },
  ];
}

/** 船線計畫的下一步：造路徑的第一艘船，或在 beachhead 蓋村落（`legalShips` 已扣存量；費用由骨架先確認）。 */
export function pirateLineStep(turn: TurnContext, plan: Plan): BotCommand | null {
  const edge = plan.ships?.[0];
  if (edge !== undefined) {
    const legal = moduleHints(turn.view.hints, 'seafarers')?.legalShips ?? [];
    return legal.includes(edge) && admitShip(turn.model, turn.level, edge)?.kind === 'line'
      ? { type: 'build.ship', edge }
      : null;
  }
  const vertex = plan.vertex;
  if (vertex === null || !(turn.view.hints?.legalSettlements ?? []).includes(vertex)) return null;
  return turn.economy.left.settlements > 0 ? { type: 'build.settlement', vertex } : null;
}

// ---------------------------------------------------------------------------
// 戰船計畫、打騎士與致勝步
// ---------------------------------------------------------------------------

/**
 * 戰船的防禦價值（劇本 bot spec §5.6）：多一艘戰船時，巡弋海盜攻擊沿岸建築的戰力（兩骰較小值）正好等於
 * 新戰船數的骰值就不再輸（少棄 `1 + 城市數` 張牌）。只讀公開盤面與自己的手牌張數，保持 B-FAIR。
 */
function warshipDefenseValue(model: BoardModel, base: PlanInput['base'], outlook: WarshipOutlook): number {
  if (model.view.board.pirate === null || model.view.devDeckSize <= 0) return 0;
  const slot = pirateView(model);
  if (!slot || slot.route.length === 0) return 0;
  const ownedWarships = slot.warships[model.selfId]?.length ?? 0;
  const warships = ownedWarships + outlook.handKnights;
  if (warships >= SURE_WARSHIPS - 1) return 0;
  const knightProb = outlook.deckKnights / model.view.devDeckSize;
  if (knightProb <= 0) return 0;
  const exposed = slot.route.filter((hex) =>
    model.hexVertices[hex]!.some((vertex) => {
      const building = model.view.board.buildings[vertex];
      return building?.player === model.selfId && !pirateVertexLocked(model, vertex);
    }),
  ).length;
  if (exposed === 0) return 0;
  const cities = model.view.board.buildings.filter((building) => building?.player === model.selfId && building.city).length;
  const owed = 1 + cities;
  const expectedDiscard = 0.5 * (owed + Math.min(handSize(base.hand), owed));
  // min(d1, d2) === warships + 1 的機率為 (11 - 2 * warships) / 36。
  const winReduction = (11 - 2 * warships) / 36;
  const rolls = DEFENSE_ROUNDS * model.view.players.length;
  return rolls * (exposed / slot.route.length) * winReduction * expectedDiscard * knightProb * DEFENSE_CARD_VP;
}

/**
 * 戰船計畫（最多一個）：自己的堡壘還沒收復、手上的騎士湊不到門檻、而且船線上還有手上騎士改裝不完的船時，
 * 買一張發展卡。這次補得上的戰船數是「距門檻的差」與「多出來可改裝的船」取小。
 *
 * 價值：船線停在接上堡壘的前一格時取 `WARSHIP_VALUE`，否則依補得上的數量與距離打折；再加上降低巡弋海盜
 * 棄牌損失的防禦估值（`warshipDefenseValue`）。
 */
export function pirateWarshipPlans({ model, level, base }: PlanInput): Plan[] {
  const outlook = warshipOutlook(model, level);
  if (!outlook || !fortressStanding(model) || model.view.devDeckSize <= 0) return [];
  const gap = outlook.threshold - outlook.lineWarships - outlook.handKnights;
  const usable = Math.min(gap, outlook.convertible - outlook.handKnights);
  const remaining = lineRemaining(model);
  if (usable <= 0 || !Number.isFinite(remaining)) return [];
  const waiting = lineContext(model)!.next === 'fortress' && remaining === 1;
  const ahead = Math.max(0, remaining - 1);
  const offense = waiting ? WARSHIP_VALUE : (WARSHIP_VALUE * usable) / outlook.threshold / (1 + ahead);
  const value = offense + warshipDefenseValue(model, base, outlook);
  const cost = addCosts(COSTS.devCard);
  const rounds = etaRounds(base.hand, cost, base.yield, base.rates, model.view.players.length, base.kinds);
  return [
    {
      kind: PIRATE_WARSHIP,
      vertex: null,
      roads: [],
      ships: [],
      cost,
      nextCost: COSTS.devCard,
      value,
      eta: rounds,
      score: value / (1 + rounds),
      immediate: false,
    },
  ];
}

/** 戰船計畫的下一步：牌堆還有牌就買（費用由骨架先確認）。 */
export function pirateWarshipStep(turn: TurnContext): BotCommand | null {
  return turn.view.devDeckSize > 0 ? { type: 'build.devCard' } : null;
}

/**
 * 打騎士改裝戰船，擲骰前與行動階段都用：手上有能打的騎士、而且 hints 說船線上有可改的船。海盜巢穴沒有強盜，
 * 指令不帶目標格（`hex: null`）。戰船同時是海盜攻擊時的戰力，所以能打就打；海盜移出遊戲後（沒有任何堡壘還有 lair）不打。
 */
export function pirateWarshipPlay(turn: TurnContext): Scored<BotCommand>[] {
  if (!isPirateScenario(turn.model) || !canPlay(turn, 'knight')) return [];
  // 所有堡壘都收復後海盜移出遊戲，戰船既不能防禦也不能進攻；打騎士只會占掉當回合的發展卡額度。
  if (!pirateView(turn.model)?.fortresses.some((fortress) => fortress.lairs > 0)) return [];
  const target = moduleHints(turn.view.hints, 'seafarers')?.pirateLine?.warshipTarget;
  if (target === undefined || target === null) return [];
  return [{ item: { type: 'dev.playKnight', hex: null }, score: WARSHIP_PLAY_SCORE }];
}

/**
 * 做了就獲勝的一步（行動階段接管，兩種難度都直接送：easy 的 topK 可能挑到別的候選，自己的報價也會讓骨架先
 * 等回應）。海盜巢穴要收復自己的堡壘而且達到目標分：
 * - 已經收復、差 1 分時，付得起的城市或聚落（沒有最長道路與最大軍隊，一步最多加 1 分）；
 * - 只剩 1 枚 lair、戰船數大過任何骰值、收復加的 1 分就夠時，直接結束回合讓進攻發生。
 */
export function pirateWinningStep(turn: TurnContext): BotCommand | null {
  const { model, view, economy, me } = turn;
  const fortress = pirateView(model)?.fortresses.find((entry) => entry.player === model.selfId);
  if (!fortress) return null;
  if ((me.ownScore ?? me.publicScore) + 1 < targetOf(view, model.selfId)) return null;
  const hints = view.hints!;
  if (fortress.lairs > 0) {
    const line = moduleHints(hints, 'seafarers')?.pirateLine;
    const sure = fortress.lairs === 1 && line?.attackOnEnd === true && line.lineWarships >= SURE_WARSHIPS;
    return sure ? { type: 'turn.end' } : null;
  }
  const city = hints.legalCities[0];
  if (city !== undefined && economy.left.cities > 0 && canAfford(economy.hand, COSTS.city)) {
    return { type: 'build.city', vertex: city };
  }
  const settlement = hints.legalSettlements[0];
  if (settlement !== undefined && economy.left.settlements > 0 && canAfford(economy.hand, COSTS.settlement)) {
    return { type: 'build.settlement', vertex: settlement };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 移船：延伸、退回與解圍
// ---------------------------------------------------------------------------

type Movable = { readonly edge: number; readonly targets: readonly number[] };

const move = (from: number, to: number): Scored<BotCommand> => ({
  item: { type: 'ship.move', from, to },
  score: LINE_MOVE_SCORE,
});

function touches(model: BoardModel, edge: number, vertex: number | null): boolean {
  return vertex !== null && model.topo.edges[edge]!.vertices.includes(vertex);
}

/** 退回末端船：能直接成為延伸的落點優先，沒有時取 edge 最小的自由落點。 */
function backtrackMove(model: BoardModel, level: BotLevel, ship: Movable): Scored<BotCommand>[] {
  const ranked = ship.targets
    .flatMap((target) => {
      const placed = admitShip(model, level, target, ship.edge);
      return placed ? [{ target, rank: placed.kind === 'line' ? 0 : 1 }] : [];
    })
    .sort((a, b) => a.rank - b.rank || a.target - b.target);
  return ranked.length === 0 ? [] : [move(ship.edge, ranked[0]!.target)];
}

/**
 * 端點接著自己的自由船時退不回去（換回合也不會消失）：把其中一艘移到不碰端點的邊，優先不碰船線上任何路口的。
 * 一回合只能移一艘，所以退回（或端點因此走得通而直接延伸）在下一回合。
 */
function detachMove(
  model: BoardModel,
  level: BotLevel,
  line: { readonly end: number | null; readonly edges: readonly number[] },
  movable: readonly Movable[],
): Scored<BotCommand>[] {
  const vertices = lineVertices(model, lineContext(model)!.line);
  for (const ship of movable) {
    if (line.edges.includes(ship.edge) || !touches(model, ship.edge, line.end)) continue;
    const ranked = ship.targets
      .filter((target) => !touches(model, target, line.end) && admitShip(model, level, target, ship.edge) !== null)
      .map((target) => ({ target, near: Number(vertices.some((vertex) => touches(model, target, vertex))) }))
      .sort((a, b) => a.near - b.near || a.target - b.target);
    if (ranked.length > 0) return [move(ship.edge, ranked[0]!.target)];
  }
  return [];
}

/**
 * 把船從 `from` 移到 `to` 之後，現在付得起、而且合法的村落位置有沒有哪一個失去連接。這種移法先不列出：easy 的
 * topK 可能在蓋之前就挑到移船（那個村落可能正好湊到目標分）；蓋完之後同一個視窗仍可以移。
 */
function strandsSettlement(turn: TurnContext, from: number, to: number): boolean {
  const { model, view, ctx, economy } = turn;
  if (economy.left.settlements <= 0 || !canAfford(economy.hand, COSTS.settlement)) return false;
  return (view.hints?.legalSettlements ?? []).some(
    (vertex) =>
      touches(model, from, vertex) &&
      !touches(model, to, vertex) &&
      !model.topo.vertices[vertex]!.edges.some(
        (edge) => edge !== from && view.board.roads[edge]?.player === ctx.selfId,
      ),
  );
}

/**
 * 船線的移船候選，easy 也做（收復堡壘是必達目標）。沒被圍死時：把可移動的自由船移成延伸（移後離目標近的
 * 在前）。被圍死時只做兩件事：能退就退回末端船（端點停在自己的 beachhead 時除外）；原因是 `attached` 就解圍。
 * 其他原因（時機、海盜、沒有落點）不送船線步驟。
 */
export function pirateLineMoves(turn: TurnContext): Scored<BotCommand>[] {
  const { model } = turn;
  if (!isPirateScenario(model)) return [];
  const hints = moduleHints(turn.view.hints, 'seafarers');
  const line = hints?.pirateLine;
  const movable: readonly Movable[] = (hints?.movableShips ?? []).map((ship) => ({
    edge: ship.edge,
    targets: ship.targets.filter((target) => !strandsSettlement(turn, ship.edge, target)),
  }));
  if (!line || movable.length === 0) return [];
  if (line.stuck) {
    if (line.backtrack) {
      // 端點停在自己的 beachhead 時不退：退掉末端船之後目標變回 beachhead，下一步就是把它造回去，
      // 來回耗船，那裡的村落也可能因此拿不到。
      const beachhead = pirateView(model)?.beachheads.find((entry) => entry.player === model.selfId)?.vertex;
      if (line.next === 'fortress' && line.end === beachhead) return [];
      const last = movable.find((ship) => ship.edge === line.edges[line.edges.length - 1]);
      return last ? backtrackMove(model, turn.level, last) : [];
    }
    return line.backtrackBlocked === 'attached' ? detachMove(model, turn.level, line, movable) : [];
  }
  return movable
    .flatMap((ship) =>
      ship.targets.flatMap((target) => {
        const placed = admitShip(model, turn.level, target, ship.edge);
        if (placed?.kind !== 'line') return [];
        const after = lineContext(model, model.selfId, ship.edge)!.dist[placed.to]!;
        return [{ from: ship.edge, target, after }];
      }),
    )
    .sort((a, b) => a.after - b.after || a.from - b.from || a.target - b.target)
    .map(({ from, target }) => move(from, target));
}

// ---------------------------------------------------------------------------
// 劇本 frame
// ---------------------------------------------------------------------------

/** `seven.steal`：偷公開分數最高的對手，同分取手牌多者，再同分取座位序在前者；沒有對象時送 null。 */
export function pirateSevenSteal(turn: TurnContext): BotCommand | null {
  const victims = moduleHints(turn.view.hints, 'seafarers')?.sevenSteal;
  if (!victims) return null;
  const ranked = turn.view.players
    .filter((player) => victims.includes(player.id))
    .sort((a, b) => b.publicScore - a.publicScore || b.handSize - a.handSize || a.seat - b.seat);
  return { type: SEVEN_STEAL_COMMAND, victim: ranked[0]?.id ?? null };
}

/** `pirate.gift`：在供應堆還有的資源裡，照豐收之年的挑法拿一張。 */
export function pirateGiftChoice(turn: TurnContext): BotCommand | null {
  const choices = moduleHints(turn.view.hints, 'seafarers')?.pirateGift ?? [];
  const bank = Object.fromEntries(
    RESOURCES.map((resource) => [resource, choices.includes(resource) ? turn.view.bank[resource] : 0]),
  ) as Record<Resource, number>;
  const resource = plentyPick(turn, turn.economy.hand, bank);
  return resource === null ? null : { type: PIRATE_GIFT_COMMAND, resource };
}
