/**
 * B-FAIR：Seafarers 隱藏資訊與公平性測試（SF 計畫 §6.1）。
 *
 * 兩個只差在隱藏資訊（對手手牌組成、發展卡身分、牌庫順序）的狀態，投影相同，
 * 決策也必須相同；決策不得修改傳入的投影。
 * - 4 人（'sf-new-shores-2025'）、6 人（'sf-new-shores-paired-2025'）、4 人未知海域（'sf-fog-islands-2025'）
 * - standard、easy
 * - 種子 61、62
 * - 取樣狀態依 profile 定義：
 *   - New Shores：gold、可移動海盜的 moveRobber、含船的 freeRoads、海盜在海上。
 *   - 未知海域：待選格的 `seafarers.fog`（開局海盜在框上，不要求海盜在海上）；擾動必須實際改到面朝下的牌庫。
 */

import { describe, expect, it } from 'vitest';
import {
  actionHints,
  type FreeRoadsPending,
  type GameState,
  type GameView,
  type ModulePending,
  type MoveRobberPending,
  FOG_FRAME,
  seededRng,
} from '@katan/rules';
import { createBotPolicy } from '../src/policy.ts';
import { botSeed } from '../src/seed.ts';
import {
  GAME_TIMEOUT,
  botSeats,
  cloneState,
  hideDifferently,
  mixedLevels,
  runBotGame,
  viewFor,
} from './harness.ts';
import { seafarersKit } from './modules/seafarers.ts';
import { stageFog } from './sf-scenario-states.ts';

const KITS = [seafarersKit];

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function snapshots(profileId: string, players: number, seed: number, every: number): GameState[] {
  const levels = mixedLevels(players, seed);
  const seats = botSeats(levels, (level) => createBotPolicy(level));
  const out: GameState[] = [];
  let step = 0;
  runBotGame({
    seats,
    seed,
    profileId,
    kits: KITS,
    onDecision: (state) => {
      if (step++ % every === 0) out.push(cloneState(state));
    },
  });
  return out;
}

/**
 * 注入特定 pending frame 的狀態，確保取樣涵蓋 gold、可移動海盜的 moveRobber、含船的 freeRoads。
 * 註：4 人局四項均為自然樣本；6 人局的「含船 freeRoads」由第一分支注入（挑選盤面上具合法船位的玩家）。
 */
function ensureNewShoresStates(states: GameState[]): GameState[] {
  const result = [...states];
  const baseState = states.find((s) => s.turn.phase === 'action' && !s.result && s.turn.setup === null) ?? states[0];
  if (!baseState) return result;

  const actorId = baseState.players[baseState.turn.seat]!.id;

  // 1. gold frame
  const hasGold = result.some((s) => s.pending?.kind === 'seafarers.gold');
  if (!hasGold) {
    const goldState = cloneState(baseState);
    const goldPending: ModulePending = {
      kind: 'seafarers.gold',
      module: 'seafarers',
      responders: [actorId],
      data: { picks: { [actorId]: 2 } },
    };
    goldState.pending = goldPending;
    result.push(goldState);
  }

  // 2. moveRobber with pirate targets
  const hasPirateRobber = result.some((s) => {
    if (s.pending?.kind !== 'moveRobber') return false;
    const actor = (s.pending as { actor: string }).actor;
    const hints = actionHints(s, actor).modules?.seafarers as { pirateTargets?: unknown[] } | undefined;
    return (hints?.pirateTargets?.length ?? 0) > 0;
  });
  if (!hasPirateRobber) {
    const robberState = cloneState(baseState);
    const robberPending: MoveRobberPending = {
      kind: 'moveRobber',
      actor: actorId,
      cause: 'seven',
      pirate: false,
    };
    robberState.pending = robberPending;
    result.push(robberState);
  }

  // 3. freeRoads with legal ships
  const hasShipFreeRoads = result.some((s) => {
    if (s.pending?.kind !== 'freeRoads') return false;
    const actor = (s.pending as { actor: string }).actor;
    const hints = actionHints(s, actor).modules?.seafarers as { legalShips?: unknown[] } | undefined;
    return (hints?.legalShips?.length ?? 0) > 0;
  });
  if (!hasShipFreeRoads) {
    let found = false;
    for (const player of baseState.players) {
      const candidateState = cloneState(baseState);
      const freeRoadsPending: FreeRoadsPending = {
        kind: 'freeRoads',
        actor: player.id,
        remaining: 2,
        granted: 2,
      };
      candidateState.pending = freeRoadsPending;
      const hints = actionHints(candidateState, player.id).modules?.seafarers as { legalShips?: number[] } | undefined;
      if ((hints?.legalShips?.length ?? 0) > 0) {
        result.push(candidateState);
        found = true;
        break;
      }
    }
    if (!found) {
      throw new Error('cannot find player with legal ships to inject freeRoads');
    }
  }

  return result;
}

/** 未知海域：取樣裡沒有待選格的 frame 時，在還有至少兩個空格的行動階段狀態注入一個。 */
function ensureFogStates(states: GameState[]): GameState[] {
  if (states.some((s) => s.pending?.kind === FOG_FRAME)) return states;
  for (const sampled of states) {
    if (sampled.turn.phase !== 'action' || sampled.pending || sampled.result) continue;
    const staged = cloneState(sampled);
    if (stageFog(staged, seededRng(1))) return [...states, staged];
  }
  throw new Error('cannot stage a fog choice in any sampled state');
}

/** 必取樣的盤面依 profile 定義（劇本 bot spec §7.1）。 */
interface RequiredSample {
  readonly name: string;
  readonly matches: (state: GameState) => boolean;
}

const NEW_SHORES_SAMPLES: readonly RequiredSample[] = [
  { name: 'seafarers.gold pending', matches: (s) => s.pending?.kind === 'seafarers.gold' },
  {
    name: 'moveRobber with pirate targets',
    matches: (s) => {
      if (s.pending?.kind !== 'moveRobber') return false;
      const actor = (s.pending as { actor: string }).actor;
      const hints = actionHints(s, actor).modules?.seafarers as { pirateTargets?: unknown[] } | undefined;
      return (hints?.pirateTargets?.length ?? 0) > 0;
    },
  },
  {
    name: 'freeRoads with legal ships',
    matches: (s) => {
      if (s.pending?.kind !== 'freeRoads') return false;
      const actor = (s.pending as { actor: string }).actor;
      const hints = actionHints(s, actor).modules?.seafarers as { legalShips?: unknown[] } | undefined;
      return (hints?.legalShips?.length ?? 0) > 0;
    },
  },
  {
    name: 'pirate at sea',
    matches: (s) => s.board.pirate !== null && s.board.layout.terrain[s.board.pirate] === 'sea',
  },
];

const FOG_SAMPLES: readonly RequiredSample[] = [{ name: 'seafarers.fog pending', matches: (s) => s.pending?.kind === FOG_FRAME }];

const CASES = [
  { profileId: 'sf-new-shores-2025' as const, players: 4, ensure: ensureNewShoresStates, required: NEW_SHORES_SAMPLES },
  { profileId: 'sf-new-shores-paired-2025' as const, players: 6, ensure: ensureNewShoresStates, required: NEW_SHORES_SAMPLES },
  { profileId: 'sf-fog-islands-2025' as const, players: 4, ensure: ensureFogStates, required: FOG_SAMPLES },
];

for (const { profileId, players, ensure, required } of CASES) {
  describe(`B-FAIR hidden information (${profileId}, ${players} players)`, () => {
    const collected = [
      ...snapshots(profileId, players, 61, 7),
      ...snapshots(profileId, players, 62, 11),
    ];
    const states = ensure(collected);

    it(`collects mid-game states containing ${required.map((sample) => sample.name).join(', ')}`, () => {
      expect(states.length).toBeGreaterThan(20);
      for (const sample of required) {
        expect(states.some(sample.matches), `sample must contain ${sample.name}`).toBe(true);
      }
    });

    if (profileId === 'sf-fog-islands-2025') {
      it('changes the face-down hexes of every unexplored board, including the pending choice', () => {
        const deckOf = (state: GameState) =>
          state.moduleState!.seafarers as { fog: { hexes: number[]; tiles: Record<string, number>; discs: number[] } };
        let changedChoices = 0;
        let changedBoards = 0;
        let rotatedDiscs = 0;
        for (const state of states) {
          const { fog } = deckOf(state);
          if (fog.hexes.length === 0) continue;
          for (const player of state.players) {
            const { variant } = hideDifferently(state, player.id, KITS);
            const altered = deckOf(variant).fog;
            expect(altered.hexes).toEqual(fog.hexes);
            expect(altered.tiles).not.toEqual(fog.tiles);
            if (new Set(fog.discs).size > 1) {
              expect(altered.discs).not.toEqual(fog.discs);
              rotatedDiscs += 1;
            }
            changedBoards += 1;
            if (state.pending?.kind === FOG_FRAME) changedChoices += 1;
          }
        }
        expect(changedBoards).toBeGreaterThan(50);
        expect(rotatedDiscs).toBeGreaterThan(50);
        expect(changedChoices).toBeGreaterThan(0);
      }, GAME_TIMEOUT);
    }

    for (const level of ['standard', 'easy'] as const) {
      it(
        `decides identically when only hidden information differs (${level})`,
        () => {
          const policy = createBotPolicy(level);
          let compared = 0;

          for (const state of states) {
            for (const player of state.players) {
              const { variant, changed } = hideDifferently(state, player.id, KITS);
              if (!changed) continue;

              const original = viewFor(state, player.id);
              const altered = viewFor(variant, player.id);
              expect(JSON.stringify(altered)).toBe(JSON.stringify(original));

              const ctx = {
                selfId: player.id,
                level,
                seed: botSeed('fair', player.id, state.seq),
                offerPhases: {},
              };
              expect(policy.decide(altered, ctx)).toEqual(policy.decide(original, ctx));
              compared += 1;
            }
          }
          expect(compared).toBeGreaterThan(50);
        },
        GAME_TIMEOUT,
      );
    }

    it(
      'never mutates the projection it is given',
      () => {
        const policy = createBotPolicy('standard');
        for (const state of states.slice(0, 20)) {
          for (const player of state.players) {
            const view: GameView = deepFreeze(viewFor(state, player.id));
            const ctx = deepFreeze({
              selfId: player.id,
              level: 'standard' as const,
              seed: 7,
              offerPhases: {},
            });
            expect(() => policy.decide(view, ctx)).not.toThrow();
          }
        }
      },
      GAME_TIMEOUT,
    );
  });
}
