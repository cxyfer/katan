/**
 * Renders a rule event (`GameEvent`) into localised text.
 *
 * The event `type` is the message id and `params` are canonical values; this
 * module only decides how canonical values become readable fragments. It never
 * invents information: a parameter the viewer did not receive stays absent.
 */

import type { Locale } from '@katan/protocol';
import type { GameEvent } from '@katan/rules';
import { hasMessage, t } from './index.ts';
import { islandWording } from './islandWording.ts';
import { formatDice, formatGrantMap, formatResourceMap, formatTradeMap } from './format.ts';
import { moduleEventParams } from './modules/events.ts';

export interface EventText {
  messageId: string;
  params: Record<string, unknown>;
  text: string;
  /** True when the id is not part of the catalogued event set. */
  unknown: boolean;
}

export type NameResolver = (playerId: string) => string;

function str(value: unknown, fallback = '—'): string {
  if (value === undefined || value === null) return fallback;
  return typeof value === 'string' ? value : String(value);
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Builds the display parameters for one event. Parameters are canonical
 * (ids, numbers, maps); formatting into a sentence is `t`'s job.
 */
export function eventParams(
  locale: Locale,
  event: GameEvent,
  nameOf: NameResolver,
): Record<string, unknown> {
  const p = event.params ?? {};
  const player = () => nameOf(str(p.playerId, ''));

  switch (event.type) {
    case 'game.created': {
      const rawProfile = str(p.profileId);
      const rawSetupMode = str(p.setupMode);
      const profileKey = `profile.${rawProfile}`;
      const isOfficialPaired = rawProfile === 'base-paired-2025' || rawProfile === 'ck-paired-2025';
      const setupKey = isOfficialPaired && rawSetupMode === 'fixed'
        ? 'lobby.setupMode.pairedFixed'
        : isOfficialPaired && rawSetupMode === 'variable'
          ? 'lobby.setupMode.pairedVariable'
          : `lobby.setupMode.${rawSetupMode}`;
      return {
        playerCount: Array.isArray(p.playerIds) ? p.playerIds.length : 0,
        playerIds: Array.isArray(p.playerIds) ? (p.playerIds as string[]).join('、') : '—',
        profileId: hasMessage(locale, profileKey) ? t(locale, profileKey) : rawProfile,
        setupMode: hasMessage(locale, setupKey) ? t(locale, setupKey) : rawSetupMode,
      };
    }
    case 'setup.building':
      return {
        player: player(),
        vertex: num(p.vertex),
        // 布匹產地的事件帶 rounds: 3（共三輪）；其他 profile 沒有這個欄位，維持 1/2、2/2。
        roundSuffix: `${num(p.round) || 1}/${num(p.rounds) || 2} `,
      };
    case 'setup.road':
      return { player: player(), edge: num(p.edge) };
    case 'setup.startingResources':
      return {
        player: player(),
        resources: formatResourceMap(locale, p.resources as Record<string, number>),
      };
    case 'turn.started':
      return { player: player() };
    case 'turn.rolled':
      return {
        player: player(),
        dice: formatDice(p.dice as number[]),
        total: num(p.total),
      };
    case 'turn.ended':
      return { player: player() };
    case 'production.resolved':
      return {
        total: num(p.total),
        grants: formatGrantMap(
          locale,
          p.grants as Record<string, Partial<Record<string, number>>>,
          nameOf,
        ),
      };
    case 'production.starved':
      return {
        hex: num(p.hex),
        resource: t(locale, `resource.${str(p.resource, 'lumber')}`),
        total: num(p.total),
      };
    case 'discard.required': {
      const required = (p.required ?? {}) as Record<string, number>;
      const parts = Object.keys(required).map((id) => `${nameOf(id)} ${required[id]}`);
      return { required: parts.length > 0 ? parts.join('、') : '—' };
    }
    case 'discard.submitted':
      return { player: player(), count: num(p.count) };
    case 'robber.moveRequired':
      return { player: player(), cause: str(p.cause) };
    case 'robber.moved':
      return { player: player(), hex: num(p.hex), cause: str(p.cause) };
    case 'robber.stole':
      return {
        player: player(),
        victim: nameOf(str(p.victim, '')),
        resourceSuffix:
          p.resource === undefined
            ? ''
            : `（${t(locale, `resource.${str(p.resource)}`)}）`,
      };
    case 'build.road':
      return {
        player: player(),
        edge: num(p.edge),
        freeSuffix: p.free ? '（免費）' : '',
      };
    case 'build.settlement':
      return { player: player(), vertex: num(p.vertex) };
    case 'build.city':
      return { player: player(), vertex: num(p.vertex) };
    case 'build.devCard':
      return {
        player: player(),
        remaining: num(p.remaining),
        cardSuffix:
          p.card === undefined ? '' : `（${t(locale, `devCard.${str(p.card)}`)}）`,
      };
    case 'dev.knight':
      return {
        player: player(),
        hex: num(p.hex),
        playedKnights: num(p.playedKnights),
      };
    case 'dev.roadBuilding':
    case 'dev.yearOfPlenty':
      return { player: player() };
    case 'dev.roadBuildingFinished':
      return { player: player(), placed: num(p.placed) };
    case 'dev.yearOfPlentyPick':
      return { player: player(), resource: t(locale, `resource.${str(p.resource)}`) };
    case 'dev.monopoly':
      return {
        player: player(),
        resource: t(locale, `resource.${str(p.resource)}`),
        taken: formatResourceMap(locale, p.taken as Record<string, number>),
      };
    case 'trade.offered':
      return {
        from: nameOf(str(p.from, '')),
        to: p.to === 'all' ? t(locale, 'play.tradeToAll') : nameOf(str(p.to, '')),
        give: formatTradeMap(locale, p.give as Record<string, number>, p.giveGoods as Record<string, number>),
        want: formatTradeMap(locale, p.want as Record<string, number>, p.wantGoods as Record<string, number>),
      };
    case 'trade.responded':
      return {
        player: player(),
        response: t(locale, `play.tradeResponse.${str(p.response, 'declined')}`),
      };
    case 'trade.revised':
      return {
        revision: num(p.revision),
        give: formatTradeMap(locale, p.give as Record<string, number>, p.giveGoods as Record<string, number>),
        want: formatTradeMap(locale, p.want as Record<string, number>, p.wantGoods as Record<string, number>),
      };
    case 'trade.withdrawn':
      return {};
    case 'trade.expired':
      return { reason: t(locale, `play.tradeExpiredReason.${str(p.reason, 'window')}`) };
    case 'trade.bank':
      return {
        player: player(),
        rate: num(p.rate),
        give: t(locale, `resource.${str(p.give)}`),
        receive: t(locale, `resource.${str(p.receive)}`),
      };
    case 'trade.completed':
      return {
        from: nameOf(str(p.from, '')),
        to: nameOf(str(p.to, '')),
        give: formatTradeMap(locale, p.give as Record<string, number>, p.giveGoods as Record<string, number>),
        want: formatTradeMap(locale, p.want as Record<string, number>, p.wantGoods as Record<string, number>),
      };
    case 'game.abandoned':
      return { reason: t(locale, `play.resultReason.${str(p.reason, 'abandoned')}`) };
    case 'game.finished': {
      // 共同勝利（布匹耗盡）：`playerIds` 列出全部勝者；其他終局只有 `playerId`。
      const winners = Array.isArray(p.playerIds) ? p.playerIds.map((id) => nameOf(String(id))) : [];
      return {
        player: winners.length > 1 ? winners : player(),
        score: num(p.score),
        target: num(p.target),
      };
    }
    default:
      // Module events format their own parameters; an id nobody knows how to
      // parameterise still renders its own text.
      return moduleEventParams(locale, event, nameOf) ?? {};
  }
}

export function translateEvent(
  locale: Locale,
  event: GameEvent,
  nameOf: NameResolver,
  /** 劇本（profile 的 scenario）：四島群島沒有「小島」、穿越荒漠是「未探索區域」，島嶼獎勵事件各用另一句。 */
  options: { scenario?: string | null } = {},
): EventText {
  const params = eventParams(locale, event, nameOf);
  // Canonical id shape from `@katan/protocol`: `event.<engine event type>`.
  // A pirate action reuses a robber event with `pirate: true` and its own
  // text; a ship reuses a road event with `ship: true` the same way.
  const base = `event.${event.type}`;
  const wording = event.type === 'island.bonus' ? islandWording(options.scenario) : null;
  // 布匹耗盡的終局不提目標分；共同勝利另有一句。
  const finished = event.type === 'game.finished' && event.params?.cause === 'clothExhausted'
    ? `${base}.${Array.isArray(event.params.playerIds) && event.params.playerIds.length > 1 ? 'clothShared' : 'clothExhausted'}`
    : null;
  const wonderFinish = event.type === 'game.finished' && (event.params?.cause === 'wonderComplete' || event.params?.cause === 'wonderLead')
    ? `${base}.${event.params.cause}` : null;
  // 海盜巢穴：騎士牌改裝戰船；贏家靠收復堡壘。
  const pirateIslands = options.scenario === 'pirate-islands';
  const warshipKnight = pirateIslands && event.type === 'dev.knight' ? `${base}.warship` : null;
  const fortressFinish = event.type === 'game.finished' && event.params?.cause === 'fortressRecaptured' ? `${base}.fortressRecaptured` : null;
  const variant = finished ?? wonderFinish ?? warshipKnight ?? fortressFinish ?? (wording ? `${base}.${wording}` : event.params?.pirate === true ? `${base}.pirate` : event.params?.ship === true ? `${base}.ship` : null);
  const messageId = variant && t(locale, variant) !== variant ? variant : base;
  const text = t(locale, messageId, params);
  return {
    messageId,
    params,
    text: text === messageId ? event.type : text,
    unknown: text === messageId,
  };
}

/** Renders a localisable `Notice` (message id + params) from the server. */
export function translateNotice(
  locale: Locale,
  notice: { messageId: string; params?: Record<string, unknown> } | null | undefined,
): string {
  if (!notice) return '';
  const text = t(locale, notice.messageId, notice.params);
  if (text !== notice.messageId) return text;
  const code = notice.messageId.startsWith('error.') ? notice.messageId.slice(6) : notice.messageId;
  return t(locale, 'error.unknown', { code });
}
