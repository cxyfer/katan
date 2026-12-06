import {
  BA_DECK,
  CK_DEFENDER_FRAME,
  CK_PROGRESS_DECKS,
  CK_SCIENCE_FRAME,
  CK_TRACKS,
  COMMODITIES,
  COSTS,
  GOLD_FRAME,
  PLAYER_COLORS,
  PROFILES,
  RESOURCES,
  TB_FRAME_KINDS,
  actionHints,
  applyCommand,
  createGame,
  effectivePending,
  moduleCommandTypes,
  pendingResponders,
  projectEvent,
  projectGame,
  requireProfile,
  scoreOf,
  shuffle,
  type CardKind,
  type Command,
  type DevCardType,
  type GameEvent,
  type GameResult,
  type GameState,
  type GameView,
  type ModuleCommand,
  type PlayerColor,
  type ProfileDefinition,
  type Resource,
  type Rng as KatanRng,
  type SetupMode,
} from '@katan/rules';
import {
  botLevelsFor,
  botModulesOf,
  createBotPolicy,
  fallbackDecision,
  type BotLevel as KatanBotLevel,
} from '@katan/bots';
import type { GameOrderMode } from '@katan/protocol';
import {
  type ApplyResult,
  type BotLevel as SdkBotLevel,
  type GameModule,
  type HiddenFact,
  type Outcome,
  type Pending,
  type Rng,
  type RulesetDef,
  type SeatId,
  type SeatInit,
  type SeatMeta,
  type Viewer,
} from '@platform/game-sdk';
import { z } from 'zod';

export const RULES_VERSION = '1';
export const GAME_ID = 'katan';

export function rulesetIdForProfile(profileId: string): string {
  return `${GAME_ID}/${profileId}@${RULES_VERSION}`;
}

export const RULESET_BASE = rulesetIdForProfile('base-2025');
export const RULESET_PAIRED = rulesetIdForProfile('base-paired-2025');

export const ENABLED_PROFILES: readonly ProfileDefinition[] = PROFILES.filter((p) => p.enabled);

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

export type KatanCommand = (Command | ModuleCommand) & {
  opId?: string;
  offerRevision?: number;
  giveGoods?: Record<string, number>;
  wantGoods?: Record<string, number>;
};

export interface KatanPrivateEventFact {
  seq: number;
  token: string;
  visibleTo: SeatId[];
}

export type RngTuple = [number, number, number, number];

export interface RecentAcceptedEntry {
  opId: string | null;
  actorSeat: SeatId;
  baseSeq: number;
  seq: number;
}

export interface KatanHostedState {
  rulesetId: string;
  setupMode: SetupMode;
  orderMode: GameOrderMode;
  matchTag: string;
  rngState: RngTuple;
  seatToPlayerId: string[];
  initialEvents: GameEvent[];
  /** 保留暫存恢復後仍完整的遊戲事件紀錄（含遮蔽 token），供 Hard bot 與全知/座位投影還原信念狀態；容錯省略以相容早期快照。 */
  eventHistory?: GameEvent[];
  privateFacts?: KatanPrivateEventFact[];
  lastPrivateFacts: KatanPrivateEventFact[];
  recentAccepted: RecentAcceptedEntry[];
  game: GameState;
}

export interface KatanHostedView extends GameView {
  rulesetId: string;
  setupMode: SetupMode;
  orderMode: GameOrderMode;
  matchTag: string;
  initialEvents: GameEvent[];
  recentAccepted: readonly RecentAcceptedEntry[];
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

const opIdSchema = z.string().min(1).max(64).optional();
const offerRevisionSchema = z.number().int().positive().optional();
const goodsMapSchema = z.record(z.string().min(1), countSchema);

const baseCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('setup.placeBuilding'), vertex: z.number().int().min(0), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('setup.placeRoad'), edge: z.number().int().min(0), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('turn.roll'), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('turn.end'), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('build.road'), edge: z.number().int().min(0), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('build.settlement'), vertex: z.number().int().min(0), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('build.city'), vertex: z.number().int().min(0), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('build.devCard'), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('dev.playKnight'), hex: z.number().int().min(0).nullable(), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('dev.playRoadBuilding'), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('dev.playYearOfPlenty'), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('dev.playMonopoly'), resource: resourceSchema, opId: opIdSchema }).strict(),
  z.object({ type: z.literal('pending.discard'), resources: z.array(cardKindSchema), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('pending.moveRobber'), hex: z.number().int().min(0).nullable(), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('pending.steal'), victim: z.string().min(1), opId: opIdSchema }).strict(),
  z.object({ type: z.literal('pending.takeResource'), resource: resourceSchema, opId: opIdSchema }).strict(),
  z.object({ type: z.literal('trade.bank'), give: cardKindSchema, receive: cardKindSchema, opId: opIdSchema }).strict(),
  z
    .object({
      type: z.literal('trade.offer'),
      to: z.string().min(1),
      give: cardMapSchema,
      want: cardMapSchema,
      giveGoods: goodsMapSchema.optional(),
      wantGoods: goodsMapSchema.optional(),
      opId: opIdSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('trade.respond'),
      offerId: z.string().min(1),
      response: z.enum(['declined', 'interested', 'consented']),
      offerRevision: offerRevisionSchema,
      opId: opIdSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('trade.revise'),
      offerId: z.string().min(1),
      give: cardMapSchema,
      want: cardMapSchema,
      giveGoods: goodsMapSchema.optional(),
      wantGoods: goodsMapSchema.optional(),
      opId: opIdSchema,
    })
    .strict(),
  z.object({ type: z.literal('trade.withdraw'), offerId: z.string().min(1), opId: opIdSchema }).strict(),
  z
    .object({
      type: z.literal('trade.settle'),
      offerId: z.string().min(1),
      counterparty: z.string().min(1).optional(),
      offerRevision: offerRevisionSchema,
      opId: opIdSchema,
    })
    .strict(),
]);

const ALL_MODULE_COMMAND_TYPES = [...new Set(ENABLED_PROFILES.flatMap((p) => moduleCommandTypes(p)))];

const moduleCommandSchema = z
  .object({
    type: z.enum(ALL_MODULE_COMMAND_TYPES as [string, ...string[]]),
    opId: opIdSchema,
  })
  .passthrough();

export const commandSchema: z.ZodType<KatanCommand> = z.union([
  baseCommandSchema,
  moduleCommandSchema,
]) as z.ZodType<KatanCommand>;

const KATAN_TO_SDK_BOT_LEVEL: Record<KatanBotLevel, SdkBotLevel> = {
  easy: 'easy',
  standard: 'normal',
  hard: 'hard',
};

function groupKeyForProfile(profile: ProfileDefinition): string {
  const hasSf = profile.expansions.includes('seafarers');
  const hasCk = profile.expansions.includes('citiesKnights');
  if (hasSf && hasCk) return 'katan.group.seafarersCitiesKnights';
  if (hasSf) return 'katan.group.seafarers';
  if (hasCk) return 'katan.group.citiesKnights';
  if (profile.expansions.includes('tradersBarbarians')) return 'katan.group.tradersBarbarians';
  if (profile.expansions.includes('explorersPirates')) return 'katan.group.explorersPirates';
  return 'katan.group.base';
}

function timingForProfile(profile: ProfileDefinition): { timeBankMs: number; graceMs: number } {
  const hasSf = profile.expansions.includes('seafarers');
  const hasCk = profile.expansions.includes('citiesKnights');
  if (hasSf && hasCk) return { timeBankMs: 480_000, graceMs: 150_000 };
  if (hasCk) return { timeBankMs: 420_000, graceMs: 150_000 };
  if (hasSf) return { timeBankMs: 360_000, graceMs: 120_000 };
  if (profile.expansions.includes('explorersPirates')) {
    if (profile.id === 'ep-land-ho-2025' || profile.id === 'ep-pirate-lairs-2025') {
      return { timeBankMs: 420_000, graceMs: 150_000 };
    }
    return { timeBankMs: 480_000, graceMs: 150_000 };
  }
  if (profile.expansions.includes('tradersBarbarians')) {
    if (profile.id === 'tb-barbarian-attack-2025' || profile.id === 'tb-traders-barbarians-2025') {
      return { timeBankMs: 420_000, graceMs: 150_000 };
    }
    if (
      profile.id === 'tb-fishing-2025' ||
      profile.id === 'tb-rivers-2025' ||
      profile.id === 'tb-merchant-trains-2025'
    ) {
      return { timeBankMs: 360_000, graceMs: 120_000 };
    }
    return { timeBankMs: 300_000, graceMs: 120_000 };
  }
  return { timeBankMs: 300_000, graceMs: 120_000 };
}

function optionsSchemaForProfile(profile: ProfileDefinition) {
  const modes = profile.setupModes as [SetupMode, ...SetupMode[]];
  const defaultSetupMode: SetupMode = profile.setupModes.includes('variable') ? 'variable' : modes[0];
  return z.object({
    setupMode: z.enum(modes).default(defaultSetupMode),
    orderMode: z.enum(['join', 'random']).default('random'),
  });
}

const OPTIONS_SCHEMA_BY_RULESET_ID = new Map<
  string,
  z.ZodType<{ setupMode: SetupMode; orderMode: GameOrderMode }>
>();

const PROFILE_BY_RULESET_ID = new Map<string, ProfileDefinition>();

export const RULESETS: RulesetDef[] = ENABLED_PROFILES.map((profile) => {
  const id = rulesetIdForProfile(profile.id);
  const options = optionsSchemaForProfile(profile);
  const timing = timingForProfile(profile);
  const levels = botLevelsFor(profile).map((lvl) => KATAN_TO_SDK_BOT_LEVEL[lvl]);
  PROFILE_BY_RULESET_ID.set(id, profile);
  OPTIONS_SCHEMA_BY_RULESET_ID.set(id, options);
  return {
    id,
    family: `${GAME_ID}/${profile.id}`,
    nameKey: `katan.ruleset.${profile.id}`,
    groupKey: groupKeyForProfile(profile),
    seats: {
      min: Math.min(...profile.playerCounts),
      max: Math.max(...profile.playerCounts),
    },
    options,
    rankedEligible: false,
    quickMatchEligible: profile.expansions.length === 0,
    botLevels: levels,
    defaultTiming: 'untimed',
    timeBankMs: timing.timeBankMs,
    graceMs: timing.graceMs,
  };
});

export function profileForRulesetId(rulesetId: string): ProfileDefinition | undefined {
  return PROFILE_BY_RULESET_ID.get(rulesetId);
}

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

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotl32(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

function rotr32(x: number, k: number): number {
  return ((x >>> k) | (x << (32 - k))) >>> 0;
}

/** 純同步 FIPS 180-4 SHA-256（無 node:crypto 相依），供瀏覽器重播與伺服器確定性派生 RNG。 */
function sha256Words(msg: Uint8Array): Uint32Array {
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const dv = new DataView(buf.buffer);
  const bitLen = msg.length * 8;
  dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15]!, 7) ^ rotr32(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr32(w[i - 2]!, 17) ^ rotr32(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
    }
    let a = h[0]!, b = h[1]!, c = h[2]!, d = h[3]!, e = h[4]!, f = h[5]!, g = h[6]!, hh = h[7]!;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i]! + w[i]!) | 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      hh = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    h[0] = (h[0]! + a) | 0; h[1] = (h[1]! + b) | 0; h[2] = (h[2]! + c) | 0; h[3] = (h[3]! + d) | 0;
    h[4] = (h[4]! + e) | 0; h[5] = (h[5]! + f) | 0; h[6] = (h[6]! + g) | 0; h[7] = (h[7]! + hh) | 0;
  }
  return h;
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
 * 以 SHA-256 吸收 `domain` 與完整 `seed` 位元組，派生獨立的 `xoshiro128**` 128-bit 狀態，
 * 徹底隔離公開版圖（`'katan:board'`）、公開對局識別（`'katan:tag'`）與私有牌堆／擲骰（`'katan:play'`）。
 */
function seedRngState(seed: Uint8Array, domain: string): RngTuple {
  const dom = new TextEncoder().encode(domain);
  const input = new Uint8Array(dom.length + 5 + seed.length);
  input.set(dom, 0);
  input[dom.length] = 0xff;
  new DataView(input.buffer).setUint32(dom.length + 1, seed.length >>> 0, false);
  input.set(seed, dom.length + 5);
  const words = sha256Words(input);
  const st: RngTuple = [words[0]! >>> 0, words[1]! >>> 0, words[2]! >>> 0, words[3]! >>> 0];
  if ((st[0] | st[1] | st[2] | st[3]) === 0) st[0] = 0x9e3779b9;
  for (let i = 0; i < 8; i++) xoshiroStep(st);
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

export const seatMetaSchema = z.strictObject({
  color: z.enum(PLAYER_COLORS),
});

export function validateSeatMeta(
  seats: ReadonlyArray<{ seat: SeatId; occupied: boolean; meta: SeatMeta | undefined }>,
  _rulesetId: string,
  _phase?: 'edit' | 'start',
): string | null {
  const seen = new Set<string>();
  for (const s of seats) {
    if (!s.occupied) continue;
    const color = s.meta?.color;
    if (typeof color !== 'string') continue;
    if (seen.has(color)) return 'katan.err.colorTaken';
    seen.add(color);
  }
  return null;
}

/** 三階段無衝突配對玩家顏色：第一輪依座位序優先滿足 SDK 6.1 房內明確選色 `seat.meta.color`，第二輪為未分配座位套用 `seat.attributes.preferredColor`，第三輪補上剩餘顏色。 */
export function resolveSeatColors(seatCount: number, seats?: SeatInit[]): PlayerColor[] {
  const assigned: (PlayerColor | null)[] = Array.from({ length: seatCount }, () => null);
  const used = new Set<PlayerColor>();
  // 第一輪：明確的房內選色（seat.meta.color）優先於其他座位的被動偏好（attributes.preferredColor）
  for (let i = 0; i < seatCount; i++) {
    const metaColor = seats?.[i]?.meta?.color;
    if (
      typeof metaColor === 'string' &&
      (PLAYER_COLORS as readonly string[]).includes(metaColor) &&
      !used.has(metaColor as PlayerColor)
    ) {
      assigned[i] = metaColor as PlayerColor;
      used.add(metaColor as PlayerColor);
    }
  }
  // 第二輪：尚未分配的座位採用個人檔案預設偏好顏色（attributes.preferredColor）
  for (let i = 0; i < seatCount; i++) {
    if (assigned[i] !== null) continue;
    const attrColor = seats?.[i]?.attributes?.preferredColor;
    if (
      typeof attrColor === 'string' &&
      (PLAYER_COLORS as readonly string[]).includes(attrColor) &&
      !used.has(attrColor as PlayerColor)
    ) {
      assigned[i] = attrColor as PlayerColor;
      used.add(attrColor as PlayerColor);
    }
  }
  // 第三輪：剩餘座位依序分配未使用的顏色
  const available = PLAYER_COLORS.filter((color) => !used.has(color));
  let cursor = 0;
  return assigned.map((color) => color ?? available[cursor++]!);
}

interface TribeGiftSlot {
  edge: number;
  kind: string;
  card?: DevCardType;
}

function reshufflePrivateDecks(game: GameState, profile: ProfileDefinition, playRng: KatanRng): void {
  // 保留 createGame / initGame 調整後的牌堆組成（例如海盜巢穴 3 人移除 VP 卡、4 人將 VP 卡換成騎士卡，
  // 以及世外部落開局取出的 4 張面朝下發展卡），先做字典序正規化再以私有 playRng 重洗，確保與 boardRng 完全隔離。
  const sf = game.moduleState?.seafarers as { tribe?: { gifts?: TribeGiftSlot[] } } | undefined;
  const devPool: DevCardType[] = game.devDeck.slice();
  if (sf?.tribe?.gifts) {
    for (const gift of sf.tribe.gifts) {
      if (gift.kind === 'devcard' && gift.card) devPool.push(gift.card);
    }
  }
  devPool.sort();
  game.devDeck = shuffle(devPool, playRng);
  if (sf?.tribe?.gifts) {
    for (const gift of sf.tribe.gifts) {
      if (gift.kind === 'devcard') {
        const card = game.devDeck.shift();
        if (card) gift.card = card;
      }
    }
  }

  // 城市與騎士：3 疊進步卡牌堆改以私有 playRng 重洗。
  if (profile.expansions.includes('citiesKnights')) {
    for (const track of CK_TRACKS) {
      game.progressDecks[track] = shuffle(CK_PROGRESS_DECKS[track], playRng);
    }
  }

  // 商人與野蠻人 — 野蠻人來襲：專屬發展卡牌堆改以私有 playRng 重洗。
  const tb = game.moduleState?.tradersBarbarians as { 'tb-barbarian-attack'?: { deck?: unknown[] } } | undefined;
  if (tb?.['tb-barbarian-attack']?.deck) {
    tb['tb-barbarian-attack'].deck = shuffle(BA_DECK, playRng);
  }
}

function handSecretToken(s: KatanHostedState, seat: SeatId): string {
  const playerId = s.seatToPlayerId[seat]!;
  const p = s.game.players.find((candidate) => candidate.id === playerId)!;
  const res = RESOURCES.map((r) => p.resources[r]).join(',');
  const com = COMMODITIES.map((c) => p.commodities[c]).join(',');
  const tb = s.game.moduleState?.tradersBarbarians as
    | { 'tb-fishing'?: { hands?: Record<string, number[]> } }
    | undefined;
  const fish = tb?.['tb-fishing']?.hands?.[playerId]?.join('.') ?? '';
  return `secret:katan:hand:${s.matchTag}:${seat}:${s.game.seq}:${res}|${com}|${p.devCards.join('.')}|${p.newDevCards.join('.')}|${p.progressCards.join('.')}|${p.newProgressCards.join('.')}|${fish}`;
}

function deckSecretToken(s: KatanHostedState): string {
  const parts: string[] = [s.game.devDeck.join('.')];
  const progress = CK_TRACKS.map((track) => s.game.progressDecks[track].join('.')).join(',');
  if (progress !== ',,') parts.push(`ck:${progress}`);

  const sf = s.game.moduleState?.seafarers as
    | {
        tribe?: { gifts?: TribeGiftSlot[] };
        world?: { pool?: string[] };
        fog?: { discs?: number[]; tiles?: Record<string, number> };
      }
    | undefined;
  if (sf?.tribe?.gifts) {
    const hiddenGifts = sf.tribe.gifts
      .filter((g) => g.kind === 'devcard')
      .map((g) => `${g.edge}:${g.card ?? ''}`)
      .join(',');
    if (hiddenGifts) parts.push(`tribe:${hiddenGifts}`);
  }
  if (sf?.world?.pool?.length) parts.push(`world:${sf.world.pool.join('.')}`);
  if (sf?.fog) parts.push(`fog:${(sf.fog.discs ?? []).join(',')}:${JSON.stringify(sf.fog.tiles ?? {})}`);

  const tb = s.game.moduleState?.tradersBarbarians as
    | { 'tb-barbarian-attack'?: { deck?: string[] }; 'tb-fishing'?: { supply?: { fish?: number[]; boot?: number } } }
    | undefined;
  if (tb?.['tb-barbarian-attack']?.deck) parts.push(`ba:${tb['tb-barbarian-attack'].deck.join('.')}`);
  if (tb?.['tb-fishing']?.supply) parts.push(`fish:${JSON.stringify(tb['tb-fishing'].supply)}`);

  const ep = s.game.moduleState?.explorersPirates as
    | { pools?: unknown; lairTokens?: unknown[] }
    | undefined;
  if (ep?.pools) parts.push(`ep:${JSON.stringify(ep.pools)}:${JSON.stringify(ep.lairTokens ?? [])}`);

  return `secret:katan:deck:${s.matchTag}:${s.game.seq}:${parts.join('|')}`;
}

function setup(
  rulesetId: string,
  options: unknown,
  seatCount: number,
  seed: Uint8Array,
  seats?: SeatInit[],
): KatanHostedState {
  const def = RULESETS.find((r) => r.id === rulesetId);
  const profile = PROFILE_BY_RULESET_ID.get(rulesetId);
  const optionsSchema = OPTIONS_SCHEMA_BY_RULESET_ID.get(rulesetId);
  if (!def || !profile || !optionsSchema) throw new Error(`unknown ruleset ${rulesetId}`);
  if (seatCount < def.seats.min || seatCount > def.seats.max || !profile.playerCounts.includes(seatCount)) {
    throw new Error(`bad seat count ${seatCount} for ${rulesetId}`);
  }
  const parsed = optionsSchema.parse(options ?? {});
  const profileId = profile.id;

  // 公開版圖與對局 tag 使用獨立 domain RNG；發展卡／進步卡／擴充私有牌堆與後續對局轉移改用私有 domain RNG。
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
  reshufflePrivateDecks(game, profile, playRng);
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
    eventHistory: [],
    privateFacts: [],
    lastPrivateFacts: [],
    recentAccepted: [],
    game,
  };
}

/** 僅允許 `responders[0]` 依序作答的模組 pending frame（其餘多回應者 frame 如 pillage / progressDiscard / wagonAssign 皆為真正同時作答）。 */
const SEQUENTIAL_MODULE_FRAMES: ReadonlySet<string> = new Set([
  GOLD_FRAME,
  CK_DEFENDER_FRAME,
  CK_SCIENCE_FRAME,
  TB_FRAME_KINDS.wagonBid,
]);

/**
 * 對真正同時作答的模組 frame，將指定 `playerId` 移至 `responders[0]` 的淺拷貝視角，
 * 讓 `@katan/bots` 的保守 `responders[0]` 檢查（P3）能正確為非第一位回應者產出合法逾時／抽樣／Bot 指令。
 */
export function withSelfFirstForSimultaneousFrame<T extends GameView>(v: T, playerId: string): T {
  const frame = v.pending;
  if (
    !frame ||
    !('module' in frame) ||
    SEQUENTIAL_MODULE_FRAMES.has(frame.kind) ||
    frame.responders[0] === playerId ||
    !frame.responders.includes(playerId)
  ) {
    return v;
  }
  return {
    ...v,
    pending: {
      ...frame,
      responders: [playerId, ...frame.responders.filter((id) => id !== playerId)],
    },
  };
}

function pending(s: KatanHostedState): Pending[] {
  if (s.game.result !== null || s.game.turn.phase === 'gameOver') return [];
  const { pending: frame } = effectivePending(s.game);
  if (frame !== null) {
    const allResponders = pendingResponders(frame);
    const activeResponders =
      'module' in frame && SEQUENTIAL_MODULE_FRAMES.has(frame.kind)
        ? allResponders.slice(0, 1)
        : allResponders;
    return activeResponders.map((playerId) => ({
      seat: platformSeatFromPlayerId(playerId),
      kind: frame.kind,
      timeoutClass: 'decision' as const,
    }));
  }
  const setupState = s.game.turn.setup;
  if (s.game.turn.phase === 'setup' && setupState) {
    // 新世界（sf-new-world-2025）的 harbor 設置與布匹產地的 robber 選擇皆依 turn.seat 輪流，setup.index 不遞增
    const actorIdx =
      setupState.stage === 'harbor' || setupState.stage === 'robber'
        ? s.game.turn.seat
        : (setupState.order[setupState.index] ?? s.game.turn.seat);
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
    const epState = s.game.moduleState?.explorersPirates as
      | { turn?: { windowId?: number; phase?: string } }
      | undefined;
    const epMovementBlocked =
      epState?.turn?.windowId === s.game.windowId && epState.turn.phase === 'movement';
    if (!pairedBlocked && !epMovementBlocked) {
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

  const { opId, offerRevision, ...rest } = parsed.data;
  const rulesCmd = rest as Command | ModuleCommand;

  if (rulesCmd.type === 'trade.respond') {
    const offer = prev.game.offers.find(
      (candidate) => candidate.id === rulesCmd.offerId && candidate.status === 'open',
    );
    if (offer && offer.responses[actorId] === rulesCmd.response) {
      return err('E_ALREADY_RESPONDED');
    }
  }

  // 當客戶端明確鎖定 offerRevision 進行同意或結算（包含遇 stale 後重試）時，若期間提案已改版或關閉，必須以 E_OFFER_CHANGED 拒絕；
  // 未帶 offerRevision（例如 @katan/bots 原生單步結算反提案）仍依規則引擎正常處理。
  if (
    offerRevision !== undefined &&
    (rulesCmd.type === 'trade.settle' ||
      (rulesCmd.type === 'trade.respond' && rulesCmd.response === 'consented'))
  ) {
    const offer = prev.game.offers.find((candidate) => candidate.id === rulesCmd.offerId);
    if (!offer || offer.status !== 'open' || offer.revision !== offerRevision) {
      return err('E_OFFER_CHANGED');
    }
  }

  const { rng, nextState } = nextRng(prev.rngState);
  const outcome = applyCommand(prev.game, actorId, rulesCmd, rng);
  if (!outcome.ok) return err(outcome.error.code);

  const nextGame = outcome.state;
  nextGame.log = [];

  const lastPrivateFacts: KatanPrivateEventFact[] = [];
  const events = outcome.events.map((ev): GameEvent => {
    if (!ev.private) return ev;
    const token = `secret:katan:event:${prev.matchTag}:${ev.seq}:${JSON.stringify(ev.private.params)}`;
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

  const recentAccepted = [
    ...prev.recentAccepted.slice(-63),
    { opId: opId ?? null, actorSeat: seat, baseSeq: prev.game.seq, seq: nextGame.seq },
  ];

  return {
    ok: true,
    state: {
      ...prev,
      rngState: nextState(),
      eventHistory: [...(prev.eventHistory ?? []), ...events],
      privateFacts: [...storedPrivateFacts(prev), ...lastPrivateFacts],
      lastPrivateFacts,
      recentAccepted,
      game: nextGame,
    },
    events,
  };
}

function viewEventsFor(s: KatanHostedState, viewer: Viewer): GameEvent[] {
  const redactedHistory = (s.eventHistory ?? [])
    .map((ev) => redact(ev, viewer))
    .filter((ev): ev is GameEvent => ev !== null);
  return [...s.initialEvents, ...redactedHistory];
}

function view(s: KatanHostedState, viewer: Viewer): KatanHostedView {
  if (viewer.kind === 'seat') {
    const playerId = s.seatToPlayerId[viewer.seat];
    if (!playerId) throw new Error(`unknown seat ${viewer.seat}`);
    const hints = s.game.result ? undefined : actionHints(s.game, playerId);
    const projected = projectGame(s.game, playerId, hints ? { hints } : {});
    return {
      ...projected,
      events: viewEventsFor(s, viewer),
      rulesetId: s.rulesetId,
      setupMode: s.setupMode,
      orderMode: s.orderMode,
      matchTag: s.matchTag,
      initialEvents: s.initialEvents,
      recentAccepted: s.recentAccepted,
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
      events: viewEventsFor(s, viewer),
      players,
      rulesetId: s.rulesetId,
      setupMode: s.setupMode,
      orderMode: s.orderMode,
      matchTag: s.matchTag,
      initialEvents: s.initialEvents,
      recentAccepted: s.recentAccepted,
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
    events: viewEventsFor(s, viewer),
    rulesetId: s.rulesetId,
    setupMode: s.setupMode,
    orderMode: s.orderMode,
    matchTag: s.matchTag,
    initialEvents: s.initialEvents,
    recentAccepted: s.recentAccepted,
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

const easySamplePolicy = createBotPolicy('easy');

function sampleNonActiveTradeResponse(
  v: KatanHostedView,
  playerId: string,
  rng: Rng,
): KatanCommand | null {
  const candidates = v.offers
    .filter(
      (offer) =>
        offer.status === 'open' &&
        offer.windowId === v.windowId &&
        offer.from !== playerId &&
        (offer.to === 'all' || offer.to === playerId),
    )
    .map((offer) => ({
      offer,
      choices: (['declined', 'interested'] as const).filter(
        (r) => r !== offer.responses[playerId],
      ),
    }))
    .filter((entry) => entry.choices.length > 0);
  if (candidates.length === 0) return null;
  const picked = rng.pick(candidates);
  return { type: 'trade.respond', offerId: picked.offer.id, response: rng.pick(picked.choices) };
}

function sampleCommand(v: KatanHostedView, seat: SeatId, rng: Rng): KatanCommand | null {
  const playerId = `p${seat}`;
  if (v.result) return null;
  const me = v.players.find((p) => p.id === playerId);
  if (!me || !me.resources) return null;

  const profile = requireProfile(v.profileId);
  if (profile.ruleModules.length > 0) {
    if (!v.pending && v.turn.phase === 'action' && v.turn.playerId !== playerId) {
      return sampleNonActiveTradeResponse(v, playerId, rng);
    }
    const sampleView = withSelfFirstForSimultaneousFrame(v, playerId);
    try {
      const decided = easySamplePolicy.decide(sampleView, {
        selfId: playerId,
        level: 'easy',
        seed: rng.u32(),
        offerPhases: {},
      }) as KatanCommand | null;
      if (decided !== null) return decided;
    } catch {
      // 策略例外時退回擴充保底決策
    }
    return fallbackDecision(sampleView, playerId, botModulesOf(profile)) as KatanCommand | null;
  }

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
      return sampleNonActiveTradeResponse(v, playerId, rng);
    }

    const hints = v.hints;
    if (!hints) return null;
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
  const profile = requireProfile(s.game.profileId);
  const rawView = projectGame(s.game, playerId, { hints: actionHints(s.game, playerId) });
  const v = withSelfFirstForSimultaneousFrame(rawView, playerId);
  const cmd = fallbackDecision(v, playerId, botModulesOf(profile)) as KatanCommand | null;
  if (cmd) return cmd;
  if (!p.optional && profile.ruleModules.length > 0) {
    try {
      const decided = easySamplePolicy.decide(v, {
        selfId: playerId,
        level: 'easy',
        seed: (s.game.seq + p.seat + 1) >>> 0,
        offerPhases: {},
      }) as KatanCommand | null;
      if (decided) return decided;
    } catch {
      // 退回 turn.end
    }
  }
  if (p.optional) {
    const offer = s.game.offers.find(
      (o) => o.status === 'open' && o.windowId === s.game.windowId && o.from !== playerId && (o.to === 'all' || o.to === playerId),
    );
    if (offer) {
      return {
        type: 'trade.respond',
        offerId: offer.id,
        response: offer.responses[playerId] === 'declined' ? 'interested' : 'declined',
      };
    }
  }
  return { type: 'turn.end' };
}

function outcomeSummaryKey(result: GameResult, winners: readonly string[]): string {
  switch (result.cause) {
    case 'clothExhausted':
      return winners.length > 1 ? 'katan.outcome.clothShared' : 'katan.outcome.clothExhausted';
    case 'wonderComplete':
      return 'katan.outcome.wonderComplete';
    case 'wonderLead':
      return 'katan.outcome.wonderLead';
    case 'fortressRecaptured':
      return 'katan.outcome.fortressRecaptured';
    default:
      return 'katan.outcome.victory';
  }
}

function outcome(s: KatanHostedState): Outcome | null {
  const result = s.game.result;
  if (!result) return null;
  const winners =
    result.playerIds && result.playerIds.length > 0
      ? result.playerIds
      : result.playerId
        ? [result.playerId]
        : [];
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
    summaryKey: outcomeSummaryKey(result, winners),
  };
}

function storedPrivateFacts(s: KatanHostedState): KatanPrivateEventFact[] {
  return s.privateFacts ?? s.lastPrivateFacts ?? [];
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
  for (const evFact of storedPrivateFacts(s)) {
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
  seatMetaSchema,
  validateSeatMeta,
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
