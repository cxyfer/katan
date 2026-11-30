/**
 * 島嶼獎勵泛化（劇本 bot spec §4.2、切片計畫 SB0c）：
 *
 * - parity：八個劇本盤面上，bot 的 `islandsAt` 與獎勵島判定都和規則端相同。
 * - 固定盤面（I9）：未知海域翻開的陸地有島嶼計畫；只排除 home 的劇本在設置階段仍有登島目標（不含獎勵分）；
 *   喀坦奇觀的立即聚落按 1 分估值。
 *
 * 涵蓋 profile：'sf-four-islands-2025'、'sf-through-the-desert-2025'、'sf-fog-islands-2025'、
 * 'sf-forgotten-tribe-2025'、'sf-cloth-for-catan-2025'、'sf-pirate-islands-2025'、'sf-wonders-of-catan-2025'、
 * 'sf-new-world-2025'。
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, bonusIslands, requireProfile, type GameState, type SetupMode } from '@katan/rules';
// 規則端吃 `GameState` 的版本沒有匯出，parity 直接讀原始碼。
import { islandsAt as rulesIslandsAt } from '../../rules/src/modules/seafarers/islands.ts';
import { isSeaEdge, playerYield } from '../src/board.ts';
import { fallbackPolicy } from '../src/fallback.ts';
import { turnContext } from '../src/heuristic.ts';
import { PIP_VALUE, settlementSpotValue } from '../src/economy.ts';
import { seafarersActions } from '../src/modules/seafarers/actions.ts';
import { bonusIslandsAt, islandSettlementPlans } from '../src/modules/seafarers/plan.ts';
import { islandSetupBonus, islandSites } from '../src/modules/seafarers/setup.ts';
import type { TurnContext } from '../src/modules/types.ts';
import { islandsAt } from '../src/sea.ts';
import { cloneState, GAME_TIMEOUT, newBotGame, viewFor } from './harness.ts';
import { contextOf } from './sf-scenario-states.ts';

const PROFILES = [
  'sf-four-islands-2025',
  'sf-through-the-desert-2025',
  'sf-fog-islands-2025',
  'sf-forgotten-tribe-2025',
  'sf-cloth-for-catan-2025',
  'sf-pirate-islands-2025',
  'sf-wonders-of-catan-2025',
  'sf-new-world-2025',
] as const;

/** 有島嶼獎勵的劇本與規則（spec §4.2）。 */
const BONUS: Readonly<Record<string, { points: number; skip: 'main' | 'home' }>> = {
  'sf-four-islands-2025': { points: 2, skip: 'home' },
  'sf-through-the-desert-2025': { points: 2, skip: 'main' },
  'sf-wonders-of-catan-2025': { points: 1, skip: 'main' },
  'sf-new-world-2025': { points: 1, skip: 'home' },
};

const turnFor = (state: GameState, playerId: string): TurnContext =>
  turnContext(viewFor(state, playerId), contextOf(playerId), 'standard');

const seatOf = (state: GameState): string => state.players[state.turn.seat]!.id;

/** 以保底走開局，直到 `stop` 成立。 */
function playSetup(profileId: string, seed: number, stop: (state: GameState) => boolean, setupMode?: SetupMode): GameState {
  let { state, rng } = newBotGame({ profileId, players: 3, seed, ...(setupMode ? { setupMode } : {}) });
  for (let step = 0; step < 60 && !stop(state); step++) {
    const actor = seatOf(state);
    const command = fallbackPolicy.decide(viewFor(state, actor), contextOf(actor))!;
    const outcome = applyCommand(state, actor, command, rng);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) state = outcome.state;
  }
  expect(stop(state)).toBe(true);
  return state;
}

const afterSetup = (state: GameState): boolean => state.turn.phase !== 'setup';
const secondRound = (state: GameState): boolean =>
  state.turn.phase === 'setup' && state.turn.setup?.stage === 'building' && state.turn.setup.round === 2;

describe('island bonus parity', () => {
  for (const profileId of PROFILES) {
    it(
      `reads the same islands as the rules on ${profileId}`,
      () => {
        for (const seed of [1, 3]) {
          const state = playSetup(profileId, seed, afterSetup);
          const actor = seatOf(state);
          const { model } = turnFor(state, actor);
          const rule = requireProfile(profileId).islandBonus;
          expect(rule).toEqual(BONUS[profileId]);
          const home = (state.moduleState!.seafarers as { home?: Record<string, number[]> }).home?.[actor];
          if (rule?.skip === 'home') expect(home?.length).toBeGreaterThan(0);
          let bonusVertices = 0;
          for (let vertex = 0; vertex < model.topo.vertices.length; vertex++) {
            const islands = rulesIslandsAt(state, vertex);
            expect(islandsAt(model, vertex), `vertex ${vertex}`).toEqual(islands);
            const expected = rule ? bonusIslands(rule, islands, home) : [];
            expect(bonusIslandsAt(model, vertex), `vertex ${vertex}`).toEqual(expected);
            if (expected.length > 0) bonusVertices += 1;
          }
          // 新世界的某些版圖只有一座陸塊（種子 1），沒有任何獎勵島。
          if (rule && !(profileId === 'sf-new-world-2025' && seed === 1)) expect(bonusVertices).toBeGreaterThan(0);
        }
      },
      GAME_TIMEOUT,
    );
  }

  it('counts no island as a bonus island before the home islands are recorded', () => {
    for (const profileId of ['sf-four-islands-2025', 'sf-new-world-2025']) {
      const state = playSetup(profileId, 3, secondRound);
      const { model } = turnFor(state, seatOf(state));
      for (let vertex = 0; vertex < model.topo.vertices.length; vertex++) expect(bonusIslandsAt(model, vertex)).toEqual([]);
    }
  });
});

describe('Fog Islands: revealed land has island plans', () => {
  it('plans a ship route to a revealed hex whose island id is 0', () => {
    const base = playSetup('sf-fog-islands-2025', 1, afterSetup);
    const fog = (base.moduleState!.seafarers as { fog: { hexes: number[] } }).fog.hexes;
    let planned = 0;
    for (const player of base.players) {
      for (const hex of fog) {
        const state = cloneState(base);
        state.board.layout.terrain[hex] = 'forest';
        state.board.layout.numbers[hex] = 6;
        const slot = state.moduleState!.seafarers as { fog: { hexes: number[] } };
        slot.fog.hexes = slot.fog.hexes.filter((other) => other !== hex);
        const turn = turnFor(state, player.id);
        // 只留翻開那格上、不碰其他陸地的路口。
        const only = turn.model.topo.vertices.flatMap((vertex, index) =>
          vertex.hexes.includes(hex) && islandsAt(turn.model, index).length === 0 ? [index] : [],
        );
        const model = { ...turn.model, siteBlocked: (_model: unknown, vertex: number) => !only.includes(vertex) };
        for (const plan of islandSettlementPlans({ model, level: 'standard', base: turn.economy })) {
          expect(only).toContain(plan.vertex);
          planned += 1;
        }
      }
    }
    expect(planned).toBeGreaterThan(0);
  }, GAME_TIMEOUT);
});

describe('home-island scenarios during the second setup round', () => {
  for (const profileId of ['sf-four-islands-2025', 'sf-new-world-2025']) {
    it(
      `values reaching another island without bonus points (${profileId})`,
      () => {
        const state = playSetup(profileId, 3, secondRound);
        const turn = turnFor(state, seatOf(state));
        const { model } = turn;
        const sites = islandSites(model, new Set<number>());
        expect(sites.length).toBeGreaterThan(0);
        // 獎勵分為 0：與完全沒有島嶼獎勵的 profile 相同。
        const plain = { ...model, profile: { ...model.profile, islandBonus: undefined } };
        expect(islandSites(plain, new Set<number>())).toEqual(sites);

        const legal = turn.view.hints!.legalSettlements;
        const coast = legal.find((vertex) => islandSetupBonus(turn, vertex) > 0);
        expect(coast).toBeDefined();
        expect(islandSetupBonus({ ...turn, model: plain }, coast!)).toBe(islandSetupBonus(turn, coast!));
        // 同島的點與鄰點不算登島目標：只剩它們時沒有加權。
        const own = islandsAt(model, coast!);
        const ownOnly = {
          ...model,
          siteBlocked: (_model: unknown, vertex: number) => !islandsAt(model, vertex).some((island) => own.includes(island)),
        };
        expect(islandSites(ownOnly, new Set<number>()).length).toBeGreaterThan(0);
        expect(islandSetupBonus({ ...turn, model: ownOnly }, coast!)).toBe(0);
        // 內陸點（不碰任何海邊）沒有出海的路。
        const inland = legal.find((vertex) => model.topo.vertices[vertex]!.edges.every((edge) => !isSeaEdge(model, edge)));
        expect(inland).toBeDefined();
        expect(islandSetupBonus(turn, inland!)).toBe(0);
      },
      GAME_TIMEOUT,
    );
  }
});

describe('Wonders of Catan: an immediate settlement is worth one bonus point', () => {
  it('adds islandBonus.points, not the New Shores two', () => {
    const state = playSetup('sf-wonders-of-catan-2025', 1, afterSetup);
    const actor = seatOf(state);
    state.turn.phase = 'action';
    for (const resource of ['lumber', 'brick', 'wool', 'grain'] as const) {
      state.bank[resource] -= 1;
      state.players[state.turn.seat]!.resources[resource] += 1;
    }
    const view = viewFor(state, actor);
    const probe = turnContext(view, contextOf(actor), 'standard');
    const target = probe.model.topo.vertices.findIndex(
      (_, vertex) => bonusIslandsAt(probe.model, vertex).length === 1 && !view.board.buildings[vertex],
    );
    expect(target).toBeGreaterThanOrEqual(0);
    const turn = turnContext(
      { ...view, hints: { ...view.hints!, legalSettlements: [target] } },
      contextOf(actor),
      'standard',
    );
    const candidate = seafarersActions(turn).find(
      ({ item }) => item.type === 'build.settlement' && (item as { vertex: number }).vertex === target,
    );
    const mine = playerYield(turn.model, actor, true);
    const plainValue = 1 + PIP_VALUE * settlementSpotValue(turn.model, target, turn.economy.weights, mine);
    expect(candidate!.score - plainValue).toBeCloseTo(1, 10);
  });
});
