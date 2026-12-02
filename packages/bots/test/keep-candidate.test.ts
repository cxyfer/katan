/**
 * 骨架的 `keepCandidate` 套用點（劇本 bot spec §6 的 N7）：以 base 盤面加一個假模組逐一核對。
 *
 * - (a) 立即建造的候選在挑選之前丟掉。
 * - (b) 主要計畫：目標指令或下一步被擋時略過整個計畫，不換牌，由下一個計畫遞補；銀行交易本身也經過濾。
 * - (c) 其他計畫的下一步、發展卡與道路。
 * - (d) 主動開價讀遞補後的主要計畫；`handRelief` 的發展卡、道路、銀行交易與目標也一樣。
 * - 模組全部回 true 時，決策與沒有這個鉤子時逐指令相同。
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, RESOURCES, seededRng, type GameState } from '@katan/rules';
import { forceTurn, newGame, placeBuilding, placeRoad, setHand } from '../../rules/test/helpers.ts';
import { handRelief, primaryBankTrade, turnContext } from '../src/heuristic.ts';
import type { BotModule } from '../src/modules/types.ts';
import { createBotPolicy } from '../src/policy.ts';
import type { BotCommand, BotContext, BotLevel } from '../src/types.ts';
import { botSeats, cloneState, GAME_TIMEOUT, runBotGame, viewFor } from './harness.ts';

const ctx: BotContext = { selfId: 'p1', level: 'standard', seed: 1, offerPhases: {} };

type Keep = NonNullable<BotModule['keepCandidate']>;

const keeper = (keep: Keep): BotModule[] => [{ id: 'fake', keepCandidate: keep }];
const rejecting = (...types: string[]): BotModule[] => keeper((_turn, command) => !types.includes(command.type));

const decide = (state: GameState, modules: readonly BotModule[], level: BotLevel = 'standard'): BotCommand | null =>
  createBotPolicy(level, { modules }).decide(viewFor(state, 'p1'), ctx);

const plansOf = (state: GameState, modules: readonly BotModule[] = []) =>
  turnContext(viewFor(state, 'p1'), ctx, 'standard', modules).economy.plans;

/** 送出的指令必須被引擎接受。 */
function accepted(state: GameState, command: BotCommand): void {
  expect(applyCommand(state, 'p1', command, seededRng(1)).ok, JSON.stringify(command)).toBe(true);
}

/** p1 行動階段，一座聚落加一條路；手牌 `hand`。 */
function board(hand: Parameters<typeof setHand>[2], seed = 7): GameState {
  const { state } = newGame({ players: 4, seed });
  state.board.buildings.fill(null);
  state.board.roads.fill(null);
  forceTurn(state, 0, 'action');
  state.windowId += 1;
  placeBuilding(state, 'p1', 0);
  placeRoad(state, 'p1', 0);
  setHand(state, 'p1', hand);
  return state;
}

describe('keepCandidate: immediate builds', () => {
  it('drops the rejected candidates before picking', () => {
    const state = board({ grain: 2, ore: 3 });
    expect(decide(state, [])).toEqual({ type: 'build.city', vertex: 0 });
    for (const level of ['standard', 'easy'] as const) {
      expect(decide(state, rejecting('build.city'), level)?.type, level).not.toBe('build.city');
    }
  });

  it('asks every module and drops what any of them rejects', () => {
    const state = board({ grain: 2, ore: 3 });
    const both = [...keeper(() => true), { id: 'other', keepCandidate: (() => false) as Keep }];
    expect(decide(state, both)).toEqual({ type: 'turn.end' });
  });
});

describe('keepCandidate: the primary plan', () => {
  /** 城市是主要計畫、缺 1 ore，多的 lumber 可以換。 */
  const shortCity = () => board({ grain: 2, ore: 2, lumber: 4 });

  it('skips the plan and its bank trade when the target command is rejected', () => {
    const state = shortCity();
    expect(plansOf(state)[0]!.kind).toBe('city');
    expect(decide(state, [])).toMatchObject({ type: 'trade.bank', give: 'lumber', receive: 'ore' });
    const command = decide(state, rejecting('build.city'))!;
    expect(command).not.toMatchObject({ type: 'trade.bank', receive: 'ore' });
    accepted(state, command);
  });

  it('also filters the bank trade of a plan that is kept', () => {
    const state = shortCity();
    expect(decide(state, rejecting('trade.bank'))?.type).not.toBe('trade.bank');
  });

  it('promotes the next plan, which then gets the bank trade', () => {
    // 城市缺 ore，下一個計畫缺別的牌：略過城市之後換的是下一個計畫缺的牌。
    const state = board({ grain: 2, ore: 2, lumber: 8 });
    // 手牌上限調高，讓 `handRelief` 不會插手。
    const roomy: BotModule = { id: 'roomy', economy: { discardLimit: () => 30 } };
    const modules = [...rejecting('build.city'), roomy];
    const [first, second] = plansOf(state);
    expect(first!.kind).toBe('city');
    const turn = turnContext(viewFor(state, 'p1'), ctx, 'standard', modules);
    const expected = primaryBankTrade(turn, second!);
    expect(expected).not.toBeNull();
    expect(decide(state, [roomy])).not.toEqual(expected);
    expect(decide(state, modules)).toEqual(expected);
  });

  it('skips the plan when its next step is rejected', () => {
    // 主要計畫是要先鋪路的聚落：擋掉 build.road 之後略過它，也不換牌去湊它。
    const state = board({ lumber: 5, brick: 1 });
    state.devDeck = [];
    placeBuilding(state, 'p1', 0, true);
    const primary = plansOf(state)[0]!;
    expect(primary.kind).toBe('settlement');
    expect(primary.roads.length).toBeGreaterThan(0);
    expect(decide(state, [])).toEqual({ type: 'build.road', edge: primary.roads[0] });
    expect(decide(state, rejecting('build.road'))).toEqual({ type: 'turn.end' });
  });

  it('still tries the development card and a road when every plan is skipped', () => {
    const state = board({ grain: 3, ore: 3, wool: 1, lumber: 1, brick: 1 });
    const only = (type: string) => keeper((_turn, command) => command.type === type);
    expect(decide(state, only('build.devCard'))).toEqual({ type: 'build.devCard' });
    expect(decide(state, only('build.road'))?.type).toBe('build.road');
    // 兩者也被擋時什麼都不蓋。
    expect(decide(state, keeper(() => false))).toEqual({ type: 'turn.end' });
  });
});

describe('keepCandidate: other plans, development cards and roads', () => {
  /** 城市缺 3 張（主要計畫），付得起的只有後面的聚落路線。 */
  const secondary = () => board({ lumber: 1, brick: 1, grain: 2 });

  it('filters the step of a later plan', () => {
    const state = secondary();
    const plans = plansOf(state);
    expect(plans[0]!.kind).toBe('city');
    expect(plans.findIndex((plan) => plan.kind === 'settlement' && plan.roads.length > 0)).toBeGreaterThan(0);
    expect(decide(state, [])?.type).toBe('build.road');
    expect(decide(state, rejecting('build.road'))?.type).not.toBe('build.road');
  });

  it('filters the development card', () => {
    const state = board({ wool: 1, grain: 1, ore: 1 });
    state.board.buildings.fill(null);
    placeBuilding(state, 'p1', 0, true);
    expect(decide(state, [])).toEqual({ type: 'build.devCard' });
    expect(decide(state, rejecting('build.devCard'))?.type).not.toBe('build.devCard');
  });

  it('reserves the cards of the promoted primary plan', () => {
    // 聚落在路口 2，兩條路接到路口 0：那裡不必鋪路就能蓋聚落。城市缺 1 ore，排在它前面。
    const state = board({ lumber: 1, brick: 1, grain: 2, ore: 2 });
    state.board.buildings.fill(null);
    placeBuilding(state, 'p1', 2);
    placeRoad(state, 'p1', 1);
    state.devDeck = [];
    const [first, second] = plansOf(state);
    expect(first!.kind).toBe('city');
    expect(second).toMatchObject({ kind: 'settlement', roads: [] });
    for (const level of ['standard', 'easy'] as const) {
      // 沒有保留規則時主要計畫是城市：道路不動用它的牌。
      expect(decide(state, [], level)?.type, level).toBe('build.road');
      // 城市被略過、聚落（缺 wool）遞補：保留的牌跟著換，道路會吃掉它的木材與磚。
      expect(decide(state, rejecting('build.city'), level), level).toEqual({ type: 'turn.end' });
    }
  });

  it('does not come back to a skipped plan for its next step', () => {
    const state = board({ lumber: 1, brick: 1, grain: 2, ore: 2 });
    state.devDeck = [];
    const [city, near, far] = plansOf(state);
    expect(city!.kind).toBe('city');
    expect([near!.kind, far!.kind]).toEqual(['settlement', 'settlement']);
    const edge = far!.roads[0]!;
    expect(edge).not.toBe(near!.roads[0]);
    type Command = Parameters<Keep>[1];
    const otherRoad = (command: Command): boolean =>
      command.type === 'build.road' && (command as unknown as { edge: number }).edge !== edge;
    const roadOnly = keeper((_turn, command) => command.type !== 'build.city' && !otherRoad(command));
    const skipAll = keeper(
      (_turn, command) => command.type !== 'build.city' && command.type !== 'build.settlement' && !otherRoad(command),
    );
    for (const level of ['standard', 'easy'] as const) {
      // 沒有保留規則時，(c) 段送第一個鋪路計畫的下一步。
      expect(decide(state, [], level), level).toEqual({ type: 'build.road', edge: near!.roads[0] });
      // `far` 的目標聚落沒被擋時，它遞補為主要計畫並鋪 `edge`。
      expect(decide(state, roadOnly, level), level).toEqual({ type: 'build.road', edge });
      // 目標聚落也被擋時每個計畫都被略過：`edge` 本身沒被擋，仍不能由 (c) 段送出。道路備援只問第一個鋪路
      // 計畫的邊，那條也被擋。
      expect(decide(state, skipAll, level), level).toEqual({ type: 'turn.end' });
    }
  });
});

describe('keepCandidate: offers and hand relief', () => {
  it('offers toward the promoted primary plan', () => {
    // 城市只缺 1 ore：standard 為它開價。擋掉城市之後，開價不再要 ore。
    const state = board({ grain: 2, ore: 2, wool: 2 });
    for (const player of state.players) if (player.id !== 'p1') setHand(state, player.id, { ore: 2, brick: 2, lumber: 2 });
    state.devDeck = [];
    expect(plansOf(state)[0]!.kind).toBe('city');
    expect(decide(state, [])).toMatchObject({ type: 'trade.offer', want: { ore: 1 } });
    const command = decide(state, rejecting('build.city', 'trade.bank'))!;
    expect(command).not.toMatchObject({ want: { ore: 1 } });
    accepted(state, command);
  });

  const relief = (state: GameState, modules: readonly BotModule[]) =>
    handRelief(turnContext(viewFor(state, 'p1'), ctx, 'standard', modules));

  it('filters the development card and the road', () => {
    const state = board({ lumber: 3, brick: 3, wool: 1, grain: 1, ore: 1 });
    expect(relief(state, [])).toEqual({ type: 'build.devCard' });
    expect(relief(state, rejecting('build.devCard'))?.type).toBe('build.road');
    expect(relief(state, rejecting('build.devCard', 'build.road'))?.type).not.toBe('build.road');
  });

  it('keeps the cards of the promoted primary plan when it trades', () => {
    const state = board({ lumber: 9, grain: 2, ore: 2 });
    state.devDeck = [];
    const modules = rejecting('build.city', 'build.road');
    const target = (list: readonly BotModule[]) => relief(state, list);
    // 沒有保留規則時目標是城市（缺 ore）。
    expect(plansOf(state)[0]!.kind).toBe('city');
    expect(target(rejecting('build.road'))).toMatchObject({ type: 'trade.bank', give: 'lumber', receive: 'ore' });
    const promoted = plansOf(state, modules).find((plan) => plan.kind !== 'city')!;
    const trade = target(modules)! as unknown as { type: string; receive: (typeof RESOURCES)[number] };
    expect(trade.type).toBe('trade.bank');
    expect(promoted.cost[trade.receive] ?? 0).toBeGreaterThan(state.players[0]!.resources[trade.receive]);
  });

  it('tries the next card to give when the first one is held back', () => {
    const state = board({ lumber: 9, wool: 6 });
    state.devDeck = [];
    state.board.roads.fill(null);
    expect(relief(state, [])).toMatchObject({ type: 'trade.bank', give: 'lumber' });
    const holdLumber = keeper(
      (_turn, command) => !(command.type === 'trade.bank' && (command as unknown as { give: string }).give === 'lumber'),
    );
    expect(relief(state, holdLumber)).toMatchObject({ type: 'trade.bank', give: 'wool' });
    expect(relief(state, rejecting('trade.bank'))).toBeNull();
  });
});

describe('keepCandidate: a module that keeps everything', () => {
  it(
    'changes no decision of either level',
    () => {
      const calls = { count: 0 };
      const all = keeper(() => {
        calls.count += 1;
        return true;
      });
      let decisions = 0;
      for (const level of ['standard', 'easy'] as const) {
        runBotGame({
          seats: botSeats([level, level, level], (seat) => createBotPolicy(seat)),
          seed: 3,
          onDecision: (state, { actor, command }) => {
            const context = { selfId: actor, level, seed: 11, offerPhases: {} };
            const view = viewFor(cloneState(state), actor);
            const plain = createBotPolicy(level, { modules: [] }).decide(view, context);
            expect(createBotPolicy(level, { modules: all }).decide(view, context), `${command.type} seq ${state.seq}`).toEqual(plain);
            decisions += 1;
          },
        });
      }
      expect(decisions).toBeGreaterThan(200);
      expect(calls.count).toBeGreaterThan(0);
    },
    GAME_TIMEOUT,
  );
});
