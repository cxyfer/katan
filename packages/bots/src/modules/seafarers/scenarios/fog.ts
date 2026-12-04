/**
 * 未知海域（劇本 bot spec §5.3、§4.6）。只在 `fog-islands` 生效（SB-D7）。
 *
 * - 剩餘組成（`fogRemaining`）：只用投影與公開配件表推算（`FOG_TILES`、`fogIslandsMap`），不讀事件，投影裡也
 *   沒有面朝下的牌庫。
 * - 探索期望值（`fogHexValue`）：Σ P(地形) × 即時獎勵 ＋ P(陸地) × 開拓點值。
 * - 探索計畫 `seafarers.explore`：造路或造船到一條緊鄰空格交叉點的邊。路徑在第一條這樣的邊結束（放下那一步就
 *   會翻開），之後重新規劃。移船不翻開（`fogOnMove` 關閉），所以不產生移船候選。
 * - `fog.choose`：一次放置碰到多個空格時，選之後最容易開拓的那個。
 *
 * 合法性一律取自 hints（`legalRoads`、`legalShips`）與 frame 的 `hexes`，這裡的模型只用來規劃與估值。
 * 決定性（P4）：不讀事件；亂數只經 `turn.pick`。
 */

import {
  COSTS,
  FOG_TILES,
  fogIslandsMap,
  getTopology,
  RESOURCES,
  SHIP_COST,
  TERRAIN_RESOURCE,
  type FogTile,
  type GameView,
  type PublicModulePendingView,
} from '@katan/rules';
import { isLandEdge, isSeaEdge, pipsOf, roadPath, searchRoads, type BoardModel } from '../../../board.ts';
import {
  etaRounds,
  MAX_PLAN_ROADS,
  PIP_VALUE,
  scaleCost,
  wildcardWeight,
  type KindTable,
  type Plan,
} from '../../../economy.ts';
import { searchShips, touchesPirate } from '../../../sea.ts';
import type { BotCommand, PlanInput, TurnContext } from '../../types.ts';
import { moduleHints, moduleView } from '../../view.ts';
import { ETA_PER_SHIP, MAX_PLAN_SHIPS, PLANS_KEPT } from '../plan.ts';

/** 探索迷霧的計畫種類。 */
export const FOG_EXPLORE = 'seafarers.explore' as const;

/** easy 的探索船路上限（spec §5.3；standard 沿用 `MAX_PLAN_SHIPS`）。道路上限兩種難度都是 `MAX_PLAN_ROADS`。 */
export const EASY_MAX_EXPLORE_SHIPS = 2;

/** 一張資源牌折成的勝利分當量：發展卡的基準值 0.55 除以它的 3 張成本。乘上該資源的權重後使用。 */
export const EXPLORE_CARD_VP = 0.18;

/**
 * `fog.choose` 的比較順序：期望值優先，其次自己的路網碰到幾個交叉點，最後相鄰幾格已知陸地（最多 6）。
 * 同一次選擇裡期望值只差開拓點值，最小的非零差約 0.003；乘上這個倍數後仍遠大於後兩項的總和（最多 66）。
 */
const CHOICE_VALUE_SCALE = 1_000_000;
const CHOICE_CONTACT_SCALE = 10;

export function isFogScenario(model: BoardModel): boolean {
  return model.profile.scenario === 'fog-islands';
}

/** 尚未翻開的空格與剩下的板塊、圓片（都是公開資訊推得的結果）。 */
export interface FogRemaining {
  readonly hexes: readonly number[];
  readonly tiles: Readonly<Record<FogTile, number>>;
  readonly discs: readonly number[];
}

/**
 * 剩餘組成：原始空格扣掉投影中仍未翻開的格，就是已翻開的格；配件表扣掉它們的地形與圓片。翻開的海沒有圓片。
 * 沒有未知海域的投影回 null。
 */
export function fogRemaining(view: GameView): FogRemaining | null {
  const hidden = moduleView(view, 'seafarers')?.fog;
  const players = view.players.length;
  if (!hidden || (players !== 3 && players !== 4)) return null;
  const map = fogIslandsMap(players);
  const topo = getTopology(view.board.topologyId);
  const unrevealed = new Set(hidden);
  const tiles = { ...FOG_TILES };
  const discs = map.discs.slice();
  for (const cell of map.fog) {
    const hex = topo.hexes.findIndex((info) => info.q === cell.q && info.r === cell.r);
    if (hex < 0 || unrevealed.has(hex)) continue;
    const tile = view.board.terrain[hex] as FogTile;
    if (tiles[tile] > 0) tiles[tile] -= 1;
    const disc = discs.indexOf(view.board.numbers[hex] ?? 0);
    if (disc >= 0) discs.splice(disc, 1);
  }
  return { hexes: hidden, tiles, discs };
}

/** 翻開陸地之後，這格旁邊有沒有還能蓋聚落的交叉點（距離規則與模組封鎖；空格現在還算海，不能用 `isFreeSpot`）。 */
function hasOpenSpot(model: BoardModel, hex: number): boolean {
  const { buildings } = model.view.board;
  return model.hexVertices[hex]!.some(
    (vertex) =>
      !buildings[vertex] &&
      !model.siteBlocked?.(model, vertex) &&
      model.neighbors[vertex]!.every((neighbor) => !buildings[neighbor]),
  );
}

/**
 * 翻開 `hex` 的期望值（勝利分當量）。
 * - 即時獎勵：一般陸地 1 張該格資源（銀行沒有該資源時為 0）；金礦 1 張自選（銀行全空時為 0），以最高的資源
 *   權重計；海為 0。
 * - 開拓點值：翻開的陸地讓旁邊的聚落多出的產能，＝ `PIP_VALUE` × 剩餘圓片的平均點數 × 陸地板塊的平均權重。
 *   這格旁邊已經蓋不了聚落時為 0。
 */
export function fogHexValue(model: BoardModel, weights: KindTable, remaining: FogRemaining, hex: number): number {
  const { bank } = model.view;
  const entries = Object.entries(remaining.tiles) as [FogTile, number][];
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  if (total <= 0) return 0;
  let reward = 0;
  let land = 0;
  let landWeight = 0;
  for (const [tile, count] of entries) {
    if (tile === 'sea' || count <= 0) continue;
    const resource = TERRAIN_RESOURCE[tile];
    const weight = resource ? weights[resource] : wildcardWeight(weights);
    const stocked = resource ? bank[resource] > 0 : RESOURCES.some((kind) => bank[kind] > 0);
    if (stocked) reward += count * weight * EXPLORE_CARD_VP;
    land += count;
    landWeight += count * weight;
  }
  if (land === 0) return 0;
  const pips = remaining.discs.reduce((sum, disc) => sum + pipsOf(disc), 0) / Math.max(1, remaining.discs.length);
  const frontier = hasOpenSpot(model, hex) ? PIP_VALUE * pips * (landWeight / land) : 0;
  return reward / total + (land / total) * frontier;
}

export type ExploreKind = 'road' | 'ship';

/** 一條會翻開空格的邊，以及走到它要新放的棋子。 */
export interface ExplorePath {
  /** 放下它就會翻開的邊（路徑的最後一步）。 */
  readonly edge: number;
  /** 依放置順序排列的新邊，最後一條是 `edge`；前面的邊都不碰空格。 */
  readonly path: readonly number[];
  /** `edge` 兩端碰到的空格（遞增）；多於一格時由放置者選。 */
  readonly hexes: readonly number[];
}

/** 一條邊兩端交叉點碰到的未知空格（遞增、不重複）。 */
function fogHexesAt(topo: BoardModel['topo'], hidden: ReadonlySet<number>, edge: number): number[] {
  const out = new Set<number>();
  for (const vertex of topo.edges[edge]!.vertices) {
    for (const hex of topo.vertices[vertex]!.hexes) if (hidden.has(hex)) out.add(hex);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * 最多放 `cap` 個同一種棋子能到達的、緊鄰空格交叉點的邊（每條邊取最短的路徑），依 edge index 排列。
 * 路徑只走不碰空格的邊：碰到空格的那一步一定翻開，所以不能穿過。最後一條邊只需要一端接得上（另一端有對手
 * 建築也能放）。規則依據：`exploreAtEdge` 檢查放置邊的兩個端點；建造的接續條件與 `sea.ts`／`board.ts` 的搜尋相同。
 */
export function explorePaths(model: BoardModel, kind: ExploreKind, cap: number): ExplorePath[] {
  const hidden = new Set(moduleView(model.view, 'seafarers')?.fog ?? []);
  if (cap <= 0 || hidden.size === 0) return [];
  const { topo, selfId } = model;
  const clear = (edge: number): boolean => fogHexesAt(topo, hidden, edge).length === 0;
  const search =
    kind === 'ship'
      ? searchShips(model, selfId, cap - 1, { passable: clear })
      : searchRoads(
          { ...model, routeEdge: (at, edge) => clear(edge) && model.routeEdge?.(at, edge) !== false },
          selfId,
          cap - 1,
        );
  const open = (edge: number): boolean =>
    kind === 'ship'
      ? isSeaEdge(model, edge) && !touchesPirate(model, edge)
      : isLandEdge(model, edge) && model.routeEdge?.(model, edge) !== false;
  const out: ExplorePath[] = [];
  for (let edge = 0; edge < topo.edges.length; edge++) {
    if (model.view.board.roads[edge] || !open(edge)) continue;
    const hexes = fogHexesAt(topo, hidden, edge);
    if (hexes.length === 0) continue;
    const [a, b] = topo.edges[edge]!.vertices;
    const from = search.distance[b]! < search.distance[a]! ? b : a;
    // 搜尋深度是 cap − 1，所以有限的距離一定放得下這最後一步。
    if (search.distance[from]! === Infinity) continue;
    out.push({ edge, path: [...roadPath(search, from), edge], hexes });
  }
  return out;
}

/**
 * 探索計畫：道路 ≤ `MAX_PLAN_ROADS` 條，或船 ≤ 4 艘（easy ≤ 2），都不超過棋子存量。價值＝最後一條邊碰到的
 * 空格中最高的期望值（多於一格時自己選）。距離只反映在 eta 與成本上。翻開不直接得分，不算立即得分。
 */
export function fogExplorePlans({ model, level, base }: PlanInput): Plan[] {
  if (!isFogScenario(model)) return [];
  const { view } = model;
  const remaining = fogRemaining(view);
  if (!remaining) return [];
  const values = new Map(remaining.hexes.map((hex) => [hex, fogHexValue(model, base.weights, remaining, hex)]));
  const shipCap = level === 'easy' ? EASY_MAX_EXPLORE_SHIPS : MAX_PLAN_SHIPS;
  const kinds = [
    { kind: 'road' as const, unit: COSTS.road, cap: Math.min(MAX_PLAN_ROADS, base.left.roads) },
    { kind: 'ship' as const, unit: SHIP_COST, cap: Math.min(shipCap, base.left.ships) },
  ];
  const candidates: { plan: Plan; edge: number }[] = [];
  for (const { kind, unit, cap } of kinds) {
    for (const { edge, path, hexes } of explorePaths(model, kind, cap)) {
      const value = Math.max(...hexes.map((hex) => values.get(hex)!));
      // 剩下的板塊全是海時沒有可拿的東西。
      if (value <= 0) continue;
      const cost = scaleCost(unit, path.length);
      const eta =
        etaRounds(base.hand, cost, base.yield, base.rates, view.players.length, base.kinds) + path.length * ETA_PER_SHIP;
      candidates.push({
        edge,
        plan: {
          kind: FOG_EXPLORE,
          vertex: null,
          roads: kind === 'road' ? [...path] : [],
          ships: kind === 'ship' ? [...path] : [],
          cost,
          nextCost: unit,
          value,
          eta,
          score: value / (1 + eta),
          immediate: false,
        },
      });
    }
  }
  const steps = (plan: Plan): number => plan.roads.length + plan.ships!.length;
  candidates.sort((a, b) => b.plan.score - a.plan.score || steps(a.plan) - steps(b.plan) || a.edge - b.edge);
  return candidates.slice(0, PLANS_KEPT).map((candidate) => candidate.plan);
}

/** 探索計畫的目標邊（路徑的最後一步，放下它就會翻開空格）。 */
export function exploreTarget(plan: Plan): number {
  return plan.ships![plan.ships!.length - 1]!;
}

/**
 * 預設規則下 `ship.move` 不翻開迷霧；移船若落進活躍走船探索計畫的目標邊，會直接占住該邊卻未翻開空格。
 * 非 `fogOnMove` 的未知海域中回傳 true，阻止移船落上該邊。
 */
export function blocksExploreTarget(model: BoardModel, plans: readonly Plan[], edge: number): boolean {
  if (!isFogScenario(model) || model.profile.fogOnMove) return false;
  return plans.some((plan) => plan.kind === FOG_EXPLORE && (plan.ships?.length ?? 0) > 0 && exploreTarget(plan) === edge);
}

/**
 * `edge` 上的船是不是某個活躍的走船探索計畫半途的航線：拿掉它之後，到那個空格要多造船。
 * 移船（`actions.ts`）不拆這種船；非未知海域劇本一律 false。
 */
export function onExploreRoute(model: BoardModel, plans: readonly Plan[], edge: number): boolean {
  if (!isFogScenario(model)) return false;
  const routes = plans.filter((plan) => plan.kind === FOG_EXPLORE && (plan.ships?.length ?? 0) > 0);
  if (routes.length === 0) return false;
  const hidden = new Set(moduleView(model.view, 'seafarers')?.fog ?? []);
  if (hidden.size === 0) return false;
  const depth = Math.max(...routes.map((plan) => plan.ships!.length));
  const clear = (at: number): boolean => fogHexesAt(model.topo, hidden, at).length === 0;
  const lifted = searchShips(model, model.selfId, depth - 1, { moving: edge, passable: clear });
  return routes.some((plan) => {
    const [a, b] = model.topo.edges[exploreTarget(plan)]!.vertices;
    return Math.min(lifted.distance[a]!, lifted.distance[b]!) + 1 > plan.ships!.length;
  });
}

/** 探索計畫的下一步：路徑的第一條路或第一艘船（費用由骨架先確認，`legalRoads` 不扣存量）。 */
export function fogPlanStep(turn: TurnContext, plan: Plan): BotCommand | null {
  const { view, economy } = turn;
  const road = plan.roads[0];
  if (road !== undefined) {
    return (view.hints?.legalRoads ?? []).includes(road) && economy.left.roads > 0 ? { type: 'build.road', edge: road } : null;
  }
  const ship = plan.ships?.[0];
  const legal = moduleHints(view.hints, 'seafarers')?.legalShips ?? [];
  return ship !== undefined && legal.includes(ship) ? { type: 'build.ship', edge: ship } : null;
}

/** 空格的交叉點中，自己的建築、路或船碰到幾個。 */
function ownContacts(model: BoardModel, hex: number): number {
  const { buildings, roads } = model.view.board;
  return model.hexVertices[hex]!.filter(
    (vertex) =>
      buildings[vertex]?.player === model.selfId ||
      model.topo.vertices[vertex]!.edges.some((edge) => roads[edge]?.player === model.selfId),
  ).length;
}

/** 與空格共邊的格中，已知是陸地的有幾格（未翻開的格在投影裡是海）。 */
function knownLandAround(model: BoardModel, hex: number): number {
  return model.topo.edges.filter(
    (edge) => edge.hexes.includes(hex) && edge.hexes.some((other) => other !== hex && model.hexLand[other]),
  ).length;
}

/**
 * `fog.choose`：期望值最高的空格（剩餘板塊相同，差別只在旁邊還能不能蓋聚落）；同值時選自己路網碰到較多
 * 交叉點、旁邊已知陸地較多的格，再同分取 hex 較小者（easy 由 `turn.pick` 挑）。
 */
export function fogChoice(turn: TurnContext, frame: PublicModulePendingView): BotCommand | null {
  const { view, model } = turn;
  const hexes = (frame.data as { hexes?: readonly number[] } | undefined)?.hexes ?? [];
  const remaining = fogRemaining(view);
  if (!remaining) return null;
  const hex = turn.pick(
    [...hexes]
      .sort((a, b) => a - b)
      .map((item) => ({
        item,
        score:
          fogHexValue(model, turn.economy.weights, remaining, item) * CHOICE_VALUE_SCALE +
          ownContacts(model, item) * CHOICE_CONTACT_SCALE +
          knownLandAround(model, item),
      })),
  );
  return hex === null ? null : { type: 'fog.choose', hex };
}
