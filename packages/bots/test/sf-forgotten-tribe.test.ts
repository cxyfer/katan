/**
 * 世外部落的 bot（劇本 bot spec §5.4、§7，切片 SB4）：B-GAME、B-POLICY-SEA、Q2 與固定盤面。
 *
 * - B-GAME：見 `sf-scenario-game.ts`；沒有結束原因（達到目標分）。B-POLICY-SEA 另外依指令類型核對劇本船路計畫
 *   與禮物移船（`planProblems`）。
 * - Q2（profile 合計，只在 `BOTS_SEEDS=10`、即 5 個劇本種子時斷言；其他時候只印計數）：平均每局 `tribe.gift`
 *   ≥ 1.5 次、禮物港口由策略作答至少 1 次；easy 與 standard 座位各自至少有一次造船或移船拿到禮物。
 * - I9：小島封鎖、禮物估值、禮物航線（與規則端比對、依計畫逐步放置）、禮物計畫、為禮物蓋的沿海聚落、移船拿
 *   禮物、`harbor.place`。
 */

import { describe, expect, it } from 'vitest';
import {
  actionHints,
  applyCommand,
  BASE_AWARD_RULES,
  projectGame,
  recomputeAwards,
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
import { pirateTargets } from '../../rules/src/modules/seafarers/pirate.ts';
import { legalShipEdges } from '../../rules/src/modules/seafarers/ships.ts';
import { legalHarborEdges } from '../../rules/src/modules/seafarers/tribe.ts';
import { forceTurn, setHand } from '../../rules/test/helpers.ts';
import { emptySeafarersGame, road as buildRoad, settle, ship } from '../../rules/test/seafarers-helpers.ts';
import { isFreeSpot, isLandHex, playerYield, roadPath, routeLength } from '../src/board.ts';
import { etaRounds, PIP_VALUE, settlementSpotValue, type KindTable, type Plan } from '../src/economy.ts';
import { fallbackPolicy } from '../src/fallback.ts';
import { turnContext } from '../src/heuristic.ts';
import { botModulesOf } from '../src/modules/registry.ts';
import type { TurnContext } from '../src/modules/types.ts';
import { seafarersActions, seafarersFreeRouteCandidates } from '../src/modules/seafarers/actions.ts';
import { pirateOptions, seafarersPreroll } from '../src/modules/seafarers/bandit.ts';
import { seafarersAnswerFrame } from '../src/modules/seafarers/frames.ts';
import {
  ACCESS_WEIGHT,
  claimedIslands,
  COAST_SETTLEMENT,
  coastSettlementPlans,
  hasLaunchPoint,
  ISLAND_SETTLEMENT,
  islandSettlementPlans,
  seaAccessValue,
  seafarersPlanStep,
} from '../src/modules/seafarers/plan.ts';
import {
  giftAccessValue,
  giftRoutes,
  giftTarget,
  giftValue,
  hasHarborSite,
  lengthensRoute,
  NO_HARBOR_SITE_FACTOR,
  noGiftRoute,
  PORT_PIP_VALUE,
  portGain,
  TRIBE_GIFT,
  tribeGiftMoves,
  tribeGiftPlans,
  tribeSiteBlocked,
  tribeWinningStep,
} from '../src/modules/seafarers/scenarios/tribe.ts';
import { moduleHints } from '../src/modules/view.ts';
import { createBotPolicy } from '../src/policy.ts';
import { islandsAt, searchShips } from '../src/sea.ts';
import type { BotCommand, BotLevel, OfferPhase } from '../src/types.ts';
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

/** `seat` 強制成行動者的投影，hints 才會給他。 */
function forcedView(state: GameState, seat: number) {
  const player = state.players[seat]!;
  const forced = cloneState(state);
  forced.result = null;
  forceTurn(forced, seat, 'action');
  forced.windowId += 1;
  const view = projectGame(forced, player.id, { hints: actionHints(forced, player.id) });
  return { view, hints: moduleHints(view.hints, 'seafarers')! };
}

/**
 * B-POLICY-SEA（劇本 bot spec §7.1）：每個座位強制成行動者，劇本船路計畫的下一步依指令類型核對——造船在
 * `legalShips`，移船候選的 `to` 在該船的 `movableShips` 目標內。
 */
function planProblems(state: GameState): string[] {
  const problems: string[] = [];
  for (const [seat, player] of state.players.entries()) {
    const { view, hints } = forcedView(state, seat);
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
    }
  }
  return problems;
}

/**
 * 移船候選的核對。移船候選很少出現（CI 種子的取樣點上一個也沒有），所以每一步都跑，只看盤面上有船的座位。
 */
function moveProblems(state: GameState): string[] {
  const problems: string[] = [];
  for (const [seat, player] of state.players.entries()) {
    if (!state.board.roads.some((piece) => piece?.ship && piece.player === player.id)) continue;
    const { view, hints } = forcedView(state, seat);
    if (hints.movableShips.length === 0) continue;
    for (const level of LEVELS) {
      const turn = turnContext(view, { ...contextOf(player.id), level }, level);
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
  const games = scenarioBGame(PROFILE, [undefined], {
    countStrategy: true,
    kits: [giftKit],
    sampleProblems: planProblems,
    stepProblems: moveProblems,
  });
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
    expect(checked.moves).toBeGreaterThan(0);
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

/**
 * p2 在不碰 p1 航線 `route` 的合法路口蓋聚落，再沿規則端的合法邊造到 `target`；其餘的船都不放在航線上。
 * 找不到 3 艘以內的造法時回 null。
 */
function opponentShipOn(state: GameState, target: number, route: readonly number[]): GameState | null {
  const topo = topologyOf(state);
  const onRoute = new Set(route.flatMap((edge) => [...topo.edges[edge]!.vertices]));
  for (const start of topo.vertices.map((_, vertex) => vertex)) {
    if (onRoute.has(start) || !isFreeSpot(turnFor(state, 'p2').model, start)) continue;
    const base = cloneState(state);
    settle(base, 'p2', start);
    const search = searchShips(turnFor(base, 'p2').model, 'p2', 2);
    const [a, b] = topo.edges[target]!.vertices;
    const from = search.distance[b]! < search.distance[a]! ? b : a;
    if (search.distance[from]! === Infinity) continue;
    const path = [...roadPath(search, from), target];
    if (path.slice(0, -1).some((edge) => route.includes(edge))) continue;
    for (const edge of path) {
      expect(legalShipEdges(base, 'p2')).toContain(edge);
      ship(base, 'p2', edge);
    }
    return base;
  }
  return null;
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

  it('reuses own ships that no longer reach a building', () => {
    const { state, route, edge } = giftBoard(3);
    // 只放中間那艘：它接不回建築，但第一艘接上之後可以沿著它走。
    ship(state, SELF, route[1]!);
    const plan = giftPlans(turnFor(state))[0]!;
    expect(plan.ships!.length).toBeLessThanOrEqual(2);
    expect(plan.ships).not.toContain(route[1]);
    expect(sortedEntries(botDistances(state, SELF, 3))).toEqual(sortedEntries(rulesDistances(state, SELF, 3)));
    sailRoute(cloneState(state), SELF, plan.ships!, 'detached');
    expect(giftTarget(plan)).toBe(edge);
  });

  it('needs more ships, or cannot get there, when an opponent builds on the route', () => {
    let blocked = 0;
    let built = 0;
    const empty = emptyBoard();
    const topo = topologyOf(empty);
    for (const start of mainVertices(empty)) {
      const settled = cloneState(empty);
      settle(settled, SELF, start);
      for (const { gift, ships } of giftRoutes(turnFor(settled).model, 6)) {
        // 開頭的路口離自己的聚落太近、中段多半在外海：先造好前段的船，合法的擋點才在剩下的路上。
        for (let prefix = Math.max(0, ships.length - 4); prefix < ships.length; prefix++) {
          const state = cloneState(settled);
          for (const edge of ships.slice(0, prefix)) ship(state, SELF, edge);
          const route = giftRoutes(turnFor(state).model, 4).find((entry) => entry.gift.edge === gift.edge);
          if (!route) continue;
          const line = [...ships.slice(0, prefix), ...route.ships];
          for (let index = 0; index + 1 < line.length; index++) {
            const ends: readonly number[] = topo.edges[line[index + 1]!]!.vertices;
            const vertex = topo.edges[line[index]!]!.vertices.find((end) => ends.includes(end))!;
            // 對手只能在合法的聚落位置蓋：陸地、有圓片、符合距離規則。
            if (!isFreeSpot(turnFor(state).model, vertex)) continue;
            const walled = cloneState(state);
            settle(walled, 'p2', vertex);
            const after = botDistances(walled, SELF, 4);
            expect(sortedEntries(after)).toEqual(sortedEntries(rulesDistances(walled, SELF, 4)));
            expect(after.get(gift.edge) ?? Infinity).toBeGreaterThanOrEqual(route.ships.length);
            if ((after.get(gift.edge) ?? Infinity) > route.ships.length) {
              blocked += 1;
              if (prefix > 0) built += 1;
            }
          }
        }
      }
      if (blocked >= 3 && built > 0) break;
    }
    expect(blocked).toBeGreaterThanOrEqual(3);
    expect(built).toBeGreaterThan(0);
  });

  it('goes around the pirate and opponent ships in the middle of a route', () => {
    const empty = emptyBoard();
    const hit = { pirate: 0, ship: 0 };
    for (const start of mainVertices(empty)) {
      const state = cloneState(empty);
      settle(state, SELF, start);
      const topo = topologyOf(state);
      for (const { gift, ships } of giftRoutes(turnFor(state).model, 4)) {
        const middle = ships.slice(1, -1);
        const check = (changed: GameState, closed: (edge: number) => boolean, kind: keyof typeof hit): void => {
          const after = botDistances(changed, SELF, 4);
          expect(sortedEntries(after)).toEqual(sortedEntries(rulesDistances(changed, SELF, 4)));
          const route = giftRoutes(turnFor(changed).model, 4).find((entry) => entry.gift.edge === gift.edge);
          expect(route?.ships.filter(closed) ?? []).toEqual([]);
          if ((after.get(gift.edge) ?? Infinity) > ships.length) hit[kind] += 1;
        };
        for (const edge of middle) {
          // 海盜只能停在海格（`pirateTargets`）。
          for (const hex of topo.edges[edge]!.hexes.filter((hex) => pirateTargets(state).includes(hex))) {
            const pirate = cloneState(state);
            pirate.board.pirate = hex;
            check(pirate, (at) => topo.edges[at]!.hexes.includes(hex), 'pirate');
          }
          // 對手的船要接得回自己的建築：從別處的合法聚落沿合法邊一艘艘造到這條邊。
          const occupied = opponentShipOn(state, edge, ships);
          if (occupied) check(occupied, (at) => occupied.board.roads[at]?.player === 'p2', 'ship');
        }
      }
      if (hit.pirate > 0 && hit.ship > 0) break;
    }
    expect(hit.pirate).toBeGreaterThan(0);
    expect(hit.ship).toBeGreaterThan(0);
  });

  it('has no gift edge the pirate can touch', () => {
    // 禮物邊都夾在陸地格與框之間，海盜（只停海格）碰不到；放上禮物邊就拿走禮物，所以禮物邊也不會被占用。
    // `giftRoutes` 對這兩種情況的檢查因此是不可達的防禦性檢查，這裡不用不可能的盤面去測。
    const state = emptyBoard();
    const { model } = turnFor(state);
    for (const { edge } of giftsOf(state)) {
      expect(topologyOf(state).edges[edge]!.hexes.map((hex) => isLandHex(model, hex))).toEqual([true]);
    }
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
// 為禮物蓋的沿海聚落
// ---------------------------------------------------------------------------

/** 大島海岸路口：一座聚落放在這裡時，到最近的禮物邊剛好 4 艘（standard 到得了、easy 到不了）。 */
const COAST_START = 31;
/** 大島內陸路口，以及擋住部分海岸的對手聚落位置：部分沿海點沒有島嶼出海價值，只有禮物價值。 */
const INLAND_START = 43;
const INLAND_RIVAL = 30;

/** p1 只有 `own` 一座聚落（`rival` 給 p2）；禮物都換成 VP 標記（價值固定 1），海盜移出盤面。 */
function coastBoard(own: number, rival?: number): GameState {
  const state = emptyBoard();
  state.board.pirate = null;
  setGifts(state, giftsOf(state).map(({ edge }): Gift => ({ edge, kind: 'vp' })));
  settle(state, SELF, own);
  if (rival !== undefined) settle(state, 'p2', rival);
  return state;
}

/** 照 `plan` 修路、蓋聚落之後，以規則端計算到最近禮物邊的最少船數（上限 `cap`）；到不了為 Infinity。 */
function shipsAfter(state: GameState, plan: Plan, cap: number): number {
  const after = cloneState(state);
  for (const edge of plan.roads) buildRoad(after, SELF, edge);
  settle(after, SELF, plan.vertex!);
  return Math.min(Infinity, ...rulesDistances(after, SELF, cap).values());
}

/** 沿海計畫的價值公式：聚落本身加 `ACCESS_WEIGHT` × 出海價值，依道路數打折。 */
function coastValue(turn: TurnContext, plan: Plan, access: number): number {
  const mine = playerYield(turn.model, SELF, true);
  const settlement = 1 + PIP_VALUE * settlementSpotValue(turn.model, plan.vertex!, turn.economy.weights, mine);
  return (settlement + ACCESS_WEIGHT * access) * 0.9 ** plan.roads.length;
}

const islandAccess = (turn: TurnContext, plan: Plan, cap: number): number =>
  seaAccessValue(turn.model, plan.vertex!, plan.roads, cap, turn.economy, playerYield(turn.model, SELF, true), claimedIslands(turn.model));

describe('Forgotten Tribe: a coastal settlement that reaches a gift', { timeout: GAME_TIMEOUT }, () => {
  const limited: readonly [string, BotLevel, Readonly<Record<string, number>>][] = [
    ['easy', 'easy', {}],
    ['standard with three ships left', 'standard', { ships: 3 }],
  ];
  for (const [label, level, left] of limited) {
    it(`plans one from a launch point that reaches no gift within the cap (${label})`, () => {
      const cap = 3;
      const state = coastBoard(COAST_START);
      const turn = turnFor(state, SELF, level);
      expect(hasLaunchPoint(turn.model)).toBe(true);
      expect(rulesDistances(state, SELF, cap).size).toBe(0);
      expect(noGiftRoute(turn.model, cap)).toBe(true);
      const input = { ...inputOf(turn), base: { ...turn.economy, left: { ...turn.economy.left, ...left } } };
      const plans = coastSettlementPlans(input);
      expect(plans.length).toBeGreaterThan(0);
      if (Object.keys(left).length === 0) {
        expect(turn.economy.plans.filter((plan) => plan.kind === COAST_SETTLEMENT)).toEqual(plans);
      }
      for (const plan of plans) {
        // 規則端：新聚落出發，`cap` 艘內拿得到禮物。
        const ships = shipsAfter(state, plan, cap);
        expect(ships, `v${plan.vertex}`).toBeLessThanOrEqual(cap);
        // 已有出發點時出海價值只算禮物（不算島嶼聚落）。
        expect(plan.value, `v${plan.vertex}`).toBeCloseTo(coastValue(turn, plan, 0.9 ** ships), 12);
        expect(plan.value).toBeGreaterThan(coastValue(turn, plan, 0));
      }
      // 盤面上確實有比禮物價值高的島嶼出海價值，上面的等式分得出兩者。
      expect(plans.some((plan) => islandAccess(turn, plan, cap) > 0.9 ** shipsAfter(state, plan, cap))).toBe(true);
    });
  }

  it('plans none while a gift is within the cap', () => {
    const state = coastBoard(COAST_START);
    const standard = turnFor(state);
    expect(Math.min(...rulesDistances(state, SELF, 4).values())).toBe(4);
    expect(noGiftRoute(standard.model, 4)).toBe(false);
    expect(coastSettlementPlans(inputOf(standard))).toEqual([]);
    // 先造一艘通往禮物的船，easy 也在 3 艘以內了。
    ship(state, SELF, giftRoutes(standard.model, 4)[0]!.ships[0]!);
    const easy = turnFor(state, SELF, 'easy');
    expect(Math.min(...rulesDistances(state, SELF, 3).values())).toBe(3);
    expect(coastSettlementPlans(inputOf(easy))).toEqual([]);
  });

  it('ignores the pirate in noGiftRoute, consistent with giftAccessValue, and ignores 0-value ports', () => {
    const state = coastBoard(COAST_START);
    const blocking = pirateTargets(state).find((hex) => {
      const blocked = cloneState(state);
      blocked.board.pirate = hex;
      return rulesDistances(blocked, SELF, 4).size === 0;
    });
    expect(blocking).toBeDefined();
    state.board.pirate = blocking!;
    const turn = turnFor(state);
    // 海盜只是暫時擋路時，`noGiftRoute` 與 `giftAccessValue` 一致不把現有港口視為無路可去。
    expect(noGiftRoute(turn.model, 4, turn.economy.rates, playerYield(turn.model, SELF, true))).toBe(false);
    expect(coastSettlementPlans(inputOf(turn))).toEqual([]);

    // 但若唯一到得了的禮物是價值 0 的港口（該資源產能為 0），則視為沒有可拿的禮物，仍規劃沿海聚落。
    const clear = coastBoard(COAST_START);
    const made = playerYield(turnFor(clear).model, SELF, true);
    const missing = RESOURCES.find((resource) => made[resource] === 0)!;
    setGifts(clear, giftsOf(clear).map(({ edge }): Gift => ({ edge, kind: 'port', harbor: missing })));
    const zeroTurn = turnFor(clear);
    expect(noGiftRoute(zeroTurn.model, 4, zeroTurn.economy.rates, made)).toBe(true);
    // 將直達範圍（4 艘內）以外的禮物換成 VP 標記，從出發點仍沒有有價值的禮物可拿，只能靠新建沿海聚落去拿。
    const directEdges = new Set(giftRoutes(zeroTurn.model, 4).map((r) => r.gift.edge));
    setGifts(
      clear,
      giftsOf(clear).map((g) => (directEdges.has(g.edge) ? g : ({ edge: g.edge, kind: 'vp' } as Gift))),
    );
    const mixedTurn = turnFor(clear);
    expect(noGiftRoute(mixedTurn.model, 4, mixedTurn.economy.rates, made)).toBe(true);
    expect(coastSettlementPlans(inputOf(mixedTurn)).length).toBeGreaterThan(0);
  });

  it('plans none once every gift is taken', () => {
    const state = coastBoard(COAST_START);
    setGifts(state, []);
    for (const level of LEVELS) {
      const turn = turnFor(state, SELF, level);
      expect(noGiftRoute(turn.model, 3), level).toBe(false);
      expect(coastSettlementPlans(inputOf(turn)), level).toEqual([]);
    }
  });

  it('counts the gifts before it has a launch point too, taking the better of the two values', () => {
    const seen = { giftOnly: 0, island: 0 };
    for (const state of [coastBoard(INLAND_START), coastBoard(INLAND_START, INLAND_RIVAL)]) {
      const turn = turnFor(state);
      expect(hasLaunchPoint(turn.model)).toBe(false);
      for (const plan of coastSettlementPlans(inputOf(turn))) {
        const gift = 0.9 ** shipsAfter(state, plan, 4);
        const island = islandAccess(turn, plan, 4);
        if (island === 0) seen.giftOnly += 1;
        if (island > gift && gift > 0) seen.island += 1;
        expect(plan.value, `v${plan.vertex}`).toBeCloseTo(coastValue(turn, plan, Math.max(island, gift)), 12);
      }
    }
    expect(seen.giftOnly).toBeGreaterThan(0);
    expect(seen.island).toBeGreaterThan(0);
  });

  it('values the gifts behind the pirate, which will move on', () => {
    const state = coastBoard(COAST_START);
    const turn = turnFor(state, SELF, 'easy');
    const plan = coastSettlementPlans(inputOf(turn))[0]!;
    const mine = playerYield(turn.model, SELF, true);
    const access = (at: TurnContext): number =>
      giftAccessValue(at.model, plan.vertex!, plan.roads, 3, at.economy.rates, mine);
    const blocking = pirateTargets(state).find((hex) => {
      const blocked = cloneState(state);
      blocked.board.pirate = hex;
      return shipsAfter(blocked, plan, 3) === Infinity;
    });
    expect(blocking).toBeDefined();
    const blocked = cloneState(state);
    blocked.board.pirate = blocking!;
    expect(access(turnFor(blocked, SELF, 'easy'))).toBe(access(turn));
    expect(access(turn)).toBeGreaterThan(0);
  });

  it('values a port behind the new settlement with the harbor site that settlement brings', () => {
    const state = coastBoard(INLAND_START);
    setGifts(state, giftsOf(state).map(({ edge }): Gift => ({ edge, kind: 'port', harbor: 'generic' })));
    const turn = turnFor(state);
    // 現在沒有可放港口的邊。
    expect(legalHarborEdges(state, SELF)).toEqual([]);
    expect(hasHarborSite(turn.model)).toBe(false);
    const mine = playerYield(turn.model, SELF, true);
    const full = PORT_PIP_VALUE * portGain(turn.economy.rates, mine, 'generic');
    expect(full).toBeGreaterThan(0);
    let sampled = 0;
    for (const vertex of mainVertices(state)) {
      const distance = turn.economy.search.distance[vertex]!;
      if (distance === 0 || distance > 2 || !isFreeSpot(turn.model, vertex)) continue;
      const roads = roadPath(turn.economy.search, vertex);
      const after = cloneState(state);
      for (const edge of roads) buildRoad(after, SELF, edge);
      settle(after, SELF, vertex);
      const ships = Math.min(Infinity, ...rulesDistances(after, SELF, 4).values());
      if (ships === Infinity) continue;
      sampled += 1;
      // 新聚落帶來港口位置，所以不打折。
      expect(legalHarborEdges(after, SELF).length, `v${vertex}`).toBeGreaterThan(0);
      const access = (at: TurnContext): number =>
        giftAccessValue(at.model, vertex, roads, 4, turn.economy.rates, mine);
      expect(access(turn), `v${vertex}`).toBeCloseTo(full * 0.9 ** ships, 12);
      // 新聚落旁的位置都被別的港口占掉時仍打折（匯率沿用原盤面的）。
      const occupied = cloneState(after);
      for (let edges = legalHarborEdges(occupied, SELF); edges.length > 0; edges = legalHarborEdges(occupied, SELF)) {
        occupied.board.layout.harbors.push({ ...occupied.board.layout.harbors[0]!, edge: edges[0]! });
      }
      const taken = cloneState(state);
      taken.board.layout.harbors = occupied.board.layout.harbors;
      expect(access(turnFor(taken)), `v${vertex}`).toBeCloseTo(full * NO_HARBOR_SITE_FACTOR * 0.9 ** ships, 12);
    }
    expect(sampled).toBeGreaterThan(0);
  });

  it('puts the planned roads on the board before looking for a ship route', () => {
    const state = coastBoard(INLAND_START);
    const turn = turnFor(state);
    // base 的道路搜尋到 `COAST_START` 的三條路沿著海岸，占掉那座聚落唯一出得去的海邊。
    const roads = roadPath(turn.economy.search, COAST_START);
    expect(roads).toEqual([59, 31, 37]);
    const mine = playerYield(turn.model, SELF, true);
    const access = (path: readonly number[]): number =>
      giftAccessValue(turn.model, COAST_START, path, 4, turn.economy.rates, mine);
    const after = cloneState(state);
    for (const edge of roads) buildRoad(after, SELF, edge);
    settle(after, SELF, COAST_START);
    expect(rulesDistances(after, SELF, 4).size).toBe(0);
    expect(access(roads)).toBe(0);
    // 同一座聚落不放那些路時，4 艘船到得了禮物。
    const bare = cloneState(state);
    settle(bare, SELF, COAST_START);
    expect(Math.min(...rulesDistances(bare, SELF, 4).values())).toBe(4);
    expect(access([])).toBeCloseTo(0.9 ** 4, 12);
  });

  it('belongs to the Forgotten Tribe only', () => {
    const turn = turnFor(coastBoard(COAST_START), SELF, 'easy');
    const input = inputOf(turn);
    const plans = coastSettlementPlans(input);
    expect(plans.length).toBeGreaterThan(0);
    const other = { ...turn.model, profile: { ...turn.model.profile, scenario: 'new-shores' as const } };
    expect(noGiftRoute(other, 3)).toBe(false);
    const mine = playerYield(turn.model, SELF, true);
    for (const plan of plans) {
      expect(giftAccessValue(turn.model, plan.vertex!, plan.roads, 3, turn.economy.rates, mine)).toBeGreaterThan(0);
      expect(giftAccessValue(other, plan.vertex!, plan.roads, 3, turn.economy.rates, mine)).toBe(0);
    }
    expect(coastSettlementPlans({ ...input, model: other })).toEqual([]);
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

const TARGET = 13;

/** 以其他來源的分數把 p1 的總分（含獎勵）調成 `score`。 */
function atScore(state: GameState, score: number): GameState {
  const out = cloneState(state);
  const player = out.players[0]!;
  player.bonusPoints += score - turnFor(out).me.ownScore!;
  expect(turnFor(out).me.ownScore).toBe(score);
  return out;
}

const protectedBy = (turn: TurnContext): Plan[] => [...islandSettlementPlans(inputOf(turn)), ...tribeGiftPlans(inputOf(turn))];

const markersOf = (state: GameState): Set<number> =>
  new Set(giftsOf(state).filter((gift) => gift.kind === 'vp').map((gift) => gift.edge));

/**
 * 固定盤面：p1 在路口 26、86 各一座聚落，兩條航線各差一艘到禮物（邊 3 的港口、邊 164 的 VP 標記）。把港口航線
 * 末端的船（邊 2）移到 164，港口計畫從 1 艘變 2 艘；這一步沒有拖長任何價值高於 1 的計畫。
 */
function lowPortBoard(): { state: GameState; move: Move; plan: Plan } {
  const state = emptyBoard();
  settle(state, SELF, 26);
  settle(state, SELF, 86);
  for (const edge of [35, 1, 2, 140, 142, 162]) ship(state, SELF, edge);
  expect(giftsOf(state).find((gift) => gift.edge === 3)?.kind).toBe('port');
  expect(giftsOf(state).find((gift) => gift.edge === 164)?.kind).toBe('vp');
  const plan = giftPlans(turnFor(state)).find((entry) => giftTarget(entry) === 3)!;
  expect(plan.ships).toEqual([3]);
  expect(plan.value).toBeGreaterThan(0);
  expect(plan.value).toBeLessThan(1);
  return { state, move: { from: 2, to: 164, score: 1 }, plan };
}

/** 依盤面上的棋子重算最長道路（固定盤面的放置 helper 不重算）。 */
function awarded(state: GameState): GameState {
  const out = cloneState(state);
  recomputeAwards(out, { ...BASE_AWARD_RULES, longestRouteIncludesShips: true });
  return out;
}

/** VP 移船拖長了價值高於 1 的計畫。 */
function dearPlanBoard(): { state: GameState; move: Move } {
  for (const state of shipBoards(PROFILE, 600).map(awarded)) {
    const turn = turnFor(state);
    const markers = markersOf(state);
    for (const move of movesOf(tribeGiftMoves(turn, []))) {
      if (!markers.has(move.to)) continue;
      if (protectedBy(turn).some((plan) => plan.value > 1 && lengthensRoute(turn.model, [plan], move.from, move.to))) {
        return { state, move };
      }
    }
  }
  throw new Error('no board where a marker move lengthens a dearer route');
}

/** VP 標記差一艘就到，自己的路線有 5 段以上；把其中一艘移到標記之後不足 5 段。 */
function longRoadBoard(): { state: GameState; move: Move } {
  const board = giftBoard(1, 'vp');
  const search = (state: GameState, left: number): { state: GameState; move: Move } | null => {
    const turn = turnFor(state);
    if (routeLength(turn.model, SELF) >= 5) {
      const move = movesOf(tribeGiftMoves(turn, [])).find(
        (entry) => routeLength(turnFor(movedState(state, entry)).model, SELF) < 5,
      );
      if (move) return { state, move };
    }
    if (left === 0) return null;
    for (const edge of legalShipEdges(state, SELF)) {
      if (edge === board.edge) continue;
      const next = cloneState(state);
      ship(next, SELF, edge);
      const found = search(next, left - 1);
      if (found) return found;
    }
    return null;
  };
  const found = search(board.state, 4);
  if (!found) throw new Error('no board where a marker move breaks a five segment route');
  return found;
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

  it('does not take a ship off a dearer gift route', () => {
    let dropped = 0;
    let allowed = 0;
    for (const state of shipBoards(PROFILE, 300)) {
      const turn = turnFor(state);
      const open = movesOf(tribeGiftMoves(turn, []));
      if (open.length === 0) continue;
      const before = rulesDistances(state, SELF, 4);
      const plans = giftPlans(turn);
      const kept = movesOf(tribeGiftMoves(turn, plans));
      // 以規則端核對：保留的移法不拖長任何一條價值更高的禮物航線；擋掉的移法確實拖長了某一條。
      const lengthened = (move: Move): Plan[] => {
        const after = rulesDistances(movedState(state, move), SELF, 4);
        return plans.filter((plan) => {
          const target = giftTarget(plan);
          return target !== move.to && (after.get(target) ?? Infinity) > before.get(target)!;
        });
      };
      for (const move of open) {
        const longer = lengthened(move);
        const dearer = longer.some((plan) => plan.value > move.score);
        expect(kept.some(sameMove(move)), `${move.from} -> ${move.to}`).toBe(!dearer);
        if (!dearer && longer.length > 0) allowed += 1;
      }
      dropped += open.length - kept.length;
      // `seafarersActions` 套用同一份保護。
      const offered = movesOf(seafarersActions(turn));
      for (const move of open.filter((entry) => !kept.some(sameMove(entry)))) expect(offered.some(sameMove(move))).toBe(false);
    }
    expect(dropped).toBeGreaterThan(0);
    expect(allowed).toBeGreaterThan(0);
  });

  it('does not take a ship off a dearer island plan for a gift', () => {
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
        const longer = islands.filter((plan) => after[plan.vertex!]! > plan.ships!.length);
        const dearer = longer.some((plan) => plan.value > move.score);
        expect(offered.some(sameMove(move)), `${move.from} -> ${move.to}`).toBe(!dearer);
        if (dearer) dropped += 1;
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
        const dearer = near.filter((plan) => plan.value > move.score);
        if (!lengthensRoute(turn.model, dearer, move.from, move.to)) continue;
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

  it('protects only the plans worth strictly more than the gift', () => {
    const { state, move, plan } = lowPortBoard();
    const turn = turnFor(state);
    const offered = (value: number) =>
      movesOf(tribeGiftMoves(turn, [{ ...plan, value }])).some(sameMove(move));
    expect(lengthensRoute(turn.model, [plan], move.from, move.to)).toBe(true);
    expect(offered(plan.value)).toBe(true);
    expect(offered(1)).toBe(true);
    expect(offered(1.01)).toBe(false);
  });

  for (const level of LEVELS) {
    it(`takes the marker although a cheaper port plan gets longer (${level})`, () => {
      const { state, move } = lowPortBoard();
      const turn = turnFor(state, SELF, level);
      expect(protectedBy(turn).filter((plan) => plan.value > 1 && lengthensRoute(turn.model, [plan], move.from, move.to))).toEqual([]);
      expect(movesOf(seafarersActions(turn)).some(sameMove(move))).toBe(true);
      const outcome = applyCommand(state, SELF, { type: 'ship.move', from: move.from, to: move.to } as BotCommand, seededRng(1));
      expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
    });
  }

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

  for (const level of LEVELS) {
    it(`wins with the move before anything else, past a dearer plan (${level})`, () => {
      const { state, move } = dearPlanBoard();
      // 差 2 分：這是一般的禮物移船，價值更高的計畫擋掉它。
      const behind = atScore(state, TARGET - 2);
      expect(tribeWinningStep(turnFor(behind, SELF, level))).toBeNull();
      expect(movesOf(seafarersActions(turnFor(behind, SELF, level))).some(sameMove(move))).toBe(false);
      // 差 1 分（含一張沒公開的分數卡）：同一步直接獲勝，不受保護。手上有付得起的牌與可先打出的發展卡。
      const cards = cloneState(state);
      setHand(cards, SELF, { lumber: 2, brick: 2, wool: 2, grain: 2, ore: 2 });
      cards.players[0]!.devCards = ['roadBuilding', 'yearOfPlenty', 'knight', 'victoryPoint'];
      const close = atScore(cards, TARGET - 1);
      expect(turnFor(close).me.publicScore).toBe(TARGET - 2);
      const expected = { type: 'ship.move', from: move.from, to: move.to };
      const turn = turnFor(close, SELF, level);
      expect(movesOf(seafarersActions(turn)).some(sameMove(move))).toBe(true);
      expect(tribeWinningStep(turn)).toEqual(expected);
      // easy 抽籤的種子不影響。
      for (let seed = 1; seed <= 20; seed++) {
        const command = createBotPolicy(level).decide(viewFor(close, SELF), { ...contextOf(SELF), level, seed });
        expect(command, `seed ${seed}`).toEqual(expected);
      }
      const outcome = applyCommand(close, SELF, expected as BotCommand, seededRng(1));
      expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
      if (outcome.ok) expect(outcome.state.result).toMatchObject({ playerId: SELF, reason: 'victory' });
    });

    it(`wins with the move instead of waiting on its own offer (${level})`, () => {
      const close = atScore(dearPlanBoard().state, TARGET - 1);
      setHand(close, SELF, { wool: 1 });
      const offered = applyCommand(
        close,
        SELF,
        { type: 'trade.offer', to: 'all', give: { wool: 1 }, want: { lumber: 1 } },
        seededRng(1),
      );
      expect(offered.ok, JSON.stringify(offered)).toBe(true);
      if (!offered.ok) return;
      const view = viewFor(offered.state, SELF);
      const offerPhases = Object.fromEntries(view.offers.map((offer): [string, OfferPhase] => [offer.id, 'collecting']));
      expect(view.offers).toHaveLength(1);
      const command = createBotPolicy(level).decide(view, { ...contextOf(SELF), level, offerPhases });
      expect(command).toMatchObject({ type: 'ship.move' });
      const outcome = applyCommand(offered.state, SELF, command!, seededRng(1));
      expect(outcome.ok && outcome.state.result?.playerId, JSON.stringify(outcome)).toBe(SELF);
    });
  }

  it('never counts a development card gift as the winning point', () => {
    const { state, move } = dearPlanBoard();
    const close = atScore(state, TARGET - 1);
    setGifts(close, giftsOf(close).map((gift) => (gift.edge === move.to ? { edge: gift.edge, kind: 'devcard', card: 'victoryPoint' } : gift)));
    expect(tribeWinningStep(turnFor(close))).toBeNull();
    expect(movesOf(seafarersActions(turnFor(close))).some(sameMove(move))).toBe(false);
  });

  it('does not count a move that loses the longest road as winning', () => {
    const { state, move } = longRoadBoard();
    // 沒有獎勵時差 1 分：這一步獲勝。
    const free = atScore(state, TARGET - 1);
    expect(tribeWinningStep(turnFor(free))).toMatchObject({ type: 'ship.move', from: move.from, to: move.to });
    // 差 1 分但其中 2 分是最長道路，移完就丟掉：淨分反而少 1 分，不能當成致勝。
    const holding = cloneState(state);
    holding.awards.longestRoad = SELF;
    const close = atScore(holding, TARGET - 1);
    const turn = turnFor(close);
    expect(turn.me.ownScore).toBe(TARGET - 1);
    expect(tribeWinningStep(turn)).not.toEqual({ type: 'ship.move', from: move.from, to: move.to });
    expect(movesOf(tribeGiftMoves(turn, [])).some(sameMove(move))).toBe(false);
    for (const level of LEVELS) {
      const command = createBotPolicy(level).decide(viewFor(close, SELF), { ...contextOf(SELF), level });
      expect(command).not.toEqual({ type: 'ship.move', from: move.from, to: move.to });
    }
    const outcome = applyCommand(close, SELF, { type: 'ship.move', from: move.from, to: move.to } as BotCommand, seededRng(1));
    expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.state.result).toBeNull();
    expect(outcome.state.awards.longestRoad).not.toBe(SELF);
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
    const close = atScore(looseShipBoard().state, TARGET - 1);
    expect(tribeWinningStep(turnFor(close))).not.toBeNull();
    expect(tribeWinningStep(Object.create(turnFor(close), { model: { value: other } }) as TurnContext)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 必勝的拿禮物步：付費造船與取得最長道路
// ---------------------------------------------------------------------------

/** 付得起船，也付得起別的建造，手上有可先打出的發展卡。 */
function richHand(state: GameState): GameState {
  const out = cloneState(state);
  setHand(out, SELF, { lumber: 2, brick: 2, wool: 2, grain: 2, ore: 3 });
  out.players[0]!.devCards = ['roadBuilding', 'yearOfPlenty', 'knight', 'victoryPoint'];
  return out;
}

/** 策略（含 easy 的抽籤種子）送出的指令都是 `expected`。 */
function expectDecision(state: GameState, level: BotLevel, expected: BotCommand): void {
  for (let seed = 1; seed <= 20; seed++) {
    const command = createBotPolicy(level).decide(viewFor(state, SELF), { ...contextOf(SELF), level, seed });
    expect(command, `${level} seed ${seed}`).toEqual(expected);
  }
}

/** 規則端套用之後 p1 是否獲勝；指令必須合法。 */
function winsByRules(state: GameState, command: BotCommand): boolean {
  const outcome = applyCommand(cloneState(state), SELF, command, seededRng(1));
  expect(outcome.ok, JSON.stringify([command, outcome])).toBe(true);
  return outcome.ok && outcome.state.result?.playerId === SELF;
}

/**
 * 禮物只差一艘就到，而且放上那艘船讓路線從 `length − 1` 段以下變成 `length` 段：還沒有人持有最長道路，
 * 拿禮物的這一步同時取得它。
 */
function buildRoadBoard(kind: 'vp' | 'devcard' | 'port', length = 5): { state: GameState; edge: number } {
  const board = giftBoard(1, kind);
  const search = (state: GameState, left: number): GameState | null => {
    const { model } = turnFor(state);
    const before = routeLength(model, SELF);
    const after = routeLength(model, SELF, [], [board.edge]);
    if (before < length && after === length && legalShipEdges(state, SELF).includes(board.edge)) return state;
    if (left === 0 || before >= length) return null;
    for (const edge of legalShipEdges(state, SELF)) {
      if (edge === board.edge) continue;
      const next = cloneState(state);
      ship(next, SELF, edge);
      const found = search(next, left - 1);
      if (found) return found;
    }
    return null;
  };
  const state = search(board.state, 4);
  if (!state) throw new Error(`no board where building onto the gift makes a ${length} segment route`);
  return { state, edge: board.edge };
}

/** 把一艘船移到港口禮物邊讓路線從不足 5 段變成 5 段以上；港口是自己沒有產出的資源（價值 0）。 */
function moveRoadBoard(): { state: GameState; move: Move } {
  for (const board of shipBoards(PROFILE, 600)) {
    const made = playerYield(turnFor(board).model, SELF, true);
    const missing = RESOURCES.find((resource) => made[resource] === 0);
    if (!missing || routeLength(turnFor(board).model, SELF) >= 5) continue;
    const state = cloneState(board);
    setGifts(state, giftsOf(state).map(({ edge }): Gift => ({ edge, kind: 'port', harbor: missing })));
    for (const entry of movableOf(turnFor(state))) {
      for (const { edge } of giftsOf(state)) {
        if (!entry.targets.includes(edge)) continue;
        const move = { from: entry.edge, to: edge, score: 0 };
        if (routeLength(turnFor(movedState(state, move)).model, SELF) >= 5) return { state, move };
      }
    }
  }
  throw new Error('no board where moving onto a gift takes the longest road');
}

/** 三位玩家各有隨機航線、獎勵依規則端算好的盤面；發展牌禮物都是騎士（分數牌對 bot 不可見）。 */
function contestedBoards(count: number): GameState[] {
  const empty = emptyBoard();
  const starts = mainVertices(empty);
  const gifts = new Set(giftsOf(empty).map((gift) => gift.edge));
  const out: GameState[] = [];
  for (let seed = 1; out.length < count; seed++) {
    const rng = seededRng(seed);
    const state = cloneState(empty);
    setGifts(state, giftsOf(state).map((gift) => (gift.kind === 'devcard' ? { ...gift, card: 'knight' } : gift)));
    for (const [seat, player] of state.players.entries()) {
      const free = starts.filter((vertex) => isFreeSpot(turnFor(state).model, vertex));
      settle(state, player.id, free[rng.int(free.length)]!);
      for (let left = seat === 0 ? 3 + rng.int(7) : rng.int(8); left > 0; left--) {
        const legal = legalShipEdges(state, player.id).filter((edge) => !gifts.has(edge));
        if (legal.length === 0) break;
        ship(state, player.id, legal[rng.int(legal.length)]!);
      }
    }
    setHand(state, SELF, { lumber: 1, wool: 1 });
    out.push(awarded(state));
  }
  return out;
}

describe('Forgotten Tribe: a gift step that wins the game', { timeout: GAME_TIMEOUT }, () => {
  for (const level of LEVELS) {
    it(`builds the winning ship before offers, cards and other builds (${level})`, () => {
      const board = giftBoard(1, 'vp');
      const close = atScore(richHand(board.state), TARGET - 1);
      const expected = { type: 'build.ship', edge: board.edge } as BotCommand;
      expect(tribeWinningStep(turnFor(close, SELF, level))).toEqual(expected);
      expectDecision(close, level, expected);
      expect(winsByRules(close, expected)).toBe(true);
      expect(tribeWinningStep(turnFor(atScore(richHand(board.state), TARGET - 2), SELF, level))).toBeNull();
    });

    it(`builds the winning ship instead of waiting on its own offer (${level})`, () => {
      const board = giftBoard(1, 'vp');
      const close = atScore(board.state, TARGET - 1);
      setHand(close, SELF, { lumber: 1, wool: 1, ore: 1 });
      const offered = applyCommand(
        close,
        SELF,
        { type: 'trade.offer', to: 'all', give: { ore: 1 }, want: { grain: 1 } },
        seededRng(1),
      );
      expect(offered.ok, JSON.stringify(offered)).toBe(true);
      if (!offered.ok) return;
      const view = viewFor(offered.state, SELF);
      const offerPhases = Object.fromEntries(view.offers.map((offer): [string, OfferPhase] => [offer.id, 'collecting']));
      expect(view.offers).toHaveLength(1);
      const command = createBotPolicy(level).decide(view, { ...contextOf(SELF), level, offerPhases });
      expect(command).toEqual({ type: 'build.ship', edge: board.edge });
      expect(winsByRules(offered.state, command!)).toBe(true);
    });

    for (const [kind, gain] of [['vp', 3], ['devcard', 2], ['port', 2]] as const) {
      it(`counts the longest road the winning ship takes (${kind}, ${level})`, () => {
        const board = buildRoadBoard(kind);
        const expected = { type: 'build.ship', edge: board.edge } as BotCommand;
        const close = atScore(richHand(board.state), TARGET - gain);
        expect(close.awards.longestRoad).toBeNull();
        expect(tribeWinningStep(turnFor(close, SELF, level))).toEqual(expected);
        expectDecision(close, level, expected);
        expect(winsByRules(close, expected)).toBe(true);
        const behind = atScore(richHand(board.state), TARGET - gain - 1);
        expect(tribeWinningStep(turnFor(behind, SELF, level))).toBeNull();
        expect(winsByRules(behind, expected)).toBe(false);
      });
    }

    it(`counts the longest road the winning move takes, even for a worthless port (${level})`, () => {
      const { state, move } = moveRoadBoard();
      const expected = { type: 'ship.move', from: move.from, to: move.to } as BotCommand;
      const close = atScore(richHand(state), TARGET - 2);
      const turn = turnFor(close, SELF, level);
      expect(movesOf(tribeGiftMoves(turn, []))).toEqual([]);
      expect(tribeWinningStep(turn)).toEqual(expected);
      expectDecision(close, level, expected);
      expect(winsByRules(close, expected)).toBe(true);
      expect(tribeWinningStep(turnFor(atScore(richHand(state), TARGET - 3), SELF, level))).toBeNull();
    });
  }

  it('does not build without the cost of a ship, or onto a development card it cannot read', () => {
    const board = giftBoard(1, 'vp');
    const close = atScore(board.state, TARGET - 1);
    for (const hand of [{}, { lumber: 3 }, { wool: 3 }]) {
      setHand(close, SELF, hand);
      expect(tribeWinningStep(turnFor(close)), JSON.stringify(hand)).toBeNull();
    }
    setHand(close, SELF, { ...SHIP_COST });
    expect(tribeWinningStep(turnFor(close))).toEqual({ type: 'build.ship', edge: board.edge });
    setGifts(close, [{ edge: board.edge, kind: 'devcard', card: 'victoryPoint' }]);
    expect(tribeWinningStep(turnFor(close))).toBeNull();
    // 其他劇本不接管。
    setGifts(close, [{ edge: board.edge, kind: 'vp' }]);
    const turn = turnFor(close);
    const other = { ...turn.model, profile: { ...turn.model.profile, scenario: 'new-shores' as const } };
    expect(tribeWinningStep(Object.create(turn, { model: { value: other } }) as TurnContext)).toBeNull();
  });

  it('takes the longest road only as the rules award it', () => {
    const board = buildRoadBoard('port', 6);
    const close = atScore(richHand(board.state), TARGET - 2);
    const turn = turnFor(close);
    const takes = (holder: string | null, others: Readonly<Record<string, { length: number; seat?: number }>>): boolean => {
      const view = {
        ...turn.view,
        awards: { ...turn.view.awards, longestRoad: holder },
        players: turn.view.players.map((player) => {
          const other = others[player.id];
          return other ? { ...player, longestRoadLength: other.length, seat: other.seat ?? player.seat } : player;
        }),
      };
      return tribeWinningStep(Object.create(turn, { view: { value: view } }) as TurnContext) !== null;
    };
    // 沒有持有者：取最長者，同長取座位最前。
    expect(takes(null, {})).toBe(true);
    expect(takes(null, { p2: { length: 6 } })).toBe(true);
    expect(takes(null, { p2: { length: 6, seat: -1 } })).toBe(false);
    expect(takes(null, { p2: { length: 7 } })).toBe(false);
    // 持有者仍有資格：要嚴格超過。
    expect(takes('p2', { p2: { length: 5 } })).toBe(true);
    expect(takes('p2', { p2: { length: 6 } })).toBe(false);
    // 持有者已不足 5 段：重新比長度。
    expect(takes('p2', { p2: { length: 4 } })).toBe(true);
    // 有兩人超過持有者時給座位序第一個超過的人，不是最長的那個。
    expect(takes('p2', { p2: { length: 5 }, p3: { length: 8 } })).toBe(true);
  });

  it('needs five segments for the award', () => {
    const board = giftBoard(1, 'port');
    expect(routeLength(turnFor(board.state).model, SELF, [], [board.edge])).toBeLessThan(5);
    const close = atScore(richHand(board.state), TARGET - 2);
    expect(tribeWinningStep(turnFor(close))).toBeNull();
  });

  it('agrees with the rules about which gift steps win, on contested boards', () => {
    const seen = { build: 0, move: 0, buildRoad: 0, moveRoad: 0, none: 0 };
    for (const [index, board] of contestedBoards(250).entries()) {
      const turn = turnFor(board);
      const hints = moduleHints(turn.view.hints, 'seafarers')!;
      const gifts = new Map(giftsOf(board).map((gift) => [gift.edge, gift.kind]));
      const steps = [
        ...hints.movableShips.flatMap((entry) =>
          entry.targets.filter((to) => gifts.has(to)).map((to) => ({ type: 'ship.move', from: entry.edge, to }) as BotCommand),
        ),
        ...hints.legalShips.filter((edge) => gifts.has(edge)).map((edge) => ({ type: 'build.ship', edge }) as BotCommand),
      ];
      if (steps.length === 0) continue;
      for (let short = 1; short <= 4; short++) {
        const state = atScore(board, TARGET - short);
        const winners = steps.filter((command) => winsByRules(state, command));
        const chosen = tribeWinningStep(turnFor(state));
        const label = `board ${index}, ${short} short`;
        if (winners.length === 0) {
          expect(chosen, label).toBeNull();
          seen.none += 1;
          continue;
        }
        expect(winners, label).toContainEqual(chosen);
        const { type, to, edge } = chosen as unknown as { type: string; to?: number; edge?: number };
        const key = type === 'ship.move' ? 'move' : 'build';
        seen[key] += 1;
        // 非 VP 標記能贏、或差 2 分以上能贏，靠的是最長道路。
        if (short > 1 || gifts.get((to ?? edge)!) !== 'vp') seen[`${key}Road`] += 1;
      }
    }
    for (const [key, count] of Object.entries(seen)) expect(count, key).toBeGreaterThan(0);
  });

  for (const level of LEVELS) {
    it(`wins via 1 bank trade and winning build.ship (${level})`, () => {
      const board = giftBoard(1, 'vp');
      const close = atScore(board.state, TARGET - 1);
      setHand(close, SELF, { lumber: 1, ore: 4 });
      const trade = createBotPolicy(level).decide(viewFor(close, SELF), { ...contextOf(SELF), level })!;
      expect(trade).toEqual({ type: 'trade.bank', give: 'ore', receive: 'wool' });
      const afterTrade = applyCommand(close, SELF, trade as never, seededRng(1));
      expect(afterTrade.ok).toBe(true);
      if (!afterTrade.ok) return;
      const build = createBotPolicy(level).decide(viewFor(afterTrade.state, SELF), { ...contextOf(SELF), level })!;
      expect(build).toEqual({ type: 'build.ship', edge: board.edge });
      expect(winsByRules(afterTrade.state, build)).toBe(true);

      // 同一回合稍早曾把羊毛換給銀行，現在靠另一組 4 礦換回羊毛即可造船獲勝時，不被同回合防循環擋住。
      const retraded = atScore(board.state, TARGET - 1);
      setHand(retraded, SELF, { lumber: 1, wool: 4, ore: 4 });
      const first = applyCommand(retraded, SELF, { type: 'trade.bank', give: 'wool', receive: 'brick' }, seededRng(1));
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      const winTrade = createBotPolicy(level).decide(viewFor(first.state, SELF), { ...contextOf(SELF), level })!;
      expect(winTrade).toEqual({ type: 'trade.bank', give: 'ore', receive: 'wool' });
      const second = applyCommand(first.state, SELF, winTrade as never, seededRng(1));
      expect(second.ok).toBe(true);
      if (!second.ok) return;
      const winBuild = createBotPolicy(level).decide(viewFor(second.state, SELF), { ...contextOf(SELF), level })!;
      expect(winBuild).toEqual({ type: 'build.ship', edge: board.edge });
      expect(winsByRules(second.state, winBuild)).toBe(true);
    });

    it(`plays Year of Plenty, takes missing resources, and builds the winning ship (${level})`, () => {
      const board = giftBoard(1, 'vp');
      const close = atScore(board.state, TARGET - 1);
      close.players[0]!.devCards = ['yearOfPlenty'];
      setHand(close, SELF, { lumber: 1 });
      const play = createBotPolicy(level).decide(viewFor(close, SELF), { ...contextOf(SELF), level })!;
      expect(play).toEqual({ type: 'dev.playYearOfPlenty' });
      let s = applyCommand(close, SELF, play as never, seededRng(1));
      expect(s.ok).toBe(true);
      if (!s.ok) return;
      const take1 = createBotPolicy(level).decide(viewFor(s.state, SELF), { ...contextOf(SELF), level })!;
      expect(take1).toEqual({ type: 'pending.takeResource', resource: 'wool' });
      s = applyCommand(s.state, SELF, take1 as never, seededRng(1));
      expect(s.ok).toBe(true);
      if (!s.ok) return;
      const take2 = createBotPolicy(level).decide(viewFor(s.state, SELF), { ...contextOf(SELF), level })!;
      expect(take2.type).toBe('pending.takeResource');
      s = applyCommand(s.state, SELF, take2 as never, seededRng(1));
      expect(s.ok).toBe(true);
      if (!s.ok) return;
      const build = createBotPolicy(level).decide(viewFor(s.state, SELF), { ...contextOf(SELF), level })!;
      expect(build).toEqual({ type: 'build.ship', edge: board.edge });
      expect(winsByRules(s.state, build)).toBe(true);
    });

    it(`places a free ship onto a winning gift edge during Road Building (${level})`, () => {
      const board = giftBoard(1, 'vp');
      const close = atScore(board.state, TARGET - 1);
      setHand(close, SELF, {});
      close.pending = { kind: 'freeRoads', actor: SELF, remaining: 2, granted: 2 };
      const command = createBotPolicy(level).decide(viewFor(close, SELF), { ...contextOf(SELF), level })!;
      expect(command).toEqual({ type: 'build.ship', edge: board.edge });
      expect(winsByRules(close, command)).toBe(true);
    });
  }

  it('avoids self-blocking own gift route and plays knight to unblock it', () => {
    const board = giftBoard(2, 'vp');
    const route = board.route;
    const blockingHex = pirateTargets(board.state).find(
      (hex): hex is number => hex != null && topologyOf(board.state).edges[route[0]!]!.hexes.includes(hex),
    )!;
    expect(blockingHex).toBeDefined();
    const otherHex = pirateTargets(board.state).find(
      (hex): hex is number => hex != null && !route.some((edge) => topologyOf(board.state).edges[edge]!.hexes.includes(hex)),
    )!;
    expect(otherHex).toBeDefined();
    const clearTurn = turnFor(board.state);
    const options = pirateOptions(clearTurn);
    expect(options.find((o) => o.target === blockingHex)!.score).toBeLessThan(
      options.find((o) => o.target === otherHex)!.score,
    );

    const blocked = cloneState(board.state);
    blocked.turn.phase = 'preroll';
    blocked.board.pirate = blockingHex;
    blocked.players[0]!.devCards = ['knight'];
    setHand(blocked, SELF, { lumber: 2, wool: 2 });
    const preroll = seafarersPreroll(turnFor(blocked));
    expect(preroll).toHaveLength(1);
    expect(preroll[0]!.item.type).toBe('dev.playKnight');
    expect((preroll[0]!.item as unknown as { hex: number | null }).hex).not.toBe(blockingHex);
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
