/**
 * 共享交易鉤子（`BotTradeHooks.allowTrade`／`proposeOffer`）與國內交易／主要計畫的 `keepCandidate` 擴充測試。
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, seededRng, type GameState } from '@katan/rules';
import { forceTurn, newGame, placeBuilding, placeRoad, setHand } from '../../rules/test/helpers.ts';
import { turnContext } from '../src/heuristic.ts';
import type { BotModule } from '../src/modules/types.ts';
import { createBotPolicy } from '../src/policy.ts';
import { proposeOffer } from '../src/trade.ts';
import type { BotCommand, BotContext, BotLevel, OfferPhase } from '../src/types.ts';
import { viewFor } from './harness.ts';

const SELF = 'p1';
const ctx: BotContext = { selfId: SELF, level: 'standard', seed: 1, offerPhases: {} };

const decide = (
  state: GameState,
  modules: readonly BotModule[],
  options: { selfId?: string; level?: BotLevel; offerPhases?: Record<string, OfferPhase> } = {},
): BotCommand | null => {
  const selfId = options.selfId ?? SELF;
  const level = options.level ?? 'standard';
  return createBotPolicy(level, { modules }).decide(viewFor(state, selfId), {
    ...ctx,
    selfId,
    level,
    offerPhases: options.offerPhases ?? {},
  });
};

function accept(state: GameState, actorId: string, command: BotCommand): GameState {
  const outcome = applyCommand(state, actorId, command, seededRng(1));
  expect(outcome.ok, `${JSON.stringify(command)}: ${JSON.stringify(outcome.ok ? null : outcome.error)}`).toBe(true);
  return outcome.ok ? outcome.state : state;
}

/** 4 人行動階段（預設輪到 p1）；清空盤面並讓城市計畫保證是 `plans[0]`（若設 `fillSettlements` 則聚落已用完）。 */
function actionBoard(hand: Parameters<typeof setHand>[2], seed = 7, fillSettlements = true): GameState {
  const { state } = newGame({ players: 4, seed });
  state.board.buildings.fill(null);
  state.board.roads.fill(null);
  forceTurn(state, 0, 'action');
  state.windowId += 1;
  placeBuilding(state, SELF, 0);
  if (fillSettlements) for (const v of [2, 4, 6, 8]) placeBuilding(state, SELF, v);
  placeRoad(state, SELF, 0);
  setHand(state, SELF, hand);
  return state;
}

describe('BotTradeHooks.allowTrade', () => {
  it('declines incoming offers in respondToOffers when allowTrade returns false', () => {
    const state = actionBoard({ grain: 2, ore: 2, lumber: 1 });
    // 輪到 p1 提出報價，p2 收到後若划算原本會同意。
    const offered = accept(state, SELF, { type: 'trade.offer', to: 'all', give: { ore: 1 }, want: { lumber: 1 } });
    setHand(offered, 'p2', { grain: 2, ore: 2, lumber: 2 });
    const p2Board = offered;
    // 先把 p2 的計畫設成缺 ore 的城市（聚落＋路）
    placeBuilding(p2Board, 'p2', 4);
    expect(decide(p2Board, [], { selfId: 'p2' })).toMatchObject({ type: 'trade.respond', response: 'consented' });

    const blocked: BotModule = {
      id: 'blocker',
      trade: { allowTrade: (_turn, partnerId) => partnerId !== SELF },
    };
    expect(decide(p2Board, [blocked], { selfId: 'p2' })).toMatchObject({ type: 'trade.respond', response: 'declined' });
  });

  it('declines counter-offers in actionDecision instead of settling when allowTrade returns false', () => {
    const state = actionBoard({ grain: 2, ore: 2, wool: 2 });
    setHand(state, 'p2', { ore: 1 });
    const counter = accept(state, 'p2', { type: 'trade.offer', to: SELF, give: { ore: 1 }, want: { wool: 1 } });
    expect(decide(counter, [])).toMatchObject({ type: 'trade.settle' });

    const blocked: BotModule = {
      id: 'blocker',
      trade: { allowTrade: (_turn, partnerId) => partnerId !== 'p2' },
    };
    expect(decide(counter, [blocked])).toMatchObject({ type: 'trade.respond', response: 'declined' });
  });

  it('filters disallowed consenters in ownOfferStep and picks a safe consenter or withdraws', () => {
    const state = actionBoard({ grain: 2, ore: 2, wool: 2 });
    setHand(state, 'p2', { ore: 1 });
    setHand(state, 'p3', { ore: 1 });
    let board = accept(state, SELF, { type: 'trade.offer', to: 'all', give: { wool: 1 }, want: { ore: 1 } });
    board = accept(board, 'p2', { type: 'trade.respond', offerId: board.offers[0]!.id, response: 'consented' });
    const offerId = board.offers[0]!.id;
    const blockP2: BotModule = {
      id: 'block-p2',
      trade: { allowTrade: (_turn, partnerId) => partnerId !== 'p2' },
    };
    // 還在收集且只有 p2 同意：先等別人；過期則撤回。
    expect(decide(board, [blockP2], { offerPhases: { [offerId]: 'collecting' } })).toBeNull();
    expect(decide(board, [blockP2], { offerPhases: { [offerId]: 'expired' } })).toEqual({ type: 'trade.withdraw', offerId });

    // 若安全的 p3 也同意，改與 p3 結算。
    board = accept(board, 'p3', { type: 'trade.respond', offerId, response: 'consented' });
    expect(decide(board, [blockP2], { offerPhases: { [offerId]: 'ready' } })).toEqual({
      type: 'trade.settle',
      offerId,
      counterparty: 'p3',
    });
  });

  it('targets a safe opponent or skips proposing when any rival fails allowTrade', () => {
    const state = actionBoard({ grain: 2, ore: 2, wool: 2 });
    state.devDeck = [];
    for (const id of ['p2', 'p3', 'p4']) setHand(state, id, { ore: 1 });
    // 沒有 allowTrade 時對全桌開價。
    expect(decide(state, [])).toMatchObject({ type: 'trade.offer', to: 'all', want: { ore: 1 } });

    // p2 被拒絕時，改針對有牌的安全對手（p3 或 p4），絕不送 to: 'all'。
    const blockP2: BotModule = {
      id: 'block-p2',
      trade: { allowTrade: (_turn, partnerId) => partnerId !== 'p2' },
    };
    const targeted = decide(state, [blockP2]);
    expect(targeted).toMatchObject({ type: 'trade.offer', want: { ore: 1 } });
    expect((targeted as { to: string }).to).not.toBe('all');
    expect((targeted as { to: string }).to).not.toBe('p2');

    // 安全對手全部沒牌時略過開價。
    setHand(state, 'p3', {});
    setHand(state, 'p4', {});
    expect(decide(state, [blockP2])).toEqual({ type: 'turn.end' });
  });

  it('does not call allowTrade or consume RNG when no module defines it', () => {
    const state = actionBoard({ grain: 2, ore: 2, wool: 2 });
    for (const id of ['p2', 'p3', 'p4']) setHand(state, id, { ore: 1 });
    const turn = turnContext(viewFor(state, SELF), ctx, 'standard', []);
    expect(proposeOffer(turn.view, turn.economy, SELF, { grain: 2, ore: 3 }, 1)).toMatchObject({
      type: 'trade.offer',
      to: 'all',
    });
  });
});

describe('keepCandidate on domestic trades and primaryPlan targets', () => {
  it('blocks trade.respond consent, counter-offer trade.settle, and own-offer settle when rejected by keepCandidate', () => {
    // 1. respondToOffers
    const base = actionBoard({ grain: 2, ore: 2, lumber: 1 });
    const offered = accept(base, SELF, { type: 'trade.offer', to: 'all', give: { ore: 1 }, want: { lumber: 1 } });
    placeBuilding(offered, 'p2', 4);
    setHand(offered, 'p2', { grain: 2, ore: 2, lumber: 2 });
    const noConsent: BotModule = {
      id: 'no-consent',
      keepCandidate: (_t, cmd) => !(cmd.type === 'trade.respond' && cmd.response === 'consented'),
    };
    expect(decide(offered, [noConsent], { selfId: 'p2' })).toMatchObject({ type: 'trade.respond', response: 'declined' });

    // 2. counter-offer trade.settle
    const counterBase = actionBoard({ grain: 2, ore: 2, wool: 2 });
    setHand(counterBase, 'p2', { ore: 1 });
    const counter = accept(counterBase, 'p2', {
      type: 'trade.offer',
      to: SELF,
      give: { ore: 1 },
      want: { wool: 1 },
    });
    expect(decide(counter, [])).toMatchObject({ type: 'trade.settle' });
    const noSettle: BotModule = { id: 'no-settle', keepCandidate: (_t, cmd) => cmd.type !== 'trade.settle' };
    expect(decide(counter, [noSettle])).toMatchObject({ type: 'trade.respond', response: 'declined' });

    // 3. ownOfferStep withdraws when trade.settle is rejected
    const ownBase = actionBoard({ grain: 2, ore: 2, wool: 2 });
    setHand(ownBase, 'p2', { ore: 1 });
    let own = accept(ownBase, SELF, {
      type: 'trade.offer',
      to: 'all',
      give: { wool: 1 },
      want: { ore: 1 },
    });
    const offerId = own.offers[0]!.id;
    own = accept(own, 'p2', { type: 'trade.respond', offerId, response: 'consented' });
    expect(decide(own, [], { offerPhases: { [offerId]: 'ready' } })).toMatchObject({ type: 'trade.settle' });
    expect(decide(own, [noSettle], { offerPhases: { [offerId]: 'ready' } })).toEqual({ type: 'trade.withdraw', offerId });
  });

  it('excludes reserved cards from proposeOffer give cards', () => {
    const state = actionBoard({ grain: 2, ore: 2, wool: 2, brick: 1 });
    state.devDeck = [];
    for (const id of ['p2', 'p3', 'p4']) setHand(state, id, { ore: 1 });
    // 擋掉給出 wool：改以 brick 開價；連 brick 也擋掉時不開價。
    const keepWool: BotModule = {
      id: 'keep-wool',
      keepCandidate: (_t, cmd) => !(cmd.type === 'trade.offer' && ((cmd as { give?: Record<string, number> }).give?.wool ?? 0) > 0),
    };
    expect(decide(state, [keepWool])).toMatchObject({ type: 'trade.offer', give: { brick: 1 }, want: { ore: 1 } });

    const keepBoth: BotModule = {
      id: 'keep-both',
      keepCandidate: (_t, cmd) =>
        !(
          cmd.type === 'trade.offer' &&
          (((cmd as { give?: Record<string, number> }).give?.wool ?? 0) > 0 ||
            ((cmd as { give?: Record<string, number> }).give?.brick ?? 0) > 0)
        ),
    };
    expect(decide(state, [keepBoth])).toEqual({ type: 'turn.end' });
  });

  it('checks settlement, longestRoad, and devCard target commands in primaryPlan before bank trades', () => {
    // 1. settlement（需先鋪路）且手牌還買不起路，有多的 ore 可換；擋掉 build.road 後不應為它做銀行交易。
    const settleBoard = actionBoard({ lumber: 1, brick: 0, ore: 4 }, 7, false);
    placeBuilding(settleBoard, SELF, 0, true);
    settleBoard.devDeck = [];
    const plans = turnContext(viewFor(settleBoard, SELF), ctx, 'standard', []).economy.plans;
    expect(plans[0]!.kind).toBe('settlement');
    expect(plans[0]!.roads.length).toBeGreaterThan(0);
    expect(decide(settleBoard, [])).toMatchObject({ type: 'trade.bank', give: 'ore' });
    const noRoad: BotModule = { id: 'no-road', keepCandidate: (_t, cmd) => cmd.type !== 'build.road' };
    expect(decide(settleBoard, [noRoad])).toEqual({ type: 'turn.end' });

    // 2. longestRoad 且買不起路，擋掉 build.road 後不做銀行交易。
    const lrBoard = actionBoard({ lumber: 1, brick: 0, wool: 4 }, 7, false);
    lrBoard.board.buildings.fill(null);
    lrBoard.devDeck = [];
    // 4 座城市 + 5 座聚落用完棋子，並放 4 條相連的道路（差 1 條拿下最長道路）
    for (const v of [0, 2, 4, 6]) placeBuilding(lrBoard, SELF, v, true);
    for (const v of [8, 10, 12, 14, 16]) placeBuilding(lrBoard, SELF, v);
    for (const e of [1, 2, 3]) placeRoad(lrBoard, SELF, e);
    const lrPlans = turnContext(viewFor(lrBoard, SELF), ctx, 'standard', []).economy.plans;
    expect(lrPlans[0]?.kind).toBe('longestRoad');
    expect(decide(lrBoard, [])).toMatchObject({ type: 'trade.bank', give: 'wool' });
    expect(decide(lrBoard, [noRoad])).toEqual({ type: 'turn.end' });

    // 3. devCard 且買不起發展卡，擋掉 build.devCard 後不做銀行交易。
    const devBoard = actionBoard({ wool: 1, grain: 1, ore: 0, lumber: 4 });
    // 聚落與城市都達到上限，只剩 devCard 計畫
    for (const v of [2, 4, 6, 8]) placeBuilding(devBoard, SELF, v);
    for (const v of [10, 12, 14, 16]) placeBuilding(devBoard, SELF, v, true);
    // 把路也放滿
    for (let e = 0; e < 15; e++) placeRoad(devBoard, SELF, e);
    const devPlans = turnContext(viewFor(devBoard, SELF), ctx, 'standard', []).economy.plans;
    expect(devPlans[0]?.kind).toBe('devCard');
    expect(decide(devBoard, [])).toMatchObject({ type: 'trade.bank', give: 'lumber', receive: 'ore' });
    const noDev: BotModule = { id: 'no-dev', keepCandidate: (_t, cmd) => cmd.type !== 'build.devCard' };
    expect(decide(devBoard, [noDev])).toEqual({ type: 'turn.end' });
  });
});

describe('BotTradeHooks.proposeOffer', () => {
  it('invokes module proposeOffer in actionDecision step 5 and honors Command, null, and undefined', () => {
    const state = actionBoard({ grain: 2, ore: 2, wool: 2 });
    state.devDeck = [];
    for (const id of ['p2', 'p3', 'p4']) setHand(state, id, { ore: 1 });

    const customCmd: BotCommand = { type: 'trade.offer', to: 'p2', give: { wool: 2 }, want: { ore: 1 } };
    const customHook: BotModule = { id: 'custom', trade: { proposeOffer: () => customCmd } };
    expect(decide(state, [customHook])).toEqual(customCmd);

    // null：由模組接管但不開價（不退回 base），改走後面的 turn.end。
    const suppressHook: BotModule = { id: 'suppress', trade: { proposeOffer: () => null } };
    expect(decide(state, [suppressHook])).toEqual({ type: 'turn.end' });

    // undefined：不歸模組管，退回 base proposeOffer。
    const passHook: BotModule = { id: 'pass', trade: { proposeOffer: () => undefined } };
    expect(decide(state, [passHook])).toMatchObject({ type: 'trade.offer', to: 'all', want: { ore: 1 } });
  });
});
