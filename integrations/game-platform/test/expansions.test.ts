import {
  OMNISCIENT,
  rngFromInt,
  rulesetProblems,
  seatViewer,
  seedFromString,
  stateHash,
  unpackBotDecision,
  type SeatInit,
} from '@platform/game-sdk';
import { checkRedaction, replay } from '@platform/game-sdk/testing';
import {
  CK_DEFENDER_FRAME,
  CK_PILLAGE_FRAME,
  CK_PROGRESS_DECKS,
  CK_PROGRESS_DISCARD_FRAME,
  CK_SCIENCE_FRAME,
  GOLD_FRAME,
  PROFILES,
  TB_FRAME_KINDS,
  moduleCommandTypes,
  type GameEndCause,
  type GameEvent,
} from '@katan/rules';
import { describe, expect, it } from 'vitest';
import { katanBots } from '../src/bots.ts';
import { KATAN_MESSAGES } from '../src/messages.ts';
import {
  ENABLED_PROFILES,
  RULESETS,
  commandSchema,
  katanModule,
  resolveSeatColors,
  rulesetIdForProfile,
  type KatanCommand,
  type KatanHostedState,
} from '../src/module.ts';

describe('all 29 enabled Katan rulesets registration & options', () => {
  it('dynamically registers all 29 enabled profiles and excludes disabled event-card profiles', () => {
    expect(ENABLED_PROFILES).toHaveLength(29);
    expect(RULESETS).toHaveLength(29);
    expect(katanModule.rulesets).toBe(RULESETS);

    const disabledIds = PROFILES.filter((p) => !p.enabled).map((p) => rulesetIdForProfile(p.id));
    expect(disabledIds.length).toBeGreaterThanOrEqual(4);
    for (const id of disabledIds) {
      expect(RULESETS.some((r) => r.id === id)).toBe(false);
    }

    const groups = new Set<string>();
    for (const rs of RULESETS) {
      expect(rulesetProblems(rs)).toEqual([]);
      expect(rs.defaultTiming).toBe('untimed');
      expect(rs.groupKey).toBeDefined();
      groups.add(rs.groupKey!);
      expect(KATAN_MESSAGES['zh-TW'][rs.nameKey]).toBeTruthy();
      expect(KATAN_MESSAGES.en[rs.nameKey]).toBeTruthy();
      expect(KATAN_MESSAGES['zh-TW'][rs.groupKey!]).toBeTruthy();
      expect(KATAN_MESSAGES.en[rs.groupKey!]).toBeTruthy();
    }

    expect([...groups].sort()).toEqual([
      'katan.group.base',
      'katan.group.citiesKnights',
      'katan.group.explorersPirates',
      'katan.group.seafarers',
      'katan.group.seafarersCitiesKnights',
      'katan.group.tradersBarbarians',
    ]);
  });

  it('configures botLevels, setupMode options, and per-expansion timeBankMs/graceMs accurately', () => {
    for (const profile of ENABLED_PROFILES) {
      const id = rulesetIdForProfile(profile.id);
      const rs = RULESETS.find((r) => r.id === id)!;
      expect(rs).toBeDefined();
      expect(rs.seats).toEqual({
        min: Math.min(...profile.playerCounts),
        max: Math.max(...profile.playerCounts),
      });

      if (profile.ruleModules.length === 0) {
        expect(rs.botLevels).toEqual(['easy', 'normal', 'hard']);
        expect(rs.quickMatchEligible).toBe(true);
      } else {
        expect(rs.botLevels).toEqual(['easy', 'normal']);
        expect(rs.quickMatchEligible).toBe(false);
      }

      // 預設選項必須合法
      const defaultParsed = rs.options.parse({}) as { setupMode: string; orderMode: string };
      const expectedDefaultSetup = profile.setupModes.includes('variable') ? 'variable' : profile.setupModes[0];
      expect(defaultParsed.setupMode).toBe(expectedDefaultSetup);
      expect(defaultParsed.orderMode).toBe('random');

      // 每個支援與不支援的 setupMode 都必須正確驗證
      for (const mode of ['fixed', 'variable', 'official'] as const) {
        const res = rs.options.safeParse({ setupMode: mode });
        expect(res.success).toBe(profile.setupModes.includes(mode));
      }

      expect(rs.timeBankMs).toBeGreaterThanOrEqual(300_000);
      expect(rs.graceMs).toBeGreaterThanOrEqual(120_000);
    }

    // 抽檢各組 timeBankMs / graceMs
    expect(RULESETS.find((r) => r.id === rulesetIdForProfile('base-2025'))).toMatchObject({
      timeBankMs: 300_000,
      graceMs: 120_000,
    });
    expect(RULESETS.find((r) => r.id === rulesetIdForProfile('sf-new-shores-2025'))).toMatchObject({
      timeBankMs: 360_000,
      graceMs: 120_000,
    });
    expect(RULESETS.find((r) => r.id === rulesetIdForProfile('ck-2025'))).toMatchObject({
      timeBankMs: 420_000,
      graceMs: 150_000,
    });
    expect(RULESETS.find((r) => r.id === rulesetIdForProfile('sf-ck-new-shores-2025'))).toMatchObject({
      timeBankMs: 480_000,
      graceMs: 150_000,
    });
    expect(RULESETS.find((r) => r.id === rulesetIdForProfile('tb-friendly-robber-2025'))).toMatchObject({
      timeBankMs: 300_000,
      graceMs: 120_000,
    });
    expect(RULESETS.find((r) => r.id === rulesetIdForProfile('tb-fishing-2025'))).toMatchObject({
      timeBankMs: 360_000,
      graceMs: 120_000,
    });
    expect(RULESETS.find((r) => r.id === rulesetIdForProfile('tb-barbarian-attack-2025'))).toMatchObject({
      timeBankMs: 420_000,
      graceMs: 150_000,
    });
    expect(RULESETS.find((r) => r.id === rulesetIdForProfile('ep-land-ho-2025'))).toMatchObject({
      timeBankMs: 420_000,
      graceMs: 150_000,
    });
    expect(RULESETS.find((r) => r.id === rulesetIdForProfile('ep-full-2025'))).toMatchObject({
      timeBankMs: 480_000,
      graceMs: 150_000,
    });
  });
});

describe('commandSchema expansion & trade goods support', () => {
  it('accepts giveGoods/wantGoods on trade.offer and trade.revise and all registered module commands', () => {
    expect(
      commandSchema.safeParse({
        type: 'trade.offer',
        to: 'all',
        give: { lumber: 1 },
        want: {},
        wantGoods: { gold: 2 },
      }).success,
    ).toBe(true);

    expect(
      commandSchema.safeParse({
        type: 'trade.revise',
        offerId: 'o1',
        give: {},
        want: { ore: 1 },
        giveGoods: { gold: 1 },
      }).success,
    ).toBe(true);

    expect(
      commandSchema.safeParse({
        type: 'trade.offer',
        to: 'all',
        give: {},
        want: {},
        giveGoods: { gold: -1 },
      }).success,
    ).toBe(false);

    const allModTypes = new Set(ENABLED_PROFILES.flatMap((p) => moduleCommandTypes(p)));
    expect(allModTypes.size).toBeGreaterThan(20);
    for (const type of allModTypes) {
      expect(commandSchema.safeParse({ type, opId: 'op-1', extraPayload: 123 }).success).toBe(true);
    }

    // 基本版指令仍維持 strict，不接受未知欄位
    expect(commandSchema.safeParse({ type: 'turn.roll', unknownField: true }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'nonexistent.module.cmd' }).success).toBe(false);
  });
});

describe('all 29 rulesets playable via setup, sampleCommand, bots, redaction, and replay', () => {
  it('runs setup, 18 steps, redaction, bots, and deterministic replay for every enabled profile', { timeout: 60_000 }, () => {
    for (const profile of ENABLED_PROFILES) {
      const rulesetId = rulesetIdForProfile(profile.id);
      const seatCount = Math.min(...profile.playerCounts);
      const setupMode = profile.setupModes.includes('variable') ? 'variable' : profile.setupModes[0]!;
      const seed = seedFromString(`exp-smoke-${profile.id}`);
      const options = { setupMode, orderMode: 'join' as const };

      let state = katanModule.setup(rulesetId, options, seatCount, seed);
      const rng = rngFromInt(42);
      const log: Array<{ seat: number; cmd: KatanCommand }> = [];
      const allEvents: GameEvent[] = [];

      for (let step = 0; step < 18; step++) {
        const pendingList = katanModule.pending(state);
        if (pendingList.length === 0) break;
        const p = pendingList[0]!;
        const v = katanModule.view(state, seatViewer(p.seat));

        // 交替驗證 sampleCommand 與 katanBots.normal（並抽測 hard 在擴充安全降級）
        let cmd: KatanCommand | null = null;
        if (step % 3 === 0) {
          cmd = katanModule.sampleCommand!(v, p.seat, rng);
        } else {
          const level = step === 1 ? 'hard' : 'normal';
          const decision = katanBots.policies[level]!.decide({
            view: v,
            seat: p.seat,
            legal: [],
            budgetMs: 250,
            rng,
            events: allEvents
              .map((e) => katanModule.redact(e, seatViewer(p.seat)))
              .filter((e): e is GameEvent => e !== null),
          });
          cmd = unpackBotDecision(decision, commandSchema).cmd;
        }
        expect(cmd, `expected command for ${profile.id} at step ${step}`).not.toBeNull();
        expect(commandSchema.safeParse(cmd).success, `schema failed for ${profile.id}: ${JSON.stringify(cmd)}`).toBe(true);

        const applied = katanModule.apply(state, p.seat, cmd!);
        expect(applied.ok, `apply failed for ${profile.id} step ${step}: ${applied.ok ? '' : applied.code} cmd=${JSON.stringify(cmd)}`).toBe(true);
        if (!applied.ok) break;
        log.push({ seat: p.seat, cmd: cmd! });
        allEvents.push(...applied.events);
        state = applied.state;
      }

      // 驗證無資訊洩漏
      expect(checkRedaction(katanModule, state, { seatCount, events: allEvents.slice(-5) })).toEqual([]);

      // 驗證重播完全一致
      const replayed = replay(katanModule, { rulesetId, options, seatCount, seed }, log);
      expect(stateHash(replayed)).toBe(stateHash(state));
    }
  });
});

describe('expansion RNG isolation, hiddenFacts, E&P movement guard, shared victory & seat.meta.color', () => {
  it('isolates C&K progressDecks, SF forgotten-tribe devcard gifts, and TB barbarianAttack deck from boardRng', () => {
    const seed = Uint8Array.from({ length: 32 }, (_, i) => (i * 31 + 7) & 0xff);

    // 1. C&K progressDecks 隔離
    const ckFixed = katanModule.setup(rulesetIdForProfile('ck-2025'), { setupMode: 'fixed', orderMode: 'join' }, 3, seed);
    const ckVar = katanModule.setup(rulesetIdForProfile('ck-2025'), { setupMode: 'variable', orderMode: 'random' }, 3, seed);
    expect(ckFixed.game.progressDecks).toEqual(ckVar.game.progressDecks);
    expect(ckFixed.rngState).toEqual(ckVar.rngState);

    const deckTokenBefore = katanModule.hiddenFacts!(ckFixed).find((f) => f.id === 'devDeck')!.token;
    const ckMutated: KatanHostedState = structuredClone(ckFixed);
    ckMutated.game.progressDecks.trade.pop();
    const deckTokenAfter = katanModule.hiddenFacts!(ckMutated).find((f) => f.id === 'devDeck')!.token;
    expect(deckTokenAfter).not.toBe(deckTokenBefore);

    // handSecretToken 涵蓋 commodities 與 progressCards
    const handBefore = katanModule.hiddenFacts!(ckFixed).find((f) => f.id === 'hand:0')!.token;
    const ckHandMut: KatanHostedState = structuredClone(ckFixed);
    ckHandMut.game.players[0]!.commodities.paper += 1;
    expect(katanModule.hiddenFacts!(ckHandMut).find((f) => f.id === 'hand:0')!.token).not.toBe(handBefore);

    // 2. SF Forgotten Tribe：devDeck (21) + 4 張面朝下禮物 = 25 張，且不隨 boardRng 漂移
    const ftFixed = katanModule.setup(rulesetIdForProfile('sf-forgotten-tribe-2025'), { setupMode: 'fixed', orderMode: 'join' }, 3, seed);
    const ftVar = katanModule.setup(rulesetIdForProfile('sf-forgotten-tribe-2025'), { setupMode: 'variable', orderMode: 'random' }, 3, seed);
    const ftSfFixed = ftFixed.game.moduleState!.seafarers as { tribe: { gifts: Array<{ kind: string; card?: string }> } };
    const ftSfVar = ftVar.game.moduleState!.seafarers as { tribe: { gifts: Array<{ kind: string; card?: string }> } };
    const devGiftsFixed = ftSfFixed.tribe.gifts.filter((g) => g.kind === 'devcard').map((g) => g.card);
    const devGiftsVar = ftSfVar.tribe.gifts.filter((g) => g.kind === 'devcard').map((g) => g.card);
    expect(devGiftsFixed).toHaveLength(4);
    expect(ftFixed.game.devDeck).toHaveLength(21);
    expect(devGiftsFixed).toEqual(devGiftsVar);
    expect(ftFixed.game.devDeck).toEqual(ftVar.game.devDeck);

    // 3. TB Barbarian Attack 牌堆隔離
    const baJoin = katanModule.setup(rulesetIdForProfile('tb-barbarian-attack-2025'), { setupMode: 'variable', orderMode: 'join' }, 3, seed);
    const baRand = katanModule.setup(rulesetIdForProfile('tb-barbarian-attack-2025'), { setupMode: 'variable', orderMode: 'random' }, 3, seed);
    const baDeckJoin = (baJoin.game.moduleState!.tradersBarbarians as { 'tb-barbarian-attack': { deck: string[] } })['tb-barbarian-attack'].deck;
    const baDeckRand = (baRand.game.moduleState!.tradersBarbarians as { 'tb-barbarian-attack': { deck: string[] } })['tb-barbarian-attack'].deck;
    expect(baDeckJoin).toEqual(baDeckRand);

    // 4. TB Fishing 私有魚標記手牌納入 handSecretToken
    const fishState = katanModule.setup(rulesetIdForProfile('tb-fishing-2025'), { setupMode: 'variable', orderMode: 'join' }, 3, seed);
    const fishHandBefore = katanModule.hiddenFacts!(fishState).find((f) => f.id === 'hand:0')!.token;
    const fishMut: KatanHostedState = structuredClone(fishState);
    (fishMut.game.moduleState!.tradersBarbarians as { 'tb-fishing': { hands: Record<string, number[]> } })['tb-fishing'].hands.p0!.push(3);
    expect(katanModule.hiddenFacts!(fishMut).find((f) => f.id === 'hand:0')!.token).not.toBe(fishHandBefore);

    // 5. build.devCard 私有事件 token 使用完整 JSON.stringify(ev.private.params)，區分不同卡片
    const baseState = katanModule.setup(rulesetIdForProfile('base-2025'), { setupMode: 'fixed', orderMode: 'join' }, 3, seed);
    const ready: KatanHostedState = structuredClone(baseState);
    ready.game.turn.phase = 'action';
    ready.game.turn.dice = [3, 5];
    ready.game.players[0]!.resources.wool = 2;
    ready.game.players[0]!.resources.grain = 2;
    ready.game.players[0]!.resources.ore = 2;
    const buy = katanModule.apply(ready, 0, { type: 'build.devCard' });
    expect(buy.ok).toBe(true);
    if (buy.ok) {
      const evFact = buy.state.lastPrivateFacts[0]!;
      expect(evFact.token).toContain('"card"');
      expect(katanModule.view(buy.state, OMNISCIENT).secrets?.devDeck).toBeTruthy();
    }
  });

  it('does not emit optional trade.counter pending during E&P movement subphase', () => {
    const seed = seedFromString('ep-movement-guard');
    const state = katanModule.setup(rulesetIdForProfile('ep-land-ho-2025'), { setupMode: 'fixed', orderMode: 'join' }, 3, seed);
    // ep-land-ho-2025 has fixedStart so it starts directly in preroll
    expect(state.game.turn.phase).toBe('preroll');

    const tradePhase: KatanHostedState = structuredClone(state);
    tradePhase.game.turn.phase = 'action';
    tradePhase.game.turn.dice = [3, 5];
    const tradePending = katanModule.pending(tradePhase);
    expect(tradePending.some((p) => p.optional && p.kind === 'trade.counter')).toBe(true);

    const movePhase: KatanHostedState = structuredClone(tradePhase);
    (movePhase.game.moduleState!.explorersPirates as { turn: { windowId: number; phase: string } }).turn = {
      windowId: movePhase.game.windowId,
      phase: 'movement',
    };
    const movePending = katanModule.pending(movePhase);
    expect(movePending).toEqual([
      { seat: 0, kind: 'turn.action', timeoutClass: 'turn' },
    ]);
  });

  it('supports shared victories (sf-cloth-for-catan-2025) and special victory summaryKeys', () => {
    const seed = seedFromString('shared-victory');
    const base = katanModule.setup(rulesetIdForProfile('sf-cloth-for-catan-2025'), { setupMode: 'fixed', orderMode: 'join' }, 3, seed);

    // 共同勝利
    const sharedState: KatanHostedState = structuredClone(base);
    sharedState.game.turn.phase = 'gameOver';
    sharedState.game.result = {
      playerId: 'p0',
      playerIds: ['p0', 'p2'],
      reason: 'victory',
      cause: 'clothExhausted',
      atSeq: 50,
    };
    const sharedOutcome = katanModule.outcome(sharedState)!;
    expect(sharedOutcome.summaryKey).toBe('katan.outcome.clothShared');
    expect(sharedOutcome.seats).toEqual([
      { seat: 0, team: 'p0', result: 'win' },
      { seat: 1, team: 'p1', result: 'loss' },
      { seat: 2, team: 'p2', result: 'win' },
    ]);

    // 各種特殊終局原因對應獨立 summaryKey 且雙語字典齊備
    const cases: Array<[GameEndCause | undefined, string]> = [
      [undefined, 'katan.outcome.victory'],
      ['target', 'katan.outcome.victory'],
      ['clothExhausted', 'katan.outcome.clothExhausted'],
      ['wonderComplete', 'katan.outcome.wonderComplete'],
      ['wonderLead', 'katan.outcome.wonderLead'],
      ['fortressRecaptured', 'katan.outcome.fortressRecaptured'],
    ];
    for (const [cause, expectedKey] of cases) {
      const s: KatanHostedState = structuredClone(base);
      s.game.turn.phase = 'gameOver';
      s.game.result = { playerId: 'p1', reason: 'victory', cause, atSeq: 60 };
      const out = katanModule.outcome(s)!;
      expect(out.summaryKey).toBe(expectedKey);
      expect(KATAN_MESSAGES['zh-TW'][expectedKey]).toBeTruthy();
      expect(KATAN_MESSAGES.en[expectedKey]).toBeTruthy();
    }
  });

  it('honors SDK 6.1 seat.meta.color with 3-pass priority over passive preferredColor, deduplication, and fallback', () => {
    const seats = [
      { attributes: { preferredColor: 'red' }, meta: { color: 'green' } },
      { attributes: { preferredColor: 'orange' }, meta: { color: 'green' } }, // 重複 meta.color -> 第二輪改用 preferredColor: orange
      { attributes: { preferredColor: 'white' }, meta: { color: 'invalid-color' } }, // 無效 meta.color -> 第二輪退回 preferredColor: white
      { attributes: {} },
    ] as unknown as SeatInit[];

    expect(resolveSeatColors(4, seats)).toEqual(['green', 'orange', 'white', 'red']);

    // seat 0 僅有被動 preferredColor: 'red'，seat 1 在房內明確選了 meta.color: 'red' -> seat 1 優先取得 'red'
    const crossSeat = [
      { attributes: { preferredColor: 'red' } },
      { attributes: {}, meta: { color: 'red' } },
      { attributes: { preferredColor: 'blue' } },
    ] as unknown as SeatInit[];
    expect(resolveSeatColors(3, crossSeat)).toEqual(['orange', 'red', 'blue']);

    const state = katanModule.setup(
      rulesetIdForProfile('base-2025'),
      { setupMode: 'fixed', orderMode: 'join' },
      4,
      seedFromString('seat-meta-color'),
      seats,
    );
    expect(state.game.players.map((p) => p.color)).toEqual(['green', 'orange', 'white', 'red']);
  });

  it('exposes only responders[0] for sequential module frames while keeping all responders for simultaneous frames', () => {
    const seed = seedFromString('sequential-vs-simultaneous-frames');
    const tbState = katanModule.setup(
      rulesetIdForProfile('tb-merchant-trains-2025'),
      { setupMode: 'variable', orderMode: 'join' },
      3,
      seed,
    );

    // 依序作答 frame：wagonBid / gold / defender / science 只能暴露 responders[0]
    for (const [kind, module] of [
      [TB_FRAME_KINDS.wagonBid, 'tradersBarbarians'],
      [GOLD_FRAME, 'seafarers'],
      [CK_DEFENDER_FRAME, 'citiesKnights'],
      [CK_SCIENCE_FRAME, 'citiesKnights'],
    ] as const) {
      const s: KatanHostedState = structuredClone(tbState);
      s.game.pending = { kind, module, responders: ['p1', 'p2', 'p0'], data: {} };
      expect(katanModule.pending(s)).toEqual([
        { seat: 1, kind, timeoutClass: 'decision' },
      ]);
    }

    // 同時作答 frame：wagonAssign / pillage 必須暴露全部 responders
    for (const [kind, module] of [
      [TB_FRAME_KINDS.wagonAssign, 'tradersBarbarians'],
      [CK_PILLAGE_FRAME, 'citiesKnights'],
    ] as const) {
      const s: KatanHostedState = structuredClone(tbState);
      s.game.pending = { kind, module, responders: ['p1', 'p2'], data: {} };
      expect(katanModule.pending(s)).toEqual([
        { seat: 1, kind, timeoutClass: 'decision' },
        { seat: 2, kind, timeoutClass: 'decision' },
      ]);
    }
  });

  it('preserves Pirate Islands devDeck adjustments (3p: 20 cards / 0 VP, 4p: 25 cards / 19 knights / 0 VP) while isolating from boardRng', () => {
    const seed = Uint8Array.from({ length: 32 }, (_, i) => (i * 19 + 3) & 0xff);

    const pi3Join = katanModule.setup(rulesetIdForProfile('sf-pirate-islands-2025'), { setupMode: 'fixed', orderMode: 'join' }, 3, seed);
    const pi3Rand = katanModule.setup(rulesetIdForProfile('sf-pirate-islands-2025'), { setupMode: 'fixed', orderMode: 'random' }, 3, seed);
    expect(pi3Join.game.devDeck).toHaveLength(20);
    expect(pi3Join.game.devDeck.filter((c) => c === 'victoryPoint')).toHaveLength(0);
    expect(pi3Join.game.devDeck).toEqual(pi3Rand.game.devDeck);

    const pi4Join = katanModule.setup(rulesetIdForProfile('sf-pirate-islands-2025'), { setupMode: 'fixed', orderMode: 'join' }, 4, seed);
    const pi4Rand = katanModule.setup(rulesetIdForProfile('sf-pirate-islands-2025'), { setupMode: 'fixed', orderMode: 'random' }, 4, seed);
    expect(pi4Join.game.devDeck).toHaveLength(25);
    expect(pi4Join.game.devDeck.filter((c) => c === 'victoryPoint')).toHaveLength(0);
    expect(pi4Join.game.devDeck.filter((c) => c === 'knight')).toHaveLength(19);
    expect(pi4Join.game.devDeck).toEqual(pi4Rand.game.devDeck);
  });

  it('produces valid onTimeout and sampleCommand answers for non-first responders in simultaneous C&K frames', () => {
    const seed = seedFromString('ck-simultaneous-timeout');
    const ck = katanModule.setup(rulesetIdForProfile('ck-2025'), { setupMode: 'fixed', orderMode: 'join' }, 3, seed);
    const s: KatanHostedState = structuredClone(ck);
    s.game.turn.phase = 'action';
    s.game.turn.dice = [3, 4];
    const nonVpScience = CK_PROGRESS_DECKS.science.filter((c) => c !== 'printing').slice(0, 5);
    s.game.players[1]!.progressCards = nonVpScience.slice();
    s.game.players[2]!.progressCards = nonVpScience.slice();
    s.game.pending = {
      kind: CK_PROGRESS_DISCARD_FRAME,
      module: 'citiesKnights',
      responders: ['p1', 'p2'],
      data: { required: { p1: 1, p2: 1 } },
    };

    // seat 2（第二位 responder）在 pending 中且 onTimeout / sampleCommand 皆須產出合法可執行的 progress.discard
    const pend = katanModule.pending(s);
    expect(pend).toEqual([
      { seat: 1, kind: CK_PROGRESS_DISCARD_FRAME, timeoutClass: 'decision' },
      { seat: 2, kind: CK_PROGRESS_DISCARD_FRAME, timeoutClass: 'decision' },
    ]);

    const timeoutCmd = katanModule.onTimeout(s, pend[1]!);
    expect(timeoutCmd.type).toBe('progress.discard');
    expect(commandSchema.safeParse(timeoutCmd).success).toBe(true);
    const appliedTimeout = katanModule.apply(s, 2, timeoutCmd);
    expect(appliedTimeout.ok).toBe(true);

    const sampledCmd = katanModule.sampleCommand!(katanModule.view(s, seatViewer(2)), 2, rngFromInt(7));
    expect(sampledCmd?.type).toBe('progress.discard');
    const appliedSample = katanModule.apply(s, 2, sampledCmd!);
    expect(appliedSample.ok).toBe(true);
  });
});
