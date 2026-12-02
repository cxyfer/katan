/**
 * Seafarers 劇本的固定盤面（劇本 bot spec §7.1 的 I9、切片計畫 SB0b）：每個案例用保底、standard、easy 各跑
 * 一次，指令都要被 `applyCommand` 接受。這裡只證明合法：還沒有劇本策略的 frame，standard 與 easy 退回保底或
 * base；策略的案例在各劇本的測試檔（新世界放港口見 `sf-new-world.test.ts`，布匹產地的選強盜與偷布匹見
 * `sf-cloth-for-catan.test.ts`）。需要控制組的案例，另用拿掉模組鉤子的策略確認盤面真的會讓它出錯。
 *
 * 涵蓋 profile：'sf-fog-islands-2025'、'sf-forgotten-tribe-2025'、'sf-cloth-for-catan-2025'、
 * 'sf-pirate-islands-2025'、'sf-new-world-2025'。
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  isLandHex,
  requireProfile,
  seededRng,
  topologyOf,
  type GameState,
} from '@katan/rules';
import { banditTargets } from '../src/base/robber.ts';
import { fallbackDecision } from '../src/fallback.ts';
import { turnContext } from '../src/heuristic.ts';
import { botModulesOf } from '../src/modules/registry.ts';
import type { BotModule } from '../src/modules/types.ts';
import { createBotPolicy } from '../src/policy.ts';
import type { BotCommand } from '../src/types.ts';
import { cloneState, GAME_TIMEOUT, newBotGame, viewFor } from './harness.ts';
import { createPolicyInstrument } from './policy-instrument.ts';
import {
  actionStates,
  actorOf,
  afterPlacements,
  contextOf,
  decideAndApply,
  emptyHand,
  owingSeat,
  SCENARIO_POLICIES,
  slotOf,
  stageClothSteal,
  stageFog,
  stageHarbor,
  stageMoveRobber,
  stagePirateGift,
  stageSevenSteal,
} from './sf-scenario-states.ts';

/** 每一種策略替欠動作的座位出手；回傳各自送出的指令。 */
function answers(state: GameState, label: string): BotCommand[] {
  const seat = owingSeat(state);
  return SCENARIO_POLICIES.map(([name, policy]) => {
    const command = decideAndApply(cloneState(state), policy, seat, `${label} ${name}`);
    expect(command, `${label} ${name}`).not.toBeNull();
    return command!;
  });
}

/** 取樣池的大小；`sample` 與 `firstStaged` 共用同一批對局。 */
const POOL = 40;

function sample(profileId: string): GameState {
  const state = actionStates(profileId, 'fixed', POOL)[0]!;
  state.offers = [];
  return state;
}

/** 依序試取樣狀態，回傳第一個能注入成功（且滿足 `accept`）的盤面。 */
function firstStaged(profileId: string, stage: (state: GameState) => boolean): GameState {
  for (const state of actionStates(profileId, 'fixed', POOL)) {
    state.offers = [];
    if (stage(state)) return state;
  }
  throw new Error(`no sampled ${profileId} state can be staged`);
}

/** 拿掉某個鉤子的模組清單（控制組）。 */
function without(state: GameState, hook: 'robberTargets'): BotModule[] {
  return botModulesOf(requireProfile(state.profileId)).map((module) => {
    const { [hook]: _dropped, ...rest } = module;
    return rest;
  });
}

const applies = (state: GameState, command: BotCommand): boolean =>
  applyCommand(state, owingSeat(state), command, seededRng(99)).ok;

describe('frames of the further Seafarers scenarios (duty)', { timeout: GAME_TIMEOUT }, () => {
  it('answers the fog choice', () => {
    const state = sample('sf-fog-islands-2025');
    expect(stageFog(state, seededRng(1))).toBe(true);
    for (const command of answers(state, 'fog')) expect(command.type).toBe('fog.choose');
  });

  it('places the gift harbor', () => {
    const state = firstStaged('sf-forgotten-tribe-2025', stageHarbor);
    for (const command of answers(state, 'harbor')) expect(command.type).toBe('harbor.place');
  });

  it('steals from an opponent after a seven, or skips when nobody has cards', () => {
    const somebody = sample('sf-pirate-islands-2025');
    const victim = somebody.players.find((player) => player.id !== actorOf(somebody).id)!;
    somebody.bank.ore -= 1;
    victim.resources.ore += 1;
    stageSevenSteal(somebody, false);
    for (const command of answers(somebody, 'seven steal')) {
      expect(command).toMatchObject({ type: 'seven.steal' });
      expect((command as { victim: string | null }).victim).not.toBeNull();
    }
    const nobody = sample('sf-pirate-islands-2025');
    stageSevenSteal(nobody, true);
    for (const command of answers(nobody, 'seven steal nobody')) expect(command).toEqual({ type: 'seven.steal', victim: null });
  });

  it('takes a resource after beating the pirate, also when the winner is not the active player', () => {
    const rng = seededRng(3);
    const state = firstStaged('sf-pirate-islands-2025', (copy) => stagePirateGift(copy, rng) && owingSeat(copy) !== actorOf(copy).id);
    for (const command of answers(state, 'pirate gift')) expect(command.type).toBe('pirate.gift');
  });

  it('picks the starting robber hex in a variable Cloth for Catan setup', () => {
    const { state } = newBotGame({ profileId: 'sf-cloth-for-catan-2025', players: 3, seed: 1, setupMode: 'variable' });
    expect(state.turn.setup?.stage).toBe('robber');
    for (const command of answers(state, 'cloth robber')) expect(command.type).toBe('cloth.robber');
  });

  it('places New World harbors with world.harbor', () => {
    // 新世界與世外部落的 hints 共用鍵名（harborChoices）：分派看設置階段。
    for (const placed of [0, 1, 4]) {
      const state = afterPlacements('sf-new-world-2025', 1, placed);
      expect(state.turn.setup?.stage).toBe('harbor');
      for (const command of answers(state, `world harbor ${placed}`)) expect(command.type).toBe('world.harbor');
    }
  });
});

describe('scenario hooks', { timeout: GAME_TIMEOUT }, () => {
  const module = botModulesOf(requireProfile('sf-new-shores-2025'))[0]!;
  const awardsOf = (profileId: string) => {
    const { state } = newBotGame({ profileId, players: 3, seed: 1 });
    const view = viewFor(state, owingSeat(state));
    return module.economy!.awards!(turnContext(view, contextOf(owingSeat(state)), 'standard').model);
  };

  it('turns the longest road off only for Cloth for Catan and the Pirate Islands', () => {
    for (const id of ['sf-cloth-for-catan-2025', 'sf-pirate-islands-2025']) expect(awardsOf(id), id).toEqual({ longestRoad: false });
    for (const id of ['sf-new-shores-2025', 'sf-four-islands-2025', 'sf-wonders-of-catan-2025']) expect(awardsOf(id), id).toEqual({});
  });

  it('leaves New Shores robber targets untouched and gives the Pirate Islands none', () => {
    for (const [id, expected] of [
      ['sf-new-shores-2025', 'same'],
      ['sf-pirate-islands-2025', 'none'],
    ] as const) {
      const { state } = newBotGame({ profileId: id, players: 3, seed: 1 });
      const view = viewFor(state, 'bot1');
      const input = [0, 1, 2, null];
      const output = module.robberTargets!(view, 'bot1', input);
      if (expected === 'same') expect(output).toBe(input);
      else expect(output).toEqual([]);
    }
  });

  it('does not throw for an unknown profile', () => {
    const { state } = newBotGame({ profileId: 'sf-new-shores-2025', players: 3, seed: 1 });
    const view = { ...viewFor(state, 'bot1'), profileId: 'no-such-profile' };
    expect(module.robberTargets!(view, 'bot1', [0, null])).toEqual([0, null]);
  });
});

describe('the answerPending hook', { timeout: GAME_TIMEOUT }, () => {
  /** 兩位候選人都有手牌，第二位比較多：base 挑第二位，保底挑第一位，三種回傳值才分得開。 */
  function stealState() {
    const state = sample('sf-cloth-for-catan-2025');
    stageClothSteal(state, seededRng(5), true);
    const actor = actorOf(state).id;
    const others = state.players.filter((player) => player.id !== actor);
    // 偷布匹對行動者沒有好處（自己雙數、對手單數），鉤子回 undefined 時劇本策略也不插手。
    slotOf(state).cloth!.cloth[actor] = 0;
    others.forEach((player, index) => {
      slotOf(state).cloth!.cloth[player.id] = 1;
      state.bank.wool -= index + 1;
      player.resources.wool += index + 1;
    });
    (state.pending as { candidates: string[] }).candidates = others.map((player) => player.id);
    return { state, actor, first: others[0]!.id, second: others[1]!.id };
  }

  const decideWith = (answer: BotCommand | null | undefined) => {
    const { state, actor, first, second } = stealState();
    const hook: BotModule = { id: 'fake', answerPending: () => answer };
    const instrument = createPolicyInstrument();
    const modules = instrument.wrap([hook, ...botModulesOf(requireProfile(state.profileId))]);
    const command = createBotPolicy('standard', { modules }).decide(viewFor(state, actor), contextOf(actor))!;
    return { command, counted: instrument.observe({ actor, command }), first, second };
  };

  it('overrides the base decision with the command of a module', () => {
    const victim = stealState().first;
    const result = decideWith({ type: 'cloth.steal', victim });
    expect(result.command).toEqual({ type: 'cloth.steal', victim });
    expect(result.counted).toBe('answerPending');
  });

  it('leaves the decision to base when the hook returns undefined', () => {
    const result = decideWith(undefined);
    expect(result.command).toEqual({ type: 'pending.steal', victim: result.second });
    expect(result.counted).toBeNull();
  });

  it('falls back to the duty, not to base, when the hook returns null', () => {
    const result = decideWith(null);
    expect(result.command).toEqual({ type: 'pending.steal', victim: result.first });
    expect(result.counted).toBeNull();
  });
});

describe('sea targets of the further Seafarers scenarios', { timeout: GAME_TIMEOUT }, () => {
  const targetsOf = (state: GameState) => {
    const seat = actorOf(state).id;
    const view = viewFor(state, seat);
    return {
      folded: banditTargets(view, seat, botModulesOf(requireProfile(state.profileId))),
      unfolded: banditTargets(view, seat, without(state, 'robberTargets')),
    };
  };
  const isSea = (state: GameState, target: number | null): boolean => target === null || !isLandHex(state, target);

  it('Fog Islands: never sends the pirate onto an unexplored hex', () => {
    const state = sample('sf-fog-islands-2025');
    stageMoveRobber(state);
    const fog = new Set<number | null>(slotOf(state).fog!.hexes);
    expect(fog.size).toBeGreaterThan(0);
    const { folded, unfolded } = targetsOf(state);
    expect(unfolded.some((target) => fog.has(target))).toBe(true);
    expect(folded.some((target) => fog.has(target))).toBe(false);
    expect(folded.some((target) => isSea(state, target))).toBe(true);
  });

  it('Cloth for Catan: offers no sea target without a route to a tribe', () => {
    const state = sample('sf-cloth-for-catan-2025');
    stageMoveRobber(state);
    slotOf(state).cloth!.links = Object.fromEntries(state.players.map((player) => [player.id, []]));
    state.board.roads = state.board.roads.map((road) => (road?.ship ? null : road));
    state.board.pirate = state.board.layout.terrain.findIndex((_, hex) => !isLandHex(state, hex));
    const { folded, unfolded } = targetsOf(state);
    expect(unfolded).toContain(null);
    expect(folded.length).toBeGreaterThan(0);
    expect(folded.filter((target) => isSea(state, target))).toEqual([]);
  });
});

describe('robber targets of the further Seafarers scenarios', { timeout: GAME_TIMEOUT }, () => {
  it('Forgotten Tribe: never moves the robber to a hex without a number disc', () => {
    const state = sample('sf-forgotten-tribe-2025');
    // 強盜放回 −1 之外的任意位置都一樣；這裡只佈置移動義務。
    stageMoveRobber(state);
    const seat = owingSeat(state);
    const modules = botModulesOf(requireProfile(state.profileId));
    const targets = banditTargets(viewFor(state, seat), seat, modules);
    const noDisc = (hex: number | null): boolean => hex !== null && isLandHex(state, hex) && state.board.layout.numbers[hex] === null;
    expect(targets.some(noDisc)).toBe(false);
    // 控制組：base 的盜賊預設含沒有圓片的格，而且它排在第一個，保底拿掉 fold 就會被拒絕。
    const unfiltered = fallbackDecision(viewFor(state, seat), seat, without(state, 'robberTargets'))!;
    expect(noDisc((unfiltered as { hex: number }).hex)).toBe(true);
    expect(applies(state, unfiltered)).toBe(false);
    for (const command of answers(state, 'forgotten tribe robber')) {
      expect(noDisc((command as { hex: number | null }).hex)).toBe(false);
    }
  });

  it('Cloth for Catan: skips a small island even when it is the best-looking target', () => {
    const state = sample('sf-cloth-for-catan-2025');
    stageMoveRobber(state);
    const seat = owingSeat(state);
    const topo = topologyOf(state);
    const islands = state.board.layout.islands;
    const modules = botModulesOf(requireProfile(state.profileId));
    const legalHexes = new Set(banditTargets(viewFor(state, seat), seat, modules));
    const small = state.board.layout.terrain.findIndex(
      (_, hex) => isLandHex(state, hex) && !legalHexes.has(hex) && hex !== state.board.robber && (islands[hex] ?? 0) > 0,
    );
    expect(small).toBeGreaterThanOrEqual(0);
    // 盤面上只剩對手在那座小島格上的城市，而且手牌很多：不看 hints 的策略一定挑它。
    state.board.buildings = state.board.buildings.map(() => null);
    state.board.layout.numbers[small] = 6;
    const opponent = state.players.find((player) => player.id !== seat)!;
    state.board.buildings[topo.vertices.findIndex((vertex) => vertex.hexes.includes(small))] = { player: opponent.id, city: true };
    for (const player of state.players) emptyHand(state, player);
    state.bank.ore -= 8;
    opponent.resources.ore += 8;
    const control = createBotPolicy('standard', { modules: without(state, 'robberTargets') })
      .decide(viewFor(state, seat), contextOf(seat)) as { hex: number };
    expect(control.hex).toBe(small);
    expect(applies(state, control as unknown as BotCommand)).toBe(false);
    for (const command of answers(state, 'cloth robber small island')) {
      expect((command as { hex: number | null }).hex).not.toBe(small);
    }
  });

  it('Cloth for Catan: steals cloth when the only candidate has cloth and no cards', () => {
    const state = sample('sf-cloth-for-catan-2025');
    stageClothSteal(state, seededRng(5), true);
    const pending = state.pending as { candidates: string[] };
    pending.candidates = pending.candidates.slice(0, 1);
    const victim = pending.candidates[0]!;
    // 控制組：偷資源會被拒絕。
    expect(applies(state, { type: 'pending.steal', victim })).toBe(false);
    for (const command of answers(state, 'cloth only')) expect(command).toEqual({ type: 'cloth.steal', victim });
  });

  it('Cloth for Catan: steals a card from the candidate who has one', () => {
    const state = sample('sf-cloth-for-catan-2025');
    stageClothSteal(state, seededRng(5), true);
    const actor = actorOf(state).id;
    const others = state.players.filter((player) => player.id !== actor);
    const slot = slotOf(state).cloth!;
    // 偷布匹對行動者沒有好處（自己雙數、對手單數），所以三種策略都偷資源。
    slot.cloth[actor] = 0;
    for (const player of others) slot.cloth[player.id] = 1;
    state.bank.wool -= 2;
    others[1]!.resources.wool += 2;
    (state.pending as { candidates: string[] }).candidates = others.map((player) => player.id);
    for (const command of answers(state, 'mixed candidates')) {
      expect(command).toEqual({ type: 'pending.steal', victim: others[1]!.id });
    }
  });

  it('Pirate Islands: never plays a knight onto a hex', () => {
    const state = sample('sf-pirate-islands-2025');
    const actor = actorOf(state);
    state.turn.phase = 'preroll';
    state.turn.devCardPlayed = false;
    actor.devCards = [...actor.devCards.filter((card) => card !== 'knight'), 'knight', 'knight', 'knight'];
    actor.playedKnights = 2;
    // 控制組：base 的騎士條件成立（第 3 張、沒有人持有最大軍隊），拿掉 fold 的 standard 會送陸地格而被拒絕。
    const control = createBotPolicy('standard', { modules: without(state, 'robberTargets') })
      .decide(viewFor(state, actor.id), contextOf(actor.id))!;
    expect(control.type).toBe('dev.playKnight');
    expect(applies(state, control)).toBe(false);
    // 策略可以打騎士改裝戰船，但一律不帶目標格。
    let played = 0;
    for (const phase of ['preroll', 'action'] as const) {
      const board = cloneState(state);
      board.turn.phase = phase;
      for (const command of answers(board, `pirate knight ${phase}`)) {
        if (command.type !== 'dev.playKnight') continue;
        played += 1;
        expect(command.hex).toBeNull();
      }
    }
    // 至少有一個階段真的打了騎士，否則上面的斷言空轉。
    expect(played).toBeGreaterThan(0);
  });
});
