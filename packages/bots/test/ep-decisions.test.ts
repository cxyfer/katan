/**
 * Land Ho! 的固定狀態決策（E&P 計畫 §4.3、§4.6、§4.7）：harbour 與 settler 的優先序、供應感知的 settler 守衛、
 * `endWindow` 跳過 Movement、金幣報價的拒絕、`extraMove` 的條件（standard、差 1 步、有羊毛）與 easy 的差異。
 */

import { describe, expect, it } from 'vitest';
import { EP_COSTS, getTopology, seededRng, type GameState, type Offer } from '@katan/rules';
import { turnContext } from '../src/heuristic.ts';
import { epGeometry, fogAtEnds, foundVertices } from '../src/modules/explorersPirates/geometry.ts';
import { fleetOf, voyagesOf } from '../src/modules/explorersPirates/movement.ts';
import { reachableEdges, routeWorld } from '../src/modules/explorersPirates/route.ts';
import { settlerWanted } from '../src/modules/explorersPirates/plans.ts';
import { explorersPiratesTrade } from '../src/modules/explorersPirates/trade.ts';
import { epHints, epView } from '../src/modules/explorersPirates/view.ts';
import { createBotPolicy } from '../src/policy.ts';
import type { BotCommand, BotLevel } from '../src/types.ts';
import { accept, enterMovement, slotOf, toAction } from './ep-fixtures.ts';
import { viewFor } from './harness.ts';

const PROFILE = 'ep-land-ho-2025';
const NONE = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };

function setup(): { state: GameState; me: string } {
  const { state, me } = toAction(PROFILE, 3, 1);
  const player = state.players.find((entry) => entry.id === me)!;
  player.resources = { ...NONE };
  slotOf(state).gold[me] = 0;
  return { state, me };
}

const hand = (state: GameState, me: string, resources: Partial<typeof NONE>): void => {
  state.players.find((entry) => entry.id === me)!.resources = { ...NONE, ...resources };
};

function decide(state: GameState, me: string, level: BotLevel = 'standard'): BotCommand | null {
  return createBotPolicy(level).decide(viewFor(state, me), { selfId: me, level, seed: 1, offerPhases: {} });
}

/** 在自己的行動視窗放一座沿海的聚落（可升級為 harbour）。 */
function addCoastalSettlement(state: GameState, me: string): number {
  const topo = getTopology(state.board.layout.topologyId);
  const g = epGeometry(viewFor(state, me), epView(viewFor(state, me)))!;
  const vertex = topo.vertices.findIndex((info, index) => !state.board.buildings[index]
    && info.hexes.some((hex) => state.board.layout.terrain[hex] === 'sea' && !g.fog.has(hex))
    && info.hexes.some((hex) => g.ep.startIsland.includes(hex))
    && info.edges.every((edge) => topo.edges[edge]!.vertices.every((end) => !state.board.buildings[end])));
  state.board.buildings[vertex] = { player: me, city: false };
  return vertex;
}

describe('Action sub-phase', () => {
  it('upgrades a harbour before founding a settler, and a settler before a ship', () => {
    const { state, me } = setup();
    const vertex = addCoastalSettlement(state, me);
    expect(vertex).toBeGreaterThanOrEqual(0);
    // 穀 3、礦 2、磚木羊各 1：harbour 付得起，settler 也付得起；沒有合法的 base 聚落。
    hand(state, me, { grain: 3, ore: 2, brick: 1, lumber: 1, wool: 1 });
    const view = viewFor(state, me);
    expect(view.hints!.legalSettlements).toEqual([]);
    expect(decide(state, me)).toEqual({ type: 'ep.buildHarbor', vertex });
    // 沒有礦：harbour 付不起，換 settler（放在空的 harbour，船上已有 settler）。
    hand(state, me, { grain: 1, brick: 1, lumber: 1, wool: 1 });
    const settler = decide(state, me);
    expect(settler).toMatchObject({ type: 'ep.buildSettler' });
    // 只剩木與羊：造船（只有一艘，目標 2 艘）。
    hand(state, me, { lumber: 1, wool: 1 });
    expect(decide(state, me)).toMatchObject({ type: 'ep.buildShip' });
  });

  it('does not build a settler without room in the supply', () => {
    const { state, me } = setup();
    hand(state, me, { grain: 1, brick: 1, lumber: 1, wool: 1 });
    const view = viewFor(state, me);
    const ep = epView(view)!;
    const g = epGeometry(view, ep)!;
    expect(settlerWanted(g, me)).toBe(true);
    // 供應只剩 1 座 plain，而船上已有 1 個 settler：再造一個沒有位置定居。
    const crowded = JSON.parse(JSON.stringify(ep)) as typeof ep;
    crowded.players[me]!.supply.settlements = 1;
    expect(settlerWanted(epGeometry(view, crowded)!, me)).toBe(false);
    crowded.players[me]!.supply.settlements = 2;
    expect(settlerWanted(epGeometry(view, crowded)!, me)).toBe(true);
    // 兩個 settler 都在場：`settlersLeft` 為 0，策略不會再造。
    slotOf(state).harbors.find((harbor) => harbor.player === me)!.cargo = ['settler'];
    expect(epHints(viewFor(state, me).hints)!.settlersLeft).toBe(0);
    expect(decide(state, me)).not.toMatchObject({ type: 'ep.buildSettler' });
  });

  it('skips the Movement phase when no ship has anything to do, and enters it otherwise', () => {
    const { state, me } = setup();
    // 有帶 settler 的船與霧格：進入 Movement。
    expect(decide(state, me)).toEqual({ type: 'ep.startMovement' });
    // 霧格都揭露完、船上沒有 settler：沒有航程，直接結束回合。
    const slot = slotOf(state);
    slot.fog = [];
    for (const ship of slot.ships) ship.cargo = [];
    expect(decide(state, me)).toEqual({ type: 'turn.end' });
  });

  it('never sends Action-only commands in Movement', () => {
    const { state, me } = setup();
    hand(state, me, { grain: 3, ore: 3, brick: 2, lumber: 2, wool: 2 });
    enterMovement(state, null);
    for (const level of ['standard', 'easy'] as const) {
      const command = decide(state, me, level);
      expect(['ep.moveShip', 'ep.found', 'ep.extraMove', 'ep.load', 'ep.unload', 'ep.swap', 'turn.end']).toContain(command?.type);
    }
  });
});

describe('gold trades (rule 9)', () => {
  function offerState(): { state: GameState; actor: string; other: string } {
    const { state, me: actor } = setup();
    const other = state.players.find((player) => player.id !== actor)!.id;
    slotOf(state).gold[other] = 2;
    const offer: Offer = {
      id: 'o1', revision: 1, from: actor, to: 'all', give: { ore: 2, grain: 2 }, want: {}, windowId: state.windowId,
      giveGoods: {}, wantGoods: { gold: 2 }, status: 'open', responses: {}, agreedWith: null, createdSeq: state.seq,
    };
    state.offers.push(offer);
    state.players.find((player) => player.id === actor)!.resources = { ...NONE, ore: 3 };
    return { state, actor, other };
  }

  it('refuses an offer that would drop its gold below 1', () => {
    const { state, other } = offerState();
    expect(decide(state, other)).toEqual({ type: 'trade.respond', offerId: 'o1', response: 'declined' });
    expect(decide(state, other, 'easy')).toEqual({ type: 'trade.respond', offerId: 'o1', response: 'declined' });
  });

  it('accepts the same generous offer when it keeps 1 gold', () => {
    const { state, other } = offerState();
    state.offers[0]!.wantGoods = { gold: 1 };
    expect(decide(state, other)).toEqual({ type: 'trade.respond', offerId: 'o1', response: 'consented' });
  });

  it('values gold at 0.4 per coin received and 0.5 per coin paid, and knows no other good', () => {
    const { state, me } = setup();
    slotOf(state).gold[me] = 3;
    const turn = turnContext(viewFor(state, me), { selfId: me, level: 'standard', seed: 1, offerPhases: {} }, 'standard');
    const trade = explorersPiratesTrade;
    expect(trade.goods!(turn.view, me)).toEqual({ gold: 3 });
    expect(trade.goodValue!(turn, 'gold', 2, 'receive')).toBeCloseTo(0.8);
    expect(trade.goodValue!(turn, 'gold', 2, 'pay')).toBeCloseTo(1);
    expect(trade.goodValue!(turn, 'gold', 3, 'pay')).toBeNull();
    expect(trade.goodValue!(turn, 'fish', 1, 'receive')).toBeUndefined();
  });
});

describe('extra move', () => {
  const bestOf = (state: GameState, me: string) => {
    const view = viewFor(state, me);
    const turn = turnContext(view, { selfId: me, level: 'standard', seed: 1, offerPhases: {} }, 'standard');
    const ep = epView(view)!;
    const ship = ep.ships.find((entry) => entry.player === me)!;
    const g = epGeometry(view, ep)!;
    return { ship, g, voyages: voyagesOf(fleetOf(turn, g), ship, 4, false) };
  };

  /**
   * 沒有霧格、船上有 settler：只剩定居航程。把船移到眼前沒有可定居路口、最佳航程要走 3 步的海路邊，
   * 再讓這回合剩下 2 MP（差 1 步）。
   */
  function oneStepShort(): { state: GameState; me: string } {
    const { state, me } = setup();
    enterMovement(state, null);
    const slot = slotOf(state);
    slot.fog = [];
    const ship = slot.ships.find((entry) => entry.player === me)!;
    const topo = getTopology(state.board.layout.topologyId);
    for (let edge = 0; edge < topo.edges.length; edge++) {
      ship.edge = edge;
      const { voyages, g } = bestOf(state, me);
      if (foundVertices(g, edge, me).length > 0 || voyages[0]?.path.length !== 3) continue;
      slot.turn.ships[ship.id] = { used: 2, extra: false, done: false, tribute: false, chased: false };
      return { state, me };
    }
    throw new Error('no edge with a 3-step settling voyage');
  }

  it('buys it only as standard, with wool, when 1 step short', () => {
    const { state, me } = oneStepShort();
    hand(state, me, { wool: 3 });
    const ship = slotOf(state).ships.find((entry) => entry.player === me)!;
    expect(decide(state, me)).toEqual({ type: 'ep.extraMove', ship: ship.id });
    // easy 不買 extra move。
    expect(decide(state, me, 'easy')).toMatchObject({ type: 'ep.moveShip' });
    // 沒有羊毛：照常走一步。
    hand(state, me, {});
    expect(decide(state, me)).toMatchObject({ type: 'ep.moveShip' });
    // 已經買過：不重複買。
    slotOf(state).turn.ships[ship.id]!.extra = true;
    hand(state, me, { wool: 3 });
    expect(decide(state, me)).not.toMatchObject({ type: 'ep.extraMove' });
  });
});

describe('harbour staging (ep.unload / ep.swap) and anti-loop guard', () => {
  const rng = () => seededRng(7);

  it('unloads a settler to free capacity for immediate loadFish, and never loads it back in the same phase', () => {
    const { state, me } = toAction('ep-fish-2025', 3, 1);
    const slot = slotOf(state);
    enterMovement(state, null);
    slot.turn.fishRolled = true;
    const harbor = slot.harbors.find((entry) => entry.player === me)!;
    harbor.cargo = [];
    const ship = slot.ships.find((entry) => entry.player === me)!;
    const topo = getTopology(state.board.layout.topologyId);
    const edge = topo.vertices[harbor.vertex]!.edges.find((e) =>
      topo.edges[e]!.vertices.some((v) => topo.vertices[v]!.hexes.some((h) => state.board.layout.terrain[h] === 'sea')),
    )!;
    ship.edge = edge;
    ship.cargo = ['settler'];
    // 在該船端點旁放一個有魚的淺灘，使其只要空出船艙即可立刻裝魚。
    const fishHex = topo.edges[edge]!.vertices.flatMap((v) => topo.vertices[v]!.hexes).find((h) => state.board.layout.terrain[h] === 'sea')!;
    slot.sites.push({ hex: fishHex, kind: 'shoal', fish: true } as never);
    const first = decide(state, me);
    expect(first).toEqual({ type: 'ep.unload', ship: ship.id, harbor: harbor.vertex, piece: 'settler' });
    const afterUnload = accept(state, me, first!, rng());
    // 下一動必須直接裝魚；就算把魚拿走，同階段防來回守門也不能再把 settler 裝回同一艘船。
    const withEvent = {
      ...viewFor(afterUnload, me),
      events: [{ seq: afterUnload.seq, type: 'ep.movementStarted', params: { playerId: me } }, { seq: afterUnload.seq + 1, type: 'ep.unloaded', params: { playerId: me, ship: ship.id, harbor: harbor.vertex, piece: 'settler' } }],
    };
    const next = createBotPolicy('standard').decide(withEvent, { selfId: me, level: 'standard', seed: 1, offerPhases: {} });
    expect(next).toEqual({ type: 'ep.loadFish', ship: ship.id, hex: fishHex });
    // 把魚移除，驗證同一 Movement 階段不會把剛卸下的 settler 裝回同一艘船。
    slotOf(afterUnload).sites = slotOf(afterUnload).sites.filter((s) => s.hex !== fishHex);
    const blockedView = {
      ...viewFor(afterUnload, me),
      events: withEvent.events,
    };
    const afterBlocked = createBotPolicy('standard').decide(blockedView, { selfId: me, level: 'standard', seed: 1, offerPhases: {} });
    expect(afterBlocked).not.toEqual({ type: 'ep.load', ship: ship.id, harbor: harbor.vertex, piece: 'settler' });
  });

  it('swaps settler for crew at own harbour when next to an open lair, and never swaps back in the same phase', () => {
    const { state, me } = toAction('ep-pirate-lairs-2025', 3, 1);
    const slot = slotOf(state);
    enterMovement(state, null);
    const harbor = slot.harbors.find((entry) => entry.player === me)!;
    harbor.cargo = ['crew'];
    const ship = slot.ships.find((entry) => entry.player === me)!;
    const topo = getTopology(state.board.layout.topologyId);
    const edge = topo.vertices[harbor.vertex]!.edges.find((e) => !slot.ships.some((other) => other.id !== ship.id && other.edge === e))!;
    ship.edge = edge;
    ship.cargo = ['settler'];
    const lairHex = topo.edges[edge]!.vertices.flatMap((v) => topo.vertices[v]!.hexes)[0]!;
    slot.sites.push({ hex: lairHex, kind: 'lair', crews: [], captured: false });
    const swap = decide(state, me);
    expect(swap).toEqual({ type: 'ep.swap', ship: ship.id, harbor: harbor.vertex });
    const afterSwap = accept(state, me, swap!, rng());
    // 交換後應立刻降落 crew；即使沒有巢穴，同階段內也不能再次交換回來。
    expect(decide(afterSwap, me)).toEqual({ type: 'ep.dropCrew', ship: ship.id, hex: lairHex });
    slotOf(afterSwap).sites = [];
    const noLoopView = {
      ...viewFor(afterSwap, me),
      events: [{ seq: afterSwap.seq, type: 'ep.movementStarted', params: { playerId: me } }, { seq: afterSwap.seq + 1, type: 'ep.swapped', params: { playerId: me, ship: ship.id, harbor: harbor.vertex } }],
    };
    expect(createBotPolicy('standard').decide(noLoopView, { selfId: me, level: 'standard', seed: 1, offerPhases: {} })?.type).not.toBe('ep.swap');
  });

  it('unloads settler from a done ship so a movable ship at the harbour can load it, without unloading back', () => {
    const { state, me } = setup();
    const slot = slotOf(state);
    enterMovement(state, null);
    const harbor = slot.harbors.find((entry) => entry.player === me)!;
    harbor.cargo = [];
    const shipA = slot.ships.find((entry) => entry.player === me)!;
    const topo = getTopology(state.board.layout.topologyId);
    const edges = topo.vertices[harbor.vertex]!.edges.filter((e) => topo.edges[e]!.hexes.some((h) => state.board.layout.terrain[h] === 'sea'));
    shipA.edge = edges[0]!;
    shipA.cargo = ['settler'];
    slot.turn.ships[shipA.id] = { used: 4, extra: false, done: true, tribute: false, chased: false };
    const shipB = { id: `s${slot.nextShip++}`, player: me, edge: edges[1] ?? edges[0]!, cargo: [] as string[] };
    slot.ships.push(shipB);
    const unload = decide(state, me);
    expect(unload).toEqual({ type: 'ep.unload', ship: shipA.id, harbor: harbor.vertex, piece: 'settler' });
    const afterUnload = accept(state, me, unload!, rng());
    // 第二艘可移動的船裝上剛卸下的 settler；之後同一階段不得再卸回港口。
    const afterUnloadView = {
      ...viewFor(afterUnload, me),
      events: [{ seq: afterUnload.seq, type: 'ep.movementStarted', params: { playerId: me } }, { seq: afterUnload.seq + 1, type: 'ep.unloaded', params: { playerId: me, ship: shipA.id, harbor: harbor.vertex, piece: 'settler' } }],
    };
    const loadB = createBotPolicy('standard').decide(afterUnloadView, { selfId: me, level: 'standard', seed: 1, offerPhases: {} });
    expect(loadB).toEqual({ type: 'ep.load', ship: shipB.id, harbor: harbor.vertex, piece: 'settler' });
    const afterLoad = accept(afterUnload, me, loadB!, rng());
    // 讓 shipB 完成移動並加入第三艘可移動空船 shipC：若無 ep.loaded 守門，shipB 會立刻卸貨給 shipC；有守門則不得再卸回。
    slotOf(afterLoad).turn.ships[shipB.id] = { used: 4, extra: false, done: true, tribute: false, chased: false };
    const shipC = { id: `s${slotOf(afterLoad).nextShip++}`, player: me, edge: edges[1] ?? edges[0]!, cargo: [] as string[] };
    slotOf(afterLoad).ships.push(shipC);
    const withoutGuardView = {
      ...viewFor(afterLoad, me),
      events: afterUnloadView.events,
    };
    expect(createBotPolicy('standard').decide(withoutGuardView, { selfId: me, level: 'standard', seed: 1, offerPhases: {} })).toEqual({
      type: 'ep.unload', ship: shipB.id, harbor: harbor.vertex, piece: 'settler',
    });
    const afterLoadView = {
      ...viewFor(afterLoad, me),
      events: [...afterUnloadView.events, { seq: afterLoad.seq, type: 'ep.loaded', params: { playerId: me, ship: shipB.id, harbor: harbor.vertex, piece: 'settler' } }],
    };
    const next = createBotPolicy('standard').decide(afterLoadView, { selfId: me, level: 'standard', seed: 1, offerPhases: {} });
    expect(next?.type).not.toBe('ep.unload');
    expect(next?.type).not.toBe('ep.swap');
  });

  it('enters Movement from Action when harbour staging is the only available work', () => {
    const { state, me } = toAction('ep-fish-2025', 3, 1);
    state.players.find((entry) => entry.id === me)!.resources = { ...NONE };
    const slot = slotOf(state);
    slot.gold[me] = 0;
    slot.fog = [];
    const harbor = slot.harbors.find((entry) => entry.player === me)!;
    harbor.cargo = [];
    const ship = slot.ships.find((entry) => entry.player === me)!;
    const topo = getTopology(state.board.layout.topologyId);
    const edge = topo.vertices[harbor.vertex]!.edges.find((e) =>
      topo.edges[e]!.vertices.some((v) => topo.vertices[v]!.hexes.some((h) => state.board.layout.terrain[h] === 'sea')),
    )!;
    ship.edge = edge;
    ship.cargo = ['settler'];
    // 用完剩餘 plain 聚落配額，讓該 settler 沒有可定居處，Movement 的唯一工作只剩港口卸貨裝魚。
    for (let v = 0; v < topo.vertices.length && epView(viewFor(state, me))!.players[me]!.supply.settlements > 0; v++) {
      if (!state.board.buildings[v]) state.board.buildings[v] = { player: me, city: false };
    }
    const fishHex = topo.edges[edge]!.vertices.flatMap((v) => topo.vertices[v]!.hexes).find((h) => state.board.layout.terrain[h] === 'sea')!;
    slot.sites = [{ hex: fishHex, kind: 'shoal', fish: true } as never];
    const startMove = decide(state, me);
    expect(startMove).toEqual({ type: 'ep.startMovement' });
    const inMove = accept(state, me, startMove!, rng());
    const afterRoll = accept(inMove, me, { type: 'ep.fishRoll' }, rng());
    const unload = decide(afterRoll, me);
    expect(unload).toEqual({ type: 'ep.unload', ship: ship.id, harbor: harbor.vertex, piece: 'settler' });
    const unloaded = accept(afterRoll, me, unload!, rng());
    expect(decide(unloaded, me)).toEqual({ type: 'ep.loadFish', ship: ship.id, hex: fishHex });
  });

  it('does not plan a fetch voyage back to a harbour blocked by the same-phase cargo guard', () => {
    const { state, me } = setup();
    const slot = slotOf(state);
    enterMovement(state, null);
    slot.fog = [];
    const harbor = slot.harbors.find((entry) => entry.player === me)!;
    harbor.cargo = ['settler'];
    const ship = slot.ships.find((entry) => entry.player === me)!;
    ship.cargo = [];
    const topo = getTopology(state.board.layout.topologyId);
    const harborEdge = topo.vertices[harbor.vertex]!.edges.find((e) => topo.edges[e]!.hexes.some((h) => state.board.layout.terrain[h] === 'sea'))!;
    ship.edge = harborEdge;
    expect(decide(state, me)).toEqual({ type: 'ep.load', ship: ship.id, harbor: harbor.vertex, piece: 'settler' });

    const guardedView = {
      ...viewFor(state, me),
      events: [
        { seq: state.seq, type: 'ep.movementStarted', params: { playerId: me } },
        { seq: state.seq + 1, type: 'ep.unloaded', params: { playerId: me, ship: ship.id, harbor: harbor.vertex, piece: 'settler' } },
      ],
    };
    const turn = turnContext(guardedView, { selfId: me, level: 'standard', seed: 1, offerPhases: {} }, 'standard');
    const ep = epView(guardedView)!;
    const fleet = fleetOf(turn, epGeometry(guardedView, ep)!);
    const harborEdges = new Set(topo.vertices[harbor.vertex]!.edges);
    expect(voyagesOf(fleet, ep.ships.find((s) => s.id === ship.id)!, 4, false).some((v) => v.kind === 'fetch' && harborEdges.has(v.edge))).toBe(false);
    expect(createBotPolicy('standard').decide(guardedView, { selfId: me, level: 'standard', seed: 1, offerPhases: {} })).toEqual({ type: 'turn.end' });
  });

  it('transfers the last settler to a reachable empty ship even when settlerWanted is false', () => {
    const { state, me } = setup();
    const slot = slotOf(state);
    enterMovement(state, null);
    slot.fog = [];
    const harbor = slot.harbors.find((entry) => entry.player === me)!;
    harbor.cargo = [];
    const shipA = slot.ships.find((entry) => entry.player === me)!;
    const topo = getTopology(state.board.layout.topologyId);
    const harborEdge = topo.vertices[harbor.vertex]!.edges.find((e) => topo.edges[e]!.hexes.some((h) => state.board.layout.terrain[h] === 'sea'))!;
    shipA.edge = harborEdge;
    shipA.cargo = ['settler'];
    slot.turn.ships[shipA.id] = { used: 4, extra: false, done: true, tribute: false, chased: false };
    // 只在起始島內陸格佔滿聚落配額到剩 1 座，保留外海定居點供現有 settler 使用，此時 settlerWanted 為 false。
    const gStart = epGeometry(viewFor(state, me), epView(viewFor(state, me))!)!;
    for (let v = 0; v < topo.vertices.length && epView(viewFor(state, me))!.players[me]!.supply.settlements > 1; v++) {
      if (!state.board.buildings[v] && topo.vertices[v]!.hexes.every((h) => gStart.ep.startIsland.includes(h))) {
        state.board.buildings[v] = { player: me, city: false };
      }
    }
    const harborEdgeSet = new Set(topo.vertices[harbor.vertex]!.edges);
    const remoteEdge = topo.edges.findIndex((info, edge) =>
      !harborEdgeSet.has(edge)
      && info.vertices.some((v) => topo.edges[harborEdge]!.vertices.includes(v))
      && info.hexes.some((h) => state.board.layout.terrain[h] === 'sea')
      && info.hexes.some((h) => state.board.layout.terrain[h] !== 'sea' || info.hexes.every((hh) => state.board.layout.terrain[hh] === 'sea')),
    );
    const seaNeighbor = topo.edges[harborEdge]!.vertices.flatMap((v) => topo.vertices[v]!.edges).find(
      (e) => !harborEdgeSet.has(e) && topo.edges[e]!.hexes.some((h) => state.board.layout.terrain[h] === 'sea'),
    )!;
    const shipB = { id: `s${slot.nextShip++}`, player: me, edge: seaNeighbor >= 0 ? seaNeighbor : remoteEdge, cargo: [] as string[] };
    slot.ships.push(shipB);
    const view = viewFor(state, me);
    expect(epView(view)!.players[me]!.supply.settlements).toBe(1);
    expect(settlerWanted(epGeometry(view, epView(view)!)!, me)).toBe(false);
    expect(decide(state, me)).toEqual({ type: 'ep.unload', ship: shipA.id, harbor: harbor.vertex, piece: 'settler' });
    // 同階段若 shipB 已卸載／交換過該港口，遠端分支的 guard.canLoad 也必須阻擋 shipA 再卸貨給它。
    const guardedView = {
      ...view,
      events: [
        { seq: state.seq, type: 'ep.movementStarted', params: { playerId: me } },
        { seq: state.seq + 1, type: 'ep.unloaded', params: { playerId: me, ship: shipB.id, harbor: harbor.vertex, piece: 'settler' } },
      ],
    };
    expect(createBotPolicy('standard').decide(guardedView, { selfId: me, level: 'standard', seed: 1, offerPhases: {} })?.type).not.toBe('ep.unload');
  });

  it('does not unload for a remote ship whose harbour arrival triggers fog exploration', () => {
    const { state, me } = setup();
    const slot = slotOf(state);
    enterMovement(state, null);
    slot.fog = [];
    const harbor = slot.harbors.find((entry) => entry.player === me)!;
    harbor.cargo = [];
    const shipA = slot.ships.find((entry) => entry.player === me)!;
    const topo = getTopology(state.board.layout.topologyId);
    const harborSeaEdges = topo.vertices[harbor.vertex]!.edges.filter((e) => topo.edges[e]!.hexes.some((h) => state.board.layout.terrain[h] === 'sea'));
    // 挑一條兩側都能保持已探索海水的港口海邊 targetEdge，並以港口另一側第 3 格 hOther 為霧；outerV 的相鄰海邊 s 距其 1 步且不觸及 hOther。
    const targetEdge = harborSeaEdges[0]!;
    const hOther = topo.vertices[harbor.vertex]!.hexes.find((h) => !topo.edges[targetEdge]!.hexes.includes(h))!;
    shipA.edge = harborSeaEdges[1] ?? targetEdge;
    shipA.cargo = ['settler'];
    slot.turn.ships[shipA.id] = { used: 4, extra: false, done: true, tribute: false, chased: false };
    const harborEdgeSet = new Set(topo.vertices[harbor.vertex]!.edges);
    const outerV = topo.edges[targetEdge]!.vertices.find((v) => v !== harbor.vertex)!;
    const shipBEdge = topo.vertices[outerV]!.edges.find(
      (e) => !harborEdgeSet.has(e) && topo.edges[e]!.hexes.some((h) => state.board.layout.terrain[h] === 'sea'),
    )!;
    const shipB = { id: `s${slot.nextShip++}`, player: me, edge: shipBEdge, cargo: [] as string[] };
    slot.ships.push(shipB);
    // 先確認沒有霧時會正常卸貨給 shipB；再放上 hOther 霧格，確保 shipB 仍在 3 MP 內可達 targetEdge 且踏入時恰好觸發探索，此時不得卸貨。
    expect(decide(state, me)).toEqual({ type: 'ep.unload', ship: shipA.id, harbor: harbor.vertex, piece: 'settler' });
    slot.fog.push({ hex: hOther, region: 'far' });
    const afterView = viewFor(state, me);
    const gAfter = epGeometry(afterView, epView(afterView))!;
    const afterReached = reachableEdges(routeWorld(gAfter, shipB.id)!, shipB.edge, 3, false, 0);
    expect(afterReached.has(targetEdge) && fogAtEnds(gAfter, targetEdge).length > 0).toBe(true);
    expect(decide(state, me)?.type).not.toBe('ep.unload');
  });

  it('does not unload cargo to a receiver ship with movesLeft > 0 but no legal steps', () => {
    const { state, me } = setup();
    const rival = state.players.map((player) => player.id).find((id) => id !== me)!;
    const slot = slotOf(state);
    enterMovement(state, null);
    slot.fog = [];
    const harbor = slot.harbors.find((entry) => entry.player === me)!;
    harbor.cargo = [];
    const shipA = slot.ships.find((entry) => entry.player === me)!;
    const topo = getTopology(state.board.layout.topologyId);
    const harborSeaEdges = topo.vertices[harbor.vertex]!.edges.filter((e) => topo.edges[e]!.hexes.some((h) => state.board.layout.terrain[h] === 'sea'));
    shipA.edge = harborSeaEdges[0]!;
    shipA.cargo = ['settler'];
    slot.turn.ships[shipA.id] = { used: 4, extra: false, done: true, tribute: false, chased: false };
    const shipB = { id: `s${slot.nextShip++}`, player: me, edge: harborSeaEdges[1] ?? harborSeaEdges[0]!, cargo: [] as string[] };
    slot.ships.push(shipB);
    // 讓 shipB 只剩 1 MP，並將其所有相鄰海邊塞滿 2 艘其他船：rules 給 steps: []，但 HORIZON=12 仍可穿過滿邊找到外島定居點 (> 0.05)。
    const adjSeaEdges = new Set(
      topo.edges[shipB.edge]!.vertices.flatMap((v) => topo.vertices[v]!.edges).filter(
        (e) => e !== shipB.edge && topo.edges[e]!.hexes.some((h) => state.board.layout.terrain[h] === 'sea'),
      ),
    );
    for (const edge of adjSeaEdges) {
      while (slot.ships.filter((entry) => entry.id !== shipB.id && entry.edge === edge).length < 2) {
        slot.ships.push({ id: `s${slot.nextShip++}`, player: rival, edge, cargo: [] });
      }
    }
    slot.turn.ships[shipB.id] = { used: 3, extra: false, done: false, tribute: false, chased: false };
    const view = viewFor(state, me);
    const pinnedHint = epHints(view.hints)!.ships.find((entry) => entry.id === shipB.id)!;
    expect(pinnedHint.done).toBe(false);
    expect(pinnedHint.movesLeft).toBe(1);
    expect(pinnedHint.steps).toEqual([]);
    const ep = epView(view)!;
    const fleet = fleetOf(turnContext(view, { selfId: me, level: 'standard', seed: 1, offerPhases: {} }, 'standard'), epGeometry(view, ep)!);
    const shipBWithSettler = { ...ep.ships.find((entry) => entry.id === shipB.id)!, cargo: ['settler' as const] };
    expect(voyagesOf(fleet, shipBWithSettler, 1, false).some((v) => v.kind === 'found' && v.score > 0.05)).toBe(true);
    expect(decide(state, me)?.type).not.toBe('ep.unload');
  });
});

describe('proactive gold domestic offers (standard only)', () => {
  it('offers 2 gold for 1 missing resource of an immediate harbour plan when bank gold-buys are exhausted', () => {
    const { state, me } = setup();
    addCoastalSettlement(state, me);
    hand(state, me, { grain: 2, ore: 1 });
    slotOf(state).gold[me] = 3;
    slotOf(state).turn.windowId = state.windowId;
    slotOf(state).turn.goldBuys = 2;
    const command = decide(state, me);
    expect(command).toEqual({ type: 'trade.offer', to: 'all', give: {}, want: { ore: 1 }, giveGoods: { gold: 2 } });
    // 不重複在同視窗洗頻發出第二筆金幣報價，且即使手上有餘牌也不會落回通用報價器再次索取 ore；easy 也不會主動開價。
    const onceMore = {
      ...state,
      offers: [
        ...state.offers,
        {
          id: 'o-gold', revision: 1, from: me, to: 'all' as const, give: {}, want: { ore: 1 }, giveGoods: { gold: 2 },
          windowId: state.windowId, status: 'withdrawn' as const, responses: {}, agreedWith: null, createdSeq: state.seq,
        },
      ],
    };
    expect(decide(state, me, 'easy')?.type).not.toBe('trade.offer');
    hand(onceMore, me, { grain: 2, ore: 1, brick: 1 });
    expect(decide(onceMore, me)?.type).not.toBe('trade.offer');
    // 即使同一視窗金幣已花到只剩 1 枚，仍不可落回通用報價器再次索取同一張資源。
    slotOf(onceMore).gold[me] = 1;
    expect(decide(onceMore, me)?.type).not.toBe('trade.offer');
  });

  it('offers 1 gold when holding 2 coins in a pirate scenario (keeping 1 for tribute), and nothing with 1 coin', () => {
    const { state, me } = toAction('ep-pirate-lairs-2025', 3, 1);
    addCoastalSettlement(state, me);
    hand(state, me, { grain: 2, ore: 1 });
    slotOf(state).gold[me] = 2;
    expect(decide(state, me)).toEqual({ type: 'trade.offer', to: 'all', give: {}, want: { ore: 1 }, giveGoods: { gold: 1 } });
    // 只剩 1 枚過路費金幣時絕不開出金幣報價。
    slotOf(state).gold[me] = 1;
    expect(decide(state, me)?.type).not.toBe('trade.offer');
  });

  it('does not propose gold offers for non-immediate plans', () => {
    const { state, me } = setup();
    // 沒有可升級的沿海聚落時，主要計畫為非立即的 settler（缺 1 張），不主動開金幣報價。
    hand(state, me, { grain: 1, brick: 1, lumber: 1 });
    slotOf(state).gold[me] = 5;
    slotOf(state).turn.windowId = state.windowId;
    slotOf(state).turn.goldBuys = 2;
    const view = viewFor(state, me);
    expect(epHints(view.hints)!.goldBuysLeft).toBe(0);
    const turn = turnContext(view, { selfId: me, level: 'standard', seed: 1, offerPhases: {} }, 'standard');
    const nonImmediatePlan = {
      kind: 'explorersPirates.settler' as const,
      vertex: null,
      roads: [],
      ships: [],
      cost: EP_COSTS.settler,
      nextCost: EP_COSTS.settler,
      value: 1.4,
      eta: 1,
      score: 0.7,
    };
    expect(explorersPiratesTrade.proposeOffer!(turn, nonImmediatePlan)).toBeUndefined();
    expect(decide(state, me)?.type).not.toBe('trade.offer');
  });
});
