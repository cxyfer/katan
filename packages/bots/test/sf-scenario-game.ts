/**
 * Seafarers 開放劇本的 B-GAME 與 B-POLICY-SEA 共用走法（劇本 bot spec §7.1）；各劇本的測試檔提供 profile 與
 * 自己的斷言。
 *
 * - 範圍：profile 的每個人數 × 每個 setup mode；座位 `mixedLevels`；種子 `seedsFor`（CI 1 個，
 *   `BOTS_SEEDS=10` 時 5 個）。
 * - Q1：有勝者、結束原因屬於該劇本合法的終局；0 拒絕；沒有殘留 pending；資源守恆；道路與船不超過配件數；
 *   0 次「策略閒置、但保底有動作」；每視窗每座位不超過上限；非行動者只送 `responseCommands`。
 * - 要計數策略作答的劇本傳 `countStrategy`：模組經 `policy-instrument.ts` 包裝（不改變決策與亂數消耗），每局的
 *   累計放在 `ScenarioGame.strategy`。
 * - B-POLICY-SEA（比照 `sf-sea.test.ts` 與 `sf-game.test.ts`）：每 5 步取樣一次，`sea.ts` 算出的船位、道路位置
 *   與移船目標等於 hints，含船的路線長度等於規則端的 `longestRouteLength`。劇本有自己的船路計畫時傳
 *   `sampleProblems`，在同樣的取樣點另外核對（例如計畫的下一步在 hints 裡）；取樣點上太少出現的指令用
 *   `stepProblems`，每一步都核對。`sea.ts` 沒有那個劇本的規則時（海盜巢穴的船線）傳 `seaModel: false`，
 *   取樣點只跑 `sampleProblems`。
 * - 單局成本高的劇本（海盜巢穴的 hint 每次數毫秒）傳 `perSeed`，每個人數 × setup mode × 種子各一個 `it`。
 * - 劇本自己的 Q2 計數以 `kits` 傳入只有 `mechanics` 的 kit。
 */

import { expect, it } from 'vitest';
import {
  actionHints,
  longestRouteLength,
  projectGame,
  requireProfile,
  type GameState,
  type SetupMode,
} from '@katan/rules';
import { forceTurn } from '../../rules/test/helpers.ts';
import { boardModel, routeLength } from '../src/board.ts';
import { botCommandLimit, createBotPolicy } from '../src/index.ts';
import { botModulesOf } from '../src/modules/registry.ts';
import { moduleHints } from '../src/modules/view.ts';
import { roadEdgesFrom, shipEdgesFrom, shipsLeft } from '../src/sea.ts';
import {
  allowedResponseCommands,
  BOT_WINDOW_COMMAND_LIMIT,
  botSeats,
  cloneState,
  GAME_TIMEOUT,
  mixedLevels,
  responseCommandDrift,
  runBotGame,
  seedsFor,
  type RunResult,
  type StepInfo,
} from './harness.ts';
import { seafarersKit } from './modules/seafarers.ts';
import type { ModuleTestKit } from './modules/types.ts';
import { createPolicyInstrument, type CommandTally } from './policy-instrument.ts';

const KITS = [seafarersKit];

export interface ScenarioGame {
  readonly players: number;
  readonly setupMode: SetupMode;
  readonly seed: number;
  readonly run: RunResult;
  /** 依指令型別的策略作答累計；沒有傳 `countStrategy` 時省略。 */
  readonly strategy?: Readonly<Record<string, Readonly<CommandTally>>>;
}

/** `sea.ts` 與 hints／rules 不一致的描述；`seat` 強制成行動者，hints 才會給他。 */
function seaMismatches(state: GameState, seat: number): string[] {
  const forced = cloneState(state);
  forced.result = null;
  forceTurn(forced, seat, 'action');
  forced.windowId += 1;
  const playerId = forced.players[seat]!.id;
  const view = projectGame(forced, playerId, { hints: actionHints(forced, playerId) });
  const hints = moduleHints(view.hints, 'seafarers');
  if (!hints) return [`${playerId}: missing seafarers hints`];
  const model = boardModel(view, playerId);
  const problems: string[] = [];
  const same = (name: string, actual: readonly number[], expected: readonly number[]): void => {
    const sorted = (edges: readonly number[]) => JSON.stringify([...edges].sort((a, b) => a - b));
    if (sorted(actual) !== sorted(expected)) problems.push(`${playerId}: ${name} mismatch`);
  };
  // `legalShips` 扣了船的存量，模型不扣：沒有存量時 hints 要是空的。
  same('ship edges', shipsLeft(model) > 0 ? shipEdgesFrom(view, playerId) : [], hints.legalShips);
  same('road edges', roadEdgesFrom(view, playerId), view.hints!.legalRoads);
  for (const movable of hints.movableShips) {
    same(`movable ship ${movable.edge}`, shipEdgesFrom(view, playerId, { moving: movable.edge }), movable.targets);
  }
  const length = routeLength(model, playerId);
  const expected = longestRouteLength(forced, playerId, true);
  if (length !== expected) problems.push(`${playerId}: route length ${length} != ${expected}`);
  return problems;
}

/**
 * 登記 B-GAME 的 `it`（每個人數 × setup mode 一個；`perSeed` 時再乘上種子）。跑完的局依序放進回傳的陣列，供之後的 `it` 計數。
 * `causes` 是這個劇本合法的結束原因；`undefined` 代表達到目標分（規則端不寫 `cause`）。
 */
export function scenarioBGame(
  profileId: string,
  causes: readonly (string | undefined)[],
  {
    countStrategy = false,
    kits = [],
    sampleProblems,
    stepProblems,
    seaModel = true,
    perSeed = false,
  }: {
    readonly countStrategy?: boolean;
    readonly kits?: readonly ModuleTestKit[];
    /** 取樣點上的額外核對；回傳不一致的描述。 */
    readonly sampleProblems?: (state: GameState) => readonly string[];
    /** 每一步之後的額外核對；回傳不一致的描述。 */
    readonly stepProblems?: (state: GameState, step: StepInfo) => readonly string[];
    /** `sea.ts` 的船位、道路位置與路線長度要不要和 hints 比對。 */
    readonly seaModel?: boolean;
    /** 每個種子各一個 `it`。 */
    readonly perSeed?: boolean;
  } = {},
): ScenarioGame[] {
  const profile = requireProfile(profileId);
  const seeds = seedsFor(profile);
  const games: ScenarioGame[] = [];

  const batches = perSeed ? seeds.map((seed) => [seed]) : [seeds];
  const cases = profile.playerCounts.flatMap((players) =>
    profile.setupModes.flatMap((setupMode) => batches.map((batch) => ({ players, setupMode, batch }))),
  );
  for (const { players, setupMode, batch } of cases) {
    const which = perSeed ? `seed ${batch[0]}` : `${seeds.length} seeds`;
    it(
      `finishes with a winner and satisfies Q1 (${profileId}, ${players} players, ${setupMode}, ${which})`,
      () => {
        const limit = botCommandLimit(profile, BOT_WINDOW_COMMAND_LIMIT);
        const responseCommands = allowedResponseCommands(profile, KITS);
        expect(responseCommandDrift(profile, KITS)).toEqual([]);

        for (const seed of batch) {
          const label = `${profileId} ${players}p ${setupMode} seed ${seed}`;
          const violations: string[] = [];
          const seaProblems: string[] = [];
          let samples = 0;
          let step = 0;
          const instrument = countStrategy ? createPolicyInstrument() : null;
          const modules = instrument?.wrap(botModulesOf(profile));
          const run = runBotGame({
            seats: botSeats(mixedLevels(players, seed), (level) => createBotPolicy(level, modules ? { modules } : {})),
            seed,
            profileId,
            setupMode,
            kits: [...KITS, ...kits],
            onDecision: (state, decision) => {
              instrument?.observe(decision);
              const { actor, command } = decision;
              if (actor === state.players[state.turn.seat]!.id) return;
              const where = `seq ${state.seq} ${actor} ${command.type}`;
              if (!responseCommands.has(command.type)) violations.push(`non-actor: ${where}`);
              if (command.type === 'build.road' && state.pending?.kind !== 'freeRoads') {
                violations.push(`non-actor road: ${where}`);
              }
            },
            onStep: (info) => {
              const { after } = info;
              for (const problem of stepProblems?.(after, info) ?? []) seaProblems.push(`seq ${after.seq} ${problem}`);
              if (step++ % 5 !== 0) return;
              samples += 1;
              const sea = seaModel ? seaMismatches(after, after.turn.seat) : [];
              for (const problem of [...sea, ...(sampleProblems?.(after) ?? [])]) {
                seaProblems.push(`seq ${after.seq} ${problem}`);
              }
            },
          });
          games.push({ players, setupMode, seed, run, ...(instrument ? { strategy: instrument.tally() } : {}) });

          expect(run.failure, `${label}: ${JSON.stringify(run.failure)}`).toBeNull();
          expect(run.stuck, `${label}: both policy and fallback idle at seq ${run.state.seq}`).toBeNull();
          expect(run.watchdog, `${label}: watchdog tripped after ${run.watchdog?.rolls} rolls`).toBeNull();
          expect(run.idleFallbacks, `${label}: policy idled while fallback acted`).toEqual([]);
          expect(run.state.result?.reason, `${label}: no victory after ${run.steps} steps`).toBe('victory');
          expect(run.state.result?.playerId, `${label}: winner`).toBeTruthy();
          expect(causes, `${label}: end cause`).toContain(run.state.result?.cause);
          expect(run.state.pending, `${label}: unresolved pending`).toBeNull();
          expect(run.conservation, `${label}: conservation failed`).toEqual([]);
          expect(run.maxWindowCommands, `${label}: commands in one window`).toBeLessThanOrEqual(limit);
          expect(violations, `${label}: contract violations`).toEqual([]);
          expect(seaProblems, `${label}: sea model mismatch`).toEqual([]);
          expect(samples, `${label}: B-POLICY-SEA samples`).toBeGreaterThan(0);
          for (const player of run.state.players) {
            const pieces = run.state.board.roads.filter((road) => road?.player === player.id);
            expect(pieces.filter((road) => !road!.ship).length, `${label}: ${player.id} roads`).toBeLessThanOrEqual(
              profile.pieces.roads,
            );
            expect(pieces.filter((road) => road!.ship).length, `${label}: ${player.id} ships`).toBeLessThanOrEqual(
              profile.pieces.ships,
            );
          }
        }
      },
      GAME_TIMEOUT,
    );
  }
  return games;
}

declare const console: { table(data: unknown): void; log(...args: unknown[]): void };

/** 島嶼獎勵劇本的 Q2 計數（spec §7.2）：有人拿到加分的局數，以及各難度付費造船的次數。 */
export interface IslandCounts {
  readonly games: number;
  readonly bonusGames: number;
  readonly standardPaidShips: number;
  readonly easyPaidShips: number;
}

export function islandCounts(profileId: string, games: readonly ScenarioGame[]): IslandCounts {
  const of = (game: ScenarioGame, key: string): number => game.run.mechanics[`seafarers.${key}`] ?? 0;
  console.table(
    games.map((game) => ({
      game: `${profileId} ${game.players}p ${game.setupMode} s${game.seed}`,
      steps: game.run.steps,
      stagnant: game.run.longestStagnation,
      islandBonuses: of(game, 'islandBonuses'),
      stdPaid: of(game, 'standardPaidShips'),
      easyPaid: of(game, 'easyPaidShips'),
    })),
  );
  const counts: IslandCounts = {
    games: games.length,
    bonusGames: games.filter((game) => of(game, 'islandBonuses') > 0).length,
    standardPaidShips: games.reduce((sum, game) => sum + of(game, 'standardPaidShips'), 0),
    easyPaidShips: games.reduce((sum, game) => sum + of(game, 'easyPaidShips'), 0),
  };
  console.log(`Q2 ${profileId}: ${JSON.stringify(counts)}`);
  return counts;
}

/** profile 的發版局數：每個人數 × setup mode × 種子。 */
export function scenarioGameCount(profileId: string): number {
  const profile = requireProfile(profileId);
  return profile.playerCounts.length * profile.setupModes.length * seedsFor(profile).length;
}
