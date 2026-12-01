/** base 的初始放置評分。 */

import { RESOURCES, type Resource } from '@katan/rules';
import { playerYield, vertexYield } from '../board.ts';
import { resourceWeights, weightedPips } from '../economy.ts';
import type { TurnContext } from '../modules/types.ts';

/** `blockedHex` 是假設放著強盜的格，它不計產能（布匹產地選強盜時比較用）；省略時不扣任何格。 */
export function setupSpotScore(turn: TurnContext, vertex: number, blockedHex: number | null = null): number {
  const { model, ctx, view } = turn;
  const weights = resourceWeights(model);
  const mine = playerYield(model, ctx.selfId, true);
  const spot = vertexYield(model, vertex, blockedHex);
  let score = weightedPips(spot, weights);
  for (const resource of RESOURCES) {
    if (spot[resource] > 0 && mine[resource] === 0) score += 2;
  }
  const harbor = model.harborAt[vertex];
  if (harbor === 'generic') score += 1;
  else if (harbor) score += mine[harbor as Resource] + spot[harbor as Resource] >= 5 ? 2.5 : 0.5;
  if (view.turn.setup?.round === 2) {
    // 第二座聚落要讓開局能鋪路、能蓋聚落。
    const combined = { ...mine };
    for (const resource of RESOURCES) combined[resource] += spot[resource];
    if (combined.lumber === 0) score -= 3;
    if (combined.brick === 0) score -= 3;
    if (combined.grain === 0) score -= 1.5;
    if (combined.wool === 0) score -= 1;
    if (combined.ore === 0) score -= 1;
  }
  // 立即給起始資源的聚落：一般是第二座；布匹產地是第三座（第二、三座都屬於第 2 輪）。
  const grants =
    model.profile.scenario === 'cloth-for-catan' ? view.turn.setup?.third === true : view.turn.setup?.round === 2;
  if (grants) {
    for (const hex of model.topo.vertices[vertex]!.hexes) if (model.hexResource[hex]) score += 0.3;
  }
  return score;
}
