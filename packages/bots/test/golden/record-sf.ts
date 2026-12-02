/**
 * 錄製 SF／SF+CK golden fixture（`sf-v046.json`），輸出到 stdout，每局耗時印到 stderr。基準是劇本 bot 切片
 * 改動任何 bot 程式碼之前的決策序列；之後只有在刻意改變 New Shores 決策時才重錄，並在 PR 寫明原因。
 *
 * 在 repo 根目錄執行（先 bundle 再跑；先寫到暫存檔，錄製失敗時才不會截斷現有的 fixture）：
 *   pnpm exec esbuild packages/bots/test/golden/record-sf.ts --bundle --platform=node --format=esm --outfile=/tmp/golden-sf.mjs \
 *     && node /tmp/golden-sf.mjs > /tmp/sf-v046.json \
 *     && cp /tmp/sf-v046.json packages/bots/test/golden/sf-v046.json
 */

import { playSfGolden, SF_GOLDEN_GAMES, sfGoldenProblems } from './sf-games.ts';

// 本套件不載入 Node 型別；輸出與計時只需要這兩個全域。
declare const console: { log(text: string): void; error(text: string): void };
declare const performance: { now(): number };

let total = 0;
const records = SF_GOLDEN_GAMES.map((game) => {
  const started = performance.now();
  const { run, record } = playSfGolden(game);
  const elapsed = performance.now() - started;
  total += elapsed;
  // 有拒絕、卡死或沒有終局的局不能當基準。
  const problems = sfGoldenProblems(game.id, run);
  if (problems.length > 0) throw new Error(problems.join('; '));
  console.error(`${game.id}: ${record.steps} steps, ${(elapsed / 1000).toFixed(2)} s`);
  return record;
});
console.error(`total: ${records.length} games, ${(total / 1000).toFixed(2)} s`);

console.log(JSON.stringify(records, null, 2));
