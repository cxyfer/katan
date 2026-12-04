/**
 * Seafarers 的開局放置（SF 計畫 §4.2）：依開局組合的品質選點，與 setup 的「路或船」。
 *
 * - setup building（`seafarersSetupScore`）：
 *   - 第 1 輪只用 base 的 `setupSpotScore`，產能優先，不計登島加權。登島要等之後造船，開局時把聚落推向低產出的
 *     沿海點並不划算（#135、#174：4 人局四個座位的第一輪原本都選 8–9 點的沿海點）。
 *   - 第 2 輪補齊組合：`setupSpotScore`（已含兩座合計缺資源的扣分）加上 `islandSetupBonus`，兩座都不產 wool 時再扣
 *     `SHIP_WOOL_PENALTY`（船要 lumber 與 wool）。登島加權只在這一輪計入，一組開局有一個靠海的出海點就夠了。
 *   - easy 用同一個分數，由 `turn.pick` 的 topK 3 挑選。
 * - setup road：standard 比較最佳道路方向與最佳船方向（朝小島的第一步），取分數高者，同分取路；
 *   easy 只放路：回 undefined 讓 base 選路，`legalRoads` 為空時 base 回 null，改走保底（放 `setupShips[0]`）。
 * - setup harbor（只有新世界有這個階段）：見 `scenarios/world.ts`。
 * - setup robber（只有布匹產地的 variable 開局有這個階段）：見 `scenarios/cloth.ts`。
 * - 合法性一律取自 hints（`legalSettlements`、`legalRoads`、`setupShips`）；這裡的海域模型只用來估值。
 * - 決定性：不讀事件，不額外消耗亂數（挑選只經 `turn.pick`）。
 *
 * 登島目標分兩步決定（劇本 bot spec §4.2）：地理候選（`baseSites`）與獎勵分（`islandSites`）分開，所以只排除
 * home 的劇本在 home 還沒投影的設置階段仍有登島目標，只是不含獎勵分。
 *
 * 評分單位與 `setupSpotScore` 相同（加權點數）。`SITE_VALUE_PER_VP`、`SETUP_REACH`、`BONUS_WEIGHT` 仍是未經對局
 * 調校的起點；兩個輪次的分工與 `SHIP_WOOL_PENALTY` 依 #135 的 bench 選定（數字見 PR）。
 */

import { MAIN_ISLAND, type IslandBonusRule } from '@katan/rules';
import { roadDirectionScore } from '../../base/roads.ts';
import { setupSpotScore } from '../../base/setup.ts';
import { isFreeSpot, playerYield, vertexYield, type BoardModel, type RoadSearch } from '../../board.ts';
import { goldPipsAt, resourceWeights, settlementSpotValue } from '../../economy.ts';
import { islandsAt, searchShips } from '../../sea.ts';
import type { BotCommand, BotModule, Scored, TurnContext } from '../types.ts';
import { claimedIslands, MAX_PLAN_SHIPS, unclaimedIslandsAt } from './plan.ts';
import { clothRobberPlacement } from './scenarios/cloth.ts';
import { isTribeScenario, tribeSetupReachValue } from './scenarios/tribe.ts';
import { worldHarborPlacement } from './scenarios/world.ts';
import { moduleHints } from '../view.ts';

/**
 * 開局選位時 1 VP 折成的加權點數（一座聚落 1 VP 約 3 點）。這是開局選位的尺度（與 `setupSpotScore` 同單位）；
 * `bandit.ts` 把計畫分數（VP）換成點數用 `1 / PIP_VALUE` 約 14.3 點／VP，那是強盜與海盜評分的尺度，兩種決策
 * 各用各的，不互換。
 */
export const SITE_VALUE_PER_VP = 3;

/** 一座獎勵島的加分折成開局選位的點數。 */
export function islandVpValue(rule: IslandBonusRule): number {
  return SITE_VALUE_PER_VP * rule.points;
}
/** 每多一艘船的折扣，與 `roadDirectionScore` 對第二步的 0.75 一致。 */
const SHIP_DISCOUNT = 0.75;
/** 開局時，聚落最遠能以幾艘船登島。 */
export const SETUP_REACH = 3;
/** 登島加權相對於聚落評分的比重：只傾向靠海的好點，不壓過產能。 */
const BONUS_WEIGHT = 0.5;
/**
 * 第 2 輪兩座聚落都不產 wool 時的額外扣分。base 的第 2 輪缺 lumber、brick 各扣 3，缺 wool 只扣 1；Seafarers 的船
 * 要 lumber 與 wool，這裡把缺 wool 補到與缺 lumber 相同。SF+CK 的城市評分缺 lumber 扣 2.5、缺 wool 扣 0.5，
 * 同一個值也剛好補齊（目前 SF+CK 不使用，見 `seafarersCitiesKnights/setup.ts`）。
 */
export const SHIP_WOOL_PENALTY = 2;

/** 登島目標上的一個空點與它的價值（加權點數）。 */
export interface IslandSite {
  readonly vertex: number;
  /** 路口碰到的最小島嶼 id；不屬於任何島（翻開的迷霧地）時是 0。 */
  readonly island: number;
  /** 路口碰到的全部島嶼 id（穿越荒漠有同時碰到兩座島的路口）。 */
  readonly islands: readonly number[];
  readonly value: number;
}

/** 需要 `ships` 艘船才到得了的折扣；0 與 1 艘都不打折。 */
export function shipDiscount(ships: number): number {
  return SHIP_DISCOUNT ** Math.max(0, ships - 1);
}

/** 與 `claimed` 無關的部分（地理候選與不含獎勵分的價值）；同一次決策內只算一次。 */
const siteCache = new WeakMap<BoardModel, readonly IslandSite[]>();

/**
 * 地理候選，不看 home：`skip: 'main'` 時只留碰到非主島的空點；`skip: 'home'` 與沒有島嶼獎勵時不依島編號排除
 * （不能蓋的小島由 `economy.siteBlocked` 經 `isFreeSpot` 擋掉）。
 */
function baseSites(model: BoardModel): readonly IslandSite[] {
  const cached = siteCache.get(model);
  if (cached) return cached;
  const weights = resourceWeights(model);
  const mine = playerYield(model, model.selfId, true);
  const skipMain = model.profile.islandBonus?.skip === 'main';
  const sites: IslandSite[] = [];
  for (let vertex = 0; vertex < model.topo.vertices.length; vertex++) {
    if (!isFreeSpot(model, vertex)) continue;
    const islands = islandsAt(model, vertex);
    if (skipMain && !islands.some((island) => island !== MAIN_ISLAND)) continue;
    // 金礦由 `settlementSpotValue` 計價（`economy.ts`，SF-2a）：這裡不再另外加，否則會算兩次。
    const value = settlementSpotValue(model, vertex, weights, mine);
    sites.push({ vertex, island: islands[0] ?? 0, islands, value });
  }
  siteCache.set(model, sites);
  return sites;
}

/**
 * 目前可以蓋聚落的登島目標，路口由小到大。價值＝`settlementSpotValue`（點數、缺少資源加成、金礦各算一次）
 * 加上還沒領過的獎勵島數 × `islandVpValue`（`unclaimedIslandsAt`，與 rules 的 `claimIslands` 一致；home 還沒
 * 投影時為 0）。`claimed` 是自己已領取加分的島（plan.ts 的 `claimedIslands`）。
 */
export function islandSites(model: BoardModel, claimed: ReadonlySet<number>): readonly IslandSite[] {
  const rule = model.profile.islandBonus;
  if (!rule) return baseSites(model);
  const perIsland = islandVpValue(rule);
  return baseSites(model).map((site) => {
    const bonus = unclaimedIslandsAt(model, site.vertex, claimed) * perIsland;
    return bonus === 0 ? site : { ...site, value: site.value + bonus };
  });
}

/**
 * 開局聚落在 `vertex` 時，`site` 算不算要靠船去的目標。New Shores 與 `skip: 'main'` 的劇本靠地理候選就夠了；
 * 其餘劇本（只排除 home 或沒有獎勵）另外排除與 `vertex` 同島的點。
 */
function overseas(model: BoardModel, vertex: number, site: IslandSite): boolean {
  if (model.profile.scenario === 'new-shores' || model.profile.islandBonus?.skip === 'main') return true;
  const own = islandsAt(model, vertex);
  return !site.islands.some((island) => own.includes(island));
}

/** 不屬於任何座位的 id：把自己的棋子「移出」船搜尋的起點，但邊仍然被占用。 */
const DETACHED = '';

/**
 * 只從 `starts` 出發的船搜尋：自己的建築與船都不當起點（建築移除，船改成不屬於任何人，邊仍被占用），
 * 用來估算「如果從這裡出發」能到哪些路口。對手的建築仍會擋路。
 */
export function reachFrom(model: BoardModel, starts: readonly number[], maxDepth: number): RoadSearch {
  const self = model.selfId;
  const { board } = model.view;
  const buildings = board.buildings.map((building, vertex) =>
    starts.includes(vertex) ? { player: self, city: false } : building && building.player !== self ? building : null,
  );
  const roads = board.roads.map((road) => (road && road.player === self ? { ...road, player: DETACHED } : road));
  return searchShips({ ...model, view: { ...model.view, board: { ...board, buildings, roads } } }, self, maxDepth);
}

/**
 * 登島加權（純函式，SF+CK 的組合 setup 會重用）：`vertex` 若是開局聚落，能以 ≤3 艘船登上的目標中，價值
 * （點數、金礦、未領取的獎勵分）乘上距離折扣後最高者，再乘上比重。沒有可登的目標（或不是 Seafarers 盤面）時為 0。
 *
 * New Shores 維持原本的條件（≤ `SETUP_REACH` 艘；主島海岸點可能經一條海邊鄰接小島點）。其他劇本的地理候選
 * 含 `vertex` 附近的點，所以只算至少 1 艘船、不是 `vertex` 鄰點、而且（只排除 home 或沒有獎勵的劇本）不同島的點。
 */
export function islandSetupBonus(turn: TurnContext, vertex: number): number {
  const { model } = turn;
  const sites = islandSites(model, claimedIslands(model));
  if (sites.length === 0) return 0;
  const { distance } = reachFrom(model, [vertex], SETUP_REACH);
  const newShores = model.profile.scenario === 'new-shores';
  let best = 0;
  for (const site of sites) {
    const ships = distance[site.vertex]!;
    if (ships > SETUP_REACH) continue;
    if (!newShores && (ships < 1 || model.neighbors[vertex]!.includes(site.vertex) || !overseas(model, vertex, site))) continue;
    best = Math.max(best, site.value * shipDiscount(ships));
  }
  return best * BONUS_WEIGHT;
}

/** 世外部落的開局禮物接近加權：只看 4 艘船以內可拿到的禮物（溫和微調，不壓過產能）。 */
function tribeSetupBonus(turn: TurnContext, vertex: number): number {
  const { model } = turn;
  if (!isTribeScenario(model)) return 0;
  const { distance } = reachFrom(model, [vertex], MAX_PLAN_SHIPS - 1);
  return tribeSetupReachValue(model, distance, MAX_PLAN_SHIPS, shipDiscount, SITE_VALUE_PER_VP) * BONUS_WEIGHT;
}

/** setup 船的方向分數：這艘船之後最多再接 `SETUP_REACH - 1` 艘，能登上的最佳目標（`overseas`），折扣同路的第二步。 */
export function setupShipScore(turn: TurnContext, edge: number): number {
  const { model, view, ctx } = turn;
  const [a, b] = model.topo.edges[edge]!.vertices;
  // 船靠在剛放的聚落上；另一端才是出海的方向。
  const near = view.board.buildings[a]?.player === ctx.selfId ? a : b;
  const far = near === a ? b : a;
  const sites = islandSites(model, claimedIslands(model));
  const { distance } = reachFrom(model, [far], SETUP_REACH - 1);
  let best = isTribeScenario(model)
    ? tribeSetupReachValue(model, reachFrom(model, [far], MAX_PLAN_SHIPS - 2).distance, MAX_PLAN_SHIPS, shipDiscount, SITE_VALUE_PER_VP, 1)
    : 0;
  for (const site of sites) {
    const ships = 1 + distance[site.vertex]!;
    if (ships <= SETUP_REACH && overseas(model, near, site)) best = Math.max(best, site.value * shipDiscount(ships));
  }
  return best;
}

/** 自己已有的建築加上 `vertex` 這組開局有沒有 wool 的來源；金礦可以換成任何資源，也算。 */
export function openingMakesWool(model: BoardModel, vertex: number): boolean {
  const sources = [vertex];
  model.view.board.buildings.forEach((building, at) => {
    if (building?.player === model.selfId) sources.push(at);
  });
  return sources.some((at) => vertexYield(model, at).wool > 0 || goldPipsAt(model, at) > 0);
}

/**
 * setup building 的分數（純函式，不讀 hints、不消耗亂數）。第 1 輪＝`setupSpotScore`；第 2 輪再加 `islandSetupBonus`
 * （世外部落另加禮物接近加權），組合沒有 wool 時扣 `SHIP_WOOL_PENALTY`。
 */
export function seafarersSetupScore(turn: TurnContext, vertex: number): number {
  const score = setupSpotScore(turn, vertex);
  if (turn.view.turn.setup?.round !== 2) return score;
  return (
    score +
    islandSetupBonus(turn, vertex) +
    tribeSetupBonus(turn, vertex) -
    (openingMakesWool(turn.model, vertex) ? 0 : SHIP_WOOL_PENALTY)
  );
}

export const seafarersSetup: NonNullable<BotModule['setup']> = (turn) => {
  const stage = turn.view.turn.setup?.stage;
  if (stage === 'harbor') return worldHarborPlacement(turn);
  if (stage === 'robber') return clothRobberPlacement(turn);
  if (stage === 'building') {
    const legal = turn.view.hints?.legalSettlements ?? [];
    const vertex = turn.pick(legal.map((item) => ({ item, score: seafarersSetupScore(turn, item) })));
    return vertex === null ? null : { type: 'setup.placeBuilding', vertex };
  }
  if (stage === 'road') {
    // easy 只放路：交給 base（同樣的路向評分與 topK 3）；沒有合法的路時 base 回 null，改走保底放船。
    if (turn.level === 'easy') return undefined;
    const roads = turn.view.hints?.legalRoads ?? [];
    const ships = moduleHints(turn.view.hints, 'seafarers')?.setupShips ?? [];
    // 路在前、船在後：同分時取路。
    const candidates: Scored<BotCommand>[] = [
      ...roads.map((edge) => ({ item: { type: 'setup.placeRoad', edge } as BotCommand, score: roadDirectionScore(turn, edge) })),
      ...ships.map((edge) => ({ item: { type: 'setup.placeShip', edge } as BotCommand, score: setupShipScore(turn, edge) })),
    ];
    return turn.pick(candidates);
  }
  return undefined;
};
