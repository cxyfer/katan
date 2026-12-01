/**
 * 海盜巢穴的固定盤面（`sf-pirate-line-parity.test.ts`、`sf-pirate-line.test.ts` 與 `sf-pirate-islands.test.ts`
 * 共用）。能用指令做出的步驟都經 `applyCommand`；直接改狀態的只有清掉船線（等同進攻失利拿掉最後一艘）、放建築、
 * 改裝戰船（`arm`），以及圍死船線的對手船（比照 rules 的 `seafarers-pirate-islands.test.ts`：正常對局幾乎走不到
 * 被圍死，規則只把退回當保險）。
 */

import { projectGame, requireProfile, topologyOf, type GameState } from '@katan/rules';
import { lineContext, lineShip, pirateIslandsView } from '../../rules/src/modules/seafarers/pirateIslands.ts';
import { lineWarships } from '../../rules/src/modules/seafarers/pirateWarships.ts';
import { legalShipEdges, movableShips } from '../../rules/src/modules/seafarers/ships.ts';
import { seafarersState } from '../../rules/src/modules/seafarers/state.ts';
import { act, forceTurn, setHand } from '../../rules/test/helpers.ts';
import { emptySeafarersGame, settle, ship } from '../../rules/test/seafarers-helpers.ts';
import { boardModel, type BoardModel } from '../src/board.ts';
import { botModulesOf } from '../src/modules/registry.ts';
import { cloneState } from './harness.ts';

export const PROFILE = 'sf-pirate-islands-2025';

/** 開局後的盤面（只有預置棋子），海盜放到框外，輪到 p1 的行動階段。 */
export function started(players: 3 | 4 = 4): GameState {
  const state = emptySeafarersGame(players, 0, 'action', PROFILE);
  state.board.pirate = null;
  return state;
}

export const lineOf = (state: GameState, id: string) => pirateIslandsView(state)!.lines[id]!;

export const seatOf = (state: GameState, id: string): number => state.players.findIndex((player) => player.id === id);

/** 讓 `id` 進入一個新的行動視窗（這回合還沒移過船、沒有剛造的船）。 */
export function newWindow(state: GameState, id: string): void {
  forceTurn(state, seatOf(state, id), 'action');
  state.windowId += 1;
  const slot = seafarersState(state);
  slot.moved = false;
  slot.built = [];
}

/** 付 1 木 1 羊造一艘船；之後手牌清空。 */
export function buildShip(state: GameState, id: string, edge: number): GameState {
  const copy = cloneState(state);
  forceTurn(copy, seatOf(copy, id), 'action');
  setHand(copy, id, { lumber: 1, wool: 1 });
  return act(copy, id, { type: 'build.ship', edge } as never).state;
}

/** 規則端判定為 `kind` 的合法放置（延伸不含重開）。 */
export function placements(state: GameState, id: string, kind: 'line' | 'restart' | 'free'): number[] {
  return legalShipEdges(state, id).filter((edge) => {
    const step = lineShip(state, id, edge);
    if (step.kind === 'free') return kind === 'free';
    return step.kind === 'line' && (kind === 'restart') === (step.restart === true) && kind !== 'free';
  });
}

/** 沿船線延伸 `count` 艘。 */
export function extend(state: GameState, id: string, count: number): GameState {
  let current = state;
  for (let i = 0; i < count; i++) current = buildShip(current, id, placements(current, id, 'line')[0]!);
  return current;
}

/**
 * 從 `from`（預設開局）沿 `id` 的船線造到距堡壘還差 `distance` 艘；1 是接上堡壘的前一格。beachhead 上放好村落
 * （空著時船線計畫是蓋村落），回傳新的行動視窗。
 */
export function approachBoard(distance = 1, from: GameState = started(4), id = 'p1'): GameState {
  let current = sailTo(from, id, 'fortress');
  for (let guard = 0; guard < 20; guard++) {
    const context = lineContext(current, id)!;
    if (context.dist[context.end!] === distance) {
      settle(current, id, pirateIslandsView(current)!.beachheads.find((entry) => entry.player === id)!.vertex);
      newWindow(current, id);
      return current;
    }
    current = extend(current, id, 1);
  }
  throw new Error(`the line is never ${distance} ships short of the fortress`);
}

/** 沿船線造到目前目標改變（到 beachhead 後是堡壘，到堡壘後完成）。 */
export function sailTo(state: GameState, id: string, next: 'fortress' | 'done'): GameState {
  let current = state;
  for (let guard = 0; guard < 20; guard++) {
    const target = lineContext(current, id)!.next;
    if (target === next || target === 'done') return current;
    current = extend(current, id, 1);
  }
  throw new Error('the line never arrived');
}

/** 把 `id` 船線上靠起點的 `count` 艘改成戰船（騎士牌改裝的順序）；省略 `count` 是整條。 */
export function arm(state: GameState, id: string, count = lineOf(state, id).edges.length): GameState {
  pirateIslandsView(state)!.warships[id] = lineOf(state, id).edges.slice(0, count);
  return state;
}

/**
 * 規則端狀態算出的進攻門檻（劇本 bot spec §5.6），給測試對照 bot 從投影算的值；`wanted` 是難度想要的戰船數。
 * 配件表的騎士：3 人局 14 張，4 人局（分數牌換成騎士）19 張。
 */
export function rulesThreshold(state: GameState, id: string, wanted: number): number {
  const player = state.players.find((candidate) => candidate.id === id)!;
  const hand = [...player.devCards, ...player.newDevCards].filter((card) => card === 'knight').length;
  const played = state.players.reduce((sum, candidate) => sum + candidate.playedKnights, 0);
  const supply = state.players.length === 3 ? 14 : 19;
  const deck = Math.min(state.devDeck.length, Math.max(0, supply - played - hand));
  return Math.max(2, Math.min(wanted, lineWarships(state, id) + hand + deck));
}

/** 清掉 `id` 的船線（進攻失利拿掉全部的船之後就是這個狀態）。 */
export function dropLine(state: GameState, id: string): void {
  const line = lineOf(state, id);
  for (const edge of line.edges) state.board.roads[edge] = null;
  line.edges = [];
  line.start = null;
}

/** 把 `id` 船線端點旁所有空著的邊用 `by` 的船占住；回傳端點。 */
export function wall(state: GameState, id: string, by: string): number {
  const end = lineContext(state, id)!.end!;
  for (const edge of topologyOf(state).vertices[end]!.edges) if (!state.board.roads[edge]) ship(state, by, edge);
  return end;
}

export interface AttachedBoard {
  readonly state: GameState;
  /** 接在端點上的自由船。 */
  readonly spare: number;
  /** 船線末端的船。 */
  readonly last: number;
  readonly end: number;
}

/**
 * `backtrackBlocked === 'attached'`：p1 的船線有 3 艘，端點上接著自己的一艘自由船，其他空邊被 p4 占住。
 * `reopens` 為 true 時，那艘自由船移開之後端點就走得通；false 時移開之後仍被圍死（自由船另一端也堵住）。
 */
export function attachedBoard(reopens: boolean): AttachedBoard {
  const base = extend(started(4), 'p1', 2);
  const topo = topologyOf(base);
  const end = lineContext(base, 'p1')!.end!;
  const empty = topo.vertices[end]!.edges.filter((edge) => !base.board.roads[edge]);
  for (const spare of empty) {
    const state = cloneState(base);
    ship(state, 'p1', spare);
    wall(state, 'p1', 'p4');
    if (!reopens) {
      const far = topo.edges[spare]!.vertices.find((vertex) => vertex !== end)!;
      for (const edge of topo.vertices[far]!.edges) if (!state.board.roads[edge]) ship(state, 'p4', edge);
    }
    const freed = cloneState(state);
    freed.board.roads[spare] = null;
    const after = lineContext(freed, 'p1')!;
    if ((after.dist[end]! >= 0) !== reopens) continue;
    newWindow(state, 'p1');
    return { state, spare, last: lineOf(state, 'p1').edges[2]!, end };
  }
  throw new Error(`no attached board with reopens=${reopens}`);
}

/**
 * 端點在東島海岸的 `attached`：p1 清掉預置的船，從 24 號路口的村落造第一艘（28），再接一艘自由船（25）；
 * 端點上另一條沿岸邊（24）通往死路，而且是自由船唯一剩下的落點。
 */
export function coastalAttachedBoard(): AttachedBoard {
  const base = started(3);
  dropLine(base, 'p1');
  settle(base, 'p1', 24);
  const state = buildShip(base, 'p1', 28);
  const topo = topologyOf(state);
  const end = lineContext(state, 'p1')!.end!;
  const spare = 25;
  const dead = 24;
  ship(state, 'p1', spare);
  for (const side of [spare, dead]) {
    const far = topo.edges[side]!.vertices.find((vertex) => vertex !== end)!;
    for (const edge of topo.vertices[far]!.edges) if (edge !== dead && !state.board.roads[edge]) ship(state, 'p2', edge);
  }
  newWindow(state, 'p1');
  for (const edge of movableShips(state, 'p1').find((entry) => entry.edge === spare)?.targets ?? []) {
    if (!topo.edges[edge]!.vertices.includes(end)) ship(state, 'p2', edge);
  }
  return { state, spare, last: 28, end };
}

/** 退回（`backtrack`）：p1 的船線有 3 艘、被圍死，末端船可以移動。 */
export function stuckBoard(): GameState {
  const state = extend(started(4), 'p1', 2);
  wall(state, 'p1', 'p4');
  newWindow(state, 'p1');
  return state;
}

/** 開局盤面加上一座讓 p1 能從那裡重開船線的村落（符合距離規則）。 */
export function restartBoard(): GameState {
  const base = started(4);
  const topo = topologyOf(base);
  for (let vertex = 0; vertex < topo.vertices.length; vertex++) {
    const state = cloneState(base);
    const neighbors = topo.vertices[vertex]!.edges.flatMap((edge) => [...topo.edges[edge]!.vertices]);
    if (neighbors.some((near) => state.board.buildings[near])) continue;
    settle(state, 'p1', vertex);
    if (placements(state, 'p1', 'restart').length > 0) return state;
  }
  throw new Error('no restart board');
}

/**
 * 重開比一般延伸更近，而且有一條重開要穿過舊船線的起點：3 人局的 p2 清掉預置的船，從 54 號路口的村落造第一艘
 * （94），37 號路口另有一座村落，p1 的兩艘船堵住繞路。以現在的船線算距離時，那條重開走不到目標。
 */
export function detourRestartBoard(): GameState {
  const base = started(3);
  dropLine(base, 'p2');
  settle(base, 'p2', 54);
  const state = buildShip(base, 'p2', 94);
  settle(state, 'p2', 37);
  ship(state, 'p1', 92);
  ship(state, 'p1', 46);
  newWindow(state, 'p2');
  return state;
}

/** p1 的船線端點停在自己的 beachhead，往堡壘的路被 p4 堵住。 */
export function beachheadBoard(): GameState {
  const state = sailTo(started(4), 'p1', 'fortress');
  wall(state, 'p1', 'p4');
  newWindow(state, 'p1');
  return state;
}

/** `beachheadBoard` 的 `attached` 版：端點另外接著 p1 的一艘自由船，那艘有不碰端點的落點。 */
export function attachedBeachheadBoard(): AttachedBoard {
  const base = sailTo(started(4), 'p1', 'fortress');
  const topo = topologyOf(base);
  const end = lineContext(base, 'p1')!.end!;
  for (const spare of topo.vertices[end]!.edges.filter((edge) => !base.board.roads[edge])) {
    const state = cloneState(base);
    ship(state, 'p1', spare);
    wall(state, 'p1', 'p4');
    newWindow(state, 'p1');
    const targets = movableShips(state, 'p1').find((entry) => entry.edge === spare)?.targets ?? [];
    if (targets.some((edge) => !topo.edges[edge]!.vertices.includes(end))) {
      return { state, spare, last: lineOf(state, 'p1').edges.at(-1)!, end };
    }
  }
  throw new Error('no attached beachhead board');
}

/** bot 看到的盤面（只有投影，不帶 hints）。 */
export function modelFor(state: GameState, id: string): BoardModel {
  return boardModel(projectGame(state, id), id, botModulesOf(requireProfile(state.profileId)));
}
