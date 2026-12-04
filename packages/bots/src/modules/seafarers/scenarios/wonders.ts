/**
 * 喀坦奇觀（劇本 bot spec §5.7、§4.5）。只在 `wonders-of-catan` 生效（SB-D7）。
 *
 * - 行動階段接管（`wondersPhase`）依序：做了就獲勝的一步（`wonderWinningStep`，兩種難度都直接送）；認領
 *   （`wonder.choose`）。standard 在認領之前有一個同視窗的例外（`claimException`）：先蓋出更快完成的那張牌的條件。
 * - 蓋層：計畫 `seafarers.wonderLevel` 與非致勝的 `wonder.build` 候選；下一層快湊齊時以 `keepCandidate` 擋掉
 *   會動到這筆費用的建造與銀行交易（`wonderKeepCandidate`）。
 * - 還沒有奇觀時：計畫 `seafarers.wonderSite` 朝某張無人持有的牌的條件前進。
 * - Road Building 的免費路線能直接獲勝時搶先回答（`wondersAnswerPending`）。
 * - 防守（只有 standard）：對快贏的對手加重強盜評分（`wonderDefenseCandidates`）。
 *
 * 勝利判定取代了單純的目標分（rules 的 `wonderCause`）：完成第 4 層，或達到目標分且層數嚴格高於所有人。
 * 合法性一律取自 hints（`wonders.claimable`／`buildable`、`legalCities`、`legalShips`…），`WONDERS` 與投影的
 * `markers`、`owned`、`levels` 只用來估值與規劃。決定性（P4）：不讀事件；亂數只經 `turn.pick`。
 */

import {
  CARD_KINDS,
  COSTS,
  RESOURCES,
  SHIP_COST,
  WONDER_LEVELS,
  WONDERS,
  type CardKind,
  type ModuleViewMap,
  type WonderDef,
  type WonderId,
} from '@katan/rules';
import { canPlay } from '../../../base/cards.ts';
import { robberCandidates } from '../../../base/robber.ts';
import {
  isFreeSpot,
  playerYield,
  roadPath,
  roadStockLeft,
  routeLength,
  targetOf,
  type BoardModel,
} from '../../../board.ts';
import {
  addCosts,
  canAfford,
  deficitOf,
  etaRounds,
  PIP_VALUE,
  productionValue,
  scaleCost,
  settlementSpotValue,
  type Cost,
  type Economy,
  type Hand,
  type Plan,
} from '../../../economy.ts';
import { roadEdgesOf, shipEdgesOf, shipsLeft } from '../../../sea.ts';
import { bankTradeToward, ownOpenOffers } from '../../../trade.ts';
import type { BasePending, BotCommand, PlanInput, Scored, TurnContext } from '../../types.ts';
import { moduleHints, moduleView } from '../../view.ts';
import { claimedIslands, ETA_PER_ROAD, islandBonusVp, PLANS_KEPT } from '../plan.ts';
import { LONGEST_ROAD_VP, longestRoadAfter } from './awards.ts';

/** 蓋自己奇觀下一層的計畫種類。 */
export const WONDER_LEVEL = 'seafarers.wonderLevel' as const;
/** 朝某張奇觀牌的認領條件前進的計畫種類。 */
export const WONDER_SITE = 'seafarers.wonderSite' as const;

/** 致勝那一層的價值（勝利分當量），與 T&B 的 `WIN_VALUE` 同階。 */
export const WONDER_WIN_VALUE = 10;
/** 非致勝的第 n 層：`BASE + STEP × n`。 */
export const WONDER_LEVEL_BASE = 0.5;
export const WONDER_LEVEL_STEP = 0.25;
/** 保留門檻：下一層的 ETA（輪）不超過它時才擋其他花費。未經對局調校。 */
export const WONDER_KEEP_ETA = 4;
/** 滿足認領條件的一步，除了建築本身之外的價值（勝利分當量）。未經對局調校。 */
export const WONDER_SITE_VALUE = 1;
/** 認領例外：唯一可認領那張的完成 ETA 超過最佳未達成牌的幾倍。 */
export const WONDER_CLAIM_RATIO = 2;
/** 威脅者：對手的層數達到這個值。 */
export const WONDER_THREAT_LEVEL = 3;
/** 威脅者：對手的公開分數離目標不超過這麼多，而且層數不低於自己。 */
export const WONDER_THREAT_MARGIN = 2;
/** 強盜的威脅加分：威脅者在該格每 1 點產能（城市加倍）加幾分，與 base 避開自己建築的權重相同。未經對局調校。 */
export const WONDER_THREAT_WEIGHT = 3;

type Wonders = NonNullable<ModuleViewMap['seafarers']['wonders']>;
/** 完成 ETA 要讀的經濟欄位。 */
type EtaInput = Pick<Economy, 'hand' | 'yield' | 'rates' | 'kinds'>;

export function isWondersScenario(model: BoardModel): boolean {
  return model.profile.scenario === 'wonders-of-catan';
}

function wondersOf(model: BoardModel): Wonders | undefined {
  return isWondersScenario(model) ? moduleView(model.view, 'seafarers')?.wonders : undefined;
}

/** 自己認領了而且還沒蓋完的奇觀。 */
export function ownWonder(model: BoardModel): { readonly def: WonderDef; readonly level: number } | null {
  const wonders = wondersOf(model);
  const id = wonders?.owned[model.selfId];
  const def = WONDERS.find((wonder) => wonder.id === id);
  const level = wonders?.levels[model.selfId] ?? 0;
  return def && level < WONDER_LEVELS ? { def, level } : null;
}

/** 付清 `levels` 層要幾輪。 */
export function wonderEta(model: BoardModel, economy: EtaInput, def: WonderDef, levels: number): number {
  const { hand, rates, kinds } = economy;
  return etaRounds(hand, scaleCost(def.cost, levels), economy.yield, rates, model.view.players.length, kinds);
}

function selfOf(model: BoardModel) {
  return model.view.players.find((player) => player.id === model.selfId)!;
}

/** 自己的分數：認領與勝利的判定都含未公開的分數卡。 */
function scoreNow(model: BoardModel): number {
  const me = selfOf(model);
  return me.ownScore ?? me.publicScore;
}

/** 自己在 `level` 層時是否嚴格高於其他每一位（0 層不算領先）。 */
function leads(wonders: Wonders, selfId: string, level: number): boolean {
  return level > 0 && Object.entries(wonders.levels).every(([id, other]) => id === selfId || level > other);
}

/** 蓋下一層是否就獲勝：蓋完第 4 層，或已達目標分而這一層讓層數嚴格領先。 */
export function winsWithLevel(model: BoardModel): boolean {
  const wonders = wondersOf(model);
  const own = ownWonder(model);
  if (!wonders || !own) return false;
  const next = own.level + 1;
  return next >= WONDER_LEVELS || (scoreNow(model) >= targetOf(model.view, model.selfId) && leads(wonders, model.selfId, next));
}

// ---------------------------------------------------------------------------
// 假設盤面與得分
// ---------------------------------------------------------------------------

function withBuilding(model: BoardModel, vertex: number, city: boolean): BoardModel {
  const buildings = model.view.board.buildings.slice();
  buildings[vertex] = { player: model.selfId, city };
  return { ...model, view: { ...model.view, board: { ...model.view.board, buildings } } };
}

/** 在 `edge` 放一條自己的路或船；`from` 是移船時原本的位置。 */
function withRoute(model: BoardModel, edge: number, ship: boolean, from?: number): BoardModel {
  const roads = model.view.board.roads.slice();
  if (from !== undefined) roads[from] = null;
  roads[edge] = { player: model.selfId, ship };
  return { ...model, view: { ...model.view, board: { ...model.view.board, roads } } };
}

/** 盤面指令之後的假設盤面；不改盤面的指令回 null。 */
function after(model: BoardModel, command: BotCommand): BoardModel | null {
  const { vertex, edge, from, to } = command as { vertex?: number; edge?: number; from?: number; to?: number };
  switch (command.type) {
    case 'build.city':
      return withBuilding(model, vertex!, true);
    case 'build.settlement':
      return withBuilding(model, vertex!, false);
    case 'build.road':
      return withRoute(model, edge!, false);
    case 'build.ship':
      return withRoute(model, edge!, true);
    case 'ship.move':
      return withRoute(model, to!, true, from);
    default:
      return null;
  }
}

/**
 * `command` 讓自己多拿幾分（確定的部分）：建築 1 分、首次登上小島的加分，以及最長道路易手的 ±2（村落可能
 * 切斷對手的路線，所以每位玩家的長度都重算）。蓋層、發展卡與銀行交易回 0。
 */
export function scoreGain(model: BoardModel, command: BotCommand): number {
  const next = after(model, command);
  if (!next) return 0;
  // 城市升級不改變任何人的路線。
  if (command.type === 'build.city') return 1;
  const holder = longestRoadAfter(model.view, (playerId) => routeLength(next, playerId));
  const swing = (Number(holder === model.selfId) - Number(model.view.awards.longestRoad === model.selfId)) * LONGEST_ROAD_VP;
  if (command.type !== 'build.settlement') return swing;
  const { vertex } = command as unknown as { vertex: number };
  return 1 + islandBonusVp(model, vertex, claimedIslands(model)) + swing;
}

/**
 * 送出 `command` 是否就獲勝（rules 的 `wonderCause`）：致勝的蓋層，或自己層數已嚴格領先時讓分數達到目標分的
 * 建造與移船。層數沒有嚴格領先時，分數再高也不算。
 */
export function winsByCommand(model: BoardModel, command: BotCommand): boolean {
  if (command.type === 'wonder.build') return winsWithLevel(model);
  const wonders = wondersOf(model);
  if (!wonders || !leads(wonders, model.selfId, wonders.levels[model.selfId] ?? 0)) return false;
  const gain = scoreGain(model, command);
  return gain > 0 && scoreNow(model) + gain >= targetOf(model.view, model.selfId);
}

// ---------------------------------------------------------------------------
// 可送出的建造
// ---------------------------------------------------------------------------

const at = (type: 'build.city' | 'build.settlement', vertices: readonly number[]): BotCommand[] =>
  vertices.map((vertex) => ({ type, vertex }));
const on = (type: 'build.road' | 'build.ship', edges: readonly number[]): BotCommand[] =>
  edges.map((edge) => ({ type, edge }));

/** 現在合法、付得起而且有棋子的建造，依城市、村落、道路、船的順序；同種依產能由高到低（路線依 edge）。 */
function affordableBuilds(turn: TurnContext): BotCommand[] {
  const { view, model, economy } = turn;
  const hints = view.hints!;
  const { hand, left, weights } = economy;
  const mine = playerYield(model, model.selfId, true);
  const byValue = (vertices: readonly number[], value: (vertex: number) => number): number[] =>
    vertices.slice().sort((a, b) => value(b) - value(a) || a - b);
  const cities = left.cities > 0 && canAfford(hand, COSTS.city) ? hints.legalCities : [];
  const settlements = left.settlements > 0 && canAfford(hand, COSTS.settlement) ? hints.legalSettlements : [];
  const roads = left.roads > 0 && canAfford(hand, COSTS.road) ? hints.legalRoads : [];
  // `legalShips` 已扣船的存量，但不檢查費用。
  const ships = canAfford(hand, SHIP_COST) ? (moduleHints(hints, 'seafarers')?.legalShips ?? []) : [];
  return [
    ...at('build.city', byValue(cities, (vertex) => productionValue(model, vertex, weights))),
    ...at('build.settlement', byValue(settlements, (vertex) => settlementSpotValue(model, vertex, weights, mine))),
    ...on('build.road', roads),
    ...on('build.ship', ships),
  ];
}

/** 做了就獲勝的一步：先看不花資源的移船，再看蓋層與其他建造；沒有時回 null。 */
export function wonderWinningStep(turn: TurnContext): BotCommand | null {
  const { view, model } = turn;
  if (!wondersOf(model)) return null;
  const hints = moduleHints(view.hints, 'seafarers');
  const moves = (hints?.movableShips ?? []).flatMap((ship) =>
    ship.targets.map((to): BotCommand => ({ type: 'ship.move', from: ship.edge, to })),
  );
  const level: BotCommand[] = hints?.wonders?.buildable ? [{ type: 'wonder.build' }] : [];
  return [...moves, ...level, ...affordableBuilds(turn)].find((command) => winsByCommand(model, command)) ?? null;
}

// ---------------------------------------------------------------------------
// 認領
// ---------------------------------------------------------------------------

/** 自己的盤面與 `score` 分時是否符合牌上的條件（rules 的 `wonderRequirementMet`）。 */
export function meetsCondition(model: BoardModel, def: WonderDef, score: number): boolean {
  const wonders = wondersOf(model);
  if (!wonders) return false;
  const { marker, cities, portCities, route } = def.condition;
  const own = model.view.board.buildings.flatMap((building, vertex) =>
    building?.player === model.selfId ? [{ vertex, city: building.city }] : [],
  );
  const myCities = own.filter((building) => building.city);
  if (marker && !own.some((building) => wonders.markers[marker].includes(building.vertex))) return false;
  if (cities !== undefined && myCities.length < cities) return false;
  if (def.condition.score !== undefined && score < def.condition.score) return false;
  if (portCities !== undefined && myCities.filter((city) => model.harborAt[city.vertex]).length < portCities) return false;
  return route === undefined || routeLength(model, model.selfId) >= route;
}

const isHeld = (wonders: Wonders, id: WonderId): boolean => Object.values(wonders.owned).includes(id);

/**
 * standard 的認領例外：只有一張可認領、它的完成 ETA 超過最佳未達成牌的 `WONDER_CLAIM_RATIO` 倍，而且那張牌的
 * 條件能由本視窗一次合法、付得起的建造達成時，回傳那次建造；下一次決策再依重算的 `claimable` 認領。
 */
export function claimException(turn: TurnContext, only: WonderDef): BotCommand | null {
  const { model, economy } = turn;
  const wonders = wondersOf(model);
  if (!wonders) return null;
  const eta = (def: WonderDef): number => wonderEta(model, economy, def, WONDER_LEVELS);
  const better = WONDERS.filter((def) => def.id !== only.id && !isHeld(wonders, def.id))
    .slice()
    .sort((a, b) => eta(a) - eta(b))[0];
  if (!better || !(eta(only) > WONDER_CLAIM_RATIO * eta(better))) return null;
  const score = scoreNow(model);
  return (
    affordableBuilds(turn).find((command) => meetsCondition(after(model, command)!, better, score + scoreGain(model, command))) ??
    null
  );
}

/** 有可認領的牌時認領完成 ETA 最小的那張（easy 由 `turn.pick` 的 topK 3 挑）；沒有時回 null。 */
function claimStep(turn: TurnContext): BotCommand | null {
  const { view, model, ctx } = turn;
  const claimable = moduleHints(view.hints, 'seafarers')?.wonders?.claimable ?? [];
  const defs = WONDERS.filter((def) => claimable.includes(def.id));
  if (defs.length === 0) return null;
  // 自己有開著的報價時不先建造：那會動到報價要付的牌。
  if (turn.level !== 'easy' && defs.length === 1 && ownOpenOffers(view, ctx.selfId).length === 0) {
    const build = claimException(turn, defs[0]!);
    if (build) return build;
  }
  const wonder = turn.pick(defs.map((def) => ({ item: def.id, score: -wonderEta(model, turn.economy, def, WONDER_LEVELS) })));
  return wonder === null ? null : { type: 'wonder.choose', wonder };
}

/** 行動階段接管：致勝的一步、多步致勝收官，其次認領（含 standard 的例外）；其他情況回 undefined，照常走 base。 */
export function wondersPhase(turn: TurnContext): BotCommand | undefined {
  if (!isWondersScenario(turn.model)) return undefined;
  return (
    wonderWinningStep(turn) ??
    winningBankTrade(turn) ??
    winningYearOfPlenty(turn) ??
    winningRoadBuilding(turn) ??
    claimStep(turn) ??
    undefined
  );
}

/** 致勝多步搶答：豐收之年拿取湊齊立即獲勝建造的牌，或 Road Building 的免費路線在 2 步內奪取最長路線／解鎖立即獲勝建造。 */
export function wondersAnswerPending(turn: TurnContext, pending: BasePending): BotCommand | undefined {
  const { view, model, ctx } = turn;
  if (!isWondersScenario(model)) return undefined;
  if (pending.kind === 'yearOfPlenty' && pending.actor === ctx.selfId) {
    const costs = winningCosts(turn, false);
    for (const limit of [1, 2]) {
      if (limit > pending.remaining) break;
      for (const cost of costs) {
        const missing = deficitOf(turn.economy.hand, cost);
        const need = RESOURCES.reduce((sum, resource) => sum + (missing[resource] ?? 0), 0);
        if (need !== limit || !RESOURCES.every((resource) => view.bank[resource] >= (missing[resource] ?? 0))) continue;
        const resource = RESOURCES.find((kind) => (missing[kind] ?? 0) > 0);
        if (resource) return { type: 'pending.takeResource', resource };
      }
    }
    return undefined;
  }
  if (pending.kind === 'freeRoads' && pending.actor === ctx.selfId) {
    return winningRouteFirstStep(turn, pending.remaining) ?? undefined;
  }
  return undefined;
}

/** 一次銀行交易就能完成立即致勝建造時送出該交易。 */
function winningBankTrade(turn: TurnContext): BotCommand | null {
  const { view, economy, ctx } = turn;
  for (const cost of winningCosts(turn)) {
    const missing = deficitOf(economy.hand, cost);
    const need = RESOURCES.reduce((sum, resource) => sum + (missing[resource] ?? 0), 0);
    if (need !== 1) continue;
    const trade = bankTradeToward(view, economy, cost, cost, ctx.selfId);
    if (trade) return trade;
  }
  return null;
}

/** 銀行有 1–2 張牌能直接湊齊某個立即致勝建造時打出豐收之年。 */
function winningYearOfPlenty(turn: TurnContext): BotCommand | null {
  if (!canPlay(turn, 'yearOfPlenty')) return null;
  const { view, economy } = turn;
  for (const cost of winningCosts(turn)) {
    const missing = deficitOf(economy.hand, cost);
    const need = RESOURCES.reduce((sum, resource) => sum + (missing[resource] ?? 0), 0);
    if (need >= 1 && need <= 2 && RESOURCES.every((resource) => view.bank[resource] >= (missing[resource] ?? 0))) {
      return { type: 'dev.playYearOfPlenty' };
    }
  }
  return null;
}

/** 最多 2 條免費路線就能靠最長貿易路線直接獲勝，或解鎖手牌付得起的立即致勝建造時打出道路建設。 */
function winningRoadBuilding(turn: TurnContext): BotCommand | null {
  if (!canPlay(turn, 'roadBuilding')) return null;
  const { view, model, economy } = turn;
  const roads = roadStockLeft(view, model.selfId) > 0 ? (view.hints?.legalRoads ?? []) : [];
  const ships = moduleHints(view.hints, 'seafarers')?.legalShips ?? [];
  const capacity = (roads.length > 0 ? economy.left.roads : 0) + (ships.length > 0 ? shipsLeft(model, model.selfId) : 0);
  const granted = Math.min(2, capacity);
  if (granted <= 0) return null;
  return winningRouteFirstStep(turn, granted) ? { type: 'dev.playRoadBuilding' } : null;
}

/** 放置一條道路或船，並同步更新最長道路持有者與自己的分數（供 1–2 步多步致勝推演使用）。 */
function withAppliedRoute(
  model: BoardModel,
  command: BotCommand,
  baseLengths: ReadonlyMap<string, number>,
): BoardModel {
  const isShip = command.type === 'build.ship';
  const { edge } = command as unknown as { edge: number };
  const next = withRoute(model, edge, isShip);
  const holder = longestRoadAfter(model.view, (playerId) =>
    playerId === model.selfId ? routeLength(next, playerId) : (baseLengths.get(playerId) ?? 0),
  );
  const swing = (Number(holder === model.selfId) - Number(model.view.awards.longestRoad === model.selfId)) * LONGEST_ROAD_VP;
  if (swing === 0 && holder === model.view.awards.longestRoad) return next;
  const players = next.view.players.map((player) =>
    player.id === model.selfId
      ? {
          ...player,
          publicScore: player.publicScore + swing,
          ...(player.ownScore === undefined ? {} : { ownScore: player.ownScore + swing }),
        }
      : player,
  );
  return {
    ...next,
    view: {
      ...next.view,
      awards: { ...next.view.awards, longestRoad: holder },
      players,
    },
  };
}

function connectedFreeSpots(model: BoardModel, selfId: string): number[] {
  const out: number[] = [];
  for (let vertex = 0; vertex < model.topo.vertices.length; vertex++) {
    if (!isFreeSpot(model, vertex)) continue;
    if (model.topo.vertices[vertex]!.edges.some((edge) => model.view.board.roads[edge]?.player === selfId)) {
      out.push(vertex);
    }
  }
  return out;
}

function hasUnlockedWinningBuild(model: BoardModel, economy: Economy): boolean {
  const { hand, left } = economy;
  const own = ownWonder(model);
  if (own && canAfford(hand, own.def.cost) && winsWithLevel(model)) return true;
  if (left.cities > 0 && canAfford(hand, COSTS.city)) {
    for (let vertex = 0; vertex < model.view.board.buildings.length; vertex++) {
      const building = model.view.board.buildings[vertex];
      if (building && building.player === model.selfId && !building.city && winsByCommand(model, { type: 'build.city', vertex })) {
        return true;
      }
    }
  }
  if (left.settlements > 0 && canAfford(hand, COSTS.settlement)) {
    for (const vertex of connectedFreeSpots(model, model.selfId)) {
      if (winsByCommand(model, { type: 'build.settlement', vertex })) return true;
    }
  }
  return false;
}

/**
 * 找出在 `remaining` 步（1 或 2 條免費路線）內能直接靠最長貿易路線獲勝、或解鎖手牌付得起的立即致勝建造的
 * 第一條路線；找不到時回 null。
 */
function winningRouteFirstStep(turn: TurnContext, remaining: number): BotCommand | null {
  if (remaining <= 0) return null;
  const { view, model, economy } = turn;
  const wonders = wondersOf(model);
  if (!wonders) return null;
  const myLevel = wonders.levels[model.selfId] ?? 0;
  const own = ownWonder(model);
  const canLeadToWin =
    leads(wonders, model.selfId, myLevel) ||
    (own !== null && canAfford(economy.hand, own.def.cost) && leads(wonders, model.selfId, myLevel + 1));
  if (!canLeadToWin) return null;

  const roads1 = roadStockLeft(view, model.selfId) > 0 ? (view.hints?.legalRoads ?? []) : [];
  const ships1 = moduleHints(view.hints, 'seafarers')?.legalShips ?? [];
  const routes1 = [...on('build.road', roads1), ...on('build.ship', ships1)];
  if (routes1.length === 0) return null;

  const baseLengths = new Map<string, number>();
  for (const player of view.players) {
    if (player.id !== model.selfId) baseLengths.set(player.id, routeLength(model, player.id));
  }

  for (const cmd1 of routes1) {
    if (winsByCommand(model, cmd1)) return cmd1;
  }
  const models1 = routes1.map((cmd1) => ({ cmd1, model1: withAppliedRoute(model, cmd1, baseLengths) }));
  for (const { cmd1, model1 } of models1) {
    if (hasUnlockedWinningBuild(model1, economy)) return cmd1;
  }
  if (remaining < 2) return null;

  for (const { cmd1, model1 } of models1) {
    const roads2 = roadStockLeft(model1.view, model.selfId) > 0 ? roadEdgesOf(model1, model.selfId) : [];
    const ships2 = shipsLeft(model1, model.selfId) > 0 ? shipEdgesOf(model1, model.selfId) : [];
    const routes2 = [...on('build.road', roads2), ...on('build.ship', ships2)];
    for (const cmd2 of routes2) {
      if (winsByCommand(model1, cmd2)) return cmd1;
      const model2 = withAppliedRoute(model1, cmd2, baseLengths);
      if (hasUnlockedWinningBuild(model2, economy)) return cmd1;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 蓋層與資源保留
// ---------------------------------------------------------------------------

/** 非致勝與致勝蓋層的價值（勝利分當量）。 */
function levelValue(model: BoardModel, level: number): number {
  return winsWithLevel(model) ? WONDER_WIN_VALUE : WONDER_LEVEL_BASE + WONDER_LEVEL_STEP * (level + 1);
}

/** 持有未完成的奇觀就有蓋層計畫；現在能不能蓋只決定下一步送不送得出。 */
export function wonderLevelPlans({ model, base }: PlanInput): Plan[] {
  const own = ownWonder(model);
  if (!own) return [];
  const value = levelValue(model, own.level);
  const eta = wonderEta(model, base, own.def, 1);
  const cost = { ...own.def.cost };
  return [
    { kind: WONDER_LEVEL, vertex: null, roads: [], ships: [], cost, nextCost: cost, value, eta, score: value / (1 + eta), immediate: true },
  ];
}

function offerOf(turn: TurnContext, offerId: string) {
  return turn.view.offers.find((offer) => offer.id === offerId);
}

/** 這個指令要花掉的牌；不花牌的指令回 null。 */
function spendOf(turn: TurnContext, command: BotCommand): Cost | null {
  switch (command.type) {
    case 'build.city':
      return COSTS.city;
    case 'build.settlement':
      return COSTS.settlement;
    case 'build.devCard':
      return COSTS.devCard;
    case 'build.road':
      return COSTS.road;
    case 'build.ship':
      return SHIP_COST;
    case 'trade.bank': {
      const { give } = command as unknown as { give: keyof Cost };
      return { [give]: turn.economy.rates[give] ?? 0 };
    }
    case 'trade.offer': {
      const { give } = command as unknown as { give?: Cost };
      return give ?? null;
    }
    case 'trade.respond': {
      const { offerId, response } = command as unknown as { offerId: string; response: string };
      if (response !== 'consented') return null;
      return offerOf(turn, offerId)?.want ?? null;
    }
    case 'trade.settle': {
      const { offerId } = command as unknown as { offerId: string };
      const offer = offerOf(turn, offerId);
      if (!offer) return null;
      return offer.from === turn.ctx.selfId ? offer.give : offer.want;
    }
    default:
      return null;
  }
}

/** 現在合法、有棋子、做了就獲勝的建造各自的費用（不看手牌付不付得起）。`fromHints = false` 用在待決效果中。 */
function winningCosts(turn: TurnContext, fromHints = true): Cost[] {
  const { view, model, economy } = turn;
  const { left } = economy;
  const own = ownWonder(model);
  const level = own && winsWithLevel(model) ? [own.def.cost] : [];
  let cities: number[] = [];
  let settlements: number[] = [];
  let roads: number[] = [];
  let ships: number[] = [];
  if (fromHints) {
    const { hints } = view;
    if (!hints) return level;
    cities = left.cities > 0 ? hints.legalCities : [];
    settlements = left.settlements > 0 ? hints.legalSettlements : [];
    roads = left.roads > 0 ? hints.legalRoads : [];
    // `legalShips` 已扣船的存量。
    ships = moduleHints(hints, 'seafarers')?.legalShips ?? [];
  } else {
    if (left.cities > 0) {
      view.board.buildings.forEach((building, vertex) => {
        if (building && building.player === model.selfId && !building.city) cities.push(vertex);
      });
    }
    if (left.settlements > 0) settlements = connectedFreeSpots(model, model.selfId);
    if (left.roads > 0) roads = roadEdgesOf(model, model.selfId);
    if (shipsLeft(model, model.selfId) > 0) ships = shipEdgesOf(model, model.selfId);
  }
  const options: readonly (readonly [BotCommand[], Cost])[] = [
    [at('build.city', cities), COSTS.city],
    [at('build.settlement', settlements), COSTS.settlement],
    [on('build.road', roads), COSTS.road],
    [on('build.ship', ships), SHIP_COST],
  ];
  return [...level, ...options.flatMap(([commands, cost]) => (commands.some((command) => winsByCommand(model, command)) ? [cost] : []))];
}

function handAfterTrade(hand: Hand, give: Cost, receive: Cost): Hand {
  const out = { ...hand };
  for (const kind of CARD_KINDS) {
    const next = (hand[kind] ?? 0) + (receive[kind] ?? 0) - (give[kind] ?? 0);
    if (next > 0 || kind in hand) out[kind] = next;
  }
  return out;
}

/**
 * 這筆銀行交易是不是通往某個獲勝建造的一步：換進那個建造還缺的牌，而且交易後剩下的缺口能再靠銀行交易補滿
 * （只看手牌與匯率，不看銀行存量）。
 */
function tradesTowardWin(turn: TurnContext, give: CardKind, receive: CardKind): boolean {
  const { hand, rates, kinds } = turn.economy;
  const after = { ...hand, [give]: (hand[give] ?? 0) - (rates[give] ?? 0), [receive]: (hand[receive] ?? 0) + 1 };
  return winningCosts(turn).some((cost) => {
    const short = (held: typeof hand): number =>
      kinds.reduce((sum, kind) => sum + Math.max(0, (cost[kind] ?? 0) - (held[kind] ?? 0)), 0);
    const left = short(after);
    if (left >= short(hand)) return false;
    const more = kinds.reduce((sum, kind) => {
      const spare = Math.max(0, (after[kind] ?? 0) - (cost[kind] ?? 0));
      return sum + ((rates[kind] ?? 0) > 0 ? Math.floor(spare / rates[kind]!) : 0);
    }, 0);
    return left <= more;
  });
}

function hurtsWonder(economy: Economy, wonderCost: Cost, spend: Cost): boolean {
  return CARD_KINDS.some((kind) => {
    const need = wonderCost[kind] ?? 0;
    const cost = spend[kind] ?? 0;
    if (need <= 0 || cost <= 0) return false;
    const held = economy.hand[kind] ?? 0;
    return held - cost < Math.min(held, need);
  });
}

/**
 * 保留奇觀費用（`keepCandidate`）：自己持有未完成的奇觀、下一層的 ETA 不超過 `WONDER_KEEP_ETA` 時，擋掉會讓
 * 已持有的下一層費用減少的建造、銀行交易與國內交易。當場致勝的指令一律放行；銀行交易只在它通往一個獲勝的
 * 建造時放行（`tradesTowardWin`）。
 */
export function wonderKeepCandidate(turn: TurnContext, command: BotCommand): boolean {
  const { model } = turn;
  const own = ownWonder(model);
  if (!own) return true;
  const spend = spendOf(turn, command);
  if (!spend) return true;
  const { economy } = turn;
  if (wonderEta(model, economy, own.def, 1) > WONDER_KEEP_ETA || !hurtsWonder(economy, own.def.cost, spend)) return true;
  if (command.type === 'trade.bank') {
    const { give, receive } = command as unknown as { give: CardKind; receive: CardKind };
    return tradesTowardWin(turn, give, receive);
  }
  if (command.type === 'trade.settle') {
    const { offerId } = command as unknown as { offerId: string };
    const offer = offerOf(turn, offerId);
    if (offer) {
      const receive = offer.from === turn.ctx.selfId ? offer.want : offer.give;
      const after = handAfterTrade(economy.hand, spend, receive);
      if (winningCosts(turn).some((cost) => canAfford(after, cost))) return true;
    }
  }
  return winsByCommand(model, command);
}

// ---------------------------------------------------------------------------
// 認領條件的計畫
// ---------------------------------------------------------------------------

interface SiteStep {
  readonly vertex: number | null;
  readonly roads: readonly number[];
  readonly ships: readonly number[];
  /** 這一步自己的成本（含到目標的道路）。 */
  readonly cost: Cost;
  /** 建築本身的價值（勝利分當量）。 */
  readonly value: number;
}

/** `vertices` 中道路最近（同距離取產能高者）、可蓋村落的一個。 */
function settlementStep({ model, base }: PlanInput, vertices: readonly number[]): SiteStep | null {
  if (base.left.settlements <= 0) return null;
  const legalNow = new Set(model.view.hints?.legalSettlements ?? []);
  const mine = playerYield(model, model.selfId, true);
  const spot = (vertex: number): number => settlementSpotValue(model, vertex, base.weights, mine);
  const vertex = vertices
    .filter((candidate) => {
      const distance = base.search.distance[candidate]!;
      if (distance > base.left.roads || !isFreeSpot(model, candidate)) return false;
      return distance > 0 || legalNow.has(candidate);
    })
    .sort((a, b) => base.search.distance[a]! - base.search.distance[b]! || spot(b) - spot(a) || a - b)[0];
  if (vertex === undefined) return null;
  const roads = base.search.distance[vertex] === 0 ? [] : roadPath(base.search, vertex);
  const cost = addCosts(COSTS.settlement, scaleCost(COSTS.road, roads.length));
  return { vertex, roads, ships: [], cost, value: 1 + PIP_VALUE * spot(vertex) };
}

/** 自己的村落中產能最高、通過 `wanted` 的一座升級成城市；行動階段只看 `legalCities`（與 base 的城市計畫相同）。 */
function cityStep({ model, base }: PlanInput, wanted: (vertex: number) => boolean = () => true): SiteStep | null {
  if (base.left.cities <= 0) return null;
  const { view, selfId } = model;
  const acting = view.hints !== undefined && view.turn.playerId === selfId && view.turn.phase === 'action' && !view.pending;
  const legal = acting ? new Set(view.hints!.legalCities) : null;
  const value = (vertex: number): number => productionValue(model, vertex, base.weights);
  const vertex = view.board.buildings
    .flatMap((building, at) => (building?.player === selfId && !building.city ? [at] : []))
    .filter((candidate) => wanted(candidate) && (!legal || legal.has(candidate)))
    .sort((a, b) => value(b) - value(a) || a - b)[0];
  if (vertex === undefined) return null;
  return { vertex, roads: [], ships: [], cost: COSTS.city, value: 1 + PIP_VALUE * value(vertex) };
}

/** 讓自己的最長貿易路線變得最長的一條合法道路或船；沒有任何一條能加長時回 null。 */
function routeStep({ model, base }: PlanInput): SiteStep | null {
  const hints = model.view.hints;
  const roads = base.left.roads > 0 ? (hints?.legalRoads ?? []) : [];
  const ships = moduleHints(hints, 'seafarers')?.legalShips ?? [];
  let best: SiteStep | null = null;
  let longest = routeLength(model, model.selfId);
  for (const [edges, ship] of [[roads, false], [ships, true]] as const) {
    for (const edge of edges) {
      const length = routeLength(model, model.selfId, ship ? [] : [edge], ship ? [edge] : []);
      if (length <= longest) continue;
      longest = length;
      best = { vertex: null, roads: ship ? [] : [edge], ships: ship ? [edge] : [], cost: ship ? SHIP_COST : COSTS.road, value: 0 };
    }
  }
  return best;
}

/** 朝這張牌的條件前進的下一步，以及滿足整個條件的估計成本；沒有可走的一步時回 null。 */
function sitePlan(input: PlanInput, wonders: Wonders, def: WonderDef): { step: SiteStep; cost: Cost } | null {
  const { model } = input;
  const { marker, cities, portCities, route } = def.condition;
  if (marker) {
    // 被占或因距離規則不能蓋的標記由 `isFreeSpot` 排除。
    const step = settlementStep(input, wonders.markers[marker]);
    return step && { step, cost: step.cost };
  }
  const own = model.view.board.buildings.filter((building) => building?.player === model.selfId);
  const myCities = own.filter((building) => building!.city).length;
  if (portCities !== undefined) {
    const missing = Math.max(0, (route ?? 0) - routeLength(model, model.selfId));
    const roadCost = scaleCost(COSTS.road, missing);
    const harbor = (vertex: number): boolean => model.harborAt[vertex] !== null;
    const hasPortCity = model.view.board.buildings.some(
      (building, vertex) => building?.player === model.selfId && building.city && harbor(vertex),
    );
    if (!hasPortCity) {
      // 先把港口上的村落升級；沒有的話先蓋到港口交叉點，之後還要升級。
      const upgrade = cityStep(input, harbor);
      if (upgrade) return { step: upgrade, cost: addCosts(upgrade.cost, roadCost) };
      const vertices = model.topo.vertices.flatMap((_, vertex) => (harbor(vertex) ? [vertex] : []));
      const settle = settlementStep(input, vertices);
      return settle && { step: settle, cost: addCosts(settle.cost, COSTS.city, roadCost) };
    }
    const step = routeStep(input);
    return step && { step, cost: scaleCost(step.cost, missing) };
  }
  if (def.condition.score !== undefined) {
    // 沒有城市時先升級；之後每差 1 分以一座城市的成本估計。
    const upgrade = cityStep(input);
    const settle = (): SiteStep | null => settlementStep(input, model.topo.vertices.map((_, vertex) => vertex));
    const step = myCities < (cities ?? 0) ? upgrade : (upgrade ?? settle());
    const extra = Math.max(0, def.condition.score - scoreNow(model) - 1);
    return step && { step, cost: addCosts(step.cost, scaleCost(COSTS.city, extra)) };
  }
  const step = cityStep(input);
  return step && { step, cost: scaleCost(COSTS.city, (cities ?? 0) - myCities) };
}

/**
 * 認領條件的計畫：自己還沒有奇觀時，朝每張無人持有的牌的條件各估一個下一步，依分數保留前 3 名（同一步只留
 * 分數高的）。已經有符合條件的牌時不產生：下一個行動視窗直接認領。
 */
export function wonderSitePlans(input: PlanInput): Plan[] {
  const { model, base } = input;
  const wonders = wondersOf(model);
  if (!wonders || wonders.owned[model.selfId]) return [];
  const open = WONDERS.filter((def) => !isHeld(wonders, def.id));
  const score = scoreNow(model);
  if (open.some((def) => meetsCondition(model, def, score))) return [];
  const players = model.view.players.length;
  const plans = open.flatMap((def): Plan[] => {
    const found = sitePlan(input, wonders, def);
    if (!found) return [];
    const { step, cost } = found;
    const value = (step.value + WONDER_SITE_VALUE) * 0.9 ** step.roads.length;
    const eta = etaRounds(base.hand, cost, base.yield, base.rates, players, base.kinds) + step.roads.length * ETA_PER_ROAD;
    const nextCost = step.roads.length > 0 ? COSTS.road : step.ships.length > 0 ? SHIP_COST : step.cost;
    return [
      {
        kind: WONDER_SITE,
        vertex: step.vertex,
        roads: [...step.roads],
        ships: [...step.ships],
        cost,
        nextCost,
        value,
        eta,
        score: value / (1 + eta),
        immediate: step.vertex !== null && step.roads.length === 0,
      },
    ];
  });
  plans.sort((a, b) => b.score - a.score);
  const key = (plan: Plan): string => JSON.stringify([plan.vertex, plan.roads, plan.ships]);
  return plans.filter((plan, index) => plans.findIndex((other) => key(other) === key(plan)) === index).slice(0, PLANS_KEPT);
}

/** 認領條件計畫的下一步：先造路或船，抵達後蓋村落；目標是自己的村落時升級。 */
export function wonderSiteStep(turn: TurnContext, plan: Plan): BotCommand | null {
  const { view, model, economy } = turn;
  const hints = view.hints!;
  const road = plan.roads[0];
  if (road !== undefined) {
    return hints.legalRoads.includes(road) && economy.left.roads > 0 ? { type: 'build.road', edge: road } : null;
  }
  const ship = plan.ships?.[0];
  if (ship !== undefined) {
    const legal = moduleHints(hints, 'seafarers')?.legalShips ?? [];
    return legal.includes(ship) ? { type: 'build.ship', edge: ship } : null;
  }
  const vertex = plan.vertex;
  if (vertex === null) return null;
  if (model.view.board.buildings[vertex]?.player === model.selfId) {
    return hints.legalCities.includes(vertex) && economy.left.cities > 0 ? { type: 'build.city', vertex } : null;
  }
  return hints.legalSettlements.includes(vertex) && economy.left.settlements > 0 ? { type: 'build.settlement', vertex } : null;
}

/** 蓋層計畫的下一步。 */
export function wonderLevelStep(turn: TurnContext): BotCommand | null {
  return moduleHints(turn.view.hints, 'seafarers')?.wonders?.buildable ? { type: 'wonder.build' } : null;
}

/**
 * 行動候選：非致勝的蓋層（與立即建造一起比分數；致勝的由 `wondersPhase` 直接送），以及現在就能完成的條件建造
 * （分數高於同一個指令的 base 候選，骨架去重時保留較高者）。
 */
export function wonderActions(turn: TurnContext): Scored<BotCommand>[] {
  const { model, economy } = turn;
  if (!wondersOf(model)) return [];
  const out: Scored<BotCommand>[] = [];
  const own = ownWonder(model);
  const level = wonderLevelStep(turn);
  if (own && level) out.push({ item: level, score: levelValue(model, own.level) });
  for (const plan of economy.plans) {
    if (plan.kind !== WONDER_SITE || !plan.immediate || !canAfford(economy.hand, plan.nextCost)) continue;
    const step = wonderSiteStep(turn, plan);
    if (step) out.push({ item: step, score: plan.value });
  }
  return out;
}

/** 威脅者：對手已到第 3 層，或公開分數離目標不超過 2 分而且層數不低於自己。 */
function threats(turn: TurnContext, wonders: Wonders): ReadonlySet<string> {
  const { view, ctx } = turn;
  const mine = wonders.levels[ctx.selfId] ?? 0;
  return new Set(
    view.players
      .filter((player) => {
        if (player.id === ctx.selfId) return false;
        const level = wonders.levels[player.id] ?? 0;
        const close = player.publicScore >= targetOf(view, player.id) - WONDER_THREAT_MARGIN;
        return level >= WONDER_THREAT_LEVEL || (close && level >= mine);
      })
      .map((player) => player.id),
  );
}

/**
 * 防守的強盜候選：威脅者建築旁的陸地格，分數是 base 的強盜分數加上威脅加分（骨架把各來源的候選直接串接，
 * 不相加也不去重，所以要給完整分數）。呼叫端只在 standard 使用。
 */
export function wonderDefenseCandidates(turn: TurnContext): Scored<number>[] {
  const { view, model } = turn;
  const wonders = wondersOf(model);
  if (!wonders) return [];
  const rivals = threats(turn, wonders);
  if (rivals.size === 0) return [];
  return robberCandidates(turn).flatMap(({ item, score }) => {
    let pips = 0;
    for (const vertex of model.hexVertices[item]!) {
      const building = view.board.buildings[vertex];
      if (building && rivals.has(building.player)) pips += model.hexPips[item]! * (building.city ? 2 : 1);
    }
    return pips > 0 ? [{ item, score: score + WONDER_THREAT_WEIGHT * pips }] : [];
  });
}

/**
 * 喀坦奇觀的國內交易守門（`BotTradeHooks.allowTrade`）：
 * 對手的奇觀層數已達第 3 層（再蓋一層就贏）時一律拒絕交易，即使公開分數尚未接近目標分。
 */
export function wonderAllowTrade(
  turn: TurnContext,
  partnerId: string,
  _give: Partial<Record<CardKind, number>>,
  _receive: Partial<Record<CardKind, number>>,
): boolean {
  const wonders = wondersOf(turn.model);
  if (!wonders) return true;
  return (wonders.levels[partnerId] ?? 0) < WONDER_THREAT_LEVEL;
}

const MONUMENT_ROUTE = WONDERS.find((wonder) => wonder.id === 'grandMonument')?.condition.route ?? 5;

/**
 * 這條邊是否為巨像（`grandMonument`）認領條件所需的 5 段路線所不可或缺：
 * 僅在喀坦奇觀劇本、自己尚未認領奇觀、`grandMonument` 仍無人持有、且移除該邊會讓路線長度
 * 從至少 5 降到低於 5 時回傳 true。
 */
export function isWonderProtectedEdge(model: BoardModel, selfId: string, edge: number): boolean {
  const wonders = wondersOf(model);
  if (!wonders || wonders.owned[selfId] || isHeld(wonders, 'grandMonument')) return false;
  if (model.view.board.roads[edge]?.player !== selfId) return false;
  if (routeLength(model, selfId) < MONUMENT_ROUTE) return false;
  const roads = model.view.board.roads.slice();
  roads[edge] = null;
  const without: BoardModel = { ...model, view: { ...model.view, board: { ...model.view.board, roads } } };
  return routeLength(without, selfId) < MONUMENT_ROUTE;
}
