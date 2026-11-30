/**
 * Seafarers 劇本的 fuzz（劇本 bot spec §7.1、切片計畫 SB0b）：每個新的 frame 與設置階段各 20 個擾動狀態，
 * 保底、standard、easy 各跑一次。回傳的指令要被接受；回 null 時必須確實不欠動作；其他座位也一樣。
 *
 * 涵蓋 profile：'sf-fog-islands-2025'、'sf-forgotten-tribe-2025'、'sf-cloth-for-catan-2025'、
 * 'sf-pirate-islands-2025'、'sf-new-world-2025'。喀坦奇觀沒有新的 frame；四島群島與穿越荒漠沒有劇本指令。
 */

import { describe, expect, it } from 'vitest';
import { seededRng, type GameState, type Rng, type SetupMode } from '@katan/rules';
import { GAME_TIMEOUT, cloneState, newBotGame } from './harness.ts';
import {
  actionStates,
  afterPlacements,
  decideAndApply,
  owingSeat,
  SCENARIO_POLICIES,
  shuffleHands,
  stageClothSteal,
  stageFog,
  stageHarbor,
  stageMoveRobber,
  stagePirateGift,
  stageSevenSteal,
} from './sf-scenario-states.ts';

const VARIANTS = 20;

/** 取樣狀態輪流擾動手牌後注入 frame，直到湊滿 `VARIANTS` 個。 */
function staged(
  profileId: string,
  setupMode: SetupMode,
  stage: (state: GameState, rng: Rng, index: number) => boolean,
): GameState[] {
  const samples = actionStates(profileId, setupMode, 60);
  const rng = seededRng(7);
  const out: GameState[] = [];
  for (let attempt = 0; out.length < VARIANTS && attempt < samples.length * 4; attempt++) {
    const state = cloneState(samples[attempt % samples.length]!);
    state.offers = [];
    shuffleHands(state, rng);
    if (stage(state, rng, out.length)) out.push(state);
  }
  return out;
}

const CASES: readonly (readonly [string, string, () => GameState[]])[] = [
  ['fog choice', 'fog.choose', () => staged('sf-fog-islands-2025', 'fixed', stageFog)],
  ['gift harbor', 'harbor.place', () => staged('sf-forgotten-tribe-2025', 'fixed', stageHarbor)],
  ['forgotten tribe robber move', 'pending.moveRobber', () => staged('sf-forgotten-tribe-2025', 'fixed', stageMoveRobber)],
  ['cloth robber move', 'pending.moveRobber', () => staged('sf-cloth-for-catan-2025', 'fixed', stageMoveRobber)],
  ['cloth steal', 'cloth.steal', () => staged('sf-cloth-for-catan-2025', 'fixed', (state, rng, index) => stageClothSteal(state, rng, index % 2 === 0))],
  ['seven steal', 'seven.steal', () => staged('sf-pirate-islands-2025', 'fixed', (state, _rng, index) => stageSevenSteal(state, index % 4 === 0))],
  ['pirate gift', 'pirate.gift', () => staged('sf-pirate-islands-2025', 'fixed', stagePirateGift)],
  // 設置階段的擾動是不同的隨機版圖與已放的數量。
  ['starting robber', 'cloth.robber', () => Array.from({ length: VARIANTS }, (_, index) => newBotGame({ profileId: 'sf-cloth-for-catan-2025', players: 3, seed: index + 1, setupMode: 'variable' }).state)],
  ['world harbor', 'world.harbor', () => Array.from({ length: VARIANTS }, (_, index) => afterPlacements('sf-new-world-2025', index + 1, index % 6))],
];

describe('Seafarers scenario fuzz', () => {
  for (const [name, commandType, build] of CASES) {
    it(
      `answers ${VARIANTS} variants of the ${name} legally`,
      () => {
        const states = build();
        expect(states).toHaveLength(VARIANTS);
        const sent = new Set<string>();
        states.forEach((state, index) => {
          for (const [policyName, policy] of SCENARIO_POLICIES) {
            for (const player of state.players) {
              const label = `${name} #${index} ${policyName} ${player.id}`;
              const command = decideAndApply(state, policy, player.id, label);
              if (player.id === owingSeat(state)) {
                expect(command, `${label}: the owing seat must act`).not.toBeNull();
                sent.add(command!.type);
              }
            }
          }
        });
        expect([...sent]).toContain(commandType);
      },
      GAME_TIMEOUT,
    );
  }
});
