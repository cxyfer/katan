/**
 * SF／SF+CK 的 golden replay（劇本 bot spec §4.2、SB-D7）：逐局重跑 `golden/sf-v046.json`，比對步數、seq、勝者、
 * 結束原因與決策序列雜湊。劇本 bot 的切片不得改變 New Shores 與 SF+CK 的任何一個決策。
 *
 * 對局定義在 `golden/sf-games.ts`；錄製方式見 `golden/record-sf.ts` 的檔頭。
 */

import { describe, expect, it } from 'vitest';
import { GAME_TIMEOUT, goldenMismatches } from './harness.ts';
import { playSfGolden, SF_GOLDEN_GAMES, sfGoldenProblems, type SfGoldenRecord } from './golden/sf-games.ts';
import sfV046 from './golden/sf-v046.json';

declare const console: { log(text: string): void };
declare const performance: { now(): number };

const fixture = sfV046 as unknown as readonly SfGoldenRecord[];

/** 要比對的 profile 與人數；明列字面值，範圍被改小時這裡會失敗。 */
const CELLS: readonly (readonly [string, number])[] = [
  ['sf-new-shores-2025', 3],
  ['sf-new-shores-2025', 4],
  ['sf-new-shores-paired-2025', 5],
  ['sf-new-shores-paired-2025', 6],
  ['sf-ck-new-shores-2025', 3],
  ['sf-ck-new-shores-2025', 4],
  ['sf-ck-new-shores-paired-2025', 5],
  ['sf-ck-new-shores-paired-2025', 6],
];

describe('golden replay: Seafarers v0.4.6', () => {
  it('has fixture records for seeds 1–6 and one fallback-seat game of every profile and player count', () => {
    const expected = CELLS.flatMap(([profileId, players]) =>
      [...[1, 2, 3, 4, 5, 6].map((seed) => `seed${seed}`), 'seed1/fallback'].map((suffix) => `${profileId}/${players}p/${suffix}`),
    );
    expect(SF_GOLDEN_GAMES.map((game) => game.id)).toEqual(expected);
    // fixture 的對局設定也要和定義逐欄相同。
    expect(
      fixture.map(({ id, profileId, players, seed, setupMode, levels, fallbackSeat }) => ({
        id,
        profileId,
        players,
        seed,
        setupMode,
        levels,
        ...(fallbackSeat === undefined ? {} : { fallbackSeat }),
      })),
    ).toEqual(SF_GOLDEN_GAMES);
    // 保底席固定在 seat 1。
    expect(SF_GOLDEN_GAMES.filter((game) => game.fallbackSeat !== undefined).map((game) => game.fallbackSeat)).toEqual(CELLS.map(() => 1));
  });

  // 依 profile 與人數拆成多個 it，每個都有自己的 timeout。
  for (const [profileId, players] of CELLS) {
    it(
      `replays ${profileId} ${players} players command for command`,
      () => {
        const problems: string[] = [];
        for (const game of SF_GOLDEN_GAMES.filter((entry) => entry.profileId === profileId && entry.players === players)) {
          const started = performance.now();
          const { run, record } = playSfGolden(game);
          console.log(`${game.id}: ${run.steps} steps, ${((performance.now() - started) / 1000).toFixed(2)} s`);
          problems.push(...sfGoldenProblems(game.id, run), ...goldenMismatches(game.id, run, record.hash, fixture));
        }
        expect(problems).toEqual([]);
      },
      GAME_TIMEOUT,
    );
  }
});
