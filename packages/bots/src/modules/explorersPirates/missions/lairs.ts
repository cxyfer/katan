/**
 * 海盜巢穴任務（計畫 §4.3、§4.6；E3）：造 crew、載到巢穴、`ep.dropCrew`。
 *
 * 目標過濾：巢穴尚未攻下且 crew 少於 3。價值以 `EP_LAIR_TOKENS` 估金礦：揭曉的數字均勻抽自這幾個，
 * 平均點數乘以 2 金的產出。easy 不看價值（一律 1，近的先去），也不規劃 hero。
 */

import { EP_CARGO_SIZE, EP_HOLD_CAPACITY, EP_LAIR_TOKENS, type EpCargo } from '@katan/rules';
import { PIP_VALUE } from '../../../economy.ts';
import type { BotCommand } from '../../types.ts';
import { isSeaRoute, type EpGeometry } from '../geometry.ts';
import type { Fleet } from '../movement.ts';
import { ROUTE_HORIZON, routesWithTribute, routeWorld } from '../route.ts';
import { epHints, epPlayer, shipHints, type EpHints, type EpShipHints, type EpShipView, type EpView } from '../view.ts';
import { farmsToCrew, farmsToLoad, trackOpen } from './tracks.ts';
import type { Mission, MissionTarget } from './index.ts';

type LairSite = Extract<EpView['sites'][number], { kind: 'lair' }>;

/** 巢穴需要的 crew 數（第三個 crew 攻下）。 */
const CREWS_NEEDED = 3;
/** 同時帶在身上、尚未上岸的 crew 上限。 */
const UNLANDED_MAX = 3;
const MEAN_PIPS = EP_LAIR_TOKENS.reduce((sum, n) => sum + (6 - Math.abs(7 - n)), 0) / EP_LAIR_TOKENS.length;
const LAIR_VALUE = 1;
/** 攻下後金礦每次產 2 金，以點數當量計。 */
const FIELD_VALUE = MEAN_PIPS * PIP_VALUE * 2;
/** 差一個就攻下（第 3 個 crew 立即收復）：多拿 2 金、軌道進度與開出金礦。 */
const CAPTURE_BONUS = 0.6;
/** 在 2/3 巢穴上補第 2 個己方 crew 贏得 Hero 平手優勢（2 對 1）或保證 Hero 的額外價值。 */
const HERO_TIEBREAK_BONUS = 0.4;
/** 自己已在場（`[me]`）且還不能立即攻下時，再加派第 2 個 crew 的邊際期望較低，優先留給未參與巢穴或香料農場。 */
const HERO_BUILDUP_VALUE = 0.6;
const FETCH_VALUE = 0.9;
const PICK_VALUE = 0.8;

export const openLairs = (ep: EpView): LairSite[] =>
  ep.sites.filter((site): site is LairSite => site.kind === 'lair' && !site.captured && site.crews.length < CREWS_NEEDED);

const load = (cargo: readonly EpCargo[]): number => cargo.reduce((sum, piece) => sum + EP_CARGO_SIZE[piece], 0);
export const hasRoom = (cargo: readonly EpCargo[], piece: EpCargo): boolean => load(cargo) + EP_CARGO_SIZE[piece] <= EP_HOLD_CAPACITY;

/** 自己在船與 harbour 上、還沒上岸的 crew 數。 */
function unlanded(ep: EpView, me: string): number {
  const holders = [...ep.ships.filter((ship) => ship.player === me), ...ep.harbors.filter((harbor) => harbor.player === me)];
  return holders.reduce((sum, holder) => sum + holder.cargo.filter((piece) => piece === 'crew').length, 0);
}

/**
 * 還值得再造一個 crew：供應有餘，而且手上未上岸的不超過剩餘需求。需求來自開放的巢穴（有 lairs 任務時）
 * 與還沒放 crew 的香料農場（有 spices 任務時）；兩者互相獨立，香料劇本沒有巢穴也成立。
 */
export function crewWanted(g: EpGeometry, me: string): boolean {
  if ((epPlayer(g.ep, me)?.supply.crews ?? 0) < 1) return false;
  const lairs = g.ep.missions.includes('lairs') ? openLairs(g.ep).reduce((sum, site) => sum + CREWS_NEEDED - site.crews.length, 0) : 0;
  const need = lairs + (g.ep.missions.includes('spices') ? farmsToCrew(g.ep, me).length : 0);
  return unlanded(g.ep, me) < Math.min(need, UNLANDED_MAX);
}

/**
 * 造 crew 的位置：先放有空位的船（可直接出航，集中在已有 crew 的船），再放 harbour；
 * 全都滿了才替換一個用不到的 settler（`remove`，規則要求沒有空位才能換）。
 */
export function crewBuild(g: EpGeometry, hints: EpHints, me: string, keepSettler: boolean): BotCommand | null {
  if (hints.crewsLeft < 1 || !crewWanted(g, me)) return null;
  const crews = (cargo: readonly EpCargo[]): number => cargo.filter((piece) => piece === 'crew').length;
  const ships = g.ep.ships.filter((ship) => ship.player === me && hints.pieceShips.includes(ship.id));
  const harbors = g.ep.harbors.filter((harbor) => harbor.player === me && hints.pieceHarbors.includes(harbor.vertex));
  const holders = [
    ...ships.slice().sort((a, b) => crews(b.cargo) - crews(a.cargo)).map((ship) => ({ at: { ship: ship.id }, cargo: ship.cargo })),
    ...harbors.map((harbor) => ({ at: { harbor: harbor.vertex }, cargo: harbor.cargo })),
  ];
  const free = holders.find((holder) => hasRoom(holder.cargo, 'crew'));
  if (free) return { type: 'ep.buildCrew', ...free.at };
  const swap = keepSettler ? undefined : holders.find((holder) => holder.cargo.includes('settler'));
  return swap ? { type: 'ep.buildCrew', ...swap.at, remove: 'settler' } : null;
}

/** 與 `hex` 的任一角相連的海路邊。 */
export function edgesAround(g: EpGeometry, hex: number): Set<number> {
  const out = new Set<number>();
  for (const vertex of g.topo.vertices) {
    if (!vertex.hexes.includes(hex)) continue;
    for (const edge of vertex.edges) if (isSeaRoute(g, edge)) out.add(edge);
  }
  return out;
}

/** 船的兩端碰到的格子。 */
export const hexesAt = (g: EpGeometry, ship: EpShipView): number[] =>
  g.topo.edges[ship.edge]!.vertices.flatMap((vertex) => g.topo.vertices[vertex]!.hexes);

/** 船旁邊此刻就能立即執行 `loadFish` 或 `loadSpice` 時，先別把船艙載滿 crew／pickCrew。 */
export function yieldsToImmediateLoad(f: Fleet, ship: EpShipView): boolean {
  const { ep } = f.g;
  const hexes = hexesAt(f.g, ship);
  if (ep.missions.includes('fish') && trackOpen(ep, f.me, 'fish') && hasRoom(ship.cargo, 'fish')) {
    if (ep.sites.some((site) => site.kind === 'shoal' && site.fish && hexes.includes(site.hex))) return true;
  }
  if (ep.missions.includes('spices') && trackOpen(ep, f.me, 'spices') && hasRoom(ship.cargo, 'spice')) {
    if (farmsToLoad(ep, f.me).some((farm) => hexes.includes(farm.hex))) return true;
  }
  return false;
}

/** `standard` 在一個開放巢穴降落 crew 的分數：第 3 個立即攻下或贏得 Hero 平手優勢高於保留 crew；自己單獨 1 人時保留給其他更佳目標。 */
export function lairDropScore(me: string, site: LairSite): number {
  const total = site.crews.length;
  const own = site.crews.filter((id) => id === me).length;
  if (total === CREWS_NEEDED - 1) {
    // 第 3 個 crew：立即攻下；已有一人在場時額外計入 Hero 平手勝率（2v1）或保證 Hero（2v0）。
    return LAIR_VALUE + FIELD_VALUE + CAPTURE_BONUS + (own > 0 ? HERO_TIEBREAK_BONUS : 0);
  }
  if (own === 0) return LAIR_VALUE + FIELD_VALUE + (total === 1 ? 0.25 : 0);
  return HERO_BUILDUP_VALUE;
}

/** 除了 `excludeHex` 之外，`ship` 實際到得了的範圍內還有沒有更值得優先消耗這名 crew 的目標。 */
export function hasBetterCrewUse(f: Fleet, ship: EpShipView, excludeHex: number): boolean {
  const { ep } = f.g;
  const candidates: number[] = [
    ...openLairs(ep)
      .filter((site) => site.hex !== excludeHex && (!site.crews.includes(f.me) || site.crews.length === CREWS_NEEDED - 1))
      .map((site) => site.hex),
    ...(ep.missions.includes('spices') ? farmsToCrew(ep, f.me).map((farm) => farm.hex) : []),
  ];
  if (candidates.length === 0) return false;
  const here = new Set(hexesAt(f.g, ship));
  if (candidates.some((hex) => here.has(hex))) return true;
  const world = routeWorld(f.g, ship.id);
  if (!world) return false;
  const gold = f.standard ? (epPlayer(ep, f.me)?.gold ?? 0) : 0;
  const hasPirate = Boolean(ep.pirate && ep.pirate.owner !== ship.player);
  const info = shipHints(epHints(f.turn.view.hints), ship.id);
  const record = ep.turn.ships[ship.id];
  const paidNow = !(info?.done ?? record?.done) && (info?.movesLeft ?? 0) > 0 && (record?.tribute ?? false);
  const baseRoutes = routesWithTribute(world, ship.edge, ROUTE_HORIZON, false, gold, hasPirate);
  const turnRoutes = paidNow ? routesWithTribute(world, ship.edge, info!.movesLeft, true, gold, hasPirate) : null;
  for (const hex of candidates) {
    for (const edge of edgesAround(f.g, hex)) {
      if (baseRoutes.has(edge) || turnRoutes?.has(edge)) return true;
    }
  }
  return false;
}

/** 是否值得在此巢穴降落 crew（`targets`、`here`、`free` 與 `harborStaging` 共用，避免目標與登陸不一致而來回繞圈）。 */
export function canDropOnLair(f: Fleet, ship: EpShipView, site: LairSite): boolean {
  if (!f.standard) return true;
  return !(site.crews.length === 1 && site.crews.includes(f.me) && hasBetterCrewUse(f, ship, site.hex));
}

/** 還需要補 crew 的任務總缺口。 */
export function crewNeedCount(ep: EpView, me: string): number {
  const lairs = ep.missions.includes('lairs') ? openLairs(ep).reduce((sum, site) => sum + CREWS_NEEDED - site.crews.length, 0) : 0;
  const farms = ep.missions.includes('spices') ? farmsToCrew(ep, me).length : 0;
  return lairs + farms;
}

export function movableFirst(ships: readonly EpShipHints[]): EpShipHints[] {
  return ships.slice().sort((a, b) => Number(!b.done && b.movesLeft > 0) - Number(!a.done && a.movesLeft > 0) || b.movesLeft - a.movesLeft);
}

/** 若這艘無法移動的船是己方最後一艘能裝魚的空船，不在回合尾把船艙載滿，以免下回合失去擲魚資格。 */
export function keepsLastFishHold(ep: EpView, me: string, ship: EpShipView, info: EpShipHints): boolean {
  if (!(info.done || info.movesLeft <= 0) || !hasRoom(ship.cargo, 'fish')) return false;
  if (!ep.missions.includes('fish') || !trackOpen(ep, me, 'fish')) return false;
  return ep.ships.filter((entry) => entry.player === me && hasRoom(entry.cargo, 'fish')).length <= 1;
}

function targets(f: Fleet, ship: EpShipView): ReadonlyMap<number, MissionTarget> {
  const out = new Map<number, MissionTarget>();
  const { g } = f;
  const open = openLairs(g.ep);
  const add = (edge: number, kind: MissionTarget['kind'], value: number): void => {
    if ((out.get(edge)?.value ?? 0) < value) out.set(edge, { kind, value });
  };
  if (ship.cargo.includes('crew')) {
    for (const site of open) {
      if (!canDropOnLair(f, ship, site)) continue;
      const value = f.standard ? lairDropScore(f.me, site) : 1;
      for (const edge of edgesAround(g, site.hex)) add(edge, 'lair', value);
    }
  }
  const need = crewNeedCount(g.ep, f.me);
  if (need > 0 && hasRoom(ship.cargo, 'crew')) {
    if (open.length > 0) {
      for (const harbor of g.ep.harbors) {
        if (harbor.player !== f.me || !harbor.cargo.includes('crew') || !f.guard.canLoad(ship.id, harbor.vertex, 'crew')) continue;
        for (const edge of g.topo.vertices[harbor.vertex]!.edges) add(edge, 'fetch', FETCH_VALUE);
      }
    }
    // hero（pickCrew）：standard 只要還缺 crew（不論供應是否用盡或尚有農場／巢穴要補），可就近從已攻下巢穴免費回收閒置 crew。
    if (f.standard && ((epPlayer(g.ep, f.me)?.supply.crews ?? 1) === 0 || unlanded(g.ep, f.me) < Math.min(need, UNLANDED_MAX))) {
      for (const site of g.ep.sites) {
        if (site.kind === 'lair' && site.captured && site.crews.includes(f.me)) for (const edge of edgesAround(g, site.hex)) add(edge, 'fetch', PICK_VALUE);
      }
    }
  }
  return out;
}

export const lairsMission: Mission = {
  id: 'lairs',
  targets,
  here: (f, ship) =>
    ship.cargo.includes('crew') &&
    hexesAt(f.g, ship).some((hex) => openLairs(f.g.ep).some((site) => site.hex === hex && canDropOnLair(f, ship, site))),
  free(f, hints) {
    const { ep } = f.g;
    const openSites = openLairs(ep);
    const open = openSites.map((site) => site.hex);
    // 1. 上岸：優先補到第 3 個立即攻下的巢穴，其次是尚未參與的巢穴；已有己方 1 人且另有到得了的更佳去處時先保留 crew。
    for (const info of hints.ships) {
      const ship = ep.ships.find((entry) => entry.id === info.id);
      if (!ship) continue;
      const candidates = info.dropCrew
        .filter((candidate) => open.includes(candidate))
        .filter((candidate) => canDropOnLair(f, ship, openSites.find((entry) => entry.hex === candidate)!))
        .sort((a, b) => {
          if (!f.standard) return crewsAt(f, b) - crewsAt(f, a);
          const sa = openSites.find((entry) => entry.hex === a)!;
          const sb = openSites.find((entry) => entry.hex === b)!;
          return lairDropScore(f.me, sb) - lairDropScore(f.me, sa) || crewsAt(f, b) - crewsAt(f, a);
        });
      const hex = candidates[0];
      if (hex !== undefined) return { type: 'ep.dropCrew', ship: info.id, hex };
    }
    const need = crewNeedCount(ep, f.me);
    if (need === 0) return null;
    const { guard } = f;
    // 2. 在 harbour 載 crew（僅當巢穴開放時，或由 spices 處理）；或免費回收已攻下巢穴上己方的閒置 crew（standard）。
    for (const info of movableFirst(hints.ships)) {
      const ship = ep.ships.find((entry) => entry.id === info.id);
      if (!ship || !hasRoom(ship.cargo, 'crew') || yieldsToImmediateLoad(f, ship)) continue;
      if (open.length > 0 && !info.done && info.movesLeft > 0) {
        const harbor = ep.harbors.find(
          (entry) => info.harbors.includes(entry.vertex) && entry.cargo.includes('crew') && guard.canLoad(info.id, entry.vertex, 'crew'),
        );
        if (harbor) return { type: 'ep.load', ship: info.id, harbor: harbor.vertex, piece: 'crew' };
      }
      if (f.standard && info.pickCrew.length > 0 && !keepsLastFishHold(ep, f.me, ship, info)) {
        return { type: 'ep.pickCrew', ship: info.id, hex: info.pickCrew[0]! };
      }
    }
    return null;
  },
};

function crewsAt(f: Fleet, hex: number): number {
  const site = f.g.ep.sites.find((entry) => entry.hex === hex);
  return site?.kind === 'lair' ? site.crews.length : 0;
}
