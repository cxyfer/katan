/**
 * Seafarers 的保底義務（規格 I9；SF 計畫 §4.1）：只做必定合法的最小動作，不得 throw
 * （server 的保底呼叫不在 try 裡，例外會讓這一局不斷重試）。
 *
 * - setup 的 road 階段：有 `legalRoads` 就放路，否則放 `setupShips[0]`；`robber`（布匹產地）與 `harbor`
 *   （新世界）階段取 hints 目標的第一項。
 * - freeRoads：道路存量 > 0 且有 `legalRoads` 就蓋路，否則蓋 `legalShips[0]`（Road Building 中造船免費）。
 *   `legalRoads` 不扣存量，所以存量用完時不能送 build.road（E_NO_PIECES）。
 * - 模組 frame 只有 `responders[0]` 才作答。`seafarers.gold`：依 `RESOURCES` 順序湊滿 `goldRequired` 張，
 *   每種都不超過 `goldBank`（缺漏時退回 `view.bank`）的存量（否則 E_BANK_EMPTY）。其他劇本的 frame（迷霧、
 *   禮物港口、海盜獎勵、擲 7 偷牌）取清單第一項。分派看 `pending.kind` 與 `setup.stage`，不看 hints 有哪些鍵
 *   （世外部落與新世界的 hints 共用鍵名）。
 * - 偷牌：base 保底先偷有手牌的人；候選全都沒有手牌時（布匹產地海盜），偷布匹。
 * - 保底只在 freeRoads 造船，不在其他時機造船或移船，也不蓋奇觀；其他模組的 frame 回 undefined。
 */

import {
  CLOTH_ROBBER_COMMAND,
  FOG_FRAME,
  GOLD_FRAME,
  PIRATE_GIFT_COMMAND,
  PIRATE_GIFT_FRAME,
  RESOURCES,
  SEVEN_STEAL_COMMAND,
  SEVEN_STEAL_FRAME,
  SF_HARBOR_FRAME,
  WORLD_HARBOR_COMMAND,
  type GameView,
  type PublicModulePendingView,
  type Resource,
} from '@katan/rules';
import { roadStockLeft } from '../../board.ts';
import { isModuleFrame } from '../compose.ts';
import type { BotModule } from '../types.ts';
import { moduleHints } from '../view.ts';

export const seafarersDuty: NonNullable<BotModule['duty']> = (view, selfId) => {
  if (view.result) return undefined;
  const pending = view.pending;
  if (pending) {
    if (pending.kind === 'freeRoads') return pending.actor === selfId ? freeRoadsDuty(view, selfId) : undefined;
    if (pending.kind === 'steal') return pending.actor === selfId ? clothStealDuty(view) : undefined;
    if (pending.kind === GOLD_FRAME) return goldDuty(view, pending, selfId);
    return isModuleFrame(pending) ? frameDuty(view, pending, selfId) : undefined;
  }
  if (view.turn?.phase !== 'setup') return undefined;
  switch (view.turn.setup?.stage) {
    case 'road':
      return setupRoadDuty(view);
    // 目標只投影給輪到的玩家：沒有目標就不歸我管。
    case 'robber': {
      const hex = moduleHints(view.hints, 'seafarers')?.targets?.[CLOTH_ROBBER_COMMAND]?.[0];
      return hex !== undefined ? { type: CLOTH_ROBBER_COMMAND, hex } : undefined;
    }
    case 'harbor': {
      const edge = moduleHints(view.hints, 'seafarers')?.targets?.[WORLD_HARBOR_COMMAND]?.[0];
      return edge === undefined ? undefined : { type: WORLD_HARBOR_COMMAND, edge };
    }
    default:
      return undefined;
  }
};

/** 布匹產地海盜：base 保底找不到有手牌的候選時，偷第一位有布匹的候選。 */
function clothStealDuty(view: GameView): ReturnType<NonNullable<BotModule['duty']>> {
  const victim = moduleHints(view.hints, 'seafarers')?.clothVictims?.[0];
  return victim === undefined ? undefined : { type: 'cloth.steal', victim };
}

/** gold 以外的劇本 frame；不認得的 kind 回 undefined，交給下一個模組。 */
function frameDuty(view: GameView, frame: PublicModulePendingView, selfId: string): ReturnType<NonNullable<BotModule['duty']>> {
  const kind = frame.kind;
  if (kind !== FOG_FRAME && kind !== SF_HARBOR_FRAME && kind !== PIRATE_GIFT_FRAME && kind !== SEVEN_STEAL_FRAME) return undefined;
  if (frame.responders?.[0] !== selfId) return null;
  const hints = moduleHints(view.hints, 'seafarers');
  if (kind === FOG_FRAME) {
    const hex = (frame.data as { hexes?: readonly number[] } | undefined)?.hexes?.[0];
    return typeof hex === 'number' ? { type: 'fog.choose', hex } : null;
  }
  if (kind === SF_HARBOR_FRAME) {
    const edge = hints?.harborChoices?.edges?.[0];
    const harbor = hints?.harborChoices?.harbors?.[0];
    return edge === undefined || harbor === undefined ? null : { type: 'harbor.place', edge, harbor };
  }
  if (kind === PIRATE_GIFT_FRAME) {
    const resource = hints?.pirateGift?.[0];
    return resource === undefined ? null : { type: PIRATE_GIFT_COMMAND, resource };
  }
  // 沒有可偷的對象時送 null 結束這個 frame。
  return hints?.sevenSteal ? { type: SEVEN_STEAL_COMMAND, victim: hints.sevenSteal[0] ?? null } : null;
}

/** setup 的 road 階段：路優先，否則放船；兩者都沒有（不是自己的回合）時不歸我管。 */
function setupRoadDuty(view: GameView): ReturnType<NonNullable<BotModule['duty']>> {
  const road = view.hints?.legalRoads?.[0];
  if (road !== undefined) return { type: 'setup.placeRoad', edge: road };
  const ship = moduleHints(view.hints, 'seafarers')?.setupShips?.[0];
  return ship === undefined ? undefined : { type: 'setup.placeShip', edge: ship };
}

function freeRoadsDuty(view: GameView, selfId: string): ReturnType<NonNullable<BotModule['duty']>> {
  const road = view.hints?.legalRoads?.[0];
  if (road !== undefined && roadStockLeft(view, selfId) > 0) return { type: 'build.road', edge: road };
  const ship = moduleHints(view.hints, 'seafarers')?.legalShips?.[0];
  // 容量為 0 的 frame 會被截斷、不會投影出來；到這裡卻沒有任何選項時，不送指令。
  return ship === undefined ? null : { type: 'build.ship', edge: ship };
}

function goldDuty(view: GameView, frame: PublicModulePendingView, selfId: string): ReturnType<NonNullable<BotModule['duty']>> {
  if (frame.responders?.[0] !== selfId) return null;
  // `view.bank` 只到 `BANK_VIEW_CAP`（#137）；作答者的 `goldBank` 是這次挑選所需的確切存量。
  const supply = moduleHints(view.hints, 'seafarers')?.goldBank ?? view.bank;
  const stock = (resource: Resource): number => {
    const amount = supply?.[resource];
    return typeof amount === 'number' && Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
  };
  const hinted = moduleHints(view.hints, 'seafarers')?.goldRequired;
  const required = typeof hinted === 'number' ? hinted : owedFromFrame(frame, selfId, stock);
  if (!Number.isInteger(required) || required < 0) return null;
  const resources: Resource[] = [];
  for (const resource of RESOURCES) {
    for (let left = stock(resource); left > 0 && resources.length < required; left--) resources.push(resource);
  }
  // 銀行不足以湊滿時不送一個必定被拒絕的指令。
  return resources.length === required ? { type: 'gold.choose', resources } : null;
}

/** 沒有 hints 時的後備：frame 的公開欠額，不超過銀行總數。 */
function owedFromFrame(frame: PublicModulePendingView, selfId: string, stock: (resource: Resource) => number): number {
  const picks = (frame.data as { picks?: Record<string, unknown> } | undefined)?.picks;
  const owed = picks?.[selfId];
  if (typeof owed !== 'number') return NaN;
  return Math.min(owed, RESOURCES.reduce((sum, resource) => sum + stock(resource), 0));
}
