/**
 * Seafarers 的 BotModule（SF 計畫 §4）。SF-1 註冊模組並接上全部 0.4.1 鉤子：保底與節奏已完成，
 * 其餘鉤子先接到 stub 檔，後續切片只改各自的檔案，不必再改這裡：
 * - `plan.ts`（SF-2a）：economy 鉤子與 `planStep`
 * - `actions.ts`（SF-2a）：`actions` 與 `freeRouteCandidates`；`phase`（劇本 bot SB4 起：做了就獲勝的一步）
 * - `frames.ts`（SF-2b）：`answerFrame`
 * - `bandit.ts`（SF-2b）：`banditCandidates` 與 `preroll`
 * - `setup.ts`（SF-2b）：`setup`
 * - `targets.ts`（劇本 bot SB0b）：`robberTargets`
 * - `scenarios/`（劇本 bot SB1 起）：各劇本專屬的策略，由上面的鉤子依 `profile.scenario` 分派；
 *   `answerPending`（布匹產地偷布匹、喀坦奇觀的致勝免費路線）與 `keepCandidate`（喀坦奇觀保留蓋層費用，SB6）
 *   直接接到 `scenarios/` 的檔案
 */

import type { BotModule } from '../types.ts';
import { seafarersActions, seafarersFreeRouteCandidates, seafarersPhase } from './actions.ts';
import { seafarersBanditCandidates, seafarersPreroll } from './bandit.ts';
import { seafarersDuty } from './duty.ts';
import { seafarersAnswerFrame } from './frames.ts';
import { seafarersEconomy, seafarersPlanStep } from './plan.ts';
import { clothAnswerPending } from './scenarios/cloth.ts';
import { tribeAnswerPending } from './scenarios/tribe.ts';
import { wonderAllowTrade, wonderKeepCandidate, wondersAnswerPending } from './scenarios/wonders.ts';
import { seafarersSetup } from './setup.ts';
import { seafarersRobberTargets } from './targets.ts';

/**
 * Bot 能玩的 Seafarers 劇本（D-SF9）。SF-4 起放行 `new-shores`（Heading for New Shores），劇本 bot 的開放切片
 * 逐一加入過了閘門的劇本（SB1：`four-islands`、`through-the-desert`；SB2：`new-world`；SB5：`cloth-for-catan`；
 * SB3：`fog-islands`；SB4：`forgotten-tribe`；SB6：`wonders-of-catan`；SB7b：`pirate-islands`）；
 * 其他劇本不會被自動放行，新增劇本時須同步更新 `support.test.ts` 的快照。
 */
export const SUPPORTED_SCENARIOS: readonly (string | null)[] = [
  'new-shores',
  'four-islands',
  'through-the-desert',
  'new-world',
  'cloth-for-catan',
  'fog-islands',
  'forgotten-tribe',
  'wonders-of-catan',
  'pirate-islands',
];

/** 各指令的思考延遲（毫秒，§4.6）。每個行動視窗的指令上限維持 40，不設 `maxCommandsPerWindow`。 */
export const SEAFARERS_PACING: Readonly<Record<string, number>> = {
  'build.ship': 900,
  'setup.placeShip': 600,
  'ship.move': 700,
  'gold.choose': 800,
  // 其餘劇本的指令（劇本 bot spec §4.7）。S9 第一個港口的長延遲只在 server 端處理。
  'fog.choose': 700,
  'harbor.place': 800,
  'world.harbor': 800,
  'cloth.robber': 800,
  'cloth.steal': 800,
  'seven.steal': 700,
  'pirate.gift': 700,
  'wonder.choose': 1000,
  'wonder.build': 900,
};

/** 依劇本分派 base 待決效果的搶答；布匹產地、喀坦奇觀與世外部落以外回 undefined。 */
const seafarersAnswerPending: NonNullable<BotModule['answerPending']> = (turn, pending) => {
  const cloth = clothAnswerPending(turn, pending);
  if (cloth !== undefined) return cloth;
  const wonders = wondersAnswerPending(turn, pending);
  return wonders !== undefined ? wonders : tribeAnswerPending(turn, pending);
};

export const seafarersBotModule: BotModule = {
  id: 'seafarers',
  supports: (profile) => SUPPORTED_SCENARIOS.includes(profile.scenario),
  duty: seafarersDuty,
  answerFrame: seafarersAnswerFrame,
  answerPending: seafarersAnswerPending,
  setup: seafarersSetup,
  phase: seafarersPhase,
  preroll: seafarersPreroll,
  actions: seafarersActions,
  freeRouteCandidates: seafarersFreeRouteCandidates,
  banditCandidates: seafarersBanditCandidates,
  robberTargets: seafarersRobberTargets,
  planStep: seafarersPlanStep,
  keepCandidate: wonderKeepCandidate,
  trade: { allowTrade: wonderAllowTrade },
  economy: seafarersEconomy,
  pacing: SEAFARERS_PACING,
  // 非行動者在 gold frame 與打贏海盜的獎勵 frame 裡也要作答（依序輪到自己時）。
  responseCommands: ['gold.choose', 'pirate.gift'],
};
