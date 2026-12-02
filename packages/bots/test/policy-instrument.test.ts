/**
 * `policy-instrument.ts` 的單元測試：包住 SF 模組後計數正確、`duty` 代答不算策略，而且包裝不改變決策。
 */

import { describe, expect, it } from 'vitest';
import { requireProfile, type GameState } from '@katan/rules';
import { botModulesOf } from '../src/modules/registry.ts';
import { seafarersBotModule } from '../src/modules/seafarers/index.ts';
import type { BasePending, BotModule, TurnContext } from '../src/modules/types.ts';
import { createBotPolicy } from '../src/policy.ts';
import {
  botSeats,
  cloneState,
  createDecisionHasher,
  GAME_TIMEOUT,
  mixedLevels,
  nextDecision,
  runBotGame,
  type Decision,
} from './harness.ts';
import { createPolicyInstrument } from './policy-instrument.ts';

const PROFILE = 'sf-new-shores-2025';

/** 開局走完後的狀態，注入一個行動者要選 1 張的金礦 frame。 */
function goldState(): { state: GameState; actor: string } {
  const seats = botSeats(['standard', 'standard', 'standard'], (level) => createBotPolicy(level));
  let last: GameState | null = null;
  runBotGame({ seats, seed: 1, profileId: PROFILE, maxSteps: 40, onStep: (step) => (last = step.after) });
  const state = cloneState(last!);
  expect(state.turn.phase).not.toBe('setup');
  const actor = state.players[state.turn.seat]!.id;
  state.offers = [];
  state.pending = { kind: 'seafarers.gold', module: 'seafarers', responders: [actor], data: { picks: { [actor]: 1 } } };
  return { state, actor };
}

/** 用包裝過的 `module` 回答金礦 frame。 */
function answerGold(module: BotModule): { decision: Decision; hook: string | null; strategy: number } {
  const { state, actor } = goldState();
  const instrument = createPolicyInstrument();
  const modules = instrument.wrap([module]);
  const seats = botSeats(['standard', 'standard', 'standard'], (level) => createBotPolicy(level, { modules }));
  const decision = nextDecision(state, seats)!;
  expect(decision.actor).toBe(actor);
  expect(decision.command.type).toBe('gold.choose');
  const hook = instrument.observe(decision);
  return { decision, hook, strategy: instrument.tally()['gold.choose']!.strategy };
}

describe('createPolicyInstrument', () => {
  it('counts a frame answered by the module strategy', () => {
    const result = answerGold(seafarersBotModule);
    expect(result.decision.source).toBe('policy');
    expect(result.hook).toBe('answerFrame');
    expect(result.strategy).toBe(1);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
  ])('does not count a duty answer when the strategy hook returns %s', (_name, value) => {
    const result = answerGold({ ...seafarersBotModule, answerFrame: () => value });
    // harness 仍記成策略，所以要靠包裝分辨。
    expect(result.decision.source).toBe('policy');
    expect(result.hook).toBeNull();
    expect(result.strategy).toBe(0);
  });

  it('requires the hook answer to match the submitted command, once', () => {
    const instrument = createPolicyInstrument();
    const command = { type: 'setup.placeRoad', edge: 3 } as const;
    const [module] = instrument.wrap([{ id: 'x', setup: () => command }]);
    const ask = () => module!.setup!({ ctx: { selfId: 'bot1' } } as never);

    ask();
    expect(instrument.observe({ actor: 'bot1', command: { type: 'setup.placeRoad', edge: 4 } })).toBeNull();
    // 上一個決策的回傳值不沿用。
    expect(instrument.observe({ actor: 'bot1', command })).toBeNull();
    ask();
    expect(instrument.observe({ actor: 'bot2', command })).toBeNull();
    ask();
    expect(instrument.observe({ actor: 'bot1', command, source: 'fallback' })).toBeNull();
    ask();
    expect(instrument.observe({ actor: 'bot1', command, source: 'policy' })).toBe('setup');
    expect(instrument.tally()['setup.placeRoad']).toEqual({ total: 5, strategy: 1 });
  });

  it('counts an answer from the pending hook', () => {
    const command = { type: 'cloth.steal', victim: 'bot2' } as const;
    const instrument = createPolicyInstrument();
    const [module] = instrument.wrap([{ id: 'x', answerPending: () => command }]);
    module!.answerPending!({ ctx: { selfId: 'bot1' } } as unknown as TurnContext, { kind: 'steal' } as unknown as BasePending);
    expect(instrument.observe({ actor: 'bot1', command })).toBe('answerPending');
    expect(instrument.tally()['cloth.steal']).toEqual({ total: 1, strategy: 1 });
  });

  it('keeps absent hooks absent and other fields untouched', () => {
    const duty: BotModule['duty'] = () => undefined;
    const [module] = createPolicyInstrument().wrap([{ id: 'x', duty }]);
    expect(module).toEqual({ id: 'x', duty });
    expect('setup' in module!).toBe(false);
    expect('answerFrame' in module!).toBe(false);
    expect('answerPending' in module!).toBe(false);
  });

  it(
    'counts a whole Seafarers game without changing a single decision',
    () => {
      const levels = mixedLevels(3, 1);
      const plain = createDecisionHasher();
      runBotGame({
        seats: botSeats(levels, (level) => createBotPolicy(level)),
        seed: 1,
        profileId: PROFILE,
        onDecision: plain.onDecision,
      });

      const instrument = createPolicyInstrument();
      const modules = instrument.wrap(botModulesOf(requireProfile(PROFILE)));
      const wrapped = createDecisionHasher();
      // 獨立累計：SF 的 setup 鉤子回答兩種難度的建物，以及 standard 的路／船（easy 的路交給 base）。
      const expected = { buildings: 0, standardLinks: 0, easyLinks: 0, gold: 0 };
      const run = runBotGame({
        seats: botSeats(levels, (level) => createBotPolicy(level, { modules })),
        seed: 1,
        profileId: PROFILE,
        onDecision: (state, decision) => {
          wrapped.onDecision(state, decision);
          instrument.observe(decision);
          const level = levels[Number(decision.actor.slice('bot'.length)) - 1];
          const { type } = decision.command;
          if (type === 'setup.placeBuilding') expected.buildings += 1;
          if (type === 'setup.placeRoad' || type === 'setup.placeShip') {
            expected[level === 'easy' ? 'easyLinks' : 'standardLinks'] += 1;
          }
          if (type === 'gold.choose') expected.gold += 1;
        },
      });

      expect(run.state.result).not.toBeNull();
      expect(wrapped.digest()).toBe(plain.digest());
      const tally = instrument.tally();
      const strategy = (type: string): number => tally[type]?.strategy ?? 0;
      expect(expected.buildings).toBe(6);
      expect(strategy('setup.placeBuilding')).toBe(expected.buildings);
      expect(expected.standardLinks).toBeGreaterThan(0);
      expect(expected.easyLinks).toBeGreaterThan(0);
      expect(strategy('setup.placeRoad') + strategy('setup.placeShip')).toBe(expected.standardLinks);
      expect(strategy('gold.choose')).toBe(expected.gold);
      expect(strategy('turn.roll')).toBe(0);
      expect(Object.values(tally).reduce((sum, entry) => sum + entry.total, 0)).toBe(run.steps);
    },
    GAME_TIMEOUT,
  );
});
