/**
 * 喀坦奇觀的 bot（劇本 bot spec §5.7、§7，切片 SB6）：B-GAME、Q2 與固定盤面。
 *
 * - B-GAME：見 `sf-scenario-game.ts`；結束原因只能是 `wonderComplete` 或 `wonderLead`（絕不能沒有 cause）。另外在每一步
 *   之前以規則端試套用所有指令，核對「有當場致勝的一步就一定送出」。
 * - Q2（profile 合計，只在 `BOTS_SEEDS=10`、即 5 個劇本種子時斷言；其他時候只印計數）：平均每局 `wonder.built`
 *   ≥ 4 次；easy 與 standard 座位各自至少認領一次。
 * - I9：認領與認領例外、致勝步、`keepCandidate`（N7）、蓋層與認領條件的計畫、防守強盜、easy 與 standard 的差異。
 */

import { describe, expect, it } from 'vitest';
import {
  actionHints,
  applyCommand,
  BASE_AWARD_RULES,
  COSTS,
  recomputeAwards,
  requireProfile,
  seededRng,
  topologyOf,
  WONDERS,
  type GameState,
  type Resource,
  type WonderId,
} from '@katan/rules';
import { setHand } from '../../rules/test/helpers.ts';
import { emptySeafarersGame, road as buildRoad, settle, ship as buildShip } from '../../rules/test/seafarers-helpers.ts';
import { routeLength, targetOf } from '../src/board.ts';
import { banditChoice } from '../src/base/robber.ts';
import { canAfford, etaRounds, type Plan } from '../src/economy.ts';
import { handRelief, turnContext } from '../src/heuristic.ts';
import { botModulesOf } from '../src/modules/registry.ts';
import type { BotModule, TurnContext } from '../src/modules/types.ts';
import { seafarersActions, seafarersFreeRouteCandidates } from '../src/modules/seafarers/actions.ts';
import { seafarersBanditCandidates } from '../src/modules/seafarers/bandit.ts';
import { islandSettlementPlans, seafarersPlanStep } from '../src/modules/seafarers/plan.ts';
import {
  claimException,
  isWonderProtectedEdge,
  meetsCondition,
  ownWonder,
  WONDER_KEEP_ETA,
  WONDER_LEVEL,
  WONDER_SITE,
  WONDER_WIN_VALUE,
  wonderActions,
  wonderAllowTrade,
  wonderDefenseCandidates,
  wonderEta,
  wonderKeepCandidate,
  wonderSitePlans,
  winsByCommand,
  wonderWinningStep,
} from '../src/modules/seafarers/scenarios/wonders.ts';
import { createBotPolicy } from '../src/policy.ts';
import { botSeed } from '../src/seed.ts';
import { islandsAt } from '../src/sea.ts';
import type { BotCommand, BotLevel, OfferPhase } from '../src/types.ts';
import { cloneState, GAME_TIMEOUT, SCENARIO_RELEASE_SEED_COUNT, seedsFor, viewFor } from './harness.ts';
import type { ModuleTestKit } from './modules/types.ts';
import { scenarioBGame, scenarioGameCount, type ScenarioGame } from './sf-scenario-game.ts';
import { contextOf } from './sf-scenario-states.ts';

const PROFILE = 'sf-wonders-of-catan-2025';
const LEVELS: readonly BotLevel[] = ['standard', 'easy'];
const SELF = 'p1';
const RIVAL = 'p2';
const TARGET = 10;
/** Q2 的初值（spec §7.2）。 */
const BUILT_PER_GAME = 4;

declare const console: { table(data: unknown): void; log(...args: unknown[]): void };

// ---------------------------------------------------------------------------
// B-GAME、必勝步掃描、Q2
// ---------------------------------------------------------------------------

/** 認領與蓋層的次數（認領只計策略送出的指令），以及結束原因。 */
const wonderKit: ModuleTestKit = {
  id: 'woc',
  mechanics: () => {
    const counts = { built: 0, standardClaims: 0, easyClaims: 0, wonderComplete: 0, wonderLead: 0 };
    return {
      observe({ level, command, source, events }) {
        counts.built += events.filter((event) => event.type === 'wonder.built').length;
        for (const event of events) {
          if (event.type !== 'game.finished') continue;
          if (event.params.cause === 'wonderComplete') counts.wonderComplete += 1;
          if (event.params.cause === 'wonderLead') counts.wonderLead += 1;
        }
        if (command.type !== 'wonder.choose' || source !== 'policy') return;
        if (level === 'standard') counts.standardClaims += 1;
        if (level === 'easy') counts.easyClaims += 1;
      },
      snapshot: () => counts,
    };
  },
};

/** 行動者在這個狀態下，依規則端試套用後當場獲勝的所有盤面指令與蓋層。 */
function winningByRules(state: GameState): BotCommand[] {
  const actor = state.players[state.turn.seat]!.id;
  const pending = state.pending;
  if (state.turn.phase !== 'action' || (pending && pending.kind !== 'freeRoads')) return [];
  const hints = actionHints(state, actor);
  const sf = hints.modules!.seafarers as { legalShips: number[]; movableShips: { edge: number; targets: number[] }[] };
  const commands = [
    { type: 'wonder.build' },
    ...hints.legalCities.map((vertex) => ({ type: 'build.city', vertex })),
    ...hints.legalSettlements.map((vertex) => ({ type: 'build.settlement', vertex })),
    ...hints.legalRoads.map((edge) => ({ type: 'build.road', edge })),
    ...sf.legalShips.map((edge) => ({ type: 'build.ship', edge })),
    ...sf.movableShips.flatMap((movable) => movable.targets.map((to) => ({ type: 'ship.move', from: movable.edge, to }))),
  ] as BotCommand[];
  return commands.filter((command) => winsByRules(state, command));
}

function winsByRules(state: GameState, command: BotCommand): boolean {
  const actor = state.players[state.turn.seat]!.id;
  const outcome = applyCommand(state, actor, command, seededRng(1));
  return outcome.ok && outcome.state.result?.playerId === actor;
}

/** 有當場致勝的一步、這一步卻沒有獲勝時回報。掃描逐步進行（每一步之後看下一個決策）。 */
function winScanner() {
  const missed: string[] = [];
  let previous: GameState | null = null;
  const seen = { winnable: 0 };
  return {
    missed,
    seen,
    step(after: GameState): readonly string[] {
      // 上一步之後有致勝步，而這一步沒有讓行動者獲勝。
      const out: string[] = [];
      if (previous) {
        const actor = previous.players[previous.turn.seat]!.id;
        if (winningByRules(previous).length > 0) {
          seen.winnable += 1;
          if (after.result?.playerId !== actor) out.push(`seq ${previous.seq} ${actor} missed a winning step`);
        }
      }
      previous = cloneState(after);
      missed.push(...out);
      return out;
    },
  };
}

describe('Wonders of Katan B-GAME', () => {
  const scanner = winScanner();
  const games = scenarioBGame(PROFILE, ['wonderComplete', 'wonderLead'], {
    countStrategy: true,
    kits: [wonderKit],
    stepProblems: scanner.step,
  });
  const release = seedsFor(requireProfile(PROFILE)).length === SCENARIO_RELEASE_SEED_COUNT;
  const of = (game: ScenarioGame, key: string): number => game.run.mechanics[`woc.${key}`] ?? 0;
  const counts = () => {
    const sum = (key: string) => games.reduce((total, game) => total + of(game, key), 0);
    return {
      games: games.length,
      built: sum('built'),
      standardClaims: sum('standardClaims'),
      easyClaims: sum('easyClaims'),
      wonderComplete: sum('wonderComplete'),
      wonderLead: sum('wonderLead'),
    };
  };

  it('prints the Q2 counts and ends every game through a wonder', () => {
    expect(games).toHaveLength(scenarioGameCount(PROFILE));
    console.table(
      games.map((game) => ({
        game: `${PROFILE} ${game.players}p ${game.setupMode} s${game.seed}`,
        steps: game.run.steps,
        stagnant: game.run.longestStagnation,
        cause: game.run.state.result?.cause,
        built: of(game, 'built'),
        stdClaims: of(game, 'standardClaims'),
        easyClaims: of(game, 'easyClaims'),
      })),
    );
    console.log(`Q2 ${PROFILE}: ${JSON.stringify(counts())}`);
    const total = counts();
    expect(total.wonderComplete + total.wonderLead).toBe(total.games);
    // 每一局的最後一步至少讓掃描器看過一次致勝步，確認它沒有空轉。
    expect(scanner.seen.winnable).toBeGreaterThanOrEqual(total.games);
    expect(scanner.missed).toEqual([]);
  });

  it.skipIf(!release)('meets the Q2 thresholds across the profile', () => {
    const total = counts();
    expect(total.games).toBe(scenarioGameCount(PROFILE));
    expect(total.built / total.games, `built ${total.built}/${total.games}`).toBeGreaterThanOrEqual(BUILT_PER_GAME);
    expect(total.standardClaims, 'standard claims').toBeGreaterThan(0);
    expect(total.easyClaims, 'easy claims').toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 固定盤面的共用工具
// ---------------------------------------------------------------------------

interface WondersSlot {
  wonders: {
    markers: { greatWall: number[]; greatBridge: number[]; x: number[] };
    owned: Record<string, WonderId | null>;
    levels: Record<string, number>;
  };
}

const wondersSlot = (state: GameState) => (state.moduleState!.seafarers as unknown as WondersSlot).wonders;
const player = (state: GameState, id = SELF) => state.players.find((candidate) => candidate.id === id)!;
const def = (id: WonderId) => WONDERS.find((wonder) => wonder.id === id)!;

/** 沒有任何棋子與手牌的 3 人行動階段，輪到 p1；發展牌堆清空，需要的測試自己放。 */
function emptyBoard(): GameState {
  const state = emptySeafarersGame(3, 0, 'action', PROFILE);
  state.board.buildings.fill(null);
  state.board.roads.fill(null);
  return state;
}

function claim(state: GameState, id: WonderId, level = 0, owner = SELF): GameState {
  wondersSlot(state).owned[owner] = id;
  wondersSlot(state).levels[owner] = level;
  return state;
}

const markerSet = (state: GameState): Set<number> => {
  const { greatWall, greatBridge, x } = wondersSlot(state).markers;
  return new Set([...greatWall, ...greatBridge, ...x]);
};

const neighbors = (state: GameState, vertex: number): number[] => {
  const topo = topologyOf(state);
  return topo.vertices[vertex]!.edges.map((edge) => topo.edges[edge]!.vertices.find((other) => other !== vertex)!);
};

const portVertices = (state: GameState): Set<number> =>
  new Set(state.board.layout.harbors.flatMap((harbor) => [...topologyOf(state).edges[harbor.edge]!.vertices]));

/** 大島上、遠離彼此與標記、不在港口上的空路口；`want` 可以再篩選。 */
function mainSpots(state: GameState, count: number, want: (vertex: number) => boolean = () => true): number[] {
  const markers = markerSet(state);
  const ports = portVertices(state);
  const topo = topologyOf(state);
  const out: number[] = [];
  const near = new Set<number>();
  state.board.buildings.forEach((building, vertex) => {
    if (building) for (const at of [vertex, ...neighbors(state, vertex)]) near.add(at);
  });
  for (let vertex = 0; vertex < topo.vertices.length && out.length < count; vertex++) {
    const onMain = topo.vertices[vertex]!.hexes.some(
      (hex) => state.board.layout.islands[hex] === 1 && state.board.layout.terrain[hex] !== 'sea',
    );
    if (!onMain || markers.has(vertex) || ports.has(vertex) || near.has(vertex) || !want(vertex)) continue;
    out.push(vertex);
    for (const at of [vertex, ...neighbors(state, vertex), ...neighbors(state, vertex).flatMap((v) => neighbors(state, v))]) near.add(at);
  }
  expect(out, 'main island spots').toHaveLength(count);
  return out;
}

/** p1 的分數補到 `score`（含村落與獎項，用加分補足）。`score` 不能低於盤面上已有的分數。 */
function atScore(state: GameState, score: number, id = SELF): GameState {
  const next = cloneState(state);
  const target = player(next, id);
  target.bonusPoints = 0;
  target.bonusPoints = score - scoreOfView(next, id);
  expect(target.bonusPoints, `bonus points of ${id} at ${score}`).toBeGreaterThanOrEqual(0);
  expect(scoreOfView(next, id)).toBe(score);
  return next;
}

const scoreOfView = (state: GameState, id: string): number => viewFor(state, id).players.find((entry) => entry.id === id)!.publicScore;

const turnFor = (state: GameState, level: BotLevel = 'standard', modules?: readonly BotModule[], id = SELF): TurnContext =>
  turnContext(viewFor(state, id), { ...contextOf(id), level }, level, modules);

const decide = (
  state: GameState,
  level: BotLevel,
  options: { modules?: readonly BotModule[]; seed?: number; offerPhases?: Record<string, OfferPhase> } = {},
): BotCommand | null =>
  createBotPolicy(level, options.modules ? { modules: options.modules } : {}).decide(viewFor(state, SELF), {
    ...contextOf(SELF),
    level,
    ...(options.seed === undefined ? {} : { seed: botSeed(SELF, options.seed) }),
    offerPhases: options.offerPhases ?? {},
  });

function accept(state: GameState, command: BotCommand): GameState {
  const outcome = applyCommand(state, SELF, command, seededRng(1));
  expect(outcome.ok, `${JSON.stringify(command)}: ${JSON.stringify(outcome.ok ? null : outcome.error)}`).toBe(true);
  return outcome.ok ? outcome.state : state;
}

/** 正式模組清單，但拿掉 `keepCandidate`（對照組）。 */
const unprotected = (): BotModule[] =>
  botModulesOf(requireProfile(PROFILE)).map(({ keepCandidate: _keep, ...module }) => module);

const sitePlans = (state: GameState): Plan[] => turnFor(state).economy.plans.filter((plan) => plan.kind === WONDER_SITE);

const wondersHints = (state: GameState) =>
  (actionHints(state, SELF).modules!.seafarers as { wonders: { claimable: string[]; buildable: boolean } }).wonders;

/**
 * 離 `marker` 兩步的大島路口（不在標記與港口上），各選項附上從它鋪到 `marker` 的兩條路：先放建築、再放路，
 * 標記就是合法的村落點。
 */
function homesBeside(state: GameState, marker: number): { home: number; roads: number[] }[] {
  const topo = topologyOf(state);
  const avoid = new Set([...markerSet(state), ...portVertices(state)]);
  const land = (edge: number): boolean => topo.edges[edge]!.hexes.some((hex) => state.board.layout.terrain[hex] !== 'sea');
  const other = (edge: number, vertex: number): number => topo.edges[edge]!.vertices.find((end) => end !== vertex)!;
  return topo.vertices[marker]!.edges.filter(land).flatMap((first) => {
    const middle = other(first, marker);
    return topo.vertices[middle]!.edges.flatMap((second) => {
      const home = other(second, middle);
      const onMain = topo.vertices[home]!.hexes.some((hex) => state.board.layout.islands[hex] === 1);
      return second !== first && land(second) && onMain && !avoid.has(home) ? [{ home, roads: [first, second] }] : [];
    });
  });
}

/** easy 在很多種子下的決策集合。 */
const easyChoices = (state: GameState): BotCommand[] =>
  Array.from({ length: 40 }, (_, seed) => decide(state, 'easy', { seed })!);

// ---------------------------------------------------------------------------
// 認領
// ---------------------------------------------------------------------------

/** p1 兩座城市、6 分以上：大劇院與大城堡都可認領。 */
function twoClaimable(hand: Partial<Record<Resource, number>>): GameState {
  const state = emptyBoard();
  for (const vertex of mainSpots(state, 2)) settle(state, SELF, vertex, true);
  setHand(state, SELF, hand);
  const next = atScore(state, 6);
  expect(wondersHints(next).claimable).toEqual(['grandTheater', 'grandCastle']);
  return next;
}

describe('Wonders of Katan: claiming', { timeout: GAME_TIMEOUT }, () => {
  it('claims the wonder with the smallest completion ETA', () => {
    const castle = twoClaimable({ ore: 12, brick: 4, grain: 4 });
    expect(decide(castle, 'standard')).toEqual({ type: 'wonder.choose', wonder: 'grandCastle' });
    const theater = twoClaimable({ wool: 12, brick: 4, lumber: 4 });
    expect(decide(theater, 'standard')).toEqual({ type: 'wonder.choose', wonder: 'grandTheater' });
    accept(castle, decide(castle, 'standard')!);
  });

  it('lets easy pick among the claimable wonders only, all accepted by the rules', () => {
    const state = twoClaimable({ ore: 12, brick: 4, grain: 4 });
    const picked = new Set(easyChoices(state).map((command) => JSON.stringify(command)));
    expect([...picked].sort()).toEqual(
      ['grandCastle', 'grandTheater'].map((wonder) => JSON.stringify({ type: 'wonder.choose', wonder })),
    );
    for (const command of picked) accept(state, JSON.parse(command) as BotCommand);
  });

  for (const level of LEVELS) {
    it(`claims before cards, offers and builds (${level})`, () => {
      const state = twoClaimable({ ore: 3, grain: 2, wool: 1, brick: 1, lumber: 1 });
      player(state).devCards = ['yearOfPlenty'];
      const offered = accept(state, { type: 'trade.offer', to: 'all', give: { ore: 1 }, want: { brick: 1 } });
      for (const board of [state, offered]) {
        expect(decide(board, level)?.type).toBe('wonder.choose');
      }
      accept(offered, decide(offered, level)!);
    });
  }
});

/**
 * 只有大城堡可認領（1 城市、6 分），手上的牌讓長城快得多；長城的條件可以靠標記上的一次村落達成（路已從城市
 * 鋪到）。`wool` 為 0 時村落付不起。
 */
function exceptionBoard(wool: number): { state: GameState; marker: number } {
  const state = emptyBoard();
  const marker = wondersSlot(state).markers.greatWall[0]!;
  const { home, roads } = homesBeside(state, marker)[0]!;
  settle(state, SELF, home, true);
  for (const edge of roads) buildRoad(state, SELF, edge);
  setHand(state, SELF, { brick: 12, lumber: 4, grain: 4, wool });
  return { state: atScore(state, 6), marker };
}

describe('Wonders of Katan: the claim exception', { timeout: GAME_TIMEOUT }, () => {
  it('claims at once when the better wonder cannot be reached in this window', () => {
    const { state, marker } = exceptionBoard(0);
    expect(wondersHints(state).claimable).toEqual(['grandCastle']);
    const turn = turnFor(state);
    expect(wonderEta(turn.model, turn.economy, def('grandCastle'), 4)).toBeGreaterThan(
      2 * wonderEta(turn.model, turn.economy, def('greatWall'), 4),
    );
    // 長城 1 輪內可達：標記是合法的村落點，村落的 ETA 不超過 1 輪；但現在付不起，本視窗沒有一次建造可達
    // （先向銀行換羊毛再蓋是兩步，例外不處理）。
    const { hand, rates, kinds } = turn.economy;
    expect(actionHints(state, SELF).legalSettlements).toContain(marker);
    expect(
      etaRounds(hand, COSTS.settlement, turn.economy.yield, rates, state.players.length, kinds),
    ).toBeLessThanOrEqual(1);
    expect(canAfford(hand, COSTS.settlement)).toBe(false);
    expect(claimException(turn, def('grandCastle'))).toBeNull();
    for (const level of LEVELS) {
      expect(decide(state, level), level).toEqual({ type: 'wonder.choose', wonder: 'grandCastle' });
    }
  });

  it('builds the better condition first (standard), then claims it in the same window; easy claims at once', () => {
    const { state, marker } = exceptionBoard(1);
    expect(wondersHints(state).claimable).toEqual(['grandCastle']);
    for (const command of easyChoices(state)) expect(command).toEqual({ type: 'wonder.choose', wonder: 'grandCastle' });
    const first = decide(state, 'standard')!;
    expect(first).toEqual({ type: 'build.settlement', vertex: marker });
    const next = accept(state, first);
    expect(next.windowId).toBe(state.windowId);
    expect(wondersHints(next).claimable).toEqual(['greatWall', 'grandCastle']);
    const second = decide(next, 'standard')!;
    expect(second).toEqual({ type: 'wonder.choose', wonder: 'greatWall' });
    accept(next, second);
  });

  it('claims at once while its own offer is open', () => {
    const { state } = exceptionBoard(1);
    const offered = accept(state, { type: 'trade.offer', to: 'all', give: { brick: 1 }, want: { ore: 1 } });
    expect(decide(offered, 'standard')).toEqual({ type: 'wonder.choose', wonder: 'grandCastle' });
  });

  it('needs more than twice the ETA', () => {
    // 手上同時有大城堡的牌：兩者完成 ETA 相近。
    const { state } = exceptionBoard(1);
    setHand(state, SELF, { brick: 12, lumber: 4, grain: 4, wool: 1, ore: 12 });
    expect(decide(state, 'standard')).toEqual({ type: 'wonder.choose', wonder: 'grandCastle' });
  });

  it('claims at once when the better wonder is faster, but not by more than twice', () => {
    // 磚、木、穀各放不同張數，找兩張牌的完成 ETA 比值落在 1 到 2 之間的手牌。
    let checked = 0;
    for (let sample = 0; sample < 13 * 13 && checked < 3; sample++) {
      const brick = sample % 13;
      const ore = Math.floor(sample / 13);
      const { state } = exceptionBoard(1);
      setHand(state, SELF, { brick, lumber: 2, grain: 4, wool: 1, ore });
      const turn = turnFor(state);
      const castle = wonderEta(turn.model, turn.economy, def('grandCastle'), 4);
      const wall = wonderEta(turn.model, turn.economy, def('greatWall'), 4);
      if (!(castle > wall && castle <= 2 * wall)) continue;
      checked += 1;
      expect(decide(state, 'standard'), `brick ${brick} ore ${ore}`).toEqual({ type: 'wonder.choose', wonder: 'grandCastle' });
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('counts the point the single build adds toward a score condition', () => {
    // 5 分、1 座城市：再升一座城市才到大城堡的 6 分。
    const state = emptyBoard();
    const [city, village] = mainSpots(state, 2);
    settle(state, SELF, city!, true);
    settle(state, SELF, village!);
    setHand(state, SELF, { grain: 2, ore: 3, brick: 4, lumber: 4, wool: 4 });
    const board = atScore(state, 5);
    const turn = turnFor(board);
    expect(claimException(turn, def('grandMonument'))).not.toBeNull();
    wondersSlot(board).owned[RIVAL] = 'greatWall';
    wondersSlot(board).owned.p3 = 'greatBridge';
    wondersSlot(board).owned.x1 = 'grandTheater';
    expect(claimException(turnFor(board), def('grandMonument'))).toEqual({ type: 'build.city', vertex: village });
    const next = accept(board, { type: 'build.city', vertex: village! });
    expect(wondersHints(next).claimable).toContain('grandCastle');
  });

  it('only considers a better wonder nobody holds, and only when one wonder is claimable', () => {
    const { state } = exceptionBoard(1);
    claim(state, 'greatWall', 1, RIVAL);
    expect(decide(state, 'standard')).toEqual({ type: 'wonder.choose', wonder: 'grandCastle' });

    // 兩張可認領時不蓋，直接認領。
    const both = exceptionBoard(1).state;
    const [extra] = mainSpots(both, 1);
    settle(both, SELF, extra!, true);
    expect(wondersHints(both).claimable).toHaveLength(2);
    expect(decide(both, 'standard')?.type).toBe('wonder.choose');
  });

  it('reaches the condition with a road, a ship or a city when that is the single step', () => {
    // 大劇院：第 2 座城市。
    const state = emptyBoard();
    const [city, other] = mainSpots(state, 2);
    settle(state, SELF, city!, true);
    settle(state, SELF, other!);
    setHand(state, SELF, { grain: 2, ore: 3, wool: 12, brick: 4, lumber: 4 });
    const turn = turnFor(atScore(state, 6));
    expect(claimException(turn, def('grandCastle'))).toEqual({ type: 'build.city', vertex: other });
    // 付不起城市就沒有一步可達。
    setHand(state, SELF, { wool: 12, brick: 4, lumber: 4 });
    expect(claimException(turnFor(atScore(state, 6)), def('grandCastle'))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 致勝步
// ---------------------------------------------------------------------------

/** p1 持有長城、第 `level` 層，付得起很多種建造；兩座村落、其中一座可升級。 */
function ownerBoard(level: number, rivalLevel = 0): { state: GameState; village: number } {
  const state = emptyBoard();
  const [city, village] = mainSpots(state, 2);
  settle(state, SELF, city!, true);
  settle(state, SELF, village!);
  claim(state, 'greatWall', level);
  claim(state, 'grandTheater', rivalLevel, RIVAL);
  setHand(state, SELF, { brick: 3, lumber: 1, grain: 3, ore: 3, wool: 2 });
  return { state, village: village! };
}

describe('Wonders of Katan: winning steps', { timeout: GAME_TIMEOUT }, () => {
  for (const level of LEVELS) {
    it(`builds the fourth level before offers, cards and other builds (${level})`, () => {
      const { state } = ownerBoard(3);
      player(state).devCards = ['knight', 'yearOfPlenty'];
      state.board.robber = topologyOf(state).vertices[state.board.buildings.findIndex((b) => b?.player === SELF)]!.hexes[0]!;
      for (let seed = 0; seed < 12; seed++) expect(decide(state, level, { seed })).toEqual({ type: 'wonder.build' });
      const done = accept(state, { type: 'wonder.build' });
      expect(done.result).toMatchObject({ playerId: SELF, cause: 'wonderComplete' });
    });

    it(`builds the winning level instead of waiting on its own offer (${level})`, () => {
      const { state } = ownerBoard(3);
      const offered = accept(state, { type: 'trade.offer', to: 'all', give: { wool: 1 }, want: { ore: 1 } });
      const view = viewFor(offered, SELF);
      const offerPhases = Object.fromEntries(view.offers.map((offer): [string, OfferPhase] => [offer.id, 'collecting']));
      expect(view.offers).toHaveLength(1);
      expect(decide(offered, level, { offerPhases })).toEqual({ type: 'wonder.build' });
    });

    it(`takes the strict lead at the target score with a level (${level})`, () => {
      const { state } = ownerBoard(1, 1);
      const close = atScore(state, TARGET);
      for (let seed = 0; seed < 12; seed++) expect(decide(close, level, { seed })).toEqual({ type: 'wonder.build' });
      expect(accept(close, { type: 'wonder.build' }).result).toMatchObject({ playerId: SELF, cause: 'wonderLead' });
      // 差 1 分、或蓋完仍追平時，這一層不是致勝步。
      expect(wonderWinningStep(turnFor(atScore(state, TARGET - 1), level))).toBeNull();
      expect(wonderWinningStep(turnFor(atScore(ownerBoard(1, 2).state, TARGET), level))).toBeNull();
    });

    it(`wins with a city once it already leads the levels (${level})`, () => {
      const { state, village } = ownerBoard(2, 1);
      setHand(state, SELF, { grain: 2, ore: 3 });
      const close = atScore(state, TARGET - 1);
      player(close).devCards = ['yearOfPlenty'];
      const expected = { type: 'build.city', vertex: village } as BotCommand;
      for (let seed = 0; seed < 12; seed++) expect(decide(close, level, { seed })).toEqual(expected);
      expect(winsByRules(close, expected)).toBe(true);
      // 沒有嚴格領先時城市不算致勝。
      const tied = cloneState(close);
      claim(tied, 'grandTheater', 2, RIVAL);
      expect(winsByRules(tied, expected)).toBe(false);
      expect(winsByCommand(turnFor(tied, level).model, expected)).toBe(false);
      expect(wonderWinningStep(turnFor(tied, level))).toBeNull();
      // 差 2 分時城市不夠。
      expect(wonderWinningStep(turnFor(atScore(state, TARGET - 2), level))).toBeNull();
    });
  }

  it('counts its hidden victory point cards', () => {
    const { state, village } = ownerBoard(2, 1);
    setHand(state, SELF, { grain: 2, ore: 3 });
    const close = atScore(state, TARGET - 2);
    player(close).devCards = ['victoryPoint'];
    const expected = { type: 'build.city', vertex: village } as BotCommand;
    expect(winsByRules(close, expected)).toBe(true);
    expect(wonderWinningStep(turnFor(close))).toEqual(expected);
  });

  it('wins with a settlement that cuts the longest road of an opponent', () => {
    const { state, vertex } = cuttingBoard();
    const expected = { type: 'build.settlement', vertex } as BotCommand;
    // 村落 1 分加最長道路 2 分。
    const close = atScore(state, TARGET - 3);
    expect(close.awards.longestRoad).toBe(RIVAL);
    expect(winsByRules(close, expected)).toBe(true);
    for (const level of LEVELS) {
      expect(wonderWinningStep(turnFor(close, level)), level).toEqual(expected);
      expect(decide(close, level), level).toEqual(expected);
    }
    expect(winsByCommand(turnFor(atScore(state, TARGET - 4)).model, expected)).toBe(false);
  });

  it('does not count a city at the target score without the lead', () => {
    const { state, village } = ownerBoard(1, 1);
    setHand(state, SELF, { grain: 2, ore: 3 });
    const turn = turnFor(atScore(state, TARGET));
    expect(winsByCommand(turn.model, { type: 'build.city', vertex: village } as BotCommand)).toBe(false);
    expect(wonderWinningStep(turn)).toBeNull();
  });

  /** 所有盤面上的致勝判定和 rules 一致：隨機的路、船、村落與分數。 */
  it('agrees with the rules about which commands win, on contested boards', () => {
    const rng = seededRng(5);
    const winners: Record<string, number> = {};
    let checked = 0;
    for (let sample = 0; sample < 1400; sample++) {
      const state = contested(rng);
      // 後半付不起任何建造：只剩移船（與付得起檢查）。
      if (sample >= 700) setHand(state, SELF, {});
      const turn = turnFor(state);
      const expected = winningByRules(state).map((command) => JSON.stringify(command));
      const step = wonderWinningStep(turn);
      expect(step !== null, `sample ${sample}: ${expected.slice(0, 3).join(' ')}`).toBe(expected.length > 0);
      if (step) {
        expect(expected, `sample ${sample}`).toContain(JSON.stringify(step));
        for (const level of LEVELS) expect(winsByRules(state, decide(state, level)!), `sample ${sample} ${level}`).toBe(true);
      }
      for (const command of expected) {
        const type = (JSON.parse(command) as BotCommand).type;
        winners[type] = (winners[type] ?? 0) + 1;
      }
      checked += 1;
    }
    expect(checked).toBe(1400);
    for (const type of ['wonder.build', 'build.city', 'build.settlement', 'build.road', 'build.ship', 'ship.move']) {
      expect(winners[type] ?? 0, `${type} wins sampled`).toBeGreaterThan(0);
    }
  });

  it('wins with a ship move when that is the only winning command', () => {
    const { state, move } = moveWinBoard();
    const expected = { type: 'ship.move', from: move.from, to: move.to } as BotCommand;
    for (const level of LEVELS) {
      const command = wonderWinningStep(turnFor(state, level))!;
      expect(command.type, level).toBe('ship.move');
      expect(winsByRules(state, command), level).toBe(true);
      expect(winsByRules(state, decide(state, level)!), level).toBe(true);
    }
    expect(winsByRules(state, expected)).toBe(true);
  });

  it('answers a free route that wins the game', () => {
    const { state, edge, ship } = freeRouteBoard();
    const expected = (ship ? { type: 'build.ship', edge } : { type: 'build.road', edge }) as BotCommand;
    for (const level of LEVELS) {
      for (let seed = 0; seed < 12; seed++) {
        const command = decide(state, level, { seed })!;
        expect(winsByRules(state, command), `${level} ${JSON.stringify(command)}`).toBe(true);
      }
    }
    expect(winsByRules(state, expected)).toBe(true);
  });
});

/** 三位玩家隨機的路、船、村落、層數與最長道路；p1 付得起很多種建造、分數接近目標。 */
function contested(rng: ReturnType<typeof seededRng>): GameState {
  const state = emptyBoard();
  const topo = topologyOf(state);
  const wonders = ['greatWall', 'grandTheater', 'grandCastle'] as const;
  for (const [index, owner] of state.players.entries()) {
    // 起始村落只放大島：沒領過加分的小島建築會在下一次盤面變動時補發分數。
    const spots = topo.vertices.flatMap((info, vertex) =>
      info.hexes.some((hex) => state.board.layout.islands[hex] === 1) &&
      !state.board.buildings[vertex] &&
      neighbors(state, vertex).every((other) => !state.board.buildings[other])
        ? [vertex]
        : [],
    );
    const start = spots[rng.int(spots.length)]!;
    settle(state, owner.id, start);
    // 從村落往外長一串路或船。
    let at = start;
    const sails = rng.int(2) === 0;
    for (let length = 3 + rng.int(4); length > 0; length--) {
      const options = topo.vertices[at]!.edges.filter((edge) => {
        if (state.board.roads[edge]) return false;
        const hexes = topo.edges[edge]!.hexes;
        const sea = hexes.length === 1 || hexes.some((hex) => state.board.layout.terrain[hex] === 'sea');
        const land = hexes.some((hex) => state.board.layout.terrain[hex] !== 'sea');
        return sails ? sea : land;
      });
      if (options.length === 0) break;
      const edge = options[rng.int(options.length)]!;
      if (sails) buildShip(state, owner.id, edge);
      else buildRoad(state, owner.id, edge);
      at = topo.edges[edge]!.vertices.find((vertex) => vertex !== at)!;
    }
    claim(state, wonders[index]!, index === 0 ? 1 + rng.int(3) : rng.int(3), owner.id);
  }
  recomputeAwards(state, { ...BASE_AWARD_RULES, longestRouteIncludesShips: true });
  setHand(state, SELF, { lumber: 4, brick: 4, wool: 3, grain: 4, ore: 4 });
  // 層數已領先又達到目標分的盤面不會出現（上一個指令就終局了）。
  const { levels } = wondersSlot(state);
  const leading = state.players.slice(1).every((other) => levels[SELF]! > levels[other.id]!);
  return atScore(state, TARGET - (leading ? 1 : 0) - rng.int(leading ? 2 : 3));
}

/**
 * p2 持有最長道路（6 段，兩端各一座村落），p1 有 5 段；p1 的路碰到 p2 路線中段的 `vertex`，在那裡蓋村落就把
 * p2 切成兩段 3。p1 的層數領先。
 */
function cuttingBoard(): { state: GameState; vertex: number } {
  const base = emptyBoard();
  const topo = topologyOf(base);
  const landEdge = (edge: number): boolean => topo.edges[edge]!.hexes.every((hex) => base.board.layout.islands[hex] === 1);
  const other = (edge: number, vertex: number): number => topo.edges[edge]!.vertices.find((end) => end !== vertex)!;
  /** 從 `from` 出發、避開 `used` 路口的所有簡單路徑。 */
  const paths = (from: number, length: number, used: ReadonlySet<number>): { edges: number[]; seen: Set<number> }[] => {
    if (length === 0) return [{ edges: [], seen: new Set(used) }];
    return topo.vertices[from]!.edges.flatMap((edge) => {
      const next = other(edge, from);
      if (!landEdge(edge) || used.has(next)) return [];
      return paths(next, length - 1, new Set([...used, next])).map((rest) => ({ edges: [edge, ...rest.edges], seen: rest.seen }));
    });
  };
  for (let vertex = 0; vertex < topo.vertices.length; vertex++) {
    if (topo.vertices[vertex]!.edges.filter(landEdge).length < 3) continue;
    for (const left of paths(vertex, 3, new Set([vertex]))) {
      for (const right of paths(vertex, 3, left.seen)) {
        for (const mine of paths(vertex, 5, right.seen)) {
          const end = [...mine.seen].at(-1)!;
          const state = cloneState(base);
          for (const edge of [...left.edges, ...right.edges]) buildRoad(state, RIVAL, edge);
          for (const edge of mine.edges) buildRoad(state, SELF, edge);
          // p1 的村落在路的另一端，讓分數與層數可以調整；不能碰到 `vertex`。
          if (neighbors(state, vertex).includes(end)) continue;
          settle(state, SELF, end);
          // p2 的兩座村落在自己路線的兩端；不能與 p1 的村落相鄰。
          const rivalEnds = [left, right].map((path) => [...path.seen].at(-1)!);
          if (rivalEnds.some((at) => neighbors(state, at).includes(end))) continue;
          for (const at of rivalEnds) settle(state, RIVAL, at);
          claim(state, 'greatWall', 2);
          claim(state, 'grandTheater', 1, RIVAL);
          setHand(state, SELF, { lumber: 1, brick: 1, wool: 1, grain: 1 });
          recomputeAwards(state, { ...BASE_AWARD_RULES, longestRouteIncludesShips: true });
          if (state.awards.longestRoad !== RIVAL || !actionHints(state, SELF).legalSettlements.includes(vertex)) continue;
          return { state, vertex };
        }
      }
    }
  }
  throw new Error('no cutting board');
}

/**
 * p1 層數領先、差 2 分、手上沒有牌：一座村落接著 4 艘船，另一座村落接著 1 艘閒船。把閒船移到長鏈的末端就取得
 * 最長道路。
 */
function moveWinBoard(): { state: GameState; move: { from: number; to: number } } {
  const rng = seededRng(29);
  for (let sample = 0; sample < 3000; sample++) {
    const state = emptyBoard();
    const topo = topologyOf(state);
    const coast = topo.vertices.flatMap((info, vertex) =>
      info.hexes.some((hex) => state.board.layout.islands[hex] === 1) && info.edges.some((edge) => seaEdge(state, edge)) ? [vertex] : [],
    );
    const sail = (from: number, length: number): void => {
      settle(state, SELF, from);
      let at = from;
      for (let step = 0; step < length; step++) {
        const options = topo.vertices[at]!.edges.filter((edge) => seaEdge(state, edge) && !state.board.roads[edge]);
        if (options.length === 0) return;
        const edge = options[rng.int(options.length)]!;
        buildShip(state, SELF, edge);
        at = topo.edges[edge]!.vertices.find((vertex) => vertex !== at)!;
      }
    };
    const first = coast[rng.int(coast.length)]!;
    sail(first, 4);
    const second = coast[rng.int(coast.length)]!;
    if (second === first || neighbors(state, first).includes(second)) continue;
    sail(second, 1);
    claim(state, 'greatWall', 2);
    recomputeAwards(state, { ...BASE_AWARD_RULES, longestRouteIncludesShips: true });
    if (state.awards.longestRoad) continue;
    const board = atScore(state, TARGET - 2);
    const wins = winningByRules(board);
    if (wins.length === 0 || wins.some((command) => command.type !== 'ship.move')) continue;
    const move = wins[0] as unknown as { from: number; to: number };
    return { state: board, move };
  }
  throw new Error('no winning move board');
}

/** 免費路線（Road Building）中，某一步取得最長道路而獲勝。 */
function freeRouteBoard(): { state: GameState; edge: number; ship: boolean } {
  const rng = seededRng(11);
  for (let sample = 0; sample < 2000; sample++) {
    const state = contested(rng);
    claim(state, 'greatWall', 3);
    for (const other of state.players.slice(1)) wondersSlot(state).levels[other.id] = 0;
    setHand(state, SELF, {});
    state.pending = { kind: 'freeRoads', actor: SELF, remaining: 2, granted: 2 } as GameState['pending'];
    const board = atScore(state, TARGET - 2);
    const wins = winningByRules(board).filter((command) => command.type === 'build.road' || command.type === 'build.ship');
    const hints = actionHints(board, SELF);
    const total = hints.legalRoads.length + (hints.modules!.seafarers as { legalShips: number[] }).legalShips.length;
    // 要挑得到的選擇不只致勝的那幾個。
    if (wins.length === 0 || total <= wins.length + 4) continue;
    const win = wins[0]! as unknown as { type: string; edge: number };
    return { state: board, edge: win.edge, ship: win.type === 'build.ship' };
  }
  throw new Error('no free route board');
}

// ---------------------------------------------------------------------------
// 保留奇觀費用（N7）
// ---------------------------------------------------------------------------

/** 每種地形各在一個高產能的大島路口蓋一座建築，讓下一層的 ETA 短。 */
function producing(state: GameState, terrains: readonly string[], city = true): void {
  const pips = (hex: number): number => {
    const number = state.board.layout.numbers[hex];
    return number === null || number === undefined ? 0 : 6 - Math.abs(7 - number);
  };
  for (const terrain of terrains) {
    const topo = topologyOf(state);
    const good = (at: number): boolean =>
      topo.vertices[at]!.hexes.some((hex) => state.board.layout.terrain[hex] === terrain && pips(hex) >= 4);
    const [vertex] = mainSpots(state, 1, good);
    settle(state, SELF, vertex!, city);
  }
}

const TERRAINS = ['hills', 'forest', 'fields', 'mountains', 'pasture'] as const;

/**
 * p1 持有 `id`、第 1 層、9 分（全是建築分）。磚與木各一座城市（產能），另有 5 座村落：村落棋子用完，只剩城市
 * 可以升級，所以城市計畫是主要計畫。p2 的層數較高，達到目標分的建造不算致勝。
 */
function savingBoard(id: WonderId, hand: Partial<Record<Resource, number>>): GameState {
  const state = emptyBoard();
  producing(state, ['hills', 'forest']);
  producing(state, TERRAINS, false);
  claim(state, id, 1);
  claim(state, 'grandTheater', 2, RIVAL);
  setHand(state, SELF, hand);
  state.devDeck = [];
  return atScore(state, 9);
}

/** 下一層的 ETA 在保留門檻內。 */
function expectWithinThreshold(state: GameState): void {
  const turn = turnFor(state);
  const own = ownWonder(turn.model)!;
  expect(wonderEta(turn.model, turn.economy, own.def, 1)).toBeLessThanOrEqual(WONDER_KEEP_ETA);
}

describe('Wonders of Katan: keeping the wonder cost (N7)', { timeout: GAME_TIMEOUT }, () => {
  it('does not send the city of the primary plan', () => {
    // 長城下一層要 1 穀物；城市要 2 穀物。手上正好 2 穀物 3 礦。
    const state = savingBoard('greatWall', { grain: 2, ore: 3, brick: 1 });
    expectWithinThreshold(state);
    const turn = turnFor(state);
    expect(turn.economy.plans[0]!.kind).toBe('city');
    expect(wondersHints(state)).toEqual({ claimable: [], buildable: false });
    const without = decide(state, 'standard', { modules: unprotected() })!;
    expect(without.type).toBe('build.city');
    for (const level of LEVELS) {
      for (let seed = 0; seed < 12; seed++) expect(decide(state, level, { seed })?.type, level).not.toBe('build.city');
    }
    accept(state, decide(state, 'standard')!);
  });

  for (const level of LEVELS) {
    it(`skips the plan whose bank trade would feed that city (${level})`, () => {
      const state = savingBoard('greatWall', { grain: 2, ore: 2, wool: 4 });
      expectWithinThreshold(state);
      expect(turnFor(state, level).economy.plans[0]!.kind).toBe('city');
      for (let seed = 0; seed < 12; seed++) {
        expect(decide(state, level, { seed, modules: unprotected() })).toMatchObject({ type: 'trade.bank', receive: 'ore' });
        const command = decide(state, level, { seed })!;
        expect(command).not.toMatchObject({ type: 'trade.bank', receive: 'ore' });
        accept(state, command);
      }
    });

    it(`does not buy a development card to relieve the hand (${level})`, () => {
      // 巨像下一層要 3 穀物 2 礦；手牌 10 張，買發展卡會吃掉穀物與礦。沒有木材：不能造路、船或村落。
      const state = savingBoard('grandMonument', { grain: 2, ore: 2, wool: 3, brick: 3 });
      expectWithinThreshold(state);
      state.devDeck = ['knight', 'knight'];
      // 沒有保留規則時：主要計畫是缺 1 礦的城市，`buildDecision` 不拿它的牌買發展卡（手牌上限調高、讓
      // `handRelief` 不插手時什麼都不做），送出發展卡的是 `handRelief`。
      const without = turnFor(state, level, unprotected());
      expect(without.economy.plans[0]!.kind).toBe('city');
      const roomy: BotModule = { id: 'roomy', economy: { discardLimit: () => 30 } };
      expect(decide(state, level, { modules: [...unprotected(), roomy] })).toEqual({ type: 'turn.end' });
      expect(handRelief(without)).toEqual({ type: 'build.devCard' });
      expect(decide(state, level, { modules: unprotected() })).toEqual({ type: 'build.devCard' });
      for (let seed = 0; seed < 12; seed++) {
        const command = decide(state, level, { seed })!;
        expect(command.type).not.toBe('build.devCard');
        accept(state, command);
      }
    });
  }

  const keep = (state: GameState, command: Record<string, unknown>): boolean =>
    wonderKeepCandidate(turnFor(state), command as unknown as BotCommand);

  it('keeps only what the next level needs, from the spends it covers', () => {
    // 長城：3 磚 1 木 1 穀。手上正好一層。
    const state = savingBoard('greatWall', { brick: 3, lumber: 1, grain: 1, ore: 3, wool: 2 });
    const vertex = 0;
    for (const command of [
      { type: 'build.city', vertex },
      { type: 'build.settlement', vertex },
      { type: 'build.devCard' },
      { type: 'build.road', edge: 0 },
      { type: 'build.ship', edge: 0 },
      { type: 'trade.bank', give: 'brick', receive: 'ore' },
    ]) {
      expect(keep(state, command), command.type).toBe(false);
    }
    expect(keep(state, { type: 'wonder.build' })).toBe(true);
    expect(keep(state, { type: 'turn.end' })).toBe(true);
    // 有多的牌：花掉之後下一層一張不少。
    setHand(state, SELF, { brick: 7, lumber: 3, grain: 4, ore: 3, wool: 2 });
    expect(keep(state, { type: 'build.road', edge: 0 })).toBe(true);
    expect(keep(state, { type: 'build.settlement', vertex })).toBe(true);
    expect(keep(state, { type: 'trade.bank', give: 'brick', receive: 'ore' })).toBe(true);
    setHand(state, SELF, { brick: 6, lumber: 1, grain: 1 });
    expect(keep(state, { type: 'trade.bank', give: 'brick', receive: 'ore' })).toBe(false);
  });

  it('keeps nothing without an unfinished wonder or when the level is far off', () => {
    const hand = { brick: 3, lumber: 1, grain: 1 };
    const road = { type: 'build.road', edge: 0 };
    const state = savingBoard('greatWall', hand);
    expect(keep(state, road)).toBe(false);
    const unclaimed = cloneState(state);
    wondersSlot(unclaimed).owned[SELF] = null;
    expect(keep(unclaimed, road)).toBe(true);
    expect(keep(claim(cloneState(state), 'greatWall', 4), road)).toBe(true);
    // 沒有任何產能、手上只有 1 磚：下一層很遠。
    const far = emptyBoard();
    claim(far, 'greatWall', 1);
    setHand(far, SELF, { brick: 1 });
    const turn = turnFor(far);
    expect(wonderEta(turn.model, turn.economy, def('greatWall'), 1)).toBeGreaterThan(WONDER_KEEP_ETA);
    expect(keep(far, road)).toBe(true);
  });

  it('never holds back a winning build, nor a bank trade that leads to one', () => {
    const { state, village } = ownerBoard(2, 1);
    // 建築分 7（3 城市 + 1 村落），差 2 分的盤面才擺得出來。
    producing(state, ['hills', 'forest']);
    setHand(state, SELF, { grain: 2, ore: 3, brick: 3, lumber: 1 });
    const close = atScore(state, TARGET - 1);
    expectWithinThreshold(close);
    expect(keep(close, { type: 'build.city', vertex: village })).toBe(true);
    setHand(close, SELF, { grain: 2, ore: 2, brick: 6, lumber: 1 });
    expect(keep(close, { type: 'trade.bank', give: 'brick', receive: 'ore' })).toBe(true);
    // 換進獲勝建造用不到的牌：照擋。
    expect(keep(close, { type: 'trade.bank', give: 'brick', receive: 'wool' })).toBe(false);
    // 缺 2 張礦、只換得起一次：換了也蓋不了，照擋；磚夠換兩次時放行第一次。
    setHand(close, SELF, { grain: 2, ore: 1, brick: 6, lumber: 1 });
    expect(keep(close, { type: 'trade.bank', give: 'brick', receive: 'ore' })).toBe(false);
    setHand(close, SELF, { grain: 2, ore: 1, brick: 10, lumber: 1 });
    expect(keep(close, { type: 'trade.bank', give: 'brick', receive: 'ore' })).toBe(true);
    // 缺口本來就能再換一次補滿時，換進獲勝建造用不到的牌仍照擋。
    setHand(close, SELF, { grain: 2, ore: 2, brick: 6, lumber: 1, wool: 4 });
    expect(keep(close, { type: 'trade.bank', give: 'brick', receive: 'grain' })).toBe(false);
    // 差 2 分、或沒有領先時照擋。
    setHand(close, SELF, { grain: 2, ore: 2, brick: 6, lumber: 1 });
    const behind = atScore(close, TARGET - 2);
    expect(keep(behind, { type: 'trade.bank', give: 'brick', receive: 'ore' })).toBe(false);
    expect(keep(behind, { type: 'build.city', vertex: village })).toBe(false);
    const tied = cloneState(close);
    claim(tied, 'grandTheater', 2, RIVAL);
    expect(keep(tied, { type: 'trade.bank', give: 'brick', receive: 'ore' })).toBe(false);
    expect(keep(tied, { type: 'build.city', vertex: village })).toBe(false);
  });

  it('belongs to the Wonders of Katan only', () => {
    const state = emptySeafarersGame(3, 0, 'action');
    setHand(state, SELF, { brick: 1, lumber: 1 });
    expect(keep(state, { type: 'build.road', edge: 0 })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 蓋層與認領條件的計畫
// ---------------------------------------------------------------------------

describe('Wonders of Katan: the level plan', { timeout: GAME_TIMEOUT }, () => {
  const levelPlan = (state: GameState) => turnFor(state).economy.plans.find((plan) => plan.kind === WONDER_LEVEL);

  it('exists while the wonder is unfinished, whether or not it can be built now', () => {
    const state = savingBoard('grandCastle', {});
    expect(levelPlan(state)).toMatchObject({ cost: def('grandCastle').cost, nextCost: def('grandCastle').cost, immediate: true });
    expect(levelPlan(claim(cloneState(state), 'grandCastle', 4))).toBeUndefined();
    const none = cloneState(state);
    wondersSlot(none).owned[SELF] = null;
    expect(levelPlan(none)).toBeUndefined();
  });

  it('values the n-th level at 0.5 + 0.25n and the winning level at 10', () => {
    const state = savingBoard('grandCastle', {});
    for (const [level, value] of [[0, 0.75], [1, 1], [2, 1.25], [3, WONDER_WIN_VALUE]] as const) {
      expect(levelPlan(claim(cloneState(state), 'grandCastle', level))!.value, `level ${level}`).toBe(value);
    }
    const lead = atScore(claim(cloneState(state), 'grandCastle', 2), TARGET);
    expect(levelPlan(lead)!.value).toBe(WONDER_WIN_VALUE);
  });

  for (const level of LEVELS) {
    it(`builds a level through the plan or the candidates, accepted by the rules (${level})`, () => {
      const state = savingBoard('grandCastle', { ore: 3, brick: 1, grain: 1 });
      const turn = turnFor(state, level);
      expect(wonderActions(turn)).toContainEqual({ item: { type: 'wonder.build' }, score: 1 });
      expect(seafarersPlanStep(turn, levelPlan(state)!)).toEqual({ type: 'wonder.build' });
      expect(decide(state, level)).toEqual({ type: 'wonder.build' });
      accept(state, { type: 'wonder.build' });
      const short = savingBoard('grandCastle', { ore: 2, brick: 1, grain: 1 });
      expect(wonderActions(turnFor(short, level))).toEqual([]);
      expect(seafarersPlanStep(turnFor(short, level), levelPlan(short)!)).toBeNull();
    });
  }

  it('trades with the bank toward the next level', () => {
    // 4 座城市（棋子上限）、沒有村落可升級，也沒有路可以通到新的村落點。
    const state = emptyBoard();
    producing(state, ['hills', 'forest', 'fields', 'mountains']);
    claim(state, 'grandCastle', 1);
    claim(state, 'grandTheater', 2, RIVAL);
    setHand(state, SELF, { ore: 2, brick: 1, grain: 1, wool: 4 });
    expect(turnFor(state).economy.plans[0]!.kind).toBe(WONDER_LEVEL);
    expect(decide(state, 'standard')).toEqual({ type: 'trade.bank', give: 'wool', receive: 'ore' });
  });
});

/** p1 沒有奇觀：從大島上離 `marker` 兩步的路口出發（沒有鋪路時只能靠道路搜尋）。 */
function nearMarker(marker: number, roads: number): { state: GameState; start: number } {
  const state = emptyBoard();
  const markers = markerSet(state);
  const topo = topologyOf(state);
  // 沿著陸地邊往回走 `roads` 步找起點。
  let frontier = [marker];
  const seen = new Set(frontier);
  for (let step = 0; step < roads + 1; step++) {
    frontier = frontier.flatMap((vertex) =>
      topo.vertices[vertex]!.edges.flatMap((edge) => {
        if (!topo.edges[edge]!.hexes.some((hex) => state.board.layout.terrain[hex] !== 'sea')) return [];
        const next = topo.edges[edge]!.vertices.find((other) => other !== vertex)!;
        if (seen.has(next)) return [];
        seen.add(next);
        return [next];
      }),
    );
  }
  const start = frontier.find((vertex) => !markers.has(vertex) && islandsAt(turnFor(state).model, vertex).includes(1))!;
  expect(start).toBeDefined();
  settle(state, SELF, start);
  return { state, start };
}

/** RIVAL 占住從 `from` 出發的 `edge`：往外再接一段陸路，盡頭是他自己的村落。接不出合法的一段時回 false。 */
function rivalSpur(state: GameState, from: number, edge: number): boolean {
  const topo = topologyOf(state);
  const other = (id: number, vertex: number): number => topo.edges[id]!.vertices.find((end) => end !== vertex)!;
  const near = other(edge, from);
  const next = topo.vertices[near]!.edges.find((second) => {
    const far = other(second, near);
    return (
      second !== edge &&
      !state.board.roads[second] &&
      topo.edges[second]!.hexes.some((hex) => state.board.layout.terrain[hex] !== 'sea') &&
      [far, ...neighbors(state, far)].every((vertex) => !state.board.buildings[vertex])
    );
  });
  if (next === undefined) return false;
  buildRoad(state, RIVAL, edge);
  buildRoad(state, RIVAL, next);
  settle(state, RIVAL, other(next, near));
  return true;
}

/** p1 只剩巨像可拿、港口城市接著一條船；城市的其他邊被對手占住，路線只能走海路。 */
function shipRouteBoard(): GameState {
  const base = emptyBoard();
  const topo = topologyOf(base);
  for (const vertex of portVertices(base)) {
    if (!topo.vertices[vertex]!.hexes.some((hex) => base.board.layout.islands[hex] === 1)) continue;
    for (const first of topo.vertices[vertex]!.edges.filter((edge) => seaEdge(base, edge))) {
      const state = cloneState(base);
      settle(state, SELF, vertex, true);
      buildShip(state, SELF, first);
      if (!topo.vertices[vertex]!.edges.every((edge) => edge === first || rivalSpur(state, vertex, edge))) continue;
      onlyOpen(state, ['grandMonument']);
      setHand(state, SELF, { lumber: 3, wool: 3 });
      recomputeAwards(state, { ...BASE_AWARD_RULES, longestRouteIncludesShips: true });
      if (sitePlans(state)[0]?.ships?.length === 1) return state;
    }
  }
  throw new Error('no ship route board');
}

/** p1 只剩巨像可拿、港口城市已有、村落棋子用完：下一步是從城市鋪路。 */
function roadRouteBoard(): GameState {
  const base = emptyBoard();
  const topo = topologyOf(base);
  for (const vertex of portVertices(base)) {
    if (!topo.vertices[vertex]!.hexes.some((hex) => base.board.layout.islands[hex] === 1)) continue;
    const state = cloneState(base);
    settle(state, SELF, vertex, true);
    for (const spot of mainSpots(state, 5)) settle(state, SELF, spot);
    onlyOpen(state, ['grandMonument']);
    setHand(state, SELF, { lumber: 3, brick: 3 });
    if (sitePlans(state)[0]?.roads.length === 1) return state;
  }
  throw new Error('no road route board');
}

const seaEdge = (state: GameState, edge: number): boolean => {
  const { hexes } = topologyOf(state).edges[edge]!;
  return hexes.length === 1 || hexes.some((hex) => state.board.layout.terrain[hex] === 'sea');
};

/** 讓這些牌都被別人拿走，只剩 `open`。 */
function onlyOpen(state: GameState, open: readonly WonderId[]): GameState {
  const taken = WONDERS.map((wonder) => wonder.id).filter((id) => !open.includes(id));
  // 3 人局只有兩位對手，剩下的記在多出來的鍵上（只影響「誰持有」的判斷）。
  taken.forEach((id, index) => {
    wondersSlot(state).owned[['p2', 'p3', 'x1', 'x2', 'x3'][index]!] = id;
  });
  return state;
}

describe('Wonders of Katan: plans toward a wonder condition', { timeout: GAME_TIMEOUT }, () => {
  it('reads every claim condition as the rules do, on random boards', () => {
    const rng = seededRng(17);
    const met: Record<string, number> = {};
    const unmet: Record<string, number> = {};
    const base = emptyBoard();
    const ports = [...portVertices(base)];
    const markers = [...wondersSlot(base).markers.greatWall, ...wondersSlot(base).markers.greatBridge];
    for (let sample = 0; sample < 400; sample++) {
      const state = contested(rng);
      for (const owner of state.players) wondersSlot(state).owned[owner.id] = null;
      // 另外在港口與標記上放 p1 的建築，各種條件都抽得到。
      for (let extra = rng.int(4); extra > 0; extra--) {
        const pool = rng.int(2) === 0 ? ports : markers;
        const vertex = pool[rng.int(pool.length)]!;
        if (!state.board.buildings[vertex] && neighbors(state, vertex).every((at) => !state.board.buildings[at])) {
          settle(state, SELF, vertex, rng.int(2) === 0);
        }
      }
      recomputeAwards(state, { ...BASE_AWARD_RULES, longestRouteIncludesShips: true });
      const claimable = wondersHints(state).claimable;
      const turn = turnFor(state);
      const score = turn.me.ownScore!;
      for (const wonder of WONDERS) {
        const expected = claimable.includes(wonder.id);
        expect(meetsCondition(turn.model, wonder, score), `sample ${sample} ${wonder.id}`).toBe(expected);
        const bucket = expected ? met : unmet;
        bucket[wonder.id] = (bucket[wonder.id] ?? 0) + 1;
      }
    }
    for (const wonder of WONDERS) {
      expect(met[wonder.id] ?? 0, `${wonder.id} met`).toBeGreaterThan(0);
      expect(unmet[wonder.id] ?? 0, `${wonder.id} unmet`).toBeGreaterThan(0);
    }
  });

  it('keeps the best three of the per-card plans', () => {
    const rng = seededRng(23);
    let full = 0;
    let dropped = 0;
    for (let sample = 0; sample < 300; sample++) {
      const state = contested(rng);
      for (const owner of state.players) wondersSlot(state).owned[owner.id] = null;
      setHand(state, SELF, {});
      const plans = sitePlans(state);
      expect(plans.length).toBeLessThanOrEqual(3);
      if (plans.length < 3) continue;
      full += 1;
      const worst = Math.min(...plans.map((plan) => plan.score));
      // 每張牌單獨開放時的計畫：沒被保留的分數不會高於保留的最低分。
      for (const wonder of WONDERS) {
        const [alone] = sitePlans(onlyOpen(cloneState(state), [wonder.id]));
        const kept = plans.some((plan) => alone && plan.vertex === alone.vertex && `${plan.roads}|${plan.ships}` === `${alone.roads}|${alone.ships}`);
        if (!alone || kept) continue;
        dropped += 1;
        expect(alone.score, `sample ${sample} ${wonder.id}`).toBeLessThanOrEqual(worst);
      }
    }
    expect(full).toBeGreaterThan(0);
    expect(dropped).toBeGreaterThan(0);
  });

  it('only lengthens the route with a route step', () => {
    const rng = seededRng(31);
    let steps = 0;
    for (let sample = 0; sample < 300; sample++) {
      const state = contested(rng);
      for (const owner of state.players) wondersSlot(state).owned[owner.id] = null;
      state.board.buildings.forEach((building) => {
        if (building?.player === SELF) building.city = true;
      });
      const port = state.board.buildings.findIndex((building, vertex) => building?.player === SELF && portVertices(state).has(vertex));
      if (port < 0) {
        const free = [...portVertices(state)].find(
          (vertex) => !state.board.buildings[vertex] && neighbors(state, vertex).every((at) => !state.board.buildings[at]),
        )!;
        settle(state, SELF, free, true);
      }
      onlyOpen(state, ['grandMonument']);
      recomputeAwards(state, { ...BASE_AWARD_RULES, longestRouteIncludesShips: true });
      const [plan] = sitePlans(state);
      if (!plan || plan.vertex !== null) continue;
      const { model } = turnFor(state);
      expect(routeLength(model, SELF, plan.roads, plan.ships), `sample ${sample}`).toBeGreaterThan(routeLength(model, SELF));
      steps += 1;
    }
    expect(steps).toBeGreaterThan(20);
  });

  for (const id of ['greatWall', 'greatBridge'] as const) {
    it(`builds roads to a marker and then the settlement (${id})`, () => {
      const probe = emptyBoard();
      let state = nearMarker(wondersSlot(probe).markers[id][0]!, 1).state;
      onlyOpen(state, [id]);
      const markers = wondersSlot(state).markers[id];
      setHand(state, SELF, { lumber: 9, brick: 9, wool: 3, grain: 3 });
      let settled = false;
      for (let step = 0; step < 4 && !settled; step++) {
        const [plan] = sitePlans(state);
        expect(markers).toContain(plan!.vertex);
        const command = seafarersPlanStep(turnFor(state), plan!)!;
        expect(command.type).toBe(plan!.roads.length > 0 ? 'build.road' : 'build.settlement');
        state = accept(state, command);
        settled = command.type === 'build.settlement';
      }
      expect(settled).toBe(true);
      expect(wondersHints(state).claimable).toContain(id);
      expect(sitePlans(state)).toEqual([]);
      accept(state, decide(state, 'standard')!);
    });
  }

  it('ignores a marker that is taken or blocked by the distance rule', () => {
    const probe = emptyBoard();
    const [first, second] = wondersSlot(probe).markers.greatBridge as [number, number];
    // 大橋的兩個標記相鄰：對手占一個，兩個都不能蓋。
    const { state } = nearMarker(first, 1);
    onlyOpen(state, ['greatBridge']);
    expect(sitePlans(state).length).toBeGreaterThan(0);
    settle(state, 'p2', second);
    expect(sitePlans(state)).toEqual([]);
  });

  it('upgrades toward the Grand Theater and offers the upgrade as an immediate candidate', () => {
    const state = emptyBoard();
    const [city, village] = mainSpots(state, 2);
    settle(state, SELF, city!, true);
    settle(state, SELF, village!);
    onlyOpen(state, ['grandTheater']);
    setHand(state, SELF, { grain: 2, ore: 3 });
    const [plan] = sitePlans(state);
    expect(plan).toMatchObject({ vertex: village, roads: [], cost: { grain: 2, ore: 3 }, immediate: true });
    expect(seafarersPlanStep(turnFor(state), plan!)).toEqual({ type: 'build.city', vertex: village });
    expect(wonderActions(turnFor(state))).toEqual([{ item: { type: 'build.city', vertex: village }, score: plan!.value }]);
    // 還沒有城市時要兩座的成本。
    const none = cloneState(state);
    settle(none, SELF, city!);
    expect(sitePlans(none)[0]!.cost).toEqual({ grain: 4, ore: 6 });
    const next = accept(state, { type: 'build.city', vertex: village });
    expect(wondersHints(next).claimable).toContain('grandTheater');
  });

  it('prefers the settlement that opens a wonder over an equal immediate build', () => {
    const base = emptyBoard();
    const marker = wondersSlot(base).markers.greatWall[0]!;
    // 沒有奇觀可追時，升級家裡的村落勝過在標記上蓋村落。
    const boards = homesBeside(base, marker).map(({ home, roads }) => {
      const state = cloneState(base);
      settle(state, SELF, home);
      for (const edge of roads) buildRoad(state, SELF, edge);
      setHand(state, SELF, { lumber: 1, brick: 1, wool: 1, grain: 2, ore: 3 });
      return { state, home };
    });
    const found = boards.find(({ state }) => decide(onlyOpen(cloneState(state), []), 'standard')?.type === 'build.city');
    expect(found, 'a board where the city is the better plain build').toBeDefined();
    const { state, home } = found!;
    expect(actionHints(state, SELF).legalSettlements).toEqual([marker]);
    expect(decide(onlyOpen(cloneState(state), []), 'standard')).toEqual({ type: 'build.city', vertex: home });
    onlyOpen(state, ['greatWall']);
    expect(decide(state, 'standard')).toEqual({ type: 'build.settlement', vertex: marker });
    accept(state, { type: 'build.settlement', vertex: marker });
  });

  it('plans a city for the Grand Castle, then points toward 6', () => {
    const state = emptyBoard();
    const [a] = mainSpots(state, 1);
    settle(state, SELF, a!);
    onlyOpen(state, ['grandCastle']);
    const [first] = sitePlans(state);
    expect(first).toMatchObject({ vertex: a, nextCost: { grain: 2, ore: 3 } });
    // 1 分的村落：升級後 2 分，還差 4 分。
    expect(first!.cost).toEqual({ grain: 10, ore: 15 });
    // 有城市但分數不夠：升級下一座村落。
    const [b] = mainSpots(state, 1);
    settle(state, SELF, a!, true);
    settle(state, SELF, b!);
    expect(sitePlans(state)[0]).toMatchObject({ vertex: b, cost: { grain: 6, ore: 9 } });
    // 6 分且有城市：已經符合條件。
    expect(sitePlans(atScore(state, 6))).toEqual([]);
    expect(sitePlans(atScore(state, 5)).length).toBe(1);
  });

  it('upgrades a harbor settlement for the Great Monument and then lengthens the route', () => {
    const state = emptyBoard();
    const ports = portVertices(state);
    const topo = topologyOf(state);
    const harbor = [...ports].find((vertex) => topo.vertices[vertex]!.hexes.some((hex) => state.board.layout.islands[hex] === 1))!;
    settle(state, SELF, harbor);
    const [inland] = mainSpots(state, 1, (vertex) => !neighbors(state, harbor).includes(vertex));
    settle(state, SELF, inland!);
    onlyOpen(state, ['grandMonument']);
    setHand(state, SELF, { grain: 2, ore: 3, lumber: 6, brick: 6, wool: 2 });
    const [plan] = sitePlans(state);
    expect(plan).toMatchObject({ vertex: harbor, immediate: true });
    expect(seafarersPlanStep(turnFor(state), plan!)).toEqual({ type: 'build.city', vertex: harbor });
    let board = accept(state, { type: 'build.city', vertex: harbor });
    // 港口城市有了：之後鋪路或造船到長度 5。
    for (let step = 0; step < 8; step++) {
      if (wondersHints(board).claimable.includes('grandMonument')) break;
      setHand(board, SELF, { lumber: 6, brick: 6, wool: 2 });
      const [route] = sitePlans(board);
      expect(route, `route step ${step}`).toBeDefined();
      expect(route!.vertex).toBeNull();
      const command = seafarersPlanStep(turnFor(board), route!)!;
      expect(['build.road', 'build.ship']).toContain(command.type);
      const before = viewFor(board, SELF).players[0]!.longestRoadLength;
      board = accept(board, command);
      expect(viewFor(board, SELF).players[0]!.longestRoadLength, `route step ${step}`).toBeGreaterThan(before);
    }
    expect(wondersHints(board).claimable).toContain('grandMonument');
    expect(sitePlans(board)).toEqual([]);
  });

  it('reaches a harbor first when no settlement is on one', () => {
    const probe = emptyBoard();
    const ports = [...portVertices(probe)];
    const topo = topologyOf(probe);
    const harbor = ports.find((vertex) => topo.vertices[vertex]!.hexes.some((hex) => probe.board.layout.islands[hex] === 1))!;
    const { state } = nearMarker(harbor, 1);
    onlyOpen(state, ['grandMonument']);
    const [plan] = sitePlans(state);
    expect(plan!.roads.length).toBeGreaterThan(0);
    expect(portVertices(state).has(plan!.vertex!)).toBe(true);
    // 成本含鋪路、村落、升級與補足路線。
    expect(plan!.cost.ore).toBe(3);
  });

  it('has no plan for a held wonder, with a wonder of its own, or in another scenario', () => {
    const state = emptyBoard();
    const [a] = mainSpots(state, 1);
    settle(state, SELF, a!);
    expect(sitePlans(state).length).toBeGreaterThan(0);
    expect(sitePlans(state).length).toBeLessThanOrEqual(3);
    const held = onlyOpen(cloneState(state), []);
    expect(sitePlans(held)).toEqual([]);
    expect(sitePlans(claim(cloneState(state), 'grandTheater'))).toEqual([]);
    const other = emptySeafarersGame(3, 0, 'action');
    const turn = turnFor(other);
    expect(wonderSitePlans({ model: turn.model, level: 'standard', base: turn.economy })).toEqual([]);
    expect(meetsCondition(turn.model, def('grandTheater'), 20)).toBe(false);
  });

  it('keeps one plan per distinct step', () => {
    // 大劇院與大城堡的下一步都是升級同一座村落。
    const state = emptyBoard();
    const [a] = mainSpots(state, 1);
    settle(state, SELF, a!);
    onlyOpen(state, ['grandTheater', 'grandCastle']);
    expect(sitePlans(state)).toHaveLength(1);
  });

  it('places free ships and roads along a condition plan', () => {
    const probe = emptyBoard();
    const { state } = nearMarker(wondersSlot(probe).markers.greatWall[0]!, 1);
    onlyOpen(state, ['greatWall']);
    state.pending = { kind: 'freeRoads', actor: SELF, remaining: 2, granted: 2 } as GameState['pending'];
    const turn = turnFor(state);
    const [plan] = sitePlans(state);
    const best = seafarersFreeRouteCandidates(turn).slice().sort((a, b) => b.score - a.score)[0]!;
    expect(best.item).toEqual({ type: 'build.road', edge: plan!.roads[0] });

    // 只有奇觀條件計畫的道路（村落棋子用完，沒有聚落計畫）：仍排在一般道路之上。
    const roads = roadRouteBoard();
    const [route] = sitePlans(roads);
    expect(route!.roads).toHaveLength(1);
    expect(turnFor(roads).economy.plans.filter((entry) => entry.kind === 'settlement' || entry.kind === 'longestRoad')).toEqual([]);
    roads.pending = { kind: 'freeRoads', actor: SELF, remaining: 2, granted: 2 } as GameState['pending'];
    const followed = seafarersFreeRouteCandidates(turnFor(roads)).find(
      (candidate) => candidate.item.type === 'build.road' && (candidate.item as unknown as { edge: number }).edge === route!.roads[0],
    )!;
    expect(followed.score).toBeGreaterThanOrEqual(100);

    // 走船的條件計畫（巨像的路線從海岸往外）：免費船照著走。
    const sails = shipRouteBoard();
    const ship = sitePlans(sails)[0]!;
    expect(ship.ships!.length).toBe(1);
    sails.pending = { kind: 'freeRoads', actor: SELF, remaining: 2, granted: 2 } as GameState['pending'];
    const step = seafarersFreeRouteCandidates(turnFor(sails)).find(
      (candidate) => candidate.item.type === 'build.ship' && (candidate.item as unknown as { edge: number }).edge === ship.ships![0],
    )!;
    expect(step.score).toBeGreaterThanOrEqual(100);
    expect(seafarersPlanStep(turnFor(shipRouteBoard()), ship)).toEqual({ type: 'build.ship', edge: ship.ships![0] });
  });
});

// ---------------------------------------------------------------------------
// 防守
// ---------------------------------------------------------------------------

/**
 * 兩個對手各在一個強盜格旁：p3 的格子產能高（base 會挑它），p2（威脅者候選）的格子低。p1 擲出 7 要移強盜。
 */
function defenseBoard(): { state: GameState; weak: number; strong: number } {
  const state = emptyBoard();
  const topo = topologyOf(state);
  const pips = (hex: number): number => {
    const number = state.board.layout.numbers[hex];
    return number === null || number === undefined ? 0 : 6 - Math.abs(7 - number);
  };
  const land = topo.hexes
    .map((_, hex) => hex)
    .filter((hex) => state.board.layout.islands[hex] === 1 && hex !== state.board.robber && pips(hex) > 0);
  const strong = land.find((hex) => pips(hex) === 5)!;
  const corners = (hex: number): number[] => topo.vertices.flatMap((info, vertex) => (info.hexes.includes(hex) ? [vertex] : []));
  const weak = land.find(
    (hex) => pips(hex) === 3 && corners(hex).every((vertex) => !topo.vertices[vertex]!.hexes.includes(strong)),
  )!;
  settle(state, 'p3', corners(strong)[0]!, true);
  settle(state, RIVAL, corners(weak).find((vertex) => !neighbors(state, corners(strong)[0]!).includes(vertex))!, true);
  state.pending = { kind: 'moveRobber', actor: SELF, cause: 'seven', pirate: false };
  return { state, weak, strong };
}

describe('Wonders of Katan: defending with the robber', { timeout: GAME_TIMEOUT }, () => {
  const threatened = (setup: (state: GameState) => GameState): boolean => {
    const { state } = defenseBoard();
    return wonderDefenseCandidates(turnFor(setup(state))).length > 0;
  };

  it('moves the robber onto the threatening opponent (standard only)', () => {
    const { state, weak, strong } = defenseBoard();
    expect(decide(state, 'standard')).toEqual({ type: 'pending.moveRobber', hex: strong });
    claim(state, 'greatWall', 3, RIVAL);
    expect(decide(state, 'standard')).toEqual({ type: 'pending.moveRobber', hex: weak });
    accept(state, decide(state, 'standard')!);
    expect(banditChoice(turnFor(state), 'seven')).toEqual({ target: weak });
    // easy 不加防守候選。
    expect(seafarersBanditCandidates(turnFor(state, 'easy'), 'seven')).toEqual([]);
    expect(seafarersBanditCandidates(turnFor(state, 'standard'), 'seven').length).toBeGreaterThan(0);
  });

  it('counts an opponent at level 3, or within 2 points with at least its own level', () => {
    expect(threatened((state) => state)).toBe(false);
    expect(threatened((state) => claim(state, 'greatWall', 2, RIVAL))).toBe(false);
    expect(threatened((state) => claim(state, 'greatWall', 3, RIVAL))).toBe(true);
    const close = (score: number, level: number, mine: number) => (state: GameState) =>
      atScore(claim(claim(state, 'greatWall', level, RIVAL), 'grandTheater', mine), score, RIVAL);
    expect(threatened(close(TARGET - 2, 0, 0))).toBe(true);
    expect(threatened(close(TARGET - 3, 0, 0))).toBe(false);
    expect(threatened(close(TARGET - 2, 1, 2))).toBe(false);
    expect(threatened(close(TARGET - 2, 2, 2))).toBe(true);
    // 自己不算威脅者（即使自己在第 3 層而且有建築）。
    expect(
      threatened((state) => {
        const own = defenseBoard().strong;
        const corner = topologyOf(state).vertices.findIndex(
          (info, vertex) => !info.hexes.includes(own) && !state.board.buildings[vertex] && info.hexes.length === 3 &&
            info.hexes.every((hex) => state.board.layout.islands[hex] === 1) && neighbors(state, vertex).every((at) => !state.board.buildings[at]),
        );
        settle(state, SELF, corner);
        return claim(state, 'greatWall', 3, SELF);
      }),
    ).toBe(false);
  });

  it('adds the threat to the full base score of the hexes the threat produces from', () => {
    const { state, weak, strong } = defenseBoard();
    claim(state, 'greatWall', 3, RIVAL);
    const candidates = wonderDefenseCandidates(turnFor(state));
    expect(candidates.map((candidate) => candidate.item)).toContain(weak);
    expect(candidates.map((candidate) => candidate.item)).not.toContain(strong);
    expect(targetOf(viewFor(state, SELF), RIVAL)).toBe(TARGET);
    const entry = candidates.find((candidate) => candidate.item === weak)!;
    // 城市、3 點：base 分數（至少 6）加上 3 × 6。
    expect(entry.score).toBeGreaterThanOrEqual(24);
  });
});

// ---------------------------------------------------------------------------
// 交易守門、國內交易保留、多步致勝收官與巨像護線
// ---------------------------------------------------------------------------

/** 找到大島上互不鄰接的連續陸地邊序列。 */
function landPath(state: GameState, length: number, skipVertices: ReadonlySet<number> = new Set()): { vertices: number[]; edges: number[] } {
  const topo = topologyOf(state);
  const landEdge = (edge: number): boolean => topo.edges[edge]!.hexes.every((hex) => state.board.layout.islands[hex] === 1);
  const other = (edge: number, vertex: number): number => topo.edges[edge]!.vertices.find((end) => end !== vertex)!;
  const dfs = (at: number, left: number, used: number[], edges: number[]): { vertices: number[]; edges: number[] } | null => {
    if (left === 0) return { vertices: used, edges };
    for (const edge of topo.vertices[at]!.edges) {
      if (!landEdge(edge) || state.board.roads[edge]) continue;
      const next = other(edge, at);
      if (used.includes(next) || skipVertices.has(next) || state.board.buildings[next] || neighbors(state, next).some((v) => state.board.buildings[v])) {
        continue;
      }
      const found = dfs(next, left - 1, [...used, next], [...edges, edge]);
      if (found) return found;
    }
    return null;
  };
  for (let start = 0; start < topo.vertices.length; start++) {
    if (skipVertices.has(start) || state.board.buildings[start] || neighbors(state, start).some((v) => state.board.buildings[v])) continue;
    if (!topo.vertices[start]!.hexes.every((hex) => state.board.layout.islands[hex] === 1)) continue;
    const found = dfs(start, length, [start], []);
    if (found) return found;
  }
  throw new Error(`no land path of length ${length}`);
}

describe('Wonders of Katan: trade gating and domestic keepCandidate', { timeout: GAME_TIMEOUT }, () => {
  it('refuses incoming and counter-offer trades with a level >= 3 rival even below score 8', () => {
    const state = savingBoard('greatWall', { grain: 2, ore: 2, wool: 2 });
    const [rSpot] = mainSpots(state, 1);
    settle(state, RIVAL, rSpot!, true);
    setHand(state, RIVAL, { ore: 1, wool: 1 });
    claim(state, 'grandTheater', 3, RIVAL);
    expect(scoreOfView(state, RIVAL)).toBeLessThan(8);
    expect(wonderAllowTrade(turnFor(state), RIVAL, {}, {})).toBe(false);
    expect(wonderAllowTrade(turnFor(state), 'p3', {}, {})).toBe(true);

    // 對手第 3 層提出反報價：一律拒絕。
    const counter = applyCommand(state, RIVAL, { type: 'trade.offer', to: SELF, give: { ore: 1 }, want: { wool: 1 } }, seededRng(1));
    expect(counter.ok).toBe(true);
    if (counter.ok) {
      expect(decide(counter.state, 'standard')).toMatchObject({ type: 'trade.respond', response: 'declined' });
    }

    // 非行動者回應第 3 層對手的報價：即使公開分數 < 8 仍拒絕。
    const rivalTurn = emptyBoard();
    const [p1Spot] = mainSpots(rivalTurn, 1);
    settle(rivalTurn, SELF, p1Spot!);
    settle(rivalTurn, RIVAL, mainSpots(rivalTurn, 1)[0]!, true);
    rivalTurn.turn.seat = 1;
    rivalTurn.windowId += 1;
    claim(rivalTurn, 'grandTheater', 3, RIVAL);
    claim(rivalTurn, 'greatWall', 1, SELF);
    setHand(rivalTurn, SELF, { grain: 2, ore: 2, wool: 2 });
    setHand(rivalTurn, RIVAL, { ore: 1, wool: 1 });
    const offered = applyCommand(rivalTurn, RIVAL, { type: 'trade.offer', to: 'all', give: { ore: 1 }, want: { wool: 1 } }, seededRng(1));
    expect(offered.ok).toBe(true);
    if (offered.ok) {
      expect(
        createBotPolicy('standard').decide(viewFor(offered.state, SELF), { ...contextOf(SELF), level: 'standard' }),
      ).toMatchObject({ type: 'trade.respond', response: 'declined' });
    }
  });

  it('targets a safe non-threat opponent or skips proposing when a rival is at level >= 3', () => {
    const state = savingBoard('grandMonument', { grain: 2, ore: 2, wool: 2 });
    claim(state, 'grandMonument', 1);
    claim(state, 'grandTheater', 3, RIVAL);
    claim(state, 'greatWall', 1, 'p3');
    setHand(state, RIVAL, { grain: 2, ore: 2 });
    setHand(state, 'p3', { grain: 2, ore: 2 });
    const offered = decide(state, 'standard')!;
    expect(offered).toMatchObject({ type: 'trade.offer', to: 'p3' });

    // 安全對手（p3）沒牌時直接略過開價。
    setHand(state, 'p3', {});
    expect(decide(state, 'standard')).toEqual({ type: 'turn.end' });
  });

  it('prevents trading away reserved wonder resources in domestic offers and responses', () => {
    // 大劇院（第 0 層，3 wool, 1 brick, 1 lumber，價值 0.75）還缺 wool 與 lumber，ETA 在保留門檻內；
    // 城市（缺 1 ore）價值與 ETA 都更優，因此城市是主要計畫。
    const state = savingBoard('grandTheater', { wool: 2, brick: 2, lumber: 0, grain: 2, ore: 2 });
    claim(state, 'grandTheater', 0);
    expectWithinThreshold(state);
    expect(turnFor(state).economy.plans[0]!.kind).toBe('city');
    setHand(state, RIVAL, { ore: 1, wool: 1 });
    setHand(state, 'p3', { ore: 1, wool: 1 });
    // 不應把保留的 wool(2) 拿出來交換；只能拿多餘的 brick（有 2 張、只需 1 張）。
    expect(decide(state, 'standard')).toMatchObject({ type: 'trade.offer', give: { brick: 1 }, want: { ore: 1 } });

    // 沒有多餘的 brick 時不開價，也不接受會吃掉 reserved wool 的反報價。
    setHand(state, SELF, { wool: 2, brick: 1, lumber: 0, grain: 2, ore: 2 });
    expect(decide(state, 'standard')).toEqual({ type: 'turn.end' });
    const counter = applyCommand(state, 'p3', { type: 'trade.offer', to: SELF, give: { ore: 1 }, want: { wool: 1 } }, seededRng(1));
    expect(counter.ok).toBe(true);
    if (counter.ok) {
      expect(decide(counter.state, 'standard')).toMatchObject({ type: 'trade.respond', response: 'declined' });
      expect(wonderKeepCandidate(turnFor(counter.state), { type: 'trade.settle', offerId: counter.state.offers[0]!.id })).toBe(false);
    }
  });
});

describe('Wonders of Katan: multi-step winning takeover', { timeout: GAME_TIMEOUT }, () => {
  for (const level of LEVELS) {
    it(`wins via 1 bank trade + immediate winning wonder.build / build.city / build.settlement (${level})`, () => {
      // 1. 銀行交易 + wonder.build
      const wonderBase = ownerBoard(3).state;
      setHand(wonderBase, SELF, { brick: 3, lumber: 1, grain: 0, wool: 4 });
      const t1 = decide(wonderBase, level)!;
      expect(t1).toEqual({ type: 'trade.bank', give: 'wool', receive: 'grain' });
      const w1 = accept(wonderBase, t1);
      const b1 = decide(w1, level)!;
      expect(b1).toEqual({ type: 'wonder.build' });
      expect(accept(w1, b1).result).toMatchObject({ playerId: SELF, cause: 'wonderComplete' });

      // 2. 銀行交易 + build.city
      const { state: cityBase, village } = ownerBoard(2, 1);
      const closeCity = atScore(cityBase, TARGET - 1);
      setHand(closeCity, SELF, { grain: 2, ore: 2, wool: 4 });
      const t2 = decide(closeCity, level)!;
      expect(t2).toEqual({ type: 'trade.bank', give: 'wool', receive: 'ore' });
      const c2 = accept(closeCity, t2);
      const b2 = decide(c2, level)!;
      expect(b2).toEqual({ type: 'build.city', vertex: village });
      expect(accept(c2, b2).result).toMatchObject({ playerId: SELF, cause: 'wonderLead' });

      // 3. 銀行交易 + build.settlement
      const { state: settleBase, vertex } = cuttingBoard();
      const closeSettle = atScore(settleBase, TARGET - 3);
      setHand(closeSettle, SELF, { lumber: 1, brick: 1, wool: 1, grain: 0, ore: 4 });
      const t3 = decide(closeSettle, level)!;
      expect(t3).toEqual({ type: 'trade.bank', give: 'ore', receive: 'grain' });
      const s3 = accept(closeSettle, t3);
      const b3 = decide(s3, level)!;
      expect(b3).toEqual({ type: 'build.settlement', vertex });
      expect(accept(s3, b3).result).toMatchObject({ playerId: SELF, cause: 'wonderLead' });
    });

    it(`plays Year of Plenty and takes missing cards when 1-2 bank cards complete a winning build (${level})`, () => {
      const { state, village } = ownerBoard(2, 1);
      const close = atScore(state, TARGET - 1);
      player(close).devCards = ['yearOfPlenty'];
      // 缺 2 張 ore 蓋城市獲勝，且主要計畫不是城市（奇觀第 3 層分數較高也沒關係，會搶答）。
      setHand(close, SELF, { grain: 2, ore: 1 });
      const play = decide(close, level)!;
      expect(play).toEqual({ type: 'dev.playYearOfPlenty' });
      let s = accept(close, play);
      const p1 = decide(s, level)!;
      expect(p1).toEqual({ type: 'pending.takeResource', resource: 'ore' });
      s = accept(s, p1);
      const p2 = decide(s, level)!;
      expect(p2).toEqual({ type: 'pending.takeResource', resource: 'ore' });
      s = accept(s, p2);
      const win = decide(s, level)!;
      expect(win).toEqual({ type: 'build.city', vertex: village });
      expect(accept(s, win).result).toMatchObject({ playerId: SELF, cause: 'wonderLead' });

      // 銀行欠缺所需資源時，wondersPhase 不應接管打出豐收之年（先等待自己 open 的報價）。
      const shortBank = accept(close, { type: 'trade.offer', to: 'all', give: { grain: 1 }, want: { ore: 1 } });
      shortBank.bank.ore = 1;
      const offerPhases = Object.fromEntries(viewFor(shortBank, SELF).offers.map((o): [string, OfferPhase] => [o.id, 'collecting']));
      expect(decide(shortBank, level, { offerPhases })).toBeNull();
    });

    it(`plays Road Building and places 2 routes to claim Longest Trade Route for the win (${level})`, () => {
      const state = emptyBoard();
      const path = landPath(state, 5);
      settle(state, SELF, path.vertices[0]!);
      for (const edge of path.edges.slice(0, 3)) buildRoad(state, SELF, edge);
      claim(state, 'greatWall', 2);
      claim(state, 'grandTheater', 1, RIVAL);
      recomputeAwards(state, { ...BASE_AWARD_RULES, longestRouteIncludesShips: true });
      const close = atScore(state, TARGET - 2);
      player(close).devCards = ['roadBuilding'];
      setHand(close, SELF, {});

      const play = decide(close, level)!;
      expect(play).toEqual({ type: 'dev.playRoadBuilding' });
      let s = accept(close, play);
      const r1 = decide(s, level)!;
      expect(r1.type).toBe('build.road');
      s = accept(s, r1);
      expect(s.result).toBeNull();
      const r2 = decide(s, level)!;
      expect(r2.type).toBe('build.road');
      s = accept(s, r2);
      expect(s.result).toMatchObject({ playerId: SELF, cause: 'wonderLead' });
    });

    it(`plays Road Building to unlock an immediate winning settlement (${level})`, () => {
      const state = emptyBoard();
      const path = landPath(state, 2);
      // 起點有聚落，再 2 條路到達 path.vertices[2] 蓋村落；p1 領先層數、差 1 分。
      settle(state, SELF, path.vertices[0]!);
      claim(state, 'greatWall', 2);
      claim(state, 'grandTheater', 1, RIVAL);
      recomputeAwards(state, { ...BASE_AWARD_RULES, longestRouteIncludesShips: true });
      const close = atScore(state, TARGET - 1);
      player(close).devCards = ['roadBuilding'];
      setHand(close, SELF, { ...COSTS.settlement });

      const play = decide(close, level)!;
      expect(play).toEqual({ type: 'dev.playRoadBuilding' });
      let s = accept(close, play);
      s = accept(s, decide(s, level)!);
      s = accept(s, decide(s, level)!);
      const build = decide(s, level)!;
      expect(build.type).toBe('build.settlement');
      expect(accept(s, build).result).toMatchObject({ playerId: SELF, cause: 'wonderLead' });
    });
  }
});

describe('Wonders of Katan: isWonderProtectedEdge', { timeout: GAME_TIMEOUT }, () => {
  it('protects edges needed to preserve the 5-segment route for Great Colossus', () => {
    const state = emptyBoard();
    const path = landPath(state, 6);
    settle(state, SELF, path.vertices[0]!);
    for (const edge of path.edges.slice(0, 5)) buildRoad(state, SELF, edge);
    onlyOpen(state, ['grandMonument']);

    // 5 段鏈上的每一條邊拿掉後都不足 5，應受保護。
    let model = turnFor(state).model;
    for (const edge of path.edges.slice(0, 5)) {
      expect(isWonderProtectedEdge(model, SELF, edge)).toBe(true);
    }

    // 延伸到第 6 段：拿掉末端邊仍剩 5 段（不受保護），拿掉中段仍會斷成兩段小於 5（受保護）。
    buildRoad(state, SELF, path.edges[5]!);
    model = turnFor(state).model;
    expect(isWonderProtectedEdge(model, SELF, path.edges[0]!)).toBe(false);
    expect(isWonderProtectedEdge(model, SELF, path.edges[5]!)).toBe(false);
    expect(isWonderProtectedEdge(model, SELF, path.edges[2]!)).toBe(true);

    // 自己已認領奇觀、巨像已被別人認領、或不足 5 段、或非自己邊、或非奇觀劇本：皆回 false。
    const owned = cloneState(state);
    claim(owned, 'greatWall', 0, SELF);
    expect(isWonderProtectedEdge(turnFor(owned).model, SELF, path.edges[2]!)).toBe(false);

    const taken = cloneState(state);
    claim(taken, 'grandMonument', 0, RIVAL);
    expect(isWonderProtectedEdge(turnFor(taken).model, SELF, path.edges[2]!)).toBe(false);

    const short = emptyBoard();
    const shortPath = landPath(short, 4);
    settle(short, SELF, shortPath.vertices[0]!);
    for (const edge of shortPath.edges) buildRoad(short, SELF, edge);
    expect(isWonderProtectedEdge(turnFor(short).model, SELF, shortPath.edges[0]!)).toBe(false);
    expect(isWonderProtectedEdge(model, RIVAL, path.edges[2]!)).toBe(false);

    const otherScenario = emptySeafarersGame(3, 0, 'action');
    expect(isWonderProtectedEdge(turnFor(otherScenario).model, SELF, 0)).toBe(false);
  });

  it('prevents island ship moves in seafarersActions from breaking Great Colossus 5-segment route', () => {
    const base = emptyBoard();
    const topo = topologyOf(base);
    const coastSpots = topo.vertices.flatMap((info, vertex) =>
      info.hexes.some((hex) => base.board.layout.islands[hex] === 1) && info.edges.some((edge) => seaEdge(base, edge))
        ? [vertex]
        : [],
    );
    let found: { state: GameState; from: number; to: number } | null = null;
    for (const first of coastSpots) {
      if (found) break;
      const start = cloneState(base);
      settle(start, SELF, first);
      let at = first;
      const chain: number[] = [];
      for (let step = 0; step < 5; step++) {
        const edge = topo.vertices[at]!.edges.find((candidate) => seaEdge(start, candidate) && !start.board.roads[candidate]);
        if (edge === undefined) break;
        buildShip(start, SELF, edge);
        chain.push(edge);
        at = topo.edges[edge]!.vertices.find((vertex) => vertex !== at)!;
      }
      if (chain.length < 5) continue;
      for (const second of coastSpots) {
        if (second === first || neighbors(start, first).includes(second)) continue;
        if (topo.vertices[second]!.edges.some((edge) => start.board.roads[edge])) continue;
        const candidate = cloneState(start);
        settle(candidate, SELF, second);
        onlyOpen(candidate, ['grandMonument']);
        recomputeAwards(candidate, { ...BASE_AWARD_RULES, longestRouteIncludesShips: true });
        const turn = turnFor(candidate);
        const goal = islandSettlementPlans({ model: turn.model, level: 'standard', base: turn.economy }).find(
          (plan) => (plan.ships?.length ?? 0) > 0,
        );
        if (!goal) continue;
        const next = goal.ships![0]!;
        const movable = actionHints(candidate, SELF).modules!.seafarers as {
          movableShips: { edge: number; targets: number[] }[];
        };
        const leaf = chain[4]!;
        if (!movable.movableShips.find((entry) => entry.edge === leaf)?.targets.includes(next)) continue;
        if (!isWonderProtectedEdge(turn.model, SELF, leaf)) continue;
        found = { state: candidate, from: leaf, to: next };
        break;
      }
    }
    expect(found).not.toBeNull();
    const { state, from, to } = found!;
    const hasMove = (board: GameState) =>
      seafarersActions(turnFor(board)).some(
        ({ item }) => item.type === 'ship.move' && (item as unknown as { from: number; to: number }).from === from && (item as unknown as { to: number }).to === to,
      );
    // 巨像仍無人持有且自己尚未認領奇觀：不移走會讓路線跌破 5 段的船。
    expect(hasMove(state)).toBe(false);
    // 對照：巨像已被他人持有時，保護解除，可以移船推進島嶼計畫。
    const taken = cloneState(state);
    claim(taken, 'grandMonument', 0, RIVAL);
    expect(hasMove(taken)).toBe(true);
  });
});
