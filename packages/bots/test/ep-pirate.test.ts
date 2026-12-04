/**
 * Pirate Lairs 的固定狀態決策（E&P 計畫 §4.3、§4.4、§6.4 I9；E3）：海盜 frame 的 place／rob、開局三步，以及造 crew 的 `remove` 規則。
 * 每個決策都以規則引擎的 `applyCommand` 驗證被接受；fallback、standard、easy 三種座位各跑一次。
 *
 * 涵蓋 profile：'ep-pirate-lairs-2025'。
 */

import { describe, expect, it } from 'vitest';
import { EP_PIRATE_FRAME, getTopology, seededRng, type GameState } from '@katan/rules';
import { fallbackPolicy } from '../src/fallback.ts';
import { turnContext } from '../src/heuristic.ts';
import { epGeometry } from '../src/modules/explorersPirates/geometry.ts';
import { crewBuild, lairsMission } from '../src/modules/explorersPirates/missions/lairs.ts';
import { chaseReady, fleetOf, hasWork } from '../src/modules/explorersPirates/movement.ts';
import { pirateHexScore } from '../src/modules/explorersPirates/pirate.ts';
import { epHints, epView } from '../src/modules/explorersPirates/view.ts';
import { createBotPolicy } from '../src/policy.ts';
import type { BotCommand, BotLevel } from '../src/types.ts';
import { accept, ctxFor, enterMovement, hintsOf, newEpGame, slotOf, toAction } from './ep-fixtures.ts';
import { cloneState, viewFor } from './harness.ts';

const PROFILE = 'ep-pirate-lairs-2025';
const LEVELS = ['fallback', 'standard', 'easy'] as const;
const rng = () => seededRng(7);

function decide(state: GameState, id: string, who: (typeof LEVELS)[number]): BotCommand | null {
  const view = viewFor(state, id);
  if (who === 'fallback') return fallbackPolicy.decide(view, ctxFor(id));
  const ctx = { ...ctxFor(id), level: who as BotLevel };
  return createBotPolicy(who).decide(view, ctx) ?? fallbackPolicy.decide(view, ctx);
}

describe('pirate frames', () => {
  const base = toAction(PROFILE, 3, 1);
  const me = base.me;
  const others = base.state.players.map((player) => player.id).filter((id) => id !== me);
  const frame = (data: Record<string, unknown>): GameState => {
    const state = cloneState(base.state);
    state.pending = { kind: EP_PIRATE_FRAME, module: 'explorersPirates', responders: [me], data } as never;
    return state;
  };
  const targets = (state: GameState): number[] => hintsOf(viewFor(state, me)).pirateTargets;

  it('places the pirate for a seven on the hex that scores best (a rival ship on its edge)', () => {
    const state = frame({ stage: 'place', cause: 'seven' });
    const view = viewFor(state, me);
    const g = epGeometry(view, epView(view))!;
    // 把對手的船挪到某個目標格的邊上，讓那一格明顯最佳。
    const hex = targets(state).at(-1)!;
    const edge = g.topo.edges.findIndex((info, index) => info.hexes.includes(hex) && !g.ep.ships.some((ship) => ship.edge === index));
    const rival = slotOf(state).ships.find((ship) => ship.player === others[0])!;
    rival.edge = edge;
    const scored = targets(state).map((item) => pirateHexScore(turnContext(viewFor(state, me), ctxFor(me), 'standard'), epGeometry(viewFor(state, me), epView(viewFor(state, me)))!, item));
    expect(Math.max(...scored)).toBeGreaterThan(0);
    for (const who of LEVELS) {
      const command = decide(state, me, who);
      expect(command?.type, who).toBe('ep.placePirate');
      if (who === 'standard') expect((command as { hex: number }).hex).toBe(targets(state)[scored.indexOf(Math.max(...scored))]);
      accept(state, me, command!, rng());
    }
  });

  it('places the chasing pirate away from the chased hex', () => {
    const first = targets(frame({ stage: 'place', cause: 'seven' }))[0]!;
    const state = frame({ stage: 'place', cause: 'chase', from: first });
    for (const who of LEVELS) {
      const command = decide(state, me, who) as { type: string; hex: number };
      expect(command.type, who).toBe('ep.placePirate');
      expect(command.hex, who).not.toBe(first);
      accept(state, me, command, rng());
    }
  });

  it('robs the richer of two candidates, and only for the first responder', () => {
    const state = frame({ stage: 'rob', cause: 'seven', candidates: others });
    const hand = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
    state.players.find((player) => player.id === others[0])!.resources = { ...hand, grain: 1 };
    state.players.find((player) => player.id === others[1])!.resources = { ...hand, grain: 4 };
    for (const who of LEVELS) {
      const command = decide(state, me, who);
      expect(command?.type, who).toBe('ep.robPlayer');
      if (who !== 'easy') expect((command as { victim: string }).victim, who).toBe(who === 'fallback' ? others[0] : others[1]);
      accept(state, me, command!, rng());
    }
    expect(decide(state, others[0]!, 'standard')).toBeNull();
  });
});

describe('variable setup', () => {
  it.each(['standard', 'easy'] as const)('is accepted for every step and seat (%s)', (level) => {
    const game = newEpGame(PROFILE, 4, 2);
    let state = game.state;
    const steps = new Set<string>();
    for (let guard = 0; state.turn.setup && guard < 60; guard++) {
      const id = state.players[state.turn.setup.order[state.turn.setup.index]!]!.id;
      const command = decide(state, id, level);
      expect(command?.type, `${level} ${id}`).toMatch(/^ep\.setup/);
      steps.add(command!.type);
      state = accept(state, id, command!, game.rng);
    }
    expect([...steps].sort()).toEqual(['ep.setupHarbor', 'ep.setupRoad', 'ep.setupSettlement', 'ep.setupShip']);
    expect(state.turn.setup).toBeFalsy();
  });
});

describe('crew building', () => {
  const NO_HAND = { lumber: 0, brick: 0, wool: 1, grain: 0, ore: 1 };
  const withLair = (): { state: GameState; me: string } => {
    const { state, me } = toAction(PROFILE, 3, 1);
    state.players.find((player) => player.id === me)!.resources = { ...NO_HAND };
    slotOf(state).sites.push({ hex: 0, kind: 'lair', crews: [], captured: false });
    return { state, me };
  };
  const build = (state: GameState, me: string, keep: boolean): BotCommand | null => {
    const view = viewFor(state, me);
    return crewBuild(epGeometry(view, epView(view))!, hintsOf(view), me, keep);
  };

  it('builds on a ship or harbour with room and never names a removal', () => {
    const { state, me } = withLair();
    const command = build(state, me, true);
    expect(command?.type).toBe('ep.buildCrew');
    expect(command).not.toHaveProperty('remove');
    for (const who of ['standard', 'easy'] as const) expect(decide(state, me, who)?.type, who).toBe('ep.buildCrew');
    accept(state, me, command!, rng());
  });

  it('removes a settler only when no slot is free anywhere and the settler is not wanted', () => {
    const { state, me } = withLair();
    // 船上已有 settler；harbour 也放滿 settler，沒有任何空位。
    for (const harbor of slotOf(state).harbors.filter((entry) => entry.player === me)) harbor.cargo = ['settler'];
    expect(build(state, me, true)).toBeNull();
    const command = build(state, me, false);
    expect(command).toMatchObject({ type: 'ep.buildCrew', remove: 'settler' });
    accept(state, me, command!, rng());
  });
});

describe('chase readiness', () => {
  it('enters Movement for a ship next to a rival pirate, and agrees with the rules chase hint', () => {
    const { state, me } = toAction(PROFILE, 3, 1);
    const rival = state.players.map((player) => player.id).find((id) => id !== me)!;
    const view = viewFor(state, me);
    const g = epGeometry(view, epView(view))!;
    const ship = slotOf(state).ships.find((entry) => entry.player === me)!;
    // 把對手的海盜放在我船端點碰到的海格上。
    const hex = g.topo.edges[ship.edge]!.vertices.flatMap((vertex) => g.topo.vertices[vertex]!.hexes).find((h) => view.board.terrain[h] === 'sea')!;
    slotOf(state).pirate = { hex, owner: rival };
    const action = viewFor(state, me);
    const turn = turnContext(action, ctxFor(me), 'standard');
    const fleet = fleetOf(turn, epGeometry(action, epView(action))!);
    const mine = epView(action)!.ships.find((entry) => entry.id === ship.id)!;
    expect(chaseReady(fleet, mine)).toBe(true);
    expect(hasWork(fleet, mine, 0, false)).toBe(true);
    // rules 在 Movement 中給出的 chase hint 必須一致。
    const moving = cloneState(state);
    enterMovement(moving, null);
    expect(epHints(viewFor(moving, me).hints)!.ships.find((info) => info.id === ship.id)!.chase).toBe(true);
    // 自己的海盜不追。
    slotOf(state).pirate = { hex, owner: me };
    const own = viewFor(state, me);
    expect(chaseReady(fleetOf(turnContext(own, ctxFor(me), 'standard'), epGeometry(own, epView(own))!), mine)).toBe(false);
  });
});

describe('pirate mission blocking and route scoring', () => {
  it('weights loaded mission ships higher than empty rival ships, and boosts zero-gold blocking', () => {
    const { state, me } = toAction(PROFILE, 3, 1);
    state.pending = { kind: EP_PIRATE_FRAME, module: 'explorersPirates', responders: [me], data: { stage: 'place', cause: 'seven' } } as never;
    const rival = state.players.map((player) => player.id).find((id) => id !== me)!;
    const view = viewFor(state, me);
    const g = epGeometry(view, epView(view))!;
    const targets = hintsOf(view).pirateTargets;
    const hex = targets[0]!;
    const edge = g.topo.edges.findIndex((info) => info.hexes.includes(hex));
    const slot = slotOf(state);
    // 把對手的船清空只留一艘放在目標格的邊上比較空船 vs 載貨任務船。
    slot.ships = slot.ships.filter((s) => s.player !== rival);
    const rivalShip = { id: 's-rival', player: rival, edge, cargo: [] as string[] };
    slot.ships.push(rivalShip);
    slot.gold[rival] = 2;
    const scoreOfHex = () => {
      const v = viewFor(state, me);
      return pirateHexScore(turnContext(v, ctxFor(me), 'standard'), epGeometry(v, epView(v))!, hex);
    };
    const emptyScore = scoreOfHex();
    rivalShip.cargo = ['settler'];
    const settlerScore = scoreOfHex();
    expect(settlerScore).toBeGreaterThan(emptyScore);
    slot.gold[rival] = 0;
    const stuckSettlerScore = scoreOfHex();
    expect(stuckSettlerScore).toBeGreaterThan(settlerScore);
  });

  it('weights sea hexes blocking rival spice routes higher than isolated sea hexes', () => {
    const { state, me } = toAction('ep-spices-2025', 3, 1);
    state.pending = { kind: EP_PIRATE_FRAME, module: 'explorersPirates', responders: [me], data: { stage: 'place', cause: 'seven' } } as never;
    const rival = state.players.map((player) => player.id).find((id) => id !== me)!;
    const slot = slotOf(state);
    slot.ships = [];
    const topo = getTopology(state.board.layout.topologyId);
    const targets = hintsOf(viewFor(state, me)).pirateTargets;
    const routeHex = targets.find((h) => !slot.sites.some((s) => s.hex === h))!;
    const farmHex = topo.vertices
      .filter((v) => v.hexes.includes(routeHex))
      .flatMap((v) => v.hexes)
      .find((h) => h !== routeHex && !slot.sites.some((s) => s.hex === h))!;
    const plainView = viewFor(state, me);
    const baseline = pirateHexScore(turnContext(plainView, ctxFor(me), 'standard'), epGeometry(plainView, epView(plainView))!, routeHex);
    (slot.sites as unknown[]).push({ hex: farmHex, kind: 'spice', ability: 'swift', bonus: null, crews: [], sacks: [rival] });
    const routeView = viewFor(state, me);
    const spiceRouteScore = pirateHexScore(turnContext(routeView, ctxFor(me), 'standard'), epGeometry(routeView, epView(routeView))!, routeHex);
    expect(spiceRouteScore).toBeGreaterThan(baseline);
  });
});

describe('hero crew optimization (lairs.ts)', () => {
  it('picks up an idle crew from a captured lair even when supply has crews left (standard only)', () => {
    const { state, me } = toAction(PROFILE, 3, 1);
    const slot = slotOf(state);
    enterMovement(state, null);
    const ship = slot.ships.find((entry) => entry.player === me)!;
    ship.cargo = [];
    const topo = getTopology(state.board.layout.topologyId);
    const hexes = topo.edges[ship.edge]!.vertices.flatMap((v) => topo.vertices[v]!.hexes);
    const capturedHex = hexes[0]!;
    const openHex = hexes.find((h) => h !== capturedHex) ?? capturedHex + 1;
    slot.sites.push({ hex: capturedHex, kind: 'lair', crews: [me], captured: true });
    slot.sites.push({ hex: openHex, kind: 'lair', crews: [], captured: false });
    // 供應尚餘 crew 時，standard 仍會免費回收已攻下巢穴上的己方 crew，easy 則否。
    const v = viewFor(state, me);
    expect(epView(v)!.players[me]!.supply.crews).toBeGreaterThan(0);
    expect(decide(state, me, 'standard')).toEqual({ type: 'ep.pickCrew', ship: ship.id, hex: capturedHex });
    expect(decide(state, me, 'easy')?.type).not.toBe('ep.pickCrew');
  });

  it('keeps crew when lair already has 1 own crew and a better target exists, but lands immediately as 3rd crew (hero tie-break)', () => {
    const { state, me } = toAction(PROFILE, 3, 1);
    const rival = state.players.map((player) => player.id).find((id) => id !== me)!;
    const slot = slotOf(state);
    enterMovement(state, null);
    const ship = slot.ships.find((entry) => entry.player === me)!;
    ship.cargo = ['crew'];
    const topo = getTopology(state.board.layout.topologyId);
    const adjHex = topo.edges[ship.edge]!.vertices.flatMap((v) => topo.vertices[v]!.hexes)[0]!;
    const otherHex = adjHex === 0 ? 1 : 0;
    // 1/3 且只有自己 1 人，另有未參與的巢穴 -> 保留 crew 不重覆下船。
    slot.sites.push({ hex: adjHex, kind: 'lair', crews: [me], captured: false });
    slot.sites.push({ hex: otherHex, kind: 'lair', crews: [], captured: false });
    const vKeep = viewFor(state, me);
    const fleetKeep = fleetOf(turnContext(vKeep, ctxFor(me), 'standard'), epGeometry(vKeep, epView(vKeep))!);
    expect(lairsMission.free(fleetKeep, hintsOf(vKeep))).toBeNull();
    // 2/3（[me, rival]）-> 第 3 個立即攻下並贏得 2v1 Hero 平手優勢，立刻降落。
    slot.sites[0]!.crews = [me, rival];
    const vCapture = viewFor(state, me);
    const fleetCapture = fleetOf(turnContext(vCapture, ctxFor(me), 'standard'), epGeometry(vCapture, epView(vCapture))!);
    expect(lairsMission.free(fleetCapture, hintsOf(vCapture))).toEqual({ type: 'ep.dropCrew', ship: ship.id, hex: adjHex });
  });

  it('lands crew on a 1/3 own lair when alternative targets require unaffordable pirate tribute', () => {
    const { state, me } = toAction(PROFILE, 3, 1);
    const rival = state.players.map((player) => player.id).find((id) => id !== me)!;
    const slot = slotOf(state);
    enterMovement(state, null);
    const ship = slot.ships.find((entry) => entry.player === me)!;
    ship.cargo = ['crew'];
    const topo = getTopology(state.board.layout.topologyId);
    const touches = (edge: number, hex: number) => topo.edges[edge]!.vertices.some((v) => topo.vertices[v]!.hexes.includes(hex));
    const adjHex = topo.edges[ship.edge]!.vertices.flatMap((v) => topo.vertices[v]!.hexes)[0]!;
    // 把對手海盜放在 ship.edge 碰到的海格上（離開此邊必付過路費），並放一個 12 步內可達但與 ship.edge 不相鄰的空巢穴。
    const blockHex = topo.edges[ship.edge]!.hexes.find((h) => h !== adjHex && state.board.layout.terrain[h] === 'sea')!;
    const otherHex = topo.hexes.findIndex(
      (_, hex) => hex !== adjHex && hex !== blockHex && !touches(ship.edge, hex)
        && topo.edges.some((e, edge) => e.hexes.includes(hex) && e.hexes.some((h) => state.board.layout.terrain[h] === 'sea') && !touches(edge, adjHex)),
    );
    slot.sites.push({ hex: adjHex, kind: 'lair', crews: [me], captured: false });
    slot.sites.push({ hex: otherHex, kind: 'lair', crews: [], captured: false });
    slot.pirate = { hex: blockHex, owner: rival };
    // 付得起過路費（2 金，留 1 金後還能付 1 金）時，保留 crew 去更佳目標。
    slot.gold[me] = 2;
    const richView = viewFor(state, me);
    const richFleet = fleetOf(turnContext(richView, ctxFor(me), 'standard'), epGeometry(richView, epView(richView))!);
    expect(lairsMission.free(richFleet, hintsOf(richView))).toBeNull();
    // 金幣為 0 無法過海盜，替代目標不可達 -> 立刻在眼前的 1/3 己方巢穴下船。
    slot.gold[me] = 0;
    const brokeView = viewFor(state, me);
    const brokeFleet = fleetOf(turnContext(brokeView, ctxFor(me), 'standard'), epGeometry(brokeView, epView(brokeView))!);
    expect(lairsMission.free(brokeFleet, hintsOf(brokeView))).toEqual({ type: 'ep.dropCrew', ship: ship.id, hex: adjHex });
  });

  it('keeps targets, here, and free consistent for a 1/3 own-only lair to avoid target oscillation', () => {
    const { state, me } = toAction(PROFILE, 3, 1);
    const slot = slotOf(state);
    enterMovement(state, null);
    const ship = slot.ships.find((entry) => entry.player === me)!;
    ship.cargo = ['crew'];
    const topo = getTopology(state.board.layout.topologyId);
    const adjHex = topo.edges[ship.edge]!.vertices.flatMap((v) => topo.vertices[v]!.hexes)[0]!;
    const touches = (edge: number, hex: number) => topo.edges[edge]!.vertices.some((v) => topo.vertices[v]!.hexes.includes(hex));
    const otherHex = topo.hexes.findIndex((_, hex) => hex !== adjHex && !touches(ship.edge, hex));
    slot.sites.push({ hex: adjHex, kind: 'lair', crews: [me], captured: false });
    slot.sites.push({ hex: otherHex, kind: 'lair', crews: [], captured: false });
    const v = viewFor(state, me);
    const fleet = fleetOf(turnContext(v, ctxFor(me), 'standard'), epGeometry(v, epView(v))!);
    const epShip = epView(v)!.ships.find((entry) => entry.id === ship.id)!;
    expect(lairsMission.here(fleet, epShip)).toBe(false);
    expect(lairsMission.free(fleet, hintsOf(v))).toBeNull();
    // 不可再把「只鄰接自己已有 1 名 crew 的巢穴（且未與未參與巢穴共邊）」的邊列為目標，否則會形成 2 邊來回震盪。
    const targets = lairsMission.targets(fleet, epShip);
    expect([...targets.keys()].some((edge) => touches(edge, adjHex) && !touches(edge, otherHex))).toBe(false);
  });

  it('rolls fish before picking up an idle crew on a movable ship, and skips pickCrew on an immobile last fish-capable ship', () => {
    const { state, me } = toAction('ep-full-2025', 3, 1);
    const rival = state.players.map((player) => player.id).find((id) => id !== me)!;
    const slot = slotOf(state);
    enterMovement(state, null);
    const ship = slot.ships.find((entry) => entry.player === me)!;
    ship.cargo = [];
    // 只留這一艘仍可移動的船在已攻下巢穴旁，讓 fishRoll 必須趕在 free mission (pickCrew) 前執行。
    slot.ships = [ship];
    const topo = getTopology(state.board.layout.topologyId);
    const hexes = topo.edges[ship.edge]!.vertices.flatMap((v) => topo.vertices[v]!.hexes);
    const capturedHex = hexes[0]!;
    const openHex = topo.hexes.findIndex((_, hex) => hex !== capturedHex);
    const shoalHex = topo.hexes.findIndex((_, hex) => hex !== capturedHex && hex !== openHex && hex !== slot.pirate?.hex);
    slot.sites.push({ hex: capturedHex, kind: 'lair', crews: [me], captured: true });
    slot.sites.push({ hex: openHex, kind: 'lair', crews: [], captured: false });
    slot.sites.push({ hex: shoalHex, kind: 'shoal', fish: false } as never);
    expect(hintsOf(viewFor(state, me)).fishRoll).toBe(true);
    expect(decide(state, me, 'standard')).toEqual({ type: 'ep.fishRoll' });
    // 可移動的船在擲完漁獲骰後才撿回該名閒置 crew。
    slot.turn.fishRolled = true;
    expect(decide(state, me, 'standard')).toEqual({ type: 'ep.pickCrew', ship: ship.id, hex: capturedHex });
    // 若這艘最後可裝魚的船還有 MP 但沒有合法步（steps: []，例如被 0 金過路費封死），也必須保留空艙。
    slot.gold[me] = 0;
    const blockHex = topo.edges[ship.edge]!.hexes.find((h) => h !== capturedHex && state.board.layout.terrain[h] === 'sea')!;
    slot.pirate = { hex: blockHex, owner: rival };
    slot.turn.ships[ship.id] = { used: 0, extra: false, done: false, tribute: false, chased: true };
    const pinnedHint = hintsOf(viewFor(state, me)).ships.find((entry) => entry.id === ship.id)!;
    expect(pinnedHint.done).toBe(false);
    expect(pinnedHint.movesLeft).toBeGreaterThan(0);
    expect(pinnedHint.steps).toEqual([]);
    expect(decide(state, me, 'standard')?.type).not.toBe('ep.pickCrew');
    // 若這艘最後可裝魚的船已結束移動（done），則必須保留空艙供下回合擲魚，不得再用 pickCrew 佔滿。
    slot.pirate = null;
    slot.turn.ships[ship.id] = { used: 4, extra: false, done: true, tribute: false, chased: false };
    expect(decide(state, me, 'standard')?.type).not.toBe('ep.pickCrew');
  });

  it('omits harbour crew-fetch targets when blocked by the same-phase cargo guard', () => {
    const { state, me } = toAction(PROFILE, 3, 1);
    const slot = slotOf(state);
    enterMovement(state, null);
    const harbor = slot.harbors.find((entry) => entry.player === me)!;
    harbor.cargo = ['crew'];
    const ship = slot.ships.find((entry) => entry.player === me)!;
    ship.cargo = [];
    const topo = getTopology(state.board.layout.topologyId);
    const openHex = topo.hexes.findIndex((_, hex) => !slot.sites.some((s) => s.hex === hex));
    slot.sites.push({ hex: openHex, kind: 'lair', crews: [], captured: false });
    const harborEdges = new Set(topo.vertices[harbor.vertex]!.edges);

    const openView = viewFor(state, me);
    const openFleet = fleetOf(turnContext(openView, ctxFor(me), 'standard'), epGeometry(openView, epView(openView))!);
    const openTargets = lairsMission.targets(openFleet, epView(openView)!.ships.find((s) => s.id === ship.id)!);
    expect([...openTargets.entries()].some(([edge, t]) => t.kind === 'fetch' && harborEdges.has(edge))).toBe(true);

    const guardedView = {
      ...openView,
      events: [
        { seq: state.seq, type: 'ep.movementStarted', params: { playerId: me } },
        { seq: state.seq + 1, type: 'ep.unloaded', params: { playerId: me, ship: ship.id, harbor: harbor.vertex, piece: 'crew' } },
      ],
    };
    const guardedFleet = fleetOf(turnContext(guardedView, ctxFor(me), 'standard'), epGeometry(guardedView, epView(guardedView))!);
    const guardedTargets = lairsMission.targets(guardedFleet, epView(guardedView)!.ships.find((s) => s.id === ship.id)!);
    expect([...guardedTargets.entries()].some(([edge, t]) => t.kind === 'fetch' && harborEdges.has(edge))).toBe(false);
  });
});
