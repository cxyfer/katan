/**
 * B-FAIR：Seafarers 隱藏資訊與公平性測試（SF 計畫 §6.1）。
 *
 * 兩個只差在隱藏資訊（對手手牌組成、發展卡身分、牌庫順序）的狀態，投影相同，
 * 決策也必須相同；決策不得修改傳入的投影。
 * - 4 人（'sf-new-shores-2025'）、6 人（'sf-new-shores-paired-2025'）、4 人未知海域（'sf-fog-islands-2025'）、
 *   4 人世外部落（'sf-forgotten-tribe-2025'）
 * - standard、easy
 * - 種子 61、62
 * - 取樣狀態依 profile 定義：
 *   - New Shores：gold、可移動海盜的 moveRobber、含船的 freeRoads、海盜在海上。
 *   - 未知海域：待選格的 `seafarers.fog`（開局海盜在框上，不要求海盜在海上）；擾動必須實際改到面朝下的牌庫。
 *   - 世外部落：moveRobber、freeRoads 與海盜在海上三項同 New Shores（金礦都沒有圓片，不會開 gold frame）；
 *     另加待放的禮物港口、邊上還有發展牌禮物、對手剛拿到禮物牌（在 `newDevCards`）。後三種各自要有至少一次
 *     「隱藏資訊確實換掉、而且比較完成」；擾動必須實際改到禮物牌。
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
  SF_HARBOR_FRAME,
  seededRng,
  type DevCardType,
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
import { slotOf, stageFog, stageHarbor } from './sf-scenario-states.ts';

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

const midGameState = (states: GameState[]): GameState | undefined =>
  states.find((s) => s.turn.phase === 'action' && !s.result && s.turn.setup === null) ?? states[0];

/**
 * 注入特定 pending frame 的狀態，確保取樣涵蓋 gold、可移動海盜的 moveRobber、含船的 freeRoads。
 * 註：4 人局四項均為自然樣本；6 人局的「含船 freeRoads」由第一分支注入（挑選盤面上具合法船位的玩家）。
 */
function ensureNewShoresStates(states: GameState[]): GameState[] {
  const result = [...states];
  const baseState = midGameState(states);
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

  return ensurePirateAndRoadStates(result, baseState);
}

/** 缺 moveRobber（可移動海盜）或 freeRoads（含船）的樣本時，在 `baseState` 上注入。 */
function ensurePirateAndRoadStates(result: GameState[], baseState: GameState): GameState[] {
  const actorId = baseState.players[baseState.turn.seat]!.id;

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

/** 注入的「剛拿到禮物牌」狀態與拿到的人。 */
const JUST_TAKEN = new WeakMap<GameState, string>();

const devcardGifts = (state: GameState): { kind: string; card?: DevCardType }[] =>
  ((slotOf(state).tribe?.gifts ?? []) as { kind: string; card?: DevCardType }[]).filter((gift) => gift.kind === 'devcard');

/**
 * 世外部落：moveRobber、freeRoads 同 New Shores（不注入 gold）；取樣裡沒有待放的禮物港口時佈置一個，並一定佈置
 * 一個「行動者剛從邊上拿到發展牌禮物」的狀態（牌從禮物移到他的 `newDevCards`）。
 */
function ensureTribeStates(states: GameState[]): GameState[] {
  const baseState = midGameState(states)!;
  const result = ensurePirateAndRoadStates([...states], baseState);
  const staged = (stage: (state: GameState) => boolean, name: string): GameState => {
    for (const sampled of states) {
      if (sampled.turn.phase !== 'action' || sampled.pending || sampled.result) continue;
      const copy = cloneState(sampled);
      if (stage(copy)) return copy;
    }
    throw new Error(`cannot stage ${name} in any sampled state`);
  };
  if (!result.some((s) => s.pending?.kind === SF_HARBOR_FRAME)) result.push(staged(stageHarbor, 'a gift harbor'));
  result.push(
    staged((state) => {
      const gifts = slotOf(state).tribe!.gifts as { kind: string; card?: DevCardType }[];
      const index = gifts.findIndex((gift) => gift.kind === 'devcard');
      if (index < 0) return false;
      const holder = state.players[state.turn.seat]!;
      holder.newDevCards.push(gifts.splice(index, 1)[0]!.card!);
      JUST_TAKEN.set(state, holder.id);
      return true;
    }, 'a taken development card gift'),
  );
  return result;
}

/** 必取樣的盤面依 profile 定義（劇本 bot spec §7.1）。 */
interface RequiredSample {
  readonly name: string;
  /** `viewerId` 只在比較時給：判斷這個座位的比較算不算涵蓋到這種盤面。 */
  readonly matches: (state: GameState, viewerId?: string) => boolean;
  /** 這種盤面要有至少一次擾動成功、而且完成比較。 */
  readonly compared?: boolean;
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

const TRIBE_SAMPLES: readonly RequiredSample[] = [
  // New Shores 的後三項：moveRobber、freeRoads、海盜在海上。
  ...NEW_SHORES_SAMPLES.slice(1),
  { name: 'seafarers.harbor pending', matches: (s) => s.pending?.kind === SF_HARBOR_FRAME, compared: true },
  { name: 'a development card gift on an edge', matches: (s) => devcardGifts(s).length > 0, compared: true },
  {
    name: "an opponent's just-taken gift card",
    matches: (s, viewerId) => JUST_TAKEN.has(s) && JUST_TAKEN.get(s) !== viewerId,
    compared: true,
  },
];

const CASES = [
  { profileId: 'sf-new-shores-2025' as const, players: 4, ensure: ensureNewShoresStates, required: NEW_SHORES_SAMPLES },
  { profileId: 'sf-new-shores-paired-2025' as const, players: 6, ensure: ensureNewShoresStates, required: NEW_SHORES_SAMPLES },
  { profileId: 'sf-fog-islands-2025' as const, players: 4, ensure: ensureFogStates, required: FOG_SAMPLES },
  { profileId: 'sf-forgotten-tribe-2025' as const, players: 4, ensure: ensureTribeStates, required: TRIBE_SAMPLES },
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
        expect(states.some((state) => sample.matches(state)), `sample must contain ${sample.name}`).toBe(true);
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

    if (profileId === 'sf-forgotten-tribe-2025') {
      it('changes every face-down gift card, on the edges and in the hands that just took one', () => {
        // 牌庫快抽完時可能沒有不同身分的牌可換：不同的牌夠多（多於禮物與新牌的張數）時才要求每張都換掉。
        const enough = (state: GameState, card: DevCardType) => state.devDeck.filter((other) => other !== card).length >= 6;
        let changedGifts = 0;
        let changedTaken = 0;
        for (const state of states) {
          for (const player of state.players) {
            const { variant } = hideDifferently(state, player.id, KITS);
            const before = devcardGifts(state).map((gift) => gift.card);
            devcardGifts(variant).forEach((gift, index) => {
              if (!enough(state, before[index]!)) return;
              expect(gift.card).not.toBe(before[index]);
              changedGifts += 1;
            });
            state.players.forEach((owner, seat) => {
              if (owner.id === player.id) return;
              owner.newDevCards.forEach((card, index) => {
                if (!enough(state, card)) return;
                expect(variant.players[seat]!.newDevCards[index]).not.toBe(card);
                changedTaken += 1;
              });
            });
          }
        }
        expect(changedGifts).toBeGreaterThan(50);
        expect(changedTaken).toBeGreaterThan(0);
      }, GAME_TIMEOUT);
    }

    for (const level of ['standard', 'easy'] as const) {
      it(
        `decides identically when only hidden information differs (${level})`,
        () => {
          const policy = createBotPolicy(level);
          let compared = 0;
          const covered = new Set<string>();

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
              for (const sample of required) if (sample.matches(state, player.id)) covered.add(sample.name);
            }
          }
          expect(compared).toBeGreaterThan(50);
          for (const sample of required.filter((entry) => entry.compared)) {
            expect(covered, `compared a state with ${sample.name}`).toContain(sample.name);
          }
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
