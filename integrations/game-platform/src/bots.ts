import {
  botModulesOf,
  botOwesAction,
  createBotPolicy,
  fallbackDecision,
  hardSupports,
  type BotLevel as KatanBotLevel,
  type OfferPhase,
} from '@katan/bots';
import { requireProfile, type GameEvent, type GameView } from '@katan/rules';
import type {
  BotDecision,
  BotInput,
  BotLevel as SdkBotLevel,
  BotPolicy,
  BotProvider,
} from '@platform/game-sdk';
import {
  GAME_ID,
  withSelfFirstForSimultaneousFrame,
  type KatanCommand,
  type KatanHostedView,
} from './module.ts';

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

function hasAllRecipientsResponded(
  offer: GameView['offers'][number],
  players: GameView['players'],
  selfId: string,
): boolean {
  const recipients =
    offer.to === 'all'
      ? players.filter((p) => p.id !== selfId).map((p) => p.id)
      : [offer.to];
  return recipients.length > 0 && recipients.every((id) => offer.responses[id] !== undefined);
}

export function createKatanBots(): BotProvider<KatanHostedView, KatanCommand, GameEvent> {
  const standardUnderlying = createBotPolicy('standard');

  const makePolicy = (
    sdkLevel: SdkBotLevel,
  ): BotPolicy<KatanHostedView, KatanCommand, GameEvent, BotDecision<KatanCommand>> => {
    const katanLevel = LEVEL_MAP[sdkLevel];
    const underlying = katanLevel === 'standard' ? standardUnderlying : createBotPolicy(katanLevel);

    return {
      level: sdkLevel,
      decide(input: BotInput<KatanHostedView, KatanCommand, GameEvent>): BotDecision<KatanCommand> {
        const selfId = `p${input.seat}`;
        const events = reconstructEvents(input.view, input.events);
        const botView: GameView = withSelfFirstForSimultaneousFrame({ ...input.view, events }, selfId);
        if (botView.result) return { cmd: null };

        const profile = requireProfile(botView.profileId);
        const modules = botModulesOf(profile);
        const useStandard = katanLevel === 'hard' && !hardSupports(profile);
        const effectiveLevel: KatanBotLevel = useStandard ? 'standard' : katanLevel;
        const effectivePolicy = useStandard ? standardUnderlying : underlying;

        // 完全無狀態：同時參考平台 recheckAttempt 與公開 seq 步數上限（elapsedSteps），
        // 避免不計時對局靠反覆選答／反提案無限重置 recheckAttempt 卡死。
        const attempt = input.recheckAttempt ?? 0;
        const maxOfferSteps = Math.max(4, (botView.players.length - 1) * 2 + 1);

        const myOpen = botView.offers.filter(
          (offer) => offer.from === selfId && offer.status === 'open' && offer.windowId === botView.windowId,
        );
        const offerPhases: Record<string, OfferPhase> = {};
        for (const offer of myOpen) {
          const elapsedSteps = Math.max(0, botView.seq - offer.createdSeq);
          const allResponded = hasAllRecipientsResponded(offer, botView.players, selfId);
          offerPhases[offer.id] =
            attempt >= 2 || elapsedSteps >= maxOfferSteps
              ? 'expired'
              : attempt === 1 || allResponded
                ? 'ready'
                : 'collecting';
        }

        const seed = input.rng.u32();
        let cmd: KatanCommand | null = null;
        try {
          cmd = effectivePolicy.decide(botView, {
            selfId,
            level: effectiveLevel,
            seed,
            offerPhases,
          }) as KatanCommand | null;
        } catch {
          const fb = fallbackDecision(botView, selfId, modules) as KatanCommand | null;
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
          const primaryPhase = offerPhases[primary.id]!;
          const primaryAllResponded = hasAllRecipientsResponded(primary, botView.players, selfId);
          if (primaryPhase === 'expired' || primaryAllResponded) {
            return { type: 'trade.withdraw', offerId: primary.id };
          }
          if (attempt <= 0) return { cmd: null, recheckAfterMs: OFFER_COLLECT_MS };
          return { cmd: null, recheckAfterMs: OFFER_PATIENCE_RECHECK_MS };
        }

        if (botOwesAction(botView, selfId) !== null) {
          const fb = fallbackDecision(botView, selfId, modules) as KatanCommand | null;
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
