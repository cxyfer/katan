/**
 * 新世界（劇本 bot spec §5.8，切片 SB2）：設置的 `harbor` 階段把抽到的港口（投影的 `world.drawn`）放到哪一條邊。
 * 起始村落沒有專屬策略，沿用 `setup.ts` 的 `seafarersSetupScore`。
 *
 * - 這時還沒有任何村落，港口是共用的：只看盤面價值，不替自己留好港口；第一版不讀港口池的組成。
 * - 合法的邊只讀 hints（`targets['world.harbor']`，只投影給輪到的玩家）。
 * - 分數＝邊兩端路口的點值（加權點數）相加；抽到 2:1 港口時，再加上兩端路口碰到的格（每格只算一次）裡同一種
 *   資源的點數。3:1 港口對每條邊都一樣，不另外加分。
 * - standard 取最高分（同分取 hints 中較前的邊），easy 由 `turn.pick` 的 topK 3 挑選。
 */

import { WORLD_HARBOR_COMMAND, type HarborType } from '@katan/rules';
import { vertexYield, type BoardModel } from '../../../board.ts';
import { resourceWeights, weightedPips } from '../../../economy.ts';
import type { BotCommand, TurnContext } from '../../types.ts';
import { moduleHints, moduleView } from '../../view.ts';

/** 2:1 港口附近同種資源的點數折成分數的比重。 */
const HARBOR_MATCH_WEIGHT = 1;

/** 兩端路口碰到的格裡，這種港口能交換的資源點數合計；3:1 港口為 0。 */
function matchingPips(model: BoardModel, vertices: readonly number[], harbor: HarborType): number {
  if (harbor === 'generic') return 0;
  const hexes = new Set(vertices.flatMap((vertex) => model.topo.vertices[vertex]!.hexes));
  let pips = 0;
  for (const hex of hexes) if (model.hexResource[hex] === harbor) pips += model.hexPips[hex]!;
  return pips;
}

/** 沒有抽到的港口或沒有合法的邊時回 null，改走保底。 */
export function worldHarborPlacement(turn: TurnContext): BotCommand | null {
  const { model, view } = turn;
  const drawn = moduleView(view, 'seafarers')?.world?.drawn;
  if (!drawn) return null;
  const weights = resourceWeights(model);
  const edges = moduleHints(view.hints, 'seafarers')?.targets?.[WORLD_HARBOR_COMMAND] ?? [];
  return turn.pick(
    edges.map((edge) => {
      const { vertices } = model.topo.edges[edge]!;
      const spots = vertices.reduce((sum, vertex) => sum + weightedPips(vertexYield(model, vertex), weights), 0);
      return {
        item: { type: WORLD_HARBOR_COMMAND, edge } as BotCommand,
        score: spots + HARBOR_MATCH_WEIGHT * matchingPips(model, vertices, drawn),
      };
    }),
  );
}
