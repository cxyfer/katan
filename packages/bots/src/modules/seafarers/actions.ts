/**
 * Seafarers 的行動候選（SF 計畫 §4.2）。
 *
 * - `actions`：
 *   - 立即蓋聚落：base 的立即建造（`buildDecision` 的第一步）只看產能，不計小島加分；買得起聚落時，
 *     小島上的合法點另外回傳一個 `build.settlement` 候選，分數與 base 同單位（勝利分當量）：
 *     `1 + PIP_VALUE × settlementSpotValue`，再加上 `islandBonus.points` × 還沒領過加分的獎勵島數。島嶼加分是
 *     實際的勝利分，而且這座島的加分只有這一次，所以權重為 1（不打折，與島嶼計畫的價值相同）。
 *     同一個指令在 base 與這裡各出現一次，骨架合併候選時去重（保留最高分），不會佔掉 easy topK 的名額。
 *     沒有船的出發點時，沿海計畫的建地也以同樣的方式另外回傳（`coastSettlements`，#171）。
 *   - 移船（島嶼計畫）：只有 standard 會移（easy 不移船，D-SF2）。條件：有一艘不在任何島嶼計畫路徑上的葉端船
 *     （拿掉它，所有島嶼計畫所需的船數都不變），而且它的 `targets` 含最佳計畫的下一條邊，就把它移到
 *     那條邊，讓計畫少造一艘。布匹產地另外不拆通往部落的半途航線（`onTribeRoute`），世外部落不拆長禮物航線
 *     （`lengthensRoute`）。`from` 與 `to` 只取自 `hints.movableShips`（D-SF6：船圈與迴路的判定留給 rules，
 *     日後改判時只有 hints 會變）。移船不花船，所以計畫以「存量 + 1」的容量評估：15 艘船都在盤面上時，付費造船
 *     沒有計畫，但一次合法的移船仍能推進登島。
 *   - 移船拿禮物（只在世外部落，`scenarios/tribe.ts` 的 `tribeGiftMoves`）：可移動的船能直接移到禮物邊時回傳
 *     候選，分數是禮物價值；easy 也做（SB-D3），但 easy 仍不為島嶼計畫移船。
 *   - 海盜巢穴的移船只服務西島船線（延伸、退回與解圍，easy 也做）：見 `scenarios/pirateIslands.ts` 的
 *     `pirateLineMoves`。能改裝戰船時另外回傳打騎士的候選（`pirateWarshipPlay`，`hex: null`）。
 * - `phase`：世外部落做了就達到目標分的拿禮物步（移船或付費造船到禮物邊，`tribeWinningStep`）、海盜巢穴做了就
 *   獲勝的建造或結束回合（`pirateWinningStep`），以及喀坦奇觀的致勝步與認領（`scenarios/wonders.ts` 的
 *   `wondersPhase`）直接送出，不和其他候選比分數。
 * - 喀坦奇觀的蓋層與認領條件候選：`wonderActions`。
 * - `freeRouteCandidates`：免費路線（Road Building）。船計畫（島嶼聚落、布匹產地的連到部落、未知海域走船的
 *   探索、世外部落的拿禮物、走船的奇觀條件）路徑的下一步在 `legalShips` 就造船，下一步是路（道路存量 > 0 而且在
 *   `legalRoads` 中；base 的聚落、最長道路、沿海聚落、修路拿加分、走路的探索與奇觀條件計畫）就造路，否則挑最能延伸計畫的一步。候選非空時會取代 base 的選路，所以道路候選也由這裡提供。行動階段（還沒打出
 *   Road Building）只回傳船的候選：骨架以「任一模組的候選非空」決定要不要打出，道路由 base 判斷。easy 的
 *   「取前 3 名」由骨架的 topK 完成。海盜巢穴的船候選改由船線決定（`admitShip`）：延伸船線的在前，自由沿岸船只在
 *   有多餘的船時列出、分數為 0，不算接近分數；戰船不到進攻門檻時，接上堡壘的邊不列出。
 *
 * 決定性（P4）：候選依 edge／vertex index 遞增產生，分數相同時保留這個順序；不消耗亂數。
 */

import { COSTS } from '@katan/rules';
import { roadDirectionScore } from '../../base/roads.ts';
import { isFreeSpot, playerYield, roadStockLeft, type BoardModel } from '../../board.ts';
import { bestRouteEdge, canAfford, PIP_VALUE, settlementSpotValue, type Plan } from '../../economy.ts';
import { isSeaEdge, searchShips } from '../../sea.ts';
import type { BotCommand, BotModule, Scored, TurnContext } from '../types.ts';
import { moduleHints } from '../view.ts';
import {
  claimedIslands,
  COAST_SETTLEMENT,
  islandBonusVp,
  ISLAND_SETTLEMENT,
  islandSettlementPlans,
  MAX_PLAN_SHIPS,
  unclaimedIslandsAt,
} from './plan.ts';
import { CLOTH_TRIBE, clothTribePlans, isClothScenario, onTribeRoute } from './scenarios/cloth.ts';
import { blocksExploreTarget, exploreTarget, FOG_EXPLORE, onExploreRoute } from './scenarios/fog.ts';
import { BONUS_ROAD_SETTLEMENT } from './scenarios/islands.ts';
import {
  admitShip,
  isPirateScenario,
  PIRATE_LINE,
  pirateLineMoves,
  pirateWarshipPlay,
  pirateWinningStep,
} from './scenarios/pirateIslands.ts';
import {
  giftTarget,
  isTribeScenario,
  lengthensRoute,
  TRIBE_GIFT,
  tribeGiftMoves,
  tribeGiftPlans,
  tribeWinningStep,
} from './scenarios/tribe.ts';
import { isWonderProtectedEdge, WONDER_SITE, wonderActions, wondersPhase } from './scenarios/wonders.ts';

/** 移船是免費的，分數低於 base 的立即建造（城市、聚落 ≥ 1），所以建造先做、移船隨後；兩者都在同一個視窗內完成。 */
const SHIP_MOVE_SCORE = 0.9;

/** 計畫路徑的下一步：基準分，加上該計畫的分數（越好的計畫越先）。 */
const PLAN_STEP_SCORE = 100;
/** 延長最長路線的道路（與 base 的 `usefulRoad` 順序相同，排在計畫之後）。 */
const LONGER_ROUTE_SCORE = 50;
/** 不在計畫路徑上的船：離目標越近越好，最高 8，與 `roadDirectionScore`（空點價值）同量級。 */
const SHIP_APPROACH_SCORE = 8;
const SHIP_APPROACH_STEP = 1.5;
const SHIP_APPROACH_REACH = 5;
/** 海盜巢穴：能延伸船線、但不是計畫下一步的免費船（同距離的另一條邊、重開）；排在計畫步驟之後。 */
const LINE_SHIP_SCORE = 90;

/** 免費道路要照著走的計畫種類：下一步是 `roads[0]`。 */
const ROAD_PLANS: readonly string[] = [
  'settlement',
  'longestRoad',
  COAST_SETTLEMENT,
  BONUS_ROAD_SETTLEMENT,
  FOG_EXPLORE,
  WONDER_SITE,
];

export const seafarersActions: NonNullable<BotModule['actions']> = (turn) => [
  ...islandSettlements(turn),
  ...coastSettlements(turn),
  ...shipMoves(turn),
  ...wonderActions(turn),
  ...pirateWarshipPlay(turn),
];

/**
 * 行動階段接管：世外部落做了就獲勝的拿禮物步、海盜巢穴做了就獲勝的一步，以及喀坦奇觀的致勝步與認領
 * （`wondersPhase`）。排在報價與發展卡
 * 之前，致勝步也不進 `buildDecision` 的 `turn.pick`：easy 的 topK 可能挑到別的候選，先打出的騎士（移海盜）或免費
 * 造船也可能讓這一步不再合法。其他情況回 undefined。
 */
export const seafarersPhase: NonNullable<BotModule['phase']> = (turn) =>
  tribeWinningStep(turn) ?? pirateWinningStep(turn) ?? wondersPhase(turn);

/**
 * 立即蓋沿海聚落（海路通達，#171）：沒有船的出發點時，base 的立即建造只看產能，可能把資源花在城市或內陸的
 * 聚落上。沿海計畫（`economy.plans` 的 `seafarers.coastSettlement`）中不必再修路、而且現在合法的點，另外以
 * 計畫的價值回傳一個 `build.settlement` 候選：不必修路時，價值就是 `1 + PIP_VALUE × settlementSpotValue`
 * 加上 `ACCESS_WEIGHT` × 出海價值，與 base 同單位。已有出發點時沒有沿海計畫，這裡回傳空陣列（世外部落到不了
 * 任何禮物時例外，見 `coastSettlementPlans`）。
 */
function coastSettlements(turn: TurnContext): Scored<BotCommand>[] {
  const { view, economy } = turn;
  if (economy.left.settlements <= 0 || !canAfford(economy.hand, COSTS.settlement)) return [];
  const legal = view.hints?.legalSettlements ?? [];
  const out: Scored<BotCommand>[] = [];
  for (const plan of economy.plans) {
    if (plan.kind !== COAST_SETTLEMENT || plan.roads.length > 0 || plan.vertex === null || !legal.includes(plan.vertex)) continue;
    out.push({ item: { type: 'build.settlement', vertex: plan.vertex }, score: plan.value });
  }
  return out;
}

function islandSettlements(turn: TurnContext): Scored<BotCommand>[] {
  const { view, model, economy, ctx } = turn;
  // 與 base 的立即建造相同的前提：`legalSettlements` 不扣聚落存量，也不檢查費用。
  if (economy.left.settlements <= 0 || !canAfford(economy.hand, COSTS.settlement)) return [];
  const claimed = claimedIslands(model);
  const mine = playerYield(model, ctx.selfId, true);
  const out: Scored<BotCommand>[] = [];
  for (const vertex of view.hints?.legalSettlements ?? []) {
    const bonus = islandBonusVp(model, vertex, claimed);
    if (bonus === 0) continue;
    const spot = settlementSpotValue(model, vertex, economy.weights, mine);
    out.push({ item: { type: 'build.settlement', vertex }, score: 1 + PIP_VALUE * spot + bonus });
  }
  return out;
}

/**
 * 移船要評估的島嶼計畫。移進來的那一艘不花船，所以容量是「存量 + 1」；存量已經不小於船路徑上限時，
 * 與 `economy.plans` 的島嶼計畫相同，直接沿用。
 */
function movePlans(turn: TurnContext): Plan[] {
  const { economy, model, level } = turn;
  const stock = economy.left.ships;
  if (stock >= MAX_PLAN_SHIPS) return economy.plans.filter((plan) => plan.kind === ISLAND_SETTLEMENT);
  const base = { ...economy, left: { ...economy.left, ships: stock + 1 } };
  return islandSettlementPlans({ model, level, base });
}

/** 移船要保護的禮物計畫；容量同 `movePlans`（移進來的那一艘不花船）。世外部落以外沒有禮物計畫。 */
function giftMovePlans(turn: TurnContext): Plan[] {
  const { economy, model, level } = turn;
  if (!isTribeScenario(model)) return [];
  const stock = economy.left.ships;
  if (stock >= MAX_PLAN_SHIPS) return economy.plans.filter((plan) => plan.kind === TRIBE_GIFT);
  return tribeGiftPlans({ model, level, base: { ...economy, left: { ...economy.left, ships: stock + 1 } } });
}

/** 移船要保護的活躍未完成部落航線；含存量 + 1 與前三名之外的未連上部落。布匹產地以外為空。 */
function tribeMovePlans(turn: TurnContext): Plan[] {
  const { economy, model, level } = turn;
  if (!isClothScenario(model)) return [];
  const stock = economy.left.ships;
  return clothTribePlans({ model, level, base: { ...economy, left: { ...economy.left, ships: stock + 1 } } }, Infinity);
}

/** easy 不移船（D-SF2）；世外部落例外，easy 也移船去拿禮物（SB-D3），但不為島嶼計畫移船。 */
function shipMoves(turn: TurnContext): Scored<BotCommand>[] {
  if (isPirateScenario(turn.model)) return pirateLineMoves(turn);
  const movable = moduleHints(turn.view.hints, 'seafarers')?.movableShips ?? [];
  if (movable.length === 0) return [];
  const gifts = giftMovePlans(turn);
  const islands = turn.level === 'easy' ? [] : islandShipMoves(turn, movable, gifts);
  if (!isTribeScenario(turn.model)) return islands;
  return [...islands, ...tribeGiftMoves(turn, [...movePlans(turn), ...gifts])];
}

function islandShipMoves(
  turn: TurnContext,
  movable: readonly { edge: number; targets: number[] }[],
  gifts: readonly Plan[],
): Scored<BotCommand>[] {
  const plans = movePlans(turn);
  const goal = plans.find((plan) => (plan.ships?.length ?? 0) > 0);
  if (!goal) return [];
  const next = goal.ships![0]!;
  if (blocksExploreTarget(turn.model, turn.economy.plans, next)) return [];
  const depth = Math.max(...plans.map((plan) => plan.ships?.length ?? 0));
  const tribes = tribeMovePlans(turn);
  const out: Scored<BotCommand>[] = [];
  // movableShips 依 edge 遞增（rules 逐邊掃描）。
  for (const ship of movable) {
    if (!ship.targets.includes(next)) continue;
    // 拿掉這艘船後，每個島嶼計畫的船數都不變：它不在任何計畫路徑上。
    const lifted = searchShips(turn.model, turn.ctx.selfId, depth, { moving: ship.edge });
    if (plans.some((plan) => lifted.distance[plan.vertex!]! > (plan.ships?.length ?? 0))) continue;
    if (onTribeRoute(turn.model, tribes, ship.edge)) continue;
    if (onExploreRoute(turn.model, turn.economy.plans, ship.edge)) continue;
    if (lengthensRoute(turn.model, gifts, ship.edge, next)) continue;
    if (isWonderProtectedEdge(turn.model, turn.ctx.selfId, ship.edge)) continue;
    out.push({ item: { type: 'ship.move', from: ship.edge, to: next }, score: SHIP_MOVE_SCORE });
  }
  return out;
}

export const seafarersFreeRouteCandidates: NonNullable<BotModule['freeRouteCandidates']> = (turn) => {
  const stage = freeRouteStage(turn);
  const hints = turn.view.hints;
  if (stage === null || !hints) return [];
  const ships = moduleHints(hints, 'seafarers')?.legalShips ?? [];
  // `legalRoads` 不扣道路存量；行動階段不提供道路（base 的條件已涵蓋）。
  const roads = stage === 'pending' && roadStockLeft(turn.view, turn.ctx.selfId) > 0 ? hints.legalRoads : [];
  if (ships.length === 0 && roads.length === 0) return [];

  const { economy, model } = turn;
  // 計畫路徑的下一步，依計畫分數（economy.plans 已排序）；同一條邊取最好的計畫。
  const shipSteps = new Map<number, number>();
  const roadSteps = new Map<number, number>();
  for (const plan of economy.plans) {
    const tier = PLAN_STEP_SCORE + plan.score;
    const first = plan.ships?.[0];
    // 探索與奇觀條件計畫不是走船就是走路：沒有船的那種落到下面的道路分支。
    const sails =
      plan.kind === ISLAND_SETTLEMENT ||
      plan.kind === CLOTH_TRIBE ||
      plan.kind === TRIBE_GIFT ||
      plan.kind === PIRATE_LINE ||
      ((plan.kind === FOG_EXPLORE || plan.kind === WONDER_SITE) && first !== undefined);
    if (sails) {
      if (first !== undefined && ships.includes(first) && !shipSteps.has(first)) shipSteps.set(first, tier);
    } else if (ROAD_PLANS.includes(plan.kind)) {
      const edge = plan.roads[0];
      if (edge !== undefined && roads.includes(edge) && !roadSteps.has(edge)) roadSteps.set(edge, tier);
    }
  }
  const longer = roads.length > 0 ? bestRouteEdge(model, roads, economy.myRoute) : null;
  const pirate = isPirateScenario(model);
  const seaDistance = ships.length > 0 && !pirate ? approachDistances(turn) : [];

  const out: Scored<BotCommand>[] = [];
  for (const edge of ships) {
    if (pirate) {
      const placed = admitShip(model, turn.level, edge);
      if (placed === null) continue;
      const score = shipSteps.get(edge) ?? (placed.kind === 'line' ? LINE_SHIP_SCORE : 0);
      out.push({ item: { type: 'build.ship', edge }, score });
      continue;
    }
    const near = Math.min(...model.topo.edges[edge]!.vertices.map((vertex) => seaDistance[vertex] ?? Infinity));
    const approach =
      near === Infinity ? 0 : SHIP_APPROACH_SCORE - SHIP_APPROACH_STEP * Math.min(near, SHIP_APPROACH_REACH);
    out.push({ item: { type: 'build.ship', edge }, score: shipSteps.get(edge) ?? approach });
  }
  for (const edge of roads) {
    const score = roadSteps.get(edge) ?? (edge === longer ? LONGER_ROUTE_SCORE : roadDirectionScore(turn, edge));
    out.push({ item: { type: 'build.road', edge }, score });
  }
  return out;
};

/** 自己正在 Road Building 的 frame 中（'pending'），或自己的行動階段（'action'，打出之前）。 */
function freeRouteStage(turn: TurnContext): 'pending' | 'action' | null {
  const { view, ctx } = turn;
  const pending = view.pending;
  if (pending) return pending.kind === 'freeRoads' && pending.actor === ctx.selfId ? 'pending' : null;
  return view.turn.phase === 'action' && view.turn.playerId === ctx.selfId ? 'action' : null;
}

/**
 * 各路口沿海邊走到最近目標還要幾條邊（到不了為 Infinity）。目標是船計畫（島嶼聚落、連到部落）的路口與禮物
 * 計畫（`TRIBE_GIFT`）或走船探索計畫（`FOG_EXPLORE`）的目標邊兩端；沒有計畫時，是還沒領過加分的小島上的
 * 空點。只是接近程度的估計，不判定合法性。
 */
function approachDistances(turn: TurnContext): number[] {
  const { model, economy } = turn;
  let goals = economy.plans.flatMap((plan): number[] => {
    if (plan.kind === ISLAND_SETTLEMENT || plan.kind === CLOTH_TRIBE) return [plan.vertex!];
    if (plan.kind === TRIBE_GIFT) return [...model.topo.edges[giftTarget(plan)]!.vertices];
    if (plan.kind === FOG_EXPLORE && (plan.ships?.length ?? 0) > 0) {
      return [...model.topo.edges[exploreTarget(plan)]!.vertices];
    }
    return [];
  });
  if (goals.length === 0) goals = unclaimedIslandSpots(model);
  const distance = model.topo.vertices.map(() => Infinity);
  let frontier = [...new Set(goals)].sort((a, b) => a - b);
  for (const vertex of frontier) distance[vertex] = 0;
  for (let depth = 1; frontier.length > 0; depth++) {
    const reached: number[] = [];
    for (const vertex of frontier) {
      for (const edge of model.topo.vertices[vertex]!.edges) {
        if (!isSeaEdge(model, edge)) continue;
        const [a, b] = model.topo.edges[edge]!.vertices;
        const other = a === vertex ? b : a;
        if (distance[other] !== Infinity) continue;
        distance[other] = depth;
        reached.push(other);
      }
    }
    frontier = reached.sort((a, b) => a - b);
  }
  return distance;
}

function unclaimedIslandSpots(model: BoardModel): number[] {
  const claimed = claimedIslands(model);
  const out: number[] = [];
  for (let vertex = 0; vertex < model.topo.vertices.length; vertex++) {
    if (isFreeSpot(model, vertex) && unclaimedIslandsAt(model, vertex, claimed) > 0) out.push(vertex);
  }
  return out;
}
