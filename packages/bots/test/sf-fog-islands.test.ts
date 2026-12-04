/**
 * 未知海域的 bot（劇本 bot spec §5.3、§7，切片 SB3）：B-GAME、B-POLICY-SEA、B-POLICY 決定性、Q2 與固定盤面。
 *
 * - B-GAME：見 `sf-scenario-game.ts`；沒有結束原因（達到目標分）。B-POLICY-SEA 另外依指令類型核對探索計畫的
 *   下一步（`planProblems`）。
 * - Q2（profile 合計，只在 `BOTS_SEEDS=10`、即 5 個劇本種子時斷言；其他時候只印計數）：≥ 80% 的局有
 *   `fog.revealed`、平均每局 ≥ 2 次；easy 與 standard 座位各自至少翻開一次（同一座位造路／造船直接翻開，或之後
 *   由它的 `fog.choose` 翻開）。
 * - 剩餘組成推算（SB-D6）：與規則端的面朝下牌庫比對。B-FAIR（`sf-fair.test.ts`）只證明投影沒有洩漏。
 * - I9：探索期望值、探索路徑（與規則端比對、依計畫逐步放置）、探索計畫、`fog.choose`。
 */

import { describe, expect, it } from 'vitest';
import {
  actionHints,
  applyCommand,
  COSTS,
  FOG_FRAME,
  FOG_TILES,
  fogIslandsMap,
  projectGame,
  requireProfile,
  RESOURCES,
  seededRng,
  SHIP_COST,
  topologyOf,
  type FogTile,
  type GameState,
  type SetupMode,
} from '@katan/rules';
import { legalRoadEdges } from '../../rules/src/engine.ts';
import { fogHexesAtEdge } from '../../rules/src/modules/seafarers/fog.ts';
import { legalShipEdges } from '../../rules/src/modules/seafarers/ships.ts';
import { forceTurn, setHand } from '../../rules/test/helpers.ts';
import { emptySeafarersGame, road, settle, ship } from '../../rules/test/seafarers-helpers.ts';
import { etaRounds, type KindTable, type Plan } from '../src/economy.ts';
import { turnContext } from '../src/heuristic.ts';
import { botModulesOf } from '../src/modules/registry.ts';
import type { TurnContext } from '../src/modules/types.ts';
import { seafarersActions, seafarersFreeRouteCandidates } from '../src/modules/seafarers/actions.ts';
import { seafarersAnswerFrame } from '../src/modules/seafarers/frames.ts';
import { seafarersPlanStep } from '../src/modules/seafarers/plan.ts';
import {
  blocksExploreTarget,
  explorePaths,
  exploreTarget,
  FOG_EXPLORE,
  fogExplorePlans,
  fogHexValue,
  fogRemaining,
  onExploreRoute,
  type ExploreKind,
  type FogRemaining,
} from '../src/modules/seafarers/scenarios/fog.ts';
import { moduleHints } from '../src/modules/view.ts';
import { createBotPolicy } from '../src/policy.ts';
import type { BotCommand, BotLevel } from '../src/types.ts';
import {
  botSeats,
  cloneState,
  GAME_TIMEOUT,
  mixedLevels,
  runBotGame,
  SCENARIO_RELEASE_SEED_COUNT,
  seedsFor,
  viewFor,
} from './harness.ts';
import type { ModuleTestKit } from './modules/types.ts';
import { createPolicyInstrument } from './policy-instrument.ts';
import { scenarioBGame, scenarioGameCount, type ScenarioGame } from './sf-scenario-game.ts';
import { actionStates, contextOf, slotOf, stageFog } from './sf-scenario-states.ts';

const PROFILE = 'sf-fog-islands-2025';
const LEVELS: readonly BotLevel[] = ['standard', 'easy'];
const KINDS: readonly ExploreKind[] = ['road', 'ship'];
const SETUP_MODES: readonly SetupMode[] = ['fixed', 'variable'];

/** Q2 的初值（spec §7.2）。 */
const REVEAL_GAME_RATIO = 0.8;
const REVEALS_PER_GAME = 2;

declare const console: { table(data: unknown): void; log(...args: unknown[]): void };

// ---------------------------------------------------------------------------
// B-GAME、B-POLICY-SEA、Q2
// ---------------------------------------------------------------------------

/** 翻開的次數，以及各難度策略座位自己造成翻開的指令數（造路／造船，或 `fog.choose`）。 */
const fogKit: ModuleTestKit = {
  id: 'fog',
  mechanics: () => {
    const counts = { reveals: 0, standardExplores: 0, easyExplores: 0 };
    return {
      observe({ actor, level, command, source, events }) {
        const revealed = events.filter((event) => event.type === 'fog.revealed');
        counts.reveals += revealed.length;
        const explored = ['build.road', 'build.ship', 'fog.choose'].includes(command.type);
        if (!explored || source !== 'policy' || !revealed.some((event) => event.params.playerId === actor)) return;
        if (level === 'standard') counts.standardExplores += 1;
        if (level === 'easy') counts.easyExplores += 1;
      },
      snapshot: () => counts,
    };
  },
};

/** 實際核對過的探索計畫下一步（依種類），避免取樣空轉。 */
const checkedSteps = { road: 0, ship: 0 };

/** 每個座位強制成行動者：探索計畫下一步的路在 `legalRoads`、船在 `legalShips`（spec §7.1）。 */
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
        if (plan.kind !== FOG_EXPLORE) continue;
        const where = `${player.id} ${level}`;
        const nextRoad = plan.roads[0];
        const nextShip = plan.ships?.[0];
        if (nextRoad !== undefined) {
          checkedSteps.road += 1;
          if (!view.hints!.legalRoads.includes(nextRoad)) problems.push(`${where}: road ${nextRoad}`);
        } else if (nextShip !== undefined) {
          checkedSteps.ship += 1;
          if (!hints.legalShips.includes(nextShip)) problems.push(`${where}: ship ${nextShip}`);
        } else {
          problems.push(`${where}: empty explore plan`);
        }
      }
    }
  }
  return problems;
}

describe('Fog Islands B-GAME', () => {
  const games = scenarioBGame(PROFILE, [undefined], { countStrategy: true, kits: [fogKit], sampleProblems: planProblems });
  const release = seedsFor(requireProfile(PROFILE)).length === SCENARIO_RELEASE_SEED_COUNT;
  const of = (game: ScenarioGame, key: string): number => game.run.mechanics[`fog.${key}`] ?? 0;
  const counts = () => {
    const sum = (key: string) => games.reduce((total, game) => total + of(game, key), 0);
    const choices = (key: 'total' | 'strategy') =>
      games.reduce((total, game) => total + (game.strategy?.['fog.choose']?.[key] ?? 0), 0);
    return {
      games: games.length,
      revealGames: games.filter((game) => of(game, 'reveals') > 0).length,
      reveals: sum('reveals'),
      standardExplores: sum('standardExplores'),
      easyExplores: sum('easyExplores'),
      fogChoices: choices('total'),
      strategyFogChoices: choices('strategy'),
    };
  };

  it('prints the Q2 counts', () => {
    expect(games).toHaveLength(scenarioGameCount(PROFILE));
    expect(checkedSteps.road).toBeGreaterThan(0);
    expect(checkedSteps.ship).toBeGreaterThan(0);
    console.table(
      games.map((game) => ({
        game: `${PROFILE} ${game.players}p ${game.setupMode} s${game.seed}`,
        steps: game.run.steps,
        stagnant: game.run.longestStagnation,
        reveals: of(game, 'reveals'),
        stdExplores: of(game, 'standardExplores'),
        easyExplores: of(game, 'easyExplores'),
        fogChoices: game.strategy?.['fog.choose']?.total ?? 0,
      })),
    );
    console.log(`Q2 ${PROFILE}: ${JSON.stringify(counts())}`);
  });

  it('answers every fog choice from the strategy', () => {
    const total = counts();
    expect(total.strategyFogChoices).toBe(total.fogChoices);
  });

  it.skipIf(!release)('meets the Q2 thresholds across the profile', () => {
    const total = counts();
    expect(total.games).toBe(scenarioGameCount(PROFILE));
    expect(total.revealGames / total.games, `reveal games ${total.revealGames}/${total.games}`).toBeGreaterThanOrEqual(
      REVEAL_GAME_RATIO,
    );
    expect(total.reveals / total.games, `reveals ${total.reveals}/${total.games}`).toBeGreaterThanOrEqual(REVEALS_PER_GAME);
    expect(total.standardExplores, 'standard explores').toBeGreaterThan(0);
    expect(total.easyExplores, 'easy explores').toBeGreaterThan(0);
  });
});

describe('Fog Islands B-POLICY determinism', () => {
  it(
    'replays the same command sequence (4 players, seed 1)',
    () => {
      const play = (): string[] => {
        const commands: string[] = [];
        const run = runBotGame({
          seats: botSeats(mixedLevels(4, 1), (level) => createBotPolicy(level)),
          seed: 1,
          profileId: PROFILE,
          onDecision: (_state, decision) => commands.push(`${decision.actor} ${JSON.stringify(decision.command)}`),
        });
        expect(run.state.result?.reason).toBe('victory');
        return commands;
      };
      const first = play();
      expect(first.length).toBeGreaterThan(0);
      expect(play()).toEqual(first);
    },
    GAME_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------
// 固定盤面的共用工具
// ---------------------------------------------------------------------------

const SELF = 'p1';

const turnFor = (state: GameState, playerId: string = SELF, level: BotLevel = 'standard'): TurnContext =>
  turnContext(viewFor(state, playerId), { ...contextOf(playerId), level }, level);

const fogOf = (state: GameState): number[] => slotOf(state).fog!.hexes;

const emptyBoard = (players: 3 | 4 = 3): GameState => emptySeafarersGame(players, 0, 'action', PROFILE);

/**
 * 一格的兩組相間交叉點（各三個、彼此不相鄰，放建築不違反距離規則，任一組都讓六個交叉點蓋不了聚落）。
 * `hexVertices` 依編號排列，不是繞圈順序。
 */
function alternateCorners({ hexVertices, neighbors }: TurnContext['model'], hex: number): [number[], number[]] {
  const corners = hexVertices[hex]!;
  const side = new Map([[corners[0]!, 0]]);
  for (const [vertex, own] of side) {
    for (const next of neighbors[vertex]!) if (corners.includes(next) && !side.has(next)) side.set(next, 1 - own);
  }
  return [corners.filter((vertex) => side.get(vertex) === 0), corners.filter((vertex) => side.get(vertex) === 1)];
}

/** 只看探索計畫；`left` 覆寫棋子存量。 */
function explorePlans(state: GameState, level: BotLevel = 'standard', left: Record<string, number> = {}): Plan[] {
  const { model, economy } = turnFor(state, SELF, level);
  return fogExplorePlans({ model, level, base: { ...economy, left: { ...economy.left, ...left } } });
}

/** 自己現在最少放幾個棋子能翻開一格；到不了回 Infinity。 */
function shortest(state: GameState, kind: ExploreKind, cap = 8): number {
  return Math.min(Infinity, ...explorePaths(turnFor(state).model, kind, cap).map((entry) => entry.path.length));
}

/** 把空格當作已經翻開（森林 6）。 */
function reveal(state: GameState, hexes: readonly number[]): GameState {
  const fog = slotOf(state).fog!;
  for (const hex of hexes) {
    state.board.layout.terrain[hex] = 'forest';
    state.board.layout.numbers[hex] = 6;
  }
  fog.hexes = fog.hexes.filter((hex) => !hexes.includes(hex));
  return state;
}

/**
 * 走路用的盤面：開局時已知陸地都不鄰接空格（只有船到得了），所以先把大部分空格翻成陸地，只留下一格。
 */
function roadBoards(): GameState[] {
  const empty = emptyBoard();
  return fogOf(empty).map((kept) => reveal(cloneState(empty), fogOf(empty).filter((hex) => hex !== kept)));
}

/** p1 只有一座聚落（不鄰接空格），用 `kind` 剛好 `steps` 步能翻開一格，而且滿足 `accept`。 */
function frontierBoard(kind: ExploreKind, steps: number, accept: (state: GameState) => boolean = () => true): GameState {
  for (const empty of kind === 'road' ? roadBoards() : [emptyBoard()]) {
    const fog = new Set(fogOf(empty));
    for (const [vertex, info] of topologyOf(empty).vertices.entries()) {
      if (info.hexes.some((hex) => fog.has(hex))) continue;
      if (!info.hexes.some((hex) => empty.board.layout.terrain[hex] !== 'sea')) continue;
      const state = cloneState(empty);
      settle(state, SELF, vertex);
      if (shortest(state, kind) === steps && accept(state)) return state;
    }
  }
  throw new Error(`no vertex is ${steps} ${kind}s away from the fog`);
}

/**
 * 依序放置 `edges`：每一步都要被引擎接受，最後一步之前不得翻開或要求選格，最後一步翻開一格（只碰到一個空格）
 * 或開出選格 frame。
 */
function replayExplore(state: GameState, playerId: string, kind: ExploreKind, edges: readonly number[], label: string): void {
  let current = state;
  for (const [index, edge] of edges.entries()) {
    setHand(current, playerId, kind === 'road' ? { lumber: 1, brick: 1 } : { lumber: 1, wool: 1 });
    const touched = fogHexesAtEdge(current, edge);
    const command = { type: kind === 'road' ? 'build.road' : 'build.ship', edge } as const;
    const outcome = applyCommand(current, playerId, command, seededRng(index + 1));
    expect(outcome.ok, `${label} step ${index} edge ${edge}: ${JSON.stringify(outcome.ok ? null : outcome.error)}`).toBe(true);
    if (!outcome.ok) return;
    const revealed = outcome.events.filter((event) => event.type === 'fog.revealed');
    const choosing = outcome.state.pending?.kind === FOG_FRAME;
    if (index < edges.length - 1) {
      expect(touched, `${label} step ${index} edge ${edge} touches fog too early`).toEqual([]);
      expect(revealed, `${label} step ${index}`).toEqual([]);
      expect(choosing, `${label} step ${index}`).toBe(false);
    } else {
      expect(touched.length, `${label} last edge ${edge}`).toBeGreaterThan(0);
      if (touched.length === 1) expect(revealed.map((event) => event.params.hex), label).toEqual(touched);
      else expect(choosing, label).toBe(true);
    }
    current = outcome.state;
  }
}

// ---------------------------------------------------------------------------
// 剩餘組成推算（SB-D6）
// ---------------------------------------------------------------------------

describe('Fog Islands: the remaining tiles and discs', { timeout: GAME_TIMEOUT }, () => {
  const sorted = (discs: readonly number[]) => [...discs].sort((a, b) => a - b);

  it('is the whole component table before anything is revealed', () => {
    for (const players of [3, 4] as const) {
      const state = emptyBoard(players);
      const remaining = fogRemaining(viewFor(state, SELF))!;
      expect(remaining.hexes).toEqual(fogOf(state));
      expect(remaining.tiles).toEqual(FOG_TILES);
      expect(sorted(remaining.discs)).toEqual(sorted(fogIslandsMap(players).discs));
    }
  });

  it('matches the face-down deck through whole games', () => {
    const revealedTiles = new Set<string>();
    let checked = 0;
    for (const players of [3, 4]) {
      for (const setupMode of SETUP_MODES) {
        for (const seed of [1, 2, 3]) {
          runBotGame({
            seats: botSeats(mixedLevels(players, seed), (level) => createBotPolicy(level)),
            seed,
            profileId: PROFILE,
            setupMode,
            onStep: ({ after, events }) => {
              const revealed = events.filter((event) => event.type === 'fog.revealed');
              if (revealed.length === 0) return;
              for (const event of revealed) revealedTiles.add(String(event.params.tile));
              const truth = after.moduleState!.seafarers as {
                fog: { hexes: number[]; tiles: Record<FogTile, number>; discs: number[] };
              };
              const remaining = fogRemaining(viewFor(after, after.players[0]!.id))!;
              const label = `${players}p ${setupMode} s${seed} seq ${after.seq}`;
              expect(remaining.hexes, label).toEqual(truth.fog.hexes);
              expect(remaining.tiles, label).toEqual(truth.fog.tiles);
              expect(sorted(remaining.discs), label).toEqual(sorted(truth.fog.discs));
              checked += 1;
            },
          });
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    // 每一種板塊都至少翻開過一次，推算的每一項都比對到。
    expect([...revealedTiles].sort()).toEqual(Object.keys(FOG_TILES).sort());
  });

  it('is only available where the projection has unexplored hexes', () => {
    const state = emptySeafarersGame(3, 0, 'action', 'sf-new-shores-2025');
    expect(fogRemaining(viewFor(state, SELF))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 探索期望值（spec §5.3）
// ---------------------------------------------------------------------------

describe('Fog Islands: the expected value of a hex', { timeout: GAME_TIMEOUT }, () => {
  const WEIGHTS: KindTable = { lumber: 1, brick: 0.8, wool: 0.9, grain: 1.2, ore: 1.1 };
  const NONE: Record<FogTile, number> = { sea: 0, gold: 0, fields: 0, hills: 0, mountains: 0, pasture: 0, forest: 0 };
  const CARD = 0.18;
  const PIP = 0.07;

  const deck = (tiles: Partial<Record<FogTile, number>>, discs: number[]): FogRemaining => ({
    hexes: [],
    tiles: { ...NONE, ...tiles },
    discs,
  });

  function valueOf(state: GameState, remaining: FogRemaining, hex: number = fogOf(state)[0]!): number {
    return fogHexValue(turnFor(state).model, WEIGHTS, remaining, hex);
  }

  it('adds the card and the new frontier of a land tile, weighted by its chance', () => {
    const state = emptyBoard();
    // 田 1、海 1；圓片 6（5 點）。
    const value = valueOf(state, deck({ fields: 1, sea: 1 }, [6]));
    expect(value).toBeCloseTo(0.5 * 1.2 * CARD + 0.5 * PIP * 5 * 1.2, 10);
    // 海的比例越高，陸地的兩項一起變小。
    expect(valueOf(state, deck({ fields: 1, sea: 3 }, [6]))).toBeCloseTo(value / 2, 10);
  });

  it('weights each land tile by its own resource and averages the discs', () => {
    const state = emptyBoard();
    // 田 2、林 1；圓片 6（5 點）、2（1 點）、3（2 點）。
    const value = valueOf(state, deck({ fields: 2, forest: 1 }, [6, 2, 3]));
    const weight = (2 * 1.2 + 1) / 3;
    expect(value).toBeCloseTo(weight * CARD + PIP * (8 / 3) * weight, 10);
  });

  it('is worth nothing when only sea is left', () => {
    expect(valueOf(emptyBoard(), deck({ sea: 2 }, []))).toBe(0);
    expect(valueOf(emptyBoard(), deck({}, []))).toBe(0);
  });

  it('gives no card when the bank is out of that resource', () => {
    const state = emptyBoard();
    const remaining = deck({ fields: 1, forest: 1 }, [6, 6]);
    const full = valueOf(state, remaining);
    state.bank.grain = 0;
    expect(full - valueOf(state, remaining)).toBeCloseTo(0.5 * 1.2 * CARD, 10);
    // 只剩 1 張也拿得到。
    state.bank.grain = 1;
    expect(valueOf(state, remaining)).toBeCloseTo(full, 10);
  });

  it('values gold as a card of choice, unless the whole bank is empty', () => {
    const state = emptyBoard();
    const remaining = deck({ gold: 1 }, [8]);
    const full = valueOf(state, remaining);
    expect(full).toBeCloseTo(1.2 * CARD + PIP * 5 * 1.2, 10);
    // 權重最高的資源沒了，還能挑別的。
    state.bank.grain = 0;
    expect(valueOf(state, remaining)).toBeCloseTo(full, 10);
    for (const resource of RESOURCES) state.bank[resource] = 0;
    expect(valueOf(state, remaining)).toBeCloseTo(PIP * 5 * 1.2, 10);
  });

  it('drops the frontier value when no settlement fits beside the hex', () => {
    const state = emptyBoard();
    const hex = fogOf(state)[0]!;
    const remaining = deck({ fields: 1 }, [6]);
    const open = valueOf(state, remaining, hex);
    const { model } = turnFor(state);
    // 控制組：只有一座建築時，旁邊仍有可蓋的交叉點。
    settle(state, 'p2', model.hexVertices[hex]![0]!);
    expect(valueOf(state, remaining, hex)).toBeCloseTo(open, 10);
    for (const index of [2, 4]) settle(state, 'p2', model.hexVertices[hex]![index]!);
    expect(valueOf(state, remaining, hex)).toBeCloseTo(1.2 * CARD, 10);
    // 模組封鎖的交叉點同樣不算。
    const blocked = { ...turnFor(emptyBoard()).model, siteBlocked: () => true };
    expect(fogHexValue(blocked, WEIGHTS, remaining, hex)).toBeCloseTo(1.2 * CARD, 10);
  });
});

// ---------------------------------------------------------------------------
// 探索路徑（與規則端比對）
// ---------------------------------------------------------------------------

/**
 * 以規則端的合法放置暴力搜尋：每條緊鄰空格的邊最少要放幾個 `kind`（途中不得先碰到空格），最多 `depth` 個。
 */
function rulesShortest(state: GameState, playerId: string, kind: ExploreKind, depth: number): [number, number][] {
  const found = new Map<number, number>();
  const seen = new Set<string>();
  let layer: number[][] = [[]];
  for (let step = 1; step <= depth; step++) {
    const next: number[][] = [];
    for (const placed of layer) {
      const board = cloneState(state);
      for (const edge of placed) board.board.roads[edge] = { player: playerId, ship: kind === 'ship' };
      const legal = kind === 'ship' ? legalShipEdges(board, playerId) : legalRoadEdges(board, playerId);
      for (const edge of legal) {
        if (fogHexesAtEdge(board, edge).length > 0) {
          if (!found.has(edge)) found.set(edge, step);
          continue;
        }
        const path = [...placed, edge].sort((a, b) => a - b);
        const key = path.join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        next.push(path);
      }
    }
    layer = next;
  }
  return [...found].sort((a, b) => a[0] - b[0]);
}

describe('Fog Islands: exploration paths', { timeout: GAME_TIMEOUT }, () => {
  /** 取樣狀態裡每個座位強制成行動者。 */
  function seats(setupMode: SetupMode): { state: GameState; playerId: string }[] {
    return actionStates(PROFILE, setupMode, 10, 31).flatMap((sampled) =>
      sampled.players.map((player, seat) => {
        const state = cloneState(sampled);
        state.offers = [];
        forceTurn(state, seat, 'action');
        state.windowId += 1;
        return { state, playerId: player.id };
      }),
    );
  }

  /** `explorePaths` 的邊與步數和規則端暴力搜尋相同；回傳找到的路徑長度。 */
  function expectParity(state: GameState, playerId: string, kind: ExploreKind, label: string): number[] {
    const paths = explorePaths(turnFor(state, playerId).model, kind, 3);
    const lengths = paths.map((entry) => [entry.edge, entry.path.length] as [number, number]);
    expect(lengths, `${label} ${playerId} ${kind}`).toEqual(rulesShortest(state, playerId, kind, 3));
    for (const entry of paths) expect(entry.hexes).toEqual(fogHexesAtEdge(state, entry.edge));
    return paths.map((entry) => entry.path.length);
  }

  for (const setupMode of SETUP_MODES) {
    it(`finds the same edges and path lengths as the rules in sampled games (${setupMode})`, () => {
      let ships = 0;
      for (const { state, playerId } of seats(setupMode)) {
        expectParity(state, playerId, 'road', `${setupMode} seq ${state.seq}`);
        ships += expectParity(state, playerId, 'ship', `${setupMode} seq ${state.seq}`).length;
      }
      expect(ships).toBeGreaterThan(0);
    });
  }

  it('finds the same edges as the rules on fixed boards, one to three pieces away', () => {
    for (const kind of KINDS) {
      for (const steps of [1, 2, 3]) {
        expect(expectParity(frontierBoard(kind, steps), SELF, kind, `${steps} steps`)).toContain(steps);
      }
    }
  });

  it('is accepted piece by piece and reveals on the last piece, for every sampled plan', () => {
    const boards = [...seats('fixed'), ...seats('variable')];
    for (const kind of KINDS) {
      for (const steps of [1, 2, 3]) boards.push({ state: frontierBoard(kind, steps), playerId: SELF });
    }
    const replayed = { road: 0, ship: 0, multiStep: 0 };
    for (const { state, playerId } of boards) {
      for (const level of LEVELS) {
        for (const plan of turnFor(state, playerId, level).economy.plans) {
          if (plan.kind !== FOG_EXPLORE) continue;
          const kind: ExploreKind = plan.roads.length > 0 ? 'road' : 'ship';
          const edges = kind === 'road' ? plan.roads : plan.ships!;
          replayExplore(cloneState(state), playerId, kind, edges, `${playerId} ${level} seq ${state.seq} ${kind}`);
          replayed[kind] += 1;
          if (edges.length > 1) replayed.multiStep += 1;
        }
      }
    }
    expect(replayed.road).toBeGreaterThan(0);
    expect(replayed.ship).toBeGreaterThan(0);
    expect(replayed.multiStep).toBeGreaterThan(0);
  });

  it('may end beside an opponent building, but never passes through one', () => {
    const state = frontierBoard('ship', 2);
    const { model } = turnFor(state);
    const first = explorePaths(model, 'ship', 2).find((entry) => entry.path.length === 2)!;
    const [start, end] = first.path as [number, number];
    const shared = model.topo.edges[start]!.vertices.find((vertex) => model.topo.edges[end]!.vertices.includes(vertex))!;
    const far = model.topo.edges[end]!.vertices.find((vertex) => vertex !== shared)!;
    const beyond = cloneState(state);
    settle(beyond, 'p2', far);
    expect(explorePaths(turnFor(beyond).model, 'ship', 2).map((entry) => entry.path)).toContainEqual(first.path);
    expectParity(beyond, SELF, 'ship', 'opponent at the far end');
    replayExplore(beyond, SELF, 'ship', first.path, 'opponent at the far end');
    const between = cloneState(state);
    settle(between, 'p2', shared);
    expect(explorePaths(turnFor(between).model, 'ship', 2).map((entry) => entry.path)).not.toContainEqual(first.path);
    expectParity(between, SELF, 'ship', 'opponent on the way');
  });

  it('avoids edges beside the pirate', () => {
    const state = frontierBoard('ship', 1);
    const { model } = turnFor(state);
    const first = explorePaths(model, 'ship', 1)[0]!;
    state.board.pirate = model.topo.edges[first.edge]!.hexes.find((hex) => state.board.layout.terrain[hex] === 'sea')!;
    expect(explorePaths(turnFor(state).model, 'ship', 3).map((entry) => entry.edge)).not.toContain(first.edge);
    expectParity(state, SELF, 'ship', 'pirate');
  });

  it('skips edges that already hold a piece', () => {
    for (const kind of KINDS) {
      for (const owner of [SELF, 'p2']) {
        const state = frontierBoard(kind, 1);
        const first = explorePaths(turnFor(state).model, kind, 1)[0]!;
        (kind === 'ship' ? ship : road)(state, owner, first.edge);
        expect(explorePaths(turnFor(state).model, kind, 3).map((entry) => entry.edge), `${kind} ${owner}`).not.toContain(first.edge);
        expectParity(state, SELF, kind, `${kind} occupied by ${owner}`);
      }
    }
  });

  it('starts from own ships that no longer reach a building, as the rules do', () => {
    const state = frontierBoard('ship', 3);
    const route = explorePaths(turnFor(state).model, 'ship', 3)[0]!;
    // 只放中間那艘：它接不回建築，但規則允許從它的末端繼續造。
    ship(state, SELF, route.path[1]!);
    const paths = explorePaths(turnFor(state).model, 'ship', 3);
    expect(paths.find((entry) => entry.edge === route.edge)!.path).toEqual([route.path[2]]);
    expectParity(state, SELF, 'ship', 'detached ship');
    replayExplore(state, SELF, 'ship', [route.path[2]!], 'detached ship');
  });
});

// ---------------------------------------------------------------------------
// 探索計畫
// ---------------------------------------------------------------------------

describe('Fog Islands: the exploration plan', { timeout: GAME_TIMEOUT }, () => {
  for (const kind of KINDS) {
    it(`plans up to the first edge beside the fog and reveals there (${kind})`, () => {
      const state = frontierBoard(kind, 2);
      setHand(state, SELF, {});
      const turn = turnFor(state);
      const other = kind === 'road' ? 'ships' : 'roads';
      const plan = explorePlans(state, 'standard', { [other]: 0 })[0]!;
      const edges = kind === 'road' ? plan.roads : plan.ships!;
      expect(edges).toHaveLength(2);
      const unit = kind === 'road' ? COSTS.road : SHIP_COST;
      expect(plan).toMatchObject({ kind: FOG_EXPLORE, vertex: null, nextCost: unit, immediate: false });
      expect(kind === 'road' ? plan.ships : plan.roads).toEqual([]);
      expect(plan.cost).toEqual(Object.fromEntries(Object.entries(unit).map(([resource, amount]) => [resource, amount * 2])));
      const remaining = fogRemaining(turn.view)!;
      const best = Math.max(
        ...fogHexesAtEdge(state, edges[1]!).map((hex) => fogHexValue(turn.model, turn.economy.weights, remaining, hex)),
      );
      expect(plan.value).toBeCloseTo(best, 10);
      expect(plan.score).toBeCloseTo(plan.value / (1 + plan.eta), 10);
      const { hand, yield: mine, rates, kinds } = turn.economy;
      expect(plan.eta).toBeCloseTo(etaRounds(hand, plan.cost, mine, rates, 3, kinds) + 2 * 0.35, 10);
      // 付得起時，下一步是路徑的第一個棋子。
      setHand(state, SELF, { lumber: 1, brick: 1, wool: 1 });
      expect(seafarersPlanStep(turnFor(state), plan)).toEqual({ type: kind === 'road' ? 'build.road' : 'build.ship', edge: edges[0] });
      replayExplore(state, SELF, kind, edges, `${kind} plan`);
    });
  }

  it('does not send a step the hints refuse', () => {
    for (const kind of KINDS) {
      const state = frontierBoard(kind, 1);
      setHand(state, SELF, { lumber: 1, brick: 1, wool: 1 });
      const plan = explorePlans(state, 'standard', { [kind === 'road' ? 'ships' : 'roads']: 0 })[0]!;
      const turn = turnFor(state);
      expect(seafarersPlanStep(turn, plan)).not.toBeNull();
      const hints = {
        ...turn.view.hints!,
        legalRoads: [],
        modules: { seafarers: { ...moduleHints(turn.view.hints, 'seafarers')!, legalShips: [] } },
      };
      const refused = Object.create(turn, { view: { value: { ...turn.view, hints } } }) as TurnContext;
      expect(seafarersPlanStep(refused, plan)).toBeNull();
    }
  });

  it('keeps the three best candidates', () => {
    const state = frontierBoard('ship', 1);
    setHand(state, SELF, {});
    const plans = explorePlans(state);
    expect(plans).toHaveLength(3);
    expect(plans.map((plan) => plan.score)).toEqual([...plans.map((plan) => plan.score)].sort((a, b) => b - a));
    expect(explorePlans(state, 'standard', { roads: 0 })[0]!.ships).toHaveLength(1);
  });

  it('values a path by the best hex its last piece touches', () => {
    const empty = emptyBoard();
    const { model } = turnFor(empty);
    let checked = 0;
    for (const [from, info] of topologyOf(empty).edges.entries()) {
      if (checked > 0 || !info.hexes.some((hex) => empty.board.layout.terrain[hex] === 'sea')) continue;
      const start = cloneState(empty);
      ship(start, SELF, from);
      for (const { edge, path, hexes } of explorePaths(turnFor(start).model, 'ship', 1)) {
        if (checked > 0 || path.length !== 1 || hexes.length < 2) continue;
        const ends = model.topo.edges[edge]!.vertices;
        for (const full of hexes) {
          // 在 `full` 的三個相間交叉點放對手建築（避開終點邊的兩端），這格就蓋不了聚落。
          for (const corners of alternateCorners(model, full)) {
            if (checked > 0 || corners.some((vertex) => ends.includes(vertex))) continue;
            const state = cloneState(start);
            for (const vertex of corners) settle(state, 'p2', vertex);
            setHand(state, SELF, {});
            const turn = turnFor(state);
            const remaining = fogRemaining(turn.view)!;
            const values = hexes.map((hex) => fogHexValue(turn.model, turn.economy.weights, remaining, hex));
            const plan = explorePlans(state, 'standard', { roads: 0 }).find((candidate) => candidate.ships!.at(-1) === edge);
            if (!plan || Math.max(...values) === Math.min(...values)) continue;
            expect(plan.value).toBeCloseTo(Math.max(...values), 10);
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('caps ship routes at four for standard and two for easy', () => {
    const noRoad = (state: GameState) => shortest(state, 'road') > 3;
    for (const [steps, standard, easy] of [[2, true, true], [3, true, false], [4, true, false], [5, false, false]] as const) {
      const state = frontierBoard('ship', steps, noRoad);
      const lengths = (level: BotLevel) => explorePlans(state, level).map((plan) => plan.ships!.length);
      expect(lengths('standard').includes(steps), `standard ${steps}`).toBe(standard);
      expect(lengths('easy').includes(steps), `easy ${steps}`).toBe(easy);
      expect(Math.max(0, ...lengths('standard'))).toBeLessThanOrEqual(4);
      expect(Math.max(0, ...lengths('easy'))).toBeLessThanOrEqual(2);
    }
  });

  it('caps road routes at three for both levels', () => {
    for (const [steps, planned] of [[3, true], [4, false]] as const) {
      const state = frontierBoard('road', steps);
      for (const level of LEVELS) {
        const lengths = explorePlans(state, level, { ships: 0 }).map((plan) => plan.roads.length);
        expect(lengths.includes(steps), `${level} ${steps}`).toBe(planned);
        expect(Math.max(0, ...lengths)).toBeLessThanOrEqual(3);
      }
    }
  });

  it('needs as many pieces in stock as the route', () => {
    for (const kind of KINDS) {
      const state = frontierBoard(kind, 2);
      const [stock, other] = kind === 'road' ? ['roads', 'ships'] : ['ships', 'roads'];
      expect(explorePlans(state, 'standard', { [stock!]: 2, [other!]: 0 }).length).toBeGreaterThan(0);
      expect(explorePlans(state, 'standard', { [stock!]: 1, [other!]: 0 })).toEqual([]);
      expect(explorePlans(state, 'standard', { [stock!]: 0, [other!]: 0 })).toEqual([]);
    }
  });

  it('plans nothing when only sea is left in the deck', () => {
    const state = frontierBoard('ship', 1);
    // 十個陸地板塊都翻開了：剩下的兩個空格一定是海。
    const revealed = (Object.entries(FOG_TILES) as [FogTile, number][]).flatMap(([tile, count]) =>
      tile === 'sea' ? [] : Array.from({ length: count }, () => tile),
    );
    const { discs } = fogIslandsMap(state.players.length);
    const hidden = fogOf(state);
    const entry = explorePaths(turnFor(state).model, 'ship', 1)[0]!;
    const kept = [...entry.hexes, ...hidden.filter((hex) => !entry.hexes.includes(hex))].slice(0, 2);
    hidden.filter((hex) => !kept.includes(hex)).forEach((hex, index) => {
      state.board.layout.terrain[hex] = revealed[index]!;
      state.board.layout.numbers[hex] = discs[index]!;
    });
    slotOf(state).fog!.hexes = kept;
    expect(fogRemaining(viewFor(state, SELF))!.tiles).toMatchObject({ sea: 2, gold: 0, fields: 0, forest: 0 });
    expect(explorePaths(turnFor(state).model, 'ship', 4).length).toBeGreaterThan(0);
    expect(explorePlans(state)).toEqual([]);
  });

  it('plans nothing without unexplored hexes, or in another scenario', () => {
    const state = frontierBoard('ship', 1);
    const { model, economy } = turnFor(state);
    const input = { model, level: 'standard' as const, base: economy };
    expect(fogExplorePlans(input).length).toBeGreaterThan(0);
    const other = { ...model, profile: { ...model.profile, scenario: 'new-shores' as const } };
    expect(fogExplorePlans({ ...input, model: other })).toEqual([]);
    expect(explorePlans(reveal(cloneState(state), fogOf(state)))).toEqual([]);
  });

  for (const level of LEVELS) {
    for (const kind of KINDS) {
      it(`is what the bot builds when it is the main plan (${level}, ${kind})`, () => {
        const hand = kind === 'road' ? { lumber: 1, brick: 1 } : { lumber: 1, wool: 1 };
        const state = frontierBoard(kind, 1, (candidate) => {
          setHand(candidate, SELF, hand);
          const first = turnFor(candidate, SELF, level).economy.plans[0];
          return first?.kind === FOG_EXPLORE && (kind === 'road' ? first.roads : first.ships!).length === 1;
        });
        const plan = turnFor(state, SELF, level).economy.plans[0]!;
        const edge = (kind === 'road' ? plan.roads : plan.ships!)[0]!;
        const command = createBotPolicy(level).decide(viewFor(state, SELF), contextOf(SELF))!;
        expect(command).toEqual({ type: kind === 'road' ? 'build.road' : 'build.ship', edge });
        replayExplore(state, SELF, kind, [edge], `${level} ${kind}`);
      });
    }
  }

  it('offers the next road and the next ship to Road Building, and scores ships approaching explore targets', () => {
    for (const kind of KINDS) {
      const state = frontierBoard(kind, 2);
      state.pending = { kind: 'freeRoads', actor: SELF, remaining: 2, granted: 2 };
      for (const level of LEVELS) {
        const turn = turnFor(state, SELF, level);
        const { model, economy } = turn;
        const base = { ...economy, left: { ...economy.left, [kind === 'road' ? 'ships' : 'roads']: 0 } };
        const plan = fogExplorePlans({ model, level, base })[0]!;
        const only = Object.create(turn, { economy: { value: { ...economy, plans: [plan] } } }) as TurnContext;
        const edge = (kind === 'road' ? plan.roads : plan.ships!)[0]!;
        const type = kind === 'road' ? 'build.road' : 'build.ship';
        const candidates = seafarersFreeRouteCandidates(only);
        const step = candidates.find(
          ({ item }) => item.type === type && (item as unknown as { edge: number }).edge === edge,
        )!;
        expect(step.score, `${level} ${kind}`).toBeCloseTo(100 + plan.score, 10);
        if (kind === 'ship') {
          expect(exploreTarget(plan)).toBe(plan.ships!.at(-1));
          expect(candidates.some(({ item, score }) => item.type === 'build.ship' && score > 0 && score < 100)).toBe(true);
        }
        expect(applyCommand(cloneState(state), SELF, step.item as never, seededRng(3)).ok).toBe(true);
      }
    }
  });

  it('protects active seafarers.explore ship routes from island ship moves in seafarersActions', () => {
    const empty = emptyBoard();
    const topo = topologyOf(empty);
    const coast = topo.vertices.flatMap((info, vertex) =>
      info.hexes.some((hex) => empty.board.layout.terrain[hex] !== 'sea') &&
      info.edges.some((edge) => empty.board.layout.terrain[topo.edges[edge]!.hexes[0]!] === 'sea' || empty.board.layout.terrain[topo.edges[edge]!.hexes[1] ?? -1] === 'sea')
        ? [vertex]
        : [],
    );
    let checked = 0;
    for (const start of coast) {
      if (checked > 0) break;
      const base = cloneState(empty);
      settle(base, SELF, start);
      const routes = fogExplorePlans({ model: turnFor(base).model, level: 'standard', base: turnFor(base).economy }).filter(
        (plan) => (plan.ships?.length ?? 0) >= 2,
      );
      for (const route of routes) {
        const state = cloneState(base);
        const built = route.ships!.slice(0, -1);
        for (const edge of built) ship(state, SELF, edge);
        // 已知島嶼已有跨海聚落目標，比較有探索計畫與無探索計畫時對探索路徑起點的移船保護。
        const activeTurn = turnFor(state);
        const movedActive = seafarersActions(activeTurn).filter(({ item }) => item.type === 'ship.move');
        const activePlans = activeTurn.economy.plans;
        for (const edge of built) {
          if (onExploreRoute(activeTurn.model, activePlans, edge)) {
            expect(movedActive.some(({ item }) => (item as unknown as { from: number }).from === edge)).toBe(false);
            checked += 1;
          }
        }
        const blind = Object.create(activeTurn, {
          economy: { value: { ...activeTurn.economy, plans: activePlans.filter((plan) => plan.kind !== FOG_EXPLORE) } },
        }) as TurnContext;
        for (const edge of built) expect(onExploreRoute(blind.model, blind.economy.plans, edge)).toBe(false);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('does not move a ship onto an active exploreTarget edge when fogOnMove is false', () => {
    const empty = emptyBoard();
    const topo = topologyOf(empty);
    const coast = topo.vertices.flatMap((info, vertex) =>
      info.hexes.some((hex) => empty.board.layout.terrain[hex] !== 'sea') &&
      info.edges.some((edge) => empty.board.layout.terrain[topo.edges[edge]!.hexes[0]!] === 'sea' || empty.board.layout.terrain[topo.edges[edge]!.hexes[1] ?? -1] === 'sea')
        ? [vertex]
        : [],
    );
    let checked = 0;
    for (const start of coast) {
      if (checked > 0) break;
      const base = cloneState(empty);
      settle(base, SELF, start);
      const explore1 = fogExplorePlans({ model: turnFor(base).model, level: 'standard', base: turnFor(base).economy }).find(
        (plan) => (plan.ships?.length ?? 0) === 1,
      );
      if (!explore1) continue;
      const targetEdge = exploreTarget(explore1);
      // 找另一條海邊放可移動的船（不碰迷霧格），且將對岸某格改為森林讓島嶼聚落目標正好經過 targetEdge。
      const [va, vb] = topo.edges[targetEdge]!.vertices;
      const farVertex = topo.vertices[va]!.edges.some((e) => base.board.roads[e]) ? vb : va;
      const fogSet = new Set(fogOf(base));
      const newLand = topo.vertices[farVertex]!.hexes.find(
        (h) => !fogSet.has(h) && base.board.layout.terrain[h] === 'sea',
      );
      if (newLand === undefined) continue;
      const otherShipEdge = topo.vertices[start]!.edges.find(
        (e) => e !== targetEdge && fogHexesAtEdge(base, e).length === 0 && topo.edges[e]!.hexes.some((h) => base.board.layout.terrain[h] === 'sea'),
      );
      if (otherShipEdge === undefined) continue;
      const state = cloneState(base);
      state.board.layout.terrain[newLand] = 'forest';
      state.board.layout.numbers[newLand] = 6;
      ship(state, SELF, otherShipEdge);
      const turn = turnFor(state);
      const islandPlan = turn.economy.plans.find((p) => p.kind === 'seafarers.islandSettlement' && p.ships?.[0] === targetEdge);
      const fogPlan = turn.economy.plans.find((p) => p.kind === FOG_EXPLORE && (p.ships?.length ?? 0) > 0 && exploreTarget(p) === targetEdge);
      if (!islandPlan || !fogPlan) continue;
      checked += 1;
      expect(blocksExploreTarget(turn.model, turn.economy.plans, targetEdge)).toBe(true);
      expect(seafarersActions(turn).some(({ item }) => item.type === 'ship.move' && (item as unknown as { to: number }).to === targetEdge)).toBe(false);
      // 對照：沒有探索計畫時，islandShipMoves 會把船移進 targetEdge。
      const blind = Object.create(turn, {
        economy: { value: { ...turn.economy, plans: turn.economy.plans.filter((p) => p.kind !== FOG_EXPLORE) } },
      }) as TurnContext;
      expect(seafarersActions(blind).some(({ item }) => item.type === 'ship.move' && (item as unknown as { to: number }).to === targetEdge)).toBe(true);
    }
    expect(checked).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// fog.choose
// ---------------------------------------------------------------------------

describe('Fog Islands: choosing which hex to reveal', { timeout: GAME_TIMEOUT }, () => {
  /** 一個由真實放置開出的選格 frame：自己的船停在空格旁，再造一艘同時碰到兩個空格的船。 */
  function placedFrame(): GameState {
    const empty = emptyBoard();
    for (const [edge, info] of topologyOf(empty).edges.entries()) {
      if (!info.hexes.some((hex) => empty.board.layout.terrain[hex] === 'sea')) continue;
      const state = cloneState(empty);
      ship(state, SELF, edge);
      const next = legalShipEdges(state, SELF).find((candidate) => fogHexesAtEdge(state, candidate).length > 1);
      if (next === undefined) continue;
      setHand(state, SELF, { lumber: 1, wool: 1 });
      const outcome = applyCommand(state, SELF, { type: 'build.ship', edge: next }, seededRng(1));
      expect(outcome.ok).toBe(true);
      if (outcome.ok) return outcome.state;
    }
    throw new Error('no ship placement touches two unexplored hexes');
  }

  for (const level of LEVELS) {
    it(`is answered by the strategy and accepted (${level})`, () => {
      const staged = actionStates(PROFILE, 'fixed', 1)[0]!;
      staged.offers = [];
      expect(stageFog(staged, seededRng(4))).toBe(true);
      for (const [label, state] of [['staged', staged], ['placed', placedFrame()]] as const) {
        expect(state.pending?.kind, label).toBe(FOG_FRAME);
        const actor = (state.pending as { responders: string[] }).responders[0]!;
        const instrument = createPolicyInstrument();
        const modules = instrument.wrap(botModulesOf(requireProfile(PROFILE)));
        const command = createBotPolicy(level, { modules }).decide(viewFor(state, actor), contextOf(actor))!;
        expect(command.type, label).toBe('fog.choose');
        expect(instrument.observe({ actor, command }), label).toBe('answerFrame');
        const outcome = applyCommand(state, actor, command, seededRng(7));
        expect(outcome.ok, label).toBe(true);
        if (!outcome.ok) continue;
        expect(outcome.events.find((event) => event.type === 'fog.revealed')?.params.hex, label).toBe(
          (command as unknown as { hex: number }).hex,
        );
      }
    });
  }

  const withFrame = (state: GameState, hexes: number[]): GameState => {
    state.pending = { kind: FOG_FRAME, module: 'seafarers', responders: [SELF], data: { hexes } };
    return state;
  };

  const ascending = (a: number, b: number): number[] => [a, b].sort((x, y) => x - y);

  const choose = (state: GameState): number => {
    const command = createBotPolicy('standard').decide(viewFor(state, SELF), contextOf(SELF)) as BotCommand & { hex: number };
    expect(command.type).toBe('fog.choose');
    return command.hex;
  };

  /** 每個空格旁已知陸地的格數。 */
  function landAround(state: GameState): Map<number, number> {
    const { model } = turnFor(state);
    return new Map(
      fogOf(state).map((hex) => [
        hex,
        model.topo.edges.filter((edge) => edge.hexes.includes(hex) && edge.hexes.some((other) => other !== hex && model.hexLand[other]))
          .length,
      ]),
    );
  }

  /** 翻開一格陸地：與它相鄰的空格多一格已知陸地。 */
  const oneRevealed = (): GameState => reveal(emptyBoard(), [fogOf(emptyBoard())[2]!]);

  it('takes the lower hex when nothing tells them apart', () => {
    const state = emptyBoard();
    const [a, b] = fogOf(state) as [number, number];
    expect(landAround(state).get(a)).toBe(landAround(state).get(b));
    expect(choose(withFrame(state, [b, a]))).toBe(Math.min(a, b));
  });

  it('prefers the hex with more known land around it, whichever index it has', () => {
    const empty = oneRevealed();
    const land = landAround(empty);
    let lower = 0;
    let higher = 0;
    for (const a of fogOf(empty)) {
      for (const b of fogOf(empty)) {
        if (land.get(a)! <= land.get(b)!) continue;
        expect(choose(withFrame(cloneState(empty), ascending(a, b))), `${a} over ${b}`).toBe(a);
        if (a < b) lower += 1;
        else higher += 1;
      }
    }
    expect(lower).toBeGreaterThan(0);
    expect(higher).toBeGreaterThan(0);
  });

  for (const piece of ['ship', 'road', 'settlement'] as const) {
    it(`prefers the hex its own ${piece} touches over more known land`, () => {
      const empty = oneRevealed();
      const land = landAround(empty);
      const { model } = turnFor(empty);
      let checked = 0;
      for (const own of fogOf(empty)) {
        for (const rich of fogOf(empty)) {
          if (checked > 0 || land.get(rich)! <= land.get(own)!) continue;
          // 只碰到 `own`、離 `rich` 一步以上的交叉點與它的一條邊。
          const vertex = model.hexVertices[own]!.find((candidate) =>
            [candidate, ...model.neighbors[candidate]!].every((at) => !model.topo.vertices[at]!.hexes.includes(rich)),
          );
          if (vertex === undefined) continue;
          const state = cloneState(empty);
          if (piece === 'settlement') settle(state, SELF, vertex);
          else (piece === 'ship' ? ship : road)(state, SELF, model.topo.vertices[vertex]!.edges[0]!);
          expect(choose(withFrame(state, ascending(own, rich)))).toBe(own);
          // 別人的棋子不算。
          const theirs = cloneState(empty);
          if (piece === 'settlement') settle(theirs, 'p2', vertex);
          else (piece === 'ship' ? ship : road)(theirs, 'p2', model.topo.vertices[vertex]!.edges[0]!);
          expect(choose(withFrame(theirs, ascending(own, rich)))).toBe(rich);
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(0);
    });
  }

  it('prefers a hex that still has room for a settlement over its own contacts', () => {
    const empty = emptyBoard();
    const { model } = turnFor(empty);
    let checked = 0;
    for (const full of fogOf(empty)) {
      for (const open of fogOf(empty)) {
        if (checked > 0 || full === open) continue;
        // `full` 的三個相間交叉點放建築（一個是自己的），六個交叉點都蓋不了；`open` 不與它共用交叉點。
        if (model.hexVertices[open]!.some((vertex) => model.hexVertices[full]!.includes(vertex))) continue;
        const state = cloneState(empty);
        alternateCorners(model, full)[0].forEach((vertex, index) => settle(state, index === 0 ? SELF : 'p2', vertex));
        const room = model.hexVertices[open]!.some(
          (vertex) => !state.board.buildings[vertex] && model.neighbors[vertex]!.every((next) => !state.board.buildings[next]),
        );
        if (!room) continue;
        expect(choose(withFrame(state, ascending(full, open)))).toBe(open);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('prefers the higher value even when the deck is nearly spent and its own pieces touch the other hex', () => {
    const empty = emptyBoard();
    const { model } = turnFor(empty);
    const map = fogIslandsMap(3);
    let checked = 0;
    for (const full of fogOf(empty)) {
      for (const open of fogOf(empty)) {
        if (checked > 0 || full === open) continue;
        if (model.hexVertices[open]!.some((vertex) => model.hexVertices[full]!.includes(vertex))) continue;
        // 只留 `full`、`open` 與另一格沒翻開，把其他格翻成讓牌庫剩兩格海與一格牧場、圓片剩 12。
        const state = cloneState(empty);
        const third = fogOf(state).find((hex) => hex !== full && hex !== open)!;
        const revealed = fogOf(state).filter((hex) => hex !== full && hex !== open && hex !== third);
        const left: Record<string, number> = { ...FOG_TILES, sea: FOG_TILES.sea - 2, pasture: FOG_TILES.pasture - 1 };
        const tiles = Object.entries(left).flatMap(([tile, count]) => Array.from({ length: count }, () => tile as FogTile));
        expect(tiles).toHaveLength(revealed.length);
        const discs = map.discs.slice();
        discs.splice(discs.indexOf(12), 1);
        revealed.forEach((hex, index) => {
          state.board.layout.terrain[hex] = tiles[index]!;
          if (tiles[index] !== 'sea') state.board.layout.numbers[hex] = discs.shift()!;
        });
        slotOf(state).fog!.hexes = [full, open, third];
        // 自己的建築碰到 `full` 三個交叉點（也讓它旁邊蓋不了聚落），`open` 一個都沒碰到。
        for (const vertex of alternateCorners(model, full)[0]) settle(state, SELF, vertex);
        const room = model.hexVertices[open]!.some(
          (vertex) => !state.board.buildings[vertex] && model.neighbors[vertex]!.every((next) => !state.board.buildings[next]),
        );
        if (!room) continue;
        const turn = turnFor(state);
        const remaining = fogRemaining(turn.view)!;
        expect(remaining.tiles).toMatchObject({ sea: 2, pasture: 1 });
        expect(remaining.discs).toEqual([12]);
        const [low, high] = [full, open].map((hex) => fogHexValue(turn.model, turn.economy.weights, remaining, hex));
        expect(high!).toBeGreaterThan(low!);
        expect(high! - low!).toBeLessThan(0.03);
        expect(choose(withFrame(state, ascending(full, open)))).toBe(open);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('waits when another player is first to answer', () => {
    const state = emptyBoard();
    const hexes = fogOf(state).slice(0, 2);
    const frame = { kind: FOG_FRAME, module: 'seafarers', responders: ['p2', SELF], data: { hexes } };
    state.pending = frame;
    expect(seafarersAnswerFrame(turnFor(state), frame)).toBeNull();
  });
});
