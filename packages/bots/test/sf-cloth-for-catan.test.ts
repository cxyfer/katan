/**
 * 布匹產地的 bot（劇本 bot spec §5.5、§7，切片 SB5）：B-GAME、B-POLICY-SEA、Q2 與固定盤面。
 *
 * - B-GAME：見 `sf-scenario-game.ts`；結束原因是達到目標分或布匹耗盡。B-POLICY-SEA 另外依指令類型核對劇本船路
 *   計畫的下一步（`planProblems`）。
 * - Q2（profile 合計，只在 `BOTS_SEEDS=10`、即 5 個劇本種子時斷言；其他時候只印計數）：≥ 90% 的局有
 *   `cloth.trade`、平均每局 ≥ 2.0 次（只計 `gained > 0`）；easy 與 standard 座位各自至少有一次造船或移船建立了
 *   貿易關係。
 * - I9：選強盜、偷布匹、移海盜、部落計畫、小島封鎖、第三個村落的起始資源。
 */

import { describe, expect, it } from 'vitest';
import {
  actionHints,
  applyCommand,
  CFC_SMALL_ISLANDS,
  projectGame,
  requireProfile,
  RESOURCES,
  seededRng,
  type GameState,
  type SetupMode,
} from '@katan/rules';
import { act, forceTurn, setHand } from '../../rules/test/helpers.ts';
import { emptySeafarersGame, settle, ship } from '../../rules/test/seafarers-helpers.ts';
import { isFreeSpot } from '../src/board.ts';
import { setupSpotScore } from '../src/base/setup.ts';
import { PIP_VALUE, etaRounds, type Plan } from '../src/economy.ts';
import { fallbackPolicy } from '../src/fallback.ts';
import { turnContext } from '../src/heuristic.ts';
import { botModulesOf } from '../src/modules/registry.ts';
import type { TurnContext } from '../src/modules/types.ts';
import { seafarersActions, seafarersFreeRouteCandidates } from '../src/modules/seafarers/actions.ts';
import { pirateOptions, seafarersBanditCandidates, seafarersPreroll } from '../src/modules/seafarers/bandit.ts';
import { islandSettlementPlans, seafarersPlanStep } from '../src/modules/seafarers/plan.ts';
import {
  CLOTH_TRIBE,
  clothAnswerPending,
  clothSiteBlocked,
  clothTribePlans,
  disruptedTribeEdges,
  expectedCloth,
  onTribeRoute,
  openTribeRoutes,
  roundsLeft,
} from '../src/modules/seafarers/scenarios/cloth.ts';
import { moduleHints } from '../src/modules/view.ts';
import { createBotPolicy } from '../src/policy.ts';
import { islandsAt, searchShips } from '../src/sea.ts';
import type { BotCommand, BotLevel } from '../src/types.ts';
import { cloneState, GAME_TIMEOUT, newBotGame, SCENARIO_RELEASE_SEED_COUNT, seedsFor, viewFor } from './harness.ts';
import type { ModuleTestKit } from './modules/types.ts';
import { createPolicyInstrument } from './policy-instrument.ts';
import { scenarioBGame, scenarioGameCount, type ScenarioGame } from './sf-scenario-game.ts';
import { actionStates, actorOf, contextOf, decideAndApply, slotOf, stageClothSteal } from './sf-scenario-states.ts';

const PROFILE = 'sf-cloth-for-catan-2025';
const LEVELS: readonly BotLevel[] = ['standard', 'easy'];

/** Q2 的初值（spec §7.2）。 */
const TRADE_GAME_RATIO = 0.9;
const TRADES_PER_GAME = 2;

declare const console: { table(data: unknown): void; log(...args: unknown[]): void };

// ---------------------------------------------------------------------------
// B-GAME、B-POLICY-SEA、Q2
// ---------------------------------------------------------------------------

/** 拿到布匹的貿易關係，以及各難度策略座位建立關係的造船／移船次數。 */
const clothKit: ModuleTestKit = {
  id: 'cloth',
  mechanics: () => {
    const counts = { trades: 0, standardBuilds: 0, easyBuilds: 0 };
    return {
      observe({ actor, level, command, source, events }) {
        const gained = events.filter((event) => event.type === 'cloth.trade' && Number(event.params.gained) > 0);
        counts.trades += gained.length;
        const built = command.type === 'build.ship' || command.type === 'ship.move';
        if (!built || source !== 'policy' || !gained.some((event) => event.params.playerId === actor)) return;
        if (level === 'standard') counts.standardBuilds += 1;
        if (level === 'easy') counts.easyBuilds += 1;
      },
      snapshot: () => counts,
    };
  },
};

/** 實際核對過的部落計畫下一步，避免取樣空轉。 */
let checkedTribeSteps = 0;

/**
 * B-POLICY-SEA（劇本 bot spec §7.1）：每個座位強制成行動者，劇本船路計畫的下一步依指令類型核對——造路在
 * `legalRoads`、造船在 `legalShips`，移船候選的 `to` 在該船的 `movableShips` 目標內。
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
        if (plan.kind === CLOTH_TRIBE) checkedTribeSteps += 1;
      }
      for (const { item } of seafarersActions(turn)) {
        if (item.type !== 'ship.move') continue;
        const { from, to } = item as unknown as { from: number; to: number };
        if (!hints.movableShips.find((movable) => movable.edge === from)?.targets.includes(to)) {
          problems.push(`${player.id} ${level}: move ${from} -> ${to}`);
        }
      }
    }
  }
  return problems;
}

describe('Cloth for Catan B-GAME', () => {
  const games = scenarioBGame(PROFILE, [undefined, 'clothExhausted'], {
    countStrategy: true,
    kits: [clothKit],
    sampleProblems: planProblems,
  });
  const release = seedsFor(requireProfile(PROFILE)).length === SCENARIO_RELEASE_SEED_COUNT;
  const of = (game: ScenarioGame, key: string): number => game.run.mechanics[`cloth.${key}`] ?? 0;
  const counts = () => {
    const sum = (key: string) => games.reduce((total, game) => total + of(game, key), 0);
    return {
      games: games.length,
      tradeGames: games.filter((game) => of(game, 'trades') > 0).length,
      trades: sum('trades'),
      standardBuilds: sum('standardBuilds'),
      easyBuilds: sum('easyBuilds'),
    };
  };

  it('prints the Q2 counts', () => {
    expect(games).toHaveLength(scenarioGameCount(PROFILE));
    expect(checkedTribeSteps).toBeGreaterThan(0);
    console.table(
      games.map((game) => ({
        game: `${PROFILE} ${game.players}p ${game.setupMode} s${game.seed}`,
        steps: game.run.steps,
        stagnant: game.run.longestStagnation,
        cause: game.run.state.result?.cause ?? 'target',
        trades: of(game, 'trades'),
        stdBuilds: of(game, 'standardBuilds'),
        easyBuilds: of(game, 'easyBuilds'),
        clothSteals: game.strategy?.['cloth.steal']?.strategy ?? 0,
      })),
    );
    console.log(`Q2 ${PROFILE}: ${JSON.stringify(counts())}`);
  });

  it('answers every variable setup robber choice from the strategy', () => {
    for (const game of games.filter((candidate) => candidate.setupMode === 'variable')) {
      expect(game.strategy?.['cloth.robber'], `${game.players}p s${game.seed}`).toEqual({ total: 1, strategy: 1 });
    }
  });

  it.skipIf(!release)('meets the Q2 thresholds across the profile', () => {
    const total = counts();
    expect(total.games).toBe(scenarioGameCount(PROFILE));
    expect(total.tradeGames / total.games, `trade games ${total.tradeGames}/${total.games}`).toBeGreaterThanOrEqual(
      TRADE_GAME_RATIO,
    );
    expect(total.trades / total.games, `trades ${total.trades}/${total.games}`).toBeGreaterThanOrEqual(TRADES_PER_GAME);
    expect(total.standardBuilds, 'standard trade builds').toBeGreaterThan(0);
    expect(total.easyBuilds, 'easy trade builds').toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 固定盤面的共用工具
// ---------------------------------------------------------------------------

const SELF = 'p1';

const turnFor = (state: GameState, playerId: string = SELF, level: BotLevel = 'standard'): TurnContext =>
  turnContext(viewFor(state, playerId), { ...contextOf(playerId), level }, level);

const tribesOf = (state: GameState) =>
  (state.moduleState!.seafarers as { cloth: { tribes: { vertex: number; number: number; cloth: number }[] } }).cloth.tribes;

const clothSlot = (state: GameState) => slotOf(state).cloth!;

/** 把玩家的布匹設成 `amount`，差額由供應堆進出。 */
function setCloth(state: GameState, playerId: string, amount: number): void {
  const slot = clothSlot(state);
  slot.supply -= amount - (slot.cloth[playerId] ?? 0);
  slot.cloth[playerId] = amount;
}

const touchesSmallIsland = (turn: TurnContext, vertex: number): boolean =>
  islandsAt(turn.model, vertex).some((island) => CFC_SMALL_ISLANDS.includes(island));

const emptyBoard = (): GameState => emptySeafarersGame(3, 0, 'action', PROFILE);

/** 大島上、不碰小島的路口（可以蓋聚落）。 */
function bigIslandVertices(state: GameState): number[] {
  const turn = turnFor(state);
  return turn.model.topo.vertices
    .map((_, vertex) => vertex)
    .filter((vertex) => islandsAt(turn.model, vertex).length > 0 && !touchesSmallIsland(turn, vertex));
}

/** p1 只有一座大島聚落，離某個部落剛好 `ships` 艘船；回傳盤面與該部落。 */
function tribeBoard(ships: number): { state: GameState; tribe: number; vertex: number; start: number } {
  const empty = emptyBoard();
  for (const start of bigIslandVertices(empty)) {
    const state = cloneState(empty);
    settle(state, SELF, start);
    const { distance } = searchShips(turnFor(state).model, SELF, 6);
    const tribe = tribesOf(state).findIndex((entry) => distance[entry.vertex] === ships);
    if (tribe >= 0) return { state, tribe, vertex: tribesOf(state)[tribe]!.vertex, start };
  }
  throw new Error(`no big island vertex is ${ships} ships away from a tribe`);
}

const tribePlans = (turn: TurnContext): Plan[] => turn.economy.plans.filter((plan) => plan.kind === CLOTH_TRIBE);

// ---------------------------------------------------------------------------
// 部落計畫
// ---------------------------------------------------------------------------

describe('Cloth for Catan: the tribe plan', { timeout: GAME_TIMEOUT }, () => {
  it('values the expected cloth of a tribe and costs only ships', () => {
    const { state, tribe, vertex } = tribeBoard(2);
    setHand(state, SELF, {});
    const turn = turnFor(state);
    const plan = tribePlans(turn).find((candidate) => candidate.vertex === vertex)!;
    expect(plan).toBeDefined();
    expect(plan.ships).toHaveLength(2);
    expect(plan).toMatchObject({ roads: [], cost: { lumber: 2, wool: 2 }, nextCost: { lumber: 1, wool: 1 }, immediate: false });
    // 開局：領先者 1 分、目標 14，估 26 輪、3 人共 78 次擲骰；部落只有自己要連。
    const pips = 6 - Math.abs(7 - tribesOf(state)[tribe]!.number);
    const leader = Math.max(...turn.view.players.map((player) => player.publicScore));
    const rolls = (14 - leader) * 2 * 3;
    expect(plan.value).toBeCloseTo((1 + Math.min(5, (pips / 36) * rolls)) / 2, 10);
    const { hand, yield: mine, rates, kinds } = turn.economy;
    expect(plan.eta).toBeCloseTo(etaRounds(hand, plan.cost, mine, rates, 3, kinds) + 2 * 0.35, 10);
    expect(plan.score).toBeCloseTo(plan.value / (1 + plan.eta), 10);
  });

  it('shares the remaining cloth with linked players and caps production by the rolls left', () => {
    const { state, tribe, vertex } = tribeBoard(2);
    const pips = 6 - Math.abs(7 - tribesOf(state)[tribe]!.number);
    const valueOf = () => tribePlans(turnFor(state)).find((candidate) => candidate.vertex === vertex)?.value;
    clothSlot(state).links = { p2: [tribe], p3: [tribe] };
    tribesOf(state)[tribe]!.cloth = 3;
    const leader = Math.max(...turnFor(state).view.players.map((player) => player.publicScore));
    expect(valueOf()).toBeCloseTo((1 + Math.min(1, (pips / 36) * (14 - leader) * 6)) / 2, 10);
    // 領先者快到目標分：只剩 MIN 2 輪（6 次擲骰），產量比剩餘布匹少。
    clothSlot(state).links = {};
    tribesOf(state)[tribe]!.cloth = 5;
    state.players[1]!.bonusPoints += 13;
    expect(roundsLeft(turnFor(state).view)).toBe(2);
    expect(valueOf()).toBeCloseTo((1 + (pips / 36) * 6) / 2, 10);
    expect(expectedCloth(5, 1, 5, 36)).toBe(6);
    expect(expectedCloth(4, 2, 5, 36)).toBe(3);
    expect(expectedCloth(5, 1, 2, 18)).toBe(2);
    expect(expectedCloth(0, 1, 5, 36)).toBe(0);
  });

  it('skips tribes that are already linked or out of cloth', () => {
    const { state, tribe, vertex } = tribeBoard(2);
    const vertices = () => tribePlans(turnFor(state)).map((plan) => plan.vertex);
    expect(vertices()).toContain(vertex);
    clothSlot(state).links = { [SELF]: [tribe] };
    expect(vertices()).not.toContain(vertex);
    clothSlot(state).links = {};
    tribesOf(state)[tribe]!.cloth = 0;
    expect(vertices()).not.toContain(vertex);
  });

  it('lets easy plan at most three ships and standard four', () => {
    const { state, vertex } = tribeBoard(4);
    const plansOf = (level: BotLevel) => {
      const { model, economy } = turnFor(state, SELF, level);
      return clothTribePlans({ model, level, base: economy });
    };
    expect(plansOf('standard').every((plan) => plan.ships!.length <= 4)).toBe(true);
    expect(plansOf('easy').every((plan) => plan.ships!.length <= 3)).toBe(true);
    expect(plansOf('easy').map((plan) => plan.vertex)).not.toContain(vertex);
    // 前三名以外的部落不保留，所以只留這個部落有布匹再比一次。
    for (const entry of tribesOf(state)) if (entry.vertex !== vertex) entry.cloth = 0;
    expect(plansOf('standard').map((plan) => plan.vertex)).toEqual([vertex]);
    expect(plansOf('easy')).toEqual([]);
  });

  it('needs as many ships in stock as the route', () => {
    const { state } = tribeBoard(2);
    const { model, economy } = turnFor(state);
    const withShips = (ships: number) =>
      clothTribePlans({ model, level: 'standard', base: { ...economy, left: { ...economy.left, ships } } });
    expect(withShips(2).length).toBeGreaterThan(0);
    expect(withShips(0)).toEqual([]);
    expect(withShips(1).every((plan) => plan.ships!.length === 1)).toBe(true);
  });

  for (const level of LEVELS) {
    it(`builds the route ship by ship and establishes the trade (${level})`, () => {
      const board = tribeBoard(2);
      let state = board.state;
      for (const entry of tribesOf(state)) if (entry.vertex !== board.vertex) entry.cloth = 0;
      setHand(state, SELF, { lumber: 2, wool: 2 });
      setCloth(state, SELF, 1);
      const rng = seededRng(1);
      const traded: unknown[] = [];
      for (const remaining of [2, 1]) {
        const turn = turnFor(state, SELF, level);
        const plan = tribePlans(turn)[0]!;
        expect(plan.ships).toHaveLength(remaining);
        // 最後一艘造好就湊成一對：這一步算立即得分。
        expect(plan.immediate).toBe(remaining === 1);
        const command = seafarersPlanStep(turn, plan)!;
        expect(command).toEqual({ type: 'build.ship', edge: plan.ships![0] });
        const outcome = applyCommand(state, SELF, command, rng);
        expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
        if (!outcome.ok) return;
        state = outcome.state;
        traded.push(...outcome.events.filter((event) => event.type === 'cloth.trade').map((event) => event.params));
      }
      expect(traded).toEqual([expect.objectContaining({ playerId: SELF, tribe: board.tribe, gained: 1 })]);
      expect(tribePlans(turnFor(state, SELF, level))).toEqual([]);
    });
  }

  it('is what the standard bot builds when it is the main plan', () => {
    const { state, vertex } = tribeBoard(1);
    for (const entry of tribesOf(state)) if (entry.vertex !== vertex) entry.cloth = 0;
    setHand(state, SELF, { lumber: 1, wool: 1 });
    const plan = turnFor(state).economy.plans[0]!;
    expect(plan.kind).toBe(CLOTH_TRIBE);
    expect(createBotPolicy('standard').decide(viewFor(state, SELF), contextOf(SELF))).toEqual({
      type: 'build.ship',
      edge: plan.ships![0],
    });
  });

  it('does not start from ships that an opponent cut off from the own buildings', () => {
    const board = tribeBoard(3);
    const { state, vertex, start } = board;
    for (const entry of tribesOf(state)) if (entry.vertex !== vertex) entry.cloth = 0;
    const [first, second] = tribePlans(turnFor(state))[0]!.ships!;
    ship(state, SELF, first!);
    ship(state, SELF, second!);
    expect(tribePlans(turnFor(state))[0]!.ships).toHaveLength(1);
    const { topo } = turnFor(state).model;
    const joint = topo.edges[first!]!.vertices.find((candidate) => candidate !== start)!;
    expect(topo.edges[second!]!.vertices).toContain(joint);
    settle(state, 'p2', joint);
    // 切斷之後，第二艘船接不回自己的建築：從它的末端再造一艘不會建立關係。
    for (const plan of tribePlans(turnFor(state))) expect(plan.ships!.length).toBeGreaterThan(1);
  });

  for (const cut of [1, 2]) {
    it(`sails over ${cut} cut-off ship(s) once a new ship reaches them`, () => {
      const { state, vertex, tribe } = tribeBoard(3);
      for (const entry of tribesOf(state)) if (entry.vertex !== vertex) entry.cloth = 0;
      const route = tribePlans(turnFor(state))[0]!.ships!;
      // 只放路徑後段：這些船接不回自己的建築，第一艘接上之後整段又算進通路。
      const detached = route.slice(1, 1 + cut);
      for (const edge of detached) ship(state, SELF, edge);
      const plan = tribePlans(turnFor(state))[0]!;
      expect(plan.ships).toHaveLength(3 - cut);
      for (const edge of detached) {
        expect(plan.ships).not.toContain(edge);
        expect(onTribeRoute(turnFor(state).model, [plan], edge)).toBe(true);
      }
      // 規則端依序接受計畫的每一艘，造完最後一艘才建立關係。
      let current = state;
      for (const edge of plan.ships!) {
        expect(clothSlot(current).links[SELF] ?? []).not.toContain(tribe);
        setHand(current, SELF, { lumber: 1, wool: 1 });
        const built = applyCommand(current, SELF, { type: 'build.ship', edge }, seededRng(7));
        expect(built.ok).toBe(true);
        if (!built.ok) return;
        current = built.state;
      }
      expect(clothSlot(current).links[SELF]).toContain(tribe);
    });
  }

  it('does not sail past an opponent building between cut-off ships', () => {
    const { state, vertex } = tribeBoard(3);
    for (const entry of tribesOf(state)) if (entry.vertex !== vertex) entry.cloth = 0;
    const [, second, third] = tribePlans(turnFor(state))[0]!.ships!;
    ship(state, SELF, second!);
    ship(state, SELF, third!);
    const { topo } = turnFor(state).model;
    const joint = topo.edges[second!]!.vertices.find((candidate) => topo.edges[third!]!.vertices.includes(candidate))!;
    settle(state, 'p2', joint);
    // 接上第二艘也走不到第三艘後面的部落：不能只造一艘。
    for (const plan of tribePlans(turnFor(state))) expect(plan.ships!.length).toBeGreaterThan(1);
  });

  it('follows the plan with the free ships of Road Building', () => {
    const { state } = tribeBoard(2);
    state.pending = { kind: 'freeRoads', actor: SELF, remaining: 2, granted: 2 };
    for (const level of LEVELS) {
      const turn = turnFor(state, SELF, level);
      const plan = tribePlans(turn)[0]!;
      const only = Object.create(turn, { economy: { value: { ...turn.economy, plans: [plan] } } }) as TurnContext;
      const candidates = seafarersFreeRouteCandidates(only);
      const step = candidates.find(({ item }) => item.type === 'build.ship' && (item as unknown as { edge: number }).edge === plan.ships![0])!;
      expect(step.score).toBeCloseTo(100 + plan.score, 10);
      // 不在路徑上的船依離部落的遠近給分，離得夠近的分數大於 0。
      expect(candidates.some(({ item, score }) => item.type === 'build.ship' && score > 0 && score < 100)).toBe(true);
      act(cloneState(state), SELF, step.item as Parameters<typeof act>[2]);
    }
  });

  it('does not move a ship off a half-built tribe route for an island plan', () => {
    const empty = emptyBoard();
    let checked = 0;
    for (const start of bigIslandVertices(empty)) {
      const base = cloneState(empty);
      settle(base, SELF, start);
      for (const route of tribePlans(turnFor(base)).filter((plan) => plan.ships!.length >= 2)) {
        const state = cloneState(base);
        const built = route.ships!.slice(0, -1);
        for (const edge of built) ship(state, SELF, edge);
        const turn = turnFor(state);
        if (!tribePlans(turn).some((plan) => plan.vertex === route.vertex)) continue;
        const movedOffRoute = (acting: TurnContext): number[] =>
          seafarersActions(acting).flatMap(({ item }) => {
            const from = (item as unknown as { from: number }).from;
            return item.type === 'ship.move' && built.includes(from) ? [from] : [];
          });
        // 控制組：盤面上沒有有布匹的部落時，島嶼計畫會把這條航線上的船移走。
        const blindState = cloneState(state);
        for (const entry of tribesOf(blindState)) entry.cloth = 0;
        const blind = turnFor(blindState);
        const control = movedOffRoute(blind);
        if (control.length === 0) continue;
        checked += 1;
        expect(movedOffRoute(turn).filter((edge) => control.includes(edge))).toEqual([]);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('protects any active uncompleted tribe route even beyond top 3 plans or when ship stock is 0', () => {
    const empty = emptyBoard();
    let checkedRank = 0;
    let checkedFullStock = 0;
    for (const start of bigIslandVertices(empty)) {
      const base = cloneState(empty);
      settle(base, SELF, start);
      const { model, economy } = turnFor(base);
      const all = clothTribePlans({ model, level: 'standard', base: { ...economy, left: { ...economy.left, ships: 15 } } }, Infinity);
      if (all.length <= 3) continue;
      for (const route of all) {
        if (route.ships!.length < 2) continue;
        const state = cloneState(base);
        // 把這條目標部落設成低收益（cloth=1, number=2），讓另外至少 3 個部落排在 economy.plans 前 3 名。
        for (const entry of tribesOf(state)) {
          if (entry.vertex === route.vertex) {
            entry.cloth = 1;
            entry.number = 2;
          } else {
            entry.cloth = 5;
            entry.number = 6;
          }
        }
        const built = route.ships!.slice(0, -1);
        for (const edge of built) ship(state, SELF, edge);
        const turn = turnFor(state);
        const movedOff = (acting: TurnContext): number[] =>
          seafarersActions(acting).flatMap(({ item }) => {
            const from = (item as unknown as { from: number }).from;
            return item.type === 'ship.move' && built.includes(from) ? [from] : [];
          });
        const blindState = cloneState(state);
        for (const entry of tribesOf(blindState)) entry.cloth = 0;
        const control = movedOff(turnFor(blindState));
        if (control.length > 0 && tribePlans(turn).length === 3 && !tribePlans(turn).some((plan) => plan.vertex === route.vertex)) {
          checkedRank += 1;
          expect(movedOff(turn).filter((edge) => control.includes(edge))).toEqual([]);
        }
        // 船存量為 0 時，半途部落航線同樣受保護（因為這艘是最後 1 步前段，存量 + 1 可抵達）；先鋪到差 1 步登島，確保對照組有移船動作。
        const full = cloneState(state);
        const { model: mFull, economy: eFull } = turnFor(full);
        const islandGoal = islandSettlementPlans({ model: mFull, level: 'standard', base: eFull }).find(
          (plan) => (plan.ships?.length ?? 0) >= 2 && plan.ships!.every((e) => !built.includes(e)),
        );
        if (islandGoal) {
          const islandBuilt = islandGoal.ships!.slice(0, -1);
          const islandNext = islandGoal.ships!.at(-1)!;
          for (const edge of islandBuilt) ship(full, SELF, edge);
          const placed = new Set([...built, ...islandBuilt, islandNext]);
          let leftToPlace = 15 - built.length - islandBuilt.length;
          // 優先放兩端全海（不碰任何陸地或既有連線）的海邊當純粹佔存量的船，避免開出額外登島計畫。
          const pureSea = (edge: number): boolean =>
            mFull.topo.edges[edge]!.vertices.every((v) =>
              mFull.topo.vertices[v]!.hexes.every((h) => full.board.layout.terrain[h] === 'sea'),
            );
          for (const onlyPureSea of [true, false]) {
            for (let edge = 0; edge < mFull.topo.edges.length && leftToPlace > 0; edge++) {
              if (
                !full.board.roads[edge] &&
                !placed.has(edge) &&
                mFull.topo.edges[edge]!.hexes.every((h) => full.board.layout.terrain[h] === 'sea') &&
                (!onlyPureSea || pureSea(edge))
              ) {
                ship(full, SELF, edge);
                placed.add(edge);
                leftToPlace -= 1;
              }
            }
          }
          const fullTurn = turnFor(full);
          if (fullTurn.economy.left['ships'] === 0) {
            const blindFull = cloneState(full);
            for (const entry of tribesOf(blindFull)) entry.cloth = 0;
            const controlFull = movedOff(turnFor(blindFull));
            if (controlFull.length > 0) {
              checkedFullStock += 1;
              expect(movedOff(fullTurn).filter((edge) => controlFull.includes(edge))).toEqual([]);
            }
          }
        }
      }
    }
    expect(checkedRank).toBeGreaterThan(0);
    expect(checkedFullStock).toBeGreaterThan(0);
  });

  it('belongs to Cloth for Catan only', () => {
    const { state } = tribeBoard(2);
    const { model, economy } = turnFor(state);
    const input = { model, level: 'standard' as const, base: economy };
    expect(clothTribePlans(input).length).toBeGreaterThan(0);
    const other = { ...model, profile: { ...model.profile, scenario: 'new-shores' as const } };
    expect(clothTribePlans({ ...input, model: other })).toEqual([]);
    const small = model.topo.vertices.findIndex((_, vertex) => clothSiteBlocked(model, vertex));
    expect(small).toBeGreaterThanOrEqual(0);
    expect(clothSiteBlocked(other, small)).toBe(false);
  });
});

describe('Cloth for Catan: the small islands', { timeout: GAME_TIMEOUT }, () => {
  it('never plans a settlement on a small island', () => {
    const empty = emptyBoard();
    let checked = 0;
    for (const start of bigIslandVertices(empty)) {
      const state = cloneState(empty);
      settle(state, SELF, start);
      const turn = turnFor(state);
      const input = { model: turn.model, level: 'standard' as const, base: turn.economy };
      // 控制組：拿掉封鎖時，島嶼聚落計畫會瞄準小島。
      const unblocked = islandSettlementPlans({ ...input, model: { ...turn.model, siteBlocked: undefined } });
      if (!unblocked.some((plan) => touchesSmallIsland(turn, plan.vertex!))) continue;
      checked += 1;
      expect(islandSettlementPlans(input).filter((plan) => touchesSmallIsland(turn, plan.vertex!))).toEqual([]);
      const settlements = turn.economy.plans.filter((plan) => plan.kind !== CLOTH_TRIBE && plan.vertex !== null);
      expect(settlements.filter((plan) => touchesSmallIsland(turn, plan.vertex!))).toEqual([]);
    }
    expect(checked).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 海盜
// ---------------------------------------------------------------------------

describe('Cloth for Catan: the pirate', { timeout: GAME_TIMEOUT }, () => {
  /**
   * p1：一座大島聚落與通到部落的船（可以移動海盜）；p2 在三個離 p1 很遠的海格各有一艘船。盤面上沒有其他建築，
   * 強盜沒有可打的對象。p1 的分數遠高於 p2，布匹變動不會改變領先係數。
   */
  function pirateBoard(): { state: GameState; hexes: number[] } {
    const { state, vertex } = tribeBoard(2);
    for (const entry of tribesOf(state)) if (entry.vertex !== vertex) entry.cloth = 0;
    for (const edge of tribePlans(turnFor(state))[0]!.ships!) ship(state, SELF, edge);
    state.players[0]!.bonusPoints += 5;
    const { model } = turnFor(state);
    const own = new Set(
      state.board.roads.flatMap((piece, edge) => (piece?.player === SELF ? [...model.topo.edges[edge]!.hexes] : [])),
    );
    const targets = moduleHints(turnFor(state).view.hints, 'seafarers')!.pirateTargets;
    const hexes: number[] = [];
    const used = new Set<number>();
    for (const hex of targets) {
      if (hex === null || own.has(hex)) continue;
      const edge = model.topo.edges.findIndex(
        (info, at) => !state.board.roads[at] && info.hexes.includes(hex) && info.hexes.every((other) => !own.has(other) && !used.has(other)),
      );
      if (edge < 0) continue;
      ship(state, 'p2', edge);
      for (const other of model.topo.edges[edge]!.hexes) used.add(other);
      hexes.push(hex);
      if (hexes.length === 3) break;
    }
    expect(hexes).toHaveLength(3);
    return { state, hexes };
  }

  const scoreAt = (turn: TurnContext, hex: number): number => pirateOptions(turn).find((option) => option.target === hex)!.score;

  it('counts cloth in the raid score: half a point per cloth, a full point when it makes or breaks a pair', () => {
    const { state, hexes } = pirateBoard();
    const hex = hexes[0]!;
    const score = (own: number, victim: number, cards = 0): number => {
      const board = cloneState(state);
      setCloth(board, SELF, own);
      setCloth(board, 'p2', victim);
      setHand(board, 'p2', { ore: cards });
      return scoreAt(turnFor(board), hex);
    };
    const vp = 1 / PIP_VALUE;
    const none = score(0, 0);
    // 有布匹、0 張手牌的對手也算可偷。
    expect(score(0, 1) - none).toBeCloseTo(0.5 * vp, 8);
    expect(score(0, 2) - none).toBeCloseTo(vp, 8);
    expect(score(1, 1) - score(1, 0)).toBeCloseTo(vp, 8);
    expect(score(0, 0, 8) - none).toBeCloseTo(3.5, 8);
    // 對手有手牌、單枚布匹不湊對：偷牌時拿的是資源，布匹不計。
    expect(score(0, 1, 8) - none).toBeCloseTo(3.5, 8);
  });

  it('counts cloth only where the steal after the move would take it', () => {
    const { state, hexes } = pirateBoard();
    const hex = hexes[0]!;
    const vp = 1 / PIP_VALUE;
    /** 3 張手牌的偷牌價值。 */
    const hand = 1.5 + 0.25 * 3;

    interface Opponent {
      readonly cloth?: number;
      readonly cards?: number;
      readonly bonus?: number;
      /** 在同一個海格另放一艘船。 */
      readonly ship?: boolean;
    }
    const cases: readonly { name: string; own: number; p2: Opponent; p3: Opponent; value: number; cloth: boolean }[] = [
      { name: 'pair of a trailing opponent with cards', own: 0, p2: { cloth: 2, cards: 3 }, p3: { bonus: 2 }, value: hand, cloth: false },
      { name: 'pair of the leader with cards', own: 0, p2: { cloth: 2, cards: 3, bonus: 2 }, p3: {}, value: vp, cloth: true },
      { name: 'own odd cloth', own: 1, p2: { cloth: 1, cards: 3 }, p3: { bonus: 2 }, value: vp, cloth: true },
      { name: 'another candidate holds cards', own: 0, p2: { cloth: 1 }, p3: { cards: 3, ship: true }, value: hand, cloth: false },
      { name: 'no candidate holds cards', own: 0, p2: { cloth: 1 }, p3: { ship: true }, value: 0.5 * vp, cloth: true },
    ];

    for (const entry of cases) {
      const board = cloneState(state);
      if (entry.p3.ship) {
        const { topo } = turnFor(board).model;
        const edge = topo.edges.findIndex((info, at) => !board.board.roads[at] && info.hexes.includes(hex));
        expect(edge, entry.name).toBeGreaterThanOrEqual(0);
        ship(board, 'p3', edge);
      }
      board.players[1]!.bonusPoints += entry.p2.bonus ?? 0;
      board.players[2]!.bonusPoints += entry.p3.bonus ?? 0;
      // 通路先登記成已建立的貿易關係；否則移海盜時規則會補建立，行動者多拿 1 枚布匹。
      clothSlot(board).links = { [SELF]: [tribesOf(board).findIndex((tribe) => tribe.cloth > 0)] };
      setCloth(board, SELF, entry.own);
      // 對照組：同一個盤面、兩位對手都沒有可偷的東西。
      for (const id of ['p2', 'p3']) setHand(board, id, {});
      setCloth(board, 'p2', 0);
      const empty = scoreAt(turnFor(board), hex);
      setCloth(board, 'p2', entry.p2.cloth ?? 0);
      setHand(board, 'p2', { ore: entry.p2.cards ?? 0 });
      setHand(board, 'p3', { ore: entry.p3.cards ?? 0 });
      expect(scoreAt(turnFor(board), hex) - empty, entry.name).toBeCloseTo(entry.value, 8);

      // 海盜真的移過去之後，偷牌鉤子的選擇與評分一致。
      board.pending = { kind: 'moveRobber', actor: SELF, cause: 'seven', pirate: false };
      const moved = applyCommand(board, SELF, { type: 'pending.moveRobber', hex }, seededRng(7));
      expect(moved.ok, entry.name).toBe(true);
      if (!moved.ok) return;
      expect(clothSlot(moved.state).cloth[SELF], entry.name).toBe(entry.own);
      const command = clothAnswerPending(turnFor(moved.state), moved.state.pending as never);
      expect(command, entry.name).toEqual(entry.cloth ? { type: 'cloth.steal', victim: 'p2' } : undefined);
    }
  });

  it('does not count an opponent who only has a road beside the hex', () => {
    const { state, hexes } = pirateBoard();
    const hex = hexes[0]!;
    const edge = turnFor(state).model.topo.edges.findIndex((info, at) => !state.board.roads[at] && info.hexes.includes(hex));
    expect(edge).toBeGreaterThanOrEqual(0);
    // 規則端的偷牌候選人只看船；道路不算。
    state.board.roads[edge] = { player: 'p3', ship: false };
    const score = (cards: number): number => {
      const board = cloneState(state);
      setHand(board, 'p3', { ore: cards });
      return scoreAt(turnFor(board), hex);
    };
    expect(score(8)).toBeCloseTo(score(0), 8);
  });

  it('ignores cloth in the other scenarios', () => {
    const { state, hexes } = pirateBoard();
    const score = (victim: number): number => {
      const board = cloneState(state);
      setCloth(board, 'p2', victim);
      const turn = turnFor(board);
      const model = { ...turn.model, profile: { ...turn.model.profile, scenario: 'new-shores' as const } };
      return scoreAt(Object.create(turn, { model: { value: model } }) as TurnContext, hexes[0]!);
    };
    expect(score(2)).toBeCloseTo(score(0), 8);
  });

  for (const level of LEVELS) {
    it(`moves the pirate to a ship with cloth and is accepted (${level})`, () => {
      const { state, hexes } = pirateBoard();
      setCloth(state, 'p2', 2);
      state.pending = { kind: 'moveRobber', actor: SELF, cause: 'seven', pirate: false };
      const command = decideAndApply(state, createBotPolicy(level), SELF, `pirate ${level}`) as { type: string; hex: number };
      expect(command.type).toBe('pending.moveRobber');
      expect(hexes).toContain(command.hex);
    });
  }

  it('lets easy offer pirate targets only in Cloth for Catan', () => {
    const { state } = pirateBoard();
    const turn = turnFor(state, SELF, 'easy');
    expect(seafarersBanditCandidates(turn, 'seven').length).toBeGreaterThan(0);
    const model = { ...turn.model, profile: { ...turn.model.profile, scenario: 'new-shores' as const } };
    expect(seafarersBanditCandidates(Object.create(turn, { model: { value: model } }) as TurnContext, 'seven')).toEqual([]);
  });

  it('avoids self-blocking own tribe route and plays knight to unblock it', () => {
    const { state, vertex, start } = tribeBoard(2);
    // 規則只在已經連上至少一個部落之後才允許移動海盜（hasTribeRoute），先放一座已接觸某部落的聚落再規劃第二條。
    const first = tribesOf(state).findIndex((entry) => entry.vertex !== vertex);
    const firstTribe = tribesOf(state)[first]!;
    const firstShip = turnFor(state).model.topo.vertices[firstTribe.vertex]!.edges.find((edge) =>
      turnFor(state).model.topo.edges[edge]!.hexes.every((hex) => state.board.layout.terrain[hex] === 'sea'),
    )!;
    const [va, vb] = turnFor(state).model.topo.edges[firstShip]!.vertices;
    const anchor = va === firstTribe.vertex ? vb : va;
    if (anchor !== start && isFreeSpot(turnFor(state).model, anchor)) settle(state, SELF, anchor);
    ship(state, SELF, firstShip);
    clothSlot(state).links = { [SELF]: [first] };
    for (const entry of tribesOf(state)) if (entry.vertex !== vertex) entry.cloth = 0;

    const route = tribePlans(turnFor(state)).find((plan) => plan.vertex === vertex)!.ships!;
    const seaHex = turnFor(state).model.topo.edges[route[0]!]!.hexes.find((hex) => state.board.layout.terrain[hex] === 'sea')!;
    if (state.board.pirate === seaHex) state.board.pirate = null;
    const clearTurn = turnFor(state);
    const clearScore = pirateOptions(clearTurn).find((option) => option.target === seaHex)!.score;
    const otherHex = pirateOptions(clearTurn).find((option) => option.target !== null && option.target !== seaHex)!.target!;
    expect(clearScore).toBeLessThan(pirateOptions(clearTurn).find((option) => option.target === otherHex)!.score);

    // 海盜停在自己部落航線上、且手上有船費與騎士卡：preroll 打騎士移走海盜。
    const blocked = cloneState(state);
    blocked.turn.phase = 'preroll';
    blocked.board.pirate = seaHex;
    blocked.players[0]!.devCards = ['knight'];
    setHand(blocked, SELF, { lumber: 2, wool: 2 });
    const preroll = seafarersPreroll(turnFor(blocked));
    expect(preroll).toHaveLength(1);
    expect(preroll[0]!.item.type).toBe('dev.playKnight');
    expect((preroll[0]!.item as unknown as { hex: number | null }).hex).not.toBe(seaHex);
  });

  it('values disrupting rivals open tribe routes even from a coastal settlement', () => {
    const { state, vertex } = tribeBoard(2);
    for (const entry of tribesOf(state)) if (entry.vertex !== vertex) entry.cloth = 0;
    // p1 已經連上部落並走遠；p2 在另一個大島港口旁剛放聚落，還沒造船，準備朝同一個部落出海。
    for (const edge of tribePlans(turnFor(state))[0]!.ships!) ship(state, SELF, edge);
    clothSlot(state).links = { [SELF]: [tribesOf(state).findIndex((entry) => entry.vertex === vertex)] };
    const { model } = turnFor(state);
    let picked: { rivalStart: number; blockHex: number } | null = null;
    for (const v of bigIslandVertices(state)) {
      if (!isFreeSpot(model, v)) continue;
      const b = cloneState(state);
      settle(b, 'p2', v);
      const m2 = turnFor(b, 'p2').model;
      const routes = openTribeRoutes(m2, 'p2', 3);
      if (routes.length === 0) continue;
      const hex = routes[0]!.edges
        .flatMap((edge) => [...m2.topo.edges[edge]!.hexes])
        .find((h) => b.board.layout.terrain[h] === 'sea' && disruptedTribeEdges(m2, 'p2', routes, h, 3).size > 0);
      if (hex !== undefined) {
        picked = { rivalStart: v, blockHex: hex };
        break;
      }
    }
    expect(picked).not.toBeNull();
    settle(state, 'p2', picked!.rivalStart);
    const scoreBlocked = scoreAt(turnFor(state), picked!.blockHex);
    // 對照：該部落沒有布匹時，p2 沒有活躍部落航線，該格不再有額外封鎖加分。
    const emptyTribe = cloneState(state);
    for (const entry of tribesOf(emptyTribe)) entry.cloth = 0;
    expect(scoreBlocked).toBeGreaterThan(scoreAt(turnFor(emptyTribe), picked!.blockHex));
  });

  it('does not add disruption bonus when a rival has an equidistant bypass around the pirate', () => {
    const empty = emptyBoard();
    let tested = 0;
    for (const start of bigIslandVertices(empty)) {
      if (tested > 0) break;
      const base = cloneState(empty);
      settle(base, SELF, start);
      const plan = tribePlans(turnFor(base))[0];
      if (!plan) continue;
      for (const edge of plan.ships!) ship(base, SELF, edge);
      const tribeIndex = tribesOf(base).findIndex((entry) => entry.vertex === plan.vertex);
      clothSlot(base).links = { [SELF]: [tribeIndex] };
      for (const entry of tribesOf(base)) if (entry.vertex !== plan.vertex) entry.cloth = 0;
      const { model } = turnFor(base);
      for (const v of bigIslandVertices(base)) {
        if (!isFreeSpot(model, v)) continue;
        const b = cloneState(base);
        settle(b, 'p2', v);
        const m2 = turnFor(b, 'p2').model;
        const routes = openTribeRoutes(m2, 'p2', 4);
        if (routes.length === 0) continue;
        const bypassHex = routes[0]!.edges
          .flatMap((edge) => [...m2.topo.edges[edge]!.hexes])
          .find(
            (h) =>
              b.board.layout.terrain[h] === 'sea' &&
              b.board.pirate !== h &&
              disruptedTribeEdges(m2, 'p2', routes, h, 4).size === 0,
          );
        if (bypassHex === undefined) continue;
        tested += 1;
        const emptyTribe = cloneState(b);
        for (const entry of tribesOf(emptyTribe)) entry.cloth = 0;
        expect(scoreAt(turnFor(b), bypassHex)).toBeCloseTo(scoreAt(turnFor(emptyTribe), bypassHex), 10);
        break;
      }
    }
    expect(tested).toBeGreaterThan(0);
  });

  it('deduplicates shared bottleneck edges across multiple rival open tribe routes', () => {
    const empty = emptyBoard();
    let tested = 0;
    for (const rivalStart of bigIslandVertices(empty)) {
      if (tested > 0) break;
      const b = cloneState(empty);
      settle(b, 'p2', rivalStart);
      const m2 = turnFor(b, 'p2').model;
      const routes = openTribeRoutes(m2, 'p2', 4);
      if (routes.length < 2) continue;
      for (let hex = 0; hex < m2.topo.hexes.length && tested === 0; hex++) {
        if (b.board.layout.terrain[hex] !== 'sea' || b.board.pirate === hex) continue;
        const blockedModel = { ...m2, view: { ...m2.view, board: { ...m2.view.board, pirate: hex } } };
        const blockedSearch = searchShips(blockedModel, 'p2', 4);
        const slowed = routes.filter(
          (route) =>
            blockedSearch.distance[route.vertex]! > route.ships &&
            route.edges.some((edge) => m2.topo.edges[edge]!.hexes.includes(hex)),
        );
        if (slowed.length < 2) continue;
        const perRoute = slowed.map((route) => route.edges.filter((edge) => m2.topo.edges[edge]!.hexes.includes(hex)));
        const unique = new Set(perRoute.flat());
        if (perRoute.every((list) => list.length === 1) && unique.size === 1) {
          const keepVertices = new Set(slowed.slice(0, 2).map((route) => route.vertex));
          let setup: GameState | null = null;
          for (const v of bigIslandVertices(b)) {
            if (v === rivalStart || !isFreeSpot(m2, v)) continue;
            const probe = cloneState(b);
            settle(probe, SELF, v);
            const ownPlan = tribePlans(turnFor(probe)).find((plan) => !keepVertices.has(plan.vertex!));
            if (!ownPlan) continue;
            for (const edge of ownPlan.ships!) ship(probe, SELF, edge);
            const m1 = turnFor(probe, SELF).model;
            const d1 = searchShips(m1, SELF, 4).distance;
            if (slowed.slice(0, 2).some((route) => d1[route.vertex]! <= 4)) continue;
            for (const entry of tribesOf(probe)) if (!keepVertices.has(entry.vertex)) entry.cloth = 0;
            const linkedIndex = tribesOf(probe).findIndex((entry) => entry.vertex === ownPlan.vertex);
            clothSlot(probe).links = { [SELF]: [linkedIndex] };
            setup = probe;
            break;
          }
          if (setup === null) continue;
          const oneOnly = cloneState(setup);
          tribesOf(oneOnly).find((entry) => entry.vertex === slowed[1]!.vertex)!.cloth = 0;
          const none = cloneState(setup);
          for (const entry of tribesOf(none)) entry.cloth = 0;
          const sBoth = scoreAt(turnFor(setup), hex);
          const sOne = scoreAt(turnFor(oneOnly), hex);
          const sNone = scoreAt(turnFor(none), hex);
          expect(sBoth).toBeGreaterThan(sNone);
          expect(sBoth).toBeCloseTo(sOne, 10);
          tested += 1;
        }
      }
    }
    expect(tested).toBeGreaterThan(0);
  });

  it('does not double-count an edge shared by frontier and rival open tribe routes', () => {
    const empty = emptyBoard();
    let tested = 0;
    for (const rivalStart of bigIslandVertices(empty)) {
      if (tested > 0) break;
      const b = cloneState(empty);
      settle(b, 'p2', rivalStart);
      const initialRoutes = openTribeRoutes(turnFor(b, 'p2').model, 'p2', 4).filter((r) => r.edges.length >= 2);
      for (const route of initialRoutes) {
        if (tested > 0) break;
        const step0 = route.edges[0]!;
        const nextEdge = route.edges[1]!;
        const withShip = cloneState(b);
        ship(withShip, 'p2', step0);
        const m2 = turnFor(withShip, 'p2').model;
        const openAfter = openTribeRoutes(m2, 'p2', 4);
        const hex = m2.topo.edges[nextEdge]!.hexes.find((h) => {
          if (withShip.board.layout.terrain[h] !== 'sea' || withShip.board.pirate === h) return false;
          // step0 已經占住一條邊，共享 step0 與 nextEdge 的海格從這個船端只會有 nextEdge 一條 frontier 邊。
          if (!m2.topo.edges[step0]!.hexes.includes(h)) return false;
          const blocked = disruptedTribeEdges(m2, 'p2', openAfter, h, 4);
          return blocked.size === 1 && blocked.has(nextEdge);
        });
        if (hex === undefined) continue;
        // 找一個遠離 hex 與該部落的 p1 起點，確保 p1 自身路線不受部落有布與否影響。
        let setup: GameState | null = null;
        for (const v of bigIslandVertices(withShip)) {
          if (v === rivalStart || !isFreeSpot(m2, v)) continue;
          const probe = cloneState(withShip);
          settle(probe, SELF, v);
          const ownPlan = tribePlans(turnFor(probe)).find((plan) => plan.vertex !== route.vertex);
          if (!ownPlan) continue;
          for (const edge of ownPlan.ships!) ship(probe, SELF, edge);
          const d1 = searchShips(turnFor(probe, SELF).model, SELF, 4).distance;
          if (d1[route.vertex]! <= 4) continue;
          for (const entry of tribesOf(probe)) if (entry.vertex !== route.vertex) entry.cloth = 0;
          clothSlot(probe).links = { [SELF]: [tribesOf(probe).findIndex((entry) => entry.vertex === ownPlan.vertex)] };
          setup = probe;
          break;
        }
        if (setup === null) continue;
        const frontierOnly = cloneState(setup);
        for (const entry of tribesOf(frontierOnly)) entry.cloth = 0;
        const noShip = cloneState(frontierOnly);
        noShip.board.roads[step0] = null;
        const gainFrontier = scoreAt(turnFor(frontierOnly), hex) - scoreAt(turnFor(noShip), hex);
        const gainWithTribe = scoreAt(turnFor(setup), hex) - scoreAt(turnFor(noShip), hex);
        // frontier 只有 nextEdge 一條（未達上限 2），與部落航線合併後仍只計一次，不可重複累加。
        expect(gainFrontier).toBeCloseTo(1.5, 10);
        expect(gainWithTribe).toBeCloseTo(gainFrontier, 10);
        tested += 1;
      }
    }
    expect(tested).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 偷牌
// ---------------------------------------------------------------------------

describe('Cloth for Catan: stealing after moving the pirate', { timeout: GAME_TIMEOUT }, () => {
  interface Victim {
    readonly cloth: number;
    readonly cards: number;
    readonly bonus?: number;
  }

  /** 行動者持有 `own` 枚布匹，依序給兩位候選人指定的布匹、手牌與額外分數。 */
  function stealBoard(own: number, victims: readonly Victim[]): { state: GameState; actor: string; ids: string[] } {
    const state = actionStates(PROFILE, 'fixed', 1)[0]!;
    state.offers = [];
    stageClothSteal(state, seededRng(5), true);
    const actor = actorOf(state).id;
    const others = state.players.filter((player) => player.id !== actor);
    setCloth(state, actor, own);
    for (const [index, player] of others.entries()) {
      const victim = victims[index] ?? { cloth: 0, cards: 0 };
      setCloth(state, player.id, victim.cloth);
      for (const resource of RESOURCES) {
        state.bank[resource] += player.resources[resource];
        player.resources[resource] = 0;
      }
      state.bank.ore -= victim.cards;
      player.resources.ore = victim.cards;
      player.bonusPoints += victim.bonus ?? 0;
    }
    const ids = others.slice(0, victims.length).map((player) => player.id);
    (state.pending as { candidates: string[] }).candidates = ids;
    return { state, actor, ids };
  }

  function answer(state: GameState, actor: string, level: BotLevel): { command: BotCommand; hook: string | null } {
    const instrument = createPolicyInstrument();
    const modules = instrument.wrap(botModulesOf(requireProfile(PROFILE)));
    const command = createBotPolicy(level, { modules }).decide(viewFor(state, actor), contextOf(actor))!;
    expect(applyCommand(state, actor, command, seededRng(7)).ok, JSON.stringify(command)).toBe(true);
    return { command, hook: instrument.observe({ actor, command }) };
  }

  for (const level of LEVELS) {
    it(`steals cloth when it completes its own pair (${level})`, () => {
      const { state, actor, ids } = stealBoard(1, [{ cloth: 1, cards: 3 }]);
      expect(answer(state, actor, level)).toEqual({ command: { type: 'cloth.steal', victim: ids[0] }, hook: 'answerPending' });
    });

    it(`steals cloth when it breaks the leader's pair (${level})`, () => {
      const { state, actor, ids } = stealBoard(0, [{ cloth: 2, cards: 3, bonus: 6 }, { cloth: 0, cards: 1 }]);
      expect(answer(state, actor, level)).toEqual({ command: { type: 'cloth.steal', victim: ids[0] }, hook: 'answerPending' });
    });

    it(`leaves the card steal to base when cloth gains nothing (${level})`, () => {
      // 自己雙數；領先者單數（拆不了對），雙數的那位不是領先者。
      const { state, actor } = stealBoard(0, [{ cloth: 1, cards: 3, bonus: 6 }, { cloth: 2, cards: 2 }]);
      const result = answer(state, actor, level);
      expect(result.command.type).toBe('pending.steal');
      expect(result.hook).toBeNull();
      expect(clothAnswerPending(turnFor(state, actor, level), state.pending as never)).toBeUndefined();
    });

    it(`answers itself when the only candidate has cloth and no cards (${level})`, () => {
      const { state, actor, ids } = stealBoard(0, [{ cloth: 1, cards: 0 }]);
      expect(answer(state, actor, level)).toEqual({ command: { type: 'cloth.steal', victim: ids[0] }, hook: 'answerPending' });
    });

    it(`takes a card from the other candidate when only the cloth holder has no cards (${level})`, () => {
      // 「候選人都沒有手牌」看全部候選人，不只看有布匹的那些。
      const { state, actor, ids } = stealBoard(2, [{ cloth: 1, cards: 0 }, { cloth: 0, cards: 2 }]);
      expect(clothAnswerPending(turnFor(state, actor, level), state.pending as never)).toBeUndefined();
      expect(answer(state, actor, level)).toEqual({ command: { type: 'pending.steal', victim: ids[1] }, hook: null });
    });

    it(`measures the leader's pair against the opponents only (${level})`, () => {
      const { state, actor, ids } = stealBoard(2, [{ cloth: 2, cards: 3, bonus: 4 }]);
      state.players.find((player) => player.id === actor)!.bonusPoints += 8;
      const { players } = turnFor(state, actor, level).view;
      const scoreOf = (id: string) => players.find((player) => player.id === id)!.publicScore;
      // 行動者全場最高，候選人在對手中最高。
      expect(scoreOf(actor)).toBeGreaterThan(scoreOf(ids[0]!));
      for (const player of players) {
        if (player.id !== actor && player.id !== ids[0]) expect(scoreOf(ids[0]!)).toBeGreaterThan(player.publicScore);
      }
      expect(answer(state, actor, level)).toEqual({ command: { type: 'cloth.steal', victim: ids[0] }, hook: 'answerPending' });
    });
  }

  it('is accepted from the fallback when the only candidate has cloth and no cards', () => {
    const { state, actor, ids } = stealBoard(0, [{ cloth: 1, cards: 0 }]);
    expect(decideAndApply(state, fallbackPolicy, actor, 'fallback cloth only')).toEqual({ type: 'cloth.steal', victim: ids[0] });
  });

  it('prefers the victim whose pair it breaks', () => {
    // 兩位都能湊成自己的一對；第二位雖然分數低，偷了會拆掉他的一對。
    const { state, actor, ids } = stealBoard(1, [{ cloth: 1, cards: 3, bonus: 6 }, { cloth: 2, cards: 1 }]);
    expect(answer(state, actor, 'standard').command).toEqual({ type: 'cloth.steal', victim: ids[1] });
  });

  it('has no opinion on a robber steal, another player or another scenario', () => {
    const { state, actor } = stealBoard(1, [{ cloth: 1, cards: 3 }]);
    const turn = turnFor(state, actor);
    expect(clothAnswerPending(turn, state.pending as never)).toMatchObject({ type: 'cloth.steal' });
    const model = { ...turn.model, profile: { ...turn.model.profile, scenario: 'new-shores' as const } };
    expect(clothAnswerPending(Object.create(turn, { model: { value: model } }) as TurnContext, state.pending as never)).toBeUndefined();
    const other = state.players.find((player) => player.id !== actor)!.id;
    expect(clothAnswerPending(turnFor(state, other), state.pending as never)).toBeUndefined();
    // 強盜的偷牌沒有 `clothVictims`。
    const robber = cloneState(state);
    (robber.pending as { pirate: boolean }).pirate = false;
    expect(clothAnswerPending(turnFor(robber, actor), robber.pending as never)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 設置
// ---------------------------------------------------------------------------

describe('Cloth for Catan: choosing the starting robber hex', { timeout: GAME_TIMEOUT }, () => {
  const variable = (seed: number): GameState => newBotGame({ profileId: PROFILE, players: 3, seed, setupMode: 'variable' }).state;

  it('is answered by the strategy and accepted for both levels', () => {
    for (const seed of [1, 2, 3]) {
      const state = variable(seed);
      expect(state.turn.setup?.stage).toBe('robber');
      const actor = actorOf(state).id;
      for (const level of LEVELS) {
        const instrument = createPolicyInstrument();
        const modules = instrument.wrap(botModulesOf(requireProfile(PROFILE)));
        const command = createBotPolicy(level, { modules }).decide(viewFor(state, actor), contextOf(actor))!;
        const label = `seed ${seed} ${level}`;
        expect(command.type, label).toBe('cloth.robber');
        expect(instrument.observe({ actor, command }), label).toBe('setup');
        expect(applyCommand(state, actor, command, seededRng(7)).ok, label).toBe(true);
      }
    }
  });

  /**
   * 只有兩個 12 號格與某個路口另外兩格（6、8）有圓片，那個路口也碰到 `touched` 這個 12 號格：它是唯一最好的開局點，
   * 強盜放到另一個 12 號格才不影響它。找不到這種版圖時回 null。
   */
  function lopsided(seed: number, touched: 0 | 1): { state: GameState; best: number; touched: number; other: number } | null {
    const state = variable(seed);
    const actor = actorOf(state).id;
    const { model, view } = turnFor(state, actor);
    const twelves = [...moduleHints(view.hints, 'seafarers')!.targets!['cloth.robber']!].sort((a, b) => a - b);
    const hex = twelves[touched]!;
    const other = twelves[1 - touched]!;
    for (const best of model.hexVertices[hex]!) {
      const hexes = model.topo.vertices[best]!.hexes;
      const rest = hexes.filter((candidate) => candidate !== hex);
      if (rest.length !== 2 || hexes.includes(other) || touchesSmallIsland(turnFor(state, actor), best)) continue;
      if (!rest.every((candidate) => model.hexResource[candidate])) continue;
      const board = cloneState(state);
      board.board.layout.numbers = board.board.layout.numbers.map((_, at) =>
        at === rest[0] ? 6 : at === rest[1] ? 8 : twelves.includes(at) ? 12 : null,
      );
      const turn = turnFor(board, actor);
      const scoreWith = (blocked: number): number =>
        Math.max(
          ...turn.model.topo.vertices
            .map((_, vertex) => vertex)
            .filter((vertex) => islandsAt(turn.model, vertex).length > 0 && !touchesSmallIsland(turn, vertex))
            .map((vertex) => setupSpotScore(turn, vertex, blocked)),
        );
      if (scoreWith(other) > scoreWith(hex)) return { state: board, best, touched: hex, other };
    }
    return null;
  }

  for (const touched of [0, 1] as const) {
    it(`keeps the robber away from its preferred opening spot (spot beside the ${touched === 0 ? 'lower' : 'higher'} 12 hex)`, () => {
      let board: ReturnType<typeof lopsided> = null;
      for (let seed = 1; !board && seed <= 20; seed++) board = lopsided(seed, touched);
      expect(board).not.toBeNull();
      const actor = actorOf(board!.state).id;
      const command = createBotPolicy('standard').decide(viewFor(board!.state, actor), contextOf(actor));
      expect(command).toEqual({ type: 'cloth.robber', hex: board!.other });
    });
  }

  it('takes the lower hex when both leave the same opening spots', () => {
    const state = variable(1);
    const actor = actorOf(state).id;
    const twelves = moduleHints(turnFor(state, actor).view.hints, 'seafarers')!.targets!['cloth.robber']!;
    // 沒有任何圓片產能差異：兩個候選同分。
    state.board.layout.numbers = state.board.layout.numbers.map((_, at) => (twelves.includes(at) ? 12 : null));
    state.board.layout.terrain = state.board.layout.terrain.map((terrain, at) => (twelves.includes(at) ? 'forest' : terrain));
    state.board.layout.harbors = [];
    const command = createBotPolicy('standard').decide(viewFor(state, actor), contextOf(actor));
    expect(command).toEqual({ type: 'cloth.robber', hex: Math.min(...twelves) });
  });
});

describe('Cloth for Catan: starting resources come with the third village', { timeout: GAME_TIMEOUT }, () => {
  /** 以保底走開局，停在第一個符合條件的起始村落步驟。 */
  function villageStep(profileId: string, setupMode: SetupMode, wanted: (setup: NonNullable<GameState['turn']['setup']>) => boolean): GameState {
    let { state, rng } = newBotGame({ profileId, players: 3, seed: 1, setupMode });
    for (let step = 0; step < 40 && state.turn.phase === 'setup'; step++) {
      const setup = state.turn.setup!;
      if (setup.stage === 'building' && wanted(setup)) return state;
      const actor = actorOf(state).id;
      const outcome = applyCommand(state, actor, fallbackPolicy.decide(viewFor(state, actor), contextOf(actor))!, rng);
      expect(outcome.ok).toBe(true);
      if (outcome.ok) state = outcome.state;
    }
    throw new Error('no such setup step');
  }

  /** 每個合法開局點上，`setupSpotScore` 在兩個 turn 之間的差，以及該點的資源格數。 */
  function grants(a: TurnContext, b: TurnContext): { difference: number; resources: number }[] {
    const legal = a.view.hints!.legalSettlements;
    expect(legal.length).toBeGreaterThan(0);
    return legal.map((vertex) => ({
      difference: setupSpotScore(a, vertex) - setupSpotScore(b, vertex),
      resources: a.model.topo.vertices[vertex]!.hexes.filter((hex) => a.model.hexResource[hex]).length,
    }));
  }

  const asScenario = (turn: TurnContext, scenario: 'new-shores' | 'cloth-for-catan'): TurnContext =>
    Object.create(turn, { model: { value: { ...turn.model, profile: { ...turn.model.profile, scenario } } } }) as TurnContext;

  const expectGrant = (rows: readonly { difference: number; resources: number }[]): void => {
    expect(rows.some((row) => row.resources > 0)).toBe(true);
    for (const row of rows) expect(row.difference).toBeCloseTo(0.3 * row.resources, 10);
  };

  it('adds no starting resource bonus to the second village', () => {
    const state = villageStep(PROFILE, 'fixed', (setup) => setup.round === 2 && setup.third !== true);
    const turn = turnFor(state, actorOf(state).id);
    expect(turn.view.turn.setup).toMatchObject({ round: 2 });
    expect(turn.view.turn.setup?.third).toBeUndefined();
    // 對照：同一個盤面照「第 2 輪就給起始資源」的劇本算，多出每個資源格 0.3。
    expectGrant(grants(asScenario(turn, 'new-shores'), turn));
  });

  it('adds it to the third village', () => {
    const state = villageStep(PROFILE, 'fixed', (setup) => setup.third === true);
    const turn = turnFor(state, actorOf(state).id);
    expect(turn.view.turn.setup?.third).toBe(true);
    const second = Object.create(turn, {
      view: { value: { ...turn.view, turn: { ...turn.view.turn, setup: { ...turn.view.turn.setup!, third: undefined } } } },
    }) as TurnContext;
    expectGrant(grants(turn, second));
  });

  it('still adds it to the second village of New Shores', () => {
    const state = villageStep('sf-new-shores-2025', 'fixed', (setup) => setup.round === 2);
    const turn = turnFor(state, actorOf(state).id);
    // 對照：布匹產地的第二個村落（沒有 `third`）不給。
    expectGrant(grants(turn, asScenario(turn, 'cloth-for-catan')));
  });
});
