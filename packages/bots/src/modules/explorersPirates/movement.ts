/**
 * E&P 的 Movement 子階段（計畫 §4.2、§4.3、§4.5；E2）。`phase` 只在 `H.phase === 'movement'` 時接管，
 * 一律以 hints 為合法性來源（P2）；多步路線由 `route.ts` 規劃，每次只送一個指令，下一次再從新 view 重算。
 *
 * 順序：擱淺（保底的脫困）→ 結清報價 → 免費動作（`found`、`load`）→ 沿最佳航程走一步 → `turn.end`。
 * 同一回合改移另一艘船會結束目前那艘，所以 active 船只要還有航程就先走完。
 */

import { EP_BASE_MP, EP_EXTRA_MP, type EpCargo } from '@katan/rules';
import { PIP_VALUE, resourceWeights, settlementSpotValue } from '../../economy.ts';
import { playerYield } from '../../board.ts';
import { offersAwaitingMe, ownOpenOffers } from '../../trade.ts';
import type { BotCommand, Scored, TurnContext } from '../types.ts';
import { explorersPiratesDuty } from './duty.ts';
import { exploreValue } from './explore.ts';
import { foundVertices, fogAtEnds, type EpGeometry } from './geometry.ts';
import { remainingTiles } from './inventory.ts';
import { activeMissions, type MissionKind } from './missions/index.ts';
import { rollWanted } from './missions/fish.ts';
import { canDropOnLair, crewNeedCount, hasRoom, hexesAt, movableFirst, openLairs, yieldsToImmediateLoad } from './missions/lairs.ts';
import { farmsToCrew, farmsToLoad, trackOpen } from './missions/tracks.ts';
import { geometryOf } from './plans.ts';
import { reachableEdges, routeWorld, type RoutePath, type RouteWorld } from './route.ts';
import {
  activeShip,
  cargoPhaseGuard,
  epHints,
  epPlayer,
  epView,
  woolOf,
  type CargoPhaseGuard,
  type EpHints,
  type EpShipHints,
  type EpShipView,
} from './view.ts';

/** 規劃航程的 MP 視野（一個回合 4 + 2 + 2，再看遠一點讓船朝目標前進）。 */
const HORIZON = 12;
/** 每多走一步的折扣。 */
const STEP_DISCOUNT = 0.85;
/** 值得為它買 extra move 的最低航程價值。 */
const EXTRA_MIN_VALUE = 0.4;
/** 前往已放著 settler 的 harbour 取貨。 */
const FETCH_VALUE = 0.9;
/** 付過路費的條件：繞開要多走至少這麼多步（standard，付完還要留 1 金）。 */
const TRIBUTE_DETOUR = 2;
/** 起始島上的定居點打折：產能與起始聚落重疊、也最擠；standard 寧可先探索新島。 */
const START_ISLAND_FACTOR = 0.6;

export interface Voyage {
  readonly ship: string;
  /** 終點邊（探索邊、可定居邊或取貨邊）。 */
  readonly edge: number;
  /** 依序經過的邊，第一個是下一步。 */
  readonly path: readonly number[];
  readonly kind: 'found' | 'explore' | 'fetch' | MissionKind;
  readonly value: number;
  readonly score: number;
}

/** 規劃航程所需的一次性資料；`spot` 為定居點的價值（勝利分當量）。 */
export interface Fleet {
  readonly turn: TurnContext;
  readonly g: EpGeometry;
  readonly me: string;
  readonly standard: boolean;
  readonly guard: CargoPhaseGuard;
  readonly remaining: ReturnType<typeof remainingTiles>;
  readonly spot: (vertex: number) => number;
}

export function fleetOf(turn: TurnContext, g: EpGeometry): Fleet {
  const { model, ctx } = turn;
  const weights = resourceWeights(model);
  const mine = playerYield(model, ctx.selfId, true);
  const memo = new Map<number, number>();
  const standard = turn.level !== 'easy';
  return {
    turn,
    g,
    me: ctx.selfId,
    standard,
    guard: cargoPhaseGuard(turn.view, ctx.selfId),
    remaining: remainingTiles(g),
    spot: (vertex) => {
      let value = memo.get(vertex);
      if (value === undefined) {
        value = 1 + PIP_VALUE * settlementSpotValue(model, vertex, weights, mine);
        if (standard && g.topo.vertices[vertex]!.hexes.some((hex) => g.ep.startIsland.includes(hex))) value *= START_ISLAND_FACTOR;
        memo.set(vertex, value);
      }
      return value;
    },
  };
}

/** 船上有 settler 且還有 plain 供應可以定居。 */
function settlerAboard(f: Fleet, ship: EpShipView): boolean {
  return ship.cargo.includes('settler') && (epPlayer(f.g.ep, f.me)?.supply.settlements ?? 0) > 0;
}

/** 空船要去載 settler 的 harbour 邊（遵守同階段防來回守門）。 */
function fetchEdges(f: Fleet, ship: EpShipView): ReadonlySet<number> {
  const out = new Set<number>();
  if (ship.cargo.length > 0) return out;
  for (const harbor of f.g.ep.harbors) {
    if (harbor.player !== f.me || !harbor.cargo.includes('settler')) continue;
    if (!f.guard.canLoad(ship.id, harbor.vertex, 'settler')) continue;
    for (const edge of f.g.topo.vertices[harbor.vertex]!.edges) out.add(edge);
  }
  return out;
}

/** 船此刻就能定居的路口（船已在可定居的邊上）。 */
export function foundHere(f: Fleet, ship: EpShipView): number[] {
  return settlerAboard(f, ship) ? foundVertices(f.g, ship.edge, f.me) : [];
}

/**
 * 一艘船從現在的位置出發的航程，依分數由高到低（同分保留 BFS 順序）。`left` 是這回合還有的 MP；
 * 易主的過路費只在標準難度付（easy 以 0 金規劃，繞路或停下）。
 */
export function voyagesOf(f: Fleet, ship: EpShipView, left: number, paid: boolean): Voyage[] {
  const world = routeWorld(f.g, ship.id);
  if (!world) return [];
  const gold = f.standard ? (epPlayer(f.g.ep, f.me)?.gold ?? 0) : 0;
  const settler = settlerAboard(f, ship);
  const fetch = fetchEdges(f, ship);
  const missions = activeMissions(f).map((mission) => mission.targets(f, ship));
  const out: Voyage[] = [];
  for (const [edge, route] of routesOf(f, world, ship, Math.max(left, HORIZON), paid, gold)) {
    let kind: Voyage['kind'] | null = null;
    let value = 0;
    if (settler) {
      const sites = foundVertices(f.g, edge, f.me);
      if (sites.length > 0) {
        kind = 'found';
        value = Math.max(...sites.map(f.spot));
      }
    }
    if (kind === null) {
      for (const targets of missions) {
        const target = targets.get(edge);
        if (target && target.value > value) {
          kind = target.kind;
          value = target.value;
        }
      }
    }
    if (kind === null && fogAtEnds(f.g, edge).length > 0) {
      value = exploreValue(f.g, f.remaining, edge, { settler, standard: f.standard });
      kind = 'explore';
    }
    if (kind === null && fetch.has(edge)) {
      kind = 'fetch';
      value = FETCH_VALUE;
    }
    if (kind === null || value <= 0) continue;
    out.push({ ship: ship.id, edge, path: route.edges, kind, value, score: value * STEP_DISCOUNT ** route.mp });
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * 可到達的邊與路徑。預設不付過路費；standard 在有海盜、付完仍留 ≥ 1 金時，只有繞開要多走 ≥ 2 步
 * （或根本繞不開）的目標才付（§4.3）。easy 的 `gold` 是 0，永遠不付。
 */
function routesOf(f: Fleet, world: RouteWorld, ship: EpShipView, left: number, paid: boolean, gold: number): ReadonlyMap<number, RoutePath> {
  if (paid || !f.g.ep.pirate) return reachableEdges(world, ship.edge, left, paid, gold);
  const free = reachableEdges(world, ship.edge, left, paid, 0);
  if (gold < 2) return free;
  const out = new Map(free);
  for (const [edge, route] of reachableEdges(world, ship.edge, left, paid, gold)) {
    const around = free.get(edge);
    if (!around || around.mp - route.mp >= TRIBUTE_DETOUR) out.set(edge, route);
  }
  return out;
}

/** 這艘船有航程可走、已在可定居／任務位置，或可在己方港口透過卸貨／交換展開工作（`endWindow` 判斷要不要進 Movement）。 */
export function hasWork(f: Fleet, ship: EpShipView, left: number, paid: boolean): boolean {
  if (
    foundHere(f, ship).length > 0 ||
    fetchEdges(f, ship).has(ship.edge) ||
    activeMissions(f).some((mission) => mission.here(f, ship)) ||
    chaseReady(f, ship) ||
    voyagesOf(f, ship, left, paid).length > 0
  ) {
    return true;
  }
  return canStageFromHarbor(f, ship, left, paid);
}

/**
 * 這艘船能不能追逐海盜（比照 rules `canChase`）：海盜屬於別人、船的端點碰到海盜格的角，而且本回合還沒移動也沒追過。
 * Action 子階段用它決定是否進入 Movement；Movement 中以 `H.ships[i].chase` 為準。
 */
export function chaseReady(f: Fleet, ship: EpShipView): boolean {
  const pirate = f.g.ep.pirate;
  if (!pirate || pirate.owner === ship.player) return false;
  const record = f.g.ep.turn.ships[ship.id];
  if (record && (record.used > 0 || record.chased)) return false;
  const ends = f.g.topo.edges[ship.edge]?.vertices ?? [];
  return ends.some((vertex) => f.g.topo.vertices[vertex]?.hexes.includes(pirate.hex) ?? false);
}

function trade(turn: TurnContext): BotCommand | null {
  const { view, ctx } = turn;
  // Movement 不能開價或結算，只留撤回與拒絕（規則 vetoCommand）；進入 Movement 前報價已結清。
  const own = ownOpenOffers(view, ctx.selfId)[0];
  if (own) return { type: 'trade.withdraw', offerId: own.id };
  const awaiting = offersAwaitingMe(view, ctx.selfId)[0];
  return awaiting ? { type: 'trade.respond', offerId: awaiting.id, response: 'declined' } : null;
}

/**
 * 免費動作：定居（+1 分）與在 harbour 載 settler（受同階段防來回守門保護，優先由可移動的船裝載）。
 * standard 在這艘船另有更好的航程（例如先探索新島）時不急著在眼前的點定居；`best` 是各船最佳航程的分數。
 */
function freeAction(f: Fleet, hints: EpHints, best: ReadonlyMap<string, number>, guard: CargoPhaseGuard): BotCommand | null {
  const ep = f.g.ep;
  for (const info of hints.ships) {
    if (info.found.length === 0) continue;
    const vertex = info.found.slice().sort((a, b) => f.spot(b) - f.spot(a) || a - b)[0]!;
    if (f.standard && (best.get(info.id) ?? 0) > f.spot(vertex)) continue;
    return { type: 'ep.found', ship: info.id, vertex };
  }
  const fishActive = ep.missions.includes('fish') && trackOpen(ep, f.me, 'fish');
  const fishShips = fishActive ? ep.ships.filter((entry) => entry.player === f.me && hasRoom(entry.cargo, 'fish')).length : 0;
  for (const info of movableFirst(hints.ships)) {
    const ship = ep.ships.find((entry) => entry.id === info.id);
    if (!ship || ship.cargo.length > 0 || yieldsToImmediateLoad(f, ship)) continue;
    const immobile = info.done || info.movesLeft <= 0;
    // 若這是己方最後一艘可裝魚的空船且尚未能移動，不在回合尾把艙載滿以免下回合無法擲魚。
    if (immobile && fishActive && fishShips <= 1) continue;
    const harbor = ep.harbors.find(
      (entry) =>
        info.harbors.includes(entry.vertex) &&
        entry.cargo.includes('settler') &&
        guard.canLoad(info.id, entry.vertex, 'settler') &&
        (!immobile || !guard.harborStaged(entry.vertex)),
    );
    if (harbor) return { type: 'ep.load', ship: info.id, harbor: harbor.vertex, piece: 'settler' };
  }
  return null;
}

const onlySettlerOrCrew = (cargo: readonly EpCargo[]): boolean => cargo.every((piece) => piece === 'settler' || piece === 'crew');

function shipBestScore(f: Fleet, ship: EpShipView, cargo: readonly EpCargo[], left: number, paid: boolean): number {
  if (left <= 0) return 0;
  let score = 0;
  if (cargo.includes('settler') && (epPlayer(f.g.ep, f.me)?.supply.settlements ?? 0) > 0) {
    const sites = foundVertices(f.g, ship.edge, f.me);
    if (sites.length > 0) score = Math.max(...sites.map(f.spot));
  }
  const voyage = voyagesOf(f, { ...ship, cargo: [...cargo] }, left, paid)[0]?.score ?? 0;
  return Math.max(score, voyage);
}

interface StagingShip {
  readonly ship: EpShipView;
  readonly left: number;
  readonly done: boolean;
  readonly paid: boolean;
  readonly best: number;
  readonly harbors: readonly number[];
}

const harborsTouching = (f: Fleet, ship: EpShipView): number[] =>
  f.g.ep.harbors.filter((harbor) => harbor.player === f.me && f.g.topo.vertices[harbor.vertex]!.edges.includes(ship.edge)).map((harbor) => harbor.vertex);

function canStageFromHarbor(f: Fleet, ship: EpShipView, left: number, paid: boolean): boolean {
  if (ship.cargo.length === 0 || !onlySettlerOrCrew(ship.cargo)) return false;
  const harbors = harborsTouching(f, ship);
  if (harbors.length === 0) return false;
  const all: StagingShip[] = f.g.ep.ships
    .filter((entry) => entry.player === f.me)
    .map((entry) => {
      const entryPaid = entry.id === ship.id ? paid : (f.g.ep.turn.ships[entry.id]?.tribute ?? false);
      const entryLeft = entry.id === ship.id ? left : EP_BASE_MP;
      return {
        ship: entry,
        left: entryLeft,
        done: false,
        paid: entryPaid,
        best: voyagesOf(f, entry, entryLeft, entryPaid)[0]?.score ?? 0,
        harbors: entry.id === ship.id ? harbors : harborsTouching(f, entry),
      };
    });
  const self = all.find((entry) => entry.ship.id === ship.id);
  if (!self) return false;
  return stageUnlock(f, self, f.guard) !== null || stageTransfer(f, self, all, f.guard) !== null || stageVoyage(f, self, f.guard) !== null;
}

function stageUnlock(f: Fleet, entry: StagingShip, guard: CargoPhaseGuard): BotCommand | null {
  const { ep } = f.g;
  const { ship } = entry;
  if (ship.cargo.length === 0 || !onlySettlerOrCrew(ship.cargo)) return null;
  const hexes = hexesAt(f.g, ship);
  const currentScore = entry.done || entry.left <= 0 ? 0 : shipBestScore(f, ship, ship.cargo, entry.left, entry.paid);
  for (const harborVertex of entry.harbors) {
    const harbor = ep.harbors.find((candidate) => candidate.vertex === harborVertex && candidate.player === f.me);
    if (!harbor) continue;
    // 1a. 可就地定居時，以 crew 交換港口的 settler
    const sites = foundVertices(f.g, ship.edge, f.me);
    if (
      sites.length > 0 &&
      (epPlayer(ep, f.me)?.supply.settlements ?? 0) > 0 &&
      !ship.cargo.includes('settler') &&
      harbor.cargo.includes('settler') &&
      onlySettlerOrCrew(harbor.cargo) &&
      guard.canSwap(ship.id) &&
      (!f.standard || Math.max(...sites.map(f.spot)) >= currentScore)
    ) {
      return { type: 'ep.swap', ship: ship.id, harbor: harbor.vertex };
    }
    // 1b. 旁邊有可直接進駐的巢穴或香料農場時，以 settler 交換港口的 crew
    const needsCrewHere =
      (ep.missions.includes('lairs') &&
        openLairs(ep).some((site) => hexes.includes(site.hex) && canDropOnLair(ep, f.me, f.standard, site))) ||
      (ep.missions.includes('spices') && farmsToCrew(ep, f.me).some((farm) => hexes.includes(farm.hex)));
    if (needsCrewHere && !ship.cargo.includes('crew') && harbor.cargo.includes('crew') && onlySettlerOrCrew(harbor.cargo) && guard.canSwap(ship.id)) {
      return { type: 'ep.swap', ship: ship.id, harbor: harbor.vertex };
    }
    // 1c. 旁邊有魚可裝時清出 2 格船艙
    const fishHere = ep.missions.includes('fish') && trackOpen(ep, f.me, 'fish') && ep.sites.some((site) => site.kind === 'shoal' && site.fish && hexes.includes(site.hex));
    if (fishHere && !hasRoom(ship.cargo, 'fish')) {
      if (ship.cargo.length === 1 && hasRoom(harbor.cargo, ship.cargo[0]!) && guard.canUnload(ship.id, harbor.vertex, ship.cargo[0]!)) {
        return { type: 'ep.unload', ship: ship.id, harbor: harbor.vertex, piece: ship.cargo[0]! };
      }
      if (ship.cargo.length === 2 && harbor.cargo.length === 0 && guard.canSwap(ship.id)) {
        return { type: 'ep.swap', ship: ship.id, harbor: harbor.vertex };
      }
    }
    // 1d. 旁邊有香料可裝時騰出 1 格空間
    const spiceHere = ep.missions.includes('spices') && trackOpen(ep, f.me, 'spices') && farmsToLoad(ep, f.me).some((farm) => hexes.includes(farm.hex));
    if (spiceHere && !hasRoom(ship.cargo, 'spice')) {
      if (ship.cargo.includes('crew') && hasRoom(harbor.cargo, 'crew') && guard.canUnload(ship.id, harbor.vertex, 'crew')) {
        return { type: 'ep.unload', ship: ship.id, harbor: harbor.vertex, piece: 'crew' };
      }
      if (ship.cargo.length === 1) {
        if (hasRoom(harbor.cargo, ship.cargo[0]!) && guard.canUnload(ship.id, harbor.vertex, ship.cargo[0]!)) {
          return { type: 'ep.unload', ship: ship.id, harbor: harbor.vertex, piece: ship.cargo[0]! };
        }
        if (onlySettlerOrCrew(harbor.cargo) && harbor.cargo.length === 1 && harbor.cargo[0] === 'crew' && guard.canSwap(ship.id)) {
          return { type: 'ep.swap', ship: ship.id, harbor: harbor.vertex };
        }
      }
    }
  }
  return null;
}

function stageTransfer(f: Fleet, entry: StagingShip, all: readonly StagingShip[], guard: CargoPhaseGuard): BotCommand | null {
  const { ep } = f.g;
  const { ship } = entry;
  if (ship.cargo.length === 0) return null;
  const immobile = entry.done || entry.left <= 0;
  const shipScore = immobile ? 0 : shipBestScore(f, ship, ship.cargo, entry.left, entry.paid);
  const gold = f.standard ? (epPlayer(ep, f.me)?.gold ?? 0) : 0;
  // 已在船艙中的 settler 不佔額外生產需求；只要還有 plain 聚落配額就能由另一艘船載去定居。
  const wantPiece = (piece: 'settler' | 'crew'): boolean =>
    piece === 'settler' ? (epPlayer(ep, f.me)?.supply.settlements ?? 0) > 0 : crewNeedCount(ep, f.me) > 0;
  for (const harborVertex of entry.harbors) {
    const harbor = ep.harbors.find((candidate) => candidate.vertex === harborVertex && candidate.player === f.me);
    if (!harbor) continue;
    const harborEdges = new Set(f.g.topo.vertices[harbor.vertex]!.edges);
    for (const piece of ['settler', 'crew'] as const) {
      if (!ship.cargo.includes(piece) || !hasRoom(harbor.cargo, piece) || !guard.canUnload(ship.id, harbor.vertex, piece)) continue;
      for (const other of all) {
        if (other.ship.id === ship.id || other.done || other.left <= 0) continue;
        if (!hasRoom(other.ship.cargo, piece)) continue;
        if (other.harbors.includes(harbor.vertex) && guard.canLoad(other.ship.id, harbor.vertex, piece)) {
          const otherCurrent = shipBestScore(f, other.ship, other.ship.cargo, other.left, other.paid);
          const otherWith = shipBestScore(f, other.ship, [...other.ship.cargo, piece], other.left, other.paid);
          if (otherWith > Math.max(shipScore, otherCurrent) + 0.05) {
            return { type: 'ep.unload', ship: ship.id, harbor: harbor.vertex, piece };
          }
        } else if (immobile && other.left > 1 && wantPiece(piece) && guard.canLoad(other.ship.id, harbor.vertex, piece)) {
          const world = routeWorld(f.g, other.ship.id);
          if (!world) continue;
          const reached = routesOf(f, world, other.ship, other.left - 1, other.paid, gold);
          for (const [edge, route] of reached) {
            if (!harborEdges.has(edge)) continue;
            if (FETCH_VALUE * STEP_DISCOUNT ** route.mp <= other.best) continue;
            const afterWith = shipBestScore(f, { ...other.ship, edge }, [...other.ship.cargo, piece], other.left - route.mp, other.paid || route.tribute);
            if (afterWith * STEP_DISCOUNT ** route.mp > other.best + 0.05) {
              return { type: 'ep.unload', ship: ship.id, harbor: harbor.vertex, piece };
            }
          }
        }
      }
    }
  }
  return null;
}

function stageVoyage(f: Fleet, entry: StagingShip, guard: CargoPhaseGuard): BotCommand | null {
  if (entry.done || entry.left <= 0) return null;
  const { ep } = f.g;
  const { ship } = entry;
  if (ship.cargo.length === 0 || !onlySettlerOrCrew(ship.cargo)) return null;
  const currentScore = shipBestScore(f, ship, ship.cargo, entry.left, entry.paid);
  for (const harborVertex of entry.harbors) {
    const harbor = ep.harbors.find((candidate) => candidate.vertex === harborVertex && candidate.player === f.me);
    if (!harbor) continue;
    if (onlySettlerOrCrew(harbor.cargo) && guard.canSwap(ship.id)) {
      if (harbor.cargo.length > 0) {
        const swappedScore = shipBestScore(f, ship, harbor.cargo, entry.left, entry.paid);
        if (swappedScore > currentScore + 0.05) return { type: 'ep.swap', ship: ship.id, harbor: harbor.vertex };
      } else if (ship.cargo.length === 2) {
        const nextVoyage = voyagesOf(f, { ...ship, cargo: [] }, entry.left, entry.paid)[0];
        if (nextVoyage && nextVoyage.kind !== 'fetch' && nextVoyage.score > currentScore + 0.2) {
          return { type: 'ep.swap', ship: ship.id, harbor: harbor.vertex };
        }
      }
    }
    for (const piece of ['settler', 'crew'] as const) {
      if (!ship.cargo.includes(piece) || !hasRoom(harbor.cargo, piece) || !guard.canUnload(ship.id, harbor.vertex, piece)) continue;
      const afterCargo = ship.cargo.slice();
      afterCargo.splice(afterCargo.indexOf(piece), 1);
      const nextVoyage = voyagesOf(f, { ...ship, cargo: afterCargo }, entry.left, entry.paid)[0];
      if (nextVoyage && nextVoyage.kind !== 'fetch' && nextVoyage.score > currentScore + 0.2) {
        return { type: 'ep.unload', ship: ship.id, harbor: harbor.vertex, piece };
      }
    }
  }
  return null;
}

/**
 * 港口貨艙調度（`ep.unload`／`ep.swap`）：僅限 settler 與 crew，且嚴格受 `cargoPhaseGuard` 約束不與同階段的 `ep.load`／`ep.swap` 來回循環。
 */
function harborStaging(f: Fleet, hints: EpHints, best: ReadonlyMap<string, number>, guard: CargoPhaseGuard): BotCommand | null {
  const { ep } = f.g;
  const entries: StagingShip[] = hints.ships.map((info) => ({
    ship: ep.ships.find((entry) => entry.id === info.id)!,
    left: info.movesLeft,
    done: info.done,
    paid: ep.turn.ships[info.id]?.tribute ?? false,
    best: best.get(info.id) ?? 0,
    harbors: info.harbors,
  }));
  for (const entry of entries) {
    const cmd = stageUnlock(f, entry, guard);
    if (cmd) return cmd;
  }
  for (const entry of entries) {
    const cmd = stageTransfer(f, entry, entries, guard);
    if (cmd) return cmd;
  }
  for (const entry of entries) {
    const cmd = stageVoyage(f, entry, guard);
    if (cmd) return cmd;
  }
  return null;
}

/** 這艘船能走的航程：第一步必須在 hints 的 `steps` 內（P2）。 */
function executable(voyages: readonly Voyage[], info: EpShipHints): Voyage[] {
  return voyages.filter((voyage) => info.steps.some((step) => step.edge === voyage.path[0]));
}

export function epMovement(turn: TurnContext): BotCommand | null | undefined {
  const { view, ctx } = turn;
  const hints = epHints(view.hints);
  if (!hints || hints.phase !== 'movement') return undefined;
  // 0. 擱淺：下一個指令一定是 active 船的安全步（保底的脫困順序，§4.5）。
  if (hints.stranded) return explorersPiratesDuty(view, ctx.selfId) ?? null;
  const settled = trade(turn);
  if (settled) return settled;
  const ep = epView(view);
  const g = ep ? geometryOf(turn) : undefined;
  if (!ep || !g) return { type: 'turn.end' };
  const fleet = fleetOf(turn, g);
  // 能動的船與它們可執行的航程。
  const candidates = hints.ships
    .filter((info) => !info.done && info.movesLeft > 0 && info.steps.length > 0)
    .map((info) => {
      const ship = ep.ships.find((entry) => entry.id === info.id)!;
      const paid = ep.turn.ships[info.id]?.tribute ?? false;
      return { info, ship, voyages: executable(voyagesOf(fleet, ship, info.movesLeft, paid), info) };
    });
  // 追海盜是免費的、而且要在船移動之前（easy 一律追；standard 同樣有利無害，擲不中不損失）。
  const chaser = hints.ships.find((info) => info.chase && !info.done);
  if (chaser) return { type: 'ep.chase', ship: chaser.id };
  // 擲漁獲骰必須在任何船移動或佔滿最後可裝魚的船艙（pickCrew／load）前執行。
  if (ep.missions.includes('fish') && hints.fishRoll && ep.turn.active === null && rollWanted(fleet)) {
    return { type: 'ep.fishRoll' };
  }
  const best = new Map(candidates.map((entry) => [entry.info.id, entry.voyages[0]?.score ?? 0]));
  const { guard } = fleet;
  const free = freeAction(fleet, hints, best, guard);
  if (free) return free;
  for (const mission of activeMissions(fleet)) {
    const action = mission.free(fleet, hints);
    if (action) return action;
  }
  const staged = harborStaging(fleet, hints, best, guard);
  if (staged) return staged;

  // active 船先走完；其餘依最佳航程分數。
  const active = activeShip(ep)?.id;
  const ready = candidates
    .filter((entry) => entry.voyages.length > 0)
    .sort((a, b) => Number(b.info.id === active) - Number(a.info.id === active) || b.voyages[0]!.score - a.voyages[0]!.score);
  const chosen = ready[0];
  if (!chosen) return { type: 'turn.end' };
  const { info, ship } = chosen;
  // easy 只在船還沒動時從前 3 名挑（之後沿同一條路，避免來回）；standard 取最佳。
  const fresh = (ep.turn.ships[info.id]?.used ?? 0) === 0;
  const scored: Scored<Voyage>[] = chosen.voyages.slice(0, 3).map((item) => ({ item, score: item.score }));
  const voyage = fleet.standard || !fresh ? chosen.voyages[0]! : (turn.pick(scored) ?? chosen.voyages[0]!);

  // extra move（standard）：差 1–2 步就能到、航程有價值，而且不動用計畫保留的羊毛。
  const short = voyage.path.length - info.movesLeft;
  if (fleet.standard && !info.extra && short > 0 && short <= EP_EXTRA_MP && voyage.value >= EXTRA_MIN_VALUE) {
    const reserved = turn.economy.plans[0]?.cost.wool ?? 0;
    if (woolOf(view, ctx.selfId) - 1 >= reserved) return { type: 'ep.extraMove', ship: ship.id };
  }
  return { type: 'ep.moveShip', ship: ship.id, edge: voyage.path[0]! };
}
