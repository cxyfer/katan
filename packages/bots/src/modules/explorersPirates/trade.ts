/**
 * E&P 的國內交易估值與主動金幣報價（計畫 §4.7；整體策略規則 9）。報價可以含金幣（`gold`），金幣是公開資訊。
 *
 * - `goodValue`：收進 0.4、付出 0.5（低於 1 枚拒絕），供 `offerValue` 估值含金幣的報價；
 * - `proposeOffer`：僅限 `standard`，在保有至少 1 枚過路費金幣且缺 1 張資源就能完成立即高價值計畫時，
 *   於銀行買牌達上限或金幣條件使玩家交易更有利時主動開出 `giveGoods: { gold }` 報價（同視窗不重複洗頻）。
 */

import { COMMODITIES, RESOURCES, type Resource } from '@katan/rules';
import { bankHas } from '../../bank.ts';
import { deficitOf, isImmediate } from '../../economy.ts';
import { MAX_OFFERS_PER_WINDOW } from '../../trade.ts';
import type { BotTradeHooks } from '../types.ts';
import { epHints, epPlayer, epView } from './view.ts';

/** 收進一枚金幣：2 金換 1 張資源、3 張換 1 金，取 [1/3, 1/2] 之間（推測，由 bench 調整）。 */
export const GOLD_RECEIVE_VALUE = 0.4;
/** 付出一枚金幣不得低於市價（2 金 = 1 張資源），否則對手能低價買走金幣再向銀行換牌。 */
export const GOLD_PAY_VALUE = 0.5;
/** 付出後至少要留下的金幣（過路費）。 */
export const GOLD_KEEP = 1;

export const explorersPiratesTrade: BotTradeHooks = {
  goods: (view, playerId) => ({ gold: epPlayer(epView(view), playerId)?.gold ?? 0 }),
  goodValue(turn, good, amount, side) {
    if (good !== 'gold') return undefined;
    if (side === 'receive') return amount * GOLD_RECEIVE_VALUE;
    // 付出後金幣會少於 1 枚就拒絕。
    const held = epPlayer(epView(turn.view), turn.ctx.selfId)?.gold ?? 0;
    return held - amount < GOLD_KEEP ? null : amount * GOLD_PAY_VALUE;
  },
  proposeOffer(turn, plan) {
    if (turn.level === 'easy') return undefined;
    const { view, ctx } = turn;
    const hints = epHints(view.hints);
    const ep = epView(view);
    if (!hints || !ep || hints.phase !== 'action') return undefined;
    if (!isImmediate(plan)) return undefined;
    if (!view.players.some((player) => player.id !== ctx.selfId && player.handSize > 0)) return undefined;

    const missing = deficitOf(turn.economy.hand, plan.nextCost);
    if (COMMODITIES.some((commodity) => (missing[commodity] ?? 0) > 0)) return undefined;
    const missingResources = RESOURCES.filter((resource) => missing[resource] > 0);
    if (missingResources.length !== 1 || missing[missingResources[0]!] !== 1) return undefined;
    const wantResource: Resource = missingResources[0]!;

    const held = epPlayer(ep, ctx.selfId)?.gold ?? 0;
    const surplus = held - GOLD_KEEP;
    if (surplus < 1) return undefined;

    // 銀行仍能直接以 2 金買牌且保留過路費時，優先交給 Action 階段的 `goldBuy`，不主動向對手開價。
    const reserve = ep.pirates ? GOLD_KEEP : 0;
    if (hints.goldBuysLeft > 0 && bankHas(view, wantResource) && held >= 2 + reserve) return undefined;

    const mine = view.offers.filter((offer) => offer.from === ctx.selfId && offer.windowId === view.windowId);
    if (mine.length >= MAX_OFFERS_PER_WINDOW || mine.some((offer) => offer.status === 'open')) return undefined;
    // 同一視窗（回合）內不重複發出含金幣的報價，也不重複相同資源需求，避免洗頻。
    if (mine.some((offer) => (offer.giveGoods?.gold ?? 0) > 0)) return undefined;
    if (mine.some((offer) => Object.keys(offer.give).length === 0 && (offer.want[wantResource] ?? 0) === 1 && Object.keys(offer.want).length === 1)) {
      return undefined;
    }

    const offerGold = surplus >= 2 ? 2 : 1;
    return {
      type: 'trade.offer',
      to: 'all',
      give: {},
      want: { [wantResource]: 1 },
      giveGoods: { gold: offerGold },
    };
  },
};
