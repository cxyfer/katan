/**
 * 世外部落（劇本 bot spec §5.4、§4.5、§4.6）。只在 `forgotten-tribe` 生效（SB-D7）。
 *
 * - `siteBlocked`：沒有碰到任何有圓片格的路口不能蓋（小島都沒有圓片），聚落、沿海與登島計畫都不以它為目標。
 * - 禮物估值（`giftValue`）：VP 標記 1 分；發展牌用 base 的基準值 0.55（面朝下，投影沒有身分）；港口是
 *   「放下之後匯率改善」的估值，現在沒有可放的海岸邊時打折。
 * - 禮物計畫 `seafarers.gift`：沿船路徑造到有禮物的邊，最後一艘放上去就拿走禮物。
 * - 沿海聚落（`giftAccessValue`、`noGiftRoute`，由 `plan.ts` 的 `coastSettlementPlans` 使用）：出海價值也看在那個
 *   路口蓋聚落後拿得到的禮物；已有出發點、但現有的建築與船到不了任何禮物時，同樣規劃沿海聚落。
 * - 移船拿禮物（`tribeGiftMoves`）：可移動的船能直接移到禮物邊時另外回傳 `ship.move`（easy 也做，SB-D3）。
 *   會拖長價值高於這份禮物的船計畫、或讓自己丟掉最長道路的移法不回傳；拿到就達到目標分的移法不受這兩項限制。
 * - 必勝的拿禮物步（`tribeWinningStep`）：移船或付費造船到禮物邊之後就達到目標分（VP 標記 +1，最長道路依這一步
 *   之後的持有者 ±2）時，由行動階段接管直接送出。
 * - `harbor.place`：選匯率改善最多的港口，邊則選放下後還剩最多可放港口位置的那條。
 *
 * 合法性一律取自 hints（`legalShips`、`movableShips`、`harborChoices`），這裡的模型只用來估值。
 * 決定性（P4）：不讀事件；亂數只經 `turn.pick`。
 */

import { RESOURCES, SHIP_COST, type GameView, type HarborType, type ModuleViewMap } from '@katan/rules';
import { canPlay } from '../../../base/cards.ts';
import {
  isLandHex,
  isSeaEdge,
  playerYield,
  roadPath,
  routeLength,
  targetOf,
  type BoardModel,
  type Yield,
} from '../../../board.ts';
import { canAfford, deficitOf, etaRounds, handOf, PIP_VALUE, scaleCost, type KindTable, type Plan } from '../../../economy.ts';
import { searchShips, shipEdgesOf, shipsLeft, touchesPirate } from '../../../sea.ts';
import { bankTradeToward } from '../../../trade.ts';
import type { BotCommand, BotModule, PlanInput, Scored, TurnContext } from '../../types.ts';
import { moduleHints, moduleView } from '../../view.ts';
import { ETA_PER_SHIP, MAX_PLAN_SHIPS, PLANS_KEPT } from '../plan.ts';
import { LONGEST_ROAD_VP, longestRoadAfter as holderAfter } from './awards.ts';

/** 造船去拿禮物的計畫種類；`ships` 的最後一條是禮物邊。 */
export const TRIBE_GIFT = 'seafarers.gift' as const;

/**
 * easy 的禮物航線上限，取 §4.5 一般列的 3 艘（standard 沿用 `MAX_PLAN_SHIPS`）；移船拿禮物不受這個上限。
 * §4.5 的世外部落列寫 2 艘，但任一主島海岸聚落到最近的禮物邊至少要 3 艘，實測 120 局 easy 一份禮物都拿不到，
 * 過不了共同門檻（偏離，見工作紀錄 SB4）。
 */
export const EASY_MAX_GIFT_SHIPS = 3;

/** 禮物的價值（勝利分當量）：VP 標記 1 分，發展牌沿用 base 發展卡計畫的基準值。 */
export const GIFT_VP_VALUE = 1;
export const GIFT_DEVCARD_VALUE = 0.55;

/**
 * 港口匯率改善量折成勝利分當量的倍數（改善量見 `portGain`）。取 `settlementSpotValue` 港口加分的量級
 * （2:1 對上 8 點產能約 0.28、3:1 對上 18 點約 0.21）。未經對局調校。
 */
export const PORT_PIP_VALUE = 2 * PIP_VALUE;

/** 現在沒有可放港口的海岸邊（港口要先暫存在面前）時，港口禮物的折扣。未經對局調校。 */
export const NO_HARBOR_SITE_FACTOR = 0.5;

type Gift = NonNullable<ModuleViewMap['seafarers']['tribe']>['gifts'][number];

export function isTribeScenario(model: BoardModel): boolean {
  return model.profile.scenario === 'forgotten-tribe';
}

/** 村落只能蓋在碰到有圓片格的路口（SF25 p. 12）；其他劇本一律不擋。 */
export function tribeSiteBlocked(model: BoardModel, vertex: number): boolean {
  if (!isTribeScenario(model)) return false;
  const { numbers } = model.view.board;
  return !model.topo.vertices[vertex]!.hexes.some((hex) => (numbers[hex] ?? null) !== null);
}

const giftsOf = (model: BoardModel): readonly Gift[] => moduleView(model.view, 'seafarers')?.tribe?.gifts ?? [];

/**
 * 多一個 `port` 港口讓銀行交易改善多少：各資源的長期產能（點數）乘上每張牌多換到的比例
 * （1/新匯率 − 1/現在匯率），加總。2:1 只改自己那一種，3:1 改所有匯率高於 3 的資源。
 */
export function portGain(rates: KindTable, mine: Yield, port: HarborType): number {
  return RESOURCES.reduce((sum, resource) => {
    const current = rates[resource] ?? 4;
    // 2:1 是最低匯率，所以直接取 2。
    const next = port === 'generic' ? Math.min(current, 3) : port === resource ? 2 : current;
    return sum + mine[resource] * (1 / next - 1 / current);
  }, 0);
}

/**
 * 自己現在有沒有地方放港口：陸地旁的海邊、一端是自己的建築、而且兩端都不碰現有港口。對應 rules 的
 * `legalHarborEdges`，只用來估值（合法的邊以 `harborChoices` 為準）。
 */
export function hasHarborSite(model: BoardModel): boolean {
  const { topo, selfId, view } = model;
  const taken = new Set(view.board.harbors.flatMap((harbor) => [...(topo.edges[harbor.edge]?.vertices ?? [])]));
  return topo.edges.some(
    (info, edge) =>
      isSeaEdge(model, edge) &&
      info.hexes.some((hex) => isLandHex(model, hex)) &&
      !info.vertices.some((vertex) => taken.has(vertex)) &&
      info.vertices.some((vertex) => view.board.buildings[vertex]?.player === selfId),
  );
}

/** 一份禮物對自己的價值（勝利分當量）；`rates` 是現在的銀行匯率，`mine` 是長期產能。 */
export function giftValue(model: BoardModel, gift: Gift, rates: KindTable, mine: Yield): number {
  if (gift.kind === 'vp') return GIFT_VP_VALUE;
  if (gift.kind === 'devcard') return GIFT_DEVCARD_VALUE;
  // 港口禮物的種類是公開的（面朝上）。
  const gain = PORT_PIP_VALUE * portGain(rates, mine, (gift as { harbor: HarborType }).harbor);
  return hasHarborSite(model) ? gain : gain * NO_HARBOR_SITE_FACTOR;
}

/** 造船拿得到的一份禮物：依放置順序排列的新船，最後一條是禮物邊。 */
export interface GiftRoute {
  readonly gift: Gift;
  readonly ships: readonly number[];
}

/**
 * 最多造 `cap` 艘船能放到的禮物邊（每條取最短路徑），依投影的禮物順序。接續條件與 `searchShips` 相同（也就是
 * 規則端的 `canPlaceShip`）：任何自己的船端都能接，接不回建築的舊船也算。最後一艘只需要一端接得上。
 */
export function giftRoutes(model: BoardModel, cap: number): GiftRoute[] {
  const gifts = giftsOf(model);
  if (cap <= 0 || gifts.length === 0) return [];
  const search = searchShips(model, model.selfId, cap - 1);
  const out: GiftRoute[] = [];
  for (const gift of gifts) {
    const { edge } = gift;
    if (model.view.board.roads[edge] || !isSeaEdge(model, edge) || touchesPirate(model, edge)) continue;
    const [a, b] = model.topo.edges[edge]!.vertices;
    const from = search.distance[b]! < search.distance[a]! ? b : a;
    // 搜尋深度是 cap − 1，所以有限的距離一定放得下這最後一艘。
    if (search.distance[from]! === Infinity) continue;
    out.push({ gift, ships: [...roadPath(search, from), edge] });
  }
  return out;
}

/**
 * 禮物計畫：船路徑 ≤ 4 艘（easy ≤ 3），不超過船的存量。成本只有船，最後一艘放上禮物邊時拿走禮物；下一艘就拿到
 * VP 標記時算立即得分（發展牌是不是分數牌不知道，不算）。價值 0 的港口（沒有對得上的產能）不規劃。
 * 依分數保留前 3 名，同分先取船數少的，再取 edge 較小者。
 */
export function tribeGiftPlans({ model, level, base }: PlanInput): Plan[] {
  if (!isTribeScenario(model)) return [];
  const cap = Math.min(level === 'easy' ? EASY_MAX_GIFT_SHIPS : MAX_PLAN_SHIPS, Math.max(0, base.left.ships));
  const players = model.view.players.length;
  const longTerm = playerYield(model, model.selfId, true);
  const candidates: { plan: Plan; edge: number }[] = [];
  for (const { gift, ships } of giftRoutes(model, cap)) {
    const value = giftValue(model, gift, base.rates, longTerm);
    if (value <= 0) continue;
    const cost = scaleCost(SHIP_COST, ships.length);
    const eta = etaRounds(base.hand, cost, base.yield, base.rates, players, base.kinds) + ships.length * ETA_PER_SHIP;
    candidates.push({
      edge: gift.edge,
      plan: {
        kind: TRIBE_GIFT,
        vertex: null,
        roads: [],
        ships: [...ships],
        cost,
        nextCost: SHIP_COST,
        value,
        eta,
        score: value / (1 + eta),
        immediate: ships.length === 1 && gift.kind === 'vp',
      },
    });
  }
  candidates.sort((a, b) => b.plan.score - a.plan.score || a.plan.ships!.length - b.plan.ships!.length || a.edge - b.edge);
  return candidates.slice(0, PLANS_KEPT).map((candidate) => candidate.plan);
}

/**
 * 在 `vertex` 蓋了聚落（`roads` 也修好）之後，以 ≤ `cap` 艘船拿得到的最佳禮物：禮物價值 × 0.9^船數（距離折扣
 * 與 `islandSiteValue` 相同）；到不了任何禮物、或不是世外部落時為 0。與 `seaAccessValue` 一樣不看海盜。盤面上
 * 現有的建築與船也算出發點。
 */
export function giftAccessValue(
  model: BoardModel,
  vertex: number,
  roads: readonly number[],
  cap: number,
  rates: KindTable,
  mine: Yield,
): number {
  if (!isTribeScenario(model)) return 0;
  const { board } = model.view;
  const buildings = board.buildings.slice();
  buildings[vertex] = { player: model.selfId, city: false };
  const built = board.roads.slice();
  for (const edge of roads) built[edge] = { player: model.selfId, ship: false };
  const after: BoardModel = { ...model, view: { ...model.view, board: { ...board, buildings, roads: built, pirate: null } } };
  return giftRoutes(after, cap).reduce(
    (best, { gift, ships }) => Math.max(best, giftValue(after, gift, rates, mine) * 0.9 ** ships.length),
    0,
  );
}

const DEFAULT_RATES: KindTable = { lumber: 4, brick: 4, wool: 4, grain: 4, ore: 4 };

/**
 * 盤面上還有禮物，但自己現有的建築與船在 `cap` 艘內一份「有價值（`giftValue > 0`）」的禮物都到不了。
 * 與 `giftAccessValue` 一樣不看海盜（海盜會被移走，不因此改去蓋沒意義的沿海聚落），也不把價值 0 的港口
 * 算成可達的禮物。非世外部落時為 false。
 */
export function noGiftRoute(
  model: BoardModel,
  cap: number,
  rates: KindTable = model.view.hints?.bankRates ?? DEFAULT_RATES,
  mine: Yield = playerYield(model, model.selfId, true),
): boolean {
  if (!isTribeScenario(model) || giftsOf(model).length === 0) return false;
  const free: BoardModel =
    model.view.board.pirate === null
      ? model
      : { ...model, view: { ...model.view, board: { ...model.view.board, pirate: null } } };
  return !giftRoutes(free, cap).some(({ gift }) => giftValue(free, gift, rates, mine) > 0);
}

/**
 * 世外部落開局選位／選船方向用的禮物接近加權（加權點數）：從 `distance` 中，`extraShips + 船數 ≤ maxReach`
 * 可拿到的禮物裡，取禮物價值 × `scale` × `discount(ships)` 的最大值（不看海盜；非世外部落回 0）。
 */
export function tribeSetupReachValue(
  model: BoardModel,
  distance: readonly number[],
  maxReach: number,
  discount: (ships: number) => number,
  scale: number,
  extraShips = 0,
): number {
  if (!isTribeScenario(model)) return 0;
  const gifts = giftsOf(model);
  if (gifts.length === 0) return 0;
  const rates = model.view.hints?.bankRates ?? DEFAULT_RATES;
  const mine = playerYield(model, model.selfId, true);
  let best = 0;
  for (const gift of gifts) {
    const [a, b] = model.topo.edges[gift.edge]!.vertices;
    const steps = Math.min(distance[a] ?? Infinity, distance[b] ?? Infinity);
    const ships = extraShips + 1 + steps;
    if (ships > maxReach) continue;
    const value =
      gift.kind === 'vp'
        ? GIFT_VP_VALUE
        : gift.kind === 'devcard'
          ? GIFT_DEVCARD_VALUE
          : PORT_PIP_VALUE * portGain(rates, mine, (gift as { harbor: HarborType }).harbor);
    best = Math.max(best, value * scale * discount(ships));
  }
  return best;
}

/** 禮物計畫的目標邊（路徑的最後一艘）。 */
export function giftTarget(plan: Plan): number {
  return plan.ships![plan.ships!.length - 1]!;
}

/** 禮物計畫的下一步：路徑的第一艘船（`legalShips` 已扣存量；費用由骨架先確認）。 */
export function giftPlanStep(turn: TurnContext, plan: Plan): BotCommand | null {
  const edge = plan.ships?.[0];
  const legal = moduleHints(turn.view.hints, 'seafarers')?.legalShips ?? [];
  return edge !== undefined && legal.includes(edge) ? { type: 'build.ship', edge } : null;
}

/** 把自己在 `from` 的船移到 `to` 之後的盤面；其餘不變。 */
function movedModel(model: BoardModel, from: number, to: number): BoardModel {
  const roads = model.view.board.roads.slice();
  roads[to] = roads[from]!;
  roads[from] = null;
  return { ...model, view: { ...model.view, board: { ...model.view.board, roads } } };
}

/**
 * 把船從 `from` 移到 `to` 之後，`plans`（島嶼聚落與禮物的船計畫）裡有沒有哪一條要多造船。以移動後的盤面計算，
 * 移過去的船讓路線變短時不算拆掉；目標是 `to` 的禮物計畫在移動後只算 1 艘，也不會被算成拖長。
 */
export function lengthensRoute(model: BoardModel, plans: readonly Plan[], from: number, to: number): boolean {
  if (plans.length === 0) return false;
  const depth = Math.max(...plans.map((plan) => plan.ships?.length ?? 0));
  const { distance } = searchShips(movedModel(model, from, to), model.selfId, depth);
  return plans.some((plan) => {
    const length = plan.ships?.length ?? 0;
    if (plan.kind !== TRIBE_GIFT) return distance[plan.vertex!]! > length;
    const [a, b] = model.topo.edges[giftTarget(plan)]!.vertices;
    return Math.min(distance[a]!, distance[b]!) + 1 > length;
  });
}

/** 自己的路線長度變成 `length` 之後的最長道路持有者；造自己的船或移自己的船不改變對手的長度。 */
function longestRoadAfter(view: GameView, selfId: string, length: number): string | null {
  return holderAfter(view, (playerId, current) => (playerId === selfId ? length : current));
}

/**
 * 拿 `gift` 的這一步之後是否就達到目標分；`holder` 是這一步之後的最長道路持有者。確定得到的分數只有 VP 標記的
 * 1 分（發展牌是不是分數牌不知道，不算）與最長道路易手的 ±2。
 */
function winsWithGift(turn: TurnContext, gift: Gift, holder: string | null): boolean {
  const { view, me } = turn;
  const road = (Number(holder === me.id) - Number(view.awards.longestRoad === me.id)) * LONGEST_ROAD_VP;
  const gain = (gift.kind === 'vp' ? 1 : 0) + road;
  return gain > 0 && (me.ownScore ?? me.publicScore) + gain >= targetOf(view, me.id);
}

/** 一個直接移到禮物邊的移法。 */
interface GiftMove {
  readonly command: BotCommand;
  readonly gift: Gift;
  readonly from: number;
  readonly losesRoad: boolean;
  readonly wins: boolean;
}

/** `movableShips` 中 targets 含禮物邊的所有移法；依投影的禮物順序、再依船的 edge 遞增。非世外部落時為空。 */
function giftMoves(turn: TurnContext): GiftMove[] {
  const { view, model, ctx } = turn;
  if (!isTribeScenario(model)) return [];
  const movable = moduleHints(view.hints, 'seafarers')?.movableShips ?? [];
  return giftsOf(model).flatMap((gift) =>
    movable
      .filter((ship) => ship.targets.includes(gift.edge))
      .map((ship): GiftMove => {
        const length = routeLength(movedModel(model, ship.edge, gift.edge), ctx.selfId);
        const holder = longestRoadAfter(view, ctx.selfId, length);
        return {
          command: { type: 'ship.move', from: ship.edge, to: gift.edge },
          gift,
          from: ship.edge,
          losesRoad: view.awards.longestRoad === ctx.selfId && holder !== ctx.selfId,
          wins: winsWithGift(turn, gift, holder),
        };
      }),
  );
}

/**
 * 移船拿禮物的候選，分數＝禮物價值；價值 0 的港口不回傳。`protectedPlans` 之中價值高於這份禮物的船計畫不能被
 * 這次移船拖長，丟掉最長道路的移法也不回傳；拿到就達到目標分的移法不受這兩項限制。
 */
export function tribeGiftMoves(turn: TurnContext, protectedPlans: readonly Plan[]): Scored<BotCommand>[] {
  const { model, economy } = turn;
  const moves = giftMoves(turn);
  if (moves.length === 0) return [];
  const longTerm = playerYield(model, model.selfId, true);
  const out: Scored<BotCommand>[] = [];
  for (const { command, gift, from, losesRoad, wins } of moves) {
    const value = giftValue(model, gift, economy.rates, longTerm);
    if (value <= 0) continue;
    if (!wins) {
      if (losesRoad) continue;
      const dearer = protectedPlans.filter((plan) => plan.value > value);
      if (lengthensRoute(model, dearer, from, gift.edge)) continue;
    }
    out.push({ item: command, score: value });
  }
  return out;
}

/** 現在造 1 艘船就能拿取並立即達到目標分的禮物邊（依投影的禮物順序取第一個）；`fromHints = false` 用在待決效果中。 */
function winningGiftEdge(turn: TurnContext, fromHints = true): number | null {
  const { view, model, ctx } = turn;
  if (!isTribeScenario(model)) return null;
  // `legalShips` 已扣船的存量，但不檢查費用；pending 中沒有 `legalShips` 時改用模型邊集合。
  const legal = fromHints
    ? (moduleHints(view.hints, 'seafarers')?.legalShips ?? [])
    : shipsLeft(model, model.selfId) > 0
      ? shipEdgesOf(model, model.selfId)
      : [];
  const gift = giftsOf(model).find((entry) => {
    if (!legal.includes(entry.edge)) return false;
    const length = routeLength(model, ctx.selfId, [], [entry.edge]);
    return winsWithGift(turn, entry, longestRoadAfter(view, ctx.selfId, length));
  });
  return gift ? gift.edge : null;
}

/** 付費造船到禮物邊就達到目標分的一步；付不起或沒有時回 null。 */
function winningGiftBuild(turn: TurnContext): BotCommand | null {
  if (!canAfford(handOf(turn.model), SHIP_COST)) return null;
  const edge = winningGiftEdge(turn, true);
  return edge === null ? null : { type: 'build.ship', edge };
}

/** 一次銀行交易就能湊齊造船費用、進而立即造船拿到禮物獲勝時送出該交易。 */
function winningGiftBankTrade(turn: TurnContext): BotCommand | null {
  const { view, economy, ctx } = turn;
  if (winningGiftEdge(turn, true) === null) return null;
  const missing = deficitOf(economy.hand, SHIP_COST);
  const need = RESOURCES.reduce((sum, resource) => sum + (missing[resource] ?? 0), 0);
  if (need !== 1) return null;
  return bankTradeToward(view, economy, SHIP_COST, SHIP_COST, ctx.selfId);
}

/** 銀行有 1–2 張牌能直接湊齊造船費用、進而立即造船拿到禮物獲勝時打出豐收之年。 */
function winningGiftYearOfPlenty(turn: TurnContext): BotCommand | null {
  if (!canPlay(turn, 'yearOfPlenty') || winningGiftEdge(turn, true) === null) return null;
  const { view, economy } = turn;
  const missing = deficitOf(economy.hand, SHIP_COST);
  const need = RESOURCES.reduce((sum, resource) => sum + (missing[resource] ?? 0), 0);
  if (need < 1 || need > 2 || !RESOURCES.every((resource) => view.bank[resource] >= (missing[resource] ?? 0))) {
    return null;
  }
  return { type: 'dev.playYearOfPlenty' };
}

/** 做了就達到目標分的拿禮物步：先看不花資源的移船，再看付費造船、一次銀行交易或豐收之年；沒有時回 null。 */
export function tribeWinningStep(turn: TurnContext): BotCommand | null {
  return (
    giftMoves(turn).find((move) => move.wins)?.command ??
    winningGiftBuild(turn) ??
    winningGiftBankTrade(turn) ??
    winningGiftYearOfPlenty(turn)
  );
}

/**
 * 世外部落的待決效果搶答：Road Building 免費船可直接放到致勝禮物邊時立即放置，或豐收之年拿取湊齊
 * 立即致勝造船的資源。
 */
export const tribeAnswerPending: NonNullable<BotModule['answerPending']> = (turn, pending) => {
  const { view, model, ctx } = turn;
  if (!isTribeScenario(model)) return undefined;
  if (pending.kind === 'freeRoads' && pending.actor === ctx.selfId && pending.remaining > 0) {
    const edge = winningGiftEdge(turn, true);
    return edge === null ? undefined : { type: 'build.ship', edge };
  }
  if (pending.kind === 'yearOfPlenty' && pending.actor === ctx.selfId) {
    if (winningGiftEdge(turn, false) === null) return undefined;
    const missing = deficitOf(turn.economy.hand, SHIP_COST);
    const need = RESOURCES.reduce((sum, resource) => sum + (missing[resource] ?? 0), 0);
    if (need >= 1 && need <= pending.remaining && RESOURCES.every((resource) => view.bank[resource] >= (missing[resource] ?? 0))) {
      const resource = RESOURCES.find((kind) => (missing[kind] ?? 0) > 0);
      if (resource) return { type: 'pending.takeResource', resource };
    }
    return undefined;
  }
  return undefined;
};

/**
 * `harbor.place`：先選匯率改善最多的港口（2:1 對上自己產量最高的資源時最大），邊則選放下後「其他可放的邊」
 * 剩最多的（港口之間要隔一條邊，之後拿到的港口才放得下），同分取 edge 較小者。名次即分數，easy 在前 3 名裡挑。
 */
export function tribeHarborPlacement(turn: TurnContext): BotCommand | null {
  const { view, model, economy } = turn;
  const choices = moduleHints(view.hints, 'seafarers')?.harborChoices;
  if (!choices || choices.harbors.length === 0 || choices.edges.length === 0) return null;
  const longTerm = playerYield(model, model.selfId, true);
  const ends = (edge: number): readonly number[] => model.topo.edges[edge]!.vertices;
  const open = (edge: number): number =>
    choices.edges.filter((other) => !ends(other).some((vertex) => ends(edge).includes(vertex))).length;
  const ranked = choices.harbors
    .flatMap((harbor) => {
      const gain = portGain(economy.rates, longTerm, harbor);
      return choices.edges.map((edge) => ({ harbor, edge, gain, open: open(edge) }));
    })
    .sort((a, b) => b.gain - a.gain || b.open - a.open || a.edge - b.edge);
  const chosen = turn.pick(ranked.map((item, index) => ({ item, score: ranked.length - index })));
  return chosen === null ? null : { type: 'harbor.place', edge: chosen.edge, harbor: chosen.harbor };
}
