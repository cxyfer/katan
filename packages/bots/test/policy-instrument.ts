/**
 * 策略作答的計數（劇本 bot spec §7.1、§7.3）；Q2 測試與 `bench/survey.ts` 共用。
 *
 * harness 的 `idleFallbacks = 0` 只抓得到策略整體回 null：heuristic 在內部退回 `duty()` 時，決策仍記成
 * `source: 'policy'`。這裡包住模組的策略鉤子，只有「鉤子本身回傳、且與送出指令 JSON 相同」的決策才算策略作答。
 *
 * 用法：座位用 `createBotPolicy(level, { modules: instrument.wrap(botModulesOf(profile)) })`，每個決策送出時
 * （例如 `runBotGame` 的 `onDecision`）呼叫一次 `instrument.observe`。一局建一個，所有座位共用。
 * 包裝只記錄回傳值，不改變決策與亂數消耗。包 `setup`、`answerFrame` 與 `answerPending`。
 */

import type { BotModule, TurnContext } from '../src/modules/types.ts';
import type { BotCommand } from '../src/types.ts';

export type StrategyHook = 'setup' | 'answerFrame' | 'answerPending';

export interface ObservedDecision {
  readonly actor: string;
  readonly command: BotCommand;
  /** 省略視為策略。 */
  readonly source?: 'policy' | 'fallback';
}

export interface CommandTally {
  /** 送出的次數。 */
  total: number;
  /** 其中由策略鉤子作答的次數。 */
  strategy: number;
}

export interface PolicyInstrument {
  /** 包住策略鉤子；原本沒有的鉤子維持沒有，其餘欄位原樣。 */
  wrap(modules: readonly BotModule[]): BotModule[];
  /** 記錄一個送出的決策；回傳作答的鉤子，不是策略作答時回 null。 */
  observe(decision: ObservedDecision): StrategyHook | null;
  /** 依指令型別的累計。 */
  tally(): Readonly<Record<string, Readonly<CommandTally>>>;
}

export function createPolicyInstrument(): PolicyInstrument {
  // 座位 id → 尚未對上送出指令的鉤子回傳值。
  const answers = new Map<string, { hook: StrategyHook; json: string }>();
  const tallies: Record<string, CommandTally> = {};

  const capture = <T extends BotCommand | null | undefined>(hook: StrategyHook, turn: TurnContext, answer: T): T => {
    if (answer) answers.set(turn.ctx.selfId, { hook, json: JSON.stringify(answer) });
    return answer;
  };

  return {
    wrap: (modules) =>
      modules.map((module): BotModule => ({
        ...module,
        ...(module.setup ? { setup: (turn) => capture('setup', turn, module.setup!(turn)) } : {}),
        ...(module.answerFrame
          ? { answerFrame: (turn, frame) => capture('answerFrame', turn, module.answerFrame!(turn, frame)) }
          : {}),
        ...(module.answerPending
          ? { answerPending: (turn, pending) => capture('answerPending', turn, module.answerPending!(turn, pending)) }
          : {}),
      })),

    observe({ actor, command, source }) {
      const answer = answers.get(actor);
      // 每個決策清一次，鉤子的回傳值不會留到下一個決策。
      answers.clear();
      const hook = source !== 'fallback' && answer?.json === JSON.stringify(command) ? answer.hook : null;
      const tally = (tallies[command.type] ??= { total: 0, strategy: 0 });
      tally.total += 1;
      if (hook) tally.strategy += 1;
      return hook;
    },

    tally: () => tallies,
  };
}
