/**
 * 靠道路到得了的島嶼獎勵（劇本 bot spec §5.2，穿越荒漠）。
 *
 * 穿越荒漠被沙漠隔開的那塊外地和主島陸地相連，修路就能到。base 的聚落計畫不計島嶼加分，值寫死在
 * `economy.ts`；`scoreExtras` 只能新增模組計畫、`rescore` 不能新增候選，所以另開一個計畫
 * `seafarers.bonusRoadSettlement`。靠船才到得了的外地仍走島嶼聚落計畫（`plan.ts`）；現在就能蓋的聚落由
 * `actions.ts` 的 `islandSettlements` 加分，這裡不另用 `rescore`。
 *
 * 只在穿越荒漠產生（SB-D7）：它和 New Shores 的 `islandBonus` 相同，只能依 `profile.scenario` 分流。
 *
 * 決定性（P4）：不讀事件、不消耗亂數；候選依分數由高到低排序，同分取路口編號較小者，路徑沿用 base 的道路 BFS。
 */

import { COSTS } from '@katan/rules';
import { isFreeSpot, playerYield, roadPath } from '../../../board.ts';
import { addCosts, etaRounds, PIP_VALUE, scaleCost, settlementSpotValue, type Plan } from '../../../economy.ts';
import type { PlanInput } from '../../types.ts';
import { claimedIslands, ETA_PER_ROAD, islandBonusVp, PLANS_KEPT } from '../plan.ts';

/** 修路拿島嶼加分的計畫種類。 */
export const BONUS_ROAD_SETTLEMENT = 'seafarers.bonusRoadSettlement' as const;

/**
 * 沿 base 的道路 BFS（≤ `MAX_PLAN_ROADS` 條）到一個還有獎勵分可領的空點。價值＝base 的聚落值（依道路數打折）
 * 加上 `islandBonus.points` × 未領的獎勵島數（每位玩家各領一次，不會被搶走，所以不打折）；成本、`nextCost`
 * 與 eta 和 base 的聚落計畫相同。
 */
export function bonusRoadSettlementPlans({ model, base }: PlanInput): Plan[] {
  if (model.profile.scenario !== 'through-the-desert') return [];
  // `legalSettlements` 不扣聚落存量（N2），自己檢查。
  if (base.left.settlements <= 0) return [];
  const { view, selfId } = model;
  const legalNow = new Set(view.hints?.legalSettlements ?? []);
  const claimed = claimedIslands(model);
  const longTerm = playerYield(model, selfId, true);
  const players = view.players.length;
  const candidates: Plan[] = [];
  for (let vertex = 0; vertex < model.topo.vertices.length; vertex++) {
    const distance = base.search.distance[vertex]!;
    if (distance === Infinity || !isFreeSpot(model, vertex)) continue;
    if (distance === 0 && !legalNow.has(vertex)) continue;
    const bonus = islandBonusVp(model, vertex, claimed);
    if (bonus === 0) continue;
    const roads = distance === 0 ? [] : roadPath(base.search, vertex);
    if (roads.length > base.left.roads) continue;
    const settlement = (1 + PIP_VALUE * settlementSpotValue(model, vertex, base.weights, longTerm)) * 0.9 ** roads.length;
    const value = settlement + bonus;
    const cost = addCosts(COSTS.settlement, scaleCost(COSTS.road, roads.length));
    const eta = etaRounds(base.hand, cost, base.yield, base.rates, players, base.kinds) + roads.length * ETA_PER_ROAD;
    candidates.push({
      kind: BONUS_ROAD_SETTLEMENT,
      vertex,
      roads,
      ships: [],
      cost,
      nextCost: roads.length > 0 ? COSTS.road : COSTS.settlement,
      value,
      eta,
      score: value / (1 + eta),
      immediate: roads.length === 0,
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.vertex! - b.vertex!);
  return candidates.slice(0, PLANS_KEPT);
}
