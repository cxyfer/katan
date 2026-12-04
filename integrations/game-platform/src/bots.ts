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
const MAX_TRACKED_OFFERS = 512;

type OfferStage = 0 | 1 | 2;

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

function gameSignature(view: KatanHostedView): string {
  if (typeof view.matchTag === 'string' && view.matchTag.length > 0) return view.matchTag;
  return `${view.board.terrain.slice(0, 6).join(',')}:${view.players.map((p) => p.id).join(',')}`;
}

function stageToPhase(stage: OfferStage): OfferPhase {
  if (stage === 0) return 'collecting';
  if (stage === 1) return 'ready';
  return 'expired';
}

export function createKatanBots(): BotProvider<KatanHostedView, KatanCommand, GameEvent> {
  const offerStages = new Map<string, OfferStage>();

  const setBoundedStage = (key: string, stage: OfferStage): void => {
    offerStages.delete(key);
    offerStages.set(key, stage);
    while (offerStages.size > MAX_TRACKED_OFFERS) {
      const oldest = offerStages.keys().next().value;
      if (oldest === undefined) break;
      offerStages.delete(oldest);
    }
  };

  const makePolicy = (sdkLevel: SdkBotLevel): BotPolicy<KatanHostedView, KatanCommand, GameEvent, BotDecision<KatanCommand>> => {
    const katanLevel = LEVEL_MAP[sdkLevel];
    const underlying = createBotPolicy(katanLevel);

    return {
      level: sdkLevel,
      decide(input: BotInput<KatanHostedView, KatanCommand, GameEvent>): BotDecision<KatanCommand> {
        const selfId = `p${input.seat}`;
        const events = reconstructEvents(input.view, input.events);
        const botView: GameView = { ...input.view, events };
        if (botView.result) return { cmd: null };

        const sig = gameSignature(input.view);
        const prefix = `${sig}:${selfId}:`;
        const myOpen = botView.offers.filter(
          (offer) => offer.from === selfId && offer.status === 'open' && offer.windowId === botView.windowId,
        );
        const openKeys = new Set(myOpen.map((offer) => `${prefix}${offer.id}:${offer.revision}`));
        for (const existingKey of [...offerStages.keys()]) {
          if (existingKey.startsWith(prefix) && !openKeys.has(existingKey)) {
            offerStages.delete(existingKey);
          }
        }

        const offerPhases: Record<string, OfferPhase> = {};
        for (const offer of myOpen) {
          const key = `${prefix}${offer.id}:${offer.revision}`;
          offerPhases[offer.id] = stageToPhase(offerStages.get(key) ?? 0);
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
          const key = `${prefix}${primary.id}:${primary.revision}`;
          const stage = offerStages.get(key) ?? 0;
          if (stage === 0) {
            setBoundedStage(key, 1);
            return { cmd: null, recheckAfterMs: OFFER_COLLECT_MS };
          }
          if (stage === 1) {
            setBoundedStage(key, 2);
            return { cmd: null, recheckAfterMs: OFFER_PATIENCE_RECHECK_MS };
          }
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
