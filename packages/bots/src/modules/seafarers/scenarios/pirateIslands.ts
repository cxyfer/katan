/**
 * 海盜巢穴（劇本 bot spec §5.6）：西島船線、堡壘與兩個劇本 frame。只在 `pirate-islands` 生效（SB-D7）。
 *
 * - 船線模型（`lineContext`、`lineShip`）：用投影重算規則端的同名函式（rules 的 `pirateIslands.ts`）。hints 沒有
 *   距離表，`legalShips` 也混著自由沿岸邊，所以哪一艘船算延伸要自己判定；`sf-pirate-line-parity.test.ts` 逐分支
 *   比對兩邊。分支：一般延伸、空線起步、重開（只有放置）、移船後延伸（移出的邊視為空，移出末端船時先截短）。
 * - 放置的共用入口（`admitShip`）：付費、免費（Road Building）與移船都經它。自由沿岸船要花存量時，只在存量比
 *   完成船線還需要的船多 `SPARE_SHIPS` 艘以上才列出。
 * - 計畫 `seafarers.line`：到過 beachhead 而且現在能蓋就先蓋村落，否則沿船線造下一艘。
 * - 移船（`pirateLineMoves`）：自由船能移成延伸時移過去；被圍死（`stuck`）時退回末端船（端點停在自己的
 *   beachhead 時不退），端點接著自己的自由船（`attached`）時先把那艘移開，下一回合再處理船線。
 * - `siteBlocked`：東島以外一律不能蓋，自己的 beachhead 也算（計畫不以它為目標；到達後它進 `legalSettlements`）。
 * - `vertexLocked`：還沒收復的堡壘不產出、不能升級。
 * - `seven.steal`、`pirate.gift`。
 *
 * 合法性一律取自 hints（`legalShips`、`movableShips`、`legalSettlements`、`sevenSteal`、`pirateGift`），這裡的模型
 * 只用來規劃與估值。決定性（P4）：不讀事件；亂數只經 `turn.pick`。戰船與進攻時機尚未處理（SB7b）。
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
import { plentyPick } from '../../../base/cards.ts';
import { isLandHex, isSeaEdge, playerYield, type BoardModel } from '../../../board.ts';
import { addCosts, canAfford, etaRounds, PIP_VALUE, scaleCost, settlementSpotValue, type Plan } from '../../../economy.ts';
import { islandsAt, shipsLeft } from '../../../sea.ts';
import type { BotCommand, PlanInput, Scored, TurnContext } from '../../types.ts';
import { moduleHints, moduleView } from '../../view.ts';
import { ETA_PER_SHIP } from '../plan.ts';

/** 沿西島船線前進（以及在 beachhead 蓋村落）的計畫種類。 */
export const PIRATE_LINE = 'seafarers.line' as const;

/**
 * 往堡壘前進的計畫價值（勝利分當量）：收復堡壘是勝利的必要條件，收復後它也是一座計分的村落。未經對局調校，
 * SB7b 與戰船計畫一起校準。
 */
export const LINE_VALUE = 2;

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
 * 只有自由落點可選時擋掉會讓船線永遠卡住，所以不受存量限制。合法性仍以 hints 為準。
 */
export function admitShip(model: BoardModel, edge: number, moving?: number): LineShip | null {
  const ship = lineShip(model, model.selfId, edge, moving === undefined ? {} : { moving });
  if (ship.kind === 'refused') return null;
  if (ship.kind === 'free' && moving === undefined && !(shipsLeft(model) > lineRemaining(model) + SPARE_SHIPS)) {
    return null;
  }
  return ship;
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
function lineSteps(model: BoardModel): LineStep[] {
  const ctx = lineContext(model);
  if (!ctx || ctx.next === 'done') return [];
  const out: LineStep[] = [];
  for (let edge = 0; edge < model.topo.edges.length; edge++) {
    if (model.view.board.roads[edge] || !isSeaEdge(model, edge)) continue;
    const ship = admitShip(model, edge);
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
 * 船線計畫（最多一個）。船線到過 beachhead、而且那裡可以蓋時是蓋村落（`siteBlocked` 擋掉了其他以它為目標的
 * 計畫）；否則是沿最短路徑造船到目前的目標，成本是這一段的船。自己的行動階段只考慮 `legalShips` 裡的第一步，
 * 這一刻放不了（海盜擋住）就不產生，免得為做不了的一步存牌。
 */
export function pirateLinePlans({ model, base }: PlanInput): Plan[] {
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
        score: value / (1 + rounds),
        immediate: true,
      },
    ];
  }
  if (base.left.ships <= 0) return [];
  const legal = acting(model) ? (moduleHints(model.view.hints, 'seafarers')?.legalShips ?? []) : null;
  const step = lineSteps(model).find((entry) => legal === null || legal.includes(entry.edge));
  if (!step) return [];
  const ships = [step.edge, ...step.rest()];
  const cost = scaleCost(SHIP_COST, ships.length);
  const rounds = eta(cost) + ships.length * ETA_PER_SHIP;
  return [
    {
      kind: PIRATE_LINE,
      vertex: lineContext(model)!.targetVertex,
      roads: [],
      ships,
      cost,
      nextCost: SHIP_COST,
      value: LINE_VALUE,
      eta: rounds,
      score: LINE_VALUE / (1 + rounds),
      immediate: false,
    },
  ];
}

/** 船線計畫的下一步：造路徑的第一艘船，或在 beachhead 蓋村落（`legalShips` 已扣存量；費用由骨架先確認）。 */
export function pirateLineStep(turn: TurnContext, plan: Plan): BotCommand | null {
  const edge = plan.ships?.[0];
  if (edge !== undefined) {
    const legal = moduleHints(turn.view.hints, 'seafarers')?.legalShips ?? [];
    return legal.includes(edge) && admitShip(turn.model, edge)?.kind === 'line' ? { type: 'build.ship', edge } : null;
  }
  const vertex = plan.vertex;
  if (vertex === null || !(turn.view.hints?.legalSettlements ?? []).includes(vertex)) return null;
  return turn.economy.left.settlements > 0 ? { type: 'build.settlement', vertex } : null;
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
function backtrackMove(model: BoardModel, ship: Movable): Scored<BotCommand>[] {
  const ranked = ship.targets
    .flatMap((target) => {
      const placed = admitShip(model, target, ship.edge);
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
  line: { readonly end: number | null; readonly edges: readonly number[] },
  movable: readonly Movable[],
): Scored<BotCommand>[] {
  const vertices = lineVertices(model, lineContext(model)!.line);
  for (const ship of movable) {
    if (line.edges.includes(ship.edge) || !touches(model, ship.edge, line.end)) continue;
    const ranked = ship.targets
      .filter((target) => !touches(model, target, line.end) && admitShip(model, target, ship.edge) !== null)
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
      return last ? backtrackMove(model, last) : [];
    }
    return line.backtrackBlocked === 'attached' ? detachMove(model, line, movable) : [];
  }
  return movable
    .flatMap((ship) =>
      ship.targets.flatMap((target) => {
        const placed = admitShip(model, target, ship.edge);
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
