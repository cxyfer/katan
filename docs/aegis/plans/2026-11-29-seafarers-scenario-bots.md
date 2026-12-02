# 航海家其餘劇本的電腦對手：逐切片實作計畫（v0.4.7）

日期：2026-11-29。狀態：**實作計畫；SB0a–SB7b 已合併進 `release/v0.4.7`（#247–#259），SB8 收尾見工作紀錄。本計畫 §0 列出的項目已經使用者確認（2026-11-29）。**

對應 spec：`docs/aegis/specs/2026-11-28-seafarers-scenario-bots.md`（以下簡稱「spec」）。基準：`release/v0.4.7` @ `9a068ae`；它和 `b250571`（v0.4.6-rc.2）之間 `packages/` 沒有差異，所以 bot 程式碼相同。

本文件是 Aegis 工作紀錄，不是權威的執行期決策；權威需求以 `docs/SPEC.md` §4.9 為準。未加註的章節號（§7、§7.2 等）指 spec；本計畫自己的章節寫成「本計畫 §n」。SB-D1–SB-D10、N1–N9、R1–R7 也指 spec 的同名項目。

路徑一律從 repo 根目錄寫起。標「新增」的檔案目前不存在，由該切片建立；之後的切片再提到它時不重複標記。

## 0. 前提與已確認事項

| # | 事項 | 本計畫採用的值 | 狀態 |
|---|---|---|---|
| U1 | spec §7 的門檻數字與 SB-D6、SB-D7、SB-D8 | 照 spec 的現行文字實作；§7 的數字視為初值 | 使用者已確認（2026-11-29） |
| U2 | SB-D9：S9 重抽版圖的窗口 | bot 放第一個 `world.harbor` 時延遲約 8 s（`packages/server/src/bot-driver.ts:318` 的 `evaluate` 由 state 算出旗標，傳進 `:583` 的 `delayFor`）；重抽成功時 `packages/server/src/game.ts` 的 `tryApplyRegenerate` 通知 BotDriver 重新計時；SB2 另加一個不論採哪種做法都要有的 server 測試 | 使用者已確認（2026-11-29） |
| U3 | SB-D10：S7 的 Q2 指標 | `fortress.attacked` 中 `warships ≥ 3` 的比例 ≥ 70%；攻擊次數只報告 | 使用者已確認（2026-11-29） |

已定、不再詢問的事項：

- **easy 的劇本例外**（SB-D3）：easy 在 S5 也移船去拿禮物，在 S6 也移海盜。只在該劇本生效，New Shores 不變。
- **時序**：SB0 現在就在 `release/v0.4.7` 開工。v0.4.6 stable 目前等 PR #240（docs 改名，等 AI 審查）合併後發版。發版後由 P0 把 master merge 回 `release/v0.4.7`，最晚在第一個開放切片合併之前完成。
- **S7 `pirate.gift` 的 server 測試**（保底接手、restart 後繼續作答）放在 SB7b。

U1–U3 已確認；之後若再更動，只影響門檻數字與 SB2、SB7b 的個別項目，不改切片的劃分與順序。

## 1. 依賴與順序

```
P0（v0.4.6 stable 發版後，最晚在第一個開放切片合併前）

SB0a → SB0b → SB0c ─┬→ SB1
                    ├→ SB2
                    ├→ SB3
                    ├→ SB4
                    ├→ SB5
                    ├→ SB6
                    └→ SB7a → SB7b
SB1 … SB7b（含沒過閘門而未開放者）→ SB8
```

- SB0a、SB0b、SB0c 是一條直線，不並行：
  - SB0b 的 `answerPending` 包裝需要 SB0a 的 `policy-instrument.ts`。
  - SB0c 要用 SB0b 匯出的 `bonusIslands`。
- 所有開放切片（SB1–SB7b）都依賴 SB0a、SB0b、SB0c 全部。SB7a 也依賴 SB0c，因為它改的 `plan.ts`、`actions.ts`、`setup.ts` 與 `siteBlocked` 都以 SB0c 的語意為準。
- **PR 順序**：SB0a → SB0b → SB0c → SB1 → SB2 → SB5 → SB3 → SB4 → SB6 → SB7a → SB7b → SB8。
- **server 參數化測試檔不依賴任何開放切片**：SB0b 建立 `packages/server/test/seafarers-scenario-bots.test.ts`，8 列都斷言 `E_INVALID_BOT`。SB1 整個延後時，其他開放切片照樣有這個檔可改。開放切片合併前要 rebase 到最新的 `release/v0.4.7`，再改共用清單（本計畫 §3）。
- **同時進行的切片最多 3 個**（劇本 spec `docs/aegis/specs/2026-11-22-seafarers-scenarios.md` 的 D11）。SB6 與 SB7a／SB7b 最大，排在前面的切片校準好 harness 之後再開始。
- **退路**（SB-D2）：發版前沒過閘門的劇本不加進 `SUPPORTED_SCENARIOS`，留到下一版。SB8 的文件照實寫。

## 2. 各切片

### P0：把 master（v0.4.6 stable）merge 回 `release/v0.4.7`

- **目標**：stable 發版後，讓 `release/v0.4.7` 包含 v0.4.6 的 release commit。
- **檔案**：merge 帶進來的 v0.4.6 release commit（根 `package.json` 等的版本號）與 PR #240 的 docs 改名。不改 bot、規則或伺服器程式碼。
- **鉤子**：無。
- **測試**：重跑 `packages/bots/test/sf-golden.test.ts`（若 SB0a 已合併）與 `packages/bots/test/golden-base.test.ts`。
- **合併方式**：SB-D5 squash 規則的例外。squash 只帶入檔案差異，v0.4.6 的 release commit 不會成為 `release/v0.4.7` 的祖先。所以 merge 分支用 `git merge master` 建立（不 rebase），PR 以 **Create a merge commit** 合併，同 `RELEASING.md:44-46` 的第 2 條路徑。
- **驗收**：`git merge-base --is-ancestor <v0.4.6 stable release commit> release/v0.4.7` 成立；`pnpm verify` 通過；golden 0 差異。
- **依賴**：v0.4.6 stable 已發版（等 PR #240）。最晚在第一個開放切片（SB1）合併前完成。
- **風險**：PR #240 的 docs 改名可能和 SB0a、開放切片改的文件（`RELEASING.md`、`docs/aegis/INDEX.md`、`docs/FIDELITY.md`、`docs/SPEC.md`、`docs/API.md`）衝突，在 P0 的 PR 裡解決。`packages/` 不受影響，所以 golden 也不受影響。做法：在獨立的 worktree 開 merge 分支，以 PR 合併，不直接 push base 分支。

### SB0a：回歸基準與測試基礎設施（行為不變）

- **目標**：在改任何 bot 程式碼之前，先鎖住 SF／SFCK 的決策序列，並備好劇本測試要用的 harness。
- **檔案**：
  - 不改 `packages/bots/test/golden/driver.ts`：它的投影不帶 events（:118），server 會傳入整局歷史（`packages/server/src/bot-driver.ts:378`），`bankTradesThisTurn`（`packages/bots/src/trade.ts:226`）又依同回合事件改變選擇。
  - 新增 `packages/bots/test/golden/sf-v046.json`：用 harness 的 `runBotGame`（投影帶歷史，`packages/bots/test/harness.ts:135`），以 `onDecision` 接 `createDecisionHasher`（`packages/bots/test/harness.ts:844`）錄製。每局記 `steps`、`seq`、勝者、結束原因與雜湊。範圍：sf-new-shores 3／4 人、sf-new-shores-paired 5／6 人、sf-ck-new-shores 3／4 人、sf-ck-new-shores-paired 5／6 人；座位 `mixedLevels`；種子 1–6，另每個 profile × 人數各一局保底席（seat 1、種子 1）；完整對局。
  - 新增 `packages/bots/test/sf-golden.test.ts`：逐局比對；登記在 `packages/bots/test/families.ts` 的 `seafarers` family。`goldenMismatches` 綁定 base 的 `GOLDEN`，所以加可選的 fixture 參數，預設仍是 base 的 fixture。
  - `packages/bots/test/harness.ts`：
    - 劇本 profile 的種子函式（判定：`ruleModules` 含 `seafarers`，而且 `scenario` 不是 null 也不是 `new-shores`）：`BOTS_SEEDS` 未設 → `[1]`；設成 n → `1..min(n, 5)`。現行的 `seedsFor`（:184）只看 `ruleModules`，劇本 profile 會跑 3 個種子。
    - `PROFILE_LIMITS`（:222）加 8 筆暫訂值：步數上限 5,000、看門狗 N 60；S7、S8 為 8,000 步、N 80。
    - `createWatchdog`（:272）預留可選的 `progress`，預設關閉。
  - `packages/bots/bench/survey.ts`：各切片的 Q3 校準要用，所以在這裡接好，不等 SB8。
    - 自己的 parser（:637）加 `--setup-mode`，傳進 `runBotGame`（:228；現行沒有傳，會跑 variable）。`packages/bots/bench/args.ts` 是 `run.ts` 的 parser，不改。
    - events 統計（:226、:241-249）補上 spec §7.2 的劇本事件。
    - 報告補上 Q3 要的 decide 平均與最大耗時、策略閒置的保底次數（spec §7.3）。
    - 策略作答的計數與 Q2 共用 `policy-instrument.ts`：standard／easy 座位（:216）現在經 `packages/bots/bench/roles.ts` 的 `policyOf` 取 `heuristicPolicy(role)`；計數時改用 `createBotPolicy(level, { modules })`（`packages/bots/src/policy.ts:15`），`modules` 是 `policy-instrument.ts` 包過的模組清單。
    - `survey.ts` 拒絕 `botsCanPlay` 不成立的 profile（:869），所以校準在各切片分支加進 `SUPPORTED_SCENARIOS` 之後才跑。
  - `packages/bots/test/modules/types.ts`：`ModuleTestKit` 加可選的 `progress?(state): number`。
  - 新增 `packages/bots/test/policy-instrument.ts`：包裝 `setup` 與 `answerFrame`，只把「鉤子本身回傳、且與送出指令 JSON 相同」的答案記成策略作答。
  - `packages/bots/test/matrix.test.ts`：在 :203 那組旁加兩條斷言（未設 `BOTS_SEEDS` 時劇本 profile 為 `[1]`；`BOTS_SEEDS=10` 時為 1–5）。
  - `RELEASING.md`：bot 閘門那段（:141-147）註明劇本 profile 在 `pnpm verify` 跑 1 個種子、`BOTS_SEEDS=10` 時跑 5 個。
  - `docs/aegis/specs/2026-11-22-seafarers-scenarios.md` §7.4：加註「電腦對手見 `docs/aegis/specs/2026-11-28-seafarers-scenario-bots.md`」。
  - 新增 `docs/aegis/work/2026-11-28-seafarers-scenario-bots.md`（work record），並在 `docs/aegis/INDEX.md` 登記一列。
- **鉤子**：不新增 bot 端鉤子。
- **測試**：`sf-golden.test.ts` 自我比對；`matrix.test.ts` 的兩條新斷言；`policy-instrument.ts` 的單元測試（包住 SF 模組後計數正確，`duty` 代答不算策略）；手動以 `survey.ts --setup-mode fixed` 對 New Shores 跑一局，確認選項生效。
- **驗收**：
  - golden 在 `9a068ae` 上錄製，自我比對通過。
  - work record 記下 SF／SFCK 現行 Q2 的精確計數，作為 SB0 之後比對的基準。
  - 其他測試不受影響；`pnpm verify`。
- **依賴**：無。現在就在 `release/v0.4.7` 開工。
- **風險**：golden 的執行時間。56 局合計約 37 s（2026-11-30 實測）；仍太慢就只錄 checkpoint 雜湊。劇本局的基線是每局 ≤ 2.3 s；`GAME_TIMEOUT` 120 s（`packages/bots/test/harness.ts:59`）是每個 `it`，不是每個檔。

### SB0b：保底、安全與平台鉤子（不開放任何劇本）

- **目標**：§4.3 的每個新 frame 與 setup 階段都有必定合法的保底，8 個 profile 在保底下都不再卡死；補上會被規則拒絕的三個缺口（強盜格、S6 偷牌、S7 騎士）。
- **檔案**：
  - rules，`packages/rules/src/index.ts`，只新增匯出：
    - N1：`bonusIslands`（純函式，`packages/rules/src/modules/seafarers/islands.ts:41`）。島的判定沿用 bot 的 `islandsAt(model, v)`（`packages/bots/src/sea.ts:58-67`），不匯出 rules 吃 `GameState` 的那個。
    - N2：`FOG_FRAME`、`PIRATE_GIFT_FRAME`、`SEVEN_STEAL_FRAME`、`HARBOR_FRAME as SF_HARBOR_FRAME`，以及 `CLOTH_ROBBER_COMMAND`、`WORLD_HARBOR_COMMAND`、`PIRATE_GIFT_COMMAND`、`SEVEN_STEAL_COMMAND`。`HARBOR_FRAME` 這個名字已被 C&K 用掉（根入口匯出成 `CK_HARBOR_FRAME`），所以 SF 的要改名。`fog.choose`、`harbor.place`、`cloth.steal`、`wonder.choose`、`wonder.build` 沒有常數，bot 寫字面字串，與 `gold.choose` 相同。
  - 新增 `packages/bots/src/modules/seafarers/targets.ts`：`robberTargets` fold。
    - scenario 是 `new-shores` 時原樣回傳（SB-D7）。
    - 其他劇本：陸地部分與 `hints.modules.seafarers.robberTargets` 取交集；海與 null 部分與 `pirateTargets` 取交集。
    - S7 一律回 `[]`。
    - scenario 以 `getProfile(view.profileId)?.scenario` 判定，取不到時不得 throw。
  - `packages/bots/src/modules/seafarers/index.ts`：
    - 掛上 fold。
    - `responseCommands`（:47）加 `pirate.gift`。這是唯一由非行動者送出的新指令；`harbor.place` 只會由行動者送出。
    - `SEAFARERS_PACING` 加 9 個鍵：`fog.choose` 700、`harbor.place` 800、`world.harbor` 800、`cloth.robber` 800、`cloth.steal` 800、`seven.steal` 700、`pirate.gift` 700、`wonder.choose` 1,000、`wonder.build` 900（ms）。`cloth.steal` 與 `pending.steal` 一致，取 800。
  - `packages/bots/src/modules/seafarers/duty.ts`：依 `setup.stage` 與 `pending.kind` 分派，不依 hint 鍵是否存在（S5 與 S9 的 hints 共用鍵名）。module frame 先檢查 `responders[0] === self`：
    - setup `robber` → `cloth.robber { hex: targets['cloth.robber'][0] }`
    - setup `harbor` → `world.harbor { edge: targets['world.harbor'][0] }`
    - `seafarers.fog` → `fog.choose { hex: data.hexes[0] }`
    - `seafarers.harbor` → `harbor.place { edge: harborChoices.edges[0], harbor: harborChoices.harbors[0] }`（`harborChoices` 是 `{ harbors, edges }`，`packages/rules/src/modules/seafarers/tribe.ts:141`）
    - `seafarers.pirateGift` → `pirate.gift { resource: pirateGift[0] }`
    - `seafarers.sevenSteal` → `seven.steal { victim: sevenSteal[0] ?? null }`
    - S6 的 `steal` 沒有 `handSize > 0` 的候選時 → `cloth.steal { victim: clothVictims[0] }`
  - `packages/bots/src/base/duty.ts:27-30` 的 steal 與 `packages/bots/src/heuristic.ts` 的 `stealVictim`：先濾掉 `handSize = 0` 的候選。base 的 `stealCandidates` 本來就要求 `totalCards > 0`（`packages/rules/src/engine.ts:1535`），所以其他 profile 逐指令不變。
  - N5：
    - `packages/bots/src/modules/types.ts`：`BotModule` 新增 `answerPending?(turn, pending)`；`BasePending` 移到這裡匯出。
    - `packages/bots/src/heuristic.ts:78`：在 `basePendingDecision` 之前用 `firstAnswer` 問模組。`undefined` 表示沒意見、照舊走 base；null 再退回保底。
    - 模組自己檢查 actor。SF 只在 S6 且 `clothVictims` 非空時作答；SB0b 只接上鉤子，策略在 SB5。
    - `packages/bots/test/harness.ts:424` 的 `naiveModule` 不保留 `answerPending`；`naivePolicy`（:437-438）走 `naiveModule`，所以 naive 座位不受影響。
  - `packages/bots/test/policy-instrument.ts`：加上 `answerPending` 的包裝。
  - `packages/bots/src/modules/seafarers/plan.ts` 的 `seafarersEconomy.awards`：S6、S7 回 `{ longestRoad: false }`，只依 scenario 判斷。`awards` 沒有 `largestArmy`；S7 的騎士由 fold 擋掉（見 S7 騎士）。
  - S7 騎士：fold 回 `[]` → `banditChoice` 回 null → base 的 `knightDecision`（`packages/bots/src/heuristic.ts:248-259`）在 S7 永遠不出騎士。這個切片只需確認這條路；改裝戰船的 `hex: null` 指令在 SB7b。
  - 新增 `packages/server/test/seafarers-scenario-bots.test.ts`：以 profile 參數化，8 個劇本各一列，一開始都斷言加入 bot 回 `E_INVALID_BOT`。建房 helper 支援 `setupMode` 與 `botFirst`（spec §7.3）。真人連線與真人的設置步驟沿用 `packages/server/test/seafarers-bots.test.ts` 的 `liveSocket`（:83）與 `humanStep`（:160），移到共用的 test helper 或在新檔照樣實作。各開放切片把自己那一列改成可以加入。
  - `packages/bots/test/families.ts`：新增 `seafarersScenarios` family，登記 `sf-scenarios-fallback.test.ts`。family 的守門要求登記檔存在、且以單引號字面值寫出 profile id，所以 family 和第一個寫出 8 個 profile 的測試檔一起建立。之後各開放切片把自己的測試檔加進來。
- **鉤子**：`robberTargets` fold；SF `duty` 與 `setup` 接手 setup 的 `robber`／`harbor` 階段；`answerPending`（N5）；`awards`。
- **測試**：
  - 更新會因鉤子形狀而壞的既有斷言，並在 PR 說明。這些是預期的變動，決策逐指令不變由 golden 保證：
    - `packages/bots/test/sf-duty.test.ts`：:584 pacing 精確相等、:588-590 responseCommands、:595-600「hooks nothing the skeleton never calls」（`robberTargets` 與 `economy.awards` 現在存在）。:573 的 `SUPPORTED_SCENARIOS` 在開放切片才改（本計畫 §3）。
    - `packages/bots/test/support.test.ts:163-168`：SFCK 組合的 `botResponseCommands` 多出 `pirate.gift`。
    - test kit 的 `responseCommands` 可以選擇性補上。
    - `sf-decisions` 與 `sfck-strategy` 的期望值不變。
  - `packages/bots/test/support.test.ts`：S0 的拒絕測試改寫成「尚未開放的劇本」清單，清單隨開放切片縮短。
  - 新增 `packages/bots/test/sf-scenarios-fallback.test.ts`（保底混座）：
    - 每一局都傳 `watchdogRolls: null`，比照 `packages/bots/test/sf-fallback.test.ts:65` 與 `packages/bots/test/fallback.test.ts:43`。全保底局永遠不得分，SB6 之前的 S8、SB7b 之前的 S7 也不可能終局，看門狗會誤判。斷言：0 拒絕、不卡死，沒有終局時跑滿 800 步。
    - 每個 profile 一局：3 人、fixed，座位 `[standard, fallback, easy]`，800 步內 0 拒絕、不卡死。
    - S6 另跑一局 variable，S9 用 variable，都明確傳 `setupMode`；S6 variable 與 S9 各加一局 `[fallback, standard, easy]`（保底坐 seat 0，當起始玩家）。
    - S5 另跑一局全保底座位 `[fallback, fallback, fallback]`（3 人、fixed、種子 1）。混座局裡由 standard 或 easy 擲出的 7 量不到保底（保底取 fold 第一項，`packages/bots/src/base/duty.ts:22-25`；7 的移動義務交給當前行動者，`packages/rules/src/engine.ts:1178-1183`）。斷言讀 harness 的 `StepInfo`：至少一步 `command.type === 'pending.moveRobber'`、`actor` 是 `before` 的當前行動者，整局 0 拒絕。全保底座位不受策略切片影響，種子不必重選。
    - 不要求出現 pirateGift。
  - 新增 `packages/bots/test/sf-scenarios-fixed.test.ts`（I9 固定盤面，fallback、standard、easy 各跑一次，`applyCommand` 接受）：
    - S5：fold 的第一項是有圓片的格。
    - S6：最佳候選是小島時，fold 仍只給合法格。
    - S6：唯一的候選人有布匹、0 張手牌。
    - S7：`playedKnights = 2`、手上有騎士時不出騎士（SB7b 前）。
    - S9：送出的是 `world.harbor`。
    - 每個新 frame 的保底都被接受。
    - 這一階段還沒有策略，standard 與 easy 都退回 duty，只證明合法；策略的 I9 由各切片補（見各切片的「測試」）。
  - 新增 `packages/bots/test/sf-scenarios-fuzz.test.ts`：每個新 frame 各 20 個擾動狀態，用劇本自己的 perturb，注入的 frame 必須和 state 一致：
    - fog 的 `data.hexes` ⊆ 剩餘空格，長度 ≥ 2。
    - harbor 的作答者 held ≥ 1 且有合法邊。
    - pirateGift 注入 `pirateIslands.warships ≥ 2`。
    - S7、S8 不佈置 `moveRobber`，也不把海盜移出航道。
  - 擴充 `packages/bots/test/fallback.test.ts`：S6 的 steal 案例。
- **驗收**：
  - 8 個 profile 的保底混座 0 拒絕、不卡死（看門狗關閉，沒有終局時跑滿 800 步）。
  - S5 全保底那局由保底座位送出 `pending.moveRobber` 且被接受；S6 小島案例通過。
  - server 參數化測試的 8 列都回 `E_INVALID_BOT`。
  - golden 0 差異；`pnpm verify`。
- **依賴**：SB0a。
- **風險**：`stealVictim` 的過濾在其他 profile 必須是 no-op；另一個會產生候選的模組是 SFCK，它的候選由 SF 的海盜產生。golden 證明這點。

### SB0c：島嶼獎勵泛化（New Shores 逐指令不變）

- **目標**：島嶼獎勵改讀 `profile.islandBonus`，S2、S4、S8、S9 開始替獎勵估值；船計畫的可建性交給 `siteBlocked`。`sf-new-shores-*` 與 `sf-ck-*` 逐指令不變。
- **檔案**：
  - `packages/bots/src/modules/seafarers/plan.ts`：
    - 船計畫的島嶼過濾（`islandRules`，:94 的 `islandSettlementPlans` 與 :191 的 `seaAccessValue` 兩處）：沒有 `profile.islandBonus` 時不依島編號過濾；有的話保留 `bonusIslands(rule, islandsAt(model, v), home)` 非空的點，與是否已領過無關（等同現行 New Shores）。
    - `skip: 'home'` 而 `modules.seafarers.home?.[self]` 為 undefined 時，一律視為沒有獎勵島，不得用 `bonusIslands` 的預設空 home（空 home 會讓所有島都計分）。
    - `islandSiteValue` 改用 `rule.points`。`ISLAND_BONUS_VP`（:36）不再參與計算。
    - 新增 `unclaimedIslandsAt(model, v, claimed)`，內部讀 `islandBonus` 與 `home[self]`。
  - `packages/bots/src/modules/seafarers/actions.ts`：`islandSettlements`（:77-91）與 `unclaimedIslandSpots` 都經 `unclaimedIslandsAt` 取值。`islandSettlements` 的倍率改成 `rule.points`，不再乘固定的 `ISLAND_BONUS_VP`，S8、S9 的立即聚落按 1 分估值。
  - `packages/bots/src/modules/seafarers/setup.ts`：
    - 地理候選與 VP 加成分開（spec §4.2）。`baseSites`（:63-82）只做地理篩選，不依 home：`skip: 'main'` 時保留 `islandsAt(model, v)` 含非 island 1 的點（New Shores 與現行相同）；`skip: 'home'` 與沒有 `islandBonus` 時不依島編號排除（小島交給 `siteBlocked`）。現行取最小島 id 再排除 island 1 的寫法，在 S4（6 個交叉點同時碰到 1、2）、S2（沒有 island 1）、S6（island 1 是北大島）、S9（island 1 是隨機的島）都會錯。
    - `IslandSite` 另加 `islands`（`islandsAt` 的完整清單），VP 加成讀它；既有的 `island` 欄位保留（`packages/bots/test/sf-frames.test.ts:1062` 讀它）。
    - `ISLAND_VP_VALUE`（:34）改成 `3 × rule.points`。
    - `islandSites`（:87）的 VP 加成 = `bonusIslands(rule, islands, home)` 中未領的島數 × `ISLAND_VP_VALUE`；home 未投影時為 0。
    - 所以設置第 2 輪的 `islandSetupBonus` 在 `skip: 'home'` 劇本仍有登島價值，只是不含 VP。
    - `islandSetupBonus`（:116）的迴圈依 profile 分流（spec §4.2）：`scenario === 'new-shores'` 維持現行迴圈；其他 profile 只算 `1 ≤ ships ≤ SETUP_REACH` 的點，並排除 `model.neighbors[vertex]`；`skip: 'home'` 與沒有 `islandBonus` 時，再排除與 `vertex` 同島的點（`site.islands` 與 `islandsAt(model, vertex)` 有交集）。`reachFrom` 從 `vertex` 出發，`distance[vertex] = 0`（:120-124），放寬 `baseSites` 後 `vertex` 本身與鄰點都會被當成登島目標，S4 碰到 island 1、2 的點也會把自己算進去。New Shores 不套用：`isSeaEdge`（`packages/bots/src/board.ts:200`）含兩側都是海的邊，主島海岸點可能經一條海邊鄰接小島點，排除鄰點會改變現行的值。
  - 下游 `packages/bots/src/modules/seafarers/bandit.ts`（海盜評分）與 `packages/bots/src/modules/seafarersCitiesKnights/{chase,rescore,setup}.ts`：只確認簽章，行為由 golden 涵蓋。
- **鉤子**：`economy.siteBlocked` 成為可建性的唯一入口；各劇本的實作在自己的切片（S5 在 SB4、S6 在 SB5、S7 在 SB7a）。
- **測試**：
  - `packages/bots/test/sf-frames.test.ts:1066-1071`：對照組只把 `scenario` 設成 null，泛化後差值變 0；而且以陣列索引對齊，放寬 `baseSites` 後沒有 `islandBonus` 的那組多了主島點，索引會錯位。改成：
    - 零加分對照保留相同的地理篩選（同一個 `skip: 'main'` 模型），用「獎勵島已全部領完」的 `claimed`。
    - 以 `site.vertex` 建 `Map` 比對（同檔 :1083 的寫法）。`{ points: 2 }` 差值 = 6；另加 `{ points: 1, skip: 'main' }` 的案例，差值 = 3。
    - `islandBonus: undefined` 時，`skip: 'main'` 那組的每個點按 `vertex` 查到的值都等於零加分對照。
  - 新增 `packages/bots/test/sf-islands-parity.test.ts`：8 個劇本盤面上，每個交叉點的 bot `islandsAt` 都與 rules 相同；`bonusIslands` 在 S2、S4、S8、S9 的值。
  - I9：S3 翻開的陸地旁會產生島嶼計畫。翻開的陸地島編號維持 0，不能被過濾掉。
  - S2、S9 設置第 2 輪（home 未投影）：`islandSites` 非空。固定一個 1–3 艘船內有另一座島空點的海岸點（S9 用種子 3 或 4，種子 1、5 是單一陸塊），`islandSetupBonus` > 0，而且不含 VP。
  - 同一盤面的內陸點（不碰任何海邊）：`islandSetupBonus === 0`。
  - S8 的立即聚落：未領獎勵島上的點，`islandSettlements` 的分數比同點的 base 聚落多 `rule.points`（S8 為 1），不是 2。
- **驗收**：golden 0 差異；`sf-decisions`、`sfck-strategy` 的期望值不變；work record 記下 SF／SFCK Q2 的精確計數，與 SB0a 的基準相同；`pnpm verify`。
- **依賴**：SB0b（`bonusIslands` 的匯出）。
- **風險**：S4 與 New Shores 的 `islandBonus` 同為 `{ points: 2, skip: 'main' }`，光看它分不出兩者。依 `islandBonus` 分流的共用程式碼，在 `{2, 'main'}` 下的數值與候選集合必須和現行相同；不得多出 0 分的候選，因為 `packages/bots/src/economy.ts:304-306` 會重排計畫。S4 專屬的行為一律以 `profile.scenario === 'through-the-desert'` 為條件。

### SB1：S2 四島群島與 S4 穿越荒漠（開放 `four-islands`、`through-the-desert`）

- **目標**：S2、S4 的 bot 追島嶼獎勵；S4 被沙漠隔開的外地可以用道路拿獎勵。
- **檔案**：
  - 新增 `packages/bots/src/modules/seafarers/scenarios/islands.ts`：module plan `seafarers.bonusRoadSettlement`，只在 S4 產生。
    - 比照 `coastSettlementPlans` 的道路 BFS。
    - 價值 = base 聚落值 + `rule.points` × 未領的獎勵島數。
    - base 聚落計畫的值寫死在 `packages/bots/src/economy.ts`，`scoreExtras` 只能新增 `<module>.<name>` 計畫，`rescore` 不能新增候選，所以另開一個計畫。立即建造的獎勵只由 `islandSettlements` 給，不另用 `rescore`。
  - `packages/bots/src/modules/seafarers/plan.ts` 的 `seafarersPlanStep`（:266-268）與 `packages/bots/src/modules/seafarers/actions.ts:144` 的 freeRoute 白名單，都接受這個 kind。
  - S2 的 setup 用 SF 的 `seafarersSetupScore`（第 1 輪 = base；第 2 輪加登島價值、缺 wool 扣分），設置階段不估 VP。第一版不考慮 home 的取捨；Q2 不足時再加「第 2 輪與第 1 輪同島」的加權。
  - `packages/server/test/seafarers-scenario-bots.test.ts`（SB0b 建立）：S2、S4 兩列改成可以加入。依 `profile.setupModes` 各跑一次：建房、加 easy 與 standard 座位、開始，讓 BotDriver 走完設置、擲出第一次骰，`botLevels` 是 `['easy', 'standard']`。
    - 開真人連線（`liveSocket`），輪到真人的設置義務用 `humanStep` 推進；BotDriver 只在有真人在線時推進（`packages/server/src/bot-driver.ts:306`），也只替 bot 出手。
    - 預設座序下第一擲屬於房主（`packages/rules/src/engine.ts:1051`），所以用 `botFirst` 讓 bot 坐起始座位，斷言第一個 `turn.rolled` 的 `playerId` 是那個 bot。
  - 本計畫 §3 的同步清單。
- **鉤子**：`scoreExtras`、`planStep`（新 kind）。
- **測試**：
  - 新增 `packages/bots/test/sf-four-islands.test.ts`、`packages/bots/test/sf-through-the-desert.test.ts`：
    - B-GAME：3／4 人 × fixed／variable，座位 `mixedLevels`。
    - cause 斷言：`result` 沒有 cause（視為 target）。
    - Q2：`skipIf(劇本種子數 !== 5)`；CI 只印計數。
    - B-POLICY-SEA 沿用既有寫法。
  - I9：S4 的道路外地產生 `seafarers.bonusRoadSettlement`；New Shores 不產生。
- **驗收**：Q1、Q2（S2、S4）；`BOTS_SEEDS=10` 的結果貼在 PR、寫進 work record；golden 0 差異；`pnpm verify`。
- **依賴**：SB0a（種子函式）、SB0b（`support.test.ts` 的拒絕清單改寫、`seafarersScenarios` family、server 參數化測試檔）、SB0c。
- **風險**：新 plan 在 New Shores 下不得產生任何候選。

### SB2：S9 新世界（開放 `new-world`）

- **目標**：bot 在 setup 的 `harbor` 階段由策略放港口；S9 的島嶼獎勵（`skip: 'home'`）可以拿到；真人在 bot 當起始玩家時仍有時間提出重抽（SB-D9）。
- **檔案**：
  - 新增 `packages/bots/src/modules/seafarers/scenarios/world.ts`：`setup` 鉤子的 harbor 階段策略，依 `world.drawn` 與點值選邊。standard 選「相鄰兩個交叉點點值最高、而且 2:1 港口種類和附近產出相符」的邊；easy 用 `topK`。由 `seafarersSetup` 依 `setup.stage === 'harbor'` 分派。第一版不讀港口池的組成。
  - home 未投影時視為沒有獎勵島（SB0c）。
  - 起始村落不另寫策略：`seafarersSetup` 只把 `harbor` 階段分派給 `world.ts`，`building` 階段照舊走 `seafarersSetupScore`（第 1 輪 = base；第 2 輪加 `islandSetupBonus` 的登島價值、缺 wool 扣 `SHIP_WOOL_PENALTY`，spec §5.8）。
  - `packages/server/src/bot-driver.ts:583` 的 `delayFor`：bot 第一個 `world.harbor` 的延遲拉長到約 8 s（乘上 `delayScale`）。`delayFor(command, runtime)` 只拿得到計時資料，`world.harbor` 每次的形狀也都一樣，判斷不出是不是第一個。所以由呼叫端 `evaluate`（`bot-driver.ts:318`，手上有 `state`）用 rules 的 `canRegenerate(state)`（`packages/rules/src/modules/seafarers/world.ts:110`，等於 `world.placed === 0`）算出 `firstHarbor` 旗標傳進 `delayFor`。`canRegenerate` 目前沒有從 `@katan/rules` 匯出，SB2 只在 `packages/rules/src/index.ts` 補匯出（N9）。`delayFor` 新增參數，例如 `delayFor(command, runtime, { firstHarbor })`；其他指令與其他 profile 不傳，延遲不變。放下第一個港口會關閉重抽窗口（`packages/rules/src/modules/seafarers/world.ts:110-113`）。
  - `packages/server/src/game.ts` 的 `tryApplyRegenerate`（:691-710）：重抽成功時加 revision 並廣播，但不呼叫 `notifyCommitted`，`runtime.changedAt` 不會重置。真人在窗口尾端重抽時，舊計時器醒來發現 revision 變了而重新 `evaluate`，`delayFor` 依舊的 `changedAt` 回 0，bot 立刻在新版圖上放港口。改成在 `publish` 之後呼叫 `notifyCommitted({ gameId, roomId, revision, actorId, commandId: proposalId, events: outcome.events, finished: false })`；`actorId` 是觸發重抽的玩家，由 `proposeRegenerate`／`consentRegenerate` 傳入。`BotDriver.onCommitted`（`packages/server/src/bot-driver.ts:212-230`）因此重設 `changedAt` 並重新排程。
  - `packages/server/test/seafarers-bots.test.ts:136` 的 `seaGame`：:147 寫死 `setupMode`，S9 只有 variable，開房會失敗。改成可傳 `setupMode`，並加 `botFirst`。預設的 `join` 座序讓 seat 0 的房主先手（`packages/server/src/http.ts:326`、`packages/server/src/game.ts:171-184`），第一個 `world.harbor` 由 `setup.order[0]` 放（`packages/rules/src/modules/seafarers/world.ts:61`、`:95`）。`botFirst` 在開局前用 `service.repo.updateMembership` 把第一個 bot 換到 seat 0、房主換到它原本的座位。
  - `packages/server/test/seafarers-scenario-bots.test.ts`：S9 那一列改成可以加入（variable），用 `botFirst`。
  - 本計畫 §3 的同步清單。
- **鉤子**：`setup`（harbor 階段）。
- **測試**：
  - 新增 `packages/bots/test/sf-new-world.test.ts`：
    - B-GAME 只跑 variable，3／4 人。
    - cause 斷言：沒有 cause（視為 target）。
    - Q2：策略放下的 `world.harbor` ≥ 90%，用 `policy-instrument.ts` 計數。`island.bonus` 的分母只算「盤面上至少有一座島不在某位玩家 home 裡」的局，這些局中 ≥ 50% 有人拿到；分母與實測值寫進 work record。
    - B-POLICY-SEA 沿用既有寫法。
  - I9（standard、easy）：`world.harbor` 由策略作答並被接受。獎勵的 I9 用種子 3 或 4；種子 1、5 是單一陸塊，拿不到獎勵。
  - I9（standard）：起始村落直接測 `setup` 鉤子。種子 3 或 4、第 2 輪，選一個 `seafarersSetupScore` 首選與 `setupSpotScore` 首選不同的盤面，斷言 `seafarersSetup` 回的 `setup.placeBuilding` 是 `seafarersSetupScore` 的首選（spec §5.8）。
  - server，不論 SB-D9 最後採哪種做法都要有一條。用 `botFirst` 開局，先斷言 `state.players[state.turn.setup.order[0]]` 是 bot。預設做法下斷言：S9 由 bot 當起始玩家時，bot 的第一個 `world.harbor` 不早於延長後的延遲（× `delayScale`）送出；在這段窗口內提出並全員同意的重抽會生效；bot 放下第一個港口後窗口關閉。
  - server：真人在窗口尾端（延遲的九成以後）完成重抽，bot 的第一個 `world.harbor` 不早於重抽時刻加一整段延遲（× `delayScale`）才送出。沒有 `tryApplyRegenerate` 的通知時，這條會失敗。
- **驗收**：Q1、Q2（S9）；`BOTS_SEEDS=10` 的結果貼在 PR；golden 0 差異；`pnpm verify`。
- **依賴**：SB0a、SB0b、SB0c。SB-D9 若改成別的做法，只換 `delayFor`、`evaluate` 與 `tryApplyRegenerate` 的通知那幾項。
- **風險**：延遲只在 `world.placed === 0` 生效，不得拖慢其他指令；server 測試用 `delayScale` 控制時間，不靠真實 8 s。

### SB3：S3 未知海域（開放 `fog-islands`）

- **目標**：bot 主動探索迷霧（基線 0 次翻開），並在 `fog.choose` 由策略選格。
- **檔案**：
  - rules，`packages/rules/src/index.ts`：N6，匯出 `FOG_TILES` 與 `fogIslandsMap`（或 `FOG_ISLANDS_SOURCE`），只改 `index.ts`。
  - 新增 `packages/bots/src/modules/seafarers/scenarios/fog.ts`：
    - 剩餘組成推算，只讀投影與 N6，不讀 `view.events`（H-I3）：已翻開的格 = 原始空格 − `modules.seafarers.fog`；剩餘板塊 = `FOG_TILES` − 已翻開的地形；剩餘圓片 = 該人數的圓片表 − 已翻開的圓片。
    - `seafarers.explore` 計畫與 planStep。EV = Σ P(地形) × 即時獎勵 + P(陸地) × 開拓點值。即時獎勵：一般陸地 1 張該格資源（`bank` = 0 時為 0）；金礦 1 張自選；海 0。路徑在第一條碰到空格的邊結束，那一步就會翻開，之後重新規劃；目標可以是道路或船。船路 standard ≤ 4、easy ≤ 2。
  - `packages/bots/src/modules/seafarers/frames.ts`：`fog.choose` 策略，選讓自己之後最容易開拓的空格。
  - `packages/server/test/seafarers-scenario-bots.test.ts`：S3 那一列改成可以加入。
  - 本計畫 §3 的同步清單。
- **鉤子**：`scoreExtras`、`planStep`（`seafarers.explore`）、`answerFrame`（`seafarers.fog`）。
- **測試**：
  - 新增 `packages/bots/test/sf-fog-islands.test.ts`：
    - B-GAME 3／4 人 × fixed／variable；cause 斷言：沒有 cause（視為 target）。
    - Q2：≥ 80% 的局有 `fog.revealed`，平均每局 ≥ 2 次；`fog.choose` 用 `policy-instrument.ts` 計數。
    - 共同門檻的歸屬：同一座位的 `build.road`／`build.ship` 直接產生 `fog.revealed`，或之後同一座位的 `fog.choose` 產生，都算數。
    - B-POLICY 決定性：4 人、種子 1，重播兩次，指令序列逐一相同。
    - B-POLICY-SEA 依指令類型核對計畫的下一步：`build.road` ∈ `legalRoads`、`build.ship` ∈ `legalShips`。`seafarers.explore` 的下一步可以是道路，引擎在道路建成後也會探索（`packages/rules/src/modules/seafarers/index.ts:266`），只查 `legalShips` 會誤擋。道路與船各一個確定會產生候選的固定盤面案例。
  - `packages/bots/test/sf-fair.test.ts` 的 CASES 加 S3；`packages/bots/test/modules/seafarers.ts:267-269` 的 `hideDifferently` 改成計數 `fog.tiles`、輪轉 `fog.discs`。B-FAIR：4 人、2 個種子，> 20 個狀態、> 50 次比較；取樣涵蓋 pending fog。必取樣清單與注入改成依 profile 定義（`ensureRequiredFairStates`，:65；樣本斷言，:167-174）：New Shores 兩列維持現行四項；S3 要求 pending fog，開局海盜在框上（`pirate: null`），不要求海盜在海上。
  - `packages/bots/test/history-invariance.test.ts`：
    - 加一個 `sf-fog-islands-2025` 的整局案例（現行 :49 只跑 base）。
    - 整局的截斷比對保留自最後一次 `turn.started` 起的事件（:17、:31），兩次決策看到同一筆當回合的 `fog.revealed`，抓不到讀同回合迷霧事件。所以另加 S3 固定盤面：兩個 view 投影相同，events 都保留同回合的 `trade.bank`；一個保留同回合的 `fog.revealed`，另一個移除它或換成另一種地形。斷言剩餘組成的推算與 `decide` 的指令都相同。
  - 剩餘組成推算的單元測試（B-FAIR 不驗證這部分）。
  - I9（standard、easy）：`fog.choose` 由策略作答並被接受。
- **驗收**：Q1、Q2、B-FAIR、決定性（S3）；`BOTS_SEEDS=10` 的結果貼在 PR；golden 0 差異；`pnpm verify`。
- **依賴**：SB0a、SB0b、SB0c。
- **風險**：探索計畫壓過一般發展，讓 Q1 變慢。用船路上限與 EV 權重調整，定稿值寫進 work record。

### SB4：S5 世外部落（開放 `forgotten-tribe`）

- **目標**：bot 主動去拿禮物（造船或移船），並由策略放禮物港口。
- **檔案**：
  - 新增 `packages/bots/src/modules/seafarers/scenarios/tribe.ts`：
    - `siteBlocked`：沒有碰到任何有圓片格的交叉點視為 blocked。
    - `seafarers.gift` 計畫：VP 標記值 1 分；發展牌禮物沿用 base 的基準值 0.55；港口值「放下之後交易率改善」的估值，沒有海岸村落時打折。
    - `actions` 新增移船候選：`movableShips` 中 targets 含禮物邊的船，產生 `ship.move { from, to: 禮物邊 }`，分數 = 禮物估值。`rescore` 不能新增候選，所以走 `actions`。
  - `packages/bots/src/modules/seafarers/actions.ts:106`：`if (turn.level === 'easy') return []` 在 S5 解除，easy 也產生移船去禮物邊的候選。只在 `forgotten-tribe` 生效，New Shores 的 easy 照舊不移船。
  - `packages/bots/src/modules/seafarers/frames.ts`：`harbor.place` 策略，依 `pending.kind === 'seafarers.harbor'` 分派，選放下後自己最划算的邊（2:1 港口對上自己產量最高的資源）。
  - `packages/server/test/seafarers-scenario-bots.test.ts`：S5 那一列改成可以加入。
  - 本計畫 §3 的同步清單。
- **鉤子**：`siteBlocked`、`scoreExtras`、`planStep`（`seafarers.gift`）、`actions`、`answerFrame`（`seafarers.harbor`）。
- **測試**：
  - 新增 `packages/bots/test/sf-forgotten-tribe.test.ts`：
    - B-GAME 3／4 人 × fixed／variable；cause 斷言：沒有 cause（視為 target）。
    - Q2：平均每局 `tribe.gift` ≥ 1.5 次；策略至少回答一次 `seafarers.harbor`，用 `policy-instrument.ts` 計數。
  - B-FAIR：`packages/bots/test/sf-fair.test.ts` 加 S5，4 人、2 個種子。kit 擴充：`tribe.gifts[kind=devcard].card`，以及已被拿到對手 `newDevCards` 的禮物牌，都與 `devDeck` 互換。S5 的必取樣清單（SB3 與 SB4 中先合併的那個把 `ensureRequiredFairStates` 改成依 profile 定義）：
    - 不注入 gold，也不要求 gold 樣本：S5 的金礦都沒有圓片（`packages/rules/src/seafarers-scenario-boards.ts:217`、`:230`），`goldEntitlements` 不會給（`packages/rules/src/modules/seafarers/gold.ts:32-41`）。
    - moveRobber、freeRoads 與海盜在海上三項照現行（開局海盜在海上，`packages/rules/src/seafarers-scenario-boards.ts:242`）。
    - pending harbor、邊上還有發展牌禮物、對手剛拿到禮物牌（在 `newDevCards`）三種狀態，各自斷言至少一次 `hideDifferently` 回 `changed` 而且完成比較。
  - I9：
    - standard、easy：`harbor.place` 由策略作答並被接受。
    - easy 產生移船去禮物邊的候選，並被接受。
    - 小島點（沒有碰到圓片格）不產生計畫。
- **驗收**：Q1、Q2、B-FAIR（S5）；`BOTS_SEEDS=10` 的結果貼在 PR；golden 0 差異（New Shores 的 easy 仍不移船）；`pnpm verify`。
- **依賴**：SB0a、SB0b、SB0c。
- **風險**：easy 的例外若用 profile 以外的條件判斷，會改到 New Shores；條件一律寫 `profile.scenario === 'forgotten-tribe'`，由 golden 把關。

### SB5：S6 布匹產地（開放 `cloth-for-catan`）

- **目標**：bot 主動連上部落拿布匹；第三個起始村落拿起始資源；偷牌時會選布匹；variable 的 `cloth.robber` 由策略作答。
- **檔案**：
  - 新增 `packages/bots/src/modules/seafarers/scenarios/cloth.ts`：
    - `siteBlocked`：碰到島 2–5 陸地格的交叉點視為 blocked。必須和 `seafarers.tribe` 計畫在同一個 PR。
    - `seafarers.tribe` 計畫：期望布匹 = (建立時部落剩餘 > 0 ? 1 : 0) + min(剩餘 ÷ 已連上的人數（含自己）, pips/36 × 剩餘回合數 × 玩家數)；2 枚布匹值 1 分。目標是還沒連上、而且還有布匹的部落。
    - `answerPending` 偷布匹策略：`clothVictims` 非空、而且偷布匹比 base 的 `stealVictim` 更有價值時回 `cloth.steal { victim }`，否則回 `undefined` 交還 base。
    - setup `robber` 階段策略：合法集合只取 `targets['cloth.robber']`（恰好 2 格）。這時盤面上沒有建築。`setupSpotScore`（`packages/bots/src/base/setup.ts:8`）的 `vertexYield` 沒有傳封鎖格（`packages/bots/src/board.ts:218`），只換 `board.robber` 重算兩格會同分。所以 `setupSpotScore` 加可選的 `blockedHex`（預設 null，其他 profile 逐指令不變）。standard：候選格 h 的分數 = 所有 `isFreeSpot`（含 S6 的 `siteBlocked`）開局點中 `setupSpotScore(turn, v, h)` 的最大值，選分數高的那格，同分取 hex 較小者；easy 用 `topK`。
    - 第三個起始村落：靠 `view.turn.setup.third === true` 辨認。投影只在 `third === true` 時帶這個欄位（`packages/rules/src/project.ts:278`），S6 的第二個村落與其他劇本的第二個村落一樣只有 `round: 2`，所以不能只看 `third`。`packages/bots/src/base/setup.ts:30` 的起始資源加分改由 `model.profile.scenario === 'cloth-for-catan' ? setup.third === true : setup.round === 2` 決定：S6 只給 third，其他 profile 照舊在 round 2 加，逐指令不變。「組合缺資源」的扣分（:20-28）與 `packages/bots/src/modules/seafarers/setup.ts:160` 的第 2 輪加權照舊看 `round === 2`。
  - `packages/bots/src/modules/seafarers/bandit.ts`：
    - raid 分數把布匹計入：偷 1 枚布匹值 0.5 VP，能湊成自己一對或拆掉對手一對時值 1 VP；有布匹、0 張手牌的對手也算可偷。
    - `seafarersBanditCandidates`（:209-210）的 easy 限制在 S6 解除，easy 也移海盜。只在 `cloth-for-catan` 生效，New Shores 的 easy 照舊不移海盜。
  - `packages/server/test/seafarers-scenario-bots.test.ts`：S6 那一列改成可以加入（fixed、variable）。variable 用 `botFirst` 開局，先斷言 `state.players[state.turn.setup.order[0]]` 是 bot（`cloth.robber` 只接受 `setup.order[0]`，`packages/rules/src/modules/seafarers/robber-choice.ts:43`），再確認它實際提交了 `cloth.robber`。
  - 本計畫 §3 的同步清單。
- **鉤子**：`siteBlocked`、`scoreExtras`、`planStep`（`seafarers.tribe`）、`answerPending`、`setup`（robber 階段）、`banditCandidates`。
- **測試**：
  - 新增 `packages/bots/test/sf-cloth-for-catan.test.ts`：
    - B-GAME 3／4 人 × fixed／variable。
    - cause 斷言：沒有 cause，或 `clothExhausted`。
    - Q2：≥ 90% 的局有 `cloth.trade`，平均每局 ≥ 2.0 次；只計 `gained > 0`。
    - B-POLICY-SEA 依指令類型核對計畫的下一步：`build.road` ∈ `legalRoads`、`build.ship` ∈ `legalShips`、`ship.move { from, to }` 的 `to` ∈ `movableShips[from].targets`。
  - I9：
    - standard、easy：`cloth.robber` 由策略作答並被接受。
    - 非同分的盤面上，兩個候選格的分數不同，standard 選分數高的那格。
    - `answerPending` 回 `cloth.steal` 的一條，與回 `undefined` 交還 base 的一條。
    - 唯一的候選人有布匹、0 張手牌：fallback、easy、standard 都被接受。
    - easy 移海盜，並被接受。
    - 小島點（島 2–5）不產生計畫。
    - 起始資源加分：S6 第二個村落（`round: 2`、投影沒有 `third`）的 `setupSpotScore` 不含，第三個村落含；New Shores 的第二個村落仍含。
- **驗收**：Q1、Q2（S6，含 variable）；`BOTS_SEEDS=10` 的結果貼在 PR；golden 0 差異（New Shores 的 easy 仍不移海盜）；`pnpm verify`。
- **依賴**：SB0a、SB0b、SB0c。
- **風險**：`siteBlocked` 若早於 tribe 計畫落地，會讓 `cloth.trade` 退步；兩者同 PR，並用 Q2 的 `cloth.trade` 確認沒有退步。

### SB6：S8 卡坦奇觀（開放 `wonders-of-catan`）

- **目標**：bot 認領並蓋奇觀，讓 S8 能終局（基線沒人認領、永遠不結束）。
- **檔案**：
  - 新增 `packages/bots/src/modules/seafarers/scenarios/wonders.ts`：
    - 合法性只看 hints（`hints.modules.seafarers.wonders.claimable`、`.buildable`，只在行動視窗內有值）；估值讀根入口匯出的 `WONDERS` 與投影的 `markers`、`owned`、`levels`。ETA 用 `etaRounds(economy.hand, scaleCost(cost, 4 - level), economy.yield, economy.rates, view.players.length, economy.kinds)`（`packages/bots/src/economy.ts:237` 的完整簽章；`economy` 是 `turn.economy`）。
    - `actions`：非致勝的 `wonder.build` 的候選，用勝利分當量和立即建造一起比較。
    - `phase`（只在 S8，其他情況回 `undefined`，照常走 base），依序：
      1. 必勝的 `wonder.build`（第 4 層，或分數 ≥ 目標分時蓋這層就嚴格領先）直接送出，不經 topK。
      2. `claimable` 非空時送 `wonder.choose`，不進 `buildDecision` 的 `turn.pick`（`packages/bots/src/heuristic.ts:405-407`），所以不會被一般建造搶先。easy 只在 `claimable` 的牌之間用 `topK = 3`。
      3. standard 的認領例外成立時（見下面「認領」），先送那次建造，指令取自 hints 的合法清單；同一 `windowId` 的下一次決策由第 2 步認領。自己有開著的報價（`packages/bots/src/trade.ts:169` 的 `ownOpenOffers` 非空）時不用這個例外：`phase` 在 `actionDecision` 處理自己的報價之前執行（`packages/bots/src/heuristic.ts:265`），先建造會動到報價要付的牌。
    - 費用衝突的 helper：`packages/bots/src/heuristic.ts:374` 私有的 `hurts(economy, primary, spend)` 移到 `packages/bots/src/economy.ts` 匯出，`heuristic.ts` 改用它，行為不變。SF 模組呼叫 `hurts(turn.economy, nextLevel, spend)`：`nextLevel` 是牌上一層的 5 張資源（`WONDERS` 的 `cost`），`spend` 是候選指令的花費。
    - `keepCandidate`（N7，本切片新增）：自己持有未完成的奇觀、下一層 ETA 在保留門檻內時，對花費會讓 `hurts(turn.economy, nextLevel, spend)` 成立的指令回 false：`build.city`、`build.settlement`、`build.devCard`、`build.road`（`spend` 取 `COSTS`），以及 `trade.bank`（`spend = { [give]: rate }`）。只用 `rescore` 壓分不夠：`buildDecision` 對非空清單一律 `turn.pick`（`packages/bots/src/heuristic.ts:404-407`），唯一付得起的建造仍會被選中。只濾立即建造的候選也不夠：濾空後 `buildDecision` 直接執行主要計畫的 `planStep`（:411-416），城市仍是主要計畫時同一個指令會從這裡送出。
    - 平台：`packages/bots/src/modules/types.ts` 加 `keepCandidate?`；`packages/bots/src/heuristic.ts` 在四處套用（spec §6 的 N7）：
      - (a) 立即建造：`buildDecision`（:381）的 `rescoreCandidates` 之後、`turn.pick` 之前。
      - (b) 主要計畫：`planStep` 的結果，或計畫的目標指令（city／settlement 計畫的 `build.city`／`build.settlement { vertex }`）被回 false 時，本次決策略過這個計畫，不送步驟、不做 `primaryBankTrade`，由下一個計畫遞補，`reserve`（:420）也跟著換。
      - (c) 其他計畫的 `planStep` 結果套同一個過濾。
      - (d) 遞補後的主要計畫抽成共用的 helper，`actionDecision` 的 `proposeOffer`（:297）與 `handRelief`（:546-551 的 `build.devCard`、`build.road`，:551 的 `target`）都改用它；`handRelief` 送出的 `build.devCard`、`build.road`、`trade.bank` 也經 `keepCandidate` 過濾。奇觀存牌時手牌常超過 7，不這樣做的話 `handRelief` 會直接買發展牌或鋪路，吃掉 `buildDecision` 剛保留下來的資源。
      - 沒有模組提供時不呼叫，helper 回 `economy.plans[0]`，候選、計畫、順序與亂數消耗不變，golden 0 差異。
    - `scoreExtras`：
      - `seafarers.wonderLevel`：只要 `owned[self] !== null && levels[self] < 4` 就存在，`buildable` 只決定這次能不能送出。value：致勝那一層 = 10（與 T&B 的 `WIN_VALUE` 同階），其他第 n 層 = 0.5 + 0.25·n；`immediate: true`。
      - `seafarers.wonderSite`：只考慮沒有人持有的牌；自己已持有奇觀就不產生。已被占、或因距離規則不能蓋的標記不當作目標（`greatBridge` 的兩個標記相鄰，占一個另一個也不能蓋）。
    - 各牌的規劃條件：`greatBridge`／`greatWall` 在標記的交叉點蓋村落；`grandTheater` 第 2 座城市；`grandCastle`（大城堡）1 座城市且分數 ≥ 6，分數用 `me.ownScore ?? me.publicScore`；`grandMonument`（巨像）至少 1 座港口交叉點上的城市，加上自己的最長貿易路線 ≥ 5（道路與船都算，讀 `longestRoadLength`），規劃時要把港口上的村落升級成城市。
    - 認領：預設同一視窗認領 ETA 最小的那座。不跨視窗等待：`TurnContext`（`packages/bots/src/modules/types.ts:42`）沒有跨呼叫的狀態，「等過幾輪」無法從投影重建。唯一的例外在同一視窗內：唯一可選那座的 ETA 超過最佳未達成牌 ETA 的 2 倍，而且那張牌的條件能由本視窗一次合法、付得起的建造達成時，`phase` 先送那次建造，同一 `windowId` 再依重算的 `claimable` 認領。其他情況立即認領；easy 不用這個例外。
    - endgame：
      - 自己層數已嚴格領先時，任何讓分數到達 10 的建造都算勝利。
      - 分數 ≥ 10 但沒有嚴格領先時，city 與 settlement 不算勝利。
      - 防守（威脅者：對手在第 3 層，或對手 ≥ 8 分且層數 ≥ 自己）：
        - 強盜：由 SF 既有的 `banditCandidates`（`packages/bots/src/modules/seafarers/bandit.ts`）在 S8 回傳威脅者的陸地格，分數是完整分數：`robberCandidates(turn)`（`packages/bots/src/base/robber.ts:14`）的原分數加上威脅加分。`banditChoice` 把 base 與模組的候選直接串接，不相加、不去重，也不經 `rescore`（`packages/bots/src/base/robber.ts:105-118`），只回差值會變成低分的重複項。
        - 只在 standard 執行：S8 保留 `bandit.ts:210` 的 easy 守門（SB5 只在 S6 解除）。standard 的 `topK = 1` 取最高分，同一格的重複項不影響結果。
        - 交易：base 的 `acceptMargin` 已經拒絕分數 ≥ 目標分 − 2 的提案者（`packages/bots/src/trade.ts:152`，S8 即 ≥ 8 分），不另做。「只在第 3 層、分數未到 8」的威脅者，第一版不拒絕交易：`BotTradeHooks` 只估 goods，看不到報價與對手，要做就得新增知道對手的交易鉤子，留給 SB6 依 Q3 決定是否另開 follow-up。
    - easy 與 standard 的計畫相同。easy 的認領一律立即送出，只在 `claimable` 的牌之間用 topK = 3；非致勝的 build 與立即建造的比較用 topK = 3。
  - `packages/bots/test/harness.ts`：量測「最長無創新高的擲骰段」；接近 N 時啟用 `progress`（S8 用全體奇觀層數總和），`PROFILE_LIMITS` 定稿。不啟用時 N 維持 80。
  - `packages/bots/src/economy.ts`：匯出從 `heuristic.ts` 移來的 `hurts`。
  - `packages/server/test/seafarers-scenario-bots.test.ts`：S8 那一列改成可以加入。
  - 本計畫 §3 的同步清單。
- **鉤子**：`actions`（非致勝的蓋層）、`phase`（必勝的蓋層、認領、standard 的認領例外）、`keepCandidate`（N7，新增）、`banditCandidates`、`scoreExtras`、`planStep`。不新增、不使用交易鉤子（防守的交易部分見上）。
- **測試**：
  - 新增 `packages/bots/test/sf-wonders-of-catan.test.ts`：
    - B-GAME 3／4 人 × fixed／variable。
    - cause 斷言：`wonderComplete` 或 `wonderLead`，絕不能沒有 cause。
    - Q2：平均每局 `wonder.built` ≥ 4 次（初值）；另報 `wonder.chosen` 數與 cause 比例；easy 與 standard 座位各自至少認領一次（profile 合計）。
  - I9（standard、easy）：
    - 多座可選時的 `wonder.choose`；第 4 層致勝；10 分時蓋層變成嚴格領先；`wonder.build` 被接受。
    - N7 的計畫步驟：持有未完成奇觀、付得起的 city 是 `economy.plans[0]`、而且會吃掉下一層資源；盤面上沒有其他立即候選（沒有 `claimable`、`buildable` 為 false、沒有其他付得起的建造）。完整的 `decide` 不從計畫路徑送那個 `build.city`。
    - N7 的銀行交易：city 缺牌，而且拿掉模組的 `keepCandidate` 時 `decide` 確實會為它送 `trade.bank`（先斷言這點）。有 `keepCandidate` 時 bot 略過這個計畫，不送那筆交易。
    - N7 的 `handRelief`：手牌 > 7、`buildDecision` 回 null，而且 `build.devCard` 會吃掉下一層資源時，`decide` 不送它；拿掉 `keepCandidate` 時會送（先斷言這點）。
    - 沒有模組提供 `keepCandidate` 的 profile 候選與計畫不變。
    - 認領，同一盤面分難度斷言：更好的牌 1 輪內可達、但本視窗達不成時，兩種難度都當下送 `wonder.choose`。本視窗達得成時，easy 當下送 `wonder.choose`（只在 `claimable` 之間挑）；standard 先送那次建造，`applyCommand` 之後在同一 `windowId` 送 `wonder.choose`。
- **驗收**：Q1、Q2（S8）；數值用 Q3 校準後寫進 work record；`BOTS_SEEDS=10` 的結果貼在 PR；golden 0 差異；`pnpm verify`。
- **依賴**：SB0a、SB0b、SB0c。
- **風險**：主要風險是 bot 不送指令，或資源被立即建造搶走（R2）。過不了閘門就走 SB-D2 的退路。

### SB7a：S7 船線與 frame（不開放）

- **目標**：bot 沿船線延伸到堡壘、處理 backtrack，並由策略回答 `seven.steal` 與 `pirate.gift`。不開放劇本。
- **檔案**：
  - 新增 `packages/bots/src/modules/seafarers/scenarios/pirateIslands.ts`：
    - 船線 BFS：用投影重算 rules `lineContext`（`packages/rules/src/modules/seafarers/pirateIslands.ts:296`）。走空海邊，排除 `isBlockedFor`，不經過自己船線上端點以外的頂點；目標是 beachhead 時避開堡壘。hints 沒有距離表，所以 bot 自己算。
    - 船線邊的分類函式，比照 rules 的 `lineShip`（`pirateIslands.ts:358`）分四個分支（spec §5.6）：
      - 一般延伸：`end !== null`，一端是 `end`、另一端 dist = dist[end] − 1，不在自己的船線上。
      - 空線起步：`end === null`，一端是自己在東島的海岸建築，另一端 dist 少 1。
      - 重開：船線只有 1 艘沿岸船時，從自己任一個東島海岸建築以最短路徑第一步重新開始（`restart: true`，`pirateIslands.ts:386`）。dist 取自以空船線重算的 BFS，新遠端的 dist 小於目前船線 BFS 中端點的 dist（端點不通時任何最短第一步都行）。
      - 移船後延伸：移出的邊視為空，移出末端船時先截短船線（`lineContext` 的 `vacated`；`recordLineShip`，`:422`）；移船不觸發重開。落點只取 `movableShips[from].targets`（`packages/rules/src/modules/seafarers/index.ts:151`），不取 `legalShips`（`:149`）。
      - 放置時，不碰東島陸地格的邊只能屬於前三個分支；移船時只能屬於第四個分支，否則 rules 拒絕。碰東島的邊不屬於任何分支時是自由沿岸船。
      - `next === 'done'` 時，碰東島的邊一律自由，其他邊一律拒絕。
    - `seafarers.line` 計畫：從 `end`（空線時從東島海岸建築）沿上述分支前進，先到 beachhead；到了之後蓋村落，直接讀 `legalSettlements`。付得起時 base 的立即建造也會選它，所以不另做點值判斷。10 分至少需要 6 個建築點。
    - backtrack：`stuck && backtrack` 時送 `ship.move { from: 末端 }`，落點優先挑會成為嚴格延伸的邊。`backtrackBlocked` 非 null 時依原因處理（`packages/rules/src/modules/seafarers/index.ts:196-203`，spec §5.6）：
      - `phase`、`moved`、`builtThisTurn` 是時機限制：等下一個行動視窗，`moved` 要等下一回合。
      - `pirate`：海盜每次擲骰後移動，等下一回合。
      - `attached`：端點接著自己的自由船（`lineBacktrackMovable`，`packages/rules/src/modules/seafarers/pirateIslands.ts:446`），換回合不會消失。從 `movableShips` 找出碰到 `end` 的自己的自由船，移到它 `targets` 中不碰 `end` 的邊；hints 只在 `!view.moved` 時給 `movableShips`，所以下一回合才處理船線：仍 stuck 時退回末端船；空出的邊讓船線不再 stuck 時直接延伸。沒有這樣的船、或它沒有不碰 `end` 的落點時，不送船線步驟，交給其他計畫。
      - `noTarget`：沒有合法落點，等盤面改變；不送船線步驟，交給其他計畫。
    - `siteBlocked`：東島以外一律 blocked，自己的 beachhead 也算。base 的聚落計畫（`packages/bots/src/economy.ts:403-409`，經 `isFreeSpot`）與 `seafarers.coastSettlement` 因此不以 beachhead 為目標。到達後 beachhead 進入 `legalSettlements`，base 的立即建造（`packages/bots/src/heuristic.ts:396-402`，不經 `siteBlocked`）也可能送出它，與 `seafarers.line` 送的是同一個指令。
    - 一般計畫在 S7：`seafarers.islandSettlement` 不產生，它的付費造船分支（`packages/bots/src/modules/seafarers/plan.ts:266`）不會送船；`shipMoves`（`packages/bots/src/modules/seafarers/actions.ts:105`）不依島嶼計畫移船；`seafarersFreeRouteCandidates`（`actions.ts:126`）不用 `approachDistances` 的接近分數。
    - 共用的分類與船存量：付費（`seafarers.line` 的 `planStep`）、免費（`freeRouteCandidates`）、移船（延伸與 backtrack）都經同一個分類函式，再套同一個存量限制：自由沿岸邊只在船的存量 > 船線剩餘長度 + 2 時才列出（船存量 15）。SB7b 的 `W_eff` 也掛在這個函式上。
    - 堡壘（N8）：`packages/bots/src/modules/types.ts` 的 `BotEconomyHooks` 加 `vertexLocked?`，`packages/bots/src/board.ts` 組合進 `BoardModel`。`vertexYield` 對 locked 頂點回空產能，`goldPipsAt`（`packages/bots/src/economy.ts:130`）回 0，`economy.ts` 的城市計畫（:377-383 只在行動階段讀 `legalCities`）在所有階段略過它。S7 對 lairs > 0 的堡壘頂點回 true。固定盤面的堡壘頂點 4、112 都鄰接金礦，規則端金礦也不給堡壘（`packages/rules/src/modules/seafarers/gold.ts:32-41`）。沒有模組提供時不呼叫，golden 0 差異。
    - `seven.steal`：偷分數最高的對手，同分取手牌多者；清單為空時送 `victim: null`。
    - `pirate.gift`：`plentyPick`。每位勝者一個 frame，每個 frame 只有一位 responder。
  - `seafarers.pirateResume` 由引擎自動續接，bot 不必處理。
- **鉤子**：`scoreExtras`、`planStep`（`seafarers.line`）、`actions`（船線延伸與 backtrack 的 `ship.move`）、`freeRouteCandidates`、`siteBlocked`、`vertexLocked`（N8，新增）、`answerFrame`（`seafarers.sevenSteal`、`seafarers.pirateGift`）。
- **測試**：
  - 新增 `packages/bots/test/sf-pirate-line-parity.test.ts`：在 fuzz 狀態下逐分支比對 rules 的 `lineShip`（`packages/rules/src/modules/seafarers/pirateIslands.ts:358`）。放置比 `lineShip(state, p, edge)` 的 `kind` 與 `restart`；移船比 `lineShip(state, p, to, { moving: from })`，`to` 取自 `movableShips[from].targets`。四個分支各至少一個確定出現的固定盤面案例。rules 沒有匯出它，測試直接 import 原始檔。N3 不變。
  - B-POLICY-SEA 依指令類型核對計畫的下一步：`build.ship` ∈ `legalShips`、`ship.move { from, to }` 的 `to` ∈ `movableShips[from].targets`（bot 的 `sea.ts` 沒有 S7 船線規則）。
  - I9：
    - backtrack 案例被接受。
    - `backtrackBlocked === 'attached'` 的固定盤面（比照 `packages/rules/test/seafarers-pirate-islands.test.ts:709` 的布置）：bot 送出的 `ship.move` 移的是接在端點上的自由船，被接受；推進到下一回合後，仍 stuck 時 bot 退回末端船，不再 stuck 時 bot 直接延伸船線，兩者都被接受。只把這個原因當成「等下一個視窗」的實作在第一步就不送指令，這條會失敗。
    - 船存量不足時，`freeRouteCandidates` 與付費入口都不列出自由沿岸邊；`seafarers.islandSettlement` 不產生；base 聚落計畫不以 beachhead 為目標。
    - 堡壘頂點 4（鄰接金礦）未收復：`goldPipsAt` 為 0，城市計畫在別人的回合也不選它；把 lairs 改成 0 後兩者恢復。
    - standard、easy：`seven.steal`（清單非空偷分數最高者；清單為空送 `victim: null`）、`pirate.gift` 由策略作答並被接受。
- **驗收**：parity 0 差異；保底混座仍 0 拒絕；golden 0 差異；`pnpm verify`。不開放，不需要 `BOTS_SEEDS=10`。本計畫 §3 只做第 13 列：`siteBlocked` 若 SB5 還沒移除就從清單移除；`vertexLocked` 是新鉤子，不在清單內，改成斷言 SF 模組有提供。
- **依賴**：SB0a、SB0b、SB0c。
- **風險**：S7 的 hint 每次呼叫 3–6 ms；測試每個種子、每個人數各一個 `it`，timeout 取實測最大值的 2 倍以上。

### SB7b：S7 戰船與進攻時機（開放 `pirate-islands`）

- **目標**：bot 用騎士改裝戰船，等戰船夠了才接上堡壘，收復後完賽。
- **檔案**：
  - SF 模組的 `preroll` 與 `actions` 新增 S7 分支，送 `{ type: 'dev.playKnight', hex: null }`，條件是 `canPlay(turn, 'knight') && pirateLine.warshipTarget !== null`。不重用 `pirateOptions` 或 `banditChoice`，也不改 `knightDecision`（`packages/bots/src/heuristic.ts:248-259`）。規則對非 null 的 `hex` 回 `E_INVALID_COMMAND`。
  - `scoreExtras` 新增 `seafarers.warship`：成本 = devCard，value 依可改裝的船數與距 `W_eff` 的差距估計；`planStep` 在 `devDeckSize > 0` 時回 `build.devCard`。不壓低 base 的發展牌計畫；`packages/bots/src/economy.ts` 發展卡的 +0.25 與這裡同向，保留不改。
  - 進攻門檻：
    - `W_eff = max(2, min(W, lineWarships + 手上可打的騎士 + 牌堆可能剩下的騎士))`。牌堆可能剩下的騎士 = 配件表騎士數（3 人 14／4 人 19）− 所有人公開的 `playedKnights` − 自己手上的騎士，下限 0，上限 `devDeckSize`。牌堆：3 人局移除分數牌（20 張，14 張騎士），4 人局分數牌換成騎士（25 張，19 張騎士）。
    - `lineWarships ≥ W_eff` 才接上堡壘；`lineWarships < 2` 時不接上，改為優先買發展牌。`W`：standard 用 `W_STD`（初值 4），easy 用 `W_EASY`（初值 3）。
    - 適用於所有會讓船線接上堡壘的放置：付費 `build.ship`、Road Building 的免費船（`freeRouteCandidates`）、`ship.move`。未達門檻時，SF 模組的 `actions`、`freeRouteCandidates` 與 `seafarers.line` 的 `planStep` 都**不列出**那條邊，只給壓低的分數不夠：`turn.pick` 在全部候選都是 0 或負分時仍會挑最高的那個，`rescore` 也不能用來排除候選（R-SC9）。船線計畫在未達門檻時停在接上前一格。
    - `scoreExtras` 也要配合：`next === 'fortress'` 且 `lineWarships < W_eff` 時，船線已停在接上前一格（`dist[end] === 1`）就不產出 `seafarers.line`；`dist[end] ≥ 2` 時 `ships` 只規劃到接上前一格。否則 `seafarers.line`（成本 `SHIP_COST`，ETA 低）容易排上 `economy.plans[0]`，`planStep` 回 null 之後，`buildDecision` 會為它做 `primaryBankTrade`（`packages/bots/src/heuristic.ts:415`、`:495-499`），再以 `reserve = SHIP_COST`（:420）擋掉同樣要 wool 的 `seafarers.warship` 與 `build.devCard`（:422、:426）。`planStep` 的省略保留作為防禦。
    - 沒有其他候選、又非放不可時（例如 Road Building 沒有可蓋的路，只剩那條邊），交給保底（`packages/bots/src/modules/seafarers/duty.ts:41` 送 `legalShips[0]`），保底不受門檻限制，只求合法。I9 的「築路卡的第二艘船會接上堡壘」案例斷言策略不送那條邊。
    - 勝率 = max(0, min(w − 1, 6)) / 6；1 ≤ w ≤ 6 時平手機率 1/6；w ≥ 7 必勝；每座堡壘要贏 3 次。失利從末端移除船，戰船從起點端改裝。
  - `packages/bots/test/harness.ts`：S7 啟用 `progress`（已移除的 lair 總數加上 `warship.converted` 次數），`PROFILE_LIMITS` 定稿。
  - `packages/server/test/seafarers-scenario-bots.test.ts`：S7 那一列改成可以加入（fixed）。
  - 新增 server 測試（放在 `packages/server/test/seafarers-scenario-bots.test.ts`）：S7 的 `pirate.gift` 由保底接手，restart 後繼續作答。`pirate.gift` 是唯一由非行動者作答的新 frame。
  - 本計畫 §3 的同步清單。
- **鉤子**：`preroll`、`actions`、`scoreExtras`、`planStep`（`seafarers.warship`）、`freeRouteCandidates`（未達門檻時省略接上堡壘的邊）。
- **測試**：
  - 新增 `packages/bots/test/sf-pirate-islands.test.ts`：
    - B-GAME 3／4 人，fixed；每個種子、每個人數各一個 `it`。
    - cause 斷言：只有 `fortressRecaptured`。
    - Q2（SB-D10）：`fortress.attacked` 中 `warships ≥ 3` 的比例 ≥ 70%；攻擊次數只報告。
    - 共同門檻：策略送出的 `dev.playKnight { hex: null }`，同一步產生 `warship.converted`。
    - B-POLICY 決定性：4 人、種子 1，重播兩次，指令序列逐一相同。
  - I9（standard、easy 各一案）：
    - `playedKnights = 2`、手上有騎士、有可改的船 → 送出 `hex: null` 並被 `applyCommand` 接受。
    - 沒有可改的船 → 不送騎士（R4）。
    - `lineWarships < W_eff`，而且有一條邊會讓船線接上堡壘。分兩個盤面，都斷言那條邊不在候選清單內（不是只看分數）：
      - `pending.kind === 'freeRoads'`（築路卡的第二艘船）：測 `freeRouteCandidates`。freeRoads 期間 `movableShips` 恆為空（`packages/rules/src/modules/seafarers/index.ts:127`、`:135`），所以這個盤面不測 `actions`。
      - 沒有 pending 的行動階段，`movableShips` 確實有一艘船的 `targets` 含那條邊（先斷言這點）：測 `actions`、`seafarers.line` 的 `scoreExtras`（船線停在接上前一格時不產出）與 `planStep`。
- **驗收**：Q1、Q2、決定性（S7）；`BOTS_SEEDS=10` 的結果貼在 PR；golden 0 差異；`pnpm verify`。
- **依賴**：SB7a。
- **風險**：單局時間與看門狗（R1）。所有玩家都卡在 `lineWarships < 2`、牌堆也沒有騎士時，這局無解，看門狗觸發。過不了閘門就走 SB-D2 的退路，S7 不開放。

### SB8：收尾

- **目標**：Q3 bench 報告、瀏覽器證據、文件與截圖定稿，讓文件和實際開放的劇本一致。
- **檔案**：
  - Q3 正式報告：`packages/bots/bench/survey.ts` 的 `--setup-mode`、劇本事件統計與策略作答計數已在 SB0a 接好，這裡只跑報告。Q3 一律用 `bench/survey.ts --roles standard:easy`，不用 `run.ts` 報 S6 的勝率。
  - `docs/FIDELITY.md`：R-SFX-S* 列的測試引用定稿；S2–S6、S8 的 'fixed setup' 改成 'fixed or variable'。
  - `RELEASING.md`：bot 閘門的劇本種子數定稿。
  - `packages/web/src/news/player-notes.ts`：v0.4.7 的劇本 bot。
  - README。
  - work record `docs/aegis/work/2026-11-28-seafarers-scenario-bots.md` 定稿；`docs/aegis/INDEX.md` 視需要更新標題。
  - `docs/SPEC.md` §4.9 與 §5.7、`docs/API.md` 不在這裡改，已由各開放切片改好；這裡只核對。
- **鉤子**：無。
- **測試**：
  - Q3 bench（只報告）：每個已開放的 profile（fixed，S9 用 variable）跑 `3p 1 standard vs 2 easy` 與 `4p 1 standard vs 3 easy`，各 30 局。報告勝率與公平份額、平均回合數、decide 平均與最大、保底次數、§7.2 的機制計數。S6 的共同勝利每位勝者記 1/k 勝。
  - 瀏覽器，桌面與手機各一組。案例依實際開放的劇本選，未開放的劇本 server 會拒絕 bot 座位（`packages/server/src/rooms.ts:513-514`）：
    - 大廳：任一已開放的劇本房可以加 easy／standard bot 座位；另確認一個未開放的劇本房不能加。
    - 1 位真人加 bot 的 S7 開局，到 bot 改裝戰船。S7 未開放時，改用另一個已開放的劇本，到 bot 第一次使用該劇本的機制（策略作答的 frame 或劇本指令）。
    - 一桌 S2 打到結束。S2 未開放時，改用另一個已開放的劇本。
    - 沒有任何劇本開放時，只做大廳的拒絕案例。
- **驗收**：
  - §7.3；Q3 只報告；沒過閘門的劇本照實寫明。
  - 截圖存到 `pr-assets` 分支的 `pr-<N>/`，並放進 `docs/screenshots/`；更新對應集合的 README 與索引表。
  - commit 前執行 `python3 scripts/screenshots/check-duplicates.py`，結果必須是 0 組重複。
  - `pnpm verify`。
- **依賴**：所有開放切片（含沒過閘門、沒開放的劇本）。
- **風險**：推送 `pr-assets` 是對外操作，照專案規則先取得使用者確認。

## 3. 每個開放切片的同步清單

SB1、SB2、SB3、SB4、SB5、SB6、SB7b 都要做完下表，只動自己開放的劇本。合併前先 rebase 到最新的 `release/v0.4.7`，再改共用清單。

| # | 位置 | 修改 |
|---|---|---|
| 1 | `packages/bots/src/modules/seafarers/index.ts:23`、`packages/bots/test/sf-duty.test.ts:573` | `SUPPORTED_SCENARIOS` 加 scenario id，測試的期望值同步 |
| 2 | `packages/bots/test/support.test.ts` | 從「尚未開放的劇本」拒絕清單移除；更新 :70「lists the playable profiles」的既有快照。最後一個劇本開放時刪掉拒絕測試 |
| 3 | `packages/bots/test/families.ts` | `seafarersScenarios` family 加入該劇本的測試檔（測試檔要以單引號字面值寫出 profile id） |
| 4 | `packages/bots/test/harness.ts` | `PROFILE_LIMITS` 的步數上限與看門狗 N 定稿，量測寫在旁邊 |
| 5 | `packages/server/test/bots.test.ts:490-498` | 從拒絕清單移除該 profile |
| 6 | `packages/server/test/seafarers-scenarios-registry.test.ts:41-43` | 該 profile 的 `botSeats: true`、`botLevels: ['easy', 'standard']` |
| 7 | `packages/server/test/seafarers-<scenario>.test.ts` | 拿掉 `botSeats: false` 與「refuses a bot seat」，改成可以加入 easy／standard |
| 8 | `packages/server/test/seafarers-scenario-bots.test.ts` | 該劇本那一列從 `E_INVALID_BOT` 改成可以加入（SB0b 建立這個檔） |
| 9 | `docs/FIDELITY.md` | 該劇本的 R-SFX-S* 列：「no bot seats」改成「easy and standard bot seats」，附測試引用 |
| 10 | `docs/SPEC.md` §4.9 | 支援清單加上該 profile |
| 11 | `docs/SPEC.md:329`（§5.7） | 「offer no bot seats」那句的劇本清單移除該 profile |
| 12 | `docs/API.md:150-162` | bot 支援清單加上該 profile |
| 13 | `packages/bots/test/sf-duty.test.ts:595-600` | 該切片開始提供、而且在「hooks nothing the skeleton never calls」清單內的鉤子（`siteBlocked`、`phase` 等）從清單移除。清單外的新鉤子（`keepCandidate`、`vertexLocked`）改成斷言 SF 模組有提供 |
| 14 | `docs/aegis/specs/2026-11-22-seafarers-scenarios.md` §7.4 | 「拒絕 bot 座位」的敘述改成只指尚未開放的劇本 |
| 15 | `docs/aegis/work/2026-11-28-seafarers-scenario-bots.md` | 實測值、定稿的門檻與參數、偏離；`BOTS_SEEDS=10` 的結果 |

## 4. 合併與閘門

- **合併授權**（SB-D5）：slice PR 通過 AI 審查和 `pnpm verify` 後，squash merge 進 `release/v0.4.7`，subject 帶 `(#N)`，並刪除分支。tag 和 GitHub Release 仍要明確授權。
- **P0 例外**：master 回併的 PR 用 **Create a merge commit**，不 squash（`RELEASING.md:44-46`），驗收 `git merge-base --is-ancestor <v0.4.6 stable release commit> release/v0.4.7`（本計畫 §2 的 P0）。
- **每個 PR**：
  - `packages/bots/test/sf-golden.test.ts`（SB0a 起）與 `packages/bots/test/golden-base.test.ts` 0 差異。
  - `pnpm verify` 在最新 head 通過。
- **開放切片**（SB1、SB2、SB3、SB4、SB5、SB6、SB7b）合併前，在最新 head 跑：

  ```bash
  BOTS_SEEDS=10 pnpm --filter @katan/bots exec vitest run <該劇本的測試檔>
  ```

  結果貼在 PR，並寫進 work record。SB0a–SB0c、SB7a、SB8 不需要。
- **CI 與發版的差別**：CI 每組 1 個種子，不斷言 Q2，只印計數；Q2 測試寫成 `skipIf(劇本種子數 !== 5)`，只在 `BOTS_SEEDS=10` 時斷言。
- **門檻調整**：§7.2 的值是初值（本計畫 §0 的 U1）。各切片可以依實測調低，但不能低於共同門檻，並在 PR 和 work record 記下實測值與理由；要放掉共同門檻才需要再經使用者同意。
- **截圖**：只有 SB8 有 UI 證據；其他切片不改 `packages/web`，不需要截圖。
