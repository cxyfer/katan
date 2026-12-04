/**
 * E&P 的海盜 frame（計畫 §4.3、§4.4、§6.4 I9；E3）：只有 `responders[0]` 作答。
 *
 * - place：在 `H.pirateTargets` 內替每個海格評分：貼著對手船的邊（以對手的領先分加權，可偷才算足額、載貨的船被擋路再加分）、
 *   對手 harbour 的角，扣掉會嚇跑自己魚的魚場；easy 從前 3 名挑。
 * - rob：與 base 的 `stealVictim` 相同的評分（手牌張數優先，其次公開分數）。
 *   `stealVictim` 在 heuristic.ts 內沒有匯出，骨架檔不改，所以這裡重寫同一個公式。
 */

import { EP_PIRATE_FRAME, type EpCargo } from '@katan/rules';
import type { BotCommand, BotModule, Scored, TurnContext } from '../types.ts';
import type { EpGeometry } from './geometry.ts';
import { trackOpen } from './missions/tracks.ts';
import { geometryOf } from './plans.ts';
import { epHints, epPlayer } from './view.ts';

/** 靠近目標格但不貼邊的對手船：之後路過要付過路費。 */
const NEAR_WEIGHT = 0.25;
/** 靠近目標格的對手載貨任務船：過路費或繞道封鎖的額外係數。 */
const NEAR_CARGO_WEIGHT = 0.45;
/** 各任務貨物被海盜攔截或逼付過路費的封鎖權重。 */
const CARGO_BLOCK_VALUE: Readonly<Record<EpCargo, number>> = {
  settler: 0.9,
  fish: 0.8,
  spice: 0.65,
  crew: 0.5,
};
/** 對手沒有金幣時，在載貨船附近放海盜會直接堵死航路。 */
const STUCK_MULTIPLIER = 1.25;
const HARBOR_WEIGHT = 0.3;
/** 自己的船靠近有魚的淺灘：放海盜會嚇走自己要裝的魚。 */
const SHOAL_PENALTY = 1;
/** 離自己的船都遠的魚：嚇走只是回供應，輕微扣分。 */
const SHOAL_IDLE = 0.25;
/** 對手的船靠近有魚的淺灘：嚇走他要裝的魚。 */
const SCARE_BONUS = 0.75;
/** 封鎖緊鄰有魚淺灘或香料農場的海域航道。 */
const SHOAL_ROUTE_BONUS = 0.35;
const SPICE_ROUTE_BONUS = 0.3;
const SPICE_NEAR_BONUS = 0.25;

/** 船在這個格子的邊上，或再走一條邊就到（約 2 步內）。 */
function nearHex(g: EpGeometry, edge: number, hex: number): boolean {
  const { vertices, hexes } = g.topo.edges[edge]!;
  return hexes.includes(hex) || vertices.some((vertex) => g.topo.vertices[vertex]!.edges.some((next) => g.topo.edges[next]!.hexes.includes(hex)));
}

/** 船上任務貨物的封鎖價值。 */
function cargoBlockScore(cargo: readonly EpCargo[]): number {
  return cargo.reduce((sum, piece) => sum + CARGO_BLOCK_VALUE[piece], 0);
}

/** 目標格 `hex` 的分數（純函式）。 */
export function pirateHexScore(turn: TurnContext, g: EpGeometry, hex: number): number {
  const me = turn.ctx.selfId;
  const mine = turn.me.publicScore;
  const corners = new Set<number>();
  g.topo.vertices.forEach((vertex, index) => {
    if (vertex.hexes.includes(hex)) corners.add(index);
  });
  const weightOf = (id: string): number => 1 + 0.5 * Math.max(0, (turn.view.players.find((p) => p.id === id)?.publicScore ?? 0) - mine);
  let score = 0;
  for (const ship of g.ep.ships) {
    if (ship.player === me) continue;
    const edge = g.topo.edges[ship.edge]!;
    const weight = weightOf(ship.player);
    const cargoBonus = cargoBlockScore(ship.cargo);
    const rivalGold = epPlayer(g.ep, ship.player)?.gold ?? 0;
    const stuck = cargoBonus > 0 && rivalGold === 0 ? STUCK_MULTIPLIER : 1;
    if (edge.hexes.includes(hex)) {
      const victim = turn.view.players.find((p) => p.id === ship.player);
      const robbable = (victim?.handSize ?? 0) > 0 || rivalGold > 0;
      score += weight * ((robbable ? 1 : 0.2) + cargoBonus * stuck);
    } else if (edge.vertices.some((vertex) => corners.has(vertex))) {
      score += weight * (NEAR_WEIGHT + NEAR_CARGO_WEIGHT * cargoBonus * stuck);
    }
  }
  for (const harbor of g.ep.harbors) if (harbor.player !== me && corners.has(harbor.vertex)) score += HARBOR_WEIGHT * weightOf(harbor.player);
  const site = g.ep.sites.find((entry) => entry.hex === hex);
  if (site?.kind === 'shoal' && site.fish) {
    const rivalWeights = g.ep.ships
      .filter((ship) => ship.player !== me && !ship.cargo.includes('fish') && nearHex(g, ship.edge, hex))
      .map((ship) => weightOf(ship.player));
    const ownNear = g.ep.ships.some((ship) => ship.player === me && !ship.cargo.includes('fish') && nearHex(g, ship.edge, hex));
    const scare = rivalWeights.length > 0 ? SCARE_BONUS * Math.max(...rivalWeights) : 0;
    score += scare - (ownNear ? SHOAL_PENALTY : SHOAL_IDLE);
  }
  // 封鎖與目標海格相鄰的淺灘或香料農場航線（對手仍在推進該軌道且尚未完成該點）。
  const adjacentSites = g.ep.sites.filter((entry) => entry.hex !== hex && g.topo.vertices.some((v, idx) => corners.has(idx) && v.hexes.includes(entry.hex)));
  for (const adj of adjacentSites) {
    if (adj.kind === 'shoal' && adj.fish) {
      const rivalWeights = g.ep.ships
        .filter((ship) => ship.player !== me && !ship.cargo.includes('fish') && nearHex(g, ship.edge, adj.hex))
        .map((ship) => weightOf(ship.player));
      if (rivalWeights.length > 0) score += SHOAL_ROUTE_BONUS * Math.max(...rivalWeights);
    } else if (adj.kind === 'spice') {
      let bestSpice = 0;
      for (const player of turn.view.players) {
        if (player.id === me || !trackOpen(g.ep, player.id, 'spices')) continue;
        if (adj.crews.includes(player.id) && !adj.sacks.includes(player.id)) continue;
        const w = weightOf(player.id);
        const shipNear = g.ep.ships.some((ship) => ship.player === player.id && (nearHex(g, ship.edge, adj.hex) || nearHex(g, ship.edge, hex)));
        bestSpice = Math.max(bestSpice, w * (SPICE_ROUTE_BONUS + (shipNear ? SPICE_NEAR_BONUS : 0)));
      }
      score += bestSpice;
    }
  }
  return score;
}

function robScore(turn: TurnContext, id: string): number {
  const player = turn.view.players.find((candidate) => candidate.id === id);
  return (player?.handSize ?? 0) * 10 + (player?.publicScore ?? 0);
}

export const epAnswerFrame = (
  turn: TurnContext,
  frame: Parameters<NonNullable<BotModule['answerFrame']>>[1],
): BotCommand | null | undefined => {
  if (frame.kind !== EP_PIRATE_FRAME) return undefined;
  if (!('responders' in frame) || frame.responders[0] !== turn.ctx.selfId) return null;
  const hints = epHints(turn.view.hints);
  const stage = (frame.data as { stage?: string } | undefined)?.stage;
  if (stage === 'place') {
    const g = geometryOf(turn);
    const scored: Scored<number>[] = (hints?.pirateTargets ?? []).map((hex) => ({ item: hex, score: g ? pirateHexScore(turn, g, hex) : 0 }));
    const hex = turn.pick(scored);
    return hex === null ? null : { type: 'ep.placePirate', hex };
  }
  if (stage === 'rob') {
    const victim = turn.pick((hints?.robCandidates ?? []).map((item) => ({ item, score: robScore(turn, item) })));
    return victim === null ? null : { type: 'ep.robPlayer', victim };
  }
  return null;
};
