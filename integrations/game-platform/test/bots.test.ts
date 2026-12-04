import { rngFromInt, seatViewer, seedFromString, unpackBotDecision } from '@platform/game-sdk';
import { trackTable } from '../../../packages/bots/src/tracker.ts';
import type { GameEvent } from '@katan/rules';
import { describe, expect, it, vi } from 'vitest';
import {
  OFFER_COLLECT_MS,
  OFFER_PATIENCE_RECHECK_MS,
  createKatanBots,
  katanBots,
  reconstructEvents,
} from '../src/bots.ts';
import { RULESET_BASE, commandSchema, katanModule, type KatanHostedState } from '../src/module.ts';

function advancePastSetup(seedNum: number): { state: KatanHostedState; history: GameEvent[] } {
  let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString(`bots-${seedNum}`));
  const history: GameEvent[] = [];
  const rng = rngFromInt(seedNum);
  for (let i = 0; i < 12; i++) {
    const p = katanModule.pending(state)[0]!;
    const v = katanModule.view(state, seatViewer(p.seat));
    const res = katanBots.policies.normal!.decide({
      view: v,
      seat: p.seat,
      legal: [],
      budgetMs: 200,
      rng,
      events: history.map((e) => katanModule.redact(e, seatViewer(p.seat))).filter((e): e is GameEvent => e !== null),
    });
    const { cmd } = unpackBotDecision(res, commandSchema);
    expect(cmd).not.toBeNull();
    const applied = katanModule.apply(state, p.seat, cmd!);
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error(applied.code);
    history.push(...applied.events);
    state = applied.state;
  }
  return { state, history };
}

describe('katanBots provider', () => {
  it('supports easy, normal, and hard policies and reconstructs complete TableBelief for hard', () => {
    const { state, history } = advancePastSetup(1234);
    const p = katanModule.pending(state)[0]!;
    const v = katanModule.view(state, seatViewer(p.seat));
    const redactedEvents = history
      .map((e) => katanModule.redact(e, seatViewer(p.seat)))
      .filter((e): e is GameEvent => e !== null);

    const continuous = reconstructEvents(v, redactedEvents);
    expect(continuous[0]?.seq).toBe(1);
    expect(continuous.at(-1)?.seq).toBe(v.seq);

    const belief = trackTable({ ...v, events: continuous }, `p${p.seat}`);
    expect(belief.complete).toBe(true);

    for (const [level, budgetMs] of [
      ['easy', 250],
      ['normal', 500],
      ['hard', 1500],
    ] as const) {
      const start = performance.now();
      const decision = katanBots.policies[level]!.decide({
        view: v,
        seat: p.seat,
        legal: [],
        budgetMs,
        rng: rngFromInt(55),
        events: redactedEvents,
      });
      const elapsed = performance.now() - start;
      const { cmd } = unpackBotDecision(decision, commandSchema);
      expect(cmd).not.toBeNull();
      expect(commandSchema.safeParse(cmd).success).toBe(true);
      expect(elapsed).toBeLessThan(budgetMs);
    }
  });

  it('progresses open trade offer phases statelessly via recheckAttempt across BotProvider instances without Date.now()', () => {
    const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('Date.now must not be called in pure bot policy');
    });
    try {
      const { state, history } = advancePastSetup(42);
      const forced = structuredClone(state);
      forced.game.turn.phase = 'action';
      forced.game.turn.dice = [4, 4];
      forced.game.players[0]!.resources.lumber = 2;

      const offered = katanModule.apply(forced, 0, {
        type: 'trade.offer',
        to: 'all',
        give: { lumber: 1 },
        want: { ore: 1 },
      });
      expect(offered.ok).toBe(true);
      if (!offered.ok) return;

      const fullHistory = [...history, ...offered.events];
      const v0 = katanModule.view(offered.state, seatViewer(0));
      const ev0 = fullHistory
        .map((e) => katanModule.redact(e, seatViewer(0)))
        .filter((e): e is GameEvent => e !== null);
      const offerId = v0.offers.find((o) => o.status === 'open')!.id;

      // 不同的 createKatanBots() 實例依 recheckAttempt 0 -> 1 -> 2 必須產出完全相同的決策
      const botsA = createKatanBots();
      const botsB = createKatanBots();
      const botsC = createKatanBots();

      const d1 = unpackBotDecision(
        botsA.policies.normal!.decide({ view: v0, seat: 0, legal: [], budgetMs: 200, rng: rngFromInt(1), events: ev0, recheckAttempt: 0 }),
        commandSchema,
      );
      expect(d1).toEqual({ cmd: null, recheckAfterMs: OFFER_COLLECT_MS });

      // 中途有人回應（view.seq 前進、recheckAttempt 重置為 0）仍應保持 collecting，不得提前退場或結算
      const responded = katanModule.apply(offered.state, 1, { type: 'trade.respond', offerId, response: 'declined' });
      expect(responded.ok).toBe(true);
      if (!responded.ok) return;
      const v0AfterReply = katanModule.view(responded.state, seatViewer(0));
      const ev0AfterReply = [...fullHistory, ...responded.events]
        .map((e) => katanModule.redact(e, seatViewer(0)))
        .filter((e): e is GameEvent => e !== null);
      const dAfterReply = unpackBotDecision(
        createKatanBots().policies.normal!.decide({
          view: v0AfterReply,
          seat: 0,
          legal: [],
          budgetMs: 200,
          rng: rngFromInt(4),
          events: ev0AfterReply,
          recheckAttempt: 0,
        }),
        commandSchema,
      );
      expect(dAfterReply).toEqual({ cmd: null, recheckAfterMs: OFFER_COLLECT_MS });

      const d2 = unpackBotDecision(
        botsB.policies.normal!.decide({
          view: v0AfterReply,
          seat: 0,
          legal: [],
          budgetMs: 200,
          rng: rngFromInt(2),
          events: ev0AfterReply,
          recheckAttempt: 1,
        }),
        commandSchema,
      );
      expect(d2).toEqual({ cmd: null, recheckAfterMs: OFFER_PATIENCE_RECHECK_MS });

      const d3 = unpackBotDecision(
        botsC.policies.normal!.decide({
          view: v0AfterReply,
          seat: 0,
          legal: [],
          budgetMs: 200,
          rng: rngFromInt(3),
          events: ev0AfterReply,
          recheckAttempt: 2,
        }),
        commandSchema,
      );
      expect(d3.cmd).toEqual({ type: 'trade.withdraw', offerId });

      // 無提案時的 optional trade.counter：非行動者回傳 { cmd: null } 且不排程 recheck
      const v1NoOffer = katanModule.view(forced, seatViewer(1));
      const ev1NoOffer = history
        .map((e) => katanModule.redact(e, seatViewer(1)))
        .filter((e): e is GameEvent => e !== null);
      const counterDecision = unpackBotDecision(
        botsA.policies.normal!.decide({
          view: v1NoOffer,
          seat: 1,
          legal: [],
          budgetMs: 200,
          rng: rngFromInt(9),
          events: ev1NoOffer,
          recheckAttempt: 0,
        }),
        commandSchema,
      );
      expect(counterDecision).toEqual({ cmd: null });

      // 模擬不計時局中對手交替送出合法回應，使平台每次重設 recheckAttempt = 0；seq 達 maxOfferSteps 時仍強制撤回
      let curState = responded.state;
      let curEvents = [...fullHistory, ...responded.events];
      const maxOfferSteps = Math.max(4, (v0AfterReply.players.length - 1) * 2 + 1);
      const createdSeq = v0AfterReply.offers.find((o) => o.id === offerId)!.createdSeq;
      let stepIdx = 0;
      while (curState.game.seq - createdSeq < maxOfferSteps) {
        const responderSeat = stepIdx % 2 === 0 ? 1 : 2;
        const responderId = `p${responderSeat}`;
        const prevReply = curState.game.offers.find((o) => o.id === offerId)?.responses[responderId];
        const nextReply = prevReply === 'interested' ? 'declined' : 'interested';
        const replyRes = katanModule.apply(curState, responderSeat, {
          type: 'trade.respond',
          offerId,
          response: nextReply,
        });
        expect(replyRes.ok).toBe(true);
        if (!replyRes.ok) return;
        curState = replyRes.state;
        curEvents = [...curEvents, ...replyRes.events];
        stepIdx++;
      }

      const v0AtCap = katanModule.view(curState, seatViewer(0));
      const ev0AtCap = curEvents
        .map((e) => katanModule.redact(e, seatViewer(0)))
        .filter((e): e is GameEvent => e !== null);
      const cappedDecision = unpackBotDecision(
        createKatanBots().policies.normal!.decide({
          view: v0AtCap,
          seat: 0,
          legal: [],
          budgetMs: 200,
          rng: rngFromInt(10),
          events: ev0AtCap,
          recheckAttempt: 0,
        }),
        commandSchema,
      );
      expect(cappedDecision.cmd).toEqual({ type: 'trade.withdraw', offerId });
      expect(dateNowSpy).not.toHaveBeenCalled();
    } finally {
      dateNowSpy.mockRestore();
    }
  });

  it('settles a favorable direct counteroffer in a single step without prior trade.respond consented', () => {
    const { state, history } = advancePastSetup(77);
    const forced = structuredClone(state);
    forced.game.turn.phase = 'action';
    forced.game.turn.dice = [4, 4];
    forced.game.offers = [];
    forced.game.players[0]!.resources.lumber = 4;
    forced.game.players[1]!.resources.ore = 4;
    forced.game.players[1]!.resources.wool = 2;

    // 對手（seat 1）直接對主動方 bot（seat 0）提出大幅有利的反提案
    const counter = katanModule.apply(forced, 1, {
      type: 'trade.offer',
      to: 'p0',
      give: { ore: 3, wool: 1 },
      want: { lumber: 1 },
    });
    expect(counter.ok).toBe(true);
    if (!counter.ok) return;
    const offerId = counter.state.game.offers[0]!.id;

    const v0 = katanModule.view(counter.state, seatViewer(0));
    const ev0 = [...history, ...counter.events]
      .map((e) => katanModule.redact(e, seatViewer(0)))
      .filter((e): e is GameEvent => e !== null);

    const decision = unpackBotDecision(
      katanBots.policies.normal!.decide({
        view: v0,
        seat: 0,
        legal: [],
        budgetMs: 500,
        rng: rngFromInt(88),
        events: ev0,
      }),
      commandSchema,
    );
    expect(decision.cmd).toEqual({ type: 'trade.settle', offerId });

    const settled = katanModule.apply(counter.state, 0, decision.cmd!);
    expect(settled.ok).toBe(true);
    if (settled.ok) {
      expect(settled.state.game.offers[0]?.status).toBe('completed');
    }
  });

  it('reconstructs continuous seq 1..view.seq for hard bots after snapshot restore even when input.events is empty', () => {
    const { state } = advancePastSetup(55);
    const snapshotJson = JSON.stringify(state);
    const restored = JSON.parse(snapshotJson) as typeof state;

    const restoredView = katanModule.view(restored, seatViewer(0));
    const events = reconstructEvents(restoredView, []);
    expect(events.length).toBeGreaterThanOrEqual(restoredView.seq);
    expect(events[0]?.seq).toBe(1);
    expect(events.at(-1)?.seq).toBe(restoredView.seq);
    for (let i = 1; i < events.length; i++) {
      expect(events[i]!.seq - events[i - 1]!.seq).toBeLessThanOrEqual(1);
    }

    const decision = unpackBotDecision(
      katanBots.policies.hard!.decide({
        view: restoredView,
        seat: 0,
        legal: [],
        budgetMs: 1_500,
        rng: rngFromInt(99),
        events: [],
      }),
      commandSchema,
    );
    expect(decision.cmd).not.toBeNull();
  });

  it('tolerates legacy snapshots missing eventHistory and privateFacts without throwing', () => {
    const { state } = advancePastSetup(56);
    const legacy = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
    delete legacy.eventHistory;
    delete legacy.privateFacts;
    legacy.lastPrivateFacts = [{ seq: 99, token: 'secret:legacy:99', visibleTo: [0] }];
    const restored = legacy as unknown as typeof state;

    const restoredView = katanModule.view(restored, seatViewer(0));
    expect(restoredView.events).toEqual(restored.initialEvents);
    expect(katanModule.hiddenFacts?.(restored)).toEqual(
      expect.arrayContaining([{ id: 'event:99', token: 'secret:legacy:99', visibleTo: [0] }]),
    );

    const p = katanModule.pending(restored)[0]!;
    const cmd = katanModule.sampleCommand!(katanModule.view(restored, seatViewer(p.seat)), p.seat, rngFromInt(12))!;
    const applied = katanModule.apply(restored, p.seat, cmd);
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(applied.state.eventHistory?.length).toBe(applied.events.length);
      expect(katanModule.hiddenFacts?.(applied.state)).toEqual(
        expect.arrayContaining([{ id: 'event:99', token: 'secret:legacy:99', visibleTo: [0] }]),
      );
    }
  });
});
