/**
 * 布匹產地（劇本 bot spec §5.5、§4.3、§4.4）。只在 `cloth-for-catan` 生效（SB-D7）。
 *
 * - `siteBlocked`：碰到四座小島（島 2–5）陸地格的路口不能蓋，聚落、沿海與登島計畫都不以它為目標。
 * - 部落計畫 `seafarers.tribe`：沿船路徑連到一個還沒建立關係、而且還有布匹的部落。價值＝期望布匹 ÷ 2。
 *   它和 `siteBlocked` 是一組：少了計畫，擋掉小島之後就沒有任何計畫會朝部落造船。
 * - `answerPending`：移動海盜之後，偷布匹比偷資源划算時送 `cloth.steal`。划不划算由 `stealsCloth` 判斷，
 *   海盜評分（`bandit.ts`）用同一個判斷。
 * - 設置的 `robber` 階段（variable）：把強盜放在最不影響自己首選開局點的 12 號格。
 *
 * 合法性一律取自 hints（`legalShips`、`clothVictims`、`targets['cloth.robber']`），這裡的模型只用來估值。
 * 決定性（P4）：不讀事件；亂數只經 `turn.pick`。
 */

import { CFC_SMALL_ISLANDS, CLOTH_ROBBER_COMMAND, SHIP_COST, type GameView } from '@katan/rules';
import { setupSpotScore } from '../../../base/setup.ts';
import { isFreeSpot, pipsOf, roadPath, type BoardModel } from '../../../board.ts';
import { etaRounds, scaleCost, type Plan } from '../../../economy.ts';
import { islandsAt, searchShips } from '../../../sea.ts';
import type { BotCommand, BotModule, PlanInput, TurnContext } from '../../types.ts';
import { moduleHints, moduleView } from '../../view.ts';
import { EASY_MAX_PLAN_SHIPS, ETA_PER_SHIP, MAX_PLAN_SHIPS, PLANS_KEPT } from '../plan.ts';

/** 連到部落拿布匹的計畫種類。 */
export const CLOTH_TRIBE = 'seafarers.tribe' as const;

/** 每幾枚布匹值 1 分（SF25 p. 14）。 */
export const CLOTH_PER_VP = 2;

/** 剩餘回合數的估計：領先者每差 1 分算幾輪，以及下限。未經對局調校。 */
export const ROUNDS_PER_VP = 2;
export const MIN_ROUNDS_LEFT = 2;

/** 不屬於任何座位的 id：沒有連到自己建築的船仍占著邊，但不當作船路徑的起點。 */
const DETACHED = '';

export function isClothScenario(model: BoardModel): boolean {
  return model.profile.scenario === 'cloth-for-catan';
}

/** 布匹產地的小島不能蓋建築（規則端同一份島編號）；其他劇本一律不擋。 */
export function clothSiteBlocked(model: BoardModel, vertex: number): boolean {
  return isClothScenario(model) && islandsAt(model, vertex).some((island) => CFC_SMALL_ISLANDS.includes(island));
}

/**
 * 貿易關係只認「從自己的建築沿自己的船」的通路（不穿過別人的建築）。被對手建築切斷、接不回自己建築的船
 * 改成不屬於任何人，船路徑就不會從那裡出發。
 */
function tradeNetwork(model: BoardModel): BoardModel {
  const { topo, selfId } = model;
  const { buildings, roads } = model.view.board;
  const ownShip = (edge: number): boolean => !!roads[edge]?.ship && roads[edge]!.player === selfId;
  const connected = new Set<number>();
  const queue = buildings.flatMap((building, vertex) => (building?.player === selfId ? [vertex] : []));
  const seen = new Set(queue);
  for (let head = 0; head < queue.length; head++) {
    for (const edge of topo.vertices[queue[head]!]!.edges) {
      if (!ownShip(edge)) continue;
      connected.add(edge);
      for (const next of topo.edges[edge]!.vertices) {
        const building = buildings[next];
        if (seen.has(next) || (building && building.player !== selfId)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
  }
  if (roads.every((_, edge) => !ownShip(edge) || connected.has(edge))) return model;
  const kept = roads.map((road, edge) => (road && ownShip(edge) && !connected.has(edge) ? { ...road, player: DETACHED } : road));
  return { ...model, view: { ...model.view, board: { ...model.view.board, roads: kept } } };
}

/** 估計還剩幾輪：只看公開分數（領先者離目標多遠）。 */
export function roundsLeft(view: GameView): number {
  const leader = Math.max(...view.players.map((player) => player.publicScore));
  return Math.max(MIN_ROUNDS_LEFT, (view.victoryTarget - leader) * ROUNDS_PER_VP);
}

/**
 * 連上一個部落預期拿到的布匹：建立時部落還有布匹就拿 1 枚，之後擲中它的數字再拿，上限是剩餘布匹由已連上
 * 的人（含自己）平分。`rolls` 是剩下的擲骰次數。
 */
export function expectedCloth(remaining: number, sharers: number, pips: number, rolls: number): number {
  return (remaining > 0 ? 1 : 0) + Math.min(remaining / sharers, (pips / 36) * rolls);
}

/**
 * 部落計畫：船路徑 ≤ 4 艘（easy ≤ 3，而且不超過船的存量）到一個還沒建立關係、還有布匹的部落。成本只有船，
 * 最後一艘造好時就建立關係；自己的布匹是單數時這 1 枚立即湊成 1 分。別人的船占住的邊由船路 BFS 繞開。
 */
export function clothTribePlans({ model, level, base }: PlanInput): Plan[] {
  if (!isClothScenario(model)) return [];
  const { view, selfId } = model;
  const cloth = moduleView(view, 'seafarers')?.cloth;
  if (!cloth) return [];
  const cap = Math.min(level === 'easy' ? EASY_MAX_PLAN_SHIPS : MAX_PLAN_SHIPS, Math.max(0, base.left.ships));
  if (cap === 0) return [];
  const search = searchShips(tradeNetwork(model), selfId, cap);
  const linked = new Set(cloth.links[selfId] ?? []);
  const held = cloth.cloth[selfId] ?? 0;
  const players = view.players.length;
  const rolls = roundsLeft(view) * players;
  const candidates: Plan[] = [];
  cloth.tribes.forEach((tribe, index) => {
    if (tribe.cloth <= 0 || linked.has(index)) return;
    const ships = search.distance[tribe.vertex]!;
    // 0 艘代表已經在通路上（規則端會立即建立關係），沒有下一步可做。
    if (ships === 0 || ships > cap) return;
    const sharers = 1 + Object.values(cloth.links).filter((list) => list.includes(index)).length;
    const value = expectedCloth(tribe.cloth, sharers, pipsOf(tribe.number), rolls) / CLOTH_PER_VP;
    const cost = scaleCost(SHIP_COST, ships);
    const eta = etaRounds(base.hand, cost, base.yield, base.rates, players, base.kinds) + ships * ETA_PER_SHIP;
    candidates.push({
      kind: CLOTH_TRIBE,
      vertex: tribe.vertex,
      roads: [],
      ships: roadPath(search, tribe.vertex),
      cost,
      nextCost: SHIP_COST,
      value,
      eta,
      score: value / (1 + eta),
      immediate: ships === 1 && held % CLOTH_PER_VP === 1,
    });
  });
  candidates.sort((a, b) => b.score - a.score || a.vertex! - b.vertex!);
  return candidates.slice(0, PLANS_KEPT);
}

/**
 * `edge` 上的船是不是某個部落計畫半途的航線：拿掉它之後，到那個部落要多造船。移船（`actions.ts`）不拆這種船；
 * 沒有部落計畫的劇本一律 false。
 */
export function onTribeRoute(model: BoardModel, plans: readonly Plan[], edge: number): boolean {
  const routes = plans.filter((plan) => plan.kind === CLOTH_TRIBE);
  if (routes.length === 0) return false;
  const depth = Math.max(...routes.map((plan) => plan.ships!.length));
  const lifted = searchShips(tradeNetwork(model), model.selfId, depth, { moving: edge });
  return routes.some((plan) => lifted.distance[plan.vertex!]! > plan.ships!.length);
}

/** 部落計畫的下一步：船路徑的第一艘（`legalShips` 已扣存量；費用由骨架先確認）。 */
export function clothPlanStep(turn: TurnContext, plan: Plan): BotCommand | null {
  const edge = plan.ships?.[0];
  const legal = moduleHints(turn.view.hints, 'seafarers')?.legalShips ?? [];
  return edge !== undefined && legal.includes(edge) ? { type: 'build.ship', edge } : null;
}

/**
 * 偷牌時會不會偷 `victim` 的布匹（§4.3）：他有布匹，而且能湊成自己的一對、或拆掉領先者（公開分數最高的
 * 對手）的一對，或候選人都沒有手牌、只剩布匹可偷。`candidates` 是這次偷牌的全部候選人（含沒有布匹的）。
 */
export function stealsCloth(view: GameView, selfId: string, candidates: readonly string[], victim: string): boolean {
  const cloth = moduleView(view, 'seafarers')?.cloth?.cloth ?? {};
  const held = cloth[victim] ?? 0;
  if (held <= 0) return false;
  if ((cloth[selfId] ?? 0) % CLOTH_PER_VP === 1) return true;
  const player = (id: string) => view.players.find((candidate) => candidate.id === id);
  if (candidates.every((id) => (player(id)?.handSize ?? 0) === 0)) return true;
  const leading = Math.max(...view.players.filter((other) => other.id !== selfId).map((other) => other.publicScore));
  return held % CLOTH_PER_VP === 0 && (player(victim)?.publicScore ?? 0) >= leading;
}

/**
 * 海盜的偷牌：`stealsCloth` 成立的人選裡挑一位偷布匹，先拆別人的一對，再看分數與布匹數；沒有這樣的人選時
 * 回 undefined 交給 base 偷資源。
 */
export const clothAnswerPending: NonNullable<BotModule['answerPending']> = (turn, pending) => {
  const { view, model, ctx } = turn;
  if (!isClothScenario(model) || pending.kind !== 'steal' || pending.actor !== ctx.selfId) return undefined;
  // 只有海盜的偷牌會列出 `clothVictims`；強盜偷牌時是空的。
  const victims = moduleHints(view.hints, 'seafarers')?.clothVictims ?? [];
  const cloth = moduleView(view, 'seafarers')?.cloth?.cloth ?? {};
  const scored = victims.flatMap((id) => {
    if (!stealsCloth(view, ctx.selfId, pending.candidates, id)) return [];
    const score = view.players.find((player) => player.id === id)?.publicScore ?? 0;
    const held = cloth[id] ?? 0;
    const breaks = held % CLOTH_PER_VP === 0;
    return [{ item: id, score: (breaks ? 10_000 : 0) + score * 100 + held }];
  });
  const victim = turn.pick(scored);
  return victim === null ? undefined : { type: 'cloth.steal', victim };
};

/**
 * variable 設置的選強盜：這時盤面上沒有建築。候選格 h 的分數＝強盜放在 h 時，所有可蓋的開局點中最高的
 * `setupSpotScore`；分數高的格代表自己的首選開局點受影響最小。同分取 hex 較小者（easy 由 `turn.pick` 挑）。
 */
export function clothRobberPlacement(turn: TurnContext): BotCommand | undefined {
  const { view, model } = turn;
  const targets = moduleHints(view.hints, 'seafarers')?.targets?.[CLOTH_ROBBER_COMMAND] ?? [];
  const open = model.topo.vertices.map((_, vertex) => vertex).filter((vertex) => isFreeSpot(model, vertex));
  const hex = turn.pick(
    [...targets]
      .sort((a, b) => a - b)
      .map((item) => ({ item, score: Math.max(...open.map((vertex) => setupSpotScore(turn, vertex, item))) })),
  );
  return hex === null ? undefined : { type: CLOTH_ROBBER_COMMAND, hex };
}
