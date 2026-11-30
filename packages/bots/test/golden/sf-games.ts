/**
 * SF／SF+CK golden 的對局定義與執行（劇本 bot spec §4.2）。錄製（`record-sf.ts`）與比對
 * （`../sf-golden.test.ts`）共用，兩邊跑的是同一批局。
 *
 * 和 base 的 `driver.ts` 不同，這裡直接用 harness 的 `runBotGame`：投影帶完整事件歷史（server 傳整局歷史，
 * 同回合事件會改變銀行交易的選擇），雜湊用 `createDecisionHasher`。範圍固定，不受 `BOTS_SEEDS` 影響：
 * 4 個 profile 的每個人數、`mixedLevels` 座位、種子 1–2 的完整對局；開局模式取 harness 預設
 * （`defaultSetupMode`：profile 允許 `variable` 時用它，否則第一個模式），並寫進 fixture。
 */

import { requireProfile, type SetupMode } from '@katan/rules';
import { createBotPolicy } from '../../src/policy.ts';
import type { BotLevel } from '../../src/types.ts';
import { botSeats, createDecisionHasher, defaultSetupMode, mixedLevels, runBotGame, type RunResult } from '../harness.ts';

export const SF_GOLDEN_SEEDS: readonly number[] = [1, 2];

const ENTRIES: readonly { readonly profileId: string; readonly players: readonly number[] }[] = [
  { profileId: 'sf-new-shores-2025', players: [3, 4] },
  { profileId: 'sf-new-shores-paired-2025', players: [5, 6] },
  { profileId: 'sf-ck-new-shores-2025', players: [3, 4] },
  { profileId: 'sf-ck-new-shores-paired-2025', players: [5, 6] },
];

export interface SfGoldenGame {
  readonly id: string;
  readonly profileId: string;
  readonly players: number;
  readonly seed: number;
  readonly setupMode: SetupMode;
  readonly levels: readonly BotLevel[];
}

export const SF_GOLDEN_GAMES: readonly SfGoldenGame[] = ENTRIES.flatMap(({ profileId, players }) =>
  players.flatMap((count) =>
    SF_GOLDEN_SEEDS.map((seed): SfGoldenGame => ({
      id: `${profileId}/${count}p/seed${seed}`,
      profileId,
      players: count,
      seed,
      setupMode: defaultSetupMode(requireProfile(profileId)),
      levels: mixedLevels(count, seed),
    })),
  ),
);

/** 寫進 fixture 的欄位。 */
export interface SfGoldenRecord extends SfGoldenGame {
  /** 被規則引擎接受的決策數。 */
  readonly steps: number;
  readonly seq: number;
  readonly winner: string | null;
  readonly reason: string | null;
  /** 全部決策的累計雜湊。 */
  readonly hash: string;
}

export function playSfGolden(game: SfGoldenGame): { run: RunResult; record: SfGoldenRecord } {
  const hasher = createDecisionHasher();
  const run = runBotGame({
    seats: botSeats(game.levels, (level) => createBotPolicy(level)),
    seed: game.seed,
    profileId: game.profileId,
    setupMode: game.setupMode,
    onDecision: hasher.onDecision,
  });
  return {
    run,
    record: {
      ...game,
      steps: run.steps,
      seq: run.state.seq,
      winner: run.state.result?.playerId ?? null,
      reason: run.state.result?.reason ?? null,
      hash: hasher.digest(),
    },
  };
}

/** 這一局能不能當基準（或通過比對）：拒絕、卡死、看門狗、保底代打或沒有終局都不行。 */
export function sfGoldenProblems(id: string, run: RunResult): string[] {
  const problems: string[] = [];
  if (run.failure) problems.push(`${id}: rejected ${JSON.stringify(run.failure)}`);
  if (run.stuck) problems.push(`${id}: stuck at seq ${run.stuck.seq}`);
  if (run.watchdog) problems.push(`${id}: watchdog tripped after ${run.watchdog.rolls} rolls`);
  if (run.idleFallbacks.length > 0) problems.push(`${id}: ${run.idleFallbacks.length} idle fallbacks`);
  if (!run.state.result) problems.push(`${id}: no result after ${run.steps} steps`);
  return problems;
}
