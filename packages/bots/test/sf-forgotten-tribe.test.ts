/**
 * 世外部落的 bot（劇本 bot spec §5.4、§7，切片 SB4）：B-GAME、B-POLICY-SEA、Q2 與固定盤面。
 *
 * - B-GAME：見 `sf-scenario-game.ts`；沒有結束原因（達到目標分）。B-POLICY-SEA 另外依指令類型核對劇本船路計畫
 *   與禮物移船（`planProblems`）。
 * - Q2（profile 合計，只在 `BOTS_SEEDS=10`、即 5 個劇本種子時斷言；其他時候只印計數）：平均每局 `tribe.gift`
 *   ≥ 1.5 次、禮物港口由策略作答至少 1 次；easy 與 standard 座位各自至少有一次造船或移船拿到禮物。
 * - I9：小島封鎖、禮物估值、禮物航線（與規則端比對、依計畫逐步放置）、禮物計畫、移船拿禮物、`harbor.place`。
 */

import { describe, expect, it } from 'vitest';
import {
  actionHints,
  applyCommand,
  projectGame,
  requireProfile,
  RESOURCES,
  seededRng,
  SF_HARBOR_FRAME,
  SHIP_COST,
  topologyOf,
  type GameState,
  type HarborType,
  type SetupMode,
} from '@katan/rules';
import { legalShipEdges } from '../../rules/src/modules/seafarers/ships.ts';
import { legalHarborEdges } from '../../rules/src/modules/seafarers/tribe.ts';
import { forceTurn, setHand } from '../../rules/test/helpers.ts';
import { emptySeafarersGame, settle, ship } from '../../rules/test/seafarers-helpers.ts';
import { isFreeSpot, playerYield, routeLength } from '../src/board.ts';
import { etaRounds, type KindTable, type Plan } from '../src/economy.ts';
import { fallbackPolicy } from '../src/fallback.ts';
import { turnContext } from '../src/heuristic.ts';
import { botModulesOf } from '../src/modules/registry.ts';
import type { TurnContext } from '../src/modules/types.ts';
import { seafarersActions, seafarersFreeRouteCandidates } from '../src/modules/seafarers/actions.ts';
import { seafarersAnswerFrame } from '../src/modules/seafarers/frames.ts';
import { ISLAND_SETTLEMENT, islandSettlementPlans, seafarersPlanStep } from '../src/modules/seafarers/plan.ts';
import {
  giftRoutes,
  giftTarget,
  giftValue,
  hasHarborSite,
  lengthensRoute,
  portGain,
  TRIBE_GIFT,
  tribeGiftMoves,
  tribeGiftPlans,
  tribeSiteBlocked,
} from '../src/modules/seafarers/scenarios/tribe.ts';
import { moduleHints } from '../src/modules/view.ts';
import { createBotPolicy } from '../src/policy.ts';
import { islandsAt, searchShips } from '../src/sea.ts';
import type { BotCommand, BotLevel } from '../src/types.ts';
import { cloneState, GAME_TIMEOUT, SCENARIO_RELEASE_SEED_COUNT, seedsFor, viewFor } from './harness.ts';
import type { ModuleTestKit } from './modules/types.ts';
import { createPolicyInstrument } from './policy-instrument.ts';
import { scenarioBGame, scenarioGameCount, type ScenarioGame } from './sf-scenario-game.ts';
import { actionStates, contextOf, decideAndApply, slotOf, stageHarbor } from './sf-scenario-states.ts';

const PROFILE = 'sf-forgotten-tribe-2025';
const LEVELS: readonly BotLevel[] = ['standard', 'easy'];
const SETUP_MODES: readonly SetupMode[] = ['fixed', 'variable'];

/** Q2 的初值（spec §7.2）。 */
const GIFTS_PER_GAME = 1.5;

declare const console: { table(data: unknown): void; log(...args: unknown[]): void };

// ---------------------------------------------------------------------------
// B-GAME、B-POLICY-SEA、Q2
// ---------------------------------------------------------------------------

/** 拿到的禮物、各難度策略座位造船／移船拿到禮物的次數，以及放下的禮物港口。 */
const giftKit: ModuleTestKit = {
  id: 'ft',
  mechanics: () => {
    const counts = { gifts: 0, vp: 0, devcard: 0, port: 0, standardTakes: 0, easyTakes: 0, giftMoves: 0, harbors: 0 };
    return {
      observe({ level, command, source, events }) {
        counts.harbors += events.filter((event) => event.type === 'harbor.placed').length;
        const taken = events.filter((event) => event.type === 'tribe.gift');
        counts.gifts += taken.length;
        for (const event of taken) counts[event.params.gift as 'vp' | 'devcard' | 'port'] += 1;
        const byShip = command.type === 'build.ship' || command.type === 'ship.move';
        if (!byShip || source !== 'policy' || taken.length === 0) return;
        if (command.type === 'ship.move') counts.giftMoves += 1;
        if (level === 'standard') counts.standardTakes += 1;
        if (level === 'easy') counts.easyTakes += 1;
      },
      snapshot: () => counts,
    };
  },
};

/** 實際核對過的禮物計畫下一步與移船候選，避免取樣空轉。 */
const checked = { steps: 0, moves: 0 };

/**
 * B-POLICY-SEA（劇本 bot spec §7.1）：每個座位強制成行動者，劇本船路計畫的下一步依指令類型核對——造船在
 * `legalShips`，移船候選的 `to` 在該船的 `movableShips` 目標內。
 */
function planProblems(state: GameState): string[] {
  const problems: string[] = [];
  for (const [seat, player] of state.players.entries()) {
    const forced = cloneState(state);
    forced.result = null;
    forceTurn(forced, seat, 'action');
    forced.windowId += 1;
    const view = projectGame(forced, player.id, { hints: actionHints(forced, player.id) });
    const hints = moduleHints(view.hints, 'seafarers')!;
    for (const level of LEVELS) {
      const turn = turnContext(view, { ...contextOf(player.id), level }, level);
      for (const plan of turn.economy.plans) {
        if (!plan.kind.startsWith('seafarers.')) continue;
        const where = `${player.id} ${level} ${plan.kind} v${plan.vertex}`;
        const road = plan.roads[0];
        const next = plan.ships?.[0];
        if (road !== undefined && !view.hints!.legalRoads.includes(road)) problems.push(`${where}: road ${road}`);
        if (next !== undefined && !hints.legalShips.includes(next)) problems.push(`${where}: ship ${next}`);
        if (plan.kind === TRIBE_GIFT) checked.steps += 1;
      }
      for (const { item } of seafarersActions(turn)) {
        if (item.type !== 'ship.move') continue;
        const { from, to } = item as unknown as { from: number; to: number };
        checked.moves += 1;
        if (!hints.movableShips.find((movable) => movable.edge === from)?.targets.includes(to)) {
          problems.push(`${player.id} ${level}: move ${from} -> ${to}`);
        }
      }
    }
  }
  return problems;
}

describe('Forgotten Tribe B-GAME', () => {
  const games = scenarioBGame(PROFILE, [undefined], { countStrategy: true, kits: [giftKit], sampleProblems: planProblems });
  const release = seedsFor(requireProfile(PROFILE)).length === SCENARIO_RELEASE_SEED_COUNT;
  const of = (game: ScenarioGame, key: string): number => game.run.mechanics[`ft.${key}`] ?? 0;
  const counts = () => {
    const sum = (key: string) => games.reduce((total, game) => total + of(game, key), 0);
    return {
      games: games.length,
      gifts: sum('gifts'),
      vp: sum('vp'),
      devcard: sum('devcard'),
      port: sum('port'),
      standardTakes: sum('standardTakes'),
      easyTakes: sum('easyTakes'),
      giftMoves: sum('giftMoves'),
      harbors: sum('harbors'),
      strategyHarbors: games.reduce((total, game) => total + (game.strategy?.['harbor.place']?.strategy ?? 0), 0),
    };
  };

  it('prints the Q2 counts', () => {
    expect(games).toHaveLength(scenarioGameCount(PROFILE));
    expect(checked.steps).toBeGreaterThan(0);
    console.table(
      games.map((game) => ({
        game: `${PROFILE} ${game.players}p ${game.setupMode} s${game.seed}`,
        steps: game.run.steps,
        stagnant: game.run.longestStagnation,
        gifts: of(game, 'gifts'),
        stdTakes: of(game, 'standardTakes'),
        easyTakes: of(game, 'easyTakes'),
        giftMoves: of(game, 'giftMoves'),
        harbors: game.strategy?.['harbor.place']?.strategy ?? 0,
      })),
    );
    console.log(`Q2 ${PROFILE}: ${JSON.stringify(counts())}`);
  });

  it('answers every gift harbor from the strategy', () => {
    for (const game of games) {
      const tally = game.strategy?.['harbor.place'];
      if (tally) expect(tally.strategy, `${game.players}p ${game.setupMode} s${game.seed}`).toBe(tally.total);
    }
  });

  it.skipIf(!release)('meets the Q2 thresholds across the profile', () => {
    const total = counts();
    expect(total.games).toBe(scenarioGameCount(PROFILE));
    expect(total.gifts / total.games, `gifts ${total.gifts}/${total.games}`).toBeGreaterThanOrEqual(GIFTS_PER_GAME);
    expect(total.strategyHarbors, 'strategy harbor placements').toBeGreaterThan(0);
    expect(total.standardTakes, 'standard gift builds or moves').toBeGreaterThan(0);
    expect(total.easyTakes, 'easy gift builds or moves').toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 固定盤面的共用工具
// ---------------------------------------------------------------------------

const SELF = 'p1';

type Gift =
  | { edge: number; kind: 'vp' }
  | { edge: number; kind: 'devcard'; card: string }
  | { edge: number; kind: 'port'; harbor: HarborType };

const giftsOf = (state: GameState): Gift[] => slotOf(state).tribe!.gifts as unknown as Gift[];

const setGifts = (state: GameState, gifts: Gift[]): void => {
  (slotOf(state).tribe as unknown as { gifts: Gift[] }).gifts = gifts;
};

const emptyBoard = (): GameState => emptySeafarersGame(3, 0, 'action', PROFILE);

const turnFor = (state: GameState, playerId: string = SELF, level: BotLevel = 'standard'): TurnContext =>
  turnContext(viewFor(state, playerId), { ...contextOf(playerId), level }, level);

const inputOf = (turn: TurnContext) => ({ model: turn.model, level: turn.level, base: turn.economy });

const giftPlans = (turn: TurnContext): Plan[] => turn.economy.plans.filter((plan) => plan.kind === TRIBE_GIFT);

/** 大島上可以蓋聚落的路口。 */
function mainVertices(state: GameState): number[] {
  const { model } = turnFor(state);
  return model.topo.vertices
    .map((_, vertex) => vertex)
    .filter((vertex) => islandsAt(model, vertex).includes(1) && isFreeSpot(model, vertex));
}

/**
 * p1 只有一座大島聚落，盤面上只留一份離他剛好 `ships` 艘船的禮物（改成 `kind`）。單一聚落到最近的禮物邊至少
 * 3 艘，所以更短的盤面先造好路徑前段的船（`built`）。
 */
function giftBoard(
  ships: number,
  kind: 'vp' | 'devcard' | 'port' = 'vp',
): { state: GameState; edge: number; built: number[]; route: number[] } {
  const empty = emptyBoard();
  const length = Math.max(3, ships);
  for (const start of mainVertices(empty)) {
    const state = cloneState(empty);
    settle(state, SELF, start);
    const found = giftRoutes(turnFor(state).model, 6).find((route) => route.ships.length === length);
    if (!found) continue;
    const { edge } = found.gift;
    const gift: Gift =
      kind === 'vp' ? { edge, kind } : kind === 'devcard' ? { edge, kind, card: 'knight' } : { edge, kind, harbor: 'generic' };
    setGifts(state, [gift]);
    const built = found.ships.slice(0, length - ships);
    for (const at of built) ship(state, SELF, at);
    const route = giftRoutes(turnFor(state).model, 6)[0]!.ships;
    expect(route).toHaveLength(ships);
    return { state, edge, built, route: [...route] };
  }
  throw new Error(`no main island vertex is ${length} ships away from a gift`);
}

/** 規則端的暴力搜尋：逐艘依 `legalShipEdges` 放置，各禮物邊最少要幾艘（上限 `cap`）。 */
function rulesDistances(state: GameState, playerId: string, cap: number): Map<number, number> {
  const targets = new Set(giftsOf(state).map((gift) => gift.edge));
  const out = new Map<number, number>();
  const board = cloneState(state);
  const seen = new Set<string>();
  let frontier: number[][] = [[]];
  for (let count = 1; count <= cap; count++) {
    const next: number[][] = [];
    for (const placed of frontier) {
      for (const edge of placed) ship(board, playerId, edge);
      for (const edge of legalShipEdges(board, playerId)) {
        if (targets.has(edge) && !out.has(edge)) out.set(edge, count);
        const extended = [...placed, edge].sort((a, b) => a - b);
        const key = extended.join(',');
        if (count < cap && !seen.has(key)) {
          seen.add(key);
          next.push(extended);
        }
      }
      for (const edge of placed) board.board.roads[edge] = null;
    }
    frontier = next;
  }
  return out;
}

const botDistances = (state: GameState, playerId: string, cap: number): Map<number, number> =>
  new Map(giftRoutes(turnFor(state, playerId).model, cap).map((route) => [route.gift.edge, route.ships.length]));

const sortedEntries = (map: Map<number, number>) => [...map].sort((a, b) => a[0] - b[0]);

/**
 * 依序把 `ships` 交給規則引擎（路上拿到港口時先由保底放下）：每一艘都要被接受，目標禮物在最後一艘才拿走。
 */
function sailRoute(state: GameState, playerId: string, ships: readonly number[], label: string): void {
  const target = ships[ships.length - 1]!;
  let current = state;
  const rng = seededRng(7);
  ships.forEach((edge, index) => {
    while (current.pending && 'module' in current.pending && current.pending.kind === SF_HARBOR_FRAME) {
      const command = fallbackPolicy.decide(viewFor(current, playerId), contextOf(playerId))!;
      const placed = applyCommand(current, playerId, command, rng);
      expect(placed.ok, `${label}: harbor`).toBe(true);
      if (placed.ok) current = placed.state;
    }
    setHand(current, playerId, { lumber: 1, wool: 1 });
    const outcome = applyCommand(current, playerId, { type: 'build.ship', edge }, rng);
    expect(outcome.ok, `${label} step ${index} edge ${edge}: ${JSON.stringify(outcome.ok ? null : outcome.error)}`).toBe(true);
    if (!outcome.ok) return;
    const took = outcome.events.some((event) => event.type === 'tribe.gift' && event.params.edge === target);
    expect(took, `${label} step ${index}`).toBe(index === ships.length - 1);
    current = outcome.state;
  });
}

// ---------------------------------------------------------------------------
// 小島封鎖
// ---------------------------------------------------------------------------

describe('Forgotten Tribe: the islands without number discs', { timeout: GAME_TIMEOUT }, () => {
  it('blocks exactly the corners that touch no numbered hex, as the rules do', () => {
    const state = emptyBoard();
    const { model } = turnFor(state);
    const topo = topologyOf(state);
    let blockedLand = 0;
    topo.vertices.forEach((info, vertex) => {
      const numbered = info.hexes.some((hex) => state.board.layout.numbers[hex] !== null);
      expect(tribeSiteBlocked(model, vertex), `vertex ${vertex}`).toBe(!numbered);
      if (!numbered && islandsAt(model, vertex).length > 0) blockedLand += 1;
    });
    expect(blockedLand).toBeGreaterThan(0);
    const other = { ...model, profile: { ...model.profile, scenario: 'new-shores' as const } };
    expect(topo.vertices.some((_, vertex) => tribeSiteBlocked(other, vertex))).toBe(false);
  });

  it('never plans a settlement on an island without number discs', () => {
    const empty = emptyBoard();
    let checkedBoards = 0;
    for (const start of mainVertices(empty)) {
      const state = cloneState(empty);
      settle(state, SELF, start);
      const turn = turnFor(state);
      // 控制組：拿掉封鎖時，島嶼聚落計畫會瞄準沒有圓片的小島。
      const unblocked = islandSettlementPlans({ ...inputOf(turn), model: { ...turn.model, siteBlocked: undefined } });
      if (!unblocked.some((plan) => tribeSiteBlocked(turn.model, plan.vertex!))) continue;
      checkedBoards += 1;
      const targeted = turn.economy.plans.filter((plan) => plan.vertex !== null);
      expect(targeted.filter((plan) => tribeSiteBlocked(turn.model, plan.vertex!))).toEqual([]);
    }
    expect(checkedBoards).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 禮物估值
// ---------------------------------------------------------------------------

describe('Forgotten Tribe: the value of a gift', { timeout: GAME_TIMEOUT }, () => {
  const RATES: KindTable = { lumber: 4, brick: 4, wool: 4, grain: 4, ore: 4 };
  const MINE: KindTable = { lumber: 5, brick: 3, wool: 0, grain: 2, ore: 8 };

  it('counts how much a port improves the bank rates of the own production', () => {
    // 2:1 只改自己那一種：產能 × (1/2 − 1/4)。
    expect(portGain(RATES, MINE, 'ore')).toBeCloseTo(8 * 0.25, 10);
    expect(portGain(RATES, MINE, 'lumber')).toBeCloseTo(5 * 0.25, 10);
    expect(portGain(RATES, MINE, 'wool')).toBe(0);
    // 3:1 改所有匯率高於 3 的資源。
    expect(portGain(RATES, MINE, 'generic')).toBeCloseTo(18 * (1 / 3 - 1 / 4), 10);
    // 已經有 3:1：2:1 只多出從 3 到 2 的差，另一個 3:1 沒有用。
    const three: KindTable = { lumber: 3, brick: 3, wool: 3, grain: 3, ore: 3 };
    expect(portGain(three, MINE, 'ore')).toBeCloseTo(8 * (1 / 2 - 1 / 3), 10);
    expect(portGain(three, MINE, 'generic')).toBe(0);
    expect(portGain({ ...RATES, ore: 2 }, MINE, 'ore')).toBe(0);
    expect(portGain({ ...RATES, ore: 2 }, MINE, 'generic')).toBeCloseTo(10 * (1 / 3 - 1 / 4), 10);
  });

  it('values a marker at one point, a card at the development card base and a port by its rate gain', () => {
    const state = emptyBoard();
    const coastal = mainVertices(state).find((vertex) => {
      const board = cloneState(state);
      settle(board, SELF, vertex);
      return hasHarborSite(turnFor(board).model);
    })!;
    settle(state, SELF, coastal);
    const { model } = turnFor(state);
    const edge = giftsOf(state)[0]!.edge;
    expect(giftValue(model, { edge, kind: 'vp' } as never, RATES, MINE)).toBe(1);
    expect(giftValue(model, { edge, kind: 'devcard' } as never, RATES, MINE)).toBe(0.55);
    const port = { edge, kind: 'port', harbor: 'ore' } as never;
    expect(giftValue(model, port, RATES, MINE)).toBeCloseTo(2 * 0.07 * 2, 10);
    // 沒有海岸建築：港口只能先暫存，打對折。
    const none = turnFor(emptyBoard()).model;
    expect(hasHarborSite(none)).toBe(false);
    expect(giftValue(none, port, RATES, MINE)).toBeCloseTo(2 * 0.07, 10);
  });

  it('knows where a harbor could go, as the rules do', () => {
    const empty = emptyBoard();
    let withSite = 0;
    let withoutSite = 0;
    for (const vertex of mainVertices(empty)) {
      const state = cloneState(empty);
      settle(state, SELF, vertex);
      const expected = legalHarborEdges(state, SELF);
      expect(hasHarborSite(turnFor(state).model), `vertex ${vertex}`).toBe(expected.length > 0);
      if (expected.length === 0) {
        withoutSite += 1;
        continue;
      }
      withSite += 1;
      // 旁邊已經有港口（與可放的邊共用路口）時，就放不下了。
      for (const edge of expected) {
        if (legalHarborEdges(state, SELF).includes(edge)) state.board.layout.harbors.push({ edge, type: 'generic' });
      }
      expect(legalHarborEdges(state, SELF)).toEqual([]);
      expect(hasHarborSite(turnFor(state).model), `vertex ${vertex} taken`).toBe(false);
    }
    expect(withSite).toBeGreaterThan(0);
    expect(withoutSite).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 禮物航線與計畫
// ---------------------------------------------------------------------------

describe('Forgotten Tribe: gift routes', { timeout: GAME_TIMEOUT }, () => {
  it('matches the rules on sampled games, for every seat', () => {
    let compared = 0;
    let withOwnShips = 0;
    for (const setupMode of SETUP_MODES) {
      const states = actionStates(PROFILE, setupMode, 24).filter((_, index) => index % 3 === 0);
      for (const [index, state] of states.entries()) {
        for (const [seat, player] of state.players.entries()) {
          const forced = cloneState(state);
          forceTurn(forced, seat, 'action');
          const expected = rulesDistances(forced, player.id, 3);
          expect(sortedEntries(botDistances(forced, player.id, 3)), `${setupMode} #${index} ${player.id}`).toEqual(
            sortedEntries(expected),
          );
          compared += expected.size;
          if (forced.board.roads.some((piece) => piece?.ship && piece.player === player.id)) withOwnShips += 1;
        }
      }
    }
    expect(compared).toBeGreaterThan(0);
    expect(withOwnShips).toBeGreaterThan(0);
  });

  it('is accepted ship by ship and takes the gift with the last one, on sampled games', () => {
    let sailed = 0;
    let longer = 0;
    for (const setupMode of SETUP_MODES) {
      for (const state of actionStates(PROFILE, setupMode, 24)) {
        for (const [seat, player] of state.players.entries()) {
          const forced = cloneState(state);
          forced.result = null;
          forceTurn(forced, seat, 'action');
          forced.windowId += 1;
          const turn = turnFor(forced, player.id);
          for (const plan of giftPlans(turn)) {
            sailRoute(cloneState(forced), player.id, plan.ships!, `${setupMode} ${player.id} seq ${forced.seq}`);
            sailed += 1;
            if (plan.ships!.length > 1) longer += 1;
          }
        }
      }
    }
    expect(sailed).toBeGreaterThan(0);
    expect(longer).toBeGreaterThan(0);
  });

  it('reuses own ships that no longer reach a building, and stops at an opponent building between them', () => {
    const { state, route, edge } = giftBoard(3);
    // 只放中間那艘：它接不回建築，但第一艘接上之後可以沿著它走。
    ship(state, SELF, route[1]!);
    const plan = giftPlans(turnFor(state))[0]!;
    expect(plan.ships!.length).toBeLessThanOrEqual(2);
    expect(plan.ships).not.toContain(route[1]);
    expect(sortedEntries(botDistances(state, SELF, 3))).toEqual(sortedEntries(rulesDistances(state, SELF, 3)));
    sailRoute(cloneState(state), SELF, plan.ships!, 'detached');
    // 對手在第二艘船的兩端蓋建築：那艘船幫不上忙，答案仍和規則端相同。
    const topo = topologyOf(state);
    for (const end of topo.edges[route[1]!]!.vertices) {
      const walled = cloneState(state);
      settle(walled, 'p2', end);
      expect(sortedEntries(botDistances(walled, SELF, 4))).toEqual(sortedEntries(rulesDistances(walled, SELF, 4)));
    }
    expect(giftTarget(plan)).toBe(edge);
  });

  it('does not end on a gift edge next to the pirate or one that is occupied', () => {
    const { state, edge } = giftBoard(1);
    expect(giftPlans(turnFor(state)).map(giftTarget)).toEqual([edge]);
    const pirate = cloneState(state);
    pirate.board.pirate = topologyOf(pirate).edges[edge]!.hexes[0]!;
    expect(botDistances(pirate, SELF, 4).has(edge)).toBe(false);
    expect(rulesDistances(pirate, SELF, 4).has(edge)).toBe(false);
    ship(state, 'p2', edge);
    expect(botDistances(state, SELF, 4).has(edge)).toBe(false);
  });

  it('costs only ships and scores the gift value over the rounds needed', () => {
    const { state, edge, route } = giftBoard(2);
    setHand(state, SELF, {});
    const turn = turnFor(state);
    const plan = giftPlans(turn)[0]!;
    expect(plan).toMatchObject({
      vertex: null,
      roads: [],
      ships: route,
      cost: { lumber: 2, wool: 2 },
      nextCost: SHIP_COST,
      value: 1,
      immediate: false,
    });
    expect(giftTarget(plan)).toBe(edge);
    const { hand, yield: mine, rates, kinds } = turn.economy;
    expect(plan.eta).toBeCloseTo(etaRounds(hand, plan.cost, mine, rates, 3, kinds) + 2 * 0.35, 10);
    expect(plan.score).toBeCloseTo(plan.value / (1 + plan.eta), 10);
  });

  it('is immediate only when the next ship takes a marker', () => {
    expect(giftPlans(turnFor(giftBoard(1, 'vp').state))[0]).toMatchObject({ immediate: true, value: 1 });
    expect(giftPlans(turnFor(giftBoard(1, 'devcard').state))[0]).toMatchObject({ immediate: false, value: 0.55 });
    expect(giftPlans(turnFor(giftBoard(2, 'vp').state))[0]).toMatchObject({ immediate: false });
    const port = giftBoard(1, 'port').state;
    setGifts(port, giftsOf(port).map((gift) => ({ ...gift, harbor: 'generic' as const })));
    expect(giftPlans(turnFor(port))[0]).toMatchObject({ immediate: false });
  });

  it('skips a port that would not improve any rate', () => {
    const { state } = giftBoard(1, 'port');
    const turn = turnFor(state);
    const made = playerYield(turn.model, SELF, true);
    const missing = RESOURCES.find((resource) => made[resource] === 0)!;
    setGifts(state, [{ ...giftsOf(state)[0]!, kind: 'port', harbor: missing }]);
    expect(giftPlans(turnFor(state))).toEqual([]);
    const has = RESOURCES.find((resource) => made[resource] > 0)!;
    setGifts(state, [{ ...giftsOf(state)[0]!, kind: 'port', harbor: has }]);
    expect(giftPlans(turnFor(state))).toHaveLength(1);
  });

  it('keeps the three best gifts', () => {
    let crowded = 0;
    for (const state of shipBoards(PROFILE, 120)) {
      const turn = turnFor(state);
      const routes = giftRoutes(turn.model, 4).filter(
        (route) => giftValue(turn.model, route.gift, turn.economy.rates, playerYield(turn.model, SELF, true)) > 0,
      );
      const plans = tribeGiftPlans(inputOf(turn));
      expect(plans).toHaveLength(Math.min(3, routes.length));
      if (routes.length <= 3) continue;
      crowded += 1;
      const players = state.players.length;
      const { hand, yield: mine, rates, kinds } = turn.economy;
      const scores = routes.map((route) => {
        const value = giftValue(turn.model, route.gift, rates, playerYield(turn.model, SELF, true));
        const cost = { lumber: route.ships.length, wool: route.ships.length };
        return value / (1 + etaRounds(hand, cost, mine, rates, players, kinds) + route.ships.length * 0.35);
      });
      const best = scores.sort((a, b) => b - a).slice(0, 3);
      plans.forEach((plan, index) => expect(plan.score).toBeCloseTo(best[index]!, 10));
    }
    expect(crowded).toBeGreaterThan(0);
  });

  it('lets easy plan at most three ships and standard four', () => {
    const { state, edge } = giftBoard(4);
    expect(giftPlans(turnFor(state, SELF, 'standard')).map(giftTarget)).toEqual([edge]);
    expect(giftPlans(turnFor(state, SELF, 'easy'))).toEqual([]);
    const three = giftBoard(3);
    expect(giftPlans(turnFor(three.state, SELF, 'easy')).map(giftTarget)).toEqual([three.edge]);
    // 一座大島聚落到最近的禮物邊至少 3 艘：spec §4.5 寫的 2 艘會讓 easy 永遠起不了步。
    const empty = emptyBoard();
    const shortest = mainVertices(empty).map((start) => {
      const board = cloneState(empty);
      settle(board, SELF, start);
      return Math.min(Infinity, ...giftRoutes(turnFor(board).model, 6).map((route) => route.ships.length));
    });
    expect(Math.min(...shortest)).toBe(3);
  });

  it('needs as many ships in stock as the route', () => {
    const { state } = giftBoard(2);
    const turn = turnFor(state);
    const withShips = (ships: number) =>
      tribeGiftPlans({ ...inputOf(turn), base: { ...turn.economy, left: { ...turn.economy.left, ships } } });
    expect(withShips(2)).toHaveLength(1);
    expect(withShips(1)).toEqual([]);
    expect(withShips(0)).toEqual([]);
  });

  for (const level of LEVELS) {
    it(`builds the route ship by ship and takes the gift (${level})`, () => {
      const board = giftBoard(3);
      let state = board.state;
      setHand(state, SELF, { lumber: 3, wool: 3 });
      const rng = seededRng(1);
      const taken: unknown[] = [];
      for (const remaining of [3, 2, 1]) {
        const turn = turnFor(state, SELF, level);
        const plan = giftPlans(turn)[0]!;
        expect(plan.ships).toHaveLength(remaining);
        const command = seafarersPlanStep(turn, plan)!;
        expect(command).toEqual({ type: 'build.ship', edge: plan.ships![0] });
        const outcome = applyCommand(state, SELF, command, rng);
        expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
        if (!outcome.ok) return;
        state = outcome.state;
        taken.push(...outcome.events.filter((event) => event.type === 'tribe.gift').map((event) => event.params));
      }
      expect(taken).toEqual([expect.objectContaining({ playerId: SELF, edge: board.edge, gift: 'vp' })]);
      expect(giftPlans(turnFor(state, SELF, level))).toEqual([]);
    });
  }

  it('does not step when the next ship is not legal', () => {
    const { state } = giftBoard(2);
    const turn = turnFor(state);
    const plan = giftPlans(turn)[0]!;
    expect(seafarersPlanStep(turn, { ...plan, ships: [plan.ships![1]!] })).toBeNull();
  });

  it('is what the standard bot builds when it is the main plan', () => {
    const { state } = giftBoard(1);
    setHand(state, SELF, { lumber: 1, wool: 1 });
    const plan = turnFor(state).economy.plans[0]!;
    expect(plan.kind).toBe(TRIBE_GIFT);
    expect(createBotPolicy('standard').decide(viewFor(state, SELF), contextOf(SELF))).toEqual({
      type: 'build.ship',
      edge: plan.ships![0],
    });
  });

  it('follows the plan with the free ships of Road Building', () => {
    const { state } = giftBoard(2);
    state.pending = { kind: 'freeRoads', actor: SELF, remaining: 2, granted: 2 };
    for (const level of LEVELS) {
      const turn = turnFor(state, SELF, level);
      const plan = giftPlans(turn)[0]!;
      const only = Object.create(turn, { economy: { value: { ...turn.economy, plans: [plan] } } }) as TurnContext;
      const candidates = seafarersFreeRouteCandidates(only);
      const step = candidates.find(({ item }) => item.type === 'build.ship' && (item as unknown as { edge: number }).edge === plan.ships![0])!;
      expect(step.score).toBeCloseTo(100 + plan.score, 10);
      // 不在路徑上的船依離禮物邊的遠近給分，離得夠近的分數大於 0。
      expect(candidates.some(({ item, score }) => item.type === 'build.ship' && score > 0 && score < 100)).toBe(true);
    }
  });

  it('belongs to the Forgotten Tribe only', () => {
    const { state } = giftBoard(2);
    const turn = turnFor(state);
    expect(tribeGiftPlans(inputOf(turn)).length).toBeGreaterThan(0);
    const other = { ...turn.model, profile: { ...turn.model.profile, scenario: 'new-shores' as const } };
    expect(tribeGiftPlans({ ...inputOf(turn), model: other })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 移船
// ---------------------------------------------------------------------------

interface Move {
  readonly from: number;
  readonly to: number;
  readonly score: number;
}

const movesOf = (candidates: readonly { item: BotCommand; score: number }[]): Move[] =>
  candidates.flatMap(({ item, score }) =>
    item.type === 'ship.move'
      ? [{ from: (item as unknown as { from: number }).from, to: (item as unknown as { to: number }).to, score }]
      : [],
  );

const movableOf = (turn: TurnContext) => moduleHints(turn.view.hints, 'seafarers')!.movableShips;

const sameMove = (a: Move) => (b: Move) => a.from === b.from && a.to === b.to;

/**
 * 固定種子的隨機航線盤面：p1 在大島有一到兩座聚落，沿規則端的合法邊隨機造 2–7 艘船（不放上禮物邊），
 * 移船、分岔與半途航線都會出現。
 */
function shipBoards(profileId: string, count: number): GameState[] {
  const empty = emptySeafarersGame(3, 0, 'action', profileId);
  const { model } = turnFor(empty);
  const gifts = new Set(((slotOf(empty).tribe?.gifts ?? []) as unknown as Gift[]).map((gift) => gift.edge));
  const starts = model.topo.vertices
    .map((_, vertex) => vertex)
    .filter((vertex) => islandsAt(model, vertex).includes(1) && isFreeSpot(model, vertex));
  const out: GameState[] = [];
  for (let seed = 1; out.length < count; seed++) {
    const rng = seededRng(seed);
    const state = cloneState(empty);
    settle(state, SELF, starts[rng.int(starts.length)]!);
    if (rng.int(2) === 0) {
      const free = starts.filter((vertex) => isFreeSpot(turnFor(state).model, vertex));
      settle(state, SELF, free[rng.int(free.length)]!);
    }
    for (let left = 2 + rng.int(6); left > 0; left--) {
      const legal = legalShipEdges(state, SELF).filter((edge) => !gifts.has(edge));
      if (legal.length === 0) break;
      ship(state, SELF, legal[rng.int(legal.length)]!);
    }
    out.push(state);
  }
  return out;
}

/** p1 兩座大島聚落，各造一條只差一艘就到不同禮物的航線。 */
function twoRouteBoards(limit = 40): GameState[] {
  const empty = emptyBoard();
  const routesFrom = mainVertices(empty).flatMap((start) => {
    const state = cloneState(empty);
    settle(state, SELF, start);
    return giftRoutes(turnFor(state).model, 4).map((route) => ({ start, route }));
  });
  const out: GameState[] = [];
  for (const [index, first] of routesFrom.entries()) {
    for (const second of routesFrom.slice(index + 1)) {
      if (out.length >= limit) return out;
      if (first.route.gift.edge === second.route.gift.edge) continue;
      if (first.route.ships.some((edge) => second.route.ships.includes(edge))) continue;
      const state = cloneState(empty);
      settle(state, SELF, first.start);
      if (second.start !== first.start) {
        if (!isFreeSpot(turnFor(state).model, second.start)) continue;
        settle(state, SELF, second.start);
      }
      for (const edge of [...first.route.ships.slice(0, -1), ...second.route.ships.slice(0, -1)]) ship(state, SELF, edge);
      out.push(state);
    }
  }
  return out;
}

/** 移船之後的盤面（只搬棋子，不跑指令）。 */
function movedState(state: GameState, move: Move): GameState {
  const moved = cloneState(state);
  moved.board.roads[move.to] = moved.board.roads[move.from]!;
  moved.board.roads[move.from] = null;
  return moved;
}

/** 禮物只差一艘就到，另有一艘不在路徑上、可以直接移到禮物邊的船（`loose`）。 */
function looseShipBoard(kind: 'vp' | 'devcard' = 'vp'): { state: GameState; loose: number; edge: number } {
  const board = giftBoard(1, kind);
  for (const loose of legalShipEdges(board.state, SELF)) {
    if (loose === board.edge) continue;
    const state = cloneState(board.state);
    ship(state, SELF, loose);
    const turn = turnFor(state);
    if (movableOf(turn).find((movable) => movable.edge === loose)?.targets.includes(board.edge)) {
      return { state, loose, edge: board.edge };
    }
  }
  throw new Error('no board with a loose ship that can reach a gift');
}

describe('Forgotten Tribe: moving a ship onto a gift', { timeout: GAME_TIMEOUT }, () => {
  for (const level of LEVELS) {
    for (const [kind, value] of [['vp', 1], ['devcard', 0.55]] as const) {
      it(`offers the move worth the ${kind} gift and the rules take it (${level})`, () => {
        const { state, loose, edge } = looseShipBoard(kind);
        const turn = turnFor(state, SELF, level);
        const move = movesOf(seafarersActions(turn)).find((entry) => entry.from === loose && entry.to === edge)!;
        expect(move).toEqual({ from: loose, to: edge, score: value });
        const outcome = applyCommand(state, SELF, { type: 'ship.move', from: loose, to: edge }, seededRng(1));
        expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
        if (!outcome.ok) return;
        expect(outcome.events.filter((event) => event.type === 'tribe.gift').map((event) => event.params.edge)).toEqual([edge]);
      });
    }

    it(`moves the ship when there is nothing better to do (${level})`, () => {
      const { state, edge } = looseShipBoard();
      setHand(state, SELF, {});
      const command = createBotPolicy(level).decide(viewFor(state, SELF), contextOf(SELF));
      expect(command).toMatchObject({ type: 'ship.move', to: edge });
    });
  }

  it('keeps island moves away from easy', () => {
    let standardIsland = 0;
    let easyGift = 0;
    for (const state of shipBoards(PROFILE, 120)) {
      const gifts = new Set(giftsOf(state).map((gift) => gift.edge));
      standardIsland += movesOf(seafarersActions(turnFor(state, SELF, 'standard'))).filter((move) => !gifts.has(move.to)).length;
      for (const move of movesOf(seafarersActions(turnFor(state, SELF, 'easy')))) {
        expect(gifts.has(move.to), `easy ${move.from} -> ${move.to}`).toBe(true);
        easyGift += 1;
      }
    }
    expect(standardIsland).toBeGreaterThan(0);
    expect(easyGift).toBeGreaterThan(0);
  });

  it('leaves easy without any ship move in New Shores', () => {
    let standard = 0;
    for (const state of shipBoards('sf-new-shores-2025', 80)) {
      standard += movesOf(seafarersActions(turnFor(state, SELF, 'standard'))).length;
      expect(movesOf(seafarersActions(turnFor(state, SELF, 'easy')))).toEqual([]);
    }
    expect(standard).toBeGreaterThan(0);
  });

  it('does not take a ship off another gift route', () => {
    let dropped = 0;
    for (const state of shipBoards(PROFILE, 120)) {
      const turn = turnFor(state);
      const before = rulesDistances(state, SELF, 4);
      const plans = giftPlans(turn);
      const open = movesOf(tribeGiftMoves(turn, []));
      const kept = movesOf(tribeGiftMoves(turn, plans));
      // 以規則端核對：保留的移法不拖長任何一條保護中的禮物航線；擋掉的移法確實拖長了某一條。
      const lengthens = (move: Move): boolean => {
        const after = rulesDistances(movedState(state, move), SELF, 4);
        return plans.some((plan) => {
          const target = giftTarget(plan);
          return target !== move.to && (after.get(target) ?? Infinity) > before.get(target)!;
        });
      };
      for (const move of open) {
        expect(kept.some(sameMove(move)), `${move.from} -> ${move.to}`).toBe(!lengthens(move));
      }
      dropped += open.length - kept.length;
      // `seafarersActions` 套用同一份保護。
      const offered = movesOf(seafarersActions(turn));
      for (const move of open.filter((entry) => !kept.some(sameMove(entry)))) expect(offered.some(sameMove(move))).toBe(false);
    }
    expect(dropped).toBeGreaterThan(0);
  });

  it('does not take a ship off an island plan for a gift', () => {
    let dropped = 0;
    for (const state of shipBoards(PROFILE, 600)) {
      const turn = turnFor(state);
      const islands = turn.economy.plans.filter((plan) => plan.kind === ISLAND_SETTLEMENT);
      if (islands.length === 0) continue;
      const offered = movesOf(seafarersActions(turn));
      const gifts = new Set(giftsOf(state).map((gift) => gift.edge));
      for (const move of movesOf(tribeGiftMoves(turn, giftPlans(turn)))) {
        expect(gifts.has(move.to)).toBe(true);
        const after = searchShips(turnFor(movedState(state, move)).model, SELF, 4).distance;
        const lengthens = islands.some((plan) => after[plan.vertex!]! > plan.ships!.length);
        expect(offered.some(sameMove(move)), `${move.from} -> ${move.to}`).toBe(!lengthens);
        if (lengthens) dropped += 1;
      }
    }
    expect(dropped).toBeGreaterThan(0);
  });

  it('protects the routes it could still finish when every ship is on the board', () => {
    let dropped = 0;
    for (const state of twoRouteBoards()) {
      const turn = turnFor(state);
      // 存量用完：經濟裡沒有任何禮物計畫，移船仍以「存量 + 1」保護一艘就到的禮物。
      const economy = {
        ...turn.economy,
        left: { ...turn.economy.left, ships: 0 },
        plans: turn.economy.plans.filter((plan) => plan.kind !== TRIBE_GIFT),
      };
      const stuck = Object.create(turn, { economy: { value: economy } }) as TurnContext;
      const near = tribeGiftPlans({ ...inputOf(stuck), base: { ...economy, left: { ...economy.left, ships: 1 } } });
      const offered = movesOf(seafarersActions(stuck));
      for (const move of movesOf(tribeGiftMoves(stuck, []))) {
        if (!lengthensRoute(turn.model, near, move.from, move.to)) continue;
        dropped += 1;
        expect(offered.some(sameMove(move))).toBe(false);
      }
    }
    expect(dropped).toBeGreaterThan(0);
  });

  it('does not take a ship off a gift route for an island plan', () => {
    let dropped = 0;
    for (const state of shipBoards(PROFILE, 300)) {
      const turn = turnFor(state);
      const plans = giftPlans(turn);
      if (plans.length === 0) continue;
      // 存量夠時禮物保護讀 `economy.plans`；控制組拿掉其中的禮物計畫。
      expect(turn.economy.left.ships).toBeGreaterThanOrEqual(4);
      const blindEconomy = { ...turn.economy, plans: turn.economy.plans.filter((plan) => plan.kind !== TRIBE_GIFT) };
      const blind = Object.create(turn, { economy: { value: blindEconomy } }) as TurnContext;
      const gifts = new Set(giftsOf(state).map((gift) => gift.edge));
      const island = (acting: TurnContext) => movesOf(seafarersActions(acting)).filter((move) => !gifts.has(move.to));
      const kept = island(turn);
      const before = rulesDistances(state, SELF, 4);
      for (const move of island(blind)) {
        const after = rulesDistances(movedState(state, move), SELF, 4);
        const lengthens = plans.some((plan) => (after.get(giftTarget(plan)) ?? Infinity) > before.get(giftTarget(plan))!);
        expect(kept.some(sameMove(move)), `${move.from} -> ${move.to}`).toBe(!lengthens);
        if (lengthens) dropped += 1;
      }
    }
    expect(dropped).toBeGreaterThan(0);
  });

  it('keeps the longest road it holds', () => {
    const board = looseShipBoard();
    const state = board.state;
    // 再接出一段長航線，移走一艘船之後仍有 5 段以上。
    for (let added = 0; added < 8; added++) {
      const next = legalShipEdges(state, SELF).find(
        (edge) =>
          edge !== board.edge &&
          routeLength(turnFor(state).model, SELF, [], [edge]) > routeLength(turnFor(state).model, SELF),
      );
      if (next === undefined) break;
      ship(state, SELF, next);
    }
    const turn = turnFor(state);
    const movable = movableOf(turn).filter((entry) => entry.targets.includes(board.edge));
    expect(movable.length).toBeGreaterThan(0);
    const afterOf = (from: number): number =>
      routeLength(turnFor(movedState(state, { from, to: board.edge, score: 0 })).model, SELF);
    const longest = Math.max(...movable.map((entry) => afterOf(entry.edge)));
    expect(longest).toBeGreaterThanOrEqual(5);
    const offered = (holder: string | null, rival: number) => {
      const view = {
        ...turn.view,
        awards: { ...turn.view.awards, longestRoad: holder },
        players: turn.view.players.map((player) => (player.id === 'p2' ? { ...player, longestRoadLength: rival } : player)),
      };
      return movesOf(tribeGiftMoves(Object.create(turn, { view: { value: view } }) as TurnContext, []))
        .filter((move) => move.to === board.edge)
        .map((move) => move.from);
    };
    const all = movable.map((entry) => entry.edge);
    // 沒持有獎勵時不管長度。
    expect(offered(null, 20)).toEqual(all);
    expect(offered('p2', 20)).toEqual(all);
    // 持有時：平手保住獎勵；被超過就不移。
    for (const rival of [0, longest, longest + 1]) {
      expect(offered(SELF, rival), `rival ${rival}`).toEqual(all.filter((from) => afterOf(from) >= Math.max(5, rival)));
    }
    expect(offered(SELF, longest)).not.toEqual([]);
    expect(offered(SELF, longest + 1)).toEqual([]);
  });

  it('does not keep the award with fewer than five segments', () => {
    const { state, loose, edge } = looseShipBoard();
    const turn = turnFor(state);
    const view = { ...turn.view, awards: { ...turn.view.awards, longestRoad: SELF } };
    expect(routeLength(turn.model, SELF)).toBeLessThan(5);
    const holding = Object.create(turn, { view: { value: view } }) as TurnContext;
    expect(movesOf(tribeGiftMoves(holding, [])).filter((move) => move.from === loose && move.to === edge)).toEqual([]);
  });

  it('does not move for a port that improves no rate, and belongs to the Forgotten Tribe only', () => {
    const { state, edge } = looseShipBoard();
    const made = playerYield(turnFor(state).model, SELF, true);
    const missing = RESOURCES.find((resource) => made[resource] === 0)!;
    setGifts(state, [{ edge, kind: 'port', harbor: missing }]);
    expect(movesOf(tribeGiftMoves(turnFor(state), []))).toEqual([]);
    const has = RESOURCES.find((resource) => made[resource] > 0)!;
    setGifts(state, [{ edge, kind: 'port', harbor: has }]);
    const turn = turnFor(state);
    expect(movesOf(tribeGiftMoves(turn, [])).length).toBeGreaterThan(0);
    const other = { ...turn.model, profile: { ...turn.model.profile, scenario: 'new-shores' as const } };
    expect(tribeGiftMoves(Object.create(turn, { model: { value: other } }) as TurnContext, [])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// harbor.place
// ---------------------------------------------------------------------------

/** 取樣局面上佈置禮物港口 frame，並給行動者指定的暫存港口。 */
function harborStates(held: (state: GameState, actor: string) => HarborType[]): { state: GameState; actor: string }[] {
  const out: { state: GameState; actor: string }[] = [];
  for (const setupMode of SETUP_MODES) {
    for (const sample of actionStates(PROFILE, setupMode, 40, 5)) {
      const state = cloneState(sample);
      if (!stageHarbor(state)) continue;
      const actor = state.players[state.turn.seat]!.id;
      slotOf(state).tribe!.held[actor] = held(state, actor);
      out.push({ state, actor });
    }
  }
  return out;
}

describe('Forgotten Tribe: placing a gift harbor', { timeout: GAME_TIMEOUT }, () => {
  const produced = (state: GameState, actor: string) => playerYield(turnFor(state, actor).model, actor, true);

  /** 弱的 2:1 在前、產量最高那種的 2:1 在後。 */
  const weakFirst = (state: GameState, actor: string): HarborType[] => {
    const made = produced(state, actor);
    const order = [...RESOURCES].sort((a, b) => made[a] - made[b]);
    return [order[0]!, order[order.length - 1]!];
  };

  it('picks the harbor matching the highest own production', () => {
    let checkedStates = 0;
    for (const { state, actor } of harborStates(weakFirst)) {
      const turn = turnFor(state, actor);
      const rates = turn.economy.rates;
      const made = produced(state, actor);
      const [weak, strong] = weakFirst(state, actor);
      if (portGain(rates, made, strong!) <= portGain(rates, made, weak!)) continue;
      checkedStates += 1;
      expect(createBotPolicy('standard').decide(turn.view, contextOf(actor))).toMatchObject({
        type: 'harbor.place',
        harbor: strong,
      });
    }
    expect(checkedStates).toBeGreaterThan(0);
  });

  it('leaves as many later harbor edges open as possible, then takes the lower edge', () => {
    let decided = 0;
    for (const { state, actor } of harborStates(() => ['generic'])) {
      const legal = legalHarborEdges(state, actor);
      const topo = topologyOf(state);
      const openAfter = (edge: number): number => {
        const placed = cloneState(state);
        placed.board.layout.harbors.push({ edge, type: 'generic' });
        return legalHarborEdges(placed, actor).length;
      };
      const best = Math.max(...legal.map(openAfter));
      const expected = Math.min(...legal.filter((edge) => openAfter(edge) === best));
      if (expected === Math.min(...legal)) continue;
      decided += 1;
      expect(topo.edges[expected]).toBeDefined();
      expect(createBotPolicy('standard').decide(viewFor(state, actor), contextOf(actor))).toEqual({
        type: 'harbor.place',
        edge: expected,
        harbor: 'generic',
      });
    }
    expect(decided).toBeGreaterThan(0);
  });

  for (const level of LEVELS) {
    it(`answers the frame from the strategy and the rules accept it (${level})`, () => {
      const states = harborStates(weakFirst);
      expect(states.length).toBeGreaterThan(0);
      for (const { state, actor } of states) {
        const instrument = createPolicyInstrument();
        const policy = createBotPolicy(level, { modules: instrument.wrap(botModulesOf(requireProfile(PROFILE))) });
        const command = decideAndApply(state, policy, actor, `${level} harbor`)!;
        expect(command.type).toBe('harbor.place');
        expect(instrument.observe({ actor, command })).toBe('answerFrame');
      }
    });
  }

  it('answers only as the first responder', () => {
    const [{ state, actor }] = harborStates(() => ['generic']) as [{ state: GameState; actor: string }];
    const other = state.players.find((player) => player.id !== actor)!.id;
    const frame = viewFor(state, other).pending!;
    expect(seafarersAnswerFrame(turnFor(state, other), frame as never)).toBeNull();
    const turn = turnFor(state, actor);
    expect(seafarersAnswerFrame(turn, turn.view.pending as never)).toMatchObject({ type: 'harbor.place' });
    // 輪不到自己時，即使 hints 帶著選項也不作答。
    const waiting = Object.create(turn, { ctx: { value: { ...turn.ctx, selfId: other } } }) as TurnContext;
    expect(seafarersAnswerFrame(waiting, turn.view.pending as never)).toBeNull();
  });

  it('leaves the frame to the duty when there is no choice to read', () => {
    const [{ state, actor }] = harborStates(() => ['generic']) as [{ state: GameState; actor: string }];
    const turn = turnFor(state, actor);
    const frame = turn.view.pending as never;
    const view = { ...turn.view, hints: { ...turn.view.hints!, modules: {} } };
    expect(seafarersAnswerFrame(Object.create(turn, { view: { value: view } }) as TurnContext, frame)).toBeNull();
  });
});
