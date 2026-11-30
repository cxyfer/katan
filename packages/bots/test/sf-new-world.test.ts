/**
 * 新世界的 bot（劇本 bot spec §5.8、§7，切片 SB2）：B-GAME、B-POLICY-SEA、Q2 與固定盤面。
 *
 * - B-GAME 與 B-POLICY-SEA：見 `sf-scenario-game.ts`；只有 variable，結束原因只有達到目標分。
 * - Q2（profile 合計，只在 `BOTS_SEEDS=10`、即 5 個劇本種子時斷言；其他時候只印計數）：策略放下的
 *   `world.harbor` ≥ 90%（`policy-instrument.ts`）；「至少有一座島不在某位玩家 home 裡」的局中，≥ 50% 有人拿到
 *   `island.bonus`；easy 與 standard 座位各自至少付費造過一艘船。
 * - I9：放港口、拿島嶼加分、起始村落。版圖種子 1、5 是單一陸塊，拿不到加分，獎勵案例用種子 3。
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, requireProfile, seededRng, type GameState, type HarborType, type Terrain } from '@katan/rules';
import { setupSpotScore } from '../src/base/setup.ts';
import { isFreeSpot, roadPath } from '../src/board.ts';
import { settlementSpotValue } from '../src/economy.ts';
import { turnContext } from '../src/heuristic.ts';
import { bonusIslandsAt } from '../src/modules/seafarers/plan.ts';
import { islandSetupBonus, seafarersSetup, seafarersSetupScore } from '../src/modules/seafarers/setup.ts';
import { botModulesOf } from '../src/modules/registry.ts';
import type { TurnContext } from '../src/modules/types.ts';
import { createBotPolicy } from '../src/policy.ts';
import { searchShips } from '../src/sea.ts';
import type { BotCommand, BotLevel } from '../src/types.ts';
import { cloneState, GAME_TIMEOUT, newBotGame, SCENARIO_RELEASE_SEED_COUNT, seedsFor, viewFor } from './harness.ts';
import { createPolicyInstrument } from './policy-instrument.ts';
import { islandCounts, scenarioBGame, scenarioGameCount, type ScenarioGame } from './sf-scenario-game.ts';
import { afterPlacements, contextOf, emptyHand } from './sf-scenario-states.ts';

const PROFILE = 'sf-new-world-2025';
const LEVELS: readonly BotLevel[] = ['standard', 'easy'];

/** Q2 的初值（spec §7.2）。 */
const STRATEGY_HARBOR_RATIO = 0.9;
const BONUS_GAME_RATIO = 0.5;

const actorOf = (state: GameState): string => state.players[state.turn.seat]!.id;

const turnFor = (state: GameState, playerId: string, level: BotLevel = 'standard'): TurnContext =>
  turnContext(viewFor(state, playerId), contextOf(playerId), level);

/** 以指定難度的策略走開局，直到 `stop` 成立；走完開局仍沒有成立時回 null。 */
function playSetup(players: number, seed: number, level: BotLevel, stop: (state: GameState) => boolean): GameState | null {
  let { state, rng } = newBotGame({ profileId: PROFILE, players, seed, setupMode: 'variable' });
  const policy = createBotPolicy(level);
  for (let step = 0; step < 60; step++) {
    if (stop(state)) return state;
    if (state.turn.phase !== 'setup') return null;
    const actor = actorOf(state);
    const command = policy.decide(viewFor(state, actor), contextOf(actor))!;
    const outcome = applyCommand(state, actor, command, rng);
    expect(outcome.ok, JSON.stringify(command)).toBe(true);
    if (outcome.ok) state = outcome.state;
  }
  return null;
}

declare const console: { log(...args: unknown[]): void };

/** 「至少有一座島不在某位玩家 home 裡」：只有這種局拿得到島嶼加分。 */
function bonusPossible(state: GameState): boolean {
  const home = (state.moduleState!.seafarers as { home?: Record<string, number[]> }).home!;
  const islands = [...new Set(state.board.layout.islands.filter((island) => island > 0))];
  return state.players.some((player) => islands.some((island) => !home[player.id]!.includes(island)));
}

/** 策略放下的港口數／放下的港口總數。 */
function harborCounts(games: readonly ScenarioGame[]): { total: number; strategy: number } {
  const of = (key: 'total' | 'strategy') => games.reduce((sum, game) => sum + (game.strategy?.['world.harbor']?.[key] ?? 0), 0);
  return { total: of('total'), strategy: of('strategy') };
}

describe('New World B-GAME', () => {
  const games = scenarioBGame(PROFILE, [undefined], { countStrategy: true });
  const release = seedsFor(requireProfile(PROFILE)).length === SCENARIO_RELEASE_SEED_COUNT;
  const bonusGames = () => {
    const eligible = games.filter((game) => bonusPossible(game.run.state));
    const claimed = eligible.filter((game) => (game.run.mechanics['seafarers.islandBonuses'] ?? 0) > 0);
    return { eligible: eligible.length, claimed: claimed.length };
  };

  it('prints the Q2 counts', () => {
    expect(games).toHaveLength(scenarioGameCount(PROFILE));
    islandCounts(PROFILE, games);
    const harbors = harborCounts(games);
    expect(harbors.total).toBeGreaterThan(0);
    console.log(`Q2 ${PROFILE}: ${JSON.stringify({ harbors, bonus: bonusGames() })}`);
  });

  it.skipIf(!release)('meets the Q2 thresholds across the profile', () => {
    const counts = islandCounts(PROFILE, games);
    expect(counts.games).toBe(scenarioGameCount(PROFILE));
    const harbors = harborCounts(games);
    expect(harbors.strategy / harbors.total, `strategy harbors ${harbors.strategy}/${harbors.total}`).toBeGreaterThanOrEqual(
      STRATEGY_HARBOR_RATIO,
    );
    const { eligible, claimed } = bonusGames();
    expect(eligible).toBeGreaterThan(0);
    expect(claimed / eligible, `island bonus games ${claimed}/${eligible}`).toBeGreaterThanOrEqual(BONUS_GAME_RATIO);
    expect(counts.standardPaidShips, 'standard paid ships').toBeGreaterThan(0);
    expect(counts.easyPaidShips, 'easy paid ships').toBeGreaterThan(0);
  });
});

describe('placing the New World harbours', { timeout: GAME_TIMEOUT }, () => {
  it('is answered by the strategy and accepted for both levels', () => {
    for (const seed of [1, 3]) {
      for (const placed of [0, 1, 4, 9]) {
        const state = afterPlacements(PROFILE, seed, placed);
        expect(state.turn.setup?.stage).toBe('harbor');
        const actor = actorOf(state);
        for (const level of LEVELS) {
          const instrument = createPolicyInstrument();
          const modules = instrument.wrap(botModulesOf(requireProfile(PROFILE)));
          const command = createBotPolicy(level, { modules }).decide(viewFor(state, actor), contextOf(actor))!;
          const label = `seed ${seed} placed ${placed} ${level}`;
          expect(command.type, label).toBe('world.harbor');
          expect(instrument.observe({ actor, command }), label).toBe('setup');
          expect(applyCommand(state, actor, command, seededRng(7)).ok, label).toBe(true);
        }
      }
    }
  });

  /**
   * 兩個沒有共用路口的海岸格 A（森林）與 B（高山）擲 5 點產能，其他陸地都沒有圓片：兩格海岸邊的路口點值相同，
   * 只有 2:1 港口的種類分得出高下。
   */
  function twoCoasts(): { state: GameState; a: number; b: number; hexesOf: (command: BotCommand) => readonly number[] } {
    const state = afterPlacements(PROFILE, 3, 0);
    const actor = actorOf(state);
    const { model, view } = turnFor(state, actor);
    const edges = view.hints!.modules!.seafarers as { targets: { 'world.harbor': number[] } };
    const legal = edges.targets['world.harbor'];
    const landOf = (edge: number) => model.topo.edges[edge]!.hexes.find((hex) => model.hexLand[hex])!;
    const verticesOf = (hex: number) => new Set(model.hexVertices[hex]);
    const coasts = [...new Set(legal.map(landOf))].filter((hex) => legal.filter((edge) => landOf(edge) === hex).length >= 3);
    // 第一條合法邊不碰 A、B：只看順序、不看點值的策略分得出來。
    const first = new Set(model.topo.edges[legal[0]!]!.vertices);
    const clear = coasts.filter((hex) => !model.hexVertices[hex]!.some((vertex) => first.has(vertex)));
    const a = clear[0]!;
    const b = clear.find((hex) => !model.hexVertices[hex]!.some((vertex) => verticesOf(a).has(vertex)))!;
    expect(b).toBeDefined();
    const layout = state.board.layout;
    layout.numbers = layout.numbers.map((_, hex) => (hex === a || hex === b ? 6 : null));
    const terrain: Terrain[] = [...layout.terrain];
    terrain[a] = 'forest';
    terrain[b] = 'mountains';
    layout.terrain = terrain;
    const hexesOf = (command: BotCommand) => model.topo.edges[(command as { edge: number }).edge]!.hexes;
    return { state, a, b, hexesOf };
  }

  const withDrawn = (state: GameState, drawn: HarborType): GameState => {
    const copy = cloneState(state);
    (copy.moduleState!.seafarers as { world: { drawn: HarborType } }).world.drawn = drawn;
    return copy;
  };

  const decide = (state: GameState, level: BotLevel, seed?: number): BotCommand => {
    const actor = actorOf(state);
    const ctx = { ...contextOf(actor), level, ...(seed === undefined ? {} : { seed }) };
    return createBotPolicy(level).decide(viewFor(state, actor), ctx)!;
  };

  it('takes the coast with the best intersections and matches a 2:1 harbour to its resource', () => {
    const { state, a, b, hexesOf } = twoCoasts();
    const generic = hexesOf(decide(withDrawn(state, 'generic'), 'standard'));
    expect(generic.includes(a) || generic.includes(b)).toBe(true);
    expect(hexesOf(decide(withDrawn(state, 'lumber'), 'standard'))).toContain(a);
    expect(hexesOf(decide(withDrawn(state, 'ore'), 'standard'))).toContain(b);
  });

  it('lets easy pick among the top three edges', () => {
    const { state, a, hexesOf } = twoCoasts();
    const board = withDrawn(state, 'lumber');
    const picks = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) {
      const command = decide(board, 'easy', seed);
      expect(hexesOf(command)).toContain(a);
      picks.add((command as { edge: number }).edge);
    }
    expect(picks.size).toBe(3);
  });
});

describe('New World island bonus', { timeout: GAME_TIMEOUT }, () => {
  /**
   * 種子 3 開局後，某位玩家的船已經停到非 home 島的路口，手上剛好一座聚落的牌。`withHomeSpot` 時另接一條船到
   * 自己島上產能最好的空路口，兩處都能蓋。
   */
  function atAnotherIsland(withHomeSpot: boolean): { state: GameState; actor: string } {
    const base = playSetup(3, 3, 'standard', (state) => state.turn.phase !== 'setup')!;
    for (const player of base.players) {
      const state = cloneState(base);
      state.turn.seat = state.players.findIndex((other) => other.id === player.id);
      state.turn.phase = 'action';
      state.turn.dice = [3, 4];
      state.windowId += 1;
      const { model, economy } = turnFor(state, player.id);
      const search = searchShips(model, player.id, 4);
      const reachable = model.topo.vertices
        .map((_, vertex) => vertex)
        .filter((vertex) => isFreeSpot(model, vertex) && search.distance[vertex]! >= 1 && search.distance[vertex]! <= 4);
      const target = reachable
        .filter((vertex) => bonusIslandsAt(model, vertex).length > 0)
        .sort((x, y) => search.distance[x]! - search.distance[y]!)[0];
      if (target === undefined) continue;
      const spot = (vertex: number) => settlementSpotValue(model, vertex, economy.weights, economy.yield);
      const home = reachable
        .filter((vertex) => bonusIslandsAt(model, vertex).length === 0 && !model.neighbors[target]!.includes(vertex))
        .sort((x, y) => spot(y) - spot(x))[0];
      const targets = withHomeSpot ? [target, home!] : [target];
      for (const vertex of targets) {
        for (const edge of roadPath(search, vertex)) state.board.roads[edge] = { player: player.id, ship: true };
      }
      const mine = state.players[state.turn.seat]!;
      emptyHand(state, mine);
      for (const resource of ['lumber', 'brick', 'wool', 'grain'] as const) {
        state.bank[resource] -= 1;
        mine.resources[resource] += 1;
      }
      const legal = viewFor(state, player.id).hints!.legalSettlements;
      if (targets.every((vertex) => legal.includes(vertex))) return { state, actor: player.id };
    }
    throw new Error('no seat can reach another island');
  }

  function claim(state: GameState, actor: string, level: BotLevel): void {
    const command = createBotPolicy(level).decide(viewFor(state, actor), { ...contextOf(actor), level })!;
    expect(command.type, level).toBe('build.settlement');
    const outcome = applyCommand(state, actor, command, seededRng(7));
    expect(outcome.ok, level).toBe(true);
    const bonus = outcome.ok ? outcome.events.filter((event) => event.type === 'island.bonus') : [];
    expect(bonus.map((event) => event.params.playerId), level).toEqual([actor]);
  }

  it('settles another island and takes the bonus on both levels', () => {
    const { state, actor } = atAnotherIsland(false);
    for (const level of LEVELS) claim(state, actor, level);
  });

  it('prefers the bonus spot over one on its own island (standard)', () => {
    const { state, actor } = atAnotherIsland(true);
    const { model, view } = turnFor(state, actor);
    expect(view.hints!.legalSettlements.some((vertex) => bonusIslandsAt(model, vertex).length === 0)).toBe(true);
    claim(state, actor, 'standard');
  });
});

describe('New World starting settlements', { timeout: GAME_TIMEOUT }, () => {
  it('follows the Seafarers setup score in the second round', () => {
    const best = (turn: TurnContext, score: (turn: TurnContext, vertex: number) => number): number =>
      turn.view.hints!.legalSettlements.reduce((top, vertex) => (score(turn, vertex) > score(turn, top) ? vertex : top));
    // 第 2 輪裡第一個「登島價值讓首選不同於 base 評分」的盤面。
    const found = playSetup(3, 3, 'standard', (state) => {
      if (state.turn.setup?.stage !== 'building' || state.turn.setup.round !== 2) return false;
      const turn = turnFor(state, actorOf(state));
      const sea = best(turn, seafarersSetupScore);
      return sea !== best(turn, setupSpotScore) && islandSetupBonus(turn, sea) > 0;
    });
    expect(found).not.toBeNull();
    const turn = turnFor(found!, actorOf(found!));
    const expected = best(turn, seafarersSetupScore);
    expect(seafarersSetupScore(turn, expected)).toBeGreaterThan(seafarersSetupScore(turn, best(turn, setupSpotScore)));
    expect(seafarersSetup(turn)).toEqual({ type: 'setup.placeBuilding', vertex: expected });
  });
});
