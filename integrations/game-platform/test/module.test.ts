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

    // 結算後不再有 trade.respond，退回為可主動反提案的 trade.counter
    expect(katanModule.pending(settled.state)).toEqual([
      { seat: 0, kind: 'turn.action', timeoutClass: 'turn' },
      { seat: 1, kind: 'trade.counter', timeoutClass: 'response', optional: true },
      { seat: 2, kind: 'trade.counter', timeoutClass: 'response', optional: true },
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

  it('uses full 32-byte seed entropy and isolates public board stream from private devDeck/dice stream', () => {
    const seedA = Uint8Array.from({ length: 32 }, (_, i) => (i < 4 ? 0xaa : i + 1));
    const seedB = Uint8Array.from({ length: 32 }, (_, i) => (i < 4 ? 0xaa : i + 101));

    const stateA = katanModule.setup(RULESET_BASE, { setupMode: 'variable', orderMode: 'random' }, 4, seedA);
    const stateB = katanModule.setup(RULESET_BASE, { setupMode: 'variable', orderMode: 'random' }, 4, seedB);

    const omniA = katanModule.view(stateA, OMNISCIENT);
    const omniB = katanModule.view(stateB, OMNISCIENT);
    expect(omniA.devDeck).not.toEqual(omniB.devDeck);
    expect(stateA.rngState).not.toEqual(stateB.rngState);

    // 同一 seed replay 必須完全一致
    const rng = rngFromInt(77);
    let cur = stateA;
    const log: Array<{ seat: number; cmd: KatanCommand }> = [];
    for (let i = 0; i < 16; i++) {
      const p = katanModule.pending(cur)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(cur, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(cur, p.seat, cmd);
      expect(r.ok).toBe(true);
      if (!r.ok) break;
      log.push({ seat: p.seat, cmd });
      cur = r.state;
    }
    const replayed = replay(katanModule, { rulesetId: RULESET_BASE, options: { setupMode: 'variable', orderMode: 'random' }, seatCount: 4, seed: seedA }, log);
    expect(stateHash(replayed)).toBe(stateHash(cur));
  });

  it('allows non-active trade.counter offer when offers is empty and blocks it in pairedActor === 2', () => {
    const seed = seedFromString('counter-offer-5p');
    let state = katanModule.setup(RULESET_PAIRED, { setupMode: 'official', orderMode: 'join' }, 5, seed);
    const rng = rngFromInt(55);
    for (let i = 0; i < 20; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, cmd);
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }

    const actionState = structuredClone(state);
    actionState.game.turn.phase = 'action';
    actionState.game.turn.dice = [2, 6];
    actionState.game.turn.pairedActor = 1;
    actionState.game.offers = [];
    actionState.game.players[1]!.resources.ore += 2;

    const pend = katanModule.pending(actionState);
    expect(pend[0]).toEqual({ seat: 0, kind: 'turn.action', timeoutClass: 'turn' });
    expect(pend.slice(1)).toEqual([
      { seat: 1, kind: 'trade.counter', timeoutClass: 'response', optional: true },
      { seat: 2, kind: 'trade.counter', timeoutClass: 'response', optional: true },
      { seat: 3, kind: 'trade.counter', timeoutClass: 'response', optional: true },
      { seat: 4, kind: 'trade.counter', timeoutClass: 'response', optional: true },
    ]);

    const counterRes = katanModule.apply(actionState, 1, {
      type: 'trade.offer',
      to: 'p0',
      give: { ore: 1 },
      want: { lumber: 1 },
    });
    expect(counterRes.ok).toBe(true);

    // 5-6 人搭檔第二行動窗口不可進行玩家交易：不發 trade.counter 且非行動者提案被拒
    const pairedSecond = structuredClone(actionState);
    pairedSecond.game.turn.pairedActor = 2;
    expect(katanModule.pending(pairedSecond)).toEqual([
      { seat: 0, kind: 'turn.action', timeoutClass: 'turn' },
    ]);
    const blocked = katanModule.apply(pairedSecond, 1, {
      type: 'trade.offer',
      to: 'p0',
      give: { ore: 1 },
      want: { lumber: 1 },
    });
    expect(blocked.ok).toBe(false);
  });

  it('redacts raw hidden player fields, dev.bought card, and robber.stole resource across viewers', () => {
    const seed = seedFromString('raw-redaction');
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seed);
    const rng = rngFromInt(12);
    for (let i = 0; i < 12; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, cmd);
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }

    // 1. 原始 view 欄位遮罩：spectator 與非本人座位不得看到 resources/devCards/newDevCards/ownScore/devDeck
    const s0View = katanModule.view(state, seatViewer(0));
    expect(s0View.devDeck).toBeUndefined();
    expect(s0View.players.find((p) => p.id === 'p0')?.resources).toBeDefined();
    expect(s0View.players.find((p) => p.id === 'p0')?.devCards).toBeDefined();
    expect(s0View.players.find((p) => p.id === 'p1')?.resources).toBeUndefined();
    expect(s0View.players.find((p) => p.id === 'p1')?.devCards).toBeUndefined();
    expect(s0View.players.find((p) => p.id === 'p1')?.newDevCards).toBeUndefined();
    expect(s0View.players.find((p) => p.id === 'p1')?.ownScore).toBeUndefined();

    const specView = katanModule.view(state, SPECTATOR);
    expect(specView.devDeck).toBeUndefined();
    for (const p of specView.players) {
      expect(p.resources).toBeUndefined();
      expect(p.devCards).toBeUndefined();
      expect(p.newDevCards).toBeUndefined();
      expect(p.ownScore).toBeUndefined();
    }

    // 2. build.devCard 事件：僅買家與 omniscient 看得到 params.card；其他座位與 spectator 必須剝除
    const buyState = structuredClone(state);
    buyState.game.turn.phase = 'action';
    buyState.game.turn.dice = [3, 5];
    buyState.game.players[0]!.resources.wool += 1;
    buyState.game.players[0]!.resources.grain += 1;
    buyState.game.players[0]!.resources.ore += 1;
    const bought = katanModule.apply(buyState, 0, { type: 'build.devCard' });
    expect(bought.ok).toBe(true);
    if (!bought.ok) return;
    const boughtRaw = bought.events.find((e) => e.type === 'build.devCard')!;
    expect(boughtRaw).toBeDefined();
    expect(katanModule.redact(boughtRaw, seatViewer(0))?.params.card).toBeDefined();
    expect(katanModule.redact(boughtRaw, OMNISCIENT)?.params.card).toBeDefined();
    expect(katanModule.redact(boughtRaw, seatViewer(1))?.params.card).toBeUndefined();
    expect(katanModule.redact(boughtRaw, SPECTATOR)?.params.card).toBeUndefined();

    // 3. robber.stole 事件：僅行搶者(seat 0)、受害者(seat 1)與 omniscient 看得到 params.resource
    const robState = structuredClone(bought.state);
    robState.game.players[0]!.devCards.push('knight');
    robState.game.players[1]!.resources.brick += 1;
    const vP1 = robState.game.board.buildings.findIndex((b) => b?.player === 'p1');
    const topo = getTopology(robState.game.board.layout.topologyId);
    const hex = topo.vertices[vP1]!.hexes.find(
      (h) => h !== robState.game.board.robber && robState.game.board.layout.terrain[h] !== 'sea',
    )!;
    const knightRes = katanModule.apply(robState, 0, { type: 'dev.playKnight', hex });
    expect(knightRes.ok).toBe(true);
    if (!knightRes.ok) return;
    const stealRes = katanModule.apply(knightRes.state, 0, { type: 'pending.steal', victim: 'p1' });
    expect(stealRes.ok).toBe(true);
    if (!stealRes.ok) return;
    const stoleRaw = stealRes.events.find((e) => e.type === 'robber.stole')!;
    expect(stoleRaw).toBeDefined();
    expect(katanModule.redact(stoleRaw, seatViewer(0))?.params.resource).toBeDefined();
    expect(katanModule.redact(stoleRaw, seatViewer(1))?.params.resource).toBeDefined();
    expect(katanModule.redact(stoleRaw, OMNISCIENT)?.params.resource).toBeDefined();
    expect(katanModule.redact(stoleRaw, seatViewer(2))?.params.resource).toBeUndefined();
    expect(katanModule.redact(stoleRaw, SPECTATOR)?.params.resource).toBeUndefined();
  });

  it('rejects duplicate identical trade.respond with E_ALREADY_RESPONDED without advancing seq', () => {
    const seed = seedFromString('dup-respond');
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seed);
    const rng = rngFromInt(19);
    for (let i = 0; i < 12; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, cmd);
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }
    const actionState = structuredClone(state);
    actionState.game.turn.phase = 'action';
    actionState.game.turn.dice = [3, 5];
    actionState.game.players[0]!.resources.lumber += 2;

    const offered = katanModule.apply(actionState, 0, {
      type: 'trade.offer',
      to: 'all',
      give: { lumber: 1 },
      want: { ore: 1 },
    });
    expect(offered.ok).toBe(true);
    if (!offered.ok) return;
    const offerId = offered.state.game.offers[0]!.id;

    const firstReply = katanModule.apply(offered.state, 1, { type: 'trade.respond', offerId, response: 'interested' });
    expect(firstReply.ok).toBe(true);
    if (!firstReply.ok) return;

    const dupReply = katanModule.apply(firstReply.state, 1, { type: 'trade.respond', offerId, response: 'interested' });
    expect(dupReply.ok).toBe(false);
    if (!dupReply.ok) {
      expect(dupReply.code).toBe('E_ALREADY_RESPONDED');
    }
    expect(firstReply.state.game.seq).toBe(offered.state.game.seq + 1);

    // sampleCommand 不得重抽同一位座位已回覆過的結果（維持 SDK-INV-04）
    const p1View = katanModule.view(firstReply.state, seatViewer(1));
    const sampleRng = rngFromInt(77);
    for (let i = 0; i < 10; i++) {
      const sampled = katanModule.sampleCommand!(p1View, 1, sampleRng);
      expect(sampled).toEqual({ type: 'trade.respond', offerId, response: 'declined' });
    }
    const declinedReply = katanModule.apply(firstReply.state, 1, { type: 'trade.respond', offerId, response: 'declined' });
    expect(declinedReply.ok).toBe(true);
    if (declinedReply.ok) {
      const timeoutCmd = katanModule.onTimeout(declinedReply.state, {
        seat: 1,
        kind: 'trade.respond',
        timeoutClass: 'response',
        optional: true,
      });
      expect(timeoutCmd).toEqual({ type: 'trade.respond', offerId, response: 'interested' });
    }
  });

  it('rejects offerRevision-pinned consent or settle with E_OFFER_CHANGED after revise while allowing unpinned bot settle', () => {
    const seed = seedFromString('counter-settle-offer-revision');
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seed);
    const rng = rngFromInt(23);
    for (let i = 0; i < 12; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, cmd);
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }
    const actionState = structuredClone(state);
    actionState.game.turn.phase = 'action';
    actionState.game.turn.dice = [3, 5];
    actionState.game.players[0]!.resources.lumber += 2;
    actionState.game.players[1]!.resources.ore += 2;

    const counter = katanModule.apply(actionState, 1, {
      type: 'trade.offer',
      to: 'p0',
      give: { ore: 1 },
      want: { lumber: 1 },
    });
    expect(counter.ok).toBe(true);
    if (!counter.ok) return;
    const offerId = counter.state.game.offers[0]!.id;

    // Bot 原生不帶 offerRevision 可單步直接結算定向反提案
    const botDirectSettle = katanModule.apply(counter.state, 0, { type: 'trade.settle', offerId });
    expect(botDirectSettle.ok).toBe(true);

    const consented = katanModule.apply(counter.state, 0, {
      type: 'trade.respond',
      offerId,
      response: 'consented',
      offerRevision: 1,
    });
    expect(consented.ok).toBe(true);
    if (!consented.ok) return;

    // 對方 revise 升版至 revision 2 後，攜帶舊 offerRevision: 1 的 consent 與 settle 皆須回 E_OFFER_CHANGED
    const revised = katanModule.apply(consented.state, 1, {
      type: 'trade.revise',
      offerId,
      give: { ore: 1 },
      want: { lumber: 2 },
    });
    expect(revised.ok).toBe(true);
    if (!revised.ok) return;

    const staleConsent = katanModule.apply(revised.state, 0, {
      type: 'trade.respond',
      offerId,
      response: 'consented',
      offerRevision: 1,
    });
    expect(staleConsent.ok).toBe(false);
    if (!staleConsent.ok) expect(staleConsent.code).toBe('E_OFFER_CHANGED');

    const staleSettle = katanModule.apply(revised.state, 0, {
      type: 'trade.settle',
      offerId,
      offerRevision: 1,
    });
    expect(staleSettle.ok).toBe(false);
    if (!staleSettle.ok) expect(staleSettle.code).toBe('E_OFFER_CHANGED');

    // 最新版 offerRevision: 2 可正常 consent 並 settle
    const freshConsent = katanModule.apply(revised.state, 0, {
      type: 'trade.respond',
      offerId,
      response: 'consented',
      offerRevision: 2,
    });
    expect(freshConsent.ok).toBe(true);
    if (!freshConsent.ok) return;
    const freshSettle = katanModule.apply(freshConsent.state, 0, {
      type: 'trade.settle',
      offerId,
      offerRevision: 2,
    });
    expect(freshSettle.ok).toBe(true);
  });

  it('records opId in a 64-entry recentAccepted ring buffer while preserving strict schema rejection', () => {
    expect(commandSchema.safeParse({ type: 'turn.roll', opId: 'bridge-1' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'turn.roll', opId: 'bridge-1', extra: 1 }).success).toBe(false);

    const seed = seedFromString('opid-ring');
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seed);
    const rng = rngFromInt(31);
    for (let i = 0; i < 12; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, { ...cmd, opId: `setup-${i}` });
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }

    const actionState = structuredClone(state);
    actionState.game.turn.phase = 'action';
    actionState.game.turn.dice = [3, 5];
    actionState.game.players[0]!.resources.lumber += 2;
    const offered = katanModule.apply(actionState, 0, {
      type: 'trade.offer',
      to: 'all',
      give: { lumber: 1 },
      want: { ore: 1 },
      opId: 'offer-op',
    });
    expect(offered.ok).toBe(true);
    if (!offered.ok) return;
    const offerId = offered.state.game.offers[0]!.id;

    let cur = offered.state;
    for (let step = 0; step < 65; step++) {
      const response = step % 2 === 0 ? 'interested' : 'declined';
      const r = katanModule.apply(cur, 1, { type: 'trade.respond', offerId, response, opId: `r-${step}` });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      cur = r.state;
    }
    const v = katanModule.view(cur, seatViewer(0));
    expect(v.recentAccepted).toHaveLength(64);
    expect(v.recentAccepted[0]?.opId).toBe('r-1');
    expect(v.recentAccepted.at(-1)?.opId).toBe('r-64');
  });

  it('keeps devDeck and first roll identical for the same 32-byte seed across different board/order RNG consumption', () => {
    const fixedSeed = Uint8Array.from({ length: 32 }, (_, i) => (i * 17 + 5) & 0xff);
    let sFixed = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, fixedSeed);
    let sVar = katanModule.setup(RULESET_BASE, { setupMode: 'variable', orderMode: 'random' }, 3, fixedSeed);

    const deckFixed = katanModule.view(sFixed, OMNISCIENT).devDeck;
    const deckVar = katanModule.view(sVar, OMNISCIENT).devDeck;
    expect(deckFixed).toEqual(deckVar);
    expect(sFixed.rngState).toEqual(sVar.rngState);

    const rngA = rngFromInt(303);
    const rngB = rngFromInt(303);
    for (let i = 0; i < 12; i++) {
      const pA = katanModule.pending(sFixed)[0]!;
      const cA = katanModule.sampleCommand!(katanModule.view(sFixed, seatViewer(pA.seat)), pA.seat, rngA)!;
      const rA = katanModule.apply(sFixed, pA.seat, cA);
      if (!rA.ok) throw new Error(rA.code);
      sFixed = rA.state;

      const pB = katanModule.pending(sVar)[0]!;
      const cB = katanModule.sampleCommand!(katanModule.view(sVar, seatViewer(pB.seat)), pB.seat, rngB)!;
      const rB = katanModule.apply(sVar, pB.seat, cB);
      if (!rB.ok) throw new Error(rB.code);
      sVar = rB.state;
    }

    const rollFixed = katanModule.apply(sFixed, katanModule.pending(sFixed)[0]!.seat, { type: 'turn.roll' });
    const rollVar = katanModule.apply(sVar, katanModule.pending(sVar)[0]!.seat, { type: 'turn.roll' });
    expect(rollFixed.ok).toBe(true);
    expect(rollVar.ok).toBe(true);
    if (rollFixed.ok && rollVar.ok) {
      expect(rollFixed.state.game.turn.dice).toEqual(rollVar.state.game.turn.dice);
    }
  });
});
