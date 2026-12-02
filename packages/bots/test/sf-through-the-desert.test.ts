/**
 * 穿越荒漠的 bot（劇本 bot spec §5.2、§7，切片 SB1）：B-GAME、B-POLICY-SEA、Q2，以及修路拿島嶼加分的固定盤面。
 *
 * - B-GAME 與 B-POLICY-SEA：見 `sf-scenario-game.ts`；結束原因只有達到目標分。
 * - Q2（profile 合計，只在 `BOTS_SEEDS=10`、即 5 個劇本種子時斷言；其他時候只印計數）：≥ 80% 的局有人拿到
 *   `island.bonus`；easy 與 standard 座位各自至少付費造過一艘船。
 * - I9：被沙漠隔開的外地產生 `seafarers.bonusRoadSettlement`，成本與 eta 照 base 聚落計畫，照計畫修路、蓋聚落都被
 *   規則接受並拿到加分；聚落或道路不夠、距離規則擋住時沒有計畫；免費道路也照著走；換成其他劇本不產生這個計畫。
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, COSTS, requireProfile, seededRng, type GameState } from '@katan/rules';
import { act, setHand } from '../../rules/test/helpers.ts';
import { emptySeafarersGame, road, settle } from '../../rules/test/seafarers-helpers.ts';
import { playerYield, roadPath, searchRoads } from '../src/board.ts';
import { etaRounds, PIP_VALUE, settlementSpotValue, type Plan } from '../src/economy.ts';
import { turnContext } from '../src/heuristic.ts';
import { seafarersFreeRouteCandidates } from '../src/modules/seafarers/actions.ts';
import { seafarersPlanStep } from '../src/modules/seafarers/plan.ts';
import { BONUS_ROAD_SETTLEMENT, bonusRoadSettlementPlans } from '../src/modules/seafarers/scenarios/islands.ts';
import type { TurnContext } from '../src/modules/types.ts';
import { createBotPolicy } from '../src/policy.ts';
import { islandsAt } from '../src/sea.ts';
import type { BotCommand, BotLevel } from '../src/types.ts';
import { SCENARIO_RELEASE_SEED_COUNT, seedsFor, viewFor } from './harness.ts';
import { islandCounts, scenarioBGame, scenarioGameCount, type IslandCounts } from './sf-scenario-game.ts';
import { contextOf } from './sf-scenario-states.ts';

const PROFILE = 'sf-through-the-desert-2025';

/** Q2 的初值（spec §7.2）。 */
const BONUS_GAME_RATIO = 0.8;

describe('Through the Desert B-GAME', () => {
  const games = scenarioBGame(PROFILE, [undefined]);
  const release = seedsFor(requireProfile(PROFILE)).length === SCENARIO_RELEASE_SEED_COUNT;
  let counts: IslandCounts | null = null;

  it('prints the Q2 counts', () => {
    expect(games).toHaveLength(scenarioGameCount(PROFILE));
    counts = islandCounts(PROFILE, games);
  });

  it.skipIf(!release)('meets the Q2 thresholds across the profile', () => {
    expect(counts!.games).toBe(scenarioGameCount(PROFILE));
    expect(counts!.bonusGames / counts!.games, `island bonus games ${counts!.bonusGames}/${counts!.games}`).toBeGreaterThanOrEqual(
      BONUS_GAME_RATIO,
    );
    expect(counts!.standardPaidShips, 'standard paid ships').toBeGreaterThan(0);
    expect(counts!.easyPaidShips, 'easy paid ships').toBeGreaterThan(0);
  });
});

/** 被沙漠隔開、道路到得了的那塊外地（島 2）。 */
const STRIP = 2;
const SELF = 'p1';

const turnFor = (state: GameState, level: BotLevel = 'standard'): TurnContext =>
  turnContext(viewFor(state, SELF), { ...contextOf(SELF), level }, level);

const bonusPlans = (turn: TurnContext): Plan[] => turn.economy.plans.filter((plan) => plan.kind === BONUS_ROAD_SETTLEMENT);

/** 同一個 turn，只留下指定的計畫（`Turn` 是 class，用 `Object.create` 覆寫 `economy`）。 */
const only = (turn: TurnContext, plan: Plan): TurnContext =>
  Object.create(turn, { economy: { value: { ...turn.economy, plans: [plan] } } }) as TurnContext;

/**
 * p1 只有一座主島聚落，離外地帶上的某個空點正好兩條路；手上的牌夠修兩條路再蓋聚落。
 * 取第一個讓修路拿加分的計畫排在最前面的盤面。
 */
function stripBoard(players: 3 | 4): GameState {
  const empty = emptySeafarersGame(players, 0, 'action', PROFILE);
  setHand(empty, SELF, { lumber: 3, brick: 3, wool: 1, grain: 1 });
  const { model } = turnFor(empty);
  for (let vertex = 0; vertex < model.topo.vertices.length; vertex++) {
    if (islandsAt(model, vertex).join() !== '1') continue;
    const state = JSON.parse(JSON.stringify(empty)) as GameState;
    settle(state, SELF, vertex);
    const plan = turnFor(state).economy.plans[0];
    if (plan?.kind === BONUS_ROAD_SETTLEMENT && plan.roads.length === 2) return state;
  }
  throw new Error('no main island vertex leads to a strip plan');
}

/** base 聚落計畫的 eta 公式（`economy.ts`）：湊齊成本的輪數，加上每條道路 0.35 輪。 */
const baseEta = (turn: TurnContext, plan: Plan): number => {
  const { hand, yield: mine, rates, kinds } = turn.economy;
  return etaRounds(hand, plan.cost, mine, rates, turn.view.players.length, kinds) + plan.roads.length * 0.35;
};

describe('Through the Desert: settling the strip behind the desert by road', () => {
  for (const players of [3, 4] as const) {
    it(`plans a road to the strip, values it with the bonus and builds it (${players} players)`, () => {
      let state = stripBoard(players);
      const turn = turnFor(state);
      const plan = turn.economy.plans[0]!;
      expect(islandsAt(turn.model, plan.vertex!)).toContain(STRIP);
      expect(plan.roads).toEqual(roadPath(searchRoads(turn.model, SELF, 3), plan.vertex!));
      expect(plan).toMatchObject({ ships: [], immediate: false });
      // 成本＝聚落加路徑上的兩條道路，下一步是造路；手牌已經付得起，eta 只剩兩條路的 0.35。
      expect(plan.cost).toEqual({ lumber: 3, brick: 3, wool: 1, grain: 1 });
      expect(plan.nextCost).toEqual(COSTS.road);
      expect(plan.eta).toBeCloseTo(0.7, 10);
      expect(plan.score).toBeCloseTo(plan.value / 1.7, 10);
      // base 的聚落值（兩條路打兩次九折）加上外地的 +2。
      const mine = playerYield(turn.model, SELF, true);
      const spot = settlementSpotValue(turn.model, plan.vertex!, turn.economy.weights, mine);
      expect(plan.value).toBeCloseTo((1 + PIP_VALUE * spot) * 0.81 + 2, 10);
      expect(createBotPolicy('standard').decide(viewFor(state, SELF), contextOf(SELF))).toEqual({
        type: 'build.road',
        edge: plan.roads[0],
      });

      const rng = seededRng(1);
      const sent: BotCommand[] = [];
      let bonus: unknown;
      for (let step = 0; step < 3; step++) {
        const now = turnFor(state);
        const current = bonusPlans(now).find((candidate) => candidate.vertex === plan.vertex)!;
        expect(current, `step ${step}`).toBeDefined();
        const command = seafarersPlanStep(now, current)!;
        sent.push(command);
        const outcome = applyCommand(state, SELF, command, rng);
        expect(outcome.ok, `${command.type} ${JSON.stringify(outcome)}`).toBe(true);
        if (!outcome.ok) return;
        state = outcome.state;
        bonus ??= outcome.events.find((event) => event.type === 'island.bonus')?.params;
      }
      expect(sent).toEqual([
        { type: 'build.road', edge: plan.roads[0] },
        { type: 'build.road', edge: plan.roads[1] },
        { type: 'build.settlement', vertex: plan.vertex },
      ]);
      expect(bonus).toMatchObject({ playerId: SELF, island: STRIP, points: 2 });
    });
  }

  it('estimates the eta like a base settlement plan when the hand is short', () => {
    const state = stripBoard(3);
    setHand(state, SELF, {});
    const turn = turnFor(state);
    const plans = bonusPlans(turn);
    expect(plans.length).toBeGreaterThan(0);
    for (const plan of plans) {
      // 缺牌時 eta 除了道路的部分，還要加上湊牌的輪數。
      expect(plan.eta).toBeGreaterThan(plan.roads.length * 0.35);
      expect(plan.eta).toBeCloseTo(baseEta(turn, plan), 10);
      expect(plan.score).toBeCloseTo(plan.value / (1 + plan.eta), 10);
    }
  });

  it('becomes an immediate settlement once the roads are built', () => {
    const state = stripBoard(3);
    const planned = bonusPlans(turnFor(state))[0]!;
    for (const edge of planned.roads) road(state, SELF, edge);
    const plan = bonusPlans(turnFor(state)).find((candidate) => candidate.vertex === planned.vertex);
    expect(plan).toMatchObject({ roads: [], immediate: true });
    expect(plan!.cost).toEqual(COSTS.settlement);
    expect(plan!.nextCost).toEqual(COSTS.settlement);
  });

  it('has no plan without a settlement left in stock', () => {
    const state = stripBoard(3);
    const planned = bonusPlans(turnFor(state))[0]!;
    const { model } = turnFor(state);
    // 多出的聚落都放在主島，避開目標路口與它的鄰點。
    const spare = model.topo.vertices
      .map((_, vertex) => vertex)
      .filter(
        (vertex) =>
          islandsAt(model, vertex).join() === '1' &&
          !state.board.buildings[vertex] &&
          vertex !== planned.vertex &&
          !model.neighbors[planned.vertex!]!.includes(vertex),
      );
    // 開局盤面上已有一座聚落；補到只剩一座時仍有計畫。
    const extra = model.profile.pieces.settlements - 2;
    for (const vertex of spare.slice(0, extra)) settle(state, SELF, vertex);
    expect(turnFor(state).economy.left.settlements).toBe(1);
    expect(bonusPlans(turnFor(state)).length).toBeGreaterThan(0);
    settle(state, SELF, spare[extra]!);
    expect(turnFor(state).economy.left.settlements).toBe(0);
    expect(bonusPlans(turnFor(state))).toEqual([]);
  });

  it('skips targets that need more roads than are left', () => {
    const { model, economy } = turnFor(stripBoard(3));
    const input = { model, level: 'standard' as const, base: economy };
    const planned = bonusRoadSettlementPlans(input)[0]!;
    // 正常流程的道路 BFS 深度已經不超過存量，所以保留原本的搜尋結果、只改存量，單獨檢查這道防護。
    const withRoads = (roads: number): Plan[] =>
      bonusRoadSettlementPlans({ ...input, base: { ...economy, left: { ...economy.left, roads } } });
    expect(withRoads(planned.roads.length).map((plan) => plan.vertex)).toContain(planned.vertex);
    const short = withRoads(planned.roads.length - 1);
    expect(short.map((plan) => plan.vertex)).not.toContain(planned.vertex);
    expect(short.every((plan) => plan.roads.length < planned.roads.length)).toBe(true);
  });

  it('skips a strip vertex blocked by the distance rule', () => {
    const state = stripBoard(3);
    const turn = turnFor(state);
    const planned = bonusPlans(turn)[0]!;
    const onPath = new Set(planned.roads.flatMap((edge) => turn.model.topo.edges[edge]!.vertices));
    // 對手聚落放在目標旁邊、路徑以外的路口：道路仍然到得了，只有距離規則擋住。
    const neighbor = turn.model.neighbors[planned.vertex!]!.find((vertex) => !onPath.has(vertex))!;
    expect(neighbor).toBeDefined();
    settle(state, 'p2', neighbor);
    const blocked = turnFor(state);
    expect(blocked.economy.search.distance[planned.vertex!]).toBe(planned.roads.length);
    expect(bonusPlans(blocked).map((plan) => plan.vertex)).not.toContain(planned.vertex);
  });

  it('stops planning once the strip bonus is claimed', () => {
    const state = stripBoard(3);
    expect(bonusPlans(turnFor(state)).length).toBeGreaterThan(0);
    (state.moduleState!.seafarers as { islands: Record<string, number[]> }).islands[SELF] = [STRIP];
    // 這個盤面道路到得了的獎勵島只有外地帶：領過之後沒有加分可拿，交給 base 的聚落計畫。
    expect(bonusPlans(turnFor(state))).toEqual([]);
  });

  it('follows the plan with the free roads of Road Building', () => {
    const state = stripBoard(3);
    state.pending = { kind: 'freeRoads', actor: SELF, remaining: 2, granted: 2 };
    for (const level of ['standard', 'easy'] as const) {
      const turn = turnFor(state, level);
      const plan = bonusPlans(turn)[0]!;
      const candidate = seafarersFreeRouteCandidates(only(turn, plan)).find(
        ({ item }) => item.type === 'build.road' && (item as { edge: number }).edge === plan.roads[0],
      )!;
      // 計畫路徑上的一步排在其他免費路線之前（基準分 100）。
      expect(candidate.score).toBeCloseTo(100 + plan.score, 10);
      act(state, SELF, candidate.item as Parameters<typeof act>[2]);
    }
  });

  it('is the only scenario that produces the plan', () => {
    const state = stripBoard(3);
    const { model, economy } = turnFor(state);
    const input = { model, level: 'standard' as const, base: economy };
    expect(bonusRoadSettlementPlans(input).length).toBeGreaterThan(0);
    // 同一個盤面、同樣的 `islandBonus`，只換劇本：New Shores 與穿越荒漠只能靠 scenario 區分（SB-D7）。
    for (const scenario of ['new-shores', 'four-islands'] as const) {
      const other = { ...model, profile: { ...model.profile, scenario } };
      expect(bonusRoadSettlementPlans({ ...input, model: other }), scenario).toEqual([]);
    }
  });
});
