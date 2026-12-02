/**
 * 四島群島的 bot（劇本 bot spec §5.1、§7，切片 SB1）：B-GAME、B-POLICY-SEA 與 Q2。
 *
 * - B-GAME 與 B-POLICY-SEA：見 `sf-scenario-game.ts`；結束原因只有達到目標分。
 * - Q2（profile 合計，只在 `BOTS_SEEDS=10`、即 5 個劇本種子時斷言；其他時候只印計數）：≥ 60% 的局有人拿到
 *   `island.bonus`；easy 與 standard 座位各自至少付費造過一艘船。
 */

import { describe, expect, it } from 'vitest';
import { requireProfile } from '@katan/rules';
import { SCENARIO_RELEASE_SEED_COUNT, seedsFor } from './harness.ts';
import { islandCounts, scenarioBGame, scenarioGameCount, type IslandCounts } from './sf-scenario-game.ts';

const PROFILE = 'sf-four-islands-2025';

/** Q2 的初值（spec §7.2）。 */
const BONUS_GAME_RATIO = 0.6;

describe('The Four Islands B-GAME', () => {
  const games = scenarioBGame(PROFILE, [undefined]);
  const release = seedsFor(requireProfile(PROFILE)).length === SCENARIO_RELEASE_SEED_COUNT;
  let counts: IslandCounts | null = null;

  it('prints the Q2 counts', () => {
    expect(games).toHaveLength(scenarioGameCount(PROFILE));
    counts = islandCounts(PROFILE, games);
  });

  it.skipIf(!release)('meets the Q2 thresholds across the profile', () => {
    expect(counts!.games).toBe(scenarioGameCount(PROFILE));
    expect(counts!.bonusGames / counts!.games, `island bonus games ${counts!.bonusGames}/${counts!.games}`).toBeGreaterThanOrEqual(
      BONUS_GAME_RATIO,
    );
    expect(counts!.standardPaidShips, 'standard paid ships').toBeGreaterThan(0);
    expect(counts!.easyPaidShips, 'easy paid ships').toBeGreaterThan(0);
  });
});
