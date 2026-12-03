/**
 * 海盜巢穴的缺口固定盤面測試（劇本 bot spec §5.6）：
 * - `backtrackBlocked: 'noTarget'`（沒有合法落點時不送船線步驟、不觸發非預期移動）
 * - `backtrackBlocked: 'phase'`（非自己的無待決行動階段時不送船線步驟）
 * - 退回（`backtrackMove`）的落點剛好接上堡壘時，在 `lineWarships < W_eff` 必須排除（`admitShip`、
 *   `seafarersActions` 與 `decide` 皆不接上），達 `W_eff` 後才移向堡壘。
 *
 * 涵蓋 profile：'sf-pirate-islands-2025'。
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, seededRng, topologyOf, type GameState } from '@katan/rules';
import { lineContext, lineShip, pirateIslandsView } from '../../rules/src/modules/seafarers/pirateIslands.ts';
import { movableShips } from '../../rules/src/modules/seafarers/ships.ts';
import { forceTurn, setHand } from '../../rules/test/helpers.ts';
import { ship } from '../../rules/test/seafarers-helpers.ts';
import { isSeaEdge } from '../src/board.ts';
import { turnContext } from '../src/heuristic.ts';
import { createBotPolicy } from '../src/index.ts';
import type { Scored, TurnContext } from '../src/modules/types.ts';
import { moduleHints } from '../src/modules/view.ts';
import { seafarersActions, seafarersFreeRouteCandidates } from '../src/modules/seafarers/actions.ts';
import {
  admitShip,
  PIRATE_LINE,
  pirateLineMoves,
  W_EASY,
  W_STD,
} from '../src/modules/seafarers/scenarios/pirateIslands.ts';
import type { Plan } from '../src/economy.ts';
import type { BotCommand, BotLevel } from '../src/types.ts';
import { cloneState, GAME_TIMEOUT, viewFor } from './harness.ts';
import {
  approachBoard,
  arm,
  lineOf,
  modelFor,
  newWindow,
  placements,
  started,
  stuckBoard,
  wall,
} from './sf-pirate-line-states.ts';
import { contextOf, decideAndApply } from './sf-scenario-states.ts';

const LEVELS: readonly BotLevel[] = ['standard', 'easy'];
const WANTED: Readonly<Record<string, number>> = { standard: W_STD, easy: W_EASY };

const turnOf = (state: GameState, id: string, level: BotLevel = 'standard'): TurnContext =>
  turnContext(viewFor(state, id), contextOf(id), level);
const linePlans = (turn: TurnContext): Plan[] => turn.economy.plans.filter((plan) => plan.kind === PIRATE_LINE);
const hintsOf = (state: GameState, id: string) => moduleHints(viewFor(state, id).hints, 'seafarers')!;
const movesIn = (candidates: readonly Scored<BotCommand>[]): { from: number; to: number }[] =>
  candidates.flatMap(({ item }) => (item.type === 'ship.move' ? [item as unknown as { from: number; to: number }] : []));
const connected = (state: GameState, id: string): boolean => lineContext(state, id)!.next === 'done';

function decide(state: GameState, id: string, level: BotLevel): BotCommand {
  const command = decideAndApply(cloneState(state), createBotPolicy(level), id, `${level} ${id}`);
  expect(command, `${level} ${id}`).not.toBeNull();
  return command!;
}

const applied = (state: GameState, id: string, command: BotCommand): GameState => {
  const outcome = applyCommand(state, id, command, seededRng(1));
  if (!outcome.ok) throw new Error(`rejected ${JSON.stringify(command)}: ${outcome.error.code}`);
  return outcome.state;
};

describe('backtrackBlocked gap cases', { timeout: GAME_TIMEOUT }, () => {
  /** 船線被圍死，且末端船原本可移去的所有海邊都已被對手占住，形成 `backtrackBlocked: 'noTarget'`。 */
  function noTargetBoard(from: GameState = stuckBoard(), id = 'p1', blocker = 'p4'): GameState {
    const state = cloneState(from);
    const last = lineOf(state, id).edges.at(-1)!;
    const targets = movableShips(state, id).find((entry) => entry.edge === last)!.targets;
    expect(targets.length).toBeGreaterThan(0);
    for (const edge of targets) ship(state, blocker, edge);
    newWindow(state, id);
    return state;
  }

  it("sends no line step when backtrackBlocked is 'noTarget'", () => {
    const bare = noTargetBoard();
    expect(hintsOf(bare, 'p1').pirateLine).toMatchObject({
      stuck: true,
      backtrack: false,
      backtrackBlocked: 'noTarget',
    });
    expect(movableShips(bare, 'p1')).toEqual([]);
    for (const hand of [{}, { lumber: 1, wool: 1 }] as const) {
      const state = cloneState(bare);
      setHand(state, 'p1', hand);
      for (const level of LEVELS) {
        const turn = turnOf(state, 'p1', level);
        expect(pirateLineMoves(turn), level).toEqual([]);
        expect(movesIn(seafarersActions(turn)), level).toEqual([]);
        expect(linePlans(turn), level).toEqual([]);
        expect(['ship.move', 'build.ship'], level).not.toContain(decide(state, 'p1', level).type);
      }
    }
  });

  it("sends no line step when backtrackBlocked is 'phase' (preroll, pending, other turn)", () => {
    // 1. preroll 階段
    const preroll = stuckBoard();
    forceTurn(preroll, 0, 'preroll');
    expect(hintsOf(preroll, 'p1').pirateLine).toMatchObject({
      stuck: true,
      backtrack: false,
      backtrackBlocked: 'phase',
    });
    for (const level of LEVELS) {
      const turn = turnOf(preroll, 'p1', level);
      expect(pirateLineMoves(turn), level).toEqual([]);
      expect(decide(preroll, 'p1', level)).toEqual({ type: 'turn.roll' });
    }

    // 2. freeRoads 待決效果階段
    const freeRoadsBase = stuckBoard();
    freeRoadsBase.players[0]!.devCards = ['roadBuilding'];
    const pending = applied(freeRoadsBase, 'p1', { type: 'dev.playRoadBuilding' });
    expect(pending.pending).toMatchObject({ kind: 'freeRoads', actor: 'p1' });
    expect(hintsOf(pending, 'p1').pirateLine).toMatchObject({
      stuck: true,
      backtrack: false,
      backtrackBlocked: 'phase',
    });
    for (const level of LEVELS) {
      const turn = turnOf(pending, 'p1', level);
      expect(pirateLineMoves(turn), level).toEqual([]);
      const shipMoves = movesIn(seafarersFreeRouteCandidates(turn));
      expect(shipMoves, level).toEqual([]);
    }

    // 3. 對手回合
    const otherTurn = stuckBoard();
    newWindow(otherTurn, 'p2');
    expect(hintsOf(otherTurn, 'p1').pirateLine).toMatchObject({
      stuck: true,
      backtrack: false,
      backtrackBlocked: 'phase',
    });
    for (const level of LEVELS) {
      expect(pirateLineMoves(turnOf(otherTurn, 'p1', level)), level).toEqual([]);
    }
  });
});

describe('backtrack target touching the fortress below W_eff', { timeout: GAME_TIMEOUT }, () => {
  const TARGET_PLAYER = 'p2';

  /**
   * 構造「退回末端船的落點剛好接上堡壘」的盤面：
   * p2 從距堡壘 1 格的前一頂點 `prev` 往旁伸出一條被圍死的分支邊 `detour`，保留接上堡壘的邊 `finishingEdge` 為空。
   * 退回 `detour` 時，`finishingEdge` 是其中一個合法落點（且是唯一能接上堡壘的延伸）。
   */
  function backtrackFortressBoard(warships: number): {
    state: GameState;
    detour: number;
    finishingEdge: number;
    prev: number;
    fortress: number;
    otherTargets: number[];
  } {
    const state = arm(approachBoard(1, started(4), TARGET_PLAYER), TARGET_PLAYER, warships);
    const topo = topologyOf(state);
    const ctx = lineContext(state, TARGET_PLAYER)!;
    const prev = ctx.end!;
    const fortress = pirateIslandsView(state)!.fortresses.find((entry) => entry.player === TARGET_PLAYER)!.vertex;
    const finishingEdge = placements(state, TARGET_PLAYER, 'line')[0]!;
    expect(lineShip(state, TARGET_PLAYER, finishingEdge)).toMatchObject({ kind: 'line', from: prev, to: fortress });

    // 從 prev 找出另一條空海邊當作被圍死的末端分支。
    const model = modelFor(state, TARGET_PLAYER);
    const detour = topo.vertices[prev]!.edges.find(
      (edge) => edge !== finishingEdge && !state.board.roads[edge] && isSeaEdge(model, edge),
    );
    expect(detour).toBeDefined();

    // 將 detour 接在船線末端，並把它的遠端圍死，使船線進入 stuck + backtrack。
    ship(state, TARGET_PLAYER, detour!);
    lineOf(state, TARGET_PLAYER).edges.push(detour!);
    wall(state, TARGET_PLAYER, 'p4');
    newWindow(state, TARGET_PLAYER);
    setHand(state, TARGET_PLAYER, {});

    const targets = movableShips(state, TARGET_PLAYER).find((entry) => entry.edge === detour)?.targets ?? [];
    expect(targets).toContain(finishingEdge);
    const otherTargets = targets.filter((edge) => edge !== finishingEdge);
    return { state, detour: detour!, finishingEdge, prev, fortress, otherTargets };
  }

  for (const level of LEVELS) {
    it(`excludes the fortress-touching backtrack target below W_eff and takes it at W_eff (${level})`, () => {
      const below = backtrackFortressBoard(WANTED[level]! - 1);
      expect(hintsOf(below.state, TARGET_PLAYER).pirateLine).toMatchObject({ stuck: true, backtrack: true });

      // 控制組：規則端本身允許 ship.move 接上堡壘。
      expect(
        applyCommand(
          cloneState(below.state),
          TARGET_PLAYER,
          { type: 'ship.move', from: below.detour, to: below.finishingEdge } as never,
          seededRng(1),
        ).ok,
      ).toBe(true);

      // 戰船不足：admitShip、seafarersActions 與 decide 都不選 finishingEdge。
      expect(admitShip(modelFor(below.state, TARGET_PLAYER), level, below.finishingEdge, below.detour)).toBeNull();
      expect(movesIn(seafarersActions(turnOf(below.state, TARGET_PLAYER, level)))).not.toContainEqual(
        expect.objectContaining({ from: below.detour, to: below.finishingEdge }),
      );
      const belowCmd = decide(below.state, TARGET_PLAYER, level);
      expect(connected(applied(below.state, TARGET_PLAYER, belowCmd), TARGET_PLAYER)).toBe(false);

      // 若把其他可退回落點都堵住、只剩 finishingEdge 可退：戰船不足時完全不退回，不送 ship.move。
      const onlyFortress = cloneState(below.state);
      for (const edge of below.otherTargets) ship(onlyFortress, 'p4', edge);
      newWindow(onlyFortress, TARGET_PLAYER);
      expect(movableShips(onlyFortress, TARGET_PLAYER).find((entry) => entry.edge === below.detour)?.targets).toEqual([
        below.finishingEdge,
      ]);
      expect(pirateLineMoves(turnOf(onlyFortress, TARGET_PLAYER, level))).toEqual([]);
      expect(decide(onlyFortress, TARGET_PLAYER, level).type).not.toBe('ship.move');

      // 戰船達標（W_eff）：admitShip 放行，seafarersActions 與 decide 都退回並直接接上堡壘。
      const ready = backtrackFortressBoard(WANTED[level]!);
      expect(admitShip(modelFor(ready.state, TARGET_PLAYER), level, ready.finishingEdge, ready.detour)).toEqual({
        kind: 'line',
        from: ready.prev,
        to: ready.fortress,
      });
      expect(movesIn(seafarersActions(turnOf(ready.state, TARGET_PLAYER, level)))).toContainEqual(
        expect.objectContaining({ from: ready.detour, to: ready.finishingEdge }),
      );
      const readyCmd = decide(ready.state, TARGET_PLAYER, level);
      expect(readyCmd).toEqual({ type: 'ship.move', from: ready.detour, to: ready.finishingEdge });
      expect(connected(applied(ready.state, TARGET_PLAYER, readyCmd), TARGET_PLAYER)).toBe(true);
    });
  }
});
