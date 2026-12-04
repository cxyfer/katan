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

  it('progresses open trade offer phases purely (6_000 -> 14_000 -> expired) without Date.now()', () => {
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

      const bots = createKatanBots();
      const d1 = unpackBotDecision(
        bots.policies.normal!.decide({ view: v0, seat: 0, legal: [], budgetMs: 200, rng: rngFromInt(1), events: ev0 }),
        commandSchema,
      );
      expect(d1).toEqual({ cmd: null, recheckAfterMs: OFFER_COLLECT_MS });

      const d2 = unpackBotDecision(
        bots.policies.normal!.decide({ view: v0, seat: 0, legal: [], budgetMs: 200, rng: rngFromInt(2), events: ev0 }),
        commandSchema,
      );
      expect(d2).toEqual({ cmd: null, recheckAfterMs: OFFER_PATIENCE_RECHECK_MS });

      const d3 = unpackBotDecision(
        bots.policies.normal!.decide({ view: v0, seat: 0, legal: [], budgetMs: 200, rng: rngFromInt(3), events: ev0 }),
        commandSchema,
      );
      expect(d3.cmd).toEqual({ type: 'trade.withdraw', offerId });
      expect(dateNowSpy).not.toHaveBeenCalled();
    } finally {
      dateNowSpy.mockRestore();
    }
  });
});
