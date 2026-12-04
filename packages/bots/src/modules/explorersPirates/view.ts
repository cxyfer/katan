/**
 * Explorers & Pirates 的 view 與 hints accessor（E&P 計畫 §3、§5.1 E1）。型別取自 rules 匯出的
 * `ExplorersPiratesView`／`ExplorersPiratesHints`；缺漏時一律回 undefined，不 throw（保底路徑也會呼叫）。
 */

import type { EpCargo, ExplorersPiratesHints, ExplorersPiratesView, GameView } from '@katan/rules';
import { moduleHints, moduleView } from '../view.ts';

export const EXPLORERS_PIRATES = 'explorersPirates';

export type EpView = ExplorersPiratesView;
export type EpHints = ExplorersPiratesHints;
export type EpShipView = EpView['ships'][number];
export type EpShipHints = EpHints['ships'][number];
export type EpPlayerView = EpView['players'][string];

/** `V`：`view.modules.explorersPirates`。 */
export function epView(view: Pick<GameView, 'modules'>): EpView | undefined {
  return moduleView(view, EXPLORERS_PIRATES);
}

/** `H`：`view.hints.modules.explorersPirates`；傳入 `view.hints`。 */
export function epHints(hints: GameView['hints']): EpHints | undefined {
  return moduleHints(hints, EXPLORERS_PIRATES);
}

/** 公開的玩家資料（金幣、棋子供應、能力）。 */
export function epPlayer(view: EpView | undefined, playerId: string): EpPlayerView | undefined {
  const players = view?.players as Record<string, EpPlayerView> | undefined;
  return players && Object.hasOwn(players, playerId) ? players[playerId] : undefined;
}

/** `playerId` 的船，依 view 順序。 */
export function ownShips(view: EpView | undefined, playerId: string): EpShipView[] {
  return (view?.ships ?? []).filter((ship) => ship.player === playerId);
}

/** 目前移動中的船（`V.turn.active`）；沒有則 undefined。 */
export function activeShip(view: EpView | undefined): EpShipView | undefined {
  const id = view?.turn?.active;
  return id ? view?.ships?.find((ship) => ship.id === id) : undefined;
}

/** 某艘船的 hints（`H.ships[i]`）。 */
export function shipHints(hints: EpHints | undefined, shipId: string): EpShipHints | undefined {
  return hints?.ships?.find((ship) => ship.id === shipId);
}

/** 該船本回合目前仍可移動（未 done、有剩餘 MP 且至少有一條合法步）。 */
export function canStep(info: EpShipHints): boolean {
  return !info.done && info.movesLeft > 0 && info.steps.length > 0;
}

/** 手上的羊毛張數（extraMove 的費用）。 */
export function woolOf(view: GameView, playerId: string): number {
  return view.players.find((player) => player.id === playerId)?.resources?.wool ?? 0;
}

export interface CargoPhaseGuard {
  /** 本次 Movement 子階段是否發生過自己的裝卸或交換事件（同階段防來回守門與 B-FAIR 用）。 */
  readonly any: boolean;
  canLoad(ship: string, harbor: number, piece: EpCargo): boolean;
  canUnload(ship: string, harbor: number, piece: EpCargo): boolean;
  canSwap(ship: string): boolean;
  /** 該港口在本次 Movement 階段是否剛承接過卸貨或交換（避免其他無法移動的船隻搶載）。 */
  harborStaged(harbor: number): boolean;
}

/**
 * 掃描最近一次 `ep.movementStarted`（或 `turn.started`）之後自己的貨艙轉移事件，
 * 防止在同一個 Movement 子階段內來回裝卸或重複交換（嚴格不形成循環）。
 */
export function cargoPhaseGuard(view: Pick<GameView, 'events'>, selfId: string): CargoPhaseGuard {
  const loadedShips = new Set<string>();
  const loaded = new Set<string>();
  const unloadedShips = new Set<string>();
  const unloaded = new Set<string>();
  const swappedShips = new Set<string>();
  const swappedPairs = new Set<string>();
  const stagedHarbors = new Set<number>();
  let any = false;
  for (let index = view.events.length - 1; index >= 0; index--) {
    const event = view.events[index]!;
    if (event.type === 'turn.started' || event.type === 'ep.movementStarted') break;
    if (event.params.playerId !== selfId) continue;
    if (event.type === 'ep.loaded') {
      const ship = event.params.ship as string;
      const piece = event.params.piece as EpCargo;
      loadedShips.add(ship);
      loaded.add(`${ship}:${piece}`);
      any = true;
    } else if (event.type === 'ep.unloaded') {
      const ship = event.params.ship as string;
      const harbor = event.params.harbor as number;
      const piece = event.params.piece as EpCargo;
      unloadedShips.add(ship);
      unloaded.add(`${ship}:${piece}`);
      stagedHarbors.add(harbor);
      any = true;
    } else if (event.type === 'ep.swapped') {
      const ship = event.params.ship as string;
      const harbor = event.params.harbor as number;
      swappedShips.add(ship);
      swappedPairs.add(`${ship}:${harbor}`);
      stagedHarbors.add(harbor);
      any = true;
    }
  }
  return {
    any,
    canLoad: (ship, harbor, piece) => !unloaded.has(`${ship}:${piece}`) && !swappedPairs.has(`${ship}:${harbor}`),
    canUnload: (ship, harbor, piece) => !loaded.has(`${ship}:${piece}`) && !swappedPairs.has(`${ship}:${harbor}`),
    canSwap: (ship) => !loadedShips.has(ship) && !unloadedShips.has(ship) && !swappedShips.has(ship),
    harborStaged: (harbor) => stagedHarbors.has(harbor),
  };
}
