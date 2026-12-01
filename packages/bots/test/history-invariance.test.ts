/**
 * H-I3（docs/aegis/specs/2026-11-07-hard-bot.md）的實際範圍（v2 spec E18）：standard／easy 的決策不因「完整的事件歷史」
 * 而改變，但 `bankTradesThisTurn` 會讀 `view.events` 裡**這個回合**（自最近一次 `turn.started` 起）自己的 `trade.bank`。
 * 所以不變量是：把 `view.events` 截成「自最近一次 `turn.started` 起」，standard／easy 的決策與完整歷史完全相同；
 * 反過來，同回合有沒有 `trade.bank` 事件則會影響（`plan-bank-trade.test.ts`、`hand-relief.test.ts`）。
 *
 * golden 測試的 driver 傳空 events，覆蓋不到這點，所以在這裡用整局對局補上。
 *
 * 未知海域（劇本 bot spec §4.6）另外要求連同一回合的 `fog.revealed` 也不讀：剩餘板塊只由投影推得。整局的截斷
 * 比對看不出這點（兩邊都保留當回合的事件），所以另有固定盤面。
 */

import { describe, expect, it } from 'vitest';
import type { GameState, GameView } from '@katan/rules';
import { heuristicPolicy, turnContext } from '../src/heuristic.ts';
import { fogRemaining } from '../src/modules/seafarers/scenarios/fog.ts';
import type { BotLevel, BotPolicy } from '../src/types.ts';
import { baseProfileFor, cloneState, GAME_TIMEOUT, historyOf, runBotGame, setHistory, viewFor } from './harness.ts';
import { contextOf } from './sf-scenario-states.ts';

/** 自最近一次 `turn.started` 起的事件（含它）；歷史裡還沒有 `turn.started`（開局）時原樣保留。 */
function currentTurnEvents(events: GameView['events']): GameView['events'] {
  for (let index = events.length - 1; index >= 0; index--) {
    if (events[index]!.type === 'turn.started') return events.slice(index);
  }
  return events;
}

const SEEDS = 12;
/** 未知海域每個人數的整局案例數。 */
const FOG_SEEDS = 3;
const FOG_PROFILE = 'sf-fog-islands-2025';

function twinChecked(level: 'standard' | 'easy', mismatches: string[]): BotPolicy {
  const policy = heuristicPolicy(level);
  return {
    decide(view, ctx) {
      const full = policy.decide(view, ctx);
      const truncated = policy.decide({ ...view, events: currentTurnEvents(view.events) }, ctx);
      if (JSON.stringify(full) !== JSON.stringify(truncated)) {
        mismatches.push(`seq ${view.seq}: ${JSON.stringify(full)} vs ${JSON.stringify(truncated)}`);
      }
      return full;
    },
  };
}

describe('standard and easy do not read history before the current turn', () => {
  for (const players of [3, 4, 5]) {
    it(`${players} players: truncating events to the current turn changes no decision`, () => {
      const mismatches: string[] = [];
      const seats = Array.from({ length: players }, (_, index) => {
        const level: BotLevel = index % 2 === 0 ? 'standard' : 'easy';
        return { id: `bot${index + 1}`, level, policy: twinChecked(level as 'standard' | 'easy', mismatches) };
      });
      for (let seed = 0; seed < SEEDS; seed++) {
        const run = runBotGame({ seats, seed: 10_000 + seed, profileId: baseProfileFor(players) });
        expect(run.state.result?.reason).toBe('victory');
      }
      expect(mismatches).toEqual([]);
    }, 180_000);
  }

  for (const players of [3, 4]) {
    it(`Fog Islands, ${players} players: truncating events to the current turn changes no decision`, () => {
      const mismatches: string[] = [];
      const seats = Array.from({ length: players }, (_, index) => {
        const level: BotLevel = index % 2 === 0 ? 'standard' : 'easy';
        return { id: `bot${index + 1}`, level, policy: twinChecked(level as 'standard' | 'easy', mismatches) };
      });
      for (let seed = 0; seed < FOG_SEEDS; seed++) {
        const run = runBotGame({ seats, seed: 10_000 + seed, profileId: FOG_PROFILE });
        expect(run.state.result?.reason).toBe('victory');
      }
      expect(mismatches).toEqual([]);
    }, GAME_TIMEOUT);
  }
});

describe('Fog Islands: decisions do not read this turn\'s fog.revealed either', () => {
  /** 對局中「本回合剛翻開過、行動者還在行動階段」的狀態。 */
  function revealedThisTurn(): GameState[] {
    const out: GameState[] = [];
    for (let seed = 1; seed <= 6; seed++) {
      const seats = Array.from({ length: 4 }, (_, index) => {
        const level: BotLevel = index % 2 === 0 ? 'standard' : 'easy';
        return { id: `bot${index + 1}`, level, policy: heuristicPolicy(level) };
      });
      runBotGame({
        seats,
        seed,
        profileId: FOG_PROFILE,
        onDecision: (state) => {
          if (state.turn.phase !== 'action' || state.pending) return;
          const events = currentTurnEvents([...historyOf(state)] as GameView['events']);
          if (!events.some((event) => event.type === 'fog.revealed')) return;
          const copy = cloneState(state);
          setHistory(copy, historyOf(state));
          out.push(copy);
        },
      });
    }
    return out;
  }

  it('infers the same remaining tiles and sends the same command whatever the event says', () => {
    const states = revealedThisTurn();
    expect(states.length).toBeGreaterThan(5);
    for (const state of states) {
      const actor = state.players[state.turn.seat]!.id;
      const view = viewFor(state, actor);
      const turnEvents = currentTurnEvents(view.events);
      // 同回合的 `trade.bank` 是策略合法讀取的事件，三份 view 都保留它。
      const bank = { seq: view.seq, type: 'trade.bank', params: { playerId: actor, give: 'lumber', receive: 'ore', rate: 4 } };
      const reveal = turnEvents.find((event) => event.type === 'fog.revealed')!;
      const withEvents = (events: GameView['events']): GameView => ({ ...view, events: [...events, bank] });
      const original = withEvents(turnEvents);
      const removed = withEvents(turnEvents.filter((event) => event.type !== 'fog.revealed'));
      const altered = withEvents(
        turnEvents.map((event) =>
          event === reveal
            ? { ...event, params: { ...event.params, tile: event.params.tile === 'gold' ? 'fields' : 'gold', number: 12 } }
            : event,
        ),
      );
      expect(JSON.stringify(removed.events)).not.toBe(JSON.stringify(original.events));
      expect(JSON.stringify(altered.events)).not.toBe(JSON.stringify(original.events));
      for (const other of [removed, altered]) {
        expect(fogRemaining(other)).toEqual(fogRemaining(original));
        for (const level of ['standard', 'easy'] as const) {
          const policy = heuristicPolicy(level);
          const ctx = { ...contextOf(actor), level };
          expect(policy.decide(other, ctx), `seq ${state.seq} ${level}`).toEqual(policy.decide(original, ctx));
          // 下一個指令常常看不出計畫價值的變化，另外比整份計畫。
          expect(turnContext(other, ctx, level).economy.plans, `plans seq ${state.seq} ${level}`).toEqual(
            turnContext(original, ctx, level).economy.plans,
          );
        }
      }
    }
  }, GAME_TIMEOUT);
});
