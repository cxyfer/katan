import {
  OMNISCIENT,
  SPECTATOR,
  rngFromInt,
  rulesetProblems,
  seatViewer,
  seedFromString,
  stateHash,
  unpackBotDecision,
  type GameModule,
  type Pending,
  type Rng,
  type SeatInit,
} from '@platform/game-sdk';
import { checkRedaction, fuzz, replay } from '@platform/game-sdk/testing';
import { actionHints, getTopology, PLAYER_COLORS, type GameEvent } from '@katan/rules';
import { describe, expect, it } from 'vitest';
import { katanBots } from '../src/bots.ts';
import {
  RULESET_BASE,
  RULESET_PAIRED,
  commandSchema,
  katanModule,
  resolveSeatColors,
  type KatanCommand,
  type KatanHostedState,
  type KatanHostedView,
} from '../src/module.ts';

function chooseFastStep({
  state,
  pending,
  legal,
  rng,
}: {
  state: KatanHostedState;
  pending: Pending;
  legal: KatanCommand[];
  rng: Rng;
}): KatanCommand {
  if (pending.optional) return rng.pick(legal);
  const view = katanModule.view(state, seatViewer(pending.seat));
  const decision = katanBots.policies.easy!.decide({
    view,
    seat: pending.seat,
    legal: [],
    budgetMs: 50,
    rng,
    events: view.initialEvents,
  });
  const { cmd } = unpackBotDecision(decision, commandSchema);
  return cmd ?? rng.pick(legal);
}

describe('katanModule SDK contract', () => {
  it('omits legal, passes rulesetProblems, and validates commandSchema', () => {
    expect(katanModule.legal).toBeUndefined();
    expect(typeof katanModule.sampleCommand).toBe('function');
    expect(katanModule.resume).toBe('suspend');
    for (const rs of katanModule.rulesets) {
      expect(rulesetProblems(rs)).toEqual([]);
    }
    expect(commandSchema.safeParse({ type: 'turn.roll' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'trade.offer', to: 'all', give: { lumber: 1 }, want: { ore: 1 } }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'build.road', edge: -1 }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'unknown.cmd' }).success).toBe(false);
  });

  it('passes fuzz invariants for base-2025 (3p, 4p)', () => {
    const report = fuzz(katanModule, {
      games: 4,
      seed: 101,
      rulesetIds: [RULESET_BASE],
      seatCounts: [3, 4],
      options: { setupMode: 'variable', orderMode: 'random' },
      maxSteps: 4000,
      redactionEvery: 5,
      legalSamples: 2,
      illegalSamples: 2,
      purity: true,
      determinism: true,
      choose: chooseFastStep,
      seats: ({ seatCount, rng }) =>
        Array.from({ length: seatCount }, (_, i): SeatInit =>
          i === 0 ? { attributes: { preferredColor: rng.pick(PLAYER_COLORS) } } : { attributes: {} },
        ),
    });
    expect(report.failures).toEqual([]);
    expect(report.games).toBe(4);
  });

  it('passes fuzz invariants for base-paired-2025 (5p, 6p)', () => {
    const report = fuzz(katanModule, {
      games: 3,
      seed: 202,
      rulesetIds: [RULESET_PAIRED],
      seatCounts: [5, 6],
      options: { setupMode: 'official', orderMode: 'random' },
      maxSteps: 5000,
      redactionEvery: 5,
      legalSamples: 2,
      illegalSamples: 2,
      purity: true,
      determinism: true,
      choose: chooseFastStep,
    });
    expect(report.failures).toEqual([]);
    expect(report.games).toBe(3);
  });

  it('resolves preferredColor with 2-pass conflict-free assignment and deterministic orderMode replay', () => {
    const seats: SeatInit[] = [
      { attributes: { preferredColor: 'blue' } },
      { attributes: { preferredColor: 'blue' } },
      { attributes: { preferredColor: 'green' } },
      { attributes: {} },
    ];
    expect(resolveSeatColors(4, seats)).toEqual(['blue', 'red', 'green', 'orange']);

    const seed = seedFromString('order-mode-777');
    const sJoin = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 4, seed, seats);
    expect(sJoin.game.players.map((p) => p.id)).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(sJoin.game.players.find((p) => p.id === 'p0')?.color).toBe('blue');
    expect(sJoin.game.players.find((p) => p.id === 'p1')?.color).toBe('red');
    expect(sJoin.game.players.find((p) => p.id === 'p2')?.color).toBe('green');
    expect(sJoin.game.players.find((p) => p.id === 'p3')?.color).toBe('orange');

    const sRandom1 = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'random' }, 4, seed, seats);
    const sRandom2 = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'random' }, 4, seed, seats);
    expect(stateHash(sRandom1)).toBe(stateHash(sRandom2));
    expect(new Set(sRandom1.game.players.map((p) => p.color)).size).toBe(4);

    // Replay determinism with random orderMode and commands
    const rng = rngFromInt(42);
    let cur = sRandom1;
    const log: Array<{ seat: number; cmd: KatanCommand }> = [];
    for (let i = 0; i < 16; i++) {
      const p = katanModule.pending(cur)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(cur, seatViewer(p.seat)), p.seat, rng)!;
      const res = katanModule.apply(cur, p.seat, cmd);
      expect(res.ok).toBe(true);
      if (!res.ok) break;
      log.push({ seat: p.seat, cmd });
      cur = res.state;
    }
    const replayed = replay(katanModule, { rulesetId: RULESET_BASE, options: { setupMode: 'fixed', orderMode: 'random' }, seatCount: 4, seed, seats }, log);
    expect(stateHash(replayed)).toBe(stateHash(cur));
  });

  it('passes checkRedaction with 0 leaks and catches intentional view/event leaks', () => {
    const seed = seedFromString('redaction-99');
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seed);

    // 跑完起始設置並強制觸發一次 robber.stole 產生私有事件
    const rng = rngFromInt(99);
    for (let i = 0; i < 12; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, cmd);
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }
    // 給 p1 一張資源、p0 一張騎士卡，模擬打出騎士並搶劫 p1
    const hacked: KatanHostedState = structuredClone(state);
    hacked.game.players[0]!.devCards.push('knight');
    hacked.game.players[1]!.resources.ore += 1;
    const vertexWithP1 = hacked.game.board.buildings.findIndex((b) => b?.player === 'p1');
    expect(vertexWithP1).toBeGreaterThanOrEqual(0);
    const topo = getTopology(hacked.game.board.layout.topologyId);
    const targetHex = topo.vertices[vertexWithP1]!.hexes.find(
      (hex) => hex !== hacked.game.board.robber && hacked.game.board.layout.terrain[hex] !== 'sea',
    )!;
    const kRes = katanModule.apply(hacked, 0, { type: 'dev.playKnight', hex: targetHex });
    expect(kRes.ok).toBe(true);
    let afterStealState = kRes.ok ? kRes.state : hacked;
    let stealEvents: GameEvent[] = [];
    const stealPending = katanModule.pending(afterStealState).find((p) => p.kind === 'steal');
    expect(stealPending).toBeDefined();
    if (stealPending) {
      const sRes = katanModule.apply(afterStealState, stealPending.seat, { type: 'pending.steal', victim: 'p1' });
      expect(sRes.ok).toBe(true);
      if (sRes.ok) {
        afterStealState = sRes.state;
        stealEvents = sRes.events;
      }
    }
    expect(stealEvents.some((e) => e.private)).toBe(true);

    // 正向：完全無洩漏，且 omniscient 看得到完整真相
    expect(checkRedaction(katanModule, afterStealState, { seatCount: 3, events: stealEvents })).toEqual([]);
    const omni = katanModule.view(afterStealState, OMNISCIENT);
    expect(omni.devDeck?.length).toBeGreaterThan(0);
    expect(omni.players.every((p) => p.resources !== undefined)).toBe(true);
    expect(katanModule.view(afterStealState, SPECTATOR).devDeck).toBeUndefined();

    // 反向 1：若 view 洩漏其他座位的 secrets，checkRedaction 必須抓到
    const leakyViewMod: GameModule<KatanHostedState, KatanCommand, KatanHostedView, GameEvent> = {
      ...katanModule,
      view: (s, viewer) => {
        const v = katanModule.view(s, viewer);
        if (viewer.kind === 'seat' && viewer.seat === 2) {
          return { ...v, secrets: { ...v.secrets, hands: { p0: katanModule.hiddenFacts(s).find((f) => f.id === 'hand:0')!.token } } };
        }
        return v;
      },
    };
    const viewLeaks = checkRedaction(leakyViewMod, afterStealState, { seatCount: 3, events: stealEvents });
    expect(viewLeaks.some((l) => l.viewer === 'seat:2' && l.where === 'view' && l.factId === 'hand:0')).toBe(true);

    // 反向 2：若 redact 對未授權座位未剝除私有事件欄位（spectator 仍正常遮蔽），checkRedaction 必須抓到
    const leakyEventMod: GameModule<KatanHostedState, KatanCommand, KatanHostedView, GameEvent> = {
      ...katanModule,
      redact: (e, viewer) => (viewer.kind === 'spectator' ? katanModule.redact(e, viewer) : e),
    };
    const eventLeaks = checkRedaction(leakyEventMod, afterStealState, { seatCount: 3, events: stealEvents });
    expect(eventLeaks.some((l) => l.viewer === 'seat:2' && l.where === 'event')).toBe(true);
  });

  it('emits optional: true trade.respond pending for eligible non-active seats and clears after withdraw/settle', () => {
    const seed = seedFromString('trade-33');
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seed);
    const rng = rngFromInt(33);
    for (let i = 0; i < 12; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, cmd);
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }
    // 推進到 action phase（保證非 7 點）
    const forced = structuredClone(state);
    forced.game.turn.phase = 'action';
    forced.game.turn.dice = [3, 5];
    forced.game.players[0]!.resources.lumber += 2;
    forced.game.players[1]!.resources.ore += 2;
    forced.game.players[2]!.resources.grain += 2;

    const offered = katanModule.apply(forced, 0, {
      type: 'trade.offer',
      to: 'all',
      give: { lumber: 1 },
      want: { ore: 1 },
    });
    expect(offered.ok).toBe(true);
    if (!offered.ok) return;

    const pend = katanModule.pending(offered.state);
    expect(pend).toEqual([
      { seat: 0, kind: 'turn.action', timeoutClass: 'turn' },
      { seat: 1, kind: 'trade.respond', timeoutClass: 'response', optional: true },
      { seat: 2, kind: 'trade.respond', timeoutClass: 'response', optional: true },
    ]);

    const offerId = offered.state.game.offers[0]!.id;
    const consented = katanModule.apply(offered.state, 1, { type: 'trade.respond', offerId, response: 'consented' });
    expect(consented.ok).toBe(true);
    if (!consented.ok) return;

    const settled = katanModule.apply(consented.state, 0, { type: 'trade.settle', offerId, counterparty: 'p1' });
    expect(settled.ok).toBe(true);
    if (!settled.ok) return;

    // 結算後不應再有 optional trade.respond
    expect(katanModule.pending(settled.state)).toEqual([
      { seat: 0, kind: 'turn.action', timeoutClass: 'turn' },
    ]);

    // 驗證達到勝利點數後 outcome 成立、pending 清空且統計鍵與隊伍代號正確
    const done = structuredClone(settled.state);
    const p0 = done.game.players.find((p) => p.id === 'p0')!;
    p0.bonusPoints = 10;
    p0.resources.lumber += 1;
    p0.resources.brick += 1;
    const legalRoad = actionHints(done.game, 'p0').legalRoads[0]!;
    const ended = katanModule.apply(done, 0, { type: 'build.road', edge: legalRoad });
    expect(ended.ok).toBe(true);
    if (ended.ok) {
      const out = katanModule.outcome(ended.state);
      expect(out).not.toBeNull();
      expect(katanModule.pending(ended.state)).toEqual([]);
      for (const s of out!.seats) {
        expect(s.team).toBe(`p${s.seat}`);
        expect(Object.keys(out!.stats![s.seat]!).sort()).toEqual(['knightsPlayed', 'longestRoad', 'victoryPoints']);
      }
    }
  });
});
