/**
 * Seafarers 劇本的測試盤面（固定盤面與 fuzz 共用）。從真實對局取樣行動階段的狀態，再注入各劇本的 frame；
 * 注入的 frame 必須和 state 一致（劇本 bot spec §7.1），做不到時回 false，由呼叫端換一個狀態。
 *
 * 不用 `modules/seafarers.ts` 的 perturb：它會亂放海盜、佈置 moveRobber，對海盜巢穴與喀坦奇觀不成立。
 */

import { expect } from 'vitest';
import {
  actionHints,
  applyCommand,
  FOG_FRAME,
  isLandHex,
  PIRATE_GIFT_FRAME,
  RESOURCES,
  seededRng,
  SEVEN_STEAL_FRAME,
  SF_HARBOR_FRAME,
  type GameState,
  type HarborType,
  type ModulePending,
  type PlayerState,
  type Rng,
  type SetupMode,
} from '@katan/rules';
import { botOwesAction, fallbackPolicy } from '../src/fallback.ts';
import { createBotPolicy } from '../src/policy.ts';
import { botSeed } from '../src/seed.ts';
import type { BotCommand, BotPolicy } from '../src/types.ts';
import { cloneState, newBotGame, runBotGame, viewFor, type BotSeat } from './harness.ts';

export const SCENARIO_POLICIES: readonly (readonly [string, BotPolicy])[] = [
  ['fallback', fallbackPolicy],
  ['standard', createBotPolicy('standard')],
  ['easy', createBotPolicy('easy')],
];

/** `seafarers` 模組狀態裡這些測試會改的欄位。 */
export interface ScenarioSlot {
  fog?: { hexes: number[] };
  tribe?: { gifts: { kind: string; harbor?: HarborType }[]; held: Record<string, HarborType[]> };
  cloth?: { supply: number; cloth: Record<string, number>; links: Record<string, number[]> };
  pirateIslands?: { warships: Record<string, number[]> };
}

export function slotOf(state: GameState): ScenarioSlot {
  return state.moduleState!.seafarers as ScenarioSlot;
}

export function actorOf(state: GameState): PlayerState {
  return state.players[state.turn.seat]!;
}

const SAMPLES = new Map<string, GameState[]>();

/**
 * 行動階段、沒有待決效果的取樣狀態（3 人混座局，每 `every` 步取一個）。取樣要跑真實對局，同一個檔案裡
 * 重複使用；每次回傳新的複本。
 */
export function actionStates(profileId: string, setupMode: SetupMode, count: number, every = 9): GameState[] {
  const key = `${profileId}/${setupMode}/${count}/${every}`;
  let cached = SAMPLES.get(key);
  if (!cached) SAMPLES.set(key, (cached = playForStates(profileId, setupMode, count, every)));
  return cached.map(cloneState);
}

function playForStates(profileId: string, setupMode: SetupMode, count: number, every: number): GameState[] {
  const out: GameState[] = [];
  for (let seed = 1; out.length < count && seed <= 12; seed++) {
    const seats: BotSeat[] = (['standard', 'fallback', 'easy'] as const).map((role, index) => ({
      id: `bot${index + 1}`,
      level: role === 'fallback' ? 'standard' : role,
      policy: role === 'fallback' ? fallbackPolicy : createBotPolicy(role),
    }));
    let seen = 0;
    runBotGame({
      seats,
      seed,
      profileId,
      setupMode,
      maxSteps: 500,
      watchdogRolls: null,
      onStep: ({ after }) => {
        if (after.turn.phase !== 'action' || after.pending || after.result) return;
        if (seen++ % every === 0 && out.length < count) out.push(cloneState(after));
      },
    });
  }
  return out;
}

/** 以保底走完開局的前 `placements` 步（新世界放港口用）。 */
export function afterPlacements(profileId: string, seed: number, placements: number): GameState {
  let { state, rng } = newBotGame({ profileId, players: 3, seed, setupMode: 'variable' });
  for (let step = 0; step < placements; step++) {
    const actor = actorOf(state).id;
    const command = fallbackPolicy.decide(viewFor(state, actor), contextOf(actor))!;
    const outcome = applyCommand(state, actor, command, rng);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) state = outcome.state;
  }
  return state;
}

export function contextOf(selfId: string) {
  return { selfId, level: 'standard' as const, seed: botSeed(selfId), offerPhases: {} };
}

/** 手牌全部還給銀行，再各抽 0–8 張。 */
export function shuffleHands(state: GameState, rng: Rng): void {
  for (const player of state.players) for (const resource of RESOURCES) emptyCard(state, player, resource);
  for (const player of state.players) {
    for (let left = rng.int(9); left > 0; left--) {
      const resource = RESOURCES[rng.int(RESOURCES.length)]!;
      if (state.bank[resource] === 0) continue;
      state.bank[resource] -= 1;
      player.resources[resource] += 1;
    }
  }
}

export function emptyHand(state: GameState, player: PlayerState): void {
  for (const resource of RESOURCES) emptyCard(state, player, resource);
}

function emptyCard(state: GameState, player: PlayerState, resource: (typeof RESOURCES)[number]): void {
  state.bank[resource] += player.resources[resource];
  player.resources[resource] = 0;
}

const frame = (kind: ModulePending['kind'], responder: string, data: Record<string, unknown> = {}): ModulePending => ({
  kind,
  module: 'seafarers',
  responders: [responder],
  data,
});

/** 未知海域：行動者要從 2–3 個剩餘空格中選一個。 */
export function stageFog(state: GameState, rng: Rng): boolean {
  const remaining = [...(slotOf(state).fog?.hexes ?? [])];
  if (remaining.length < 2) return false;
  const want = 2 + rng.int(Math.min(2, remaining.length - 1));
  const hexes: number[] = [];
  while (hexes.length < want) hexes.push(...remaining.splice(rng.int(remaining.length), 1));
  state.pending = frame(FOG_FRAME, actorOf(state).id, { hexes: hexes.sort((a, b) => a - b) });
  return true;
}

/** 世外部落：行動者手上有一個暫存港口、而且有合法的邊。 */
export function stageHarbor(state: GameState): boolean {
  const tribe = slotOf(state).tribe;
  const actor = actorOf(state).id;
  if (!tribe) return false;
  const gift = tribe.gifts.findIndex((entry) => entry.kind === 'port');
  if (gift >= 0) tribe.held[actor] = [tribe.gifts.splice(gift, 1)[0]!.harbor!];
  if ((tribe.held[actor]?.length ?? 0) === 0) return false;
  state.pending = frame(SF_HARBOR_FRAME, actor);
  const choices = (actionHints(state, actor).modules!.seafarers as { harborChoices?: { edges: number[] } }).harborChoices;
  return (choices?.edges.length ?? 0) > 0;
}

/** 海盜巢穴：行動者擲出 7；`nobody` 時其他人都沒有手牌（只能送 `victim: null`）。 */
export function stageSevenSteal(state: GameState, nobody: boolean): boolean {
  const actor = actorOf(state);
  for (const player of state.players) {
    if (player.id === actor.id) continue;
    if (nobody) emptyHand(state, player);
  }
  state.pending = frame(SEVEN_STEAL_FRAME, actor.id);
  return true;
}

/** 海盜巢穴：某位玩家（可能不是行動者）打贏海盜；他至少有 2 艘戰船。 */
export function stagePirateGift(state: GameState, rng: Rng): boolean {
  const winner = state.players[rng.int(state.players.length)]!.id;
  const ships = state.board.roads.flatMap((road, edge) => (road?.ship && road.player === winner ? [edge] : []));
  if (ships.length < 2) return false;
  slotOf(state).pirateIslands!.warships[winner] = ships.slice(0, 2);
  state.pending = frame(PIRATE_GIFT_FRAME, winner, { strength: 1 });
  return true;
}

/**
 * 布匹產地：行動者移動海盜之後偷牌。每位候選人有牌或有布匹；`clothOnly` 時候選人全都沒有手牌、只有布匹。
 */
export function stageClothSteal(state: GameState, rng: Rng, clothOnly: boolean): boolean {
  const cloth = slotOf(state).cloth!;
  const actor = actorOf(state).id;
  const others = state.players.filter((player) => player.id !== actor);
  const candidates = others.filter((_, index) => index === 0 || rng.int(2) === 0);
  candidates.forEach((player, index) => {
    if (clothOnly || rng.int(2) === 0) emptyHand(state, player);
    const empty = RESOURCES.every((resource) => player.resources[resource] === 0);
    // 第一位一定有布匹；沒有手牌的人也要有布匹，否則不會是候選人。
    const held = empty || index === 0 ? 1 + rng.int(2) : rng.int(2);
    cloth.supply -= held - (cloth.cloth[player.id] ?? 0);
    cloth.cloth[player.id] = held;
  });
  const hex = state.board.layout.terrain.findIndex((_, index) => !isLandHex(state, index));
  state.board.pirate = hex;
  state.pending = { kind: 'steal', actor, hex, candidates: candidates.map((player) => player.id), pirate: true };
  return true;
}

/** 世外部落、布匹產地：行動者擲出 7，要移動強盜或海盜。 */
export function stageMoveRobber(state: GameState): boolean {
  state.pending = { kind: 'moveRobber', actor: actorOf(state).id, cause: 'seven', pirate: false };
  return true;
}

/** 這個狀態下欠動作的座位（模組 frame 看 `responders[0]`，其他看行動者或 `actor`）。 */
export function owingSeat(state: GameState): string {
  const pending = state.pending;
  if (pending && 'responders' in pending) return pending.responders[0]!;
  if (pending && 'actor' in pending) return pending.actor;
  return actorOf(state).id;
}

/** 讓 `policy` 替 `selfId` 決定並交給引擎：指令必須被接受；回 null 時必須確實不欠動作。 */
export function decideAndApply(state: GameState, policy: BotPolicy, selfId: string, label: string): BotCommand | null {
  const view = viewFor(state, selfId);
  const command = policy.decide(view, contextOf(selfId));
  if (command === null) {
    expect(botOwesAction(view, selfId), `${label}: no command although an action is owed`).toBeNull();
    return null;
  }
  const outcome = applyCommand(state, selfId, command, seededRng(99));
  expect(outcome.ok, `${label}: ${JSON.stringify(command)} rejected: ${JSON.stringify(outcome.ok ? null : outcome.error)}`).toBe(true);
  return command;
}
