/**
 * 海盜巢穴的船線策略與兩個劇本 frame（劇本 bot spec §5.6、切片計畫 SB7a）。船線模型與規則端的比對在
 * `sf-pirate-line-parity.test.ts`；戰船與進攻時機在 SB7b，劇本尚未開放給 bot。
 *
 * - 固定盤面（I9）：計畫與 beachhead、空線起步、重開、`siteBlocked`、`vertexLocked`、自由沿岸船的存量限制、
 *   移船延伸、退回（含停在 beachhead 的例外）、解圍、`seven.steal`、`pirate.gift`。指令都要被 `applyCommand` 接受。
 * - B-POLICY-SEA：真實對局的每一步，船線計畫的下一步、移船與免費路線的候選依指令類型都在 hints 裡。沒有戰船
 *   的船線打不下堡壘，所以對局只跑固定步數、不要求終局。
 *
 * 涵蓋 profile：'sf-pirate-islands-2025'。
 */

import { describe, expect, it } from 'vitest';
import {
  actionHints,
  applyCommand,
  PIRATE_GIFT_FRAME,
  requireProfile,
  RESOURCES,
  seededRng,
  topologyOf,
  type GameState,
  type Resource,
} from '@katan/rules';
import { lineContext, lineShip, pirateIslandsView } from '../../rules/src/modules/seafarers/pirateIslands.ts';
import { movableShips } from '../../rules/src/modules/seafarers/ships.ts';
import { seafarersState } from '../../rules/src/modules/seafarers/state.ts';
import { setHand } from '../../rules/test/helpers.ts';
import { settle } from '../../rules/test/seafarers-helpers.ts';
import { boardModel, isFreeSpot, searchRoads, vertexYield } from '../src/board.ts';
import { economyOf, goldPipsAt, productionValue, type Plan } from '../src/economy.ts';
import { fallbackPolicy } from '../src/fallback.ts';
import { turnContext } from '../src/heuristic.ts';
import { botCommandLimit, createBotPolicy } from '../src/index.ts';
import { botModulesOf } from '../src/modules/registry.ts';
import type { BotModule, Scored, TurnContext } from '../src/modules/types.ts';
import { moduleHints } from '../src/modules/view.ts';
import { seafarersActions, seafarersFreeRouteCandidates } from '../src/modules/seafarers/actions.ts';
import { ISLAND_SETTLEMENT, seafarersPlanStep } from '../src/modules/seafarers/plan.ts';
import { lineRemaining, PIRATE_LINE } from '../src/modules/seafarers/scenarios/pirateIslands.ts';
import { shipsLeft } from '../src/sea.ts';
import type { BotCommand, BotLevel } from '../src/types.ts';
import {
  BOT_WINDOW_COMMAND_LIMIT,
  botSeats,
  cloneState,
  GAME_TIMEOUT,
  mixedLevels,
  runBotGame,
  seedsFor,
  viewFor,
} from './harness.ts';
import { seafarersKit } from './modules/seafarers.ts';
import { createPolicyInstrument } from './policy-instrument.ts';
import {
  attachedBeachheadBoard,
  attachedBoard,
  beachheadBoard,
  buildShip,
  coastalAttachedBoard,
  detourRestartBoard,
  dropLine,
  extend,
  lineOf,
  modelFor,
  newWindow,
  PROFILE,
  placements,
  sailTo,
  started,
  stuckBoard,
  wall,
} from './sf-pirate-line-states.ts';
import { contextOf, decideAndApply, shuffleHands, stageSevenSteal } from './sf-scenario-states.ts';

const LEVELS: readonly BotLevel[] = ['standard', 'easy'];
const modules = (): readonly BotModule[] => botModulesOf(requireProfile(PROFILE));
/** 拿掉某個 economy 鉤子的模組清單（控制組）。 */
const without = (hook: 'siteBlocked' | 'vertexLocked'): BotModule[] =>
  modules().map((module) => ({ ...module, economy: { ...module.economy, [hook]: undefined } }));

const turnOf = (state: GameState, id: string, level: BotLevel = 'standard'): TurnContext =>
  turnContext(viewFor(state, id), contextOf(id), level);
const linePlans = (turn: TurnContext): Plan[] => turn.economy.plans.filter((plan) => plan.kind === PIRATE_LINE);
const shipEdgesIn = (candidates: readonly Scored<BotCommand>[]): number[] =>
  candidates.flatMap(({ item }) => (item.type === 'build.ship' ? [(item as unknown as { edge: number }).edge] : []));
const movesIn = (candidates: readonly Scored<BotCommand>[]): { from: number; to: number }[] =>
  candidates.flatMap(({ item }) => (item.type === 'ship.move' ? [item as unknown as { from: number; to: number }] : []));
const hintsOf = (state: GameState, id: string) => moduleHints(viewFor(state, id).hints, 'seafarers')!;
const player = (state: GameState, id: string) => state.players.find((candidate) => candidate.id === id)!;

/** `id` 的決定，並要求規則端接受。 */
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

/** 打出 Road Building 之後的盤面。 */
function roadBuilding(state: GameState, id: string): GameState {
  const copy = cloneState(state);
  player(copy, id).devCards = ['roadBuilding'];
  return applied(copy, id, { type: 'dev.playRoadBuilding' });
}

const beachheadOf = (state: GameState, id: string): number =>
  pirateIslandsView(state)!.beachheads.find((entry) => entry.player === id)!.vertex;

/** 沿 `ships` 逐艘付費建造；每一艘在規則端都要判定為船線的延伸。 */
function sailPlan(state: GameState, id: string, ships: readonly number[]): GameState {
  let current = state;
  for (const edge of ships) {
    expect(lineShip(current, id, edge).kind, `ship ${edge} of ${JSON.stringify(ships)}`).toBe('line');
    current = buildShip(current, id, edge);
  }
  return current;
}

/** 這些放置裡，放下之後離目標最近的那個還要幾艘船（規則端；重開以空船線計）。 */
function closest(state: GameState, id: string, edges: readonly number[]): number {
  const here = lineContext(state, id)!;
  const fresh = lineContext(state, id, undefined, { start: null, edges: [] })!;
  return Math.min(
    ...edges.map((edge) => {
      const step = lineShip(state, id, edge);
      if (step.kind !== 'line') throw new Error(`edge ${edge} is not a line ship`);
      return (step.restart ? fresh : here).dist[step.to]!;
    }),
  );
}

/**
 * 兩種難度的計畫都從 `firsts` 裡的邊開始、bot 送出那一艘並被接受；路徑是 `firsts` 裡最短的，照著造得到目標。
 */
function followsPlan(state: GameState, id: string, firsts: readonly number[]): void {
  setHand(state, id, { lumber: 1, wool: 1 });
  for (const level of LEVELS) {
    const [plan] = linePlans(turnOf(state, id, level));
    const first = plan!.ships![0]!;
    expect(firsts, level).toContain(first);
    expect(plan!.ships, level).toHaveLength(closest(state, id, firsts) + 1);
    const command = decide(state, id, level);
    expect(command, level).toEqual({ type: 'build.ship', edge: first });
    expect(lineOf(applied(state, id, command), id).edges.at(-1), level).toBe(first);
    expect(lineContext(sailPlan(state, id, plan!.ships!), id)!.end, level).toBe(plan!.vertex);
  }
}

/** `command` 放下的船在規則端是不是船線的延伸。 */
function extendsLine(state: GameState, id: string, command: BotCommand): boolean {
  if (command.type === 'build.ship') {
    return lineShip(state, id, (command as unknown as { edge: number }).edge).kind === 'line';
  }
  if (command.type !== 'ship.move') return false;
  const { from, to } = command as unknown as { from: number; to: number };
  return lineShip(state, id, to, { moving: from }).kind === 'line';
}

describe('the pirate line plan', { timeout: GAME_TIMEOUT }, () => {
  it('sails the shortest path to the beachhead and builds its first ship', () => {
    const state = started(4);
    setHand(state, 'p1', { lumber: 1, wool: 1 });
    const turn = turnOf(state, 'p1');
    const [plan] = linePlans(turn);
    const context = lineContext(state, 'p1')!;
    expect(plan!.vertex).toBe(context.targetVertex);
    expect(plan!.ships).toHaveLength(context.dist[context.end!]!);
    const step = seafarersPlanStep(turn, plan!);
    expect(step).toEqual({ type: 'build.ship', edge: plan!.ships![0] });
    for (const level of LEVELS) expect(extendsLine(state, 'p1', decide(state, 'p1', level)), level).toBe(true);
  });

  it('starts an empty line from a coastal settlement', () => {
    const state = started(4);
    dropLine(state, 'p1');
    newWindow(state, 'p1');
    expect(lineContext(state, 'p1')!.end).toBeNull();
    followsPlan(state, 'p1', placements(state, 'p1', 'line'));
  });

  /** p1 在 `vertex` 多一座村落；預置的那一艘還在，所以可以重開。 */
  const withSettlement = (vertex: number): GameState => {
    const state = started(4);
    settle(state, 'p1', vertex);
    newWindow(state, 'p1');
    return state;
  };

  for (const [label, id, board] of [
    ['from a settlement closer to the beachhead', 'p1', () => withSettlement(17)],
    ['along a detour through the old start', 'p2', detourRestartBoard],
  ] as const) {
    it(`restarts the line ${label}`, () => {
      const state = board();
      const restarts = placements(state, id, 'restart');
      const plain = placements(state, id, 'line');
      expect(plain.length).toBeGreaterThan(0);
      expect(closest(state, id, restarts)).toBeLessThan(closest(state, id, plain));
      followsPlan(state, id, restarts);
    });
  }

  it('has a restart on the detour board that the current line cannot measure', () => {
    const state = detourRestartBoard();
    const { dist } = lineContext(state, 'p2')!;
    const unmeasured = placements(state, 'p2', 'restart').filter((edge) => {
      const step = lineShip(state, 'p2', edge);
      return step.kind === 'line' && dist[step.to]! < 0;
    });
    expect(unmeasured.length).toBeGreaterThan(0);
  });

  it('keeps the plain extension when a restart is only just as close', () => {
    const state = withSettlement(20);
    const restarts = placements(state, 'p1', 'restart');
    const plain = placements(state, 'p1', 'line');
    expect(closest(state, 'p1', restarts)).toBe(closest(state, 'p1', plain));
    followsPlan(state, 'p1', plain);
  });

  it('builds the beachhead settlement once the line is there, then sails on to the fortress', () => {
    const state = sailTo(started(4), 'p1', 'fortress');
    newWindow(state, 'p1');
    const beachhead = pirateIslandsView(state)!.beachheads.find((entry) => entry.player === 'p1')!.vertex;
    setHand(state, 'p1', { lumber: 1, brick: 1, wool: 1, grain: 1 });
    const turn = turnOf(state, 'p1');
    expect(hintsOf(state, 'p1').pirateLine!.next).toBe('fortress');
    expect(actionHints(state, 'p1').legalSettlements).toContain(beachhead);
    expect(linePlans(turn)).toEqual([expect.objectContaining({ vertex: beachhead, ships: [], immediate: true })]);
    const settlement = { type: 'build.settlement', vertex: beachhead };
    expect(seafarersPlanStep(turn, linePlans(turn)[0]!)).toEqual(settlement);
    for (const level of LEVELS) expect(decide(state, 'p1', level), level).toEqual(settlement);

    const built = applied(state, 'p1', settlement as BotCommand);
    const after = linePlans(turnOf(built, 'p1'));
    expect(after).toHaveLength(1);
    expect(after[0]!.vertex).toBe(lineContext(built, 'p1')!.targetVertex);
    expect(after[0]!.ships!.length).toBeGreaterThan(0);
  });

  it('plans from the projection on somebody else turn', () => {
    const state = started(4);
    newWindow(state, 'p2');
    expect(actionHints(state, 'p1').modules!.seafarers).toMatchObject({ legalShips: [] });
    const [plan] = linePlans(turnOf(state, 'p1'));
    expect(plan!.ships!.length).toBeGreaterThan(0);
  });

  it('drops the plan in its own action window when the pirate blocks every first step', () => {
    const state = started(4);
    const first = placements(state, 'p1', 'line');
    const topo = topologyOf(state);
    // 海盜放到某個格上，讓所有延伸邊都貼著它。
    const pirate = topo.hexes.findIndex((_, hex) => first.every((edge) => topo.edges[edge]!.hexes.includes(hex)));
    expect(pirate).toBeGreaterThanOrEqual(0);
    state.board.pirate = pirate;
    newWindow(state, 'p1');
    expect(placements(state, 'p1', 'line')).toEqual([]);
    expect(linePlans(turnOf(state, 'p1'))).toEqual([]);
    // 別人的回合不看海盜（它每次擲骰都會移動）。
    newWindow(state, 'p2');
    expect(linePlans(turnOf(state, 'p1'))).toHaveLength(1);
  });

  it('produces no island settlement plan', () => {
    // 自由船沿岸拉遠之後，有些東島路口用船比用路近：一般劇本會為它產生島嶼聚落計畫。
    let state = started(4);
    for (let i = 0; i < 3; i++) {
      const free = placements(state, 'p1', 'free')[0];
      if (free === undefined) break;
      state = buildShip(state, 'p1', free);
      newWindow(state, 'p1');
      for (const level of LEVELS) {
        const plans = turnOf(state, 'p1', level).economy.plans;
        expect(plans.filter((plan) => plan.kind === ISLAND_SETTLEMENT), `${level} after ${i + 1} ships`).toEqual([]);
      }
    }
  });

  it('never targets the beachhead with a general plan, although it stays a legal immediate build', () => {
    // 收復的堡壘可以修路接到 beachhead；船線沒到之前那裡不能蓋。
    let state = started(4);
    const id = 'p3';
    pirateIslandsView(state)!.fortresses.find((entry) => entry.player === id)!.lairs = 0;
    const beachhead = pirateIslandsView(state)!.beachheads.find((entry) => entry.player === id)!.vertex;
    const distance = (board: GameState): number => searchRoads(modelFor(board, id), id, 3).distance[beachhead]!;
    for (let step = 0; step < 2; step++) {
      newWindow(state, id);
      setHand(state, id, { lumber: 1, brick: 1 });
      const before = distance(state);
      const edge = actionHints(state, id).legalRoads.find(
        (candidate) => distance(applied(state, id, { type: 'build.road', edge: candidate })) < before,
      )!;
      state = applied(state, id, { type: 'build.road', edge });
    }
    newWindow(state, id);
    expect(distance(state)).toBe(1);
    const view = viewFor(state, id);
    const open = boardModel(view, id, without('siteBlocked'));
    const blocked = boardModel(view, id, modules());
    const targets = (plans: readonly Plan[]) => plans.filter((plan) => plan.kind === 'settlement').map((plan) => plan.vertex);
    expect(targets(economyOf(open).plans)).toContain(beachhead);
    expect(isFreeSpot(open, beachhead)).toBe(true);
    expect(isFreeSpot(blocked, beachhead)).toBe(false);
    expect(targets(economyOf(blocked).plans)).not.toContain(beachhead);
    // 海盜群島上其他路口也一樣擋掉。
    const islands = state.board.layout.islands;
    for (const vertex of targets(economyOf(blocked).plans)) {
      const land = topologyOf(state).vertices[vertex!]!.hexes.filter((hex) => state.board.layout.terrain[hex] !== 'sea');
      expect(land.every((hex) => islands[hex] === 1), `plan vertex ${vertex}`).toBe(true);
    }
  });
});

describe('uncaptured fortresses produce nothing for the bot', { timeout: GAME_TIMEOUT }, () => {
  // 固定版圖的堡壘：4 與 112 只鄰接金礦（由 `goldPipsAt` 計價），77 與 27 鄰接一般資源格（`vertexYield`）。
  for (const [players, vertex, source] of [
    [3, 4, 'gold'],
    [4, 112, 'gold'],
    [4, 4, 'gold'],
    [4, 77, 'land'],
    [4, 27, 'land'],
  ] as const) {
    it(`vertex ${vertex} (${players} players, next to ${source})`, () => {
      const state = started(players);
      const fortress = pirateIslandsView(state)!.fortresses.find((entry) => entry.vertex === vertex)!;
      const owner = fortress.player;
      // 主人的另一座建築（預置村落）改成城市，唯一能升級的就剩堡壘。
      const home = state.board.buildings.findIndex((building, at) => building?.player === owner && at !== vertex);
      state.board.buildings[home]!.city = true;
      const other = state.players.find((candidate) => candidate.id !== owner)!.id;
      const check = (board: GameState, label: string) => {
        const turns = { other, own: owner };
        return Object.entries(turns).map(([whose, id]) => {
          newWindow(board, id);
          const turn = turnOf(board, owner);
          return {
            label: `${label} ${whose}`,
            gold: goldPipsAt(turn.model, vertex),
            yields: RESOURCES.reduce((sum, resource) => sum + vertexYield(turn.model, vertex)[resource], 0),
            value: productionValue(turn.model, vertex, turn.economy.weights),
            city: turn.economy.plans.find((plan) => plan.kind === 'city')?.vertex ?? null,
          };
        });
      };
      /** 別人的模型看同一座堡壘：金礦點數與資源產能。 */
      const watched = (board: GameState) => {
        const { model } = turnOf(board, other);
        return {
          gold: goldPipsAt(model, vertex),
          yields: RESOURCES.reduce((sum, resource) => sum + vertexYield(model, vertex)[resource], 0),
        };
      };
      for (const seen of check(state, 'locked')) {
        expect(seen, seen.label).toMatchObject({ gold: 0, yields: 0, value: 0, city: null });
      }
      expect(watched(state)).toEqual({ gold: 0, yields: 0 });
      // 控制組：沒有鉤子時別人的回合會替堡壘訂城市計畫，金礦也算產能。
      newWindow(state, other);
      const bare = boardModel(viewFor(state, owner), owner, without('vertexLocked'));
      const produced = (model: typeof bare): number =>
        source === 'gold'
          ? goldPipsAt(model, vertex)
          : RESOURCES.reduce((sum, resource) => sum + vertexYield(model, vertex)[resource], 0);
      expect(produced(bare)).toBeGreaterThan(0);
      expect(economyOf(bare).plans.find((plan) => plan.kind === 'city')?.vertex).toBe(vertex);

      fortress.lairs = 0;
      const [onOther, onOwn] = check(state, 'captured');
      for (const seen of [onOther!, onOwn!]) {
        expect(source === 'gold' ? seen.gold : seen.yields, seen.label).toBeGreaterThan(0);
        expect(seen.value, seen.label).toBeGreaterThan(0);
        expect(seen.city, seen.label).toBe(vertex);
      }
      expect(watched(state)[source === 'gold' ? 'gold' : 'yields']).toBeGreaterThan(0);
    });
  }

  it('adds no hook to the board model when no module provides one', () => {
    const state = started(4);
    expect('vertexLocked' in boardModel(viewFor(state, 'p1'), 'p1')).toBe(false);
    expect('vertexLocked' in boardModel(viewFor(state, 'p1'), 'p1', without('vertexLocked'))).toBe(false);
    expect('vertexLocked' in boardModel(viewFor(state, 'p1'), 'p1', modules())).toBe(true);
  });
});

describe('free coastal ships need spare ships', { timeout: GAME_TIMEOUT }, () => {
  /** 3 人局的 p2：沿岸有足夠的空間造自由船。 */
  const SAILOR = 'p2';
  /** 完成船線還需要的船：到 beachhead 的距離加上固定版圖上 beachhead 到堡壘的 3 艘。 */
  const remaining = (state: GameState): number => {
    const context = lineContext(state, SAILOR)!;
    return context.dist[context.end!]! + 3;
  };
  const stock = (state: GameState): number => shipsLeft(modelFor(state, SAILOR));

  /** 沿岸造自由船，直到存量剛好是「還需要的船 + `spare`」。 */
  function withSpare(spare: number): GameState {
    let state = started(3);
    while (stock(state) > remaining(state) + spare) {
      const open = placements(state, SAILOR, 'free');
      // 取造完之後空間最多的一條，免得走進死路。
      const room = (edge: number): number => placements(buildShip(state, SAILOR, edge), SAILOR, 'free').length;
      state = buildShip(state, SAILOR, open.sort((a, b) => room(b) - room(a) || a - b)[0]!);
    }
    expect(stock(state)).toBe(remaining(state) + spare);
    newWindow(state, SAILOR);
    return state;
  }

  it('treats a walled line as unreachable and keeps every free coastal ship back', () => {
    const state = stuckBoard();
    const free = placements(state, 'p1', 'free');
    expect(free.length).toBeGreaterThan(0);
    expect(lineRemaining(modelFor(state, 'p1'), 'p1')).toBe(Infinity);
    for (const board of [state, roadBuilding(state, 'p1')]) {
      const stage = board.pending?.kind ?? 'action';
      expect(hintsOf(board, 'p1').legalShips, stage).toEqual(expect.arrayContaining(free));
      for (const level of LEVELS) {
        const ships = shipEdgesIn(seafarersFreeRouteCandidates(turnOf(board, 'p1', level)));
        expect(ships.filter((edge) => free.includes(edge)), `${stage} ${level}`).toEqual([]);
      }
    }
  });

  // 規則表的 6 + 3 含預置的那一艘（beachhead 那一段還要 5 艘）。
  it('starts with eight ships still needed', () => {
    expect(lineRemaining(modelFor(started(3), SAILOR), SAILOR)).toBe(8);
    expect(remaining(started(3))).toBe(8);
  });

  for (const [spare, listed] of [
    [3, true],
    [2, false],
  ] as const) {
    it(`${listed ? 'lists' : 'omits'} free coastal ships with ${spare} ships to spare`, () => {
      const state = withSpare(spare);
      const line = new Set(placements(state, SAILOR, 'line'));
      const free = placements(state, SAILOR, 'free');
      expect(free.length).toBeGreaterThan(0);
      expect(line.size).toBeGreaterThan(0);
      for (const board of [state, roadBuilding(state, SAILOR)]) {
        const stage = board.pending?.kind ?? 'action';
        for (const level of LEVELS) {
          const candidates = seafarersFreeRouteCandidates(turnOf(board, SAILOR, level));
          const ships = shipEdgesIn(candidates);
          expect(ships.filter((edge) => line.has(edge)).length, `${stage} ${level}: line ships`).toBeGreaterThan(0);
          const listedFree = ships.filter((edge) => free.includes(edge));
          if (listed) expect(listedFree.sort((a, b) => a - b), `${stage} ${level}`).toEqual(free);
          else expect(listedFree, `${stage} ${level}`).toEqual([]);
          // 延伸排在自由船之前；自由船沒有接近分數。
          for (const { item, score } of candidates) {
            if (item.type !== 'build.ship') continue;
            if (line.has((item as unknown as { edge: number }).edge)) expect(score).toBeGreaterThan(50);
            else expect(score).toBe(0);
          }
        }
      }
      // 免費路線送出的指令被規則端接受。
      for (const level of LEVELS) decide(roadBuilding(state, SAILOR), SAILOR, level);
      // 付費入口只有船線計畫，它只列延伸。
      const paid = cloneState(state);
      setHand(paid, SAILOR, { lumber: 1, wool: 1 });
      for (const level of LEVELS) {
        const turn = turnOf(paid, SAILOR, level);
        const [plan] = linePlans(turn);
        expect(line.has(plan!.ships![0]!), level).toBe(true);
        expect(shipEdgesIn(seafarersActions(turn)), level).toEqual([]);
        const command = decide(paid, SAILOR, level);
        if (command.type === 'build.ship') expect(extendsLine(paid, SAILOR, command), level).toBe(true);
      }
    });
  }
});

describe('moving ships along the pirate line', { timeout: GAME_TIMEOUT }, () => {
  /** 兩艘照指令造出的自由沿岸船；可移動的那艘既有延伸的目標，也有自由的目標。 */
  function movableFree(): { state: GameState; free: number } {
    const base = started(3);
    for (const first of placements(base, 'p2', 'free')) {
      const one = buildShip(base, 'p2', first);
      for (const free of placements(one, 'p2', 'free')) {
        const state = buildShip(one, 'p2', free);
        newWindow(state, 'p2');
        const movable = movableShips(state, 'p2');
        const kinds = movable.flatMap((entry) =>
          entry.targets.map((to) => lineShip(state, 'p2', to, { moving: entry.edge }).kind),
        );
        if (movable.length === 1 && kinds.includes('line') && kinds.includes('free')) {
          setHand(state, 'p2', {});
          return { state, free: movable[0]!.edge };
        }
      }
    }
    throw new Error('no movable free ship');
  }

  it('moves a free ship onto the line and offers no other ship move', () => {
    const { state, free } = movableFree();
    for (const level of LEVELS) {
      const moves = movesIn(seafarersActions(turnOf(state, 'p2', level)));
      expect(moves.length, level).toBeGreaterThan(0);
      for (const move of moves) expect(extendsLine(state, 'p2', { type: 'ship.move', ...move } as BotCommand)).toBe(true);
      const command = decide(state, 'p2', level);
      expect(command, level).toMatchObject({ type: 'ship.move', from: free });
      expect(extendsLine(state, 'p2', command), level).toBe(true);
    }
  });

  it('does not move away the only ship of a settlement it can pay for right now', () => {
    const state = buildShip(extend(started(4), 'p1', 1), 'p1', 20);
    newWindow(state, 'p1');
    expect(actionHints(state, 'p1').legalSettlements).toEqual([17]);
    setHand(state, 'p1', {});
    const poor = movesIn(seafarersActions(turnOf(state, 'p1')));
    expect(poor).toContainEqual(expect.objectContaining({ from: 20, to: 17 }));
    setHand(state, 'p1', { lumber: 1, brick: 1, wool: 1, grain: 1 });
    expect(movesIn(seafarersActions(turnOf(state, 'p1'))).filter((move) => move.from === 20)).toEqual([]);
    for (const level of LEVELS) expect(decide(state, 'p1', level), level).toEqual({ type: 'build.settlement', vertex: 17 });
  });

  it('backs the end ship out of a dead end, onto a strict extension when there is one', () => {
    const state = stuckBoard();
    const last = lineOf(state, 'p1').edges.at(-1)!;
    expect(hintsOf(state, 'p1').pirateLine).toMatchObject({ stuck: true, backtrack: true });
    const targets = movableShips(state, 'p1').find((entry) => entry.edge === last)!.targets;
    const extensions = targets.filter((to) => lineShip(state, 'p1', to, { moving: last }).kind === 'line');
    expect(extensions.length).toBeGreaterThan(0);
    expect(extensions.length).toBeLessThan(targets.length);
    for (const level of LEVELS) {
      const command = decide(state, 'p1', level) as unknown as { type: string; from: number; to: number };
      expect(command, level).toMatchObject({ type: 'ship.move', from: last });
      expect(extensions, level).toContain(command.to);
    }
  });

  it('backs out to a free coastal edge when no extension exists', () => {
    const state = stuckBoard();
    const last = lineOf(state, 'p1').edges.at(-1)!;
    const targetsOf = () => movableShips(state, 'p1').find((entry) => entry.edge === last)!.targets;
    // 把能延伸的落點也堵住，只剩自由落點。
    for (const to of targetsOf()) {
      if (lineShip(state, 'p1', to, { moving: last }).kind === 'line') state.board.roads[to] = { player: 'p4', ship: true };
    }
    const targets = targetsOf();
    expect(targets.every((to) => lineShip(state, 'p1', to, { moving: last }).kind === 'free')).toBe(true);
    for (const level of LEVELS) {
      const command = decide(state, 'p1', level) as unknown as { type: string; from: number; to: number };
      expect(command, level).toMatchObject({ type: 'ship.move', from: last });
      expect(targets, level).toContain(command.to);
    }
  });

  /**
   * 一個行動視窗：停在 beachhead、往堡壘走不通。bot 送出的指令都被接受，不移任何船線上的船；回傳盤面。
   */
  function parkedWindow(from: GameState, level: BotLevel, hand: Partial<Record<Resource, number>>): GameState {
    let state = cloneState(from);
    newWindow(state, 'p1');
    state.offers = [];
    setHand(state, 'p1', hand);
    const edges = lineOf(state, 'p1').edges.slice();
    expect(hintsOf(state, 'p1').pirateLine, level).toMatchObject({
      next: 'fortress',
      end: beachheadOf(state, 'p1'),
      stuck: true,
      backtrack: true,
    });
    expect(movesIn(seafarersActions(turnOf(state, 'p1', level))), level).toEqual([]);
    const policy = createBotPolicy(level);
    for (let step = 0; step < 8; step++) {
      const command = policy.decide(viewFor(state, 'p1'), contextOf('p1'));
      if (!command || command.type === 'turn.end') break;
      expect(command.type, level).not.toBe('ship.move');
      state = applied(state, 'p1', command);
      expect(lineOf(state, 'p1').edges, level).toEqual(edges);
      // 報價之後要等別人回應。
      if (command.type === 'trade.offer') break;
    }
    return state;
  }

  for (const level of LEVELS) {
    it(`keeps the end ship on a walled beachhead, before and after settling it (${level})`, () => {
      let state = beachheadBoard();
      const settlement = { type: 'build.settlement', vertex: beachheadOf(state, 'p1') } as const;
      for (const hand of [{}, { lumber: 1, wool: 1 }]) state = parkedWindow(state, level, hand);

      newWindow(state, 'p1');
      state.offers = [];
      setHand(state, 'p1', { lumber: 1, brick: 1, wool: 1, grain: 1 });
      const command = decide(state, 'p1', level);
      expect(command).toEqual(settlement);
      state = applied(state, 'p1', command);

      for (const hand of [{ lumber: 1, wool: 1 }, {}]) state = parkedWindow(state, level, hand);
    });
  }

  it('still frees an attached end on the beachhead', () => {
    const { state, spare, end } = attachedBeachheadBoard();
    expect(hintsOf(state, 'p1').pirateLine).toMatchObject({
      next: 'fortress',
      end: beachheadOf(state, 'p1'),
      stuck: true,
      backtrackBlocked: 'attached',
    });
    for (const level of LEVELS) {
      const command = decide(state, 'p1', level) as unknown as { type: string; from: number; to: number };
      expect(command, level).toMatchObject({ type: 'ship.move', from: spare });
      expect(topologyOf(state).edges[command.to]!.vertices, level).not.toContain(end);
    }
  });

  it('still backs out of a dead end past the beachhead', () => {
    const state = extend(sailTo(started(4), 'p1', 'fortress'), 'p1', 1);
    const end = wall(state, 'p1', 'p4');
    newWindow(state, 'p1');
    expect(end).not.toBe(beachheadOf(state, 'p1'));
    expect(hintsOf(state, 'p1').pirateLine).toMatchObject({ next: 'fortress', stuck: true, backtrack: true });
    const last = lineOf(state, 'p1').edges.at(-1)!;
    for (const level of LEVELS) {
      expect(decide(state, 'p1', level), level).toMatchObject({ type: 'ship.move', from: last });
    }
  });

  it('does not move an attached ship onto another edge of the same end', () => {
    const { state, spare, end } = coastalAttachedBoard();
    const targets = movableShips(state, 'p1').find((entry) => entry.edge === spare)!.targets;
    // 解圍的船唯一的落點還是碰著端點：不送船線步驟。
    expect(targets.length).toBeGreaterThan(0);
    for (const to of targets) expect(topologyOf(state).edges[to]!.vertices).toContain(end);
    expect(hintsOf(state, 'p1').pirateLine).toMatchObject({ end, stuck: true, backtrackBlocked: 'attached' });
    for (const level of LEVELS) {
      expect(movesIn(seafarersActions(turnOf(state, 'p1', level))), level).toEqual([]);
      expect(decide(state, 'p1', level).type, level).not.toBe('ship.move');
    }
  });

  /** 以規則端指令走到 p1 的下一個行動階段（海盜在框外，其他人只做保底義務），再清掉 p1 的手牌。 */
  function nextTurn(state: GameState): GameState {
    const rng = seededRng(5);
    let current = applied(state, 'p1', { type: 'turn.end' });
    for (let step = 0; step < 60; step++) {
      if (current.turn.seat === 0 && current.turn.phase === 'action' && !current.pending) {
        setHand(current, 'p1', {});
        return current;
      }
      let moved = false;
      for (const seat of current.players) {
        const command = fallbackPolicy.decide(viewFor(current, seat.id), contextOf(seat.id));
        if (!command) continue;
        const outcome = applyCommand(current, seat.id, command, rng);
        expect(outcome.ok, JSON.stringify(command)).toBe(true);
        if (outcome.ok) current = outcome.state;
        moved = true;
        break;
      }
      expect(moved).toBe(true);
    }
    throw new Error('p1 never got another turn');
  }

  for (const reopens of [false, true]) {
    it(`first frees an attached end, then ${reopens ? 'sails on' : 'backs out'} the next turn`, () => {
      for (const level of LEVELS) {
        const { state, spare, last, end } = attachedBoard(reopens);
        expect(hintsOf(state, 'p1').pirateLine).toMatchObject({ stuck: true, backtrack: false, backtrackBlocked: 'attached' });
        const first = decide(state, 'p1', level) as unknown as { type: string; from: number; to: number };
        expect(first, level).toMatchObject({ type: 'ship.move', from: spare });
        expect(topologyOf(state).edges[first.to]!.vertices, level).not.toContain(end);

        const after = nextTurn(applied(state, 'p1', first as unknown as BotCommand));
        expect(lineContext(after, 'p1')!.dist[end]! >= 0).toBe(reopens);
        const second = decide(after, 'p1', level) as unknown as { type: string; from: number };
        if (reopens) {
          expect(extendsLine(after, 'p1', second as unknown as BotCommand), `${level} ${JSON.stringify(second)}`).toBe(true);
          expect(lineContext(applied(after, 'p1', second as unknown as BotCommand), 'p1')!.line.edges).toHaveLength(4);
        } else {
          expect(second, level).toMatchObject({ type: 'ship.move', from: last });
        }
      }
    });
  }

  for (const [reason, arrange] of [
    ['moved', (state: GameState) => void (seafarersState(state).moved = true)],
    ['builtThisTurn', (state: GameState) => void seafarersState(state).built.push(lineOf(state, 'p1').edges.at(-1)!)],
    [
      'pirate',
      (state: GameState) => {
        state.board.pirate = topologyOf(state).edges[lineOf(state, 'p1').edges.at(-1)!]!.hexes[0]!;
      },
    ],
  ] as const) {
    it(`sends no line step while the backtrack is blocked by ${reason}`, () => {
      const state = stuckBoard();
      arrange(state);
      expect(hintsOf(state, 'p1').pirateLine!.backtrackBlocked).toBe(reason);
      setHand(state, 'p1', { lumber: 1, wool: 1 });
      for (const level of LEVELS) {
        const turn = turnOf(state, 'p1', level);
        expect(movesIn(seafarersActions(turn)), level).toEqual([]);
        expect(linePlans(turn), level).toEqual([]);
        expect(['ship.move', 'build.ship'], level).not.toContain(decide(state, 'p1', level).type);
      }
    });
  }
});

describe('pirate islands frames', { timeout: GAME_TIMEOUT }, () => {
  /** 以包裝過的模組決定，回傳指令與是不是策略作答。 */
  function strategic(state: GameState, id: string, level: BotLevel) {
    const instrument = createPolicyInstrument();
    const policy = createBotPolicy(level, { modules: instrument.wrap(modules()) });
    const command = decideAndApply(cloneState(state), policy, id, `${level} ${id}`)!;
    return { command, hook: instrument.observe({ actor: id, command }) };
  }

  /** p1 擲出 7；p3、p4 各多一座村落（分數最高），手牌張數依 `cards`。 */
  function sevenBoard(cards: Record<string, number>): GameState {
    const state = started(4);
    const topo = topologyOf(state);
    for (const id of ['p3', 'p4']) {
      const vertex = topo.vertices.findIndex(
        (info, at) =>
          !state.board.buildings[at] &&
          info.hexes.some((hex) => state.board.layout.islands[hex] === 1) &&
          info.edges.every((edge) => topo.edges[edge]!.vertices.every((near) => !state.board.buildings[near])),
      );
      settle(state, id, vertex);
    }
    for (const [id, amount] of Object.entries(cards)) setHand(state, id, { ore: amount });
    stageSevenSteal(state, false);
    return state;
  }

  it('steals from the opponent with the highest score, then the larger hand', () => {
    for (const [cards, victim] of [
      [{ p2: 5, p3: 1, p4: 3 }, 'p4'],
      [{ p2: 5, p3: 3, p4: 1 }, 'p3'],
      [{ p2: 5, p3: 0, p4: 1 }, 'p4'],
    ] as const) {
      const state = sevenBoard(cards);
      const scores = Object.fromEntries(viewFor(state, 'p1').players.map((entry) => [entry.id, entry.publicScore]));
      expect(scores.p3).toBe(scores.p4);
      expect(scores.p3).toBeGreaterThan(scores.p2!);
      for (const level of LEVELS) {
        expect(strategic(state, 'p1', level), `${level} ${JSON.stringify(cards)}`).toEqual({
          command: { type: 'seven.steal', victim },
          hook: 'answerFrame',
        });
      }
    }
  });

  it('skips the steal when nobody has cards', () => {
    const state = sevenBoard({});
    stageSevenSteal(state, true);
    for (const level of LEVELS) {
      expect(strategic(state, 'p1', level), level).toEqual({
        command: { type: 'seven.steal', victim: null },
        hook: 'answerFrame',
      });
    }
  });

  /** p2（不是行動者）打贏海盜，手上只缺 `missing`。 */
  function giftBoard(missing: Resource): GameState {
    const state = started(4);
    shuffleHands(state, seededRng(1));
    const hand = { lumber: 3, brick: 3, wool: 3, grain: 3, ore: 3, [missing]: 0 };
    setHand(state, 'p2', hand);
    state.pending = { kind: PIRATE_GIFT_FRAME, module: 'seafarers', responders: ['p2'], data: { strength: 1 } };
    return state;
  }

  it('takes the resource its plans are missing', () => {
    const state = giftBoard('grain');
    // 控制組：保底拿清單第一項（lumber）。
    expect(fallbackPolicy.decide(viewFor(state, 'p2'), contextOf('p2'))).toEqual({ type: 'pirate.gift', resource: 'lumber' });
    for (const level of LEVELS) {
      expect(strategic(state, 'p2', level), level).toEqual({
        command: { type: 'pirate.gift', resource: 'grain' },
        hook: 'answerFrame',
      });
    }
  });

  it('only takes what the supply still holds', () => {
    const state = giftBoard('grain');
    state.bank.grain = 0;
    state.bank.lumber = 0;
    for (const level of LEVELS) {
      const { command, hook } = strategic(state, 'p2', level);
      expect(hook, level).toBe('answerFrame');
      expect(['brick', 'wool', 'ore'], level).toContain((command as unknown as { resource: string }).resource);
    }
  });

  it('answers nothing for another winner', () => {
    const state = giftBoard('grain');
    for (const level of LEVELS) {
      expect(createBotPolicy(level).decide(viewFor(state, 'p3'), contextOf('p3')), level).toBeNull();
    }
  });
});

declare const console: { log(...args: unknown[]): void };

/** B-POLICY-SEA：行動者此刻的計畫下一步與候選，依指令類型核對 hints。回傳問題描述與核對過的指令數。 */
function seaProblems(state: GameState, level: BotLevel, checked: Record<string, number>): string[] {
  if (state.result) return [];
  const pending = state.pending;
  const id = pending?.kind === 'freeRoads' ? pending.actor : state.players[state.turn.seat]!.id;
  if (state.turn.phase !== 'action' || (pending && pending.kind !== 'freeRoads')) return [];
  const turn = turnOf(state, id, level);
  const hints = moduleHints(turn.view.hints, 'seafarers')!;
  const commands: BotCommand[] = [
    ...(pending ? [] : linePlans(turn).flatMap((plan) => seafarersPlanStep(turn, plan) ?? [])),
    ...(pending ? [] : seafarersActions(turn).map((candidate) => candidate.item)),
    ...seafarersFreeRouteCandidates(turn).map((candidate) => candidate.item),
  ];
  const problems: string[] = [];
  // 行動階段有船線計畫時，它的下一步一定做得了（`legalShips`、`legalSettlements`）。
  if (!pending) {
    for (const plan of linePlans(turn)) {
      if (!seafarersPlanStep(turn, plan)) problems.push(`${id}: plan without a legal step ${JSON.stringify(plan)}`);
    }
  }
  for (const command of commands) {
    const { edge, from, to } = command as unknown as { edge: number; from: number; to: number };
    let legal = true;
    if (command.type === 'build.ship') legal = hints.legalShips.includes(edge);
    else if (command.type === 'ship.move') {
      legal = hints.movableShips.some((entry) => entry.edge === from && entry.targets.includes(to));
    } else continue;
    checked[command.type] = (checked[command.type] ?? 0) + 1;
    if (!legal) problems.push(`${id}: illegal ${JSON.stringify(command)}`);
  }
  return problems;
}

describe('pirate islands games before the warships (B-POLICY-SEA)', () => {
  const profile = requireProfile(PROFILE);
  const STEPS = 600;
  for (const players of profile.playerCounts) {
    for (const seed of seedsFor(profile)) {
      it(
        `only proposes legal line commands (${players} players, seed ${seed})`,
        () => {
          const instrument = createPolicyInstrument();
          const wrapped = instrument.wrap(modules());
          const problems: string[] = [];
          const checked: Record<string, number> = {};
          const beachheads = new Set<string>();
          const run = runBotGame({
            seats: botSeats(mixedLevels(players, seed), (level) => createBotPolicy(level, { modules: wrapped })),
            seed,
            profileId: PROFILE,
            maxSteps: STEPS,
            watchdogRolls: null,
            kits: [seafarersKit],
            onDecision: (_state, decision) => void instrument.observe(decision),
            onStep: ({ after, level }) => {
              problems.push(...seaProblems(after, level, checked).map((problem) => `seq ${after.seq} ${problem}`));
              for (const entry of pirateIslandsView(after)!.beachheads) {
                if (after.board.buildings[entry.vertex]) beachheads.add(entry.player);
              }
            },
          });
          const label = `${players}p seed ${seed}`;
          expect(run.failure, `${label}: ${JSON.stringify(run.failure)}`).toBeNull();
          expect(run.stuck, label).toBeNull();
          expect(run.idleFallbacks, label).toEqual([]);
          expect(run.conservation, label).toEqual([]);
          expect(run.maxWindowCommands, label).toBeLessThanOrEqual(botCommandLimit(profile, BOT_WINDOW_COMMAND_LIMIT));
          expect(run.steps, label).toBe(STEPS);
          expect(problems.slice(0, 5), label).toEqual([]);
          console.log(`B-POLICY-SEA ${PROFILE} ${label}: ${JSON.stringify(checked)}`);
          expect(checked['build.ship'], label).toBeGreaterThan(0);
          // bot 沿船線到得了 beachhead 並在那裡蓋村落。
          expect(beachheads.size, label).toBeGreaterThan(0);
          const steals = instrument.tally()['seven.steal'];
          expect(steals?.total, label).toBeGreaterThan(0);
          expect(steals?.strategy, label).toBe(steals?.total);
        },
        GAME_TIMEOUT,
      );
    }
  }
});
