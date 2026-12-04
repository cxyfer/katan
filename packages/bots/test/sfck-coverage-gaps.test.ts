/**
 * 補齊 SF+CK 與 Seafarers 覆蓋空洞的固定盤面確定性單元測試（SB0a／SB7b 審查追蹤）：
 *
 * 56 局 `sf-golden` 實測盤點（`sf-new-shores*` 28 局 + `sf-ck-new-shores*` 28 局）：
 * - SFCK `knight.chasePirate`：0 次（`sfck-game.test.ts` 10 種子 40 局亦為 0 次，僅 `sfck-fuzz.test.ts` 擾動狀態與 `sfck-strategy.test.ts` 覆蓋）。
 * - `sfckRobberTargets` 的 `'pirate'` 與 `'robber'` 分支：56 局 `sf-golden` 各 0 次（365 次 SFCK `pending.moveRobber` 全數為 `'either'`）。
 * - 擲骰前出騎士移海盜（`dev.playKnight`）：在 SFCK 因 C&K 停用 `dev.playKnight` 且 `knight.chasePirate` 僅限 `action` 階段而為 0 次（規則不允許）；
 *   在純 SF（`sf-new-shores*`）的 56 局 `sf-golden` 已實際走到 9 次（全由策略送出）。
 *
 * 本檔在確定性固定盤面上鎖住上述路徑，並明確驗證指令是由**策略**（而非保底 `fallbackPolicy`／`fallbackDecision`）選出且被規則引擎接受。
 */

import { describe, expect, it } from 'vitest';
import {
  actionHints,
  applyCommand,
  getProfile,
  projectGame,
  seededRng,
  topologyOf,
  type Command,
  type GameState,
  type GameView,
} from '@katan/rules';
import { actCk, addKnight, edgeBetween, rollRng, TRADE } from '../../rules/test/ck-helpers.ts';
import { act, scriptedRng, setHand } from '../../rules/test/helpers.ts';
import { corner, emptySeafarersGame, hex, settle, ship, side } from '../../rules/test/seafarers-helpers.ts';
import { afterFirstAttack, emptySfckGame } from '../../rules/test/sfck-helpers.ts';
import { banditChoice, banditTargets, defaultBanditTargets } from '../src/base/robber.ts';
import { boardModel } from '../src/board.ts';
import { fallbackDecision, fallbackPolicy } from '../src/fallback.ts';
import { turnContext } from '../src/heuristic.ts';
import { botModulesOf } from '../src/index.ts';
import { seafarersPreroll } from '../src/modules/seafarers/bandit.ts';
import { sfckActions } from '../src/modules/seafarersCitiesKnights/chase.ts';
import { sfckRobberTargets } from '../src/modules/seafarersCitiesKnights/targets.ts';
import { SEAFARERS_CITIES_KNIGHTS, sfckBandit } from '../src/modules/seafarersCitiesKnights/view.ts';
import type { BotModule, TurnContext } from '../src/modules/types.ts';
import { createBotPolicy } from '../src/policy.ts';
import { searchShips } from '../src/sea.ts';
import type { BotCommand, BotContext, BotLevel } from '../src/types.ts';

const SFCK_PROFILE = 'sf-ck-new-shores-2025';
const SF_PROFILE = 'sf-new-shores-2025';
const SFCK_MODULES = botModulesOf(getProfile(SFCK_PROFILE)!);
const SF_MODULES = botModulesOf(getProfile(SF_PROFILE)!);
const WITHOUT_SFCK_ACTIONS: readonly BotModule[] = SFCK_MODULES.map((module) =>
  module.id === SEAFARERS_CITIES_KNIGHTS ? { ...module, actions: undefined } : module,
);

const V28 = 28;
const V11 = 11;
const V10 = 10;
const V13 = 13;
const V29 = 29;

const ctxFor = (selfId: string, level: BotLevel = 'standard', seed = 1): BotContext => ({
  selfId,
  level,
  seed,
  offerPhases: {},
});

function viewOf(state: GameState, playerId: string): GameView {
  return projectGame(state, playerId, { hints: actionHints(state, playerId) });
}

function turnOf(
  state: GameState,
  level: BotLevel = 'standard',
  modules: readonly BotModule[] = SFCK_MODULES,
  actor = 'p1',
): TurnContext {
  return turnContext(viewOf(state, actor), ctxFor(actor, level), level, modules);
}

function expectAccepted(state: GameState, actor: string, command: BotCommand | null | undefined): GameState {
  expect(command, `${actor} should emit a command`).not.toBeNull();
  const outcome = applyCommand(state, actor, command as Command, seededRng(1));
  expect(outcome.ok, `${JSON.stringify(command)} -> ${outcome.ok ? 'ok' : outcome.error.code}`).toBe(true);
  return outcome.ok ? outcome.state : state;
}

/** 建構標準 SFCK 追擊海盜盤面：首攻後，p1 在 V28 有聚落、船 V28-V11-V10、V11 有 1 級啟動騎士，p2 在 (2,0) 有船與手牌。 */
function chaseBoard(options: { phase?: 'preroll' | 'action'; keepSecondShip?: boolean; pirateHex?: number } = {}): GameState {
  const state = afterFirstAttack(emptySfckGame(4, 0, options.phase ?? 'action'));
  settle(state, 'p1', V28);
  ship(state, 'p1', edgeBetween(state, V28, V11));
  if (options.keepSecondShip !== false) ship(state, 'p1', edgeBetween(state, V11, V10));
  settle(state, 'p2', V13);
  state.board.pirate = options.pirateHex ?? hex(state, 2, -2);
  addKnight(state, { player: 'p1', vertex: V11, level: 1, active: true });
  ship(state, 'p2', edgeBetween(state, 48, 47));
  setHand(state, 'p2', { brick: 1 });
  setHand(state, 'p1', { lumber: 2, brick: 1, wool: 2, grain: 1 });
  return state;
}

describe('SFCK coverage gaps: knight.chasePirate (strategy vs fallback)', () => {
  it('chooses knight.chasePirate via strategy (not fallback) when pirate touches own ship (K2 branch 1)', () => {
    const state = chaseBoard();
    const view = viewOf(state, 'p1');
    const turn = turnOf(state);

    // 策略鉤子 sfckActions 產出正分的 knight.chasePirate 候選。
    const candidates = sfckActions(turn);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.item).toEqual({ type: 'knight.chasePirate', vertex: V11 });
    expect(candidates[0]!.score).toBeGreaterThan(0);

    // standard 策略選出 knight.chasePirate（且跨種子決定性一致）；保底與拿掉 SFCK actions 時只會結束回合。
    const standard = createBotPolicy('standard');
    const chosen = standard.decide(view, ctxFor('p1', 'standard', 1));
    expect(chosen).toEqual({ type: 'knight.chasePirate', vertex: V11 });
    expect(standard.decide(view, ctxFor('p1', 'standard', 99))).toEqual(chosen);

    const fallback = fallbackPolicy.decide(view, ctxFor('p1', 'standard', 1));
    expect(fallback).toEqual({ type: 'turn.end' });
    expect(fallbackDecision(view, 'p1', SFCK_MODULES)).toEqual({ type: 'turn.end' });
    expect(chosen).not.toEqual(fallback);
    const withoutSfckActions = createBotPolicy('standard', { modules: WITHOUT_SFCK_ACTIONS }).decide(view, ctxFor('p1'));
    expect(withoutSfckActions?.type).not.toBe('knight.chasePirate');
    expect(createBotPolicy('easy').decide(view, ctxFor('p1', 'easy', 1))?.type).not.toBe('knight.chasePirate');

    const chased = expectAccepted(state, 'p1', chosen);
    expect(chased.pending).toMatchObject({ kind: 'moveRobber', actor: 'p1', cause: 'knight', pirate: true });
  });

  it('chooses knight.chasePirate via strategy (not fallback) when pirate blocks the next planned ship (K2 branch 2)', () => {
    // 拿掉第二艘船並將海盜放在 hex 2：海盜未鄰接自己的船，但擋住島嶼計畫下一艘船。
    const state = chaseBoard({ keepSecondShip: false, pirateHex: 2 });
    const view = viewOf(state, 'p1');

    const chosen = createBotPolicy('standard').decide(view, ctxFor('p1', 'standard', 1));
    expect(chosen).toEqual({ type: 'knight.chasePirate', vertex: V11 });
    expect(fallbackPolicy.decide(view, ctxFor('p1', 'standard', 1))).toEqual({ type: 'turn.end' });

    const chased = expectAccepted(state, 'p1', chosen);
    expect(chased.pending).toMatchObject({ kind: 'moveRobber', actor: 'p1', cause: 'knight', pirate: true });
  });
});

describe('SFCK coverage gaps: sfckRobberTargets pirate and robber branches (strategy vs fallback)', () => {
  it('pirate branch narrows to sea/frame while strategy picks a raid sea hex distinct from fallback', () => {
    const state = chaseBoard();
    // 同時放一座高產能的 p2 陸地城市作為誘餌：若沒有 sfckRobberTargets 收窄，強盜側會勝出而被 rules 拒絕。
    const { terrain, numbers } = state.board.layout;
    const lureLand = terrain.findIndex(
      (kind, index) => kind !== 'sea' && index !== state.board.robber && (numbers[index] === 6 || numbers[index] === 8),
    );
    expect(lureLand).toBeGreaterThanOrEqual(0);
    settle(state, 'p2', topologyOf(state).vertices.findIndex((vertex) => vertex.hexes.includes(lureLand)), true);

    const chased = actCk(state, 'p1', { type: 'knight.chasePirate', vertex: V11 }).state;
    const view = viewOf(chased, 'p1');
    expect(sfckBandit(view.hints)).toBe('pirate');

    // 直接驗證 sfckRobberTargets 的 'pirate' 分支只留海格與外框（null）。
    const allTargets = defaultBanditTargets(view);
    const narrowed = sfckRobberTargets(view, 'p1', allTargets);
    expect(narrowed.length).toBeGreaterThan(1);
    expect(narrowed.every((target) => target === null || view.board.terrain[target] === 'sea')).toBe(true);
    expect(narrowed).toContain(null);

    const firstSea = narrowed[0] as number;
    const p2ShipEdge = edgeBetween(chased, 48, 47);
    const raidSea = topologyOf(chased).edges[p2ShipEdge]!.hexes.find((h) => h !== firstSea && chased.board.layout.terrain[h] === 'sea')!;
    expect(raidSea).toBeDefined();
    expect(raidSea).not.toBe(firstSea);
    expect(banditTargets(view, 'p1', SFCK_MODULES)).toEqual(narrowed);

    // 保底只會挑第一個海格；策略會在收窄後挑中 p2 船旁的海格並偷牌。
    const fallback = fallbackPolicy.decide(view, ctxFor('p1'));
    expect(fallback).toEqual({ type: 'pending.moveRobber', hex: firstSea });
    expect(fallbackDecision(view, 'p1', SFCK_MODULES)).toEqual(fallback);

    const standard = createBotPolicy('standard');
    const chosen = standard.decide(view, ctxFor('p1', 'standard', 1));
    expect(chosen).toEqual({ type: 'pending.moveRobber', hex: raidSea });
    expect(chosen).not.toEqual(fallback);
    expect(standard.decide(view, ctxFor('p1', 'standard', 42))).toEqual(chosen);
    expect(banditChoice(turnOf(chased), 'knight')).toEqual({ target: raidSea });

    const stolen = expectAccepted(chased, 'p1', chosen);
    expect(stolen.pending).toMatchObject({ kind: 'steal', candidates: ['p2'], pirate: true });
  });

  it('robber branch narrows to land hexes while strategy picks a high-value rival city hex distinct from fallback', () => {
    const state = afterFirstAttack(emptySfckGame(4));
    state.board.robber = hex(state, 1, -1);
    addKnight(state, { player: 'p1', vertex: V29, level: 1, active: true });
    // 在非 firstLand 的 6／8 點陸地格放 p2 的城市與手牌，讓策略與保底選到不同目標。
    const { terrain, numbers } = state.board.layout;
    const firstLand = terrain.findIndex((kind, index) => kind !== 'sea' && index !== state.board.robber);
    const targetLand = terrain.findIndex(
      (kind, index) =>
        kind !== 'sea' &&
        index !== state.board.robber &&
        index !== firstLand &&
        (numbers[index] === 6 || numbers[index] === 8),
    );
    expect(firstLand).toBeGreaterThanOrEqual(0);
    expect(targetLand).toBeGreaterThanOrEqual(0);
    expect(targetLand).not.toBe(firstLand);
    settle(state, 'p2', topologyOf(state).vertices.findIndex((vertex) => vertex.hexes.includes(targetLand)), true);
    setHand(state, 'p2', { brick: 1 });
    // 同時放海盜誘餌，確保海上候選存在，全靠 sfckRobberTargets 收窄掉海格。
    ship(state, 'p2', edgeBetween(state, 48, 47));

    const chased = actCk(state, 'p1', { type: 'knight.chaseRobber', vertex: V29 }).state;
    const view = viewOf(chased, 'p1');
    expect(sfckBandit(view.hints)).toBe('robber');

    // 直接驗證 sfckRobberTargets 的 'robber' 分支只留陸地格（排除海格與 null）。
    const allTargets = defaultBanditTargets(view);
    const narrowed = sfckRobberTargets(view, 'p1', allTargets);
    expect(narrowed.length).toBeGreaterThan(1);
    expect(narrowed.every((target) => target !== null && view.board.terrain[target] !== 'sea')).toBe(true);
    expect(narrowed).not.toContain(null);
    expect(narrowed[0]).toBe(firstLand);
    expect(banditTargets(view, 'p1', SFCK_MODULES)).toEqual(narrowed);

    // 保底選 firstLand；策略選到 p2 城市所在的 targetLand（兩者不同）。
    const fallback = fallbackPolicy.decide(view, ctxFor('p1'));
    expect(fallback).toEqual({ type: 'pending.moveRobber', hex: firstLand });
    expect(fallbackDecision(view, 'p1', SFCK_MODULES)).toEqual(fallback);

    const standard = createBotPolicy('standard');
    const chosen = standard.decide(view, ctxFor('p1', 'standard', 1));
    expect(chosen).toEqual({ type: 'pending.moveRobber', hex: targetLand });
    expect(chosen).not.toEqual(fallback);
    expect(standard.decide(view, ctxFor('p1', 'standard', 42))).toEqual(chosen);
    expect(banditChoice(turnOf(chased), 'knight')).toEqual({ target: targetLand });

    const stolen = expectAccepted(chased, 'p1', chosen);
    expect(stolen.pending).toMatchObject({ kind: 'steal', candidates: ['p2'], pirate: false });
  });
});

describe('SFCK coverage gaps: pre-roll knight vs pirate boundary and SF preroll knight', () => {
  it('in SFCK preroll, dev.playKnight is disabled and pirateChase waits until action where strategy chases', () => {
    const state = chaseBoard({ phase: 'preroll' });
    const prerollView = viewOf(state, 'p1');
    expect((prerollView.hints!.modules!.seafarersCitiesKnights as { pirateChase: number[] }).pirateChase).toEqual([]);

    // 規則邊界：SFCK 在 preroll 既停用 dev.playKnight（E_INVALID_COMMAND），也不允許提前執行 knight.chasePirate（E_WRONG_PHASE）。
    const devKnight = applyCommand(state, 'p1', { type: 'dev.playKnight', hex: null } as unknown as Command, seededRng(1));
    expect(devKnight.ok).toBe(false);
    if (!devKnight.ok) expect(devKnight.error.code).toBe('E_INVALID_COMMAND');

    const earlyChase = applyCommand(state, 'p1', { type: 'knight.chasePirate', vertex: V11 } as unknown as Command, seededRng(1));
    expect(earlyChase.ok).toBe(false);
    if (!earlyChase.ok) expect(earlyChase.error.code).toBe('E_WRONG_PHASE');

    // preroll 階段策略先擲骰；擲出非 7 進入 action 後，standard（非保底）才執行追擊並由策略選中海盜目標。
    const rollCmd = createBotPolicy('standard').decide(prerollView, ctxFor('p1'));
    expect(rollCmd).toEqual({ type: 'turn.roll' });
    const actionState = actCk(state, 'p1', rollCmd as Command, rollRng(2, 3, TRADE)).state;
    expect(actionState.turn.phase).toBe('action');

    const actionView = viewOf(actionState, 'p1');
    const chaseCmd = createBotPolicy('standard').decide(actionView, ctxFor('p1'));
    expect(chaseCmd).toEqual({ type: 'knight.chasePirate', vertex: V11 });
    expect(fallbackPolicy.decide(actionView, ctxFor('p1'))).toEqual({ type: 'turn.end' });

    const chased = expectAccepted(actionState, 'p1', chaseCmd);
    const moveView = viewOf(chased, 'p1');
    const firstSea = sfckRobberTargets(moveView, 'p1', defaultBanditTargets(moveView))[0];
    const raidSea = topologyOf(chased).edges[edgeBetween(chased, 48, 47)]!.hexes.find(
      (h) => h !== firstSea && chased.board.layout.terrain[h] === 'sea',
    )!;
    const moveCmd = createBotPolicy('standard').decide(moveView, ctxFor('p1'));
    expect(moveCmd).toEqual({ type: 'pending.moveRobber', hex: raidSea });
    expect(moveCmd).not.toEqual({ type: 'pending.moveRobber', hex: firstSea });
    expectAccepted(chased, 'p1', moveCmd);
  });

  it('in SF preroll, strategy (not fallback or easy) plays dev.playKnight to move a blocking pirate', () => {
    const state = emptySeafarersGame(4, 0, 'preroll');
    const a = corner(state, 1, 0, 5);
    const s = corner(state, 2, 0, 5);
    settle(state, 'p1', a);
    state.board.pirate = hex(state, 2, 0);
    state.players[0]!.devCards = ['knight'];
    setHand(state, 'p1', { lumber: 3, wool: 2, brick: 1, grain: 1 });
    // 在 (2,1) 與 (3,1) 的共用海邊放 p2 的船與手牌，讓可偷牌海格 (2,1) 得分高於外框（null）。
    ship(state, 'p2', side(state, 3, 1, 3));
    setHand(state, 'p2', { brick: 2, wool: 2, lumber: 1 });

    const view = viewOf(state, 'p1');
    const turn = turnOf(state, 'standard', SF_MODULES);
    const candidates = seafarersPreroll(turn);
    expect(candidates).toHaveLength(1);
    const raidHex = hex(state, 2, 1);
    expect(candidates[0]!.item).toEqual({ type: 'dev.playKnight', hex: raidHex });
    expect(candidates[0]!.score).toBeGreaterThan(5);

    const standard = createBotPolicy('standard');
    const chosen = standard.decide(view, ctxFor('p1', 'standard', 1));
    expect(chosen).toEqual({ type: 'dev.playKnight', hex: raidHex });
    expect(standard.decide(view, ctxFor('p1', 'standard', 77))).toEqual(chosen);

    // 保底與 easy 在 preroll 都只會擲骰，不會打出騎士卡。
    const fallback = fallbackPolicy.decide(view, ctxFor('p1'));
    expect(fallback).toEqual({ type: 'turn.roll' });
    expect(fallbackDecision(view, 'p1', SF_MODULES)).toEqual({ type: 'turn.roll' });
    expect(createBotPolicy('easy').decide(view, ctxFor('p1', 'easy', 1))).toEqual({ type: 'turn.roll' });
    expect(chosen).not.toEqual(fallback);

    const beforeDist = searchShips(boardModel(view, 'p1', SF_MODULES), 'p1', 6).distance[s]!;
    expect(beforeDist).toBeGreaterThan(3);

    const after = expectAccepted(state, 'p1', chosen);
    expect(after.board.pirate).toBe(raidHex);
    const afterDist = searchShips(boardModel(viewOf(after, 'p1'), 'p1', SF_MODULES), 'p1', 6).distance[s]!;
    expect(afterDist).toBe(2);
    expect(after.pending).toMatchObject({ kind: 'steal', candidates: ['p2'], pirate: true });
    // 偷牌後仍是該回合的 preroll，最後才正常擲骰。
    const stolen = expectAccepted(after, 'p1', standard.decide(viewOf(after, 'p1'), ctxFor('p1')));
    expect(stolen.turn.phase).toBe('preroll');
    const rolled = act(stolen, 'p1', { type: 'turn.roll' }, scriptedRng([2, 3])).state;
    expect(rolled.turn.phase).toBe('action');
  });
});
