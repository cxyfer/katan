/**
 * Seafarers 劇本的盜賊目標 fold（劇本 bot spec §4.3）。合法性只讀 hints（P2）：base 的盜賊預設不讀 hints，
 * 在劇本裡會挑到規則不允許的格（世外部落沒有圓片的格、布匹產地的小島、海盜巢穴的任何格）。
 */

import { getProfile } from '@katan/rules';
import type { BotModule } from '../types.ts';
import { moduleHints } from '../view.ts';

/**
 * New Shores（含 SF+CK）原樣回傳（SB-D7）。海盜巢穴沒有任何盜賊目標。其他劇本：陸地部分只留 hints 的
 * `robberTargets`，海與外框（null）部分只留 `pirateTargets`。保底路徑也會呼叫：查不到 profile 時原樣回傳，不 throw。
 */
export const seafarersRobberTargets: NonNullable<BotModule['robberTargets']> = (view, _selfId, targets) => {
  const scenario = getProfile(view.profileId)?.scenario;
  if (scenario === undefined || scenario === null || scenario === 'new-shores') return targets;
  if (scenario === 'pirate-islands') return [];
  const hints = moduleHints(view.hints, 'seafarers');
  const land = new Set<number>(hints?.robberTargets ?? []);
  const sea = new Set<number | null>(hints?.pirateTargets ?? []);
  return targets.filter((target) =>
    target !== null && view.board.terrain[target] !== 'sea' ? land.has(target) : sea.has(target),
  );
};
