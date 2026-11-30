/**
 * SF-2b：frame、強盜與 setup（SF 計畫 §4.2、§6.1）。
 *
 * - 每個策略鉤子都有決策測試：`answerFrame`（gold）、`banditCandidates`、`preroll`、`setup`（建築與路／船）。
 * - I9 固定盤面 F1–F7 以 standard 與 easy 各跑一次，每個送出的指令都必須被 `applyCommand` 接受。
 * - responder 資格：gold frame 只有 `responders[0]` 作答。
 * - B-FAIR：投影相同、隱藏資訊不同，決策必須相同；決策不得修改傳入的投影。
 *
 * 盤面用 rules 的 `seafarers-helpers` 直接建構，不使用 harness。4 人 New Shores 是固定盤面：
 * 主島在西側，(2,0) 是主島東側的海格，島 3（兩塊金礦）在它的東邊，(2,-1) 是它北邊的海格。
 */

import { describe, expect, it } from 'vitest';
import {
  actionHints,
  applyCommand,
  BANK_VIEW_CAP,
  projectGame,
  RESOURCES,
  seededRng,
  type Command,
  type GameState,
  type GameView,
  type PublicModulePendingView,
  type Resource,
} from '@katan/rules';
import { act, scriptedRng } from '../../rules/test/helpers.ts';
import { corner, emptySeafarersGame, hex, road, seafarersGame, settle, ship, side } from '../../rules/test/seafarers-helpers.ts';
import { roadDirectionScore } from '../src/base/roads.ts';
import { setupSpotScore } from '../src/base/setup.ts';
import { boardModel, playerYield, vertexYield, type BoardModel } from '../src/board.ts';
import { PIP_VALUE, goldPipsAt, resourceWeights, settlementSpotValue, wildcardWeight } from '../src/economy.ts';
import { heuristicPolicy, turnContext } from '../src/heuristic.ts';
import { pirateOptions, seafarersBanditCandidates, seafarersPreroll } from '../src/modules/seafarers/bandit.ts';
import { seafarersAnswerFrame } from '../src/modules/seafarers/frames.ts';
import { ETA_PER_SHIP, ISLAND_SETTLEMENT, islandSettlementPlans } from '../src/modules/seafarers/plan.ts';
import {
  islandVpValue,
  SHIP_WOOL_PENALTY,
  islandSetupBonus,
  islandSites,
  openingMakesWool,
  seafarersSetupScore,
  setupShipScore,
  shipDiscount,
} from '../src/modules/seafarers/setup.ts';
import type { TurnContext } from '../src/modules/types.ts';
import { moduleHints } from '../src/modules/view.ts';
import { botOwesAction } from '../src/fallback.ts';
import { searchShips } from '../src/sea.ts';
import type { BotCommand, BotContext, BotLevel } from '../src/types.ts';
import { cloneState, hideDifferently, viewFor } from './harness.ts';

const TEN = () => scriptedRng([3, 5]); // 4 + 6：金礦 (3,0)
const SEVEN = () => scriptedRng([2, 3]); // 3 + 4

const ctxFor = (selfId: string, level: BotLevel = 'standard', seed = 1): BotContext => ({
  selfId,
  level,
  seed,
  offerPhases: {},
});

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function viewOf(state: GameState, playerId: string): GameView {
  return projectGame(state, playerId, { hints: actionHints(state, playerId) });
}

/** standard 一次，easy 兩個種子：easy 的挑選會消耗亂數，種子不同時結果可以不同。 */
const RUNS: readonly (readonly [string, BotLevel, number])[] = [
  ['standard', 'standard', 1],
  ['easy#1', 'easy', 1],
  ['easy#2', 'easy', 2],
];

function decide(state: GameState, actor: string, level: BotLevel, seed = 1): BotCommand | null {
  return heuristicPolicy(level).decide(viewOf(state, actor), ctxFor(actor, level, seed));
}

/** 指令必須被引擎接受。 */
function expectAccepted(state: GameState, actor: string, command: BotCommand | null | undefined): void {
  expect(command, `${actor} has a command`).not.toBeNull();
  const outcome = applyCommand(state, actor, command as Command, seededRng(1));
  expect(outcome.ok, `${JSON.stringify(command)} → ${outcome.ok ? 'ok' : outcome.error.code}`).toBe(true);
}

/** standard 與 easy（兩個種子）在這個盤面上都送出被接受的指令；回傳各策略的指令。 */
function expectEveryRunMoves(state: GameState, actor: string): BotCommand[] {
  return RUNS.map(([name, level, seed]) => {
    const command = decide(state, actor, level, seed);
    expect(command, `${name} must not stall`).not.toBeNull();
    expectAccepted(state, actor, command);
    return command!;
  });
}

/** 讓每位玩家都有不同的手牌與發展卡，B-FAIR 才有隱藏資訊可以換。 */
function stockHands(state: GameState): void {
  const hands: Record<Resource, number>[] = [
    { lumber: 1, brick: 0, wool: 2, grain: 1, ore: 0 },
    { lumber: 0, brick: 3, wool: 0, grain: 0, ore: 2 },
    { lumber: 2, brick: 0, wool: 1, grain: 2, ore: 0 },
    { lumber: 0, brick: 1, wool: 0, grain: 1, ore: 3 },
  ];
  state.players.forEach((player, index) => {
    player.resources = { ...hands[index % hands.length]! };
  });
}

/** 玩家的手牌（其餘為 0）。 */
function giveHand(state: GameState, playerId: string, hand: Partial<Record<Resource, number>>): void {
  const player = state.players.find((candidate) => candidate.id === playerId)!;
  player.resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0, ...hand };
}

const isSea = (view: GameView, hexIndex: number | null): boolean => hexIndex !== null && view.board.terrain[hexIndex] === 'sea';

// ---------------------------------------------------------------------------
// 共用盤面
// ---------------------------------------------------------------------------

/** 在 (3,0)（金礦、點數 10）旁放建築，由 `roller` 擲出 10。 */
function goldRoll(roller: string, build: (state: GameState) => void): GameState {
  const seat = Number(roller.slice(1)) - 1;
  const state = emptySeafarersGame(4, seat, 'preroll');
  build(state);
  return act(state, roller, { type: 'turn.roll' }, TEN()).state;
}

const gold = (state: GameState, k: number) => corner(state, 3, 0, k);

/** k3 是主島的海岸路口：它的三條邊是 NW（海邊）、W 與 E1（沿岸，可蓋路）。 */
function k3Edges(state: GameState) {
  return { k3: corner(state, 2, 0, 3), NW: side(state, 2, 0, 2), W: side(state, 2, 0, 3), E1: side(state, 1, 0, 1) };
}

/** p1 的聚落在 k3、手上有 Road Building；`blockLand` 為真時 k3 的兩條陸路被別人的道路占住。 */
function roadBuildingGame(blockLand: boolean): GameState {
  const state = emptySeafarersGame(4, 0, 'action');
  const e = k3Edges(state);
  settle(state, 'p1', e.k3);
  if (blockLand) {
    road(state, 'p2', e.W);
    road(state, 'p2', e.E1);
  }
  return state;
}

function playRoadBuilding(state: GameState): GameState {
  state.players[0]!.devCards = ['roadBuilding'];
  return act(state, 'p1', { type: 'dev.playRoadBuilding' }).state;
}

/** 把玩家的船補到 `count` 艘（不鄰接陸地的海邊，避開 (2,0) 一帶）。 */
function fillShips(state: GameState, playerId: string, count: number): void {
  const near = new Set<number>();
  for (const n of [0, 1, 2, 3, 4, 5]) near.add(corner(state, 2, 0, n));
  const model = boardModel(viewOf(state, playerId), playerId);
  const edges = model.topo.edges.flatMap((info, edge) => {
    if (state.board.roads[edge] || info.vertices.some((vertex) => near.has(vertex))) return [];
    return info.hexes.every((h) => !model.hexLand[h]) ? [edge] : [];
  });
  expect(edges.length).toBeGreaterThanOrEqual(count);
  for (const edge of edges.slice(0, count)) ship(state, playerId, edge);
}

/** 把玩家的道路補到 `count` 條（主島西側的陸地邊）。 */
function fillRoads(state: GameState, playerId: string, count: number): void {
  const near = new Set<number>();
  for (const n of [0, 1, 2, 3, 4, 5]) near.add(corner(state, 2, 0, n));
  const model = boardModel(viewOf(state, playerId), playerId);
  const edges = model.topo.edges.flatMap((info, edge) => {
    if (state.board.roads[edge] || info.vertices.some((vertex) => near.has(vertex)) || info.x > 0) return [];
    return info.hexes.filter((h) => model.hexLand[h]).length === 2 ? [edge] : [];
  });
  expect(edges.length).toBeGreaterThanOrEqual(count);
  for (const edge of edges.slice(0, count)) road(state, playerId, edge);
}

/** 一副可以造船的手牌：打騎士的門檻看真實手牌的 ETA（SF-2a 的計畫），有這副牌海盜擋路才有代價。 */
const SHIP_HAND = { lumber: 3, wool: 2, brick: 1, grain: 1 } as const;

/**
 * 海盜擋路的盤面：p1 的聚落在 (1,0) 的東北角（A），到島 3 金礦邊的空點（(2,0) 的 corner 5，
 * 簡稱 S）只要沿 (2,0) 的 NW、NE 兩條邊各一艘船；海盜在 (2,0) 時，這兩條邊都不能放，
 * 最短的繞路要 4 艘。p1 預設空手：放置海盜（7 點）不看手牌；要看 ETA 的測試（preroll 的騎士門檻）傳 `hand`。
 */
function blockedRoute(
  phase: 'preroll' | 'action' = 'preroll',
  pirate: 'blocking' | 'frame' = 'blocking',
  hand: Partial<Record<Resource, number>> = {},
) {
  const state = emptySeafarersGame(4, 0, phase);
  const a = corner(state, 1, 0, 5);
  const s = corner(state, 2, 0, 5);
  settle(state, 'p1', a);
  state.board.pirate = pirate === 'blocking' ? hex(state, 2, 0) : null;
  state.players[0]!.devCards = ['knight'];
  giveHand(state, 'p1', hand);
  return { state, a, s, sea: hex(state, 2, 0) };
}

/** p1 到 S 還需要幾艘船（到不了為 Infinity）。 */
function shipsToSite(state: GameState, s: number): number {
  return searchShips(boardModel(viewOf(state, 'p1'), 'p1'), 'p1', 6).distance[s]!;
}

// ===========================================================================
// answerFrame：seafarers.gold
// ===========================================================================

describe('answerFrame: seafarers.gold', () => {
  /**
   * p2 的城市在金礦上（欠 2 張），擲骰者 p1；p2 手上有 2 穀物 1 礦，沒有發展卡可買，所以最好的計畫
   * 是把聚落升城市，缺 2 張礦。
   */
  function goldForCityPlan(hand: Partial<Record<Resource, number>> = { grain: 2, ore: 1 }) {
    return goldRoll('p1', (state) => {
      settle(state, 'p2', gold(state, 0), true);
      settle(state, 'p2', corner(state, 0, 0, 0)); // 一座聚落：下一個計畫是升城市
      giveHand(state, 'p2', hand);
      state.devDeck = [];
    });
  }

  /** p2 目前最好的計畫種類。 */
  const bestPlanOf = (state: GameState): string =>
    turnContext(viewOf(state, 'p2'), ctxFor('p2'), 'standard').economy.plans[0]!.kind;

  it('picks what the best plan misses, as many as goldRequired', () => {
    const state = goldForCityPlan();
    expect(bestPlanOf(state)).toBe('city');
    const view = viewOf(state, 'p2');
    expect(view.pending).toMatchObject({ kind: 'seafarers.gold', responders: ['p2'] });
    expect(moduleHints(view.hints, 'seafarers')?.goldRequired).toBe(2);
    for (const [name, level, seed] of RUNS) {
      const command = decide(state, 'p2', level, seed);
      expect(command, name).toEqual({ type: 'gold.choose', resources: ['ore', 'ore'] });
      expectAccepted(state, 'p2', command);
    }
  });

  it('follows the island plan: the ships it needs come first', () => {
    // 手上只有 2 穀物：最好的計畫是島嶼聚落（SF-2a），下一步是一艘船（木頭＋羊毛）。金礦補船的缺口。
    const state = goldForCityPlan({ grain: 2 });
    expect(bestPlanOf(state)).toBe('seafarers.islandSettlement');
    for (const [name, level, seed] of RUNS) {
      const command = decide(state, 'p2', level, seed);
      expect(command, name).toEqual({ type: 'gold.choose', resources: ['lumber', 'wool'] });
      expectAccepted(state, 'p2', command);
    }
  });

  it('never takes more of a resource than the bank holds', () => {
    // 銀行只剩 1 張礦、1 張羊毛：欠 3 張時湊成 min(欠額, 銀行總數) = 2 張，每種各 1。
    const state = goldRoll('p1', (s) => {
      settle(s, 'p2', gold(s, 0), true);
      settle(s, 'p2', gold(s, 2));
      s.bank = { lumber: 0, brick: 0, wool: 1, grain: 0, ore: 1 };
    });
    const view = viewOf(state, 'p2');
    expect(moduleHints(view.hints, 'seafarers')?.goldRequired).toBe(2);
    for (const command of expectEveryRunMoves(state, 'p2')) {
      const resources = (command as { resources: Resource[] }).resources.slice().sort();
      expect(resources).toEqual(['ore', 'wool']);
    }
    // 直接問策略（而不是經過 decide 與保底）：張數取自 hints 的 goldRequired（2），不是 frame 的欠額（3）。
    const frame = view.pending as PublicModulePendingView;
    expect((frame.data as { picks: Record<string, number> }).picks.p2).toBe(3);
    const turn = turnContext(view, ctxFor('p2'), 'standard');
    expect(seafarersAnswerFrame(turn, frame)).toEqual({ type: 'gold.choose', resources: ['wool', 'ore'] });
  });

  it('takes three of one kind when it owes three, although view.bank stops at the cap', () => {
    // 銀行只剩礦石：欠 3 張就拿 3 張礦。`view.bank` 只到 BANK_VIEW_CAP（#137），存量取自 `goldBank`。
    const state = goldRoll('p1', (s) => {
      settle(s, 'p2', gold(s, 0), true);
      settle(s, 'p2', gold(s, 2));
      s.bank = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 19 };
    });
    const view = viewOf(state, 'p2');
    expect(view.bank.ore).toBe(BANK_VIEW_CAP);
    expect(moduleHints(view.hints, 'seafarers')).toMatchObject({ goldRequired: 3, goldBank: { ore: 3 } });
    for (const command of expectEveryRunMoves(state, 'p2')) {
      expect(command).toEqual({ type: 'gold.choose', resources: ['ore', 'ore', 'ore'] });
    }
  });

  it('re-checks what the plan misses after every pick', () => {
    // 升城市的計畫缺 1 張穀物與 1 張礦：第一張補其中一種之後，缺口隨之縮小，第二張要補另一種。
    const state = goldForCityPlan({ grain: 1, ore: 2 });
    expect(bestPlanOf(state)).toBe('city');
    expect(moduleHints(viewOf(state, 'p2').hints, 'seafarers')?.goldRequired).toBe(2);
    for (const [name, level, seed] of RUNS) {
      const command = decide(state, 'p2', level, seed);
      expect(command, name).toEqual({ type: 'gold.choose', resources: ['grain', 'ore'] });
      expectAccepted(state, 'p2', command);
    }
  });

  it('with a one-card bank takes that card', () => {
    const state = goldRoll('p1', (s) => {
      settle(s, 'p2', gold(s, 0), true);
      s.bank = { lumber: 0, brick: 0, wool: 0, grain: 1, ore: 0 };
    });
    for (const command of expectEveryRunMoves(state, 'p2')) {
      expect(command).toEqual({ type: 'gold.choose', resources: ['grain'] });
    }
  });

  it('only the first responder answers; the others stay silent until it is their turn', () => {
    // p4 擲骰且沒有金礦；順序 p4、p1、p2，所以 responders 是 [p1, p2]。
    const state = goldRoll('p4', (s) => {
      settle(s, 'p1', gold(s, 0));
      settle(s, 'p2', gold(s, 2));
    });
    expect(viewOf(state, 'p1').pending).toMatchObject({ kind: 'seafarers.gold', responders: ['p1', 'p2'] });
    expectEveryRunMoves(state, 'p1');
    for (const [name, level, seed] of RUNS) {
      expect(decide(state, 'p2', level, seed), `${name} second responder`).toBeNull();
      expect(decide(state, 'p4', level, seed), `${name} roller without gold`).toBeNull();
      expect(decide(state, 'p3', level, seed), `${name} bystander`).toBeNull();
    }
    const first = decide(state, 'p1', 'standard') as Command;
    const next = act(state, 'p1', first).state;
    expect(viewOf(next, 'p2').pending).toMatchObject({ responders: ['p2'] });
    expectEveryRunMoves(next, 'p2');
  });

  it('answers only its own frame, and leaves what it cannot decide to the duty', () => {
    const state = goldForCityPlan();
    const view = viewOf(state, 'p2');
    const turn = turnContext(view, ctxFor('p2'), 'standard');
    const frame = view.pending as PublicModulePendingView;
    expect(seafarersAnswerFrame(turn, frame)).toEqual({ type: 'gold.choose', resources: ['ore', 'ore'] });
    // 別的模組的 frame：不歸 SF 管。
    expect(seafarersAnswerFrame(turn, { ...frame, kind: 'citiesKnights.barbarians', module: 'citiesKnights' })).toBeUndefined();
    // 輪不到自己：歸 SF 管，但這次沒有動作。
    expect(seafarersAnswerFrame(turn, { ...frame, responders: ['p1', 'p2'] })).toBeNull();
    // 沒有 hints 就不知道欠幾張：不猜，回 null 交給保底。
    const bare = turnContext({ ...clone(view), hints: undefined }, ctxFor('p2'), 'standard');
    expect(seafarersAnswerFrame(bare, frame)).toBeNull();
    // 銀行已經拿光、湊不滿：不送必定被拒絕的指令。存量取自作答者的 `goldBank`。
    const drained = clone(view);
    const empty = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
    drained.bank = { ...empty };
    moduleHints(drained.hints, 'seafarers')!.goldBank = { ...empty };
    expect(seafarersAnswerFrame(turnContext(drained, ctxFor('p2'), 'standard'), frame)).toBeNull();
  });

  it('the answer is deterministic and does not touch the rng', () => {
    const view = viewOf(goldForCityPlan(), 'p2');
    const frame = view.pending as PublicModulePendingView;
    for (const level of ['standard', 'easy'] as const) {
      const turn = turnContext(view, ctxFor('p2', level, 9), level);
      const first = seafarersAnswerFrame(turn, frame);
      expect(seafarersAnswerFrame(turn, frame)).toEqual(first);
      expect(turn.rng.int(1000)).toBe(seededRng(9).int(1000));
    }
  });
});

// ===========================================================================
// preroll：海盜擋住航線時打騎士
// ===========================================================================

describe('preroll: the knight moves a pirate that blocks the planned route', () => {
  it('standard plays the knight on the pirate and unblocks the route', () => {
    const { state, s } = blockedRoute('preroll', 'blocking', SHIP_HAND);
    expect(shipsToSite(state, s)).toBeGreaterThan(3); // 被擋：最短的繞路要 4 艘
    const view = viewOf(state, 'p1');
    const command = heuristicPolicy('standard').decide(view, ctxFor('p1'));
    // 外框是最好的去處：沒有人在乎它，也不會擋住自己。
    expect(command).toEqual({ type: 'dev.playKnight', hex: null });
    const outcome = applyCommand(state, 'p1', command as Command, seededRng(1));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(shipsToSite(outcome.state, s)).toBe(2); // NW、NE 各一艘
  });

  it('the hook returns one candidate scored by what it frees', () => {
    const { state } = blockedRoute('preroll', 'blocking', SHIP_HAND);
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
    const candidates = seafarersPreroll(turn);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.item).toEqual({ type: 'dev.playKnight', hex: null });
    expect(candidates[0]!.score).toBeGreaterThan(5);
  });

  it('easy leaves the pirate alone (same as base)', () => {
    const { state } = blockedRoute('preroll', 'blocking', SHIP_HAND);
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1', 'easy'), 'easy');
    expect(seafarersPreroll(turn)).toEqual([]);
    expect(decide(state, 'p1', 'easy')).toEqual({ type: 'turn.roll' });
  });

  it('does nothing without a knight, without a blocking pirate, or without the pirate on the board', () => {
    const noKnight = blockedRoute('preroll', 'blocking', SHIP_HAND);
    noKnight.state.players[0]!.devCards = [];
    expect(decide(noKnight.state, 'p1', 'standard')).toEqual({ type: 'turn.roll' });

    const far = blockedRoute('preroll', 'blocking', SHIP_HAND);
    far.state.board.pirate = hex(far.state, 0, 3); // 與航線無關的海格
    expect(seafarersPreroll(turnContext(viewOf(far.state, 'p1'), ctxFor('p1'), 'standard'))).toEqual([]);
    expect(decide(far.state, 'p1', 'standard')).toEqual({ type: 'turn.roll' });

    const frame = blockedRoute('preroll', 'frame', SHIP_HAND);
    expect(decide(frame.state, 'p1', 'standard')).toEqual({ type: 'turn.roll' });

    // 已經沒有船可造：航線不存在，海盜擋不住什麼。
    const noShips = blockedRoute('preroll', 'blocking', SHIP_HAND);
    fillShips(noShips.state, 'p1', 15);
    expect(seafarersPreroll(turnContext(viewOf(noShips.state, 'p1'), ctxFor('p1'), 'standard'))).toEqual([]);
  });

  it('without ships left there is no route for the pirate to block', () => {
    const { state } = blockedRoute('preroll', 'blocking', SHIP_HAND);
    const view = viewOf(state, 'p1');
    expect(seafarersPreroll(turnContext(view, ctxFor('p1'), 'standard'))).toHaveLength(1);
    // 同一個盤面，但這個座位的船已經用完（profile 的船數設成 0）：沒有船可造，海盜擋不住什麼。
    // 另建一個 turn：經濟（含剩餘的船）在第一次讀取時才算並快取。
    const turn = turnContext(view, ctxFor('p1'), 'standard');
    const spent = Object.create(turn, {
      model: { value: { ...turn.model, profile: { ...turn.model.profile, pieces: { ...turn.model.profile.pieces, ships: 0 } } } },
    }) as TurnContext;
    expect(seafarersPreroll(spent)).toEqual([]);
    expect(seafarersBanditCandidates(spent, 'knight').map((candidate) => candidate.item)).not.toContain(null);
  });

  it('a hex that still blocks the route frees nothing, however much it pays', () => {
    // 海盜在 (2,-1)，擋住直達的航線。p2 領先，船的開放端在 (2,0) 的 NE 邊：偷牌與封鎖前線讓 (2,0) 的
    // 分數最高，但放過去仍然擋住 p1（relief 幾乎為 0）；外框與不擋路的海格才有完整的 relief。
    const { state, sea } = blockedRoute('preroll', 'blocking', SHIP_HAND);
    state.board.pirate = hex(state, 2, -1);
    ship(state, 'p2', side(state, 2, 0, 1));
    giveHand(state, 'p2', { lumber: 3, brick: 3, wool: 2 });
    state.players[1]!.bonusPoints = 9;
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
    const options = pirateOptions(turn);
    const top = options.reduce((a, b) => (b.score > a.score ? b : a));
    expect(top.target).toBe(sea);
    const frame = options.find((option) => option.target === null)!;
    expect(frame.relief).toBeGreaterThan(5);
    expect(top.relief).toBeLessThan(2);
    // 不擋路的海格（(2,1)）與外框的 relief 相同。
    expect(options.find((option) => option.target === hex(state, 2, 1))!.relief).toBe(frame.relief);
  });

  it('does not spend the knight when leaving the pirate hex releases a bigger front', () => {
    // 同一個盤面：海盜在 (2,-1) 正封鎖領先的 p2（它的前線邊鄰接 (2,-1)）。外框能解除 p1 的航線（relief > 5），
    // 但離開 (2,-1) 就放開 p2 的前線，淨值低於門檻，所以不打騎士。
    const { state } = blockedRoute('preroll', 'blocking', SHIP_HAND);
    state.board.pirate = hex(state, 2, -1);
    ship(state, 'p2', side(state, 2, 0, 1));
    giveHand(state, 'p2', { lumber: 3, brick: 3, wool: 2 });
    state.players[1]!.bonusPoints = 9;
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
    const frame = pirateOptions(turn).find((option) => option.target === null)!;
    expect(frame.relief).toBeGreaterThanOrEqual(5);
    expect(frame.net).toBeLessThan(5);
    expect(seafarersPreroll(turn)).toEqual([]);
    expect(decide(state, 'p1', 'standard')).toEqual({ type: 'turn.roll' });
    // 對照：沒有 p2 的前線可放開時，同樣的 relief 會打騎士。
    const alone = blockedRoute('preroll', 'blocking', SHIP_HAND);
    alone.state.board.pirate = hex(alone.state, 2, -1);
    expect(decide(alone.state, 'p1', 'standard')).toEqual({ type: 'dev.playKnight', hex: null });
  });

  it('sends the knight to a raid target when the released front is outweighed, judging the net by the real hand', () => {
    // 海盜在 (2,-1) 擋住 p1，也正封鎖領先的 p2（p2 的船在 (2,0)｜(2,-1) 之間）。p3 的船在 (3,1) 旁邊，手上有牌。
    // 離開 (2,-1) 會放開 p2 的前線；p3 這個可偷的格子在扣掉它之後的淨值剛好過門檻（真實手牌：約 6）。
    const lead = (bonus: number) => {
      const { state } = blockedRoute('preroll', 'blocking', SHIP_HAND);
      state.board.pirate = hex(state, 2, -1);
      ship(state, 'p2', side(state, 2, 0, 1));
      giveHand(state, 'p2', { lumber: 3, brick: 3, wool: 2 });
      state.players[1]!.bonusPoints = bonus;
      ship(state, 'p3', side(state, 3, 1, 3));
      giveHand(state, 'p3', { lumber: 2, brick: 2, wool: 1 });
      return state;
    };
    const turn = turnContext(viewOf(lead(8), 'p1'), ctxFor('p1'), 'standard');
    const raid = pirateOptions(turn).filter((option) => option.target !== null && option.relief > 5 && option.net > 5);
    expect(raid.map((option) => option.target)).toEqual([hex(lead(8), 2, 1), hex(lead(8), 3, 1)]);
    const candidates = seafarersPreroll(turn);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.item).toEqual({ type: 'dev.playKnight', hex: raid[0]!.target });
    expect(decide(lead(8), 'p1', 'standard')).toEqual({ type: 'dev.playKnight', hex: raid[0]!.target });
    // p2 再領先一些：放開的前線更值錢，淨值掉到門檻以下，不打騎士。
    const ahead = turnContext(viewOf(lead(10), 'p1'), ctxFor('p1'), 'standard');
    expect(pirateOptions(ahead).some((option) => option.relief > 5 && option.net > 5)).toBe(false);
    expect(seafarersPreroll(ahead)).toEqual([]);
  });

  it('the frame net is judged on the real hand: a front it releases that still leaves enough goes to the frame', () => {
    // 同一個擋路與 p2 的前線，但 p2 領先得少（放開的前線較小），而且沒有 p3 可偷：外框與所有不擋路的海格
    // 淨值都過門檻（真實手牌：外框約 5.6），外框的放置分數最高，騎士打在外框。
    const { state } = blockedRoute('preroll', 'blocking', SHIP_HAND);
    state.board.pirate = hex(state, 2, -1);
    ship(state, 'p2', side(state, 2, 0, 1));
    giveHand(state, 'p2', { lumber: 3, brick: 3, wool: 2 });
    state.players[1]!.bonusPoints = 3;
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
    const options = pirateOptions(turn);
    const frame = options.find((option) => option.target === null)!;
    expect(frame.net).toBeGreaterThanOrEqual(5);
    expect(frame.net).toBeLessThan(6);
    expect(options.filter((option) => option.target !== null && option.relief > 5 && option.net > 5).length).toBeGreaterThan(3);
    expect(seafarersPreroll(turn).map((candidate) => candidate.item)).toEqual([{ type: 'dev.playKnight', hex: null }]);
  });

  it('does not spend the knight just to raid or block a rival when nothing of mine is in the way', () => {
    // 海盜不在盤面上，p2 領先、船端旁的前線很值錢（淨值夠大），但這張騎士解除不了 p1 的任何封鎖。
    const { state } = blockedRoute('preroll', 'frame', SHIP_HAND);
    ship(state, 'p2', side(state, 2, 0, 0));
    giveHand(state, 'p2', { lumber: 3, brick: 3, wool: 2 });
    state.players[1]!.bonusPoints = 5;
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
    const rich = pirateOptions(turn).filter((option) => option.net >= 5);
    expect(rich.length).toBeGreaterThan(0);
    for (const option of rich) expect(option.relief).toBeLessThanOrEqual(0);
    expect(seafarersPreroll(turn)).toEqual([]);
    expect(decide(state, 'p1', 'standard')).toEqual({ type: 'turn.roll' });
  });

  it('plays the knight on the robber, not the pirate, when the robber presses my city', () => {
    // 強盜壓住自己的城市（(1,0) 點數 9），海盜同時擋路：移開強盜的收益遠大於解除海盜，
    // 所以是強盜被移走，海盜留在原處。
    const { state, sea } = blockedRoute('preroll', 'blocking', SHIP_HAND);
    settle(state, 'p1', corner(state, 1, 0, 2), true);
    state.board.robber = hex(state, 1, 0);
    const view = viewOf(state, 'p1');
    const command = decide(state, 'p1', 'standard') as { type: string; hex: number | null };
    expect(command.type).toBe('dev.playKnight');
    expect(command.hex).not.toBeNull();
    expect(isSea(view, command.hex)).toBe(false);
    expect(command.hex).not.toBe(hex(state, 1, 0));
    const outcome = applyCommand(state, 'p1', command as Command, seededRng(1));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.state.board.robber).toBe(command.hex);
      expect(outcome.state.board.pirate).toBe(sea);
    }
    // 每個海盜候選都因為放棄移強盜而低於 0。
    const turn = turnContext(view, ctxFor('p1'), 'standard');
    for (const candidate of seafarersBanditCandidates(turn, 'knight')) expect(candidate.score).toBeLessThan(0);
  });

  it('does not consume the rng', () => {
    const { state } = blockedRoute();
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1', 'standard', 5), 'standard');
    seafarersPreroll(turn);
    expect(turn.rng.int(1000)).toBe(seededRng(5).int(1000));
  });
});

// ===========================================================================
// banditCandidates：強盜與海盜一起評分
// ===========================================================================

describe('banditCandidates: robber and pirate scored together', () => {
  /** 7 點：p1 擲出 7，進入 moveRobber。 */
  function sevenOn(state: GameState): GameState {
    state.turn.phase = 'preroll';
    state.players[0]!.devCards = [];
    return act(state, 'p1', { type: 'turn.roll' }, SEVEN()).state;
  }

  /**
   * p2 的船在 (2,0) 與島 3 的金礦 (3,0) 之間（只有 (2,0) 一個海格可以偷到它），而且手上有牌；
   * 其他地方什麼也沒有。`withMyRoute` 為真時 p1 的聚落在 A，(2,0) 剛好在 p1 的航線上。
   */
  function raidable(withMyRoute: boolean, hand: Partial<Record<Resource, number>> = {}) {
    const { state, ...rest } = blockedRoute('preroll', 'frame', hand);
    if (!withMyRoute) state.board.buildings = state.board.buildings.map(() => null);
    ship(state, 'p2', side(state, 2, 0, 0));
    giveHand(state, 'p2', { lumber: 2, brick: 2, wool: 1 });
    return { state: sevenOn(state), ...rest };
  }

  it('moves the pirate to the frame when it blocks me and nothing is better', () => {
    const { state } = blockedRoute();
    const rolled = sevenOn(state);
    const view = viewOf(rolled, 'p1');
    expect(view.pending).toMatchObject({ kind: 'moveRobber', actor: 'p1', cause: 'seven' });
    const command = heuristicPolicy('standard').decide(view, ctxFor('p1'));
    expect(command).toEqual({ type: 'pending.moveRobber', hex: null });
    expectAccepted(rolled, 'p1', command);
  });

  it('easy only moves the robber', () => {
    const { state } = blockedRoute();
    const rolled = sevenOn(state);
    const view = viewOf(rolled, 'p1');
    for (const seed of [1, 2, 3, 4, 5]) {
      const command = heuristicPolicy('easy').decide(view, ctxFor('p1', 'easy', seed));
      expect(command).toMatchObject({ type: 'pending.moveRobber' });
      const target = (command as { hex: number | null }).hex;
      expect(target).not.toBeNull();
      expect(isSea(view, target)).toBe(false);
      expectAccepted(rolled, 'p1', command);
    }
    const turn = turnContext(view, ctxFor('p1', 'easy'), 'easy');
    expect(seafarersBanditCandidates(turn, 'seven')).toEqual([]);
  });

  it('a target that robs someone beats the frame', () => {
    const { state } = blockedRoute();
    ship(state, 'p2', side(state, 3, 1, 3)); // (3,1) 與 (2,1) 之間：離 p1 的航線很遠
    giveHand(state, 'p2', { lumber: 2, brick: 2, wool: 1 });
    const rolled = sevenOn(state);
    const view = viewOf(rolled, 'p1');
    const command = heuristicPolicy('standard').decide(view, ctxFor('p1')) as { type: string; hex: number | null };
    expect(command.type).toBe('pending.moveRobber');
    expect(isSea(view, command.hex)).toBe(true);
    // 離開 (2,0)：海盜不能再擋住自己；而且挑的是有人可偷的格子。
    const outcome = applyCommand(rolled, 'p1', command as Command, seededRng(1));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.state.pending).toMatchObject({ kind: 'steal', candidates: ['p2'] });
      expect(shipsToSite(outcome.state, corner(rolled, 2, 0, 5))).toBe(2);
    }
  });

  it('raids a rival when nothing of mine is in the way', () => {
    const { state, sea } = raidable(false);
    const view = viewOf(state, 'p1');
    const command = heuristicPolicy('standard').decide(view, ctxFor('p1')) as { type: string; hex: number | null };
    expect(command.type).toBe('pending.moveRobber');
    expect(command.hex).toBe(sea);
    const outcome = applyCommand(state, 'p1', command as Command, seededRng(1));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.state.pending).toMatchObject({ kind: 'steal', actor: 'p1', candidates: ['p2'] });
  });

  it('does not put the pirate on my own route to a rival', () => {
    // 與上一個案例相同的船，但這次 p1 的聚落在 A：(2,0) 在 p1 的航線上，放過去會擋住自己
    // （最短航線由 2 艘變 4 艘），扣掉的分數比偷牌多。pirate 改去只封鎖 p2 前線、不擋自己的 (2,1)。
    const { state, sea, s } = raidable(true);
    const view = viewOf(state, 'p1');
    const turn = turnContext(view, ctxFor('p1'), 'standard');
    const scores = new Map(seafarersBanditCandidates(turn, 'seven').map((candidate) => [candidate.item, candidate.score]));
    expect(scores.get(sea)).toBeLessThan(0);
    const command = heuristicPolicy('standard').decide(view, ctxFor('p1')) as { type: string; hex: number | null };
    expect(command.type).toBe('pending.moveRobber');
    expect(command.hex).toBe(hex(state, 2, 1));
    const outcome = applyCommand(state, 'p1', command as Command, seededRng(1));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(shipsToSite(outcome.state, s)).toBe(2);
  });

  it('does not put the pirate on its own route either when the hand is short (the placement does not shrink with the hand)', () => {
    // 放下的海盜會停在盤面上好幾個回合：擋住航線的損失看的是之後造得起船的價值，不是此刻的手牌。
    // 手牌少時 relief（打騎士用）會縮到幾乎為 0，但放置的分數與決策必須和有造船手牌時相同。
    let rich: number | undefined;
    for (const [name, hand] of [['ship hand', SHIP_HAND], ['one ship', { lumber: 1, wool: 1 }], ['grain', { grain: 1 }], ['empty', {}]] as const) {
      const { state, sea, s } = raidable(true, hand);
      const view = viewOf(state, 'p1');
      const turn = turnContext(view, ctxFor('p1'), 'standard');
      const score = new Map(seafarersBanditCandidates(turn, 'seven').map((candidate) => [candidate.item, candidate.score])).get(sea)!;
      expect(score, name).toBeLessThan(0);
      rich ??= score;
      expect(score, name).toBeCloseTo(rich, 9);
      const command = heuristicPolicy('standard').decide(view, ctxFor('p1')) as { type: string; hex: number | null };
      expect(command, name).toEqual({ type: 'pending.moveRobber', hex: hex(state, 2, 1) });
      const outcome = applyCommand(state, 'p1', command as Command, seededRng(1));
      expect(outcome.ok, name).toBe(true);
      if (outcome.ok) expect(shipsToSite(outcome.state, s), name).toBe(2);
    }
  });

  it('moves a pirate that blocks the route on a 7 even when the hand is short', () => {
    // 反方向：手牌少時 unblock 也不縮水，擲出 7 照樣把擋路的海盜移走（外框，不擋住自己）。
    let rich: number | undefined;
    for (const [name, hand] of [['ship hand', SHIP_HAND], ['one ship', { lumber: 1, wool: 1 }], ['grain', { grain: 1 }], ['empty', {}]] as const) {
      const { state, s } = blockedRoute('preroll', 'blocking', hand);
      const rolled = sevenOn(state);
      const view = viewOf(rolled, 'p1');
      const frame = seafarersBanditCandidates(turnContext(view, ctxFor('p1'), 'standard'), 'seven').find((candidate) => candidate.item === null)!;
      expect(frame.score, name).toBeGreaterThan(5);
      rich ??= frame.score;
      expect(frame.score, name).toBeCloseTo(rich, 9);
      const command = heuristicPolicy('standard').decide(view, ctxFor('p1'));
      expect(command, name).toEqual({ type: 'pending.moveRobber', hex: null });
      const outcome = applyCommand(rolled, 'p1', command as Command, seededRng(1));
      expect(outcome.ok, name).toBe(true);
      if (outcome.ok) expect(shipsToSite(outcome.state, s), name).toBe(2);
    }
  });

  it('a strong robber target outweighs the pirate', () => {
    const { state } = raidable(false);
    settle(state, 'p2', corner(state, 0, -1, 0), true); // p2 的城市在 (0,-1)（點數 6）
    state.pending = null;
    state.turn.phase = 'preroll';
    state.turn.seat = 0;
    const rolled = act(state, 'p1', { type: 'turn.roll' }, SEVEN()).state;
    const view = viewOf(rolled, 'p1');
    const command = heuristicPolicy('standard').decide(view, ctxFor('p1')) as { type: string; hex: number | null };
    expect(command.type).toBe('pending.moveRobber');
    expect(isSea(view, command.hex)).toBe(false);
    expect(command.hex).not.toBeNull();
    // 壓的是 p2 的城市所在的格子之一。
    const model = boardModel(view, 'p1');
    expect(model.hexVertices[command.hex!]).toContain(corner(state, 0, -1, 0));
    expectAccepted(rolled, 'p1', command);
  });

  it('moves the robber, not the pirate, when both block me and the robber costs more', () => {
    // M-2：p1 的城市在 (1,0)，強盜壓在上面（被擋 8 點），海盜同時擋住航線。
    // 反過來只有海盜擋路時，仍然移海盜：見上面的 frame 案例（強盜在沙漠，沒有壓住任何東西）。
    const { state } = blockedRoute();
    settle(state, 'p1', corner(state, 1, 0, 2), true);
    state.board.robber = hex(state, 1, 0);
    const rolled = sevenOn(state);
    const view = viewOf(rolled, 'p1');
    const command = heuristicPolicy('standard').decide(view, ctxFor('p1')) as { type: string; hex: number | null };
    expect(command.type).toBe('pending.moveRobber');
    expect(command.hex).not.toBeNull();
    expect(isSea(view, command.hex)).toBe(false);
    expect(command.hex).not.toBe(hex(state, 1, 0));
    expectAccepted(rolled, 'p1', command);
    // 外框仍是海盜中最好的，但放棄移強盜的收益之後，低於任何強盜目標（0）。
    const candidates = seafarersBanditCandidates(turnContext(view, ctxFor('p1'), 'standard'), 'seven');
    expect(candidates.at(-1)!.item).toBeNull();
    expect(candidates.at(-1)!.score).toBeLessThan(0);
  });

  it('keeps the robber where it already hurts a rival, and moves the pirate instead', () => {
    // 強盜壓著 p2 的城市：把它移走等於放掉這個收益，所以改移海盜（去哪裡都沒有損失）。
    const state = emptySeafarersGame(4, 0, 'preroll');
    settle(state, 'p2', corner(state, 0, -1, 0), true);
    state.board.robber = hex(state, 0, -1);
    const rolled = sevenOn(state);
    const view = viewOf(rolled, 'p1');
    const command = heuristicPolicy('standard').decide(view, ctxFor('p1')) as { type: string; hex: number | null };
    expect(command.type).toBe('pending.moveRobber');
    expect(isSea(view, command.hex)).toBe(true);
    const outcome = applyCommand(rolled, 'p1', command as Command, seededRng(1));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.state.board.robber).toBe(hex(state, 0, -1));
  });

  it('only offers legal pirate targets, and the frame only while the pirate blocks me', () => {
    const blocked = blockedRoute();
    const view = viewOf(sevenOn(blocked.state), 'p1');
    const legal = moduleHints(view.hints, 'seafarers')!.pirateTargets;
    const turn = turnContext(view, ctxFor('p1'), 'standard');
    const candidates = seafarersBanditCandidates(turn, 'seven');
    expect(candidates.length).toBeGreaterThan(0);
    for (const candidate of candidates) expect(legal).toContain(candidate.item);
    expect(candidates.at(-1)!.item).toBeNull();
    // 外框的分數＝解除封鎖的價值＋微小偏好，高於任何不擋路的海格。
    const frame = candidates.at(-1)!.score;
    for (const candidate of candidates.slice(0, -1)) expect(candidate.score).toBeLessThan(frame);

    const free = blockedRoute('preroll', 'frame');
    const freeTurn = turnContext(viewOf(sevenOn(free.state), 'p1'), ctxFor('p1'), 'standard');
    const freeCandidates = seafarersBanditCandidates(freeTurn, 'seven');
    expect(freeCandidates.length).toBeGreaterThan(0);
    expect(freeCandidates.map((candidate) => candidate.item)).not.toContain(null);

    // 海盜在盤面上、但不擋路（(0,3)）：外框是合法的目標，卻不是候選。
    const far = blockedRoute();
    far.state.board.pirate = hex(far.state, 0, 3);
    const farView = viewOf(sevenOn(far.state), 'p1');
    expect(moduleHints(farView.hints, 'seafarers')!.pirateTargets).toContain(null);
    const farCandidates = seafarersBanditCandidates(turnContext(farView, ctxFor('p1'), 'standard'), 'seven');
    expect(farCandidates.length).toBeGreaterThan(0);
    expect(farCandidates.map((candidate) => candidate.item)).not.toContain(null);
  });

  it('gives no candidates without hints, and the cause does not change them', () => {
    const view = viewOf(sevenOn(blockedRoute().state), 'p1');
    const bare = turnContext({ ...clone(view), hints: undefined }, ctxFor('p1'), 'standard');
    expect(seafarersBanditCandidates(bare, 'seven')).toEqual([]);
    const turn = turnContext(view, ctxFor('p1'), 'standard');
    expect(seafarersBanditCandidates(turn, 'knight')).toEqual(seafarersBanditCandidates(turn, 'seven'));
  });

  it('is deterministic and does not touch the rng', () => {
    const view = viewOf(sevenOn(blockedRoute().state), 'p1');
    const turn = turnContext(view, ctxFor('p1', 'standard', 3), 'standard');
    const first = seafarersBanditCandidates(turn, 'seven');
    expect(seafarersBanditCandidates(turn, 'seven')).toEqual(first);
    expect(turn.rng.int(1000)).toBe(seededRng(3).int(1000));
    const command = heuristicPolicy('standard').decide(view, ctxFor('p1', 'standard', 3));
    expect(heuristicPolicy('standard').decide(view, ctxFor('p1', 'standard', 3))).toEqual(command);
  });
});

// ===========================================================================
// 海盜分數的組成：偷牌、對手前線、領先係數、現況的基準
// ===========================================================================

describe('pirate scoring: raids, fronts, lead and the status quo', () => {
  /** 沒有任何建築的盤面，p1 擲出 7；`setup` 在擲骰前佈置，`pirate` 是海盜目前的位置。 */
  function quiet(setup: (state: GameState) => void = () => {}, pirate: [number, number] | null = null): GameState {
    const state = emptySeafarersGame(4, 0, 'preroll');
    state.board.pirate = pirate === null ? null : hex(state, pirate[0], pirate[1]);
    setup(state);
    return act(state, 'p1', { type: 'turn.roll' }, SEVEN()).state;
  }

  function scoresOf(state: GameState): Map<number | null, number> {
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
    return new Map(seafarersBanditCandidates(turn, 'seven').map((candidate) => [candidate.item, candidate.score]));
  }

  const expectSame = (a: Map<number | null, number>, b: Map<number | null, number>): void => {
    expect([...a.keys()]).toEqual([...b.keys()]);
    for (const [key, value] of a) expect(b.get(key)).toBeCloseTo(value, 9);
  };

  it('a pirate can rob ships, not roads', () => {
    const edge = (s: GameState) => side(s, 2, 0, 3); // (1,0)｜(2,0)：沿岸，道路或船都能放
    const bare = scoresOf(quiet());
    const withRoad = scoresOf(quiet((s) => { road(s, 'p2', edge(s)); giveHand(s, 'p2', { lumber: 3, brick: 3 }); }));
    const withShip = scoresOf(quiet((s) => { ship(s, 'p2', edge(s)); giveHand(s, 'p2', { lumber: 3, brick: 3 }); }));
    const sea = hex(emptySeafarersGame(4), 2, 0);
    expectSame(withRoad, bare);
    expect(withShip.get(sea)).toBeGreaterThan(bare.get(sea)!);
  });

  it('only the open end of a ship is a front, not a settlement or a closed end', () => {
    const bare = scoresOf(quiet());
    const a = (s: GameState) => corner(s, 1, 0, 5);
    // 只有聚落（p2 的建築面向 (2,0) 與 (2,-1)）：沒有船就沒有前線。
    const settled = scoresOf(quiet((s) => settle(s, 'p2', a(s))));
    expectSame(settled, bare);
    // 船接在聚落上：靠聚落的一端是封閉的，只有另一端（面向 (2,-1) 北邊）才是前線。
    const withShip = scoresOf(quiet((s) => { settle(s, 'p2', a(s)); ship(s, 'p2', side(s, 1, 0, 1)); }));
    const sea = hex(emptySeafarersGame(4), 2, 0);
    const north = hex(emptySeafarersGame(4), 2, -1);
    expect(withShip.get(sea)).toBe(bare.get(sea));
    expect(withShip.get(north)).toBeGreaterThan(bare.get(north)!);
  });

  it('the steal bonus of the hex the robber sits on is not part of the status quo', () => {
    // 強盜在 (4,-2)（山脈 2 號，1 點），p2 的聚落（7 張牌）在旁邊，p3（1 張牌）的聚落在 (-2,0) 一帶。
    // 強盜留在原處偷不到牌，所以最佳的強盜移動是去偷 p3，而不是把海盜移到一個沒有作用的海格。
    const state = quiet((s) => {
      settle(s, 'p2', 18);
      settle(s, 'p3', 38);
      giveHand(s, 'p2', { lumber: 2, brick: 2, wool: 1, grain: 1, ore: 1 });
      giveHand(s, 'p3', { lumber: 1 });
      s.board.robber = 10;
    });
    const view = viewOf(state, 'p1');
    const model = boardModel(view, 'p1');
    expect(model.hexVertices[10]).toContain(18);
    expect(model.hexVertices[18]).toContain(38);
    const command = heuristicPolicy('standard').decide(view, ctxFor('p1')) as { type: string; hex: number | null };
    expect(command.type).toBe('pending.moveRobber');
    expect(isSea(view, command.hex)).toBe(false);
    expect(command.hex).toBe(18);
    const outcome = applyCommand(state, 'p1', command as Command, seededRng(1));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.state.pending).toMatchObject({ kind: 'steal', candidates: ['p3'] });
  });

  it('the middle of a ship chain is not a front', () => {
    // 兩艘船在一個全是海的路口 M 相連；M 還有第三條空的海邊（(2,-2)｜(2,-3)），但它不是船的開放端。
    const chain = (extra: boolean) =>
      scoresOf(
        quiet((s) => {
          ship(s, 'p2', side(s, 1, -2, 0));
          if (extra) ship(s, 'p2', side(s, 1, -2, 1));
          s.players[1]!.bonusPoints = 2;
        }),
      ).get(hex(emptySeafarersGame(4), 2, -2))!;
    const single = chain(false); // 只有一艘：M 是開放端，第三條邊是前線
    const linked = chain(true); // 兩艘：M 被自己的船接住，不再是前線
    expect(linked).toBeGreaterThan(0);
    expect(linked).toBeLessThan(single);
  });

  it('weighs a rival front by how far ahead the rival is', () => {
    const front = (bonus: number) =>
      scoresOf(quiet((s) => { ship(s, 'p2', side(s, 2, 0, 0)); s.players[1]!.bonusPoints = bonus; })).get(hex(emptySeafarersGame(4), 2, 0))!;
    const level = front(0);
    const ahead = front(3);
    const winning = front(11); // 離勝利 3 分以內：另外加權
    expect(level).toBeGreaterThan(0);
    expect(ahead).toBeGreaterThan(level);
    expect(winning).toBeGreaterThan(ahead);
  });

  it('counts the fronts the pirate blocks now, and charges for leaving them', () => {
    // 海盜在 (2,0)，p2 的船端旁邊的前線邊都被它擋著；p1 沒有航線。
    const state = quiet((s) => { ship(s, 'p2', side(s, 2, 0, 0)); s.players[1]!.bonusPoints = 3; }, [2, 0]);
    const scores = scoresOf(state);
    const neutral = scores.get(hex(state, 0, 3))!;
    const sea = hex(state, 2, 1);
    // 離開 (2,0) 就放開了 p2 的前線：沒有任何作用的海格因此是負的。
    expect(neutral).toBeLessThan(0);
    // (2,1) 鄰接 p2 的兩條前線邊，其中一條現在被海盜擋著；以海盜不在的盤面計算才算得到。
    expect(scores.get(sea)! - neutral).toBeGreaterThan(5);
    // 負分不會贏過強盜：仍然移強盜。
    const view = viewOf(state, 'p1');
    const command = heuristicPolicy('standard').decide(view, ctxFor('p1')) as { type: string; hex: number | null };
    expect(command.type).toBe('pending.moveRobber');
    expect(isSea(view, command.hex)).toBe(false);
  });
});

describe('pirate route: the island plan the bot would follow', () => {
  const withPirate = (model: BoardModel, hexIndex: number | null): BoardModel => ({
    ...model,
    view: { ...model.view, board: { ...model.view.board, pirate: hexIndex } },
  });
  /** SF-2a 的島嶼聚落計畫（bot 實際在走的那一份）最好的一個。 */
  const bestIslandPlan = (turn: TurnContext, model: BoardModel) =>
    islandSettlementPlans({ model, level: turn.level, base: turn.economy })[0];
  const planScore = (turn: TurnContext, model: BoardModel): number => (bestIslandPlan(turn, model)?.score ?? 0) / PIP_VALUE;

  it('the frame frees exactly the drop of the best island plan, in weighted pips', () => {
    const { state } = blockedRoute('preroll', 'blocking', SHIP_HAND);
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
    const free = bestIslandPlan(turn, withPirate(turn.model, null))!;
    const now = bestIslandPlan(turn, turn.model)!;
    expect(free.kind).toBe(ISLAND_SETTLEMENT);
    // 海盜把計畫逼到另一個目標與更長的航線。
    expect(now.vertex).not.toBe(free.vertex);
    expect(now.ships!.length).toBeGreaterThan(free.ships!.length);
    const drop = (free.score - now.score) / PIP_VALUE;
    expect(drop).toBeGreaterThan(5);
    const frame = pirateOptions(turn).find((option) => option.target === null)!;
    expect(frame.relief).toBeCloseTo(drop, 9);
  });

  it('every hex frees what the plan gains by moving the pirate there', () => {
    const { state } = blockedRoute('preroll', 'blocking', SHIP_HAND);
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
    const options = pirateOptions(turn).filter((option) => option.target !== null);
    expect(options.length).toBeGreaterThan(5);
    const now = planScore(turn, turn.model);
    let blocking = 0;
    for (const option of options) {
      const there = planScore(turn, withPirate(turn.model, option.target));
      expect(option.relief, `hex ${option.target}`).toBeCloseTo(there - now, 9);
      if (there <= now + 1e-9) blocking += 1;
    }
    // 其中有仍然擋路（或更糟）的海格，也有完全解除的。
    expect(blocking).toBeGreaterThan(0);
    expect(options.some((option) => option.relief > 5)).toBe(true);
  });

  it('net is the relief plus what the hex itself gains: a partly blocking hex pays its loss once', () => {
    // 沒有對手：不擋路的海格沒有偷牌、前線，net 就是 relief；擋住一部分航線的海格（損失 > 0）也一樣，
    // 損失只在 relief 與 net 各算一次（不是漏掉，也不是重複）。
    const state = emptySeafarersGame(4, 0, 'preroll');
    settle(state, 'p1', corner(state, 1, 0, 0));
    state.board.pirate = hex(state, 2, 0);
    state.players[0]!.devCards = ['knight'];
    giveHand(state, 'p1', SHIP_HAND);
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
    const options = pirateOptions(turn);
    const frame = options.find((option) => option.target === null)!;
    const hexes = options.filter((option) => option.target !== null);
    expect(hexes.some((option) => frame.relief - option.relief > 0.1 && option.relief > 5)).toBe(true);
    for (const option of hexes) expect(option.net, `hex ${option.target}`).toBeCloseTo(option.relief, 9);
    expect(frame.net).toBeCloseTo(frame.relief + 0.1, 9);
  });

  it('uses the bot ship limit: a four-ship detour still counts as a route', () => {
    const probe = blockedRoute('preroll', 'blocking', SHIP_HAND);
    const t0 = turnContext(viewOf(probe.state, 'p1'), ctxFor('p1'), 'standard');
    const plans = islandSettlementPlans({ model: t0.model, level: 'standard', base: t0.economy });
    // 海盜擋著時：一個三艘船的目標，加上兩個要四艘船的（它們是前者的延伸）。
    expect(plans.slice(0, 3).map((plan) => plan.ships!.length)).toEqual([3, 4, 4]);
    // 另一個四艘船的目標被 p2 占走，它與三艘船的目標相鄰（距離規則）：只剩下要四艘船的繞路。
    const { state } = blockedRoute('preroll', 'blocking', SHIP_HAND);
    settle(state, 'p2', plans[2]!.vertex!);
    const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
    const now = bestIslandPlan(turn, turn.model)!;
    const free = bestIslandPlan(turn, withPirate(turn.model, null))!;
    expect(now.vertex).toBe(plans[1]!.vertex);
    expect(now.ships).toHaveLength(4);
    expect(free.ships!.length).toBeLessThan(4);
    const frame = pirateOptions(turn).find((option) => option.target === null)!;
    expect(frame.relief).toBeGreaterThan(5);
    expect(frame.relief).toBeCloseTo((free.score - now.score) / PIP_VALUE, 9);
  });

  it('the knight looks at the real hand, the placement at a hand that can pay (two scales, by design)', () => {
    const rich = blockedRoute('preroll', 'blocking', SHIP_HAND).state;
    const poor = blockedRoute().state;
    const frameOf = (state: GameState) => {
      const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
      return { turn, frame: pirateOptions(turn).find((option) => option.target === null)! };
    };
    const a = frameOf(rich);
    const b = frameOf(poor);
    // 打騎士（relief）：湊不出船的手牌，限制你的不是海盜（ETA 很長，計畫分數趨近 0），不值得動用騎士。
    expect(a.frame.relief).toBeGreaterThan(5);
    expect(b.frame.relief).toBeLessThan(1);
    expect(b.frame.relief).toBeCloseTo(planScore(b.turn, withPirate(b.turn.model, null)) - planScore(b.turn, b.turn.model), 9);
    expect(seafarersPreroll(a.turn)).toHaveLength(1);
    expect(seafarersPreroll(b.turn)).toEqual([]);
    // 放置（score）：與手牌無關，等於「付得起」時計畫分數 value / (1 + 船數 × ETA_PER_SHIP) 的落差，外框再加微小偏好。
    const full = { lumber: 9, brick: 9, wool: 9, grain: 9, ore: 9 };
    const payable = (turn: TurnContext, model: BoardModel): number => {
      const plans = islandSettlementPlans({ model, level: turn.level, base: { ...turn.economy, hand: full } });
      for (const plan of plans) expect(plan.score).toBeCloseTo(plan.value / (1 + plan.ships!.length * ETA_PER_SHIP), 12);
      return (plans[0]?.score ?? 0) / PIP_VALUE;
    };
    for (const { turn, frame } of [a, b]) {
      const drop = payable(turn, withPirate(turn.model, null)) - payable(turn, turn.model);
      expect(drop).toBeGreaterThan(5);
      expect(frame.score).toBeCloseTo(drop + 0.1, 9);
    }
    expect(a.frame.score).toBeCloseTo(b.frame.score, 9);
  });
});

// ===========================================================================
// setup：登島加權與「路或船」
// ===========================================================================

describe('setup: islands and ships', () => {
  const setupView = () => viewOf(seafarersGame(4).state, 'p1');

  describe('islandSetupBonus', () => {
    it('rewards coast spots that reach an island within 3 ships, and nothing else', () => {
      const { state } = seafarersGame(4);
      const view = viewOf(state, 'p1');
      const turn = turnContext(view, ctxFor('p1'), 'standard');
      const coast = corner(state, 1, 0, 5); // 面向 (2,0)：2 艘船到島 3 的金礦邊
      const inland = corner(state, -2, 1, 1); // 主島內陸，離任何小島都超過 3 艘
      expect(view.hints!.legalSettlements).toContain(coast);
      expect(view.hints!.legalSettlements).toContain(inland);
      expect(islandSetupBonus(turn, coast)).toBeGreaterThan(3);
      expect(islandSetupBonus(turn, inland)).toBe(0);
      for (const vertex of view.hints!.legalSettlements) expect(islandSetupBonus(turn, vertex)).toBeGreaterThanOrEqual(0);
    });

    it('is worth less once the island bonus is already taken, and discounts distance', () => {
      const { state } = seafarersGame(4);
      const view = viewOf(state, 'p1');
      const coast = corner(state, 1, 0, 5);
      const open = islandSetupBonus(turnContext(view, ctxFor('p1'), 'standard'), coast);
      const taken = clone(view);
      (taken.modules!.seafarers as { islandBonus: Record<string, number[]> }).islandBonus = { p1: [2, 3, 4] };
      expect(islandSetupBonus(turnContext(taken, ctxFor('p1'), 'standard'), coast)).toBeLessThan(open);
      expect(shipDiscount(1)).toBe(1);
      expect(shipDiscount(2)).toBeLessThan(shipDiscount(1));
      expect(shipDiscount(3)).toBeLessThan(shipDiscount(2));
    });

    /** New Shores 的一座獎勵島折成的開局點數（2 VP × 3）。 */
    const NS_ISLAND_VALUE = islandVpValue({ points: 2, skip: 'main' });

    it('islandSites follows the claimed islands even on a model it has already seen', () => {
      const turn = turnContext(setupView(), ctxFor('p1'), 'standard');
      const open = islandSites(turn.model, new Set<number>());
      const taken = islandSites(turn.model, new Set([2, 3, 4]));
      expect(taken.map((site) => site.vertex)).toEqual(open.map((site) => site.vertex));
      expect(open.length).toBeGreaterThan(10);
      expect(NS_ISLAND_VALUE).toBe(6);
      open.forEach((site, index) => expect(site.value - taken[index]!.value).toBeCloseTo(NS_ISLAND_VALUE, 9));
      // 只領取其中一座島：只有那座島的點不再有 +2 VP。
      islandSites(turn.model, new Set([3])).forEach((site, index) => {
        expect(open[index]!.value - site.value).toBeCloseTo(site.island === 3 ? NS_ISLAND_VALUE : 0, 9);
      });
    });

    it('the island VP follows profile.islandBonus', () => {
      const turn = turnContext(setupView(), ctxFor('p1'), 'standard');
      const withBonus = (islandBonus: BoardModel['profile']['islandBonus']): BoardModel => ({
        ...turn.model,
        profile: { ...turn.model.profile, islandBonus },
      });
      // 零加分對照：地理候選相同（`skip: 'main'`），獎勵島全部領完。以路口比對，不依陣列索引。
      const zero = new Map(islandSites(turn.model, new Set([2, 3, 4])).map((site) => [site.vertex, site.value]));
      expect(zero.size).toBeGreaterThan(10);
      for (const [points, difference] of [[2, 6], [1, 3]] as const) {
        const sites = islandSites(withBonus({ points, skip: 'main' }), new Set<number>());
        expect(sites).toHaveLength(zero.size);
        for (const site of sites) expect(site.value - zero.get(site.vertex)!, `${points}`).toBeCloseTo(difference, 9);
      }
      // 沒有島嶼獎勵：地理候選不依島編號排除（多了主島的點），原有的點沒有加分。
      const plain = new Map(islandSites(withBonus(undefined), new Set<number>()).map((site) => [site.vertex, site.value]));
      expect(plain.size).toBeGreaterThan(zero.size);
      for (const [vertex, value] of zero) expect(plain.get(vertex)).toBeCloseTo(value, 9);
    });

    it('S5: gold is counted once — a gold site is worth the plain site plus one gold value', () => {
      const turn = turnContext(setupView(), ctxFor('p1'), 'standard');
      const { model } = turn;
      // 全部領取：只比點數與金礦，不含 +2 VP。
      const claimed = new Set([2, 3, 4]);
      const sites = islandSites(model, claimed);
      const goldSites = sites.filter((site) => goldPipsAt(model, site.vertex) > 0);
      expect(goldSites.length).toBeGreaterThan(1);
      // 同一個盤面、同樣的點數，只是金礦格不再是金礦：非金礦的對照點。
      const plainModel: BoardModel = { ...model, hexGold: model.hexGold.map(() => false) };
      const plain = new Map(islandSites(plainModel, claimed).map((site) => [site.vertex, site.value]));
      const weights = resourceWeights(model);
      const mine = playerYield(model, model.selfId, true);
      for (const site of goldSites) {
        // 價值就是 settlementSpotValue：金礦已經在裡面，這裡不能再加一次。
        expect(site.value).toBeCloseTo(settlementSpotValue(model, site.vertex, weights, mine), 9);
        // 與對照點的差額＝一次金礦價值：點數 × 萬用資源權重，加上補缺資源的加成（開局沒有任何產能，必有缺口）。
        const extra = goldPipsAt(model, site.vertex) * wildcardWeight(weights) + 2.5;
        expect(extra).toBeGreaterThan(0);
        expect(site.value - plain.get(site.vertex)!).toBeCloseTo(extra, 9);
      }
      // 不鄰接金礦的點不受影響。
      const others = sites.filter((site) => goldPipsAt(model, site.vertex) === 0);
      expect(others.length).toBeGreaterThan(1);
      for (const site of others) expect(site.value).toBeCloseTo(plain.get(site.vertex)!, 9);
    });

    it('is pure: the same inputs give the same answer, and the rng is untouched', () => {
      const view = setupView();
      const turn = turnContext(view, ctxFor('p1', 'standard', 4), 'standard');
      const vertex = view.hints!.legalSettlements[0]!;
      expect(islandSetupBonus(turn, vertex)).toBe(islandSetupBonus(turn, vertex));
      expect(turn.rng.int(1000)).toBe(seededRng(4).int(1000));
    });

    it('is zero on a board without islands', () => {
      const base = projectGame(seafarersGame(4).state, 'p1', { hints: undefined });
      expect(base.board.islands.filter((island) => island > 1).length).toBeGreaterThan(0);
      const flat = { ...clone(base), board: { ...clone(base.board), islands: base.board.islands.map(() => 1) } };
      const turn = turnContext(flat, ctxFor('p1'), 'standard');
      for (let vertex = 0; vertex < turn.model.topo.vertices.length; vertex += 7) expect(islandSetupBonus(turn, vertex)).toBe(0);
    });
  });

  describe('the second round', () => {
    /** p1 在 A 放聚落與一艘朝島 3 的船；其他座位放遠處的點，直到輪到 p1 的第二座聚落。 */
    function secondRound(): GameState {
      let state = seafarersGame(4).state;
      const a = corner(state, 1, 0, 5);
      state = act(state, 'p1', { type: 'setup.placeBuilding', vertex: a }).state;
      state = act(state, 'p1', { type: 'setup.placeShip', edge: side(state, 2, 0, 2) } as unknown as Command).state;
      for (let step = 0; step < 20; step++) {
        const view = viewOf(state, 'p1');
        if (view.turn.phase !== 'setup' || view.turn.playerId === 'p1') break;
        const actor = view.turn.playerId;
        const mine = viewOf(state, actor);
        const command =
          mine.turn.setup!.stage === 'building'
            ? { type: 'setup.placeBuilding', vertex: mine.hints!.legalSettlements.at(-1)! }
            : mine.hints!.legalRoads.length > 0
              ? { type: 'setup.placeRoad', edge: mine.hints!.legalRoads[0]! }
              : { type: 'setup.placeShip', edge: moduleHints(mine.hints, 'seafarers')!.setupShips[0]! };
        state = act(state, actor, command as Command).state;
      }
      return state;
    }

    it('does not count what the first settlement and the first ship already reach', () => {
      const state = secondRound();
      const view = viewOf(state, 'p1');
      expect(view.turn).toMatchObject({ playerId: 'p1', setup: { stage: 'building', round: 2 } });
      const turn = turnContext(view, ctxFor('p1'), 'standard');
      const inland = corner(state, -2, 1, 1);
      expect(view.hints!.legalSettlements).toContain(inland);
      // 內陸的點本身離小島很遠；從自己的聚落或船出發的航路不能算進它的登島加權。
      expect(islandSetupBonus(turn, inland)).toBe(0);
      // 第一座聚落的那個海岸點仍然靠近島 3：同一個函式對真正靠海的點給正值。
      expect(view.hints!.legalSettlements.some((vertex) => islandSetupBonus(turn, vertex) > 0)).toBe(true);
    });

    it('the ship score of a second settlement ignores the first ship too', () => {
      const state = secondRound();
      // 第二座聚落放在離島很遠的海岸（第一輪就沒有分數的點）：沒有第一艘船的幫助，船分數仍是 0。
      const view = viewOf(state, 'p1');
      const turn = turnContext(view, ctxFor('p1'), 'standard');
      const quiet = view.hints!.legalSettlements.filter((vertex) => islandSetupBonus(turn, vertex) === 0);
      let checked = 0;
      for (const vertex of quiet) {
        const placed = act(state, 'p1', { type: 'setup.placeBuilding', vertex }).state;
        const placedView = viewOf(placed, 'p1');
        const placedTurn = turnContext(placedView, ctxFor('p1'), 'standard');
        for (const edge of moduleHints(placedView.hints, 'seafarers')?.setupShips ?? []) {
          expect(setupShipScore(placedTurn, edge)).toBe(0);
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(0);
    });
  });

  describe('setup building', () => {
    /** #135 之前的分數：每一輪都是 `setupSpotScore + islandSetupBonus`。 */
    const before = (turn: TurnContext, vertex: number): number => setupSpotScore(turn, vertex) + islandSetupBonus(turn, vertex);
    const argmax = (vertices: readonly number[], score: (vertex: number) => number): number =>
      vertices.map((vertex) => ({ vertex, value: score(vertex) })).reduce((a, b) => (b.value > a.value ? b : a)).vertex;
    const pips = (turn: TurnContext, vertex: number): number => {
      const spot = vertexYield(turn.model, vertex);
      return RESOURCES.reduce((sum, resource) => sum + spot[resource], 0);
    };
    const building = (vertex: number): BotCommand => ({ type: 'setup.placeBuilding', vertex });

    /**
     * 依 `picks` 放 setup 的聚落（路由 standard 決定），直到下一個要放的聚落不在 `picks` 裡；回傳那時的狀態。
     * `picks` 為空時每個聚落都由 standard 決定，放完整個 setup。
     */
    function playSetup(players: 3 | 4, picks: readonly number[] = []): GameState {
      let { state } = seafarersGame(players);
      let next = 0;
      for (let step = 0; step < 4 * players && state.turn.phase === 'setup'; step++) {
        const setup = state.turn.setup!;
        const actor = state.players[setup.order[setup.index]!]!.id;
        if (setup.stage === 'building' && picks.length > 0 && next >= picks.length) return state;
        const command = setup.stage === 'building' && picks.length > 0 ? building(picks[next++]!) : decide(state, actor, 'standard');
        expectAccepted(state, actor, command);
        state = act(state, actor, command as Command).state;
      }
      return state;
    }

    it('round 1 ranks by setupSpotScore alone: the island bonus no longer pulls the first settlement to a poorer coast spot (#135)', () => {
      const { state } = seafarersGame(4);
      const view = viewOf(state, 'p1');
      const turn = turnContext(view, ctxFor('p1'), 'standard');
      const legal = view.hints!.legalSettlements;
      const old = argmax(legal, (vertex) => before(turn, vertex));
      const pick = argmax(legal, (vertex) => seafarersSetupScore(turn, vertex));
      for (const vertex of legal) expect(seafarersSetupScore(turn, vertex)).toBe(setupSpotScore(turn, vertex));
      // 修正前：9 點的沿海點 v78（登島加權 > 0）；修正後：12 點的內陸點 v89，與 base 單獨時相同。
      expect([old, pick]).toEqual([78, 89]);
      expect(islandSetupBonus(turn, old)).toBeGreaterThan(0);
      expect(islandSetupBonus(turn, pick)).toBe(0);
      expect(pips(turn, pick)).toBeGreaterThan(pips(turn, old));
      const command = heuristicPolicy('standard').decide(view, ctxFor('p1'));
      expect(command).toEqual(building(pick));
      expect(heuristicPolicy('standard', []).decide(view, ctxFor('p1'))).toEqual(command);
      expectAccepted(state, 'p1', command);
    });

    it('round 1 of an all-standard 4p setup: no seat starts on an island-bonus coast spot, the old score put every seat there', () => {
      let { state } = seafarersGame(4);
      let checked = 0;
      while (state.turn.phase === 'setup' && state.turn.setup!.round === 1) {
        const setup = state.turn.setup!;
        const actor = state.players[setup.order[setup.index]!]!.id;
        if (setup.stage === 'building') {
          const view = viewOf(state, actor);
          const turn = turnContext(view, ctxFor(actor), 'standard');
          const legal = view.hints!.legalSettlements;
          const pick = argmax(legal, (vertex) => seafarersSetupScore(turn, vertex));
          const old = argmax(legal, (vertex) => before(turn, vertex));
          expect(islandSetupBonus(turn, pick), actor).toBe(0);
          expect(islandSetupBonus(turn, old), actor).toBeGreaterThan(0);
          expect(pips(turn, pick), actor).toBeGreaterThan(pips(turn, old));
          checked += 1;
        }
        const command = decide(state, actor, 'standard');
        state = act(state, actor, command as Command).state;
      }
      expect(checked).toBe(4);
    });

    it('round 2 completes the pair: a pair without wool pays SHIP_WOOL_PENALTY, so standard settles v37 instead of v78 (3p, #135)', () => {
      // 3 人：p1 35、p2 76、p3 63／57 之後輪到 p2 的第 2 座（standard 對 naive 時的座位 2）。
      const state = playSetup(3, [35, 76, 63, 57]);
      expect(state.turn.setup).toMatchObject({ stage: 'building', round: 2 });
      const view = viewOf(state, 'p2');
      const turn = turnContext(view, ctxFor('p2'), 'standard');
      const legal = view.hints!.legalSettlements;
      expect(legal).toEqual(expect.arrayContaining([37, 78]));
      for (const vertex of legal) {
        const penalty = openingMakesWool(turn.model, vertex) ? 0 : SHIP_WOOL_PENALTY;
        expect(seafarersSetupScore(turn, vertex)).toBeCloseTo(before(turn, vertex) - penalty, 9);
      }
      const old = argmax(legal, (vertex) => before(turn, vertex));
      const pick = argmax(legal, (vertex) => seafarersSetupScore(turn, vertex));
      // v76 是 ore、grain、lumber；修正前的 v78（brick、lumber）讓這組開局完全沒有 wool，造不了船。
      expect([old, pick]).toEqual([78, 37]);
      expect(openingMakesWool(turn.model, old)).toBe(false);
      expect(openingMakesWool(turn.model, pick)).toBe(true);
      // 第 2 輪仍計登島加權：v37 靠海、能登島。
      expect(islandSetupBonus(turn, pick)).toBeGreaterThan(0);
      const command = heuristicPolicy('standard').decide(view, ctxFor('p2'));
      expect(command).toEqual(building(pick));
      expectAccepted(state, 'p2', command);
    });

    it('the wool penalty in fixed cases: first settlement has wool 0, candidate has wool 0, gold only 0, no wool source 2', () => {
      /** 第 2 輪的額外扣分＝修正前的分數減去現在的分數（同一個 turn，登島加權兩邊相同）。 */
      const penalty = (turn: TurnContext, vertex: number): number => before(turn, vertex) - seafarersSetupScore(turn, vertex);
      // noWool：p2 的第一座是 v76（ore、grain、lumber，沒有 wool）；withWool：p2 的第一座是 v63（wool、lumber、brick）。
      const noWool = playSetup(3, [35, 76, 63, 57]);
      const withWool = playSetup(3, [35, 63, 76, 57]);
      for (const state of [noWool, withWool]) expect(state.turn.setup).toMatchObject({ stage: 'building', round: 2 });
      const dry = turnContext(viewOf(noWool, 'p2'), ctxFor('p2'), 'standard');
      const wet = turnContext(viewOf(withWool, 'p2'), ctxFor('p2'), 'standard');
      // v78 是 brick、lumber，沒有 wool；v37 有 wool。
      expect(vertexYield(dry.model, 78).wool).toBe(0);
      expect(vertexYield(dry.model, 37).wool).toBeGreaterThan(0);
      expect(dry.view.hints!.legalSettlements).toEqual(expect.arrayContaining([37, 78]));
      expect(wet.view.hints!.legalSettlements).toContain(78);
      // 只有金礦：把 v78 的 brick 格當成金礦（`Turn` 是 class，用 `Object.create` 覆寫 `model`，保留其他欄位）。
      const brick = dry.model.topo.vertices[78]!.hexes.find((hex) => dry.model.hexResource[hex] === 'brick')!;
      const gold = Object.create(dry, {
        model: { value: { ...dry.model, hexGold: dry.model.hexGold.map((isGold, hex) => isGold || hex === brick) } },
      }) as TurnContext;
      expect(goldPipsAt(gold.model, 78)).toBeGreaterThan(0);
      expect(vertexYield(gold.model, 78).wool).toBe(0);
      const cases: [string, TurnContext, number][] = [
        ['first settlement has wool', wet, 78],
        ['candidate has wool', dry, 37],
        ['gold only', gold, 78],
        ['no wool source', dry, 78],
      ];
      expect(cases.map(([name, turn, vertex]) => [name, penalty(turn, vertex)])).toEqual([
        ['first settlement has wool', 0],
        ['candidate has wool', 0],
        ['gold only', 0],
        ['no wool source', 2],
      ]);
    });

    it('all-standard 4p: seat 3 no longer ends with the grain-less 27/67 of #174, and every opening still makes wool', () => {
      const state = playSetup(4);
      expect(state.turn.phase).not.toBe('setup');
      const turn = turnContext(viewOf(state, 'p1'), ctxFor('p1'), 'standard');
      const openings = state.players.map((player) =>
        state.board.buildings.flatMap((building, vertex) => (building?.player === player.id ? [vertex] : [])),
      );
      const makes = (vertices: readonly number[], resource: Resource): boolean =>
        vertices.some((vertex) => vertexYield(turn.model, vertex)[resource] > 0);
      expect(openings[2]).toEqual([41, 43]);
      expect(makes(openings[2]!, 'grain') && makes(openings[2]!, 'ore')).toBe(true);
      for (const opening of openings) expect(makes(opening, 'wool'), opening.join('/')).toBe(true);
    });

    it('easy picks among the best three by the same score, in both rounds', () => {
      for (const state of [seafarersGame(4).state, playSetup(3, [35, 76, 63, 57])]) {
        const actor = state.players[state.turn.setup!.order[state.turn.setup!.index]!]!.id;
        const view = viewOf(state, actor);
        const turn = turnContext(view, ctxFor(actor, 'easy'), 'easy');
        const scored = view.hints!.legalSettlements.map((vertex) => ({ vertex, score: seafarersSetupScore(turn, vertex) }));
        const top3 = scored.slice().sort((a, b) => b.score - a.score).slice(0, 3).map((entry) => entry.vertex);
        const seen = new Set<number>();
        for (let seed = 1; seed <= 40; seed++) {
          const command = heuristicPolicy('easy').decide(view, ctxFor(actor, 'easy', seed)) as { type: string; vertex: number };
          expect(command.type).toBe('setup.placeBuilding');
          expect(top3).toContain(command.vertex);
          seen.add(command.vertex);
          if (seed <= 3) expectAccepted(state, actor, command);
        }
        expect(seen.size).toBeGreaterThan(1);
      }
    });
  });

  describe('setup road: road or ship', () => {
    /** 每個合法的第一座聚落放下之後，輪到 p1 放路或船。 */
    function afterEachSettlement(): { vertex: number; state: GameState; view: GameView }[] {
      const { state } = seafarersGame(4);
      return viewOf(state, 'p1').hints!.legalSettlements.map((vertex) => {
        const placed = act(state, 'p1', { type: 'setup.placeBuilding', vertex }).state;
        return { vertex, state: placed, view: viewOf(placed, 'p1') };
      });
    }

    it('standard takes the higher of the best road and the best ship', () => {
      const types = new Set<string>();
      for (const { state, view } of afterEachSettlement()) {
        expect(view.turn.setup).toMatchObject({ stage: 'road' });
        const turn = turnContext(view, ctxFor('p1'), 'standard');
        const roads = view.hints!.legalRoads.map((edge) => ({ edge, score: roadDirectionScore(turn, edge) }));
        const ships = (moduleHints(view.hints, 'seafarers')?.setupShips ?? []).map((edge) => ({ edge, score: setupShipScore(turn, edge) }));
        const bestRoad = roads.reduce((a, b) => (b.score > a.score ? b : a), { edge: -1, score: -Infinity });
        const bestShip = ships.reduce((a, b) => (b.score > a.score ? b : a), { edge: -1, score: -Infinity });
        const command = heuristicPolicy('standard').decide(view, ctxFor('p1')) as { type: string; edge: number };
        // 同分取路。
        const expected = bestShip.score > bestRoad.score ? { type: 'setup.placeShip', edge: bestShip.edge } : { type: 'setup.placeRoad', edge: bestRoad.edge };
        expect(command).toEqual(expected);
        expectAccepted(state, 'p1', command);
        types.add(command.type);
      }
      // 兩種都會出現：靠近小島時放船，其餘放路。
      expect([...types].sort()).toEqual(['setup.placeRoad', 'setup.placeShip']);
    });

    it('easy only places roads', () => {
      for (const { state, view } of afterEachSettlement()) {
        expect(view.hints!.legalRoads.length).toBeGreaterThan(0);
        for (const seed of [1, 2]) {
          const command = heuristicPolicy('easy').decide(view, ctxFor('p1', 'easy', seed)) as { type: string; edge: number };
          expect(command.type).toBe('setup.placeRoad');
          expect(view.hints!.legalRoads).toContain(command.edge);
          expectAccepted(state, 'p1', command);
        }
      }
    });

    it('takes the road when the road and the ship score the same', () => {
      const { state } = seafarersGame(4);
      const coast = corner(state, 1, 0, 5);
      const placed = act(state, 'p1', { type: 'setup.placeBuilding', vertex: coast }).state;
      const view = clone(viewOf(placed, 'p1'));
      // 抹平所有價值：沒有點數、沒有港口、島上的 +2 VP 也已領走，路與船都是 0 分。
      view.board.numbers = view.board.numbers.map(() => null);
      view.board.harbors = [];
      (view.modules!.seafarers as { islandBonus: Record<string, number[]> }).islandBonus = { p1: [2, 3, 4] };
      const turn = turnContext(view, ctxFor('p1'), 'standard');
      const ships = moduleHints(view.hints, 'seafarers')!.setupShips;
      expect(view.hints!.legalRoads.length).toBeGreaterThan(0);
      expect(ships.length).toBeGreaterThan(0);
      for (const edge of view.hints!.legalRoads) expect(roadDirectionScore(turn, edge)).toBe(0);
      for (const edge of ships) expect(setupShipScore(turn, edge)).toBe(0);
      const command = heuristicPolicy('standard').decide(view, ctxFor('p1')) as { type: string; edge: number };
      expect(command).toEqual({ type: 'setup.placeRoad', edge: view.hints!.legalRoads[0] });
    });

    it('the ship score is zero when no island is in reach, and highest facing the closest island', () => {
      const { state } = seafarersGame(4);
      const coast = corner(state, 1, 0, 5);
      const placed = act(state, 'p1', { type: 'setup.placeBuilding', vertex: coast }).state;
      const view = viewOf(placed, 'p1');
      const turn = turnContext(view, ctxFor('p1'), 'standard');
      const scores = new Map(moduleHints(view.hints, 'seafarers')!.setupShips.map((edge) => [edge, setupShipScore(turn, edge)]));
      // 朝東北的 (2,-1)｜(2,0) 邊直達 S，是最好的方向。
      const toward = side(state, 2, 0, 2);
      expect(scores.size).toBeGreaterThan(1);
      for (const [edge, score] of scores) if (edge !== toward) expect(scores.get(toward)).toBeGreaterThan(score);
      expect(scores.get(toward)).toBeGreaterThan(8);
      const inland = act(state, 'p1', { type: 'setup.placeBuilding', vertex: corner(state, -2, 1, 1) }).state;
      const inlandView = viewOf(inland, 'p1');
      const inlandTurn = turnContext(inlandView, ctxFor('p1'), 'standard');
      for (const edge of moduleHints(inlandView.hints, 'seafarers')?.setupShips ?? []) expect(setupShipScore(inlandTurn, edge)).toBe(0);
    });
  });
});

// ===========================================================================
// I9 固定盤面：F1–F7，standard 與 easy
// ===========================================================================

describe('I9 fixed boards F1–F7 (standard and easy)', () => {
  it('F1: Road Building with only ship spots builds a ship', () => {
    const played = playRoadBuilding(roadBuildingGame(true));
    expect(viewOf(played, 'p1').pending).toMatchObject({ kind: 'freeRoads', actor: 'p1' });
    for (const command of expectEveryRunMoves(played, 'p1')) expect(command.type).toBe('build.ship');
  });

  it('F2: Road Building after the road supply ran out builds a ship, never the rejected road', () => {
    const state = roadBuildingGame(false);
    fillRoads(state, 'p1', 15);
    const played = playRoadBuilding(state);
    const view = viewOf(played, 'p1');
    expect(view.hints!.legalRoads.length).toBeGreaterThan(0);
    for (const command of expectEveryRunMoves(played, 'p1')) expect(command.type).toBe('build.ship');
  });

  it('F2b: both supplies ran out, every run ends the turn', () => {
    const state = roadBuildingGame(false);
    fillRoads(state, 'p1', 15);
    const played = playRoadBuilding(state);
    fillShips(played, 'p1', 15);
    expect(viewOf(played, 'p1').pending).toBeNull();
    for (const command of expectEveryRunMoves(played, 'p1')) expect(command).toEqual({ type: 'turn.end' });
  });

  it('F3: gold owed 2 with 1 card in the bank takes that card', () => {
    const state = emptySeafarersGame(4, 0, 'preroll');
    settle(state, 'p2', gold(state, 0), true);
    state.bank = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 1 };
    const rolled = act(state, 'p1', { type: 'turn.roll' }, TEN()).state;
    for (const command of expectEveryRunMoves(rolled, 'p2')) expect(command).toEqual({ type: 'gold.choose', resources: ['ore'] });
  });

  it('F3b: gold owed 3 with the bank split across two resources', () => {
    const state = emptySeafarersGame(4, 0, 'preroll');
    settle(state, 'p2', gold(state, 0), true);
    settle(state, 'p2', gold(state, 2));
    state.bank = { lumber: 0, brick: 0, wool: 1, grain: 0, ore: 1 };
    const rolled = act(state, 'p1', { type: 'turn.roll' }, TEN()).state;
    for (const command of expectEveryRunMoves(rolled, 'p2')) {
      expect((command as { resources: string[] }).resources.slice().sort()).toEqual(['ore', 'wool']);
    }
  });

  it('F4: the first responder is not the actor — it answers, the actor stays silent', () => {
    const state = goldRoll('p4', (s) => {
      settle(s, 'p1', gold(s, 0));
      settle(s, 'p2', gold(s, 2));
    });
    expectEveryRunMoves(state, 'p1');
    for (const [, level, seed] of RUNS) {
      expect(decide(state, 'p4', level, seed)).toBeNull();
      expect(decide(state, 'p2', level, seed)).toBeNull();
    }
  });

  it('F5: setup with only ship spots places the ship', () => {
    const { state } = seafarersGame(4);
    const e = k3Edges(state);
    const placed = act(state, 'p1', { type: 'setup.placeBuilding', vertex: e.k3 }).state;
    road(placed, 'p2', e.W);
    road(placed, 'p2', e.E1);
    const view = viewOf(placed, 'p1');
    expect(view.hints!.legalRoads).toEqual([]);
    for (const command of expectEveryRunMoves(placed, 'p1')) expect(command).toEqual({ type: 'setup.placeShip', edge: e.NW });
  });

  it('F6: moveRobber on a board with sea moves the robber to land', () => {
    const state = emptySeafarersGame(4, 0, 'preroll');
    const rolled = act(state, 'p1', { type: 'turn.roll' }, SEVEN()).state;
    const view = viewOf(rolled, 'p1');
    expect(view.pending).toMatchObject({ kind: 'moveRobber', actor: 'p1' });
    for (const command of expectEveryRunMoves(rolled, 'p1')) {
      expect(command.type).toBe('pending.moveRobber');
      expect(isSea(view, (command as { hex: number | null }).hex)).toBe(false);
    }
  });

  describe('F7: a knight sends the robber or the pirate to a sea hex', () => {
    /** p1 再打一張騎士就拿最大騎士團；強盜沒有壓著自己的東西，p2 的船在海上、有牌。 */
    function armyGame(): GameState {
      const state = emptySeafarersGame(4, 0, 'action');
      state.players[0]!.devCards = ['knight'];
      state.players[0]!.playedKnights = 2;
      ship(state, 'p2', side(state, 2, 1, 2));
      giveHand(state, 'p2', { lumber: 2, brick: 2, wool: 1 });
      return state;
    }

    /** p1 的城市（內陸，沒有航線）被強盜壓住；p2 的船在海上、有牌。 */
    function pressedGame(): GameState {
      const state = armyGame();
      state.players[0]!.playedKnights = 0;
      settle(state, 'p1', corner(state, 1, 0, 2), true);
      state.board.robber = hex(state, 1, 0);
      return state;
    }

    it('standard plays the knight on a sea hex where p2 can be robbed', () => {
      const state = armyGame();
      const view = viewOf(state, 'p1');
      const command = decide(state, 'p1', 'standard') as { type: string; hex: number | null };
      expect(command.type).toBe('dev.playKnight');
      expect(isSea(view, command.hex)).toBe(true);
      const outcome = applyCommand(state, 'p1', command as Command, seededRng(1));
      expect(outcome.ok).toBe(true);
      if (outcome.ok) {
        expect(outcome.state.board.pirate).toBe(command.hex);
        expect(outcome.state.pending).toMatchObject({ kind: 'steal', candidates: ['p2'] });
      }
    });

    it('easy does not play the knight when only the army race favours it', () => {
      const state = armyGame();
      for (const seed of [1, 2, 3]) {
        const command = decide(state, 'p1', 'easy', seed);
        expect(command).not.toBeNull();
        expect(command!.type).not.toBe('dev.playKnight');
        expectAccepted(state, 'p1', command);
      }
    });

    it('when the robber presses my city, standard and easy both move the robber to land', () => {
      const state = pressedGame();
      const view = viewOf(state, 'p1');
      for (const [, level, seed] of RUNS) {
        const command = decide(state, 'p1', level, seed) as { type: string; hex: number | null };
        expect(command.type).toBe('dev.playKnight');
        expect(command.hex).not.toBeNull();
        expect(isSea(view, command.hex)).toBe(false);
        expect(command.hex).not.toBe(hex(state, 1, 0));
        expectAccepted(state, 'p1', command);
      }
    });
  });
});

// ===========================================================================
// B-FAIR
// ===========================================================================

describe('B-FAIR: the same projection gives the same decision', () => {
  /** 涵蓋 SF-2b 每個鉤子的狀態；每位玩家都有不同的手牌與發展卡。 */
  function fairStates(): { name: string; state: GameState }[] {
    const out: { name: string; state: GameState }[] = [];
    const add = (name: string, state: GameState) => {
      stockHands(state);
      out.push({ name, state });
    };
    add('setup building', seafarersGame(4).state);
    const setup = seafarersGame(4).state;
    add('setup road', act(setup, 'p1', { type: 'setup.placeBuilding', vertex: corner(setup, 1, 0, 5) }).state);
    const gold4 = goldRoll('p4', (s) => {
      settle(s, 'p1', gold(s, 0));
      settle(s, 'p2', gold(s, 2));
      stockHands(s);
    });
    add('gold frame', gold4);
    add('preroll, pirate blocks', blockedRoute().state);
    const seven = blockedRoute().state;
    ship(seven, 'p2', side(seven, 3, 1, 3));
    seven.players[0]!.devCards = [];
    add('moveRobber with pirate options', act(seven, 'p1', { type: 'turn.roll' }, SEVEN()).state);
    const knight = emptySeafarersGame(4, 0, 'action');
    settle(knight, 'p1', corner(knight, 1, 0, 2), true);
    knight.board.robber = hex(knight, 1, 0);
    knight.players[0]!.devCards = ['knight'];
    ship(knight, 'p2', side(knight, 2, 1, 2));
    add('action, knight', knight);
    return out;
  }

  const states = fairStates();

  it('covers every hook', () => {
    expect(states.map((entry) => entry.name)).toHaveLength(6);
  });

  for (const level of ['standard', 'easy'] as BotLevel[]) {
    it(`decides identically when only hidden information differs (${level})`, () => {
      const policy = heuristicPolicy(level);
      let compared = 0;
      for (const { name, state } of states) {
        for (const player of state.players) {
          const { variant, changed } = hideDifferently(state, player.id);
          if (!changed) continue;
          const original = viewFor(state, player.id);
          const altered = viewFor(variant, player.id);
          expect(JSON.stringify(altered), `${name} / ${player.id} projection`).toBe(JSON.stringify(original));
          const ctx = ctxFor(player.id, level, 61 + compared);
          expect(policy.decide(altered, ctx), `${name} / ${player.id}`).toEqual(policy.decide(original, ctx));
          compared += 1;
        }
      }
      expect(compared).toBeGreaterThanOrEqual(states.length * 3);
    });
  }

  it('never mutates the projection it is given', () => {
    const deepFreeze = <T>(value: T): T => {
      if (value && typeof value === 'object') {
        for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
        Object.freeze(value);
      }
      return value;
    };
    for (const { state } of states) {
      for (const player of state.players) {
        const view = deepFreeze(viewFor(cloneState(state), player.id));
        for (const level of ['standard', 'easy'] as const) {
          const ctx = deepFreeze(ctxFor(player.id, level, 7));
          expect(() => heuristicPolicy(level).decide(view, ctx)).not.toThrow();
        }
      }
    }
  });

  it('every decision on these states is accepted or a deliberate silence', () => {
    for (const { name, state } of states) {
      for (const player of state.players) {
        for (const [, level, seed] of RUNS) {
          const command = decide(state, player.id, level, seed);
          if (command === null) {
            // 刻意的沉默：此刻不欠任何動作（欠動作時策略與保底都回 null 才是卡住）。
            expect(botOwesAction(viewOf(state, player.id), player.id), `${name} / ${player.id} / ${level}: silent but owes`).toBeNull();
            continue;
          }
          const outcome = applyCommand(state, player.id, command as Command, seededRng(1));
          expect(outcome.ok, `${name} / ${player.id} / ${level}: ${JSON.stringify(command)} → ${outcome.ok ? 'ok' : outcome.error.code}`).toBe(true);
        }
      }
    }
  });
});
