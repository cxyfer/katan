import {
  COSTS,
  PLAYER_COLORS,
  RESOURCES,
  actionHints,
  applyCommand,
  createGame,
  effectivePending,
  pendingResponders,
  projectEvent,
  projectGame,
  requireProfile,
  scoreOf,
  shuffle,
  type CardKind,
  type Command,
  type GameEvent,
  type GameState,
  type GameView,
  type PlayerColor,
  type Resource,
  type Rng as KatanRng,
  type SetupMode,
} from '@katan/rules';
import { fallbackDecision } from '@katan/bots';
import type { GameOrderMode } from '@katan/protocol';
import {
  type ApplyResult,
  type GameModule,
  type HiddenFact,
  type Outcome,
  type Pending,
  type Rng,
  type RulesetDef,
  type SeatId,
  type SeatInit,
  type Viewer,
} from '@platform/game-sdk';
import { z } from 'zod';

export const RULES_VERSION = '1';
export const GAME_ID = 'katan';

export const RULESET_BASE = 'katan/base-2025@1';
export const RULESET_PAIRED = 'katan/base-paired-2025@1';

export const KATAN_QUICK_PHRASES = [
  'goodLuck',
  'niceTrade',
  'anybodyLumber',
  'anybodyBrick',
  'anybodyWool',
  'anybodyGrain',
  'anybodyOre',
  'goodGame',
] as const;

export type KatanCommand = Command;

export interface KatanPrivateEventFact {
  seq: number;
  token: string;
  visibleTo: SeatId[];
}

export type RngTuple = [number, number, number, number];

export interface KatanHostedState {
  rulesetId: string;
  setupMode: SetupMode;
  orderMode: GameOrderMode;
  matchTag: string;
  rngState: RngTuple;
  seatToPlayerId: string[];
  initialEvents: GameEvent[];
  lastPrivateFacts: KatanPrivateEventFact[];
  game: GameState;
}

export interface KatanHostedView extends GameView {
  rulesetId: string;
  setupMode: SetupMode;
  orderMode: GameOrderMode;
  matchTag: string;
  initialEvents: GameEvent[];
  devDeck?: string[];
  secrets?: {
    hand?: string;
    hands?: Record<string, string>;
    devDeck?: string;
  };
}

const resourceSchema = z.enum(['lumber', 'brick', 'wool', 'grain', 'ore']);
const cardKindSchema = z.enum(['lumber', 'brick', 'wool', 'grain', 'ore', 'paper', 'cloth', 'coin']);
const countSchema = z.number().int().min(0);
const cardMapSchema = z
  .object({
    lumber: countSchema,
    brick: countSchema,
    wool: countSchema,
    grain: countSchema,
    ore: countSchema,
    paper: countSchema,
    cloth: countSchema,
    coin: countSchema,
  })
  .partial()
  .strict();

export const commandSchema: z.ZodType<KatanCommand> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('setup.placeBuilding'), vertex: z.number().int().min(0) }).strict(),
  z.object({ type: z.literal('setup.placeRoad'), edge: z.number().int().min(0) }).strict(),
  z.object({ type: z.literal('turn.roll') }).strict(),
  z.object({ type: z.literal('turn.end') }).strict(),
  z.object({ type: z.literal('build.road'), edge: z.number().int().min(0) }).strict(),
  z.object({ type: z.literal('build.settlement'), vertex: z.number().int().min(0) }).strict(),
  z.object({ type: z.literal('build.city'), vertex: z.number().int().min(0) }).strict(),
  z.object({ type: z.literal('build.devCard') }).strict(),
  z.object({ type: z.literal('dev.playKnight'), hex: z.number().int().min(0).nullable() }).strict(),
  z.object({ type: z.literal('dev.playRoadBuilding') }).strict(),
  z.object({ type: z.literal('dev.playYearOfPlenty') }).strict(),
  z.object({ type: z.literal('dev.playMonopoly'), resource: resourceSchema }).strict(),
  z.object({ type: z.literal('pending.discard'), resources: z.array(cardKindSchema) }).strict(),
  z.object({ type: z.literal('pending.moveRobber'), hex: z.number().int().min(0).nullable() }).strict(),
  z.object({ type: z.literal('pending.steal'), victim: z.string().min(1) }).strict(),
  z.object({ type: z.literal('pending.takeResource'), resource: resourceSchema }).strict(),
  z.object({ type: z.literal('trade.bank'), give: cardKindSchema, receive: cardKindSchema }).strict(),
  z
    .object({
      type: z.literal('trade.offer'),
      to: z.string().min(1),
      give: cardMapSchema,
      want: cardMapSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('trade.respond'),
      offerId: z.string().min(1),
      response: z.enum(['declined', 'interested', 'consented']),
    })
    .strict(),
  z
    .object({
      type: z.literal('trade.revise'),
      offerId: z.string().min(1),
      give: cardMapSchema,
      want: cardMapSchema,
    })
    .strict(),
  z.object({ type: z.literal('trade.withdraw'), offerId: z.string().min(1) }).strict(),
  z
    .object({
      type: z.literal('trade.settle'),
      offerId: z.string().min(1),
      counterparty: z.string().min(1).optional(),
    })
    .strict(),
]);

const baseOptionsSchema = z.object({
  setupMode: z.enum(['fixed', 'variable']).default('variable'),
  orderMode: z.enum(['join', 'random']).default('random'),
});

const pairedOptionsSchema = z.object({
  setupMode: z.enum(['fixed', 'variable', 'official']).default('variable'),
  orderMode: z.enum(['join', 'random']).default('random'),
});

export const RULESETS: RulesetDef[] = [
  {
    id: RULESET_BASE,
    family: 'katan/base-2025',
    nameKey: 'katan.ruleset.base-2025',
    groupKey: 'katan.group.base',
    seats: { min: 3, max: 4 },
    options: baseOptionsSchema,
    rankedEligible: false,
    quickMatchEligible: true,
    botLevels: ['easy', 'normal', 'hard'],
    defaultTiming: 'untimed',
    timeBankMs: 300_000,
    graceMs: 120_000,
  },
  {
    id: RULESET_PAIRED,
    family: 'katan/base-paired-2025',
    nameKey: 'katan.ruleset.base-paired-2025',
    groupKey: 'katan.group.base',
    seats: { min: 5, max: 6 },
    options: pairedOptionsSchema,
    rankedEligible: false,
    quickMatchEligible: true,
    botLevels: ['easy', 'normal', 'hard'],
    defaultTiming: 'untimed',
    timeBankMs: 300_000,
    graceMs: 120_000,
  },
];

function err(code: string): ApplyResult<KatanHostedState, GameEvent> {
  return { ok: false, code, messageKey: `katan.err.${code}` };
}

function platformSeatFromPlayerId(playerId: string): SeatId {
  const parsed = Number.parseInt(playerId.slice(1), 10);
  if (!playerId.startsWith('p') || !Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`invalid hosted playerId: ${playerId}`);
  }
  return parsed;
}

function rotl32(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

function mix32(z: number): number {
  let h = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function xoshiroStep(s: RngTuple): number {
  const result = Math.imul(rotl32(Math.imul(s[1], 5), 7), 9) >>> 0;
  const t = (s[1] << 9) >>> 0;
  s[2] = (s[2] ^ s[0]) >>> 0;
  s[3] = (s[3] ^ s[1]) >>> 0;
  s[1] = (s[1] ^ s[2]) >>> 0;
  s[0] = (s[0] ^ s[3]) >>> 0;
  s[2] = (s[2] ^ t) >>> 0;
  s[3] = rotl32(s[3], 11);
  return result;
}

/**
 * 吸收完整 seed 位元組並以 domain tag 分離公開版圖與私有遊戲亂數流，
 * 避免從公開資訊回推未公開發展卡牌堆與後續擲骰。
 */
function seedRngState(seed: Uint8Array, domain: string): RngTuple {
  const dom = new TextEncoder().encode(domain);
  const st: RngTuple = [0x9e3779b9, 0x243f6a88, 0xb7e15162, 0x3c6ef372];
  let idx = 0;
  const absorb = (byte: number) => {
    const lane = idx & 3;
    st[lane] = mix32((st[lane]! ^ byte) + Math.imul(idx + 1, 0x9e3779b9));
    idx++;
  };
  for (const b of dom) absorb(b);
  absorb(0xff);
  absorb(seed.length & 0xff);
  absorb((seed.length >>> 8) & 0xff);
  absorb((seed.length >>> 16) & 0xff);
  for (const b of seed) absorb(b);
  if ((st[0] | st[1] | st[2] | st[3]) === 0) st[0] = 0x9e3779b9;
  for (let i = 0; i < 16; i++) xoshiroStep(st);
  return st;
}

function nextRng(seed: RngTuple): { rng: KatanRng; nextState: () => RngTuple } {
  const st: RngTuple = [seed[0], seed[1], seed[2], seed[3]];
  const rng: KatanRng = {
    int(maxExclusive: number): number {
      if (maxExclusive <= 0) throw new Error('maxExclusive must be positive');
      const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
      for (;;) {
        const value = xoshiroStep(st);
        if (value < limit) return value % maxExclusive;
      }
    },
  };
  return { rng, nextState: () => [st[0], st[1], st[2], st[3]] };
}

/** 兩階段無衝突配對玩家偏好顏色：第一輪依座位序先搶先得，第二輪為衝突或未設定者補上剩餘顏色。 */
export function resolveSeatColors(seatCount: number, seats?: SeatInit[]): PlayerColor[] {
  const assigned: (PlayerColor | null)[] = Array.from({ length: seatCount }, () => null);
  const used = new Set<PlayerColor>();
  for (let i = 0; i < seatCount; i++) {
    const pref = seats?.[i]?.attributes?.preferredColor as PlayerColor | undefined;
    if (pref && (PLAYER_COLORS as readonly string[]).includes(pref) && !used.has(pref)) {
      assigned[i] = pref;
      used.add(pref);
    }
  }
  const available = PLAYER_COLORS.filter((color) => !used.has(color));
  let cursor = 0;
  return assigned.map((color) => color ?? available[cursor++]!);
}

function handSecretToken(s: KatanHostedState, seat: SeatId): string {
  const playerId = s.seatToPlayerId[seat]!;
  const p = s.game.players.find((candidate) => candidate.id === playerId)!;
  const res = RESOURCES.map((r) => p.resources[r]).join(',');
  return `secret:katan:hand:${s.matchTag}:${seat}:${s.game.seq}:${res}:${p.devCards.join('.')}:${p.newDevCards.join('.')}`;
}

function deckSecretToken(s: KatanHostedState): string {
  return `secret:katan:deck:${s.matchTag}:${s.game.seq}:${s.game.devDeck.join('.')}`;
}

function setup(
  rulesetId: string,
  options: unknown,
  seatCount: number,
  seed: Uint8Array,
  seats?: SeatInit[],
): KatanHostedState {
  const def = RULESETS.find((r) => r.id === rulesetId);
  if (!def) throw new Error(`unknown ruleset ${rulesetId}`);
  if (seatCount < def.seats.min || seatCount > def.seats.max) {
    throw new Error(`bad seat count ${seatCount} for ${rulesetId}`);
  }
  const parsed = (rulesetId === RULESET_PAIRED ? pairedOptionsSchema : baseOptionsSchema).parse(options ?? {});
  const profileId = rulesetId === RULESET_PAIRED ? 'base-paired-2025' : 'base-2025';

  // 公開版圖與對局 tag 使用獨立 domain RNG；發展卡牌堆與後續對局轉移改用私有 domain RNG。
  const boardRng = nextRng(seedRngState(seed, 'katan:board')).rng;
  const tagState = seedRngState(seed, 'katan:tag');
  const matchTag = (xoshiroStep(tagState) ^ xoshiroStep(tagState)).toString(16).padStart(8, '0');
  const { rng: playRng, nextState: nextPlayState } = nextRng(seedRngState(seed, 'katan:play'));

  const colors = resolveSeatColors(seatCount, seats);
  const seatToPlayerId = Array.from({ length: seatCount }, (_, seat) => `p${seat}`);
  const initialPlayers = seatToPlayerId.map((id, seat) => ({
    id,
    nickname: `P${seat + 1}`,
    color: colors[seat]!,
  }));
  const orderedPlayers = parsed.orderMode === 'random' ? shuffle(initialPlayers, boardRng) : initialPlayers;

  const game = createGame({
    profileId,
    players: orderedPlayers,
    setupMode: parsed.setupMode,
    rng: boardRng,
  });
  game.devDeck = shuffle(requireProfile(profileId).devDeck, playRng);
  const initialEvents = game.log.slice();
  game.log = [];

  return {
    rulesetId,
    setupMode: parsed.setupMode,
    orderMode: parsed.orderMode,
    matchTag,
    rngState: nextPlayState(),
    seatToPlayerId,
    initialEvents,
    lastPrivateFacts: [],
    game,
  };
}

function pending(s: KatanHostedState): Pending[] {
  if (s.game.result !== null || s.game.turn.phase === 'gameOver') return [];
  const { pending: frame } = effectivePending(s.game);
  if (frame !== null) {
    return pendingResponders(frame).map((playerId) => ({
      seat: platformSeatFromPlayerId(playerId),
      kind: frame.kind,
      timeoutClass: 'decision' as const,
    }));
  }
  const setupState = s.game.turn.setup;
  if (s.game.turn.phase === 'setup' && setupState) {
    const actorIdx = setupState.order[setupState.index] ?? s.game.turn.seat;
    const actorId = s.game.players[actorIdx]!.id;
    return [{ seat: platformSeatFromPlayerId(actorId), kind: 'setup', timeoutClass: 'turn' }];
  }
  const actorId = s.game.players[s.game.turn.seat]!.id;
  const actorSeat = platformSeatFromPlayerId(actorId);
  if (s.game.turn.phase === 'preroll') {
    return [{ seat: actorSeat, kind: 'turn.preroll', timeoutClass: 'turn' }];
  }
  const activeItem: Pending = { seat: actorSeat, kind: 'turn.action', timeoutClass: 'turn' };
  if (s.game.turn.phase === 'action') {
    const profile = requireProfile(s.game.profileId);
    const pairedBlocked = profile.paired && s.game.turn.pairedActor === 2;
    if (!pairedBlocked) {
      const respondSeats = new Set<SeatId>();
      for (const offer of s.game.offers) {
        if (offer.status !== 'open' || offer.windowId !== s.game.windowId) continue;
        for (const player of s.game.players) {
          if (player.id === actorId || player.id === offer.from) continue;
          if (offer.to === 'all' || offer.to === player.id) {
            respondSeats.add(platformSeatFromPlayerId(player.id));
          }
        }
      }
      const optionalItems: Pending[] = [];
      for (const player of s.game.players) {
        if (player.id === actorId) continue;
        const seat = platformSeatFromPlayerId(player.id);
        optionalItems.push({
          seat,
          kind: respondSeats.has(seat) ? 'trade.respond' : 'trade.counter',
          timeoutClass: 'response',
          optional: true,
        });
      }
      optionalItems.sort((a, b) => a.seat - b.seat);
      return [activeItem, ...optionalItems];
    }
  }
  return [activeItem];
}

function apply(prev: KatanHostedState, seat: SeatId, cmd: KatanCommand): ApplyResult<KatanHostedState, GameEvent> {
  if (prev.game.result !== null || prev.game.turn.phase === 'gameOver') return err('E_GAME_OVER');
  const actorId = prev.seatToPlayerId[seat];
  if (!actorId) return err('E_INVALID_COMMAND');
  const parsed = commandSchema.safeParse(cmd);
  if (!parsed.success) return err('bad-command');
  if (!pending(prev).some((item) => item.seat === seat)) return err('E_NOT_YOUR_TURN');

  const { rng, nextState } = nextRng(prev.rngState);
  const outcome = applyCommand(prev.game, actorId, parsed.data, rng);
  if (!outcome.ok) return err(outcome.error.code);

  const nextGame = outcome.state;
  nextGame.log = [];

  const lastPrivateFacts: KatanPrivateEventFact[] = [];
  const events = outcome.events.map((ev): GameEvent => {
    if (!ev.private) return ev;
    const token = `secret:katan:event:${prev.matchTag}:${ev.seq}:${String(ev.private.params.resource ?? '')}`;
    const visibleTo = ev.private.to.map(platformSeatFromPlayerId);
    lastPrivateFacts.push({ seq: ev.seq, token, visibleTo });
    return {
      ...ev,
      private: {
        to: ev.private.to.slice(),
        params: { ...ev.private.params, secret: token },
      },
    };
  });

  return {
    ok: true,
    state: {
      ...prev,
      rngState: nextState(),
      lastPrivateFacts,
      game: nextGame,
    },
    events,
  };
}

function view(s: KatanHostedState, viewer: Viewer): KatanHostedView {
  if (viewer.kind === 'seat') {
    const playerId = s.seatToPlayerId[viewer.seat];
    if (!playerId) throw new Error(`unknown seat ${viewer.seat}`);
    const hints = s.game.result ? undefined : actionHints(s.game, playerId);
    const projected = projectGame(s.game, playerId, hints ? { hints } : {});
    return {
      ...projected,
      rulesetId: s.rulesetId,
      setupMode: s.setupMode,
      orderMode: s.orderMode,
      matchTag: s.matchTag,
      initialEvents: s.initialEvents,
      secrets: {
        hand: handSecretToken(s, viewer.seat),
      },
    };
  }
  if (viewer.kind === 'omniscient') {
    const projected = projectGame(s.game, '__omniscient__');
    const players = projected.players.map((pv) => {
      const full = s.game.players.find((p) => p.id === pv.id)!;
      return {
        ...pv,
        resources: { ...full.resources },
        commodities: { ...full.commodities },
        devCards: full.devCards.slice(),
        newDevCards: full.newDevCards.slice(),
        progressCards: full.progressCards.slice(),
        newProgressCards: full.newProgressCards.slice(),
        ownScore: scoreOf(s.game, full.id, { includeHidden: true }),
      };
    });
    return {
      ...projected,
      players,
      rulesetId: s.rulesetId,
      setupMode: s.setupMode,
      orderMode: s.orderMode,
      matchTag: s.matchTag,
      initialEvents: s.initialEvents,
      devDeck: s.game.devDeck.slice(),
      secrets: {
        hands: Object.fromEntries(s.seatToPlayerId.map((id, i) => [id, handSecretToken(s, i)])),
        devDeck: deckSecretToken(s),
      },
    };
  }
  const projected = projectGame(s.game, '__spectator__');
  return {
    ...projected,
    rulesetId: s.rulesetId,
    setupMode: s.setupMode,
    orderMode: s.orderMode,
    matchTag: s.matchTag,
    initialEvents: s.initialEvents,
  };
}

function redact(e: GameEvent, viewer: Viewer): GameEvent | null {
  if (viewer.kind === 'omniscient') {
    if (!e.private) return { seq: e.seq, type: e.type, params: { ...e.params } };
    return { seq: e.seq, type: e.type, params: { ...e.params, ...e.private.params } };
  }
  if (viewer.kind === 'spectator') {
    return projectEvent(e, '__spectator__');
  }
  return projectEvent(e, `p${viewer.seat}`);
}

function canAffordCost(
  resources: Record<Resource, number>,
  cost: Partial<Record<Resource, number>>,
): boolean {
  return RESOURCES.every((r) => resources[r] >= (cost[r] ?? 0));
}

function ownedCounts(v: KatanHostedView, playerId: string): { settlements: number; cities: number; roads: number } {
  let settlements = 0;
  let cities = 0;
  let roads = 0;
  for (const b of v.board.buildings) {
    if (!b || b.player !== playerId) continue;
    if (b.city) cities++;
    else settlements++;
  }
  for (const r of v.board.roads) {
    if (r?.player === playerId) roads++;
  }
  return { settlements, cities, roads };
}

function legalRobberHexesFromView(v: KatanHostedView): number[] {
  const out: number[] = [];
  for (let i = 0; i < v.board.terrain.length; i++) {
    if (i !== v.board.robber && v.board.terrain[i] !== 'sea') out.push(i);
  }
  return out;
}

function sampleCommand(v: KatanHostedView, seat: SeatId, rng: Rng): KatanCommand | null {
  const playerId = `p${seat}`;
  if (v.result) return null;
  const me = v.players.find((p) => p.id === playerId);
  if (!me || !me.resources) return null;

  const p = v.pending;
  if (p) {
    switch (p.kind) {
      case 'discard': {
        if (!p.waitingFor.includes(playerId)) return null;
        const count = p.required[playerId] ?? 0;
        const cards: CardKind[] = [];
        for (const r of RESOURCES) {
          for (let i = 0; i < me.resources[r]; i++) cards.push(r);
        }
        const picked = rng.shuffle(cards).slice(0, count);
        return { type: 'pending.discard', resources: picked };
      }
      case 'moveRobber': {
        if (p.actor !== playerId) return null;
        const hexes = legalRobberHexesFromView(v);
        if (hexes.length === 0) return null;
        return { type: 'pending.moveRobber', hex: rng.pick(hexes) };
      }
      case 'steal': {
        if (p.actor !== playerId || p.candidates.length === 0) return null;
        return { type: 'pending.steal', victim: rng.pick(p.candidates) };
      }
      case 'yearOfPlenty': {
        if (p.actor !== playerId) return null;
        const avail = RESOURCES.filter((r) => v.bank[r] > 0);
        if (avail.length === 0) return null;
        return { type: 'pending.takeResource', resource: rng.pick(avail) };
      }
      case 'freeRoads': {
        if (p.actor !== playerId || !v.hints?.legalRoads.length) return null;
        return { type: 'build.road', edge: rng.pick(v.hints.legalRoads) };
      }
      default:
        return null;
    }
  }

  if (v.turn.phase === 'setup') {
    if (v.turn.playerId !== playerId || !v.hints) return null;
    if (v.turn.setup?.stage === 'building' && v.hints.legalSettlements.length > 0) {
      return { type: 'setup.placeBuilding', vertex: rng.pick(v.hints.legalSettlements) };
    }
    if (v.turn.setup?.stage === 'road' && v.hints.legalRoads.length > 0) {
      return { type: 'setup.placeRoad', edge: rng.pick(v.hints.legalRoads) };
    }
    return null;
  }

  if (v.turn.phase === 'preroll') {
    if (v.turn.playerId !== playerId) return null;
    const candidates: KatanCommand[] = [];
    if (v.hints?.canRoll) candidates.push({ type: 'turn.roll' });
    if (!v.turn.devCardPlayed && me.devCards?.includes('knight')) {
      const hexes = legalRobberHexesFromView(v);
      if (hexes.length > 0) candidates.push({ type: 'dev.playKnight', hex: rng.pick(hexes) });
    }
    return candidates.length > 0 ? rng.pick(candidates) : null;
  }

  if (v.turn.phase === 'action') {
    if (v.turn.playerId !== playerId) {
      const openOffers = v.offers.filter(
        (offer) =>
          offer.status === 'open' &&
          offer.windowId === v.windowId &&
          offer.from !== playerId &&
          (offer.to === 'all' || offer.to === playerId),
      );
      if (openOffers.length === 0) return null;
      const offer = rng.pick(openOffers);
      const response = rng.pick(['declined', 'interested'] as const);
      return { type: 'trade.respond', offerId: offer.id, response };
    }

    const hints = v.hints;
    if (!hints) return null;
    const profile = requireProfile(v.profileId);
    const counts = ownedCounts(v, playerId);

    // 按動作類別抽樣，確保建造與結束回合保有合理權重，隨機局不會拖太長
    const buckets: KatanCommand[][] = [];

    if (hints.legalSettlements.length > 0 && counts.settlements < profile.pieces.settlements && canAffordCost(me.resources, COSTS.settlement)) {
      buckets.push([{ type: 'build.settlement', vertex: rng.pick(hints.legalSettlements) }]);
    }
    if (hints.legalCities.length > 0 && counts.cities < profile.pieces.cities && canAffordCost(me.resources, COSTS.city)) {
      buckets.push([{ type: 'build.city', vertex: rng.pick(hints.legalCities) }]);
    }
    if (hints.legalRoads.length > 0 && counts.roads < profile.pieces.roads && canAffordCost(me.resources, COSTS.road)) {
      buckets.push([{ type: 'build.road', edge: rng.pick(hints.legalRoads) }]);
    }
    if (v.devDeckSize > 0 && canAffordCost(me.resources, COSTS.devCard)) {
      buckets.push([{ type: 'build.devCard' }]);
    }

    const bankTrades: KatanCommand[] = [];
    for (const give of RESOURCES) {
      if (me.resources[give] < hints.bankRates[give]) continue;
      for (const receive of RESOURCES) {
        if (receive !== give && v.bank[receive] > 0) bankTrades.push({ type: 'trade.bank', give, receive });
      }
    }
    if (bankTrades.length > 0) buckets.push([rng.pick(bankTrades)]);

    if (!v.turn.devCardPlayed && me.devCards?.length) {
      const devMoves: KatanCommand[] = [];
      if (me.devCards.includes('knight')) {
        const hexes = legalRobberHexesFromView(v);
        if (hexes.length > 0) devMoves.push({ type: 'dev.playKnight', hex: rng.pick(hexes) });
      }
      if (me.devCards.includes('roadBuilding') && hints.legalRoads.length > 0 && counts.roads < profile.pieces.roads) {
        devMoves.push({ type: 'dev.playRoadBuilding' });
      }
      if (me.devCards.includes('yearOfPlenty') && RESOURCES.some((r) => v.bank[r] > 0)) {
        devMoves.push({ type: 'dev.playYearOfPlenty' });
      }
      if (me.devCards.includes('monopoly')) {
        devMoves.push({ type: 'dev.playMonopoly', resource: rng.pick(RESOURCES) });
      }
      if (devMoves.length > 0) buckets.push([rng.pick(devMoves)]);
    }

    const isPairedSecond = profile.paired && v.turn.pairedActor === 2;
    const myOpen = v.offers.filter((o) => o.from === playerId && o.status === 'open' && o.windowId === v.windowId);
    if (!isPairedSecond && myOpen.length === 0) {
      const held = RESOURCES.filter((r) => me.resources![r] > 0);
      if (held.length > 0) {
        const giveRes = rng.pick(held);
        const wantRes = rng.pick(RESOURCES.filter((r) => r !== giveRes));
        buckets.push([{ type: 'trade.offer', to: 'all', give: { [giveRes]: 1 }, want: { [wantRes]: 1 } }]);
      }
    }
    if (myOpen.length > 0) {
      buckets.push([{ type: 'trade.withdraw', offerId: myOpen[0]!.id }]);
    }

    if (hints.canEndTurn) {
      buckets.push([{ type: 'turn.end' }]);
    }

    if (buckets.length === 0) return null;
    const chosenBucket = rng.pick(buckets);
    return rng.pick(chosenBucket);
  }

  return null;
}

function onTimeout(s: KatanHostedState, p: Pending): KatanCommand {
  const playerId = s.seatToPlayerId[p.seat];
  if (!playerId) throw new Error(`unknown seat ${p.seat}`);
  const v = projectGame(s.game, playerId, { hints: actionHints(s.game, playerId) });
  const cmd = fallbackDecision(v, playerId, []) as KatanCommand | null;
  if (cmd) return cmd;
  if (p.optional) {
    const offer = s.game.offers.find(
      (o) => o.status === 'open' && o.windowId === s.game.windowId && o.from !== playerId && (o.to === 'all' || o.to === playerId),
    );
    if (offer) return { type: 'trade.respond', offerId: offer.id, response: 'declined' };
  }
  return { type: 'turn.end' };
}

function outcome(s: KatanHostedState): Outcome | null {
  const result = s.game.result;
  if (!result) return null;
  const winners = result.playerIds ?? (result.playerId ? [result.playerId] : []);
  const seats = s.seatToPlayerId.map((playerId, seat) => ({
    seat,
    team: playerId,
    result: winners.length === 0 ? ('draw' as const) : winners.includes(playerId) ? ('win' as const) : ('loss' as const),
  }));
  const stats = Object.fromEntries(
    s.seatToPlayerId.map((playerId, seat) => {
      const player = s.game.players.find((p) => p.id === playerId)!;
      return [
        seat,
        {
          victoryPoints: scoreOf(s.game, playerId, { includeHidden: true }),
          longestRoad: player.longestRoadLength,
          knightsPlayed: player.playedKnights,
        },
      ];
    }),
  );
  return {
    seats,
    stats,
    summaryKey: 'katan.outcome.victory',
  };
}

function hiddenFacts(s: KatanHostedState): HiddenFact[] {
  const facts: HiddenFact[] = s.seatToPlayerId.map((_, seat) => ({
    id: `hand:${seat}`,
    token: handSecretToken(s, seat),
    visibleTo: [seat],
  }));
  facts.push({
    id: 'devDeck',
    token: deckSecretToken(s),
    visibleTo: [],
  });
  for (const evFact of s.lastPrivateFacts) {
    facts.push({
      id: `event:${evFact.seq}`,
      token: evFact.token,
      visibleTo: evFact.visibleTo,
    });
  }
  return facts;
}

export const katanModule: GameModule<KatanHostedState, KatanCommand, KatanHostedView, GameEvent> = {
  id: GAME_ID,
  rulesVersion: RULES_VERSION,
  rulesets: RULESETS,
  playerFields: [
    {
      key: 'preferredColor',
      options: PLAYER_COLORS,
      labelKey: 'katan.field.preferredColor',
      hintKey: 'katan.field.preferredColor.hint',
    },
  ],
  statKeys: [
    { key: 'victoryPoints', kind: 'number', labelKey: 'katan.stat.victoryPoints' },
    { key: 'longestRoad', kind: 'number', labelKey: 'katan.stat.longestRoad' },
    { key: 'knightsPlayed', kind: 'number', labelKey: 'katan.stat.knightsPlayed' },
  ],
  resume: 'suspend',
  quickPhrases: KATAN_QUICK_PHRASES,
  commandSchema,
  setup,
  pending,
  apply,
  view,
  redact,
  sampleCommand,
  onTimeout,
  outcome,
  hiddenFacts,
};
