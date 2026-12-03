/**
 * 海盜巢穴的戰船、進攻門檻與整局（劇本 bot spec §5.6、§7，切片 SB7b）。船線與劇本 frame 見
 * `sf-pirate-line.test.ts`，模型 parity 見 `sf-pirate-line-parity.test.ts`。
 *
 * - B-GAME：見 `sf-scenario-game.ts`，每個人數、每個種子各一個 `it`（這個劇本的 hint 每次數毫秒）；結束原因只能是
 *   `fortressRecaptured`。每一步另以規則端狀態核對：有當場致勝的建造就一定送出；戰船不到門檻時，策略不讓船線接上
 *   堡壘（保底除外）；騎士牌只以 `hex: null` 打出並改裝一艘；bot 算的船線戰船數與規則端相同。B-POLICY-SEA：船線
 *   計畫的下一步、移船與免費路線的候選依指令類型都在 hints 裡。
 * - Q2（profile 合計，只在 `BOTS_SEEDS=10`、即 5 個劇本種子時斷言；其他時候只印計數）：`fortress.attacked` 中
 *   `warships ≥ 3` 的比例 ≥ 70%（SB-D10），攻擊次數只報告；easy 與 standard 座位各自至少以 `hex: null` 改裝一艘。
 * - B-POLICY 決定性：4 人、種子 1 重播兩次，指令序列逐一相同。
 * - I9：打騎士、進攻門檻的公式與三個放置入口、戰船計畫、致勝步。指令都要被 `applyCommand` 接受。
 * - 看門狗的進度量（`seafarersKit.progress`）：移除的 lair 數加上改裝戰船的次數。
 *
 * 涵蓋 profile：'sf-pirate-islands-2025'。
 */

import { describe, expect, it } from 'vitest';
import {
  actionHints,
  applyCommand,
  COSTS,
  requireProfile,
  seededRng,
  topologyOf,
  type DevCardType,
  type GameState,
} from '@katan/rules';
import { lineContext, lineShip, pirateIslandsView } from '../../rules/src/modules/seafarers/pirateIslands.ts';
import { lineWarships } from '../../rules/src/modules/seafarers/pirateWarships.ts';
import { movableShips } from '../../rules/src/modules/seafarers/ships.ts';
import { setHand } from '../../rules/test/helpers.ts';
import { settle } from '../../rules/test/seafarers-helpers.ts';
import { turnContext } from '../src/heuristic.ts';
import { createBotPolicy } from '../src/index.ts';
import { botSeed } from '../src/seed.ts';
import type { Scored, TurnContext } from '../src/modules/types.ts';
import { moduleHints } from '../src/modules/view.ts';
import { seafarersActions, seafarersFreeRouteCandidates, seafarersPhase } from '../src/modules/seafarers/actions.ts';
import { seafarersPreroll } from '../src/modules/seafarers/bandit.ts';
import { seafarersPlanStep } from '../src/modules/seafarers/plan.ts';
import {
  lineRemaining,
  PIRATE_LINE,
  PIRATE_WARSHIP,
  W_EASY,
  W_STD,
  WARSHIP_VALUE,
  warshipOutlook,
} from '../src/modules/seafarers/scenarios/pirateIslands.ts';
import type { Plan } from '../src/economy.ts';
import type { BotCommand, BotLevel } from '../src/types.ts';
import {
  botSeats,
  cloneState,
  createWatchdog,
  GAME_TIMEOUT,
  hideDifferently,
  mixedLevels,
  newBotGame,
  runBotGame,
  SCENARIO_RELEASE_SEED_COUNT,
  seedsFor,
  viewFor,
  type StepInfo,
} from './harness.ts';
import { seafarersKit } from './modules/seafarers.ts';
import type { ModuleTestKit } from './modules/types.ts';
import {
  approachBoard,
  arm,
  buildShip,
  extend,
  modelFor,
  newWindow,
  PROFILE,
  placements,
  rulesThreshold,
  sailTo,
  started,
} from './sf-pirate-line-states.ts';
import { scenarioBGame, scenarioGameCount, type ScenarioGame } from './sf-scenario-game.ts';
import { contextOf, decideAndApply } from './sf-scenario-states.ts';

const LEVELS: readonly BotLevel[] = ['standard', 'easy'];
const WANTED: Readonly<Record<string, number>> = { standard: W_STD, easy: W_EASY };
const KNIGHT = { type: 'dev.playKnight', hex: null } as const;
/** Q2（SB-D10）：進攻時至少 3 艘戰船的比例。 */
const STRONG_ATTACK = 3;
const STRONG_RATIO = 0.7;

declare const console: { table(data: unknown): void; log(...args: unknown[]): void };

const turnOf = (state: GameState, id: string, level: BotLevel = 'standard'): TurnContext =>
  turnContext(viewFor(state, id), contextOf(id), level);
const linePlans = (turn: TurnContext): Plan[] => turn.economy.plans.filter((plan) => plan.kind === PIRATE_LINE);
const warshipPlans = (turn: TurnContext): Plan[] => turn.economy.plans.filter((plan) => plan.kind === PIRATE_WARSHIP);
const shipEdgesIn = (candidates: readonly Scored<BotCommand>[]): number[] =>
  candidates.flatMap(({ item }) => (item.type === 'build.ship' ? [(item as unknown as { edge: number }).edge] : []));
const movesIn = (candidates: readonly Scored<BotCommand>[]): { from: number; to: number }[] =>
  candidates.flatMap(({ item }) => (item.type === 'ship.move' ? [item as unknown as { from: number; to: number }] : []));
const knightsIn = (candidates: readonly Scored<BotCommand>[]): BotCommand[] =>
  candidates.map(({ item }) => item).filter((item) => item.type === 'dev.playKnight');
const player = (state: GameState, id: string) => state.players.find((candidate) => candidate.id === id)!;
const fortressOf = (state: GameState, id: string) =>
  pirateIslandsView(state)!.fortresses.find((entry) => entry.player === id)!;

/** `id` 的決定，並要求規則端接受。 */
function decide(state: GameState, id: string, level: BotLevel): BotCommand {
  const command = decideAndApply(cloneState(state), createBotPolicy(level), id, `${level} ${id}`);
  expect(command, `${level} ${id}`).not.toBeNull();
  return command!;
}

const applied = (state: GameState, id: string, command: BotCommand): GameState => {
  const outcome = applyCommand(state, id, command, seededRng(1));
  if (!outcome.ok) throw new Error(`rejected ${JSON.stringify(command)}: ${outcome.error.code}`);
  return outcome.state;
};

/** 給 `id` 手上 `held` 張可打的騎士，並記他打過 `played` 張。 */
function knights(state: GameState, id: string, held: number, played = 0): GameState {
  Object.assign(player(state, id), { devCards: Array<DevCardType>(held).fill('knight'), newDevCards: [], playedKnights: played });
  return state;
}

// ---------------------------------------------------------------------------
// B-GAME、B-POLICY-SEA、Q2
// ---------------------------------------------------------------------------

/** 進攻、改裝戰船的次數（改裝只認策略送出的 `dev.playKnight { hex: null }`）。 */
const pirateKit: ModuleTestKit = {
  id: 'pi',
  mechanics: () => {
    const counts = { attacks: 0, strong: 0, won: 0, standardKnights: 0, easyKnights: 0, gifts: 0 };
    return {
      observe({ level, command, source, events }) {
        for (const event of events) {
          if (event.type === 'pirate.gifted') counts.gifts += 1;
          if (event.type !== 'fortress.attacked') continue;
          counts.attacks += 1;
          if ((event.params.warships as number) >= STRONG_ATTACK) counts.strong += 1;
          if (event.params.result === 'won') counts.won += 1;
        }
        if (command.type !== 'dev.playKnight' || command.hex !== null || source !== 'policy') return;
        if (!events.some((event) => event.type === 'warship.converted')) return;
        if (level === 'standard') counts.standardKnights += 1;
        if (level === 'easy') counts.easyKnights += 1;
      },
      snapshot: () => counts,
    };
  },
};

/** 行動者此刻付得起、規則端試套用後當場獲勝的建造（海盜巢穴只有城市與聚落能一步加分）。 */
function winningBuilds(state: GameState): BotCommand[] {
  const actor = state.players[state.turn.seat]!.id;
  if (state.turn.phase !== 'action' || state.pending) return [];
  const hints = actionHints(state, actor);
  const commands = [
    ...hints.legalCities.map((vertex) => ({ type: 'build.city', vertex })),
    ...hints.legalSettlements.map((vertex) => ({ type: 'build.settlement', vertex })),
  ] as BotCommand[];
  return commands.filter((command) => {
    const outcome = applyCommand(state, actor, command, seededRng(1));
    return outcome.ok && outcome.state.result?.playerId === actor;
  });
}

const connected = (state: GameState, id: string): boolean => lineContext(state, id)!.next === 'done';

/** 行動者此刻的計畫下一步與候選，依指令類型核對 hints；船線計畫的下一艘另核對規則端是延伸。 */
function seaProblems(state: GameState, level: BotLevel, checked: Record<string, number>): string[] {
  if (state.result) return [];
  const pending = state.pending;
  const id = pending?.kind === 'freeRoads' ? pending.actor : state.players[state.turn.seat]!.id;
  if (state.turn.phase !== 'action' || (pending && pending.kind !== 'freeRoads')) return [];
  const turn = turnOf(state, id, level);
  const hints = moduleHints(turn.view.hints, 'seafarers')!;
  const problems: string[] = [];
  const counted = warshipOutlook(turn.model, level)!.lineWarships;
  if (counted !== lineWarships(state, id)) problems.push(`${id}: ${counted} line warships, rules ${lineWarships(state, id)}`);
  const commands: BotCommand[] = [
    ...seafarersFreeRouteCandidates(turn).map((candidate) => candidate.item),
    ...(pending ? [] : seafarersActions(turn).map((candidate) => candidate.item)),
  ];
  // 行動階段有船線計畫時，它的下一步一定做得了（`legalShips`、`legalSettlements`）。
  for (const plan of pending ? [] : linePlans(turn)) {
    const step = seafarersPlanStep(turn, plan);
    if (!step) {
      problems.push(`${id}: plan without a legal step ${JSON.stringify(plan)}`);
      continue;
    }
    commands.push(step);
    const first = plan.ships?.[0];
    if (first !== undefined && lineShip(state, id, first).kind !== 'line') problems.push(`${id}: ship ${first} leaves the line`);
  }
  for (const command of commands) {
    const { edge, from, to } = command as unknown as { edge: number; from: number; to: number };
    let legal = true;
    if (command.type === 'build.ship') legal = hints.legalShips.includes(edge);
    else if (command.type === 'ship.move') {
      legal = hints.movableShips.some((entry) => entry.edge === from && entry.targets.includes(to));
    } else continue;
    checked[command.type] = (checked[command.type] ?? 0) + 1;
    if (!legal) problems.push(`${id}: illegal ${JSON.stringify(command)}`);
  }
  return problems;
}

/** 逐步核對的計數：確認各項核對沒有空轉。 */
const seen = { winnable: 0, connections: 0, held: 0, checked: {} as Record<string, number> };

function stepProblems(after: GameState, step: StepInfo): string[] {
  const { before, actor, level, command, source, events } = step;
  const problems: string[] = [];
  if (winningBuilds(before).length > 0) {
    seen.winnable += 1;
    if (after.result?.playerId !== actor) problems.push(`${actor} sent ${command.type} instead of a winning build`);
  }
  if (command.type === 'dev.playKnight') {
    if (command.hex !== null || !events.some((event) => event.type === 'warship.converted')) {
      problems.push(`${actor} played a knight without converting a ship`);
    }
  }
  const short = lineWarships(before, actor) < rulesThreshold(before, actor, WANTED[level]!);
  if (short && !connected(before, actor)) {
    seen.held += 1;
    if (connected(after, actor) && source === 'policy') {
      // Road Building 裡沒有任何策略候選時由保底放船，保底不受門檻限制。
      const duty =
        before.pending?.kind === 'freeRoads' && seafarersFreeRouteCandidates(turnOf(before, actor, level)).length === 0;
      if (!duty) problems.push(`${actor} reached the fortress short of warships with ${JSON.stringify(command)}`);
    }
  }
  if (connected(after, actor) && !connected(before, actor)) seen.connections += 1;
  return [...problems, ...seaProblems(after, level, seen.checked)];
}

describe('Pirate Islands B-GAME', () => {
  const games = scenarioBGame(PROFILE, ['fortressRecaptured'], {
    countStrategy: true,
    kits: [pirateKit],
    stepProblems,
    seaModel: false,
    perSeed: true,
  });
  const release = seedsFor(requireProfile(PROFILE)).length === SCENARIO_RELEASE_SEED_COUNT;
  const of = (game: ScenarioGame, key: string): number => game.run.mechanics[`pi.${key}`] ?? 0;
  const counts = () => {
    const sum = (key: string) => games.reduce((total, game) => total + of(game, key), 0);
    return {
      games: games.length,
      attacks: sum('attacks'),
      strong: sum('strong'),
      won: sum('won'),
      standardKnights: sum('standardKnights'),
      easyKnights: sum('easyKnights'),
      gifts: sum('gifts'),
    };
  };

  it('prints the Q2 counts and checked something at every guard', () => {
    expect(games).toHaveLength(scenarioGameCount(PROFILE));
    console.table(
      games.map((game) => ({
        game: `${PROFILE} ${game.players}p s${game.seed}`,
        steps: game.run.steps,
        stagnant: game.run.longestStagnation,
        attacks: of(game, 'attacks'),
        strong: of(game, 'strong'),
        stdKnights: of(game, 'standardKnights'),
        easyKnights: of(game, 'easyKnights'),
      })),
    );
    console.log(`Q2 ${PROFILE}: ${JSON.stringify(counts())}`);
    console.log(`guards ${PROFILE}: ${JSON.stringify(seen)}`);
    const total = counts();
    // 每一局都由某位玩家收復堡壘結束，收復要打贏 3 次。
    expect(total.won).toBeGreaterThanOrEqual(3 * total.games);
    expect(seen.connections).toBeGreaterThanOrEqual(total.games);
    expect(seen.held).toBeGreaterThan(0);
    expect(seen.checked['build.ship']).toBeGreaterThan(0);
    // 發版樣本夠大，致勝建造的核對一定要真的走過，不能空轉。
    if (release) expect(seen.winnable).toBeGreaterThan(0);
    for (const game of games) {
      const steals = game.strategy!['seven.steal'];
      expect(steals?.strategy ?? 0).toBe(steals?.total ?? 0);
    }
  });

  it.skipIf(!release)('meets the Q2 thresholds across the profile', () => {
    const total = counts();
    expect(total.games).toBe(scenarioGameCount(PROFILE));
    expect(total.strong / total.attacks, `strong attacks ${total.strong}/${total.attacks}`).toBeGreaterThanOrEqual(
      STRONG_RATIO,
    );
    expect(total.standardKnights, 'standard warships').toBeGreaterThan(0);
    expect(total.easyKnights, 'easy warships').toBeGreaterThan(0);
  });
});

describe('Pirate Islands B-POLICY', () => {
  it(
    'replays the same commands (4 players, seed 1)',
    () => {
      const play = () => {
        const commands: string[] = [];
        const run = runBotGame({
          seats: botSeats(mixedLevels(4, 1), (level) => createBotPolicy(level)),
          seed: 1,
          profileId: PROFILE,
          onDecision: (_state, { actor, command }) => void commands.push(`${actor} ${JSON.stringify(command)}`),
        });
        expect(run.state.result?.cause).toBe('fortressRecaptured');
        return commands;
      };
      const first = play();
      expect(first.length).toBeGreaterThan(100);
      expect(play()).toEqual(first);
    },
    GAME_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------
// I9：打騎士
// ---------------------------------------------------------------------------

describe('converting ships with knights', { timeout: GAME_TIMEOUT }, () => {
  /** p1 打過 2 張、手上 1 張騎士，船線上是預置的那一艘一般船。 */
  function board(phase: 'preroll' | 'action'): GameState {
    const state = knights(started(4), 'p1', 1, 2);
    newWindow(state, 'p1');
    state.turn.phase = phase;
    setHand(state, 'p1', {});
    return state;
  }

  for (const phase of ['preroll', 'action'] as const) {
    it(`plays the knight without a hex in the ${phase} phase`, () => {
      const state = board(phase);
      for (const level of LEVELS) {
        const hook = phase === 'preroll' ? seafarersPreroll : seafarersActions;
        expect(knightsIn(hook(turnOf(state, 'p1', level))), level).toEqual([KNIGHT]);
        const command = decide(state, 'p1', level);
        expect(command, level).toEqual(KNIGHT);
        expect(lineWarships(applied(state, 'p1', command), 'p1'), level).toBe(1);
      }
    });

    it(`keeps the knight with no ship left to convert in the ${phase} phase`, () => {
      const state = arm(board(phase), 'p1');
      // 控制組：規則端拒絕這張牌。
      expect(applyCommand(cloneState(state), 'p1', KNIGHT, seededRng(1)).ok).toBe(false);
      for (const level of LEVELS) {
        const hook = phase === 'preroll' ? seafarersPreroll : seafarersActions;
        expect(knightsIn(hook(turnOf(state, 'p1', level))), level).toEqual([]);
        expect(decide(state, 'p1', level).type, level).not.toBe('dev.playKnight');
      }
    });
  }

  it('keeps the knight once every fortress is recaptured and the pirate is gone', () => {
    for (const phase of ['preroll', 'action'] as const) {
      const state = board(phase);
      // 控制組：還有 lair 時照打。
      for (const level of LEVELS) {
        const hook = phase === 'preroll' ? seafarersPreroll : seafarersActions;
        expect(knightsIn(hook(turnOf(state, 'p1', level))), level).toEqual([KNIGHT]);
      }
      for (const entry of pirateIslandsView(state)!.fortresses) entry.lairs = 0;
      state.board.pirate = null;
      for (const level of LEVELS) {
        const hook = phase === 'preroll' ? seafarersPreroll : seafarersActions;
        expect(knightsIn(hook(turnOf(state, 'p1', level))), level).toEqual([]);
        expect(decide(state, 'p1', level).type, level).not.toBe('dev.playKnight');
      }
    }
  });

  it('does not play a knight bought this turn, nor a second one', () => {
    const fresh = board('action');
    Object.assign(player(fresh, 'p1'), { devCards: [], newDevCards: ['knight'] });
    const used = board('action');
    used.turn.devCardPlayed = true;
    for (const state of [fresh, used]) {
      for (const level of LEVELS) {
        expect(knightsIn(seafarersActions(turnOf(state, 'p1', level))), level).toEqual([]);
        expect(knightsIn(seafarersPreroll(turnOf(state, 'p1', level))), level).toEqual([]);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// I9：進攻門檻
// ---------------------------------------------------------------------------

describe('the warship threshold', { timeout: GAME_TIMEOUT }, () => {
  interface Setup {
    readonly players?: 3 | 4;
    /** p1 船線的船數（開局 1 艘）。 */
    readonly ships?: number;
    readonly warships?: number;
    readonly hand?: readonly DevCardType[];
    readonly bought?: readonly DevCardType[];
    /** 各座位打過的騎士數。 */
    readonly played?: readonly number[];
    /** 牌堆張數。 */
    readonly deck?: number;
  }

  function board({ players = 4, ships = 1, warships = 0, hand = [], bought = [], played = [], deck = 25 }: Setup): GameState {
    const state = arm(extend(started(players), 'p1', ships - 1), 'p1', warships);
    Object.assign(player(state, 'p1'), { devCards: [...hand], newDevCards: [...bought] });
    state.players.forEach((entry, seat) => (entry.playedKnights = played[seat] ?? 0));
    state.devDeck = Array<DevCardType>(deck).fill('monopoly');
    return state;
  }

  const cases: readonly (readonly [string, Setup, { deckKnights: number; standard: number; easy: number }])[] = [
    ['a full deck: the wanted number of each level', {}, { deckKnights: 19, standard: 4, easy: 3 }],
    ['never less than two', { deck: 0 }, { deckKnights: 0, standard: 2, easy: 2 }],
    ['counts the warships on the line', { ships: 5, warships: 3, deck: 0 }, { deckKnights: 0, standard: 3, easy: 3 }],
    [
      'counts the knights in hand, the one bought this turn included, and no other card',
      { warships: 1, hand: ['knight', 'monopoly'], bought: ['knight', 'roadBuilding'], deck: 0 },
      { deckKnights: 0, standard: 3, easy: 3 },
    ],
    ['takes no more knights from the deck than it holds', { ships: 3, warships: 2, deck: 1 }, { deckKnights: 1, standard: 3, easy: 3 }],
    [
      'subtracts the knights every player has played',
      { ships: 3, warships: 2, played: [5, 6, 3, 4], deck: 10 },
      { deckKnights: 1, standard: 3, easy: 3 },
    ],
    [
      'subtracts the knights in its own hand',
      { hand: ['knight', 'knight'], played: [0, 17, 0, 0], deck: 5 },
      { deckKnights: 0, standard: 2, easy: 2 },
    ],
    [
      'never counts a negative number of knights left',
      { ships: 4, warships: 3, played: [0, 25, 0, 0], deck: 5 },
      { deckKnights: 0, standard: 3, easy: 3 },
    ],
    ['has 14 knights for three players', { players: 3, played: [0, 14, 0], deck: 5 }, { deckKnights: 0, standard: 2, easy: 2 }],
    ['has 19 knights for four players', { players: 4, played: [0, 14, 0, 0], deck: 5 }, { deckKnights: 5, standard: 4, easy: 3 }],
  ];

  for (const [name, setup, expected] of cases) {
    it(name, () => {
      const state = board(setup);
      for (const level of LEVELS) {
        const outlook = warshipOutlook(modelFor(state, 'p1'), level)!;
        expect(outlook.deckKnights, level).toBe(expected.deckKnights);
        expect(outlook.threshold, level).toBe(expected[level as 'standard' | 'easy']);
        expect(outlook.threshold, level).toBe(rulesThreshold(state, 'p1', WANTED[level]!));
        expect(outlook.lineWarships, level).toBe(setup.warships ?? 0);
        expect(outlook.convertible, level).toBe((setup.ships ?? 1) - (setup.warships ?? 0));
      }
    });
  }

  it('counts only the warships still on the line', () => {
    const state = board({ ships: 3, warships: 1, deck: 0 });
    pirateIslandsView(state)!.warships.p1!.push(0, 1);
    expect(warshipOutlook(modelFor(state, 'p1'), 'standard')!.lineWarships).toBe(1);
  });

  it('supplies the knights of the profile: 14 for three players, 19 for four', () => {
    for (const [players, supply] of [
      [3, 14],
      [4, 19],
    ] as const) {
      const state = started(players);
      expect(state.devDeck.filter((card) => card === 'knight')).toHaveLength(supply);
      expect(warshipOutlook(modelFor(state, 'p1'), 'standard')!.deckKnights).toBe(supply);
    }
  });
});

describe('holding the line one ship short of the fortress', { timeout: GAME_TIMEOUT }, () => {
  /** 讓船線接上堡壘的放置（規則端）。 */
  const finishing = (state: GameState, edges: readonly number[], moving?: number): number[] =>
    edges.filter((edge) => {
      const step = lineShip(state, 'p1', edge, moving === undefined ? {} : { moving });
      return step.kind === 'line' && step.to === fortressOf(state, 'p1').vertex;
    });
  const handFor = (state: GameState): GameState => {
    setHand(state, 'p1', { lumber: 1, wool: 1 });
    return state;
  };

  /** Road Building 的第一艘走到前一格之後，輪到第二艘。 */
  function secondFreeShip(warships: number): { state: GameState; finish: number[] } {
    const base = arm(approachBoard(2), 'p1', warships);
    player(base, 'p1').devCards = ['roadBuilding'];
    const opened = applied(base, 'p1', { type: 'dev.playRoadBuilding' });
    const step = placements(opened, 'p1', 'line')[0]!;
    const state = applied(opened, 'p1', { type: 'build.ship', edge: step } as never);
    expect(state.pending).toMatchObject({ kind: 'freeRoads', actor: 'p1' });
    const finish = finishing(state, moduleHints(viewFor(state, 'p1').hints, 'seafarers')!.legalShips);
    expect(finish.length).toBeGreaterThan(0);
    return { state, finish };
  }

  it('does not list the finishing ship for the second free ship of Road Building', () => {
    for (const level of LEVELS) {
      const { state, finish } = secondFreeShip(WANTED[level]! - 1);
      const candidates = seafarersFreeRouteCandidates(turnOf(state, 'p1', level));
      expect(candidates.length, level).toBeGreaterThan(0);
      for (const edge of finish) expect(shipEdgesIn(candidates), level).not.toContain(edge);
      const command = decide(state, 'p1', level) as unknown as { type: string; edge: number };
      if (command.type === 'build.ship') expect(finish, level).not.toContain(command.edge);
    }
  });

  it('lists it as soon as the line carries enough warships', () => {
    for (const level of LEVELS) {
      const { state, finish } = secondFreeShip(WANTED[level]!);
      const candidates = seafarersFreeRouteCandidates(turnOf(state, 'p1', level));
      expect(shipEdgesIn(candidates), level).toEqual(expect.arrayContaining(finish));
    }
    const { state, finish } = secondFreeShip(W_STD);
    expect(finish).toContain((decide(state, 'p1', 'standard') as unknown as { edge: number }).edge);
  });

  /** 停在前一格，另有一艘可以移過去接上堡壘的自由沿岸船。 */
  function movableFinish(warships: number): { state: GameState; from: number; finish: number[] } {
    const base = started(4);
    for (const free of placements(base, 'p1', 'free')) {
      const state = arm(approachBoard(1, buildShip(base, 'p1', free)), 'p1', warships);
      const movable = movableShips(state, 'p1').find((entry) => entry.edge === free);
      const finish = finishing(state, movable?.targets ?? [], free);
      if (finish.length > 0) return { state: handFor(state), from: free, finish };
    }
    throw new Error('no movable ship can finish the line');
  }

  for (const level of LEVELS) {
    it(`sends no ship to the fortress while short, by a move or a build (${level})`, () => {
      const { state, finish } = movableFinish(WANTED[level]! - 1);
      const turn = turnOf(state, 'p1', level);
      // 先確認規則端確實放得了、移得過去。
      const hints = moduleHints(turn.view.hints, 'seafarers')!;
      expect(finishing(state, hints.legalShips).length).toBeGreaterThan(0);
      expect(hints.movableShips.some((entry) => entry.targets.some((edge) => finish.includes(edge)))).toBe(true);
      for (const move of movesIn(seafarersActions(turn))) expect(finish).not.toContain(move.to);
      // 船線停在前一格：不產出船線計畫。
      expect(linePlans(turn)).toEqual([]);
      // 就算拿到一個指向那條邊的計畫，下一步也不送。
      const edge = finishing(state, hints.legalShips)[0]!;
      const crafted = { kind: PIRATE_LINE, vertex: null, roads: [], ships: [edge] } as unknown as Plan;
      expect(seafarersPlanStep(turn, crafted)).toBeNull();
      const command = decide(state, 'p1', level);
      expect(connected(applied(state, 'p1', command), 'p1')).toBe(false);
    });

    it(`moves or builds onto the fortress with enough warships (${level})`, () => {
      const { state, from, finish } = movableFinish(WANTED[level]!);
      const turn = turnOf(state, 'p1', level);
      const moves = movesIn(seafarersActions(turn));
      for (const to of finish) expect(moves).toContainEqual(expect.objectContaining({ from, to }));
      const [plan] = linePlans(turn);
      expect(plan!.ships).toHaveLength(1);
      expect(finishing(state, plan!.ships!)).toEqual(plan!.ships);
      expect(seafarersPlanStep(turn, plan!)).toEqual({ type: 'build.ship', edge: plan!.ships![0] });
      expect(connected(applied(state, 'p1', decide(state, 'p1', level)), 'p1')).toBe(true);
    });
  }

  it('plans only up to one ship short while short of warships', () => {
    for (const level of LEVELS) {
      for (const warships of [WANTED[level]! - 1, WANTED[level]!]) {
        const state = handFor(arm(approachBoard(3), 'p1', warships));
        const [plan] = linePlans(turnOf(state, 'p1', level));
        const held = warships < WANTED[level]!;
        expect(plan!.ships, `${level} ${warships}`).toHaveLength(held ? 2 : 3);
        expect(plan!.cost, `${level} ${warships}`).toEqual({ lumber: held ? 2 : 3, wool: held ? 2 : 3 });
        let current = state;
        for (const edge of plan!.ships!) current = buildShip(current, 'p1', edge);
        const after = lineContext(current, 'p1')!;
        expect(after.next).toBe(held ? 'fortress' : 'done');
        if (held) expect(after.dist[after.end!]).toBe(1);
      }
    }
  });

  it('lets easy attack with one warship fewer than standard', () => {
    expect([W_STD, W_EASY]).toEqual([4, 3]);
    const state = handFor(arm(approachBoard(1), 'p1', 3));
    expect(linePlans(turnOf(state, 'p1', 'easy'))).toHaveLength(1);
    expect(linePlans(turnOf(state, 'p1', 'standard'))).toEqual([]);
  });

  it('never connects with fewer than two warships, however few can be had', () => {
    const state = handFor(arm(approachBoard(1), 'p1', 1));
    state.devDeck = [];
    for (const level of LEVELS) expect(linePlans(turnOf(state, 'p1', level)), level).toEqual([]);
    arm(state, 'p1', 2);
    for (const level of LEVELS) expect(linePlans(turnOf(state, 'p1', level)), level).toHaveLength(1);
  });

  it('lets the line reach the fortress again once it is already recaptured', () => {
    const state = handFor(approachBoard(1));
    fortressOf(state, 'p1').lairs = 0;
    for (const level of LEVELS) expect(linePlans(turnOf(state, 'p1', level)), level).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// I9：戰船計畫
// ---------------------------------------------------------------------------

describe('the warship plan', { timeout: GAME_TIMEOUT }, () => {
  const only = (state: GameState, level: BotLevel = 'standard'): Plan | undefined => {
    const plans = warshipPlans(turnOf(state, 'p1', level));
    expect(plans.length).toBeLessThanOrEqual(1);
    return plans[0];
  };

  it('is worth the line plan it replaces when the line waits short of the fortress', () => {
    // 差的只有一部分（standard 2 艘、easy 1 艘），停在前一格時仍取全額。
    const state = arm(approachBoard(1), 'p1', 2);
    for (const level of LEVELS) {
      expect(only(state, level), level).toMatchObject({
        value: WARSHIP_VALUE,
        cost: COSTS.devCard,
        nextCost: COSTS.devCard,
        ships: [],
        immediate: false,
      });
    }
  });

  // 價值 = `WARSHIP_VALUE` × 補得上的戰船數 / 門檻 / （停下來之前還要造的船數 + 1）。
  it('discounts the value by the warships it can add and the ships still to build', () => {
    const start = started(4);
    expect(lineRemaining(modelFor(start, 'p1'), 'p1')).toBe(8);
    // 只有預置的一艘可改。
    expect(only(start, 'standard')!.value).toBeCloseTo((WARSHIP_VALUE * 1) / 4 / 8);
    expect(only(start, 'easy')!.value).toBeCloseTo((WARSHIP_VALUE * 1) / 3 / 8);
    // 差 2 艘門檻，可改的船有很多；停下來之前還要造 2 艘。
    const near = arm(approachBoard(3), 'p1', 2);
    expect(only(near, 'standard')!.value).toBeCloseTo((WARSHIP_VALUE * 2) / 4 / 3);
    expect(only(near, 'easy')!.value).toBeCloseTo((WARSHIP_VALUE * 1) / 3 / 3);
  });

  it('is gone once the warships or the knights in hand reach the threshold', () => {
    const state = arm(approachBoard(1), 'p1', 2);
    expect(only(knights(cloneState(state), 'p1', 1), 'standard')).toBeDefined();
    expect(only(knights(cloneState(state), 'p1', 2), 'standard')).toBeUndefined();
    expect(only(knights(cloneState(state), 'p1', 1), 'easy')).toBeUndefined();
    expect(only(arm(cloneState(state), 'p1', W_STD), 'standard')).toBeUndefined();
  });

  it('is gone when the knights in hand already cover every ship left to convert', () => {
    expect(only(knights(started(4), 'p1', 1), 'standard')).toBeUndefined();
  });

  it('is gone with an empty deck, after the recapture and with the line walled in', () => {
    const empty = approachBoard(1);
    empty.devDeck = [];
    expect(only(empty)).toBeUndefined();
    const free = approachBoard(1);
    fortressOf(free, 'p1').lairs = 0;
    expect(only(free)).toBeUndefined();
    const walled = approachBoard(2);
    const end = lineContext(walled, 'p1')!.end!;
    for (const edge of topologyOf(walled).vertices[end]!.edges) {
      if (!walled.board.roads[edge]) walled.board.roads[edge] = { player: 'p4', ship: true };
    }
    expect(only(walled)).toBeUndefined();
  });

  it('buys a development card as its step, only while the deck has cards', () => {
    const state = approachBoard(1);
    setHand(state, 'p1', { wool: 1, grain: 1, ore: 1 });
    const plan = only(state)!;
    expect(seafarersPlanStep(turnOf(state, 'p1'), plan)).toEqual({ type: 'build.devCard' });
    const empty = cloneState(state);
    empty.devDeck = [];
    expect(seafarersPlanStep(turnOf(empty, 'p1'), plan)).toBeNull();
    for (const level of LEVELS) expect(decide(state, 'p1', level), level).toEqual({ type: 'build.devCard' });
  });

  it('trades toward a development card while the line waits', () => {
    const state = approachBoard(1);
    setHand(state, 'p1', { lumber: 4, wool: 1, grain: 1 });
    const turn = turnOf(state, 'p1');
    expect(turn.economy.plans[0]!.kind).toBe(PIRATE_WARSHIP);
    expect(decide(state, 'p1', 'standard')).toEqual({ type: 'trade.bank', give: 'lumber', receive: 'ore' });
  });

  it('adds cruising pirate defensive value by coastal exposure, cities, and own hand size while preserving B-FAIR', () => {
    const base = arm(approachBoard(3), 'p1', 1);
    const route = pirateIslandsView(base)!.route;
    const topo = topologyOf(base);
    // 先把現有建築都換到不碰航道的位置，控制組：沒有海岸曝險時防禦加成為 0。
    const routeVertices = new Set(route.flatMap((hex) => topo.edges.flatMap((edge) => (edge.hexes.includes(hex) ? [...edge.vertices] : []))));
    const inlandVertex = topo.vertices.findIndex(
      (info, v) =>
        !base.board.buildings[v] &&
        !routeVertices.has(v) &&
        info.hexes.some((hex) => base.board.layout.islands[hex] === 1) &&
        info.edges.every((edge) => topo.edges[edge]!.vertices.every((near) => !base.board.buildings[near])),
    );
    expect(inlandVertex).toBeGreaterThanOrEqual(0);
    // 預置的東島建築若在航道旁，先確認把海盜放上航道時有防禦加成；若拿掉航道旁建築則防禦加成為 0。
    const offBoard = cloneState(base);
    offBoard.board.pirate = null;
    const cruising = cloneState(base);
    cruising.board.pirate = route[0]!;
    expect(only(cruising)!.value).toBeGreaterThan(only(offBoard)!.value);

    // 沒有公開建築碰到航道時，防禦加成為 0。
    const unexposed = cloneState(cruising);
    for (let v = 0; v < unexposed.board.buildings.length; v++) {
      if (unexposed.board.buildings[v]?.player === 'p1' && fortressOf(unexposed, 'p1').vertex !== v) {
        unexposed.board.buildings[v] = null;
      }
    }
    settle(unexposed, 'p1', inlandVertex);
    expect(only(unexposed)!.value).toBeCloseTo(only(offBoard)!.value);

    // 曝險航道格數增加（再蓋一座貼近不同航道海格的海岸村落），防禦價值提高。
    const exposedBefore = route.filter((hex) =>
      topo.edges.some(
        (edge) =>
          edge.hexes.includes(hex) &&
          edge.vertices.some((v) => cruising.board.buildings[v]?.player === 'p1' && fortressOf(cruising, 'p1').vertex !== v),
      ),
    );
    const extraCoastal = topo.vertices.findIndex(
      (info, v) =>
        !cruising.board.buildings[v] &&
        info.hexes.some((hex) => cruising.board.layout.islands[hex] === 1) &&
        info.hexes.some((hex) => route.includes(hex) && !exposedBefore.includes(hex)) &&
        info.edges.every((edge) => topo.edges[edge]!.vertices.every((near) => !cruising.board.buildings[near])),
    );
    expect(extraCoastal).toBeGreaterThanOrEqual(0);
    const moreExposed = cloneState(cruising);
    settle(moreExposed, 'p1', extraCoastal);
    expect(only(moreExposed)!.value).toBeGreaterThan(only(cruising)!.value);

    // 額外城市懲罰與航道曝險格增加，以及手牌張數增加（不超過 1 + 城市數），都提高防禦價值。
    const withCity = cloneState(cruising);
    const coastal = withCity.board.buildings.findIndex(
      (b, v) => b?.player === 'p1' && routeVertices.has(v) && fortressOf(withCity, 'p1').vertex !== v,
    );
    expect(coastal).toBeGreaterThanOrEqual(0);
    withCity.board.buildings[coastal]!.city = true;
    expect(only(withCity)!.value).toBeGreaterThan(only(cruising)!.value);

    const withHand = cloneState(withCity);
    setHand(withHand, 'p1', { ore: 1, grain: 1 });
    expect(only(withHand)!.value).toBeGreaterThan(only(withCity)!.value);

    // 抽乾牌堆裡的騎士（deckKnights = 0）時，沒有騎士可抽，防禦加成為 0（只剩進攻項 WARSHIP_VALUE / W_eff / (1 + ahead)）。
    const noKnightsLeft = cloneState(withCity);
    noKnightsLeft.players[1]!.playedKnights = 19;
    expect(only(noKnightsLeft)!.value).toBeCloseTo(WARSHIP_VALUE / 2 / 3);

    // 離線的戰船（退回或重開後留在船線外）仍計入巡弋海盜防禦：湊滿 6 艘時防禦加成為 0。
    const offLineSix = cloneState(withCity);
    const onLine = pirateIslandsView(offLineSix)!.warships.p1!;
    while (onLine.length < 6) onLine.push(0);
    expect(only(offLineSix)!.value).toBeCloseTo(only(offBoard)!.value);

    // B-FAIR：只改對手的隱藏手牌與牌庫順序時，投影與決策完全相同。
    const fairState = cloneState(withHand);
    setHand(fairState, 'p2', { lumber: 2, brick: 1 });
    setHand(fairState, 'p3', { ore: 2, wool: 1 });
    const { variant, changed } = hideDifferently(fairState, 'p1', [seafarersKit]);
    expect(changed).toBe(true);
    for (const level of LEVELS) {
      const policy = createBotPolicy(level);
      const ctx = { selfId: 'p1', level, seed: botSeed('fair', 'p1', fairState.seq), offerPhases: {} };
      const v1 = viewFor(fairState, 'p1');
      const v2 = viewFor(variant, 'p1');
      expect(JSON.stringify(v2)).toBe(JSON.stringify(v1));
      expect(policy.decide(v2, ctx)).toEqual(policy.decide(v1, ctx));
    }
  });

  it('ranks seafarers.line ahead of devCard when convertible ships are 0 or covered by hand knights', () => {
    const devHand = { ore: 1, grain: 1, wool: 1 };
    // 1. convertible === 0（預置的 1 艘已改裝為戰船）
    const zeroConvertible = arm(started(4), 'p1', 1);
    setHand(zeroConvertible, 'p1', devHand);
    // 2. handKnights >= convertible（1 艘未改裝，手上已有 1 張下回合才可打的騎士）
    const covered = started(4);
    Object.assign(player(covered, 'p1'), { devCards: [], newDevCards: ['knight'] });
    setHand(covered, 'p1', devHand);

    for (const state of [zeroConvertible, covered]) {
      for (const level of LEVELS) {
        const turn = turnOf(state, 'p1', level);
        const kinds = turn.economy.plans.map((plan) => plan.kind);
        expect(kinds, level).toContain(PIRATE_LINE);
        expect(kinds.indexOf(PIRATE_LINE), level).toBeLessThan(kinds.indexOf('devCard'));
        expect(warshipPlans(turn), level).toEqual([]);
        expect(decide(state, 'p1', level).type, level).not.toBe('build.devCard');
      }
    }

    // 控制組：有未改裝的船且手上無騎士（convertible = 1, handKnights = 0）時，仍可買發展卡。
    const canBuy = started(4);
    setHand(canBuy, 'p1', devHand);
    expect(warshipOutlook(modelFor(canBuy, 'p1'), 'standard')).toMatchObject({ convertible: 1, handKnights: 0 });
    expect(decide(canBuy, 'p1', 'standard')).toEqual({ type: 'build.devCard' });
  });
});

// ---------------------------------------------------------------------------
// I9：致勝步
// ---------------------------------------------------------------------------

describe('winning steps on the Pirate Islands', { timeout: GAME_TIMEOUT }, () => {
  const score = (state: GameState): number => viewFor(state, 'p1').players.find((entry) => entry.id === 'p1')!.ownScore!;

  /** 在東島空地放建築（最多 3 座城市，其餘村落），把 p1 的分數墊到 `target`；兩種存量都不用完。 */
  function pad(state: GameState, target: number): GameState {
    const topo = topologyOf(state);
    for (let vertex = 0; score(state) < target && vertex < topo.vertices.length; vertex++) {
      const info = topo.vertices[vertex]!;
      if (!info.hexes.some((hex) => state.board.layout.islands[hex] === 1)) continue;
      const near = info.edges.flatMap((edge) => [...topo.edges[edge]!.vertices]);
      if (near.some((other) => state.board.buildings[other])) continue;
      const cities = state.board.buildings.filter((building) => building?.player === 'p1' && building.city).length;
      settle(state, 'p1', vertex, cities < 3 && target - score(state) >= 2);
    }
    expect(score(state)).toBe(target);
    return state;
  }

  /** p1 的船線已到堡壘、堡壘已收復、`target` 分；beachhead 還空著。 */
  function recaptured(target: number): GameState {
    const state = sailTo(started(4), 'p1', 'done');
    fortressOf(state, 'p1').lairs = 0;
    newWindow(state, 'p1');
    return pad(state, target);
  }

  /** p1 有一筆還沒有人回應的報價：沒有接管時骨架只會等。 */
  function offering(state: GameState): GameState {
    const copy = cloneState(state);
    copy.players[1]!.resources.ore += 1;
    copy.bank.ore -= 1;
    copy.players[0]!.resources.brick += 1;
    copy.bank.brick -= 1;
    return applied(copy, 'p1', { type: 'trade.offer', to: 'all', give: { brick: 1 }, want: { ore: 1 } } as never);
  }

  for (const [piece, hand] of [
    ['city', { ore: 3, grain: 2 }],
    ['settlement', { lumber: 1, brick: 1, wool: 1, grain: 1 }],
  ] as const) {
    it(`sends the winning ${piece} at once, even with an offer of its own open`, () => {
      const state = recaptured(9);
      setHand(state, 'p1', hand);
      for (const board of [state, offering(state)]) {
        expect(winningBuilds(board).map((command) => command.type)).toContain(`build.${piece}`);
        for (const level of LEVELS) {
          const command = decide(board, 'p1', level);
          expect(command.type, level).toBe(`build.${piece}`);
          expect(applied(board, 'p1', command).result, level).toMatchObject({ playerId: 'p1', cause: 'fortressRecaptured' });
        }
      }
    });
  }

  it('takes nothing over while the build would not win', () => {
    const state = recaptured(8);
    setHand(state, 'p1', { ore: 3, grain: 2 });
    for (const level of LEVELS) expect(seafarersPhase(turnOf(state, 'p1', level)), level).toBeUndefined();
    const locked = recaptured(8);
    fortressOf(locked, 'p1').lairs = 1;
    expect(score(locked)).toBe(7);
    setHand(locked, 'p1', { ore: 3, grain: 2 });
    for (const level of LEVELS) expect(seafarersPhase(turnOf(locked, 'p1', level)), level).toBeUndefined();
  });

  it('ends the turn at once when the attack cannot fail and wins the game', () => {
    // 船線已到堡壘、剩 1 枚 lair、收復加的 1 分就達到 10 分；手上另付得起一座城市（蓋了也還沒贏）。
    const ready = (warships: number): GameState => {
      const state = sailTo(started(4), 'p1', 'done');
      newWindow(state, 'p1');
      fortressOf(state, 'p1').lairs = 1;
      arm(state, 'p1', warships);
      pad(state, 9);
      setHand(state, 'p1', { ore: 3, grain: 2 });
      return state;
    };
    const sure = ready(7);
    expect(lineWarships(sure, 'p1')).toBe(7);
    // 控制條件：城市蓋得了，所以結束回合不是因為沒有別的事可做。
    expect(actionHints(sure, 'p1').legalCities.length).toBeGreaterThan(0);
    expect(sure.board.buildings.filter((building) => building?.player === 'p1' && building.city).length).toBeLessThan(4);
    for (const level of LEVELS) {
      const command = decide(sure, 'p1', level);
      expect(command, level).toEqual({ type: 'turn.end' });
      for (let seed = 1; seed <= 12; seed++) {
        const outcome = applyCommand(cloneState(sure), 'p1', command, seededRng(seed));
        expect(outcome.ok && outcome.state.result?.playerId, `${level} ${seed}`).toBe('p1');
      }
    }
    // 6 艘戰船擲出 6 是平手：不接管。
    const risky = ready(6);
    for (const level of LEVELS) expect(seafarersPhase(turnOf(risky, 'p1', level)), level).toBeUndefined();
    const twoLairs = ready(7);
    fortressOf(twoLairs, 'p1').lairs = 2;
    for (const level of LEVELS) expect(seafarersPhase(turnOf(twoLairs, 'p1', level)), level).toBeUndefined();
  });

});

// ---------------------------------------------------------------------------
// 看門狗的進度量
// ---------------------------------------------------------------------------

describe('Pirate Islands progress for the watchdog', () => {
  it('grows with every removed lair and every converted ship', () => {
    const state = started(4);
    expect(seafarersKit.progress!(state)).toBe(0);
    const converted = applied(knights(cloneState(state), 'p1', 1), 'p1', KNIGHT);
    expect(seafarersKit.progress!(converted)).toBe(1);
    fortressOf(converted, 'p2').lairs = 1;
    expect(seafarersKit.progress!(converted)).toBe(3);
    // 分數不動、進度往前時不算停滯。
    const watchdog = createWatchdog(2);
    expect(watchdog.roll([2, 2], seafarersKit.progress!(state))).toBe(false);
    expect(watchdog.roll([2, 2], seafarersKit.progress!(state))).toBe(false);
    expect(watchdog.roll([2, 2], seafarersKit.progress!(converted))).toBe(false);
    expect(watchdog.stagnant).toBe(0);
  });

  it('stays at zero in the other scenarios', () => {
    const { state } = newBotGame({ profileId: 'sf-new-shores-2025', players: 3, seed: 1 });
    state.players[0]!.playedKnights = 3;
    expect(seafarersKit.progress!(state)).toBe(0);
  });
});
