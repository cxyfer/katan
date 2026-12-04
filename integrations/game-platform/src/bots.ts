import {
  botOwesAction,
  createBotPolicy,
  fallbackDecision,
  type BotLevel as KatanBotLevel,
  type OfferPhase,
} from '@katan/bots';
import type { GameEvent, GameView } from '@katan/rules';
import type {
  BotDecision,
  BotInput,
  BotLevel as SdkBotLevel,
  BotPolicy,
  BotProvider,
} from '@platform/game-sdk';
import { GAME_ID, type KatanCommand, type KatanHostedView } from './module.ts';

export const OFFER_COLLECT_MS = 6_000;
export const OFFER_PATIENCE_RECHECK_MS = 14_000;

const LEVEL_MAP: Record<SdkBotLevel, KatanBotLevel> = {
  easy: 'easy',
  normal: 'standard',
  hard: 'hard',
};

/**
 * 將 `view.initialEvents`（seq 1 的 `game.created`）與平台累積的遮蔽事件紀錄依 `seq` 排序去重，
 * 讓 `hard` 等級的 `TableBelief.complete` 得以成立。
 */
export function reconstructEvents(
  view: Pick<KatanHostedView, 'seq' | 'events' | 'initialEvents'>,
  inputEvents?: readonly GameEvent[],
): GameEvent[] {
  const bySeq = new Map<number, GameEvent>();
  for (const event of view.initialEvents ?? []) {
    if (event && typeof event.seq === 'number' && event.seq <= view.seq) bySeq.set(event.seq, event);
  }
  for (const event of view.events ?? []) {
    if (event && typeof event.seq === 'number' && event.seq <= view.seq) bySeq.set(event.seq, event);
  }
  for (const event of inputEvents ?? []) {
    if (event && typeof event.seq === 'number' && event.seq <= view.seq) bySeq.set(event.seq, event);
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

function attemptToPhase(attempt: number): OfferPhase {
  if (attempt <= 0) return 'collecting';
  if (attempt === 1) return 'ready';
  return 'expired';
}

export function createKatanBots(): BotProvider<KatanHostedView, KatanCommand, GameEvent> {
  const makePolicy = (
    sdkLevel: SdkBotLevel,
  ): BotPolicy<KatanHostedView, KatanCommand, GameEvent, BotDecision<KatanCommand>> => {
    const katanLevel = LEVEL_MAP[sdkLevel];
    const underlying = createBotPolicy(katanLevel);

    return {
      level: sdkLevel,
      decide(input: BotInput<KatanHostedView, KatanCommand, GameEvent>): BotDecision<KatanCommand> {
        const selfId = `p${input.seat}`;
        const events = reconstructEvents(input.view, input.events);
        const botView: GameView = { ...input.view, events };
        if (botView.result) return { cmd: null };

        // 完全無狀態：依平台於同一 (version, window) 下提供的 recheckAttempt 判斷提案階段，
        // 讓跨 worker BotPool 實例結果完全一致，也不會因他人的 trade.respond 提前結束收集期。
        const attempt = input.recheckAttempt ?? 0;
        const phase = attemptToPhase(attempt);

        const myOpen = botView.offers.filter(
          (offer) => offer.from === selfId && offer.status === 'open' && offer.windowId === botView.windowId,
        );
        const offerPhases: Record<string, OfferPhase> = {};
        for (const offer of myOpen) {
          offerPhases[offer.id] = phase;
        }

        const seed = input.rng.u32();
        let cmd: KatanCommand | null = null;
        try {
          cmd = underlying.decide(botView, {
            selfId,
            level: katanLevel,
            seed,
            offerPhases,
          }) as KatanCommand | null;
        } catch {
          const fb = fallbackDecision(botView, selfId, []) as KatanCommand | null;
          return fb ?? { cmd: null };
        }

        if (cmd !== null) return cmd;

        const waitingOnOwnOffers =
          botView.turn.playerId === selfId &&
          botView.turn.phase === 'action' &&
          !botView.pending &&
          myOpen.length > 0;

        if (waitingOnOwnOffers) {
          const primary = myOpen[0]!;
          if (attempt <= 0) return { cmd: null, recheckAfterMs: OFFER_COLLECT_MS };
          if (attempt === 1) return { cmd: null, recheckAfterMs: OFFER_PATIENCE_RECHECK_MS };
          return { type: 'trade.withdraw', offerId: primary.id };
        }

        if (botOwesAction(botView, selfId) !== null) {
          const fb = fallbackDecision(botView, selfId, []) as KatanCommand | null;
          return fb ?? { cmd: null };
        }

        return { cmd: null };
      },
    };
  };

  return {
    gameId: GAME_ID,
    policies: {
      easy: makePolicy('easy'),
      normal: makePolicy('normal'),
      hard: makePolicy('hard'),
    },
  };
}

export const katanBots: BotProvider<KatanHostedView, KatanCommand, GameEvent> = createKatanBots();
