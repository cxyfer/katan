/**
 * Seafarers 八個劇本的保底混座（劇本 bot spec §7.1、切片計畫 SB0b）。
 *
 * - 每個 profile 一局：3 人、`fixed`（新世界只有 `variable`），座位 `[standard, fallback, easy]`，800 步內
 *   0 拒絕、不卡死。布匹產地另跑一局 `variable`；布匹產地 `variable` 與新世界各加一局保底坐 seat 0（起始玩家
 *   要選強盜、放第一個港口）。
 * - 世外部落另跑一局全保底座位：保底座位自己擲出的 7，要由它送出合法的 `pending.moveRobber`。
 * - 只斷言合法與不卡死，不要求終局：保底永遠不得分，海盜巢穴與喀坦奇觀在策略切片之前也打不完，所以
 *   每一局都關掉看門狗。
 * - 涵蓋 profile：'sf-four-islands-2025'、'sf-through-the-desert-2025'、'sf-fog-islands-2025'、
 *   'sf-forgotten-tribe-2025'、'sf-cloth-for-catan-2025'、'sf-pirate-islands-2025'、
 *   'sf-wonders-of-catan-2025'、'sf-new-world-2025'。
 */

import { describe, expect, it } from 'vitest';
import type { SetupMode } from '@katan/rules';
import { fallbackPolicy } from '../src/fallback.ts';
import { createBotPolicy } from '../src/policy.ts';
import type { BotLevel } from '../src/types.ts';
import { GAME_TIMEOUT, runBotGame, type BotSeat, type RunResult, type StepInfo } from './harness.ts';
import { seafarersKit } from './modules/seafarers.ts';

const STEPS = 800;
const SEED = 1;

type Role = BotLevel | 'fallback';

const MIXED: readonly Role[] = ['standard', 'fallback', 'easy'];
const FALLBACK_FIRST: readonly Role[] = ['fallback', 'standard', 'easy'];
const ALL_FALLBACK: readonly Role[] = ['fallback', 'fallback', 'fallback'];

const CASES: readonly (readonly [string, SetupMode, readonly Role[]])[] = [
  ['sf-four-islands-2025', 'fixed', MIXED],
  ['sf-through-the-desert-2025', 'fixed', MIXED],
  ['sf-fog-islands-2025', 'fixed', MIXED],
  ['sf-forgotten-tribe-2025', 'fixed', MIXED],
  ['sf-cloth-for-catan-2025', 'fixed', MIXED],
  ['sf-cloth-for-catan-2025', 'variable', MIXED],
  ['sf-cloth-for-catan-2025', 'variable', FALLBACK_FIRST],
  ['sf-pirate-islands-2025', 'fixed', MIXED],
  ['sf-wonders-of-catan-2025', 'fixed', MIXED],
  ['sf-new-world-2025', 'variable', MIXED],
  ['sf-new-world-2025', 'variable', FALLBACK_FIRST],
];

function seatsOf(roles: readonly Role[]): BotSeat[] {
  return roles.map((role, index) => {
    const level: BotLevel = role === 'fallback' ? 'standard' : role;
    return { id: `bot${index + 1}`, level, policy: role === 'fallback' ? fallbackPolicy : createBotPolicy(level) };
  });
}

function play(profileId: string, setupMode: SetupMode, roles: readonly Role[], onStep?: (step: StepInfo) => void): RunResult {
  return runBotGame({
    seats: seatsOf(roles),
    seed: SEED,
    profileId,
    setupMode,
    maxSteps: STEPS,
    watchdogRolls: null,
    kits: [seafarersKit],
    ...(onStep ? { onStep } : {}),
  });
}

function expectHealthy(run: RunResult, label: string): void {
  expect(run.failure, `${label}: rejected ${JSON.stringify(run.failure)}`).toBeNull();
  expect(run.stuck, `${label}: stuck at step ${run.steps}`).toBeNull();
  expect(run.stalled, `${label}: stalled`).toBe(false);
  if (!run.state.result) expect(run.steps, `${label}: stopped before the step limit`).toBe(STEPS);
  expect(run.conservation, `${label}: conservation`).toEqual([]);
}

describe('Seafarers scenario fallback seating', () => {
  for (const [profileId, setupMode, roles] of CASES) {
    const label = `${profileId} ${setupMode} [${roles.join(', ')}]`;
    it(
      `only issues accepted commands and never stalls (${label})`,
      () => {
        expectHealthy(play(profileId, setupMode, roles), label);
      },
      GAME_TIMEOUT,
    );
  }

  // 混座局裡由策略座位擲出的 7 量不到保底（7 的移動義務屬於當前行動者），所以另跑全保底座位。
  it(
    'lets a fallback seat move the robber legally after its own seven (forgotten tribe, all fallback seats)',
    () => {
      const moves: StepInfo[] = [];
      const run = play('sf-forgotten-tribe-2025', 'fixed', ALL_FALLBACK, (step) => {
        if (step.command.type === 'pending.moveRobber') moves.push(step);
      });
      expectHealthy(run, 'forgotten tribe all fallback');
      expect(moves.length).toBeGreaterThan(0);
      for (const step of moves) expect(step.actor).toBe(step.before.players[step.before.turn.seat]!.id);
    },
    GAME_TIMEOUT,
  );
});
