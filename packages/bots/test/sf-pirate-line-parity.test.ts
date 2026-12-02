/**
 * 海盜巢穴船線的 parity（劇本 bot spec §5.6、切片計畫 SB7a）：bot 用投影重算的 `lineContext`、`lineShip` 與規則端
 * 逐分支相同。放置比對每一條邊；移船比對 `movableShips[from].targets`。四個分支（一般延伸、空線起步、重開、
 * 移船後延伸）各有一個固定盤面，fuzz 狀態裡也都要出現。rules 沒有匯出 `lineShip`，這裡直接 import 原始檔。
 *
 * fuzz 狀態取自真實對局，再隨機縮短或清掉船線、加上任何人的船與建築（兩邊讀同一個盤面，不要求這些擾動
 * 在對局中走得到）。另外以固定種子盤面確認船線計畫的路徑能在規則端一艘一艘照著造到目標。
 *
 * 涵蓋 profile：'sf-pirate-islands-2025'。
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, MAIN_ISLAND, seededRng, topologyOf, type GameState, type Rng } from '@katan/rules';
import {
  isLineEdge as rulesIsLineEdge,
  lineContext as rulesLineContext,
  lineShip as rulesLineShip,
  type LineShip as RulesLineShip,
} from '../../rules/src/modules/seafarers/pirateIslands.ts';
import { lineWarships as rulesLineWarships } from '../../rules/src/modules/seafarers/pirateWarships.ts';
import { movableShips } from '../../rules/src/modules/seafarers/ships.ts';
import { PI_MAIN_ISLAND } from '../../rules/src/seafarers-pirate-islands-boards.ts';
import { setHand } from '../../rules/test/helpers.ts';
import { settle, ship } from '../../rules/test/seafarers-helpers.ts';
import { turnContext } from '../src/heuristic.ts';
import { isSeaEdge } from '../src/board.ts';
import {
  isLineEdge,
  lineContext,
  lineShip,
  PIRATE_LINE,
  W_STD,
  type LineShip,
} from '../src/modules/seafarers/scenarios/pirateIslands.ts';
import { cloneState, GAME_TIMEOUT, viewFor } from './harness.ts';
import {
  arm,
  attachedBoard,
  buildShip,
  dropLine,
  extend,
  lineOf,
  modelFor,
  newWindow,
  PROFILE,
  placements,
  restartBoard,
  rulesThreshold,
  started,
  stuckBoard,
  wall,
} from './sf-pirate-line-states.ts';
import { actionStates, contextOf } from './sf-scenario-states.ts';

type Branch = 'extension' | 'emptyStart' | 'restart' | 'moveExtension' | 'free' | 'refused';

const shape = (step: RulesLineShip | LineShip) =>
  step.kind === 'line'
    ? { kind: step.kind, from: step.from, to: step.to, restart: step.restart === true }
    : { kind: step.kind };

interface Comparison {
  readonly problems: string[];
  readonly branches: Record<Branch, number>;
  compared: number;
}

const comparison = (): Comparison => ({
  problems: [],
  branches: { extension: 0, emptyStart: 0, restart: 0, moveExtension: 0, free: 0, refused: 0 },
  compared: 0,
});

/** 比一個放置（`moving` 時是移船）；回傳規則端落在哪個分支。 */
function compareShip(state: GameState, id: string, edge: number, into: Comparison, label: string, moving?: number): Branch {
  const options = moving === undefined ? {} : { moving };
  const expected = rulesLineShip(state, id, edge, options);
  const actual = lineShip(modelFor(state, id), id, edge, options);
  into.compared += 1;
  if (JSON.stringify(shape(actual)) !== JSON.stringify(shape(expected))) {
    into.problems.push(
      `${label} ${id} edge ${edge} moving ${moving}: bot ${JSON.stringify(shape(actual))} rules ${JSON.stringify(shape(expected))}`,
    );
  }
  let branch: Branch;
  if (expected.kind !== 'line') branch = expected.kind;
  else if (moving !== undefined) branch = 'moveExtension';
  else if (expected.restart) branch = 'restart';
  else branch = rulesLineContext(state, id)!.end === null ? 'emptyStart' : 'extension';
  into.branches[branch] += 1;
  return branch;
}

function compareContext(state: GameState, id: string, into: Comparison, label: string, vacated?: number): void {
  const expected = rulesLineContext(state, id, vacated)!;
  const actual = lineContext(modelFor(state, id), id, vacated)!;
  const pick = (ctx: typeof expected | typeof actual) =>
    JSON.stringify([ctx.line.start, ctx.line.edges, ctx.end, ctx.next, ctx.targetVertex, ctx.dist]);
  if (pick(actual) !== pick(expected)) into.problems.push(`${label} ${id} context (vacated ${vacated}) differs`);
}

/** 一個狀態上每位玩家：船線狀態、每條邊的放置，以及每艘可移動船的每個目標。 */
function compareState(state: GameState, into: Comparison, label: string): void {
  const edges = topologyOf(state).edges.length;
  for (const player of state.players) {
    compareContext(state, player.id, into, label);
    for (let edge = 0; edge < edges; edge++) compareShip(state, player.id, edge, into, label);
    const windowed = cloneState(state);
    newWindow(windowed, player.id);
    for (const movable of movableShips(windowed, player.id)) {
      compareContext(windowed, player.id, into, label, movable.edge);
      for (const to of movable.targets) compareShip(windowed, player.id, to, into, label, movable.edge);
    }
  }
}

/** 隨機改盤面：縮短或清掉船線、加任何人的船、在陸地路口放建築（保持距離規則）。 */
function perturb(state: GameState, rng: Rng): void {
  const topo = topologyOf(state);
  for (const player of state.players) {
    const line = lineOf(state, player.id);
    const roll = rng.int(6);
    if (roll === 0) dropLine(state, player.id);
    else if (roll <= 2) {
      const keep = roll === 1 ? 1 : rng.int(line.edges.length + 1);
      while (line.edges.length > keep) state.board.roads[line.edges.pop()!] = null;
      if (line.edges.length === 0) line.start = null;
    }
  }
  for (let left = rng.int(10); left > 0; left--) {
    const edge = rng.int(topo.edges.length);
    if (!state.board.roads[edge] && isSeaEdge(modelFor(state, state.players[0]!.id), edge)) {
      ship(state, state.players[rng.int(state.players.length)]!.id, edge);
    }
  }
  for (let left = rng.int(6); left > 0; left--) {
    const vertex = rng.int(topo.vertices.length);
    const near = topo.vertices[vertex]!.edges.flatMap((edge) => [...topo.edges[edge]!.vertices]);
    if (near.some((other) => state.board.buildings[other])) continue;
    state.board.buildings[vertex] = { player: state.players[rng.int(state.players.length)]!.id, city: false };
  }
}

describe('ship line parity with the rules (R-SFX-S7 bots)', { timeout: GAME_TIMEOUT }, () => {
  it('uses the same main island id', () => {
    expect(MAIN_ISLAND).toBe(PI_MAIN_ISLAND);
    const state = started(4);
    const model = modelFor(state, 'p1');
    for (let edge = 0; edge < topologyOf(state).edges.length; edge++) {
      expect(isLineEdge(model, edge), `edge ${edge}`).toBe(rulesIsLineEdge(state, edge));
    }
  });

  it('classifies the plain extension of the fixed starting board', () => {
    const state = started(4);
    const into = comparison();
    const edge = placements(state, 'p1', 'line')[0]!;
    expect(compareShip(state, 'p1', edge, into, 'extension')).toBe('extension');
    expect(lineShip(modelFor(state, 'p1'), 'p1', edge).kind).toBe('line');
    compareState(state, into, 'extension');
    expect(into.problems).toEqual([]);
  });

  it('classifies the first ship of an empty line', () => {
    const state = started(4);
    dropLine(state, 'p1');
    const into = comparison();
    const edge = placements(state, 'p1', 'line')[0]!;
    expect(compareShip(state, 'p1', edge, into, 'empty start')).toBe('emptyStart');
    compareState(state, into, 'empty start');
    expect(into.problems).toEqual([]);
  });

  it('classifies a restart from another coastal settlement', () => {
    const state = restartBoard();
    const into = comparison();
    const edge = placements(state, 'p1', 'restart')[0]!;
    expect(compareShip(state, 'p1', edge, into, 'restart')).toBe('restart');
    expect(lineShip(modelFor(state, 'p1'), 'p1', edge)).toMatchObject({ kind: 'line', restart: true });
    compareState(state, into, 'restart');
    expect(into.problems).toEqual([]);
  });

  it('classifies a restart past a walled end, where any shortest first step restarts', () => {
    const state = restartBoard();
    wall(state, 'p1', 'p4');
    const context = rulesLineContext(state, 'p1')!;
    expect(context.dist[context.end!]).toBeLessThan(0);
    const restarts = placements(state, 'p1', 'restart');
    expect(restarts.length).toBeGreaterThan(0);
    const into = comparison();
    for (const edge of restarts) expect(compareShip(state, 'p1', edge, into, 'walled restart')).toBe('restart');
    compareState(state, into, 'walled restart');
    expect(into.problems).toEqual([]);
  });

  it('classifies a free ship moved onto the end of the line', () => {
    // 自由沿岸船照指令造出來，下一個視窗它的某個目標是延伸。
    const base = started(4);
    let found: { state: GameState; from: number; to: number } | null = null;
    for (const free of placements(base, 'p1', 'free')) {
      const state = buildShip(base, 'p1', free);
      newWindow(state, 'p1');
      const movable = movableShips(state, 'p1').find((entry) => entry.edge === free);
      const to = movable?.targets.find((edge) => rulesLineShip(state, 'p1', edge, { moving: free }).kind === 'line');
      if (to !== undefined) {
        found = { state, from: free, to };
        break;
      }
    }
    expect(found).not.toBeNull();
    const { state, from, to } = found!;
    const into = comparison();
    expect(compareShip(state, 'p1', to, into, 'move', from)).toBe('moveExtension');
    compareState(state, into, 'move');
    expect(into.problems).toEqual([]);
  });

  it('never restarts by moving a ship', () => {
    // 同一個重開盤面上另造一艘自由船：照放置會重開的邊，把那艘船移過去不算船線（沿岸是自由船，外海被拒絕）。
    const base = restartBoard();
    const restarts = placements(base, 'p1', 'restart');
    const free = placements(base, 'p1', 'free').find((edge) => !restarts.includes(edge))!;
    const state = buildShip(base, 'p1', free);
    newWindow(state, 'p1');
    const into = comparison();
    for (const to of placements(state, 'p1', 'restart')) {
      compareShip(state, 'p1', to, into, 'moved restart', free);
    }
    expect(into.branches.moveExtension).toBe(0);
    expect(into.compared).toBeGreaterThan(0);
    expect(into.problems).toEqual([]);
  });

  it('does not restart a line whose only ship is offshore', () => {
    // p2 的船線清空後從另一座海岸村落起步，第一艘放在不碰東島的邊；預置村落離目標更近也不能重開。
    const base = started(4);
    dropLine(base, 'p2');
    settle(base, 'p2', 17);
    const state = buildShip(base, 'p2', 19);
    expect(lineOf(state, 'p2').edges).toEqual([19]);
    expect(rulesIsLineEdge(state, 19)).toBe(true);
    const here = rulesLineContext(state, 'p2')!;
    const fresh = rulesLineContext(state, 'p2', undefined, { start: null, edges: [] })!;
    // 控制條件：預置村落出發的第一步比現在的端點更近。
    expect(fresh.dist[72]! - 1).toBeLessThan(here.dist[here.end!]!);
    expect(placements(state, 'p2', 'restart')).toEqual([]);
    const into = comparison();
    compareState(state, into, 'offshore');
    expect(into.problems).toEqual([]);
    expect(into.branches.restart).toBe(0);
  });

  it('truncates the line when its last ship is vacated', () => {
    const state = stuckBoard();
    const into = comparison();
    const last = lineOf(state, 'p1').edges.at(-1)!;
    compareContext(state, 'p1', into, 'stuck', last);
    expect(lineContext(modelFor(state, 'p1'), 'p1', last)!.line.edges).toEqual(lineOf(state, 'p1').edges.slice(0, -1));
    compareState(state, into, 'stuck');
    for (const reopens of [true, false]) compareState(attachedBoard(reopens).state, into, `attached ${reopens}`);
    // 只剩一艘時退回：整條船線消失。
    const single = started(4);
    const only = lineOf(single, 'p1').edges[0]!;
    compareContext(single, 'p1', into, 'single', only);
    expect(lineContext(modelFor(single, 'p1'), 'p1', only)!.end).toBeNull();
    expect(into.problems).toEqual([]);
    expect(into.branches.moveExtension).toBeGreaterThan(0);
  });

  it('matches the rules on perturbed states sampled from real games, every branch included', () => {
    const rng = seededRng(11);
    const samples = [...actionStates(PROFILE, 'fixed', 24), started(4), extend(started(4), 'p1', 3), restartBoard()];
    const into = comparison();
    for (let index = 0; index < 90; index++) {
      const state = cloneState(samples[index % samples.length]!);
      state.offers = [];
      state.pending = null;
      // 前一輪保留原狀，之後的才擾動。
      if (index >= samples.length) perturb(state, rng);
      if (index % 2 === 0) state.board.pirate = null;
      compareState(state, into, `#${index}`);
    }
    expect(into.problems.slice(0, 10)).toEqual([]);
    for (const branch of ['extension', 'emptyStart', 'restart', 'moveExtension', 'free', 'refused'] as const) {
      expect(into.branches[branch], `branch ${branch}: ${JSON.stringify(into.branches)}`).toBeGreaterThan(0);
    }
  });

  // 計畫的整條路徑（不只第一步）照規則端一艘一艘造得出來，而且剛好到達目標；往堡壘的路在戰船不到門檻時
  // 停在接上的前一格。
  it('plans paths the rules accept ship by ship up to the target or one short of the fortress', () => {
    const rng = seededRng(23);
    const samples = actionStates(PROFILE, 'fixed', 24);
    let walked = 0;
    let ships = 0;
    let arrived = 0;
    let stopped = 0;
    for (let index = 0; index < 72; index++) {
      const base = cloneState(samples[index % samples.length]!);
      base.offers = [];
      base.pending = null;
      base.board.pirate = null;
      if (index >= samples.length) perturb(base, rng);
      for (const player of base.players) {
        let state = cloneState(base);
        // 一半的盤面整條船線都是戰船。
        if (index % 2 === 1) arm(state, player.id);
        newWindow(state, player.id);
        setHand(state, player.id, { lumber: 1, wool: 1 });
        // 擾動加的建築可能超過村落存量等限制，這裡只看船線。
        const turn = turnContext(viewFor(state, player.id), contextOf(player.id), 'standard');
        const plan = turn.economy.plans.find((entry) => entry.kind === PIRATE_LINE && entry.ships!.length > 0);
        if (!plan) continue;
        walked += 1;
        const start = rulesLineContext(state, player.id)!;
        const held =
          start.next === 'fortress' &&
          rulesLineWarships(state, player.id) < rulesThreshold(state, player.id, W_STD);
        const label = `#${index} ${player.id} ${JSON.stringify(plan.ships)}`;
        // 船的存量不夠時只能造前面那幾艘。
        const affordable = Math.min(plan.ships!.length, turn.economy.left.ships);
        for (const [position, edge] of plan.ships!.slice(0, affordable).entries()) {
          expect(rulesLineShip(state, player.id, edge).kind, `${label} ship ${position}`).toBe('line');
          setHand(state, player.id, { lumber: 1, wool: 1 });
          const outcome = applyCommand(state, player.id, { type: 'build.ship', edge }, seededRng(1));
          expect(outcome.ok, `${label} ship ${position}: ${JSON.stringify(outcome.ok ? null : outcome.error)}`).toBe(true);
          if (!outcome.ok) break;
          state = outcome.state;
          ships += 1;
        }
        if (affordable === plan.ships!.length) {
          const end = rulesLineContext(state, player.id)!;
          if (held) {
            expect(end.next, `${label}: still short of the fortress`).toBe('fortress');
            expect(end.dist[end.end!], `${label}: stops one short`).toBe(1);
            stopped += 1;
          } else {
            expect(end.end, `${label}: arrives at the target`).toBe(plan.vertex);
            arrived += 1;
          }
        }
      }
    }
    expect(walked).toBeGreaterThan(40);
    expect(ships).toBeGreaterThan(walked);
    expect(arrived).toBeGreaterThan(40);
    expect(stopped).toBeGreaterThan(0);
  });
});
