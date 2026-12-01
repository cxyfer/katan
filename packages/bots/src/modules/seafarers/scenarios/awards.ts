/** 劇本策略共用的最長道路推算：只用公開投影，與 rules 的 `recomputeAwards` 同一套易手規則。 */

import { BASE_AWARD_RULES, type GameView } from '@katan/rules';

/** 最長道路的分數，與 rules 的 `scoreOf` 預設值相同。 */
export const LONGEST_ROAD_VP = 2;

/**
 * 各玩家的路線長度變成 `lengthOf` 之後的最長道路持有者：不足 5 段不能持有；持有者仍有資格時要嚴格超過才易手
 * （取座位序第一個超過的人）；否則取最長者，同長取座位最前。
 */
export function longestRoadAfter(view: GameView, lengthOf: (playerId: string, current: number) => number): string | null {
  const candidates = view.players
    .map(({ id, seat, longestRoadLength }) => ({ id, seat, length: lengthOf(id, longestRoadLength) }))
    .filter((player) => player.length >= BASE_AWARD_RULES.minLongestRoad);
  const holder = candidates.find((player) => player.id === view.awards.longestRoad);
  if (holder) return (candidates.find((player) => player.length > holder.length) ?? holder).id;
  return candidates.sort((a, b) => b.length - a.length || a.seat - b.seat)[0]?.id ?? null;
}
