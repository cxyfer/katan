# 航海家其餘劇本的電腦對手（easy／standard，v0.4.7）

日期：2026-11-28；2026-11-29 修訂。狀態：**已實作**：SB0a–SB7b 全部合併進 `release/v0.4.7`（#247–#259），八個劇本都已開放 easy 與 standard；各切片的實測與偏離、SB8 的收尾見工作紀錄 `docs/aegis/work/2026-11-28-seafarers-scenario-bots.md`。以下維持實作前的敘述，已實作的註記以「實作註記」標出。

前置閱讀：
- bot 規格 `docs/aegis/specs/2026-11-01-bot-opponents.md`（不變式 I1–I9、§5 合約）。
- 整體策略 `docs/aegis/plans/2026-11-04-expansion-bots-roadmap.md`。
- New Shores 的 bot 計畫 `docs/aegis/plans/2026-11-04-bots-seafarers.md`，閘門寫法沿用它和 `docs/aegis/plans/2026-11-04-bots-explorers-pirates.md`。
- 劇本規則 `docs/aegis/specs/2026-11-22-seafarers-scenarios.md`（以下簡稱「劇本 spec」）和各劇本的 work record。
- 各切片的檔案、測試與依賴 `docs/aegis/plans/2026-11-29-seafarers-scenario-bots.md`（以下簡稱「切片計畫」）。
- `docs/SPEC.md` §4.9。
- `packages/bots/src/modules/types.ts` 的 `BotModule` 合約。
- `packages/rules/src/modules/seafarers/`。

基準是 `release/v0.4.7` @ `9a068ae`。它和 `b250571`（v0.4.6-rc.2）之間 `packages/` 沒有差異。權威需求仍以 `docs/SPEC.md` 為準，§9 列出要同步修改的文件。

> **摘要**
> 1. v0.4.6 劇本 spec 的 8 個 profile 都加上 easy 和 standard 電腦對手，3 人與 4 人，fixed 與 variable 都做。不做 hard。
> 2. 以劇本為單位開放：過了閘門就加進 `SUPPORTED_SCENARIOS`。發版時還沒過的劇本留到下一版（SB-D2）。
> 3. 基線探測（§3）：現有 bot 在 S2、S4、S3、S5、S6（fixed）已經能完賽，但幾乎不用劇本機制。S7、S9、S6 variable 一開局就卡在沒人回答的 frame；S8 沒人蓋奇觀，永遠不會結束。基線的 0 拒絕沒有涵蓋保底座位擲 7，也沒有涵蓋 S7 的騎士。
> 4. 共用部分拆成三個切片，依序合併：
>    - SB0a：先錄 SF／SFCK 的回歸基準 `sf-v046.json`（golden），再補測試基礎設施，不改行為。
>    - SB0b：每個新 frame 的保底、SF 的強盜 `robberTargets` fold、偷牌過濾、平台鉤子。之後 8 個 profile 都不再卡死。
>    - SB0c：島嶼獎勵泛化。
>    - New Shores 與 SFCK 逐指令不變，由 golden 強制（SB-D7）。
>    - 之後每個劇本一個切片，風險由低到高（§8）。
> 5. S7 的騎士只能改裝戰船，一律送 `dev.playKnight { hex: null }`，由 SF 模組另開分支送出；base 的 `knightDecision` 在 S7 被 fold 擋掉。
> 6. 閘門比前幾版寬、測試也少（SB-D4）：CI 每組 1 個種子，發版每組 5 個種子。Q2 只看整個 profile 的合計，CI 只印出不斷言。勝率只報告。§7 的數字都是初值，已經使用者確認（2026-11-29），各切片依 §7.2 校準。

## 1. 目標與範圍

| # | 劇本 | profile | 人數 | setup mode | 結束條件 |
|---|---|---|---|---|---|
| S2 | 四島群島 | `sf-four-islands-2025` | 3, 4 | fixed, variable | 13 分 |
| S4 | 穿越荒漠 | `sf-through-the-desert-2025` | 3, 4 | fixed, variable | 14 分 |
| S3 | 未知海域 | `sf-fog-islands-2025` | 3, 4 | fixed, variable | 12 分 |
| S5 | 世外部落 | `sf-forgotten-tribe-2025` | 3, 4 | fixed, variable | 13 分 |
| S6 | 布匹產地 | `sf-cloth-for-catan-2025` | 3, 4 | fixed, variable | 14 分，或回合結束時有 5 個部落沒有布匹 |
| S7 | 海盜巢穴 | `sf-pirate-islands-2025` | 3, 4 | fixed | 收復自己的堡壘，且 10 分 |
| S8 | 卡坦奇觀 | `sf-wonders-of-catan-2025` | 3, 4 | fixed, variable | 蓋完 4 層；或 10 分且層數嚴格高於所有人 |
| S9 | 新世界 | `sf-new-world-2025` | 3, 4 | variable | 12 分 |

- **目標**：每個 profile 在 3、4 人和它所有的 setup mode 下，easy 和 standard 的 bot 座位都能入座，全 bot 的對局都能分出勝負（`docs/SPEC.md` §4.9），而且 bot 真的會使用該劇本的機制（§7.2 的 Q2）。
- **非目標**：
  - `hard`。`hardSupports` 只放行沒有 rules module 的 profile，沿用 hard spec 的 H9。
  - 5–6 人，以及和 C&K、T&B 的組合。劇本 spec 本來就不登記這些。
  - 新世界的「重抽版圖」投票。伺服器只計真人座位的同意（`packages/server/src/game.ts` 的 `humanMembers`），bot 不投票。bot 放下第一個港口會關閉重抽窗口，處理見 SB-D9。
  - 規則修改。基線探測沒有發現規則缺陷（§3）；若實作中發現，另開 rules PR，並遵守 `sf-2025.3` 的版本紀律（劇本 spec D7），不在 bot 切片裡改。
  - 新增 hints。所有合法性都讀既有的 hints（P2）；§4.3 表列的每個欄位都已存在。
- **硬約束**（不是偏好）：S7 不收復堡壘就贏不了；S8 沒人蓋奇觀就結束不了（`wonderCause` 的分數路線要求 `own > 0` 且層數嚴格高於所有人）。因此這兩個劇本裡 **easy 也必須追劇本目標**，和 E&P 的 P9 一樣。

## 2. 已定案決策

| # | 決策 | 定案 | 來源 |
|---|---|---|---|
| SB-D1 | 發布目標 | v0.4.6 stable 先發；劇本 bot 進 `release/v0.4.7`，各切片以 PR 進該分支。SB0a 現在就在 `release/v0.4.7` 開工，v0.4.6 stable 發版後再把 master merge 回來（§8 的 P0） | 使用者，2026-11-28 |
| SB-D2 | 上線粒度 | 逐劇本：過了 §7 的閘門就把 scenario id 加進 `SUPPORTED_SCENARIOS`。開放的單位是 profile，fixed 和 variable 一起開，`BotModule.supports` 看不到 setup mode。發版時沒過的劇本不開放、留到下一版，這是事先約定的退路，不必再問 | 使用者，2026-11-28 |
| SB-D3 | easy 的範圍 | easy 也懂全部劇本機制，弱化方式：`topK = 3`、較短的船路徑、不主動開價、計畫的門檻較保守（§4.5）。所以 S5 的 easy 也會移船去拿禮物，S6 的 easy 也會移海盜。這兩項只在該劇本生效，New Shores 不變 | 使用者，2026-11-28 |
| SB-D4 | 閘門 | 比前幾版寬、測試也少（§7）：Q1、Q2 擋發布，Q3 勝率只報告。CI 每組 1 個種子，發版每組 5 個種子；Q2 用 profile 合計 | 使用者，2026-11-28 |
| SB-D5 | 合併授權 | 沿用 v0.4.3：slice PR 通過 AI 審查和 `pnpm verify` 後，可以 squash merge 進 `release/v0.4.7`（subject 帶 `(#N)`），並刪除分支。tag 和 GitHub Release 仍要明確授權。截圖存到 `pr-assets` 的 `pr-<N>/`，並放進 `docs/screenshots/`。開放切片（SB1–SB6、SB7b）合併前，在最新 head 跑 `BOTS_SEEDS=10 pnpm --filter @katan/bots exec vitest run <該劇本的測試檔>`，結果貼在 PR 並寫進 work record；SB0a–SB0c 與 SB8 不需要 | 使用者，2026-11-28 |
| SB-D6 | 公開資訊的界線 | bot 只讀自己座位的投影和 hints（I1–I3），另外可以用規則書公開的配件表常數（N6）。剩餘組成只由投影與 N6 推得，不讀 `view.events`（H-I3），推算方式見 §4.6。這是真人讀過規則書就知道的資訊 | 使用者已確認（2026-11-29） |
| SB-D7 | New Shores 不變 | `sf-new-shores-*` 和 `sf-ck-*` 的決策必須逐指令相同，由 `sf-golden.test.ts` 強制。所有新行為都依 `profile.scenario` 或 `profile.islandBonus` 分流。「不變」指決策，不指鉤子的形狀；要更新的既有測試見 §4.2 | 使用者已確認（2026-11-29；同劇本 spec D7 的精神） |
| SB-D8 | 節奏 | 新指令的思考延遲比照既有的 600–1,000 ms（§4.7）；S9 第一個港口例外，見 SB-D9 | 使用者已確認（2026-11-29） |
| SB-D9 | S9 的重抽窗口 | bot 放下第一個港口就會關閉重抽窗口，並取消已開的重抽提案（`packages/rules/src/modules/seafarers/world.ts:110-113`、`packages/server/src/game.ts:364-365`）。bot 坐在起始座位時，真人原本只有約 800 ms 可以提出重抽。處理：`world.placed === 0` 時，bot 第一個 `world.harbor` 的延遲拉長到約 8 s，改 `packages/server/src/bot-driver.ts` 與 `packages/server/src/game.ts`。`delayFor(command, runtime)` 看不到 state，所以由呼叫端 `evaluate` 用 `canRegenerate(state)`（`packages/rules/src/modules/seafarers/world.ts:110`，N9）算出「第一個港口」的旗標，傳進 `delayFor`。重抽成功時 `GameCoordinator.tryApplyRegenerate`（`packages/server/src/game.ts:691-710`）會加 revision，但不呼叫 `notifyCommitted`，`runtime.changedAt` 不會重置；舊計時器醒來後 `delayFor` 回 0，bot 立刻在新版圖上放港口。所以 `tryApplyRegenerate` 在 `publish` 之後也呼叫 `notifyCommitted({ gameId, roomId, revision, actorId, commandId: proposalId, events: outcome.events, finished: false })`，`actorId` 是觸發重抽的玩家（`proposeRegenerate`／`consentRegenerate` 的 `playerId`，新增參數傳進 `tryApplyRegenerate`），由 `BotDriver.onCommitted` 重設 `changedAt` 並重新排程。bot 不讀提案狀態。SB2 加一個不論延遲怎麼定都要有的 server 測試：S9 由 bot 當起始玩家時的重抽窗口行為，含窗口尾端重抽的案例（§7.3） | 使用者已確認（2026-11-29） |
| SB-D10 | S7 的 Q2 指標 | 「`fortress.attacked` 中 `warships ≥ 3` 的比例 ≥ 70%」，攻擊次數只報告。「有 `warship.converted` 的局數」已由 Q1 隱含（收復至少要 2 次轉換），量不出 bot 是否等到戰船夠多才接上堡壘 | 使用者已確認（2026-11-29） |

## 3. 現況與基線探測

### 3.1 現況

- `packages/bots/src/modules/seafarers/index.ts:23` 的 `SUPPORTED_SCENARIOS = ['new-shores']`，所以 8 個新 profile 都拒絕 bot 座位。對應的測試是 `support.test.ts` 的「refuses bot seats on the eight further Seafarers scenario profiles (S0)」，以及 server 的 `E_INVALID_BOT`／`profile`。
- SF bot 模組只認得 `seafarers.gold` 一個 frame（`frames.ts`、`duty.ts`）。其他新 frame 和 setup 階段沒有任何人回答，骨架和保底都回 undefined，對局就停住。
- 島嶼獎勵寫死成 New Shores 的規則，所以 S2、S4、S8、S9 的 bot 完全不替獎勵估值：
  - `packages/bots/src/modules/seafarers/plan.ts` 的 `ISLAND_BONUS_VP = 2`；`unclaimedIslandsAt`、`islandRules` 只在 `scenario === 'new-shores'` 時生效。
  - `packages/bots/src/modules/seafarers/setup.ts:71-73` 的 `islandOfVertex` 取最小的 island id，再以 `island === MAIN_ISLAND` 排除，不分劇本都生效。S4 有 6 個交叉點同時碰到 island 1 和 2；S2 沒有 island 1；S6 的 island 1 是北大島；S9 的 island 1 是隨機一座島。
  - `packages/bots/src/modules/seafarers/setup.ts:34` 的 `ISLAND_VP_VALUE = 6` 是照 2 分換算的；`packages/bots/src/modules/seafarers/setup.ts:88` 也只認 New Shores。
  - `packages/bots/src/modules/seafarers/actions.ts:77-91` 的 `islandSettlements`、`:202-206` 的 `unclaimedIslandSpots`。
  - 下游：`packages/bots/src/modules/seafarers/bandit.ts:36,104`；SFCK 的 `packages/bots/src/modules/seafarersCitiesKnights/chase.ts:27`、`packages/bots/src/modules/seafarersCitiesKnights/rescore.ts:19`、`packages/bots/src/modules/seafarersCitiesKnights/setup.ts:22`。
- SF bot 模組沒有 `robberTargets` fold（`packages/bots/src/modules/seafarers/index.ts:33-48`）。選強盜格用的是 `defaultBanditTargets`（`packages/bots/src/base/robber.ts:52-65`），它不讀 hints，只排除強盜目前所在的格。規則端的限制在 `packages/rules/src/modules/seafarers/index.ts:227-234` 的 `robberHexAllowed`。種子 1 實測：
  - S5：29 個陸地格有 11 個非法，fold 的第一項 hex 0 就是其中之一。保底取 `[0]`（`packages/bots/src/base/duty.ts:24`），被拒後 server 在同一 revision 改用保底重送（`packages/server/src/bot-driver.ts:519-528`），而保底本身就是這個決定，對局卡死。
  - S6：23 格有 4 格非法，策略可能挑到小島。
  - S7：30 格全部非法，騎士會選到其中一格。
  - `packages/bots/test/sf-duty.test.ts:597` 目前斷言 `'robberTargets' in module` 為 false。
- `knightDecision`（`packages/bots/src/heuristic.ts:248-259`）沒有模組鉤子。S7 不給最大軍隊，`holder` 永遠是 null，從第 3 張騎士起 `takesArmy` 就成立：standard 走 `eagerKnights` 分支，easy 走 `wins` 分支，兩者都送出 `{ hex: 陸地格 }`，被規則以 `E_INVALID_COMMAND` 拒絕（`packages/rules/src/modules/seafarers/pirateWarships.ts:47-50`）。
- S6 海盜偷牌時，候選人可能只有布匹、沒有手牌（`packages/rules/src/modules/seafarers/pirate.ts:38-39`）。保底（`packages/bots/src/base/duty.ts:27-30` 取 `candidates[0]`）和 base 的 `stealVictim`（`packages/bots/src/heuristic.ts:131-135,178`）都會對這種候選送 `pending.steal`，被規則以 `E_NO_ELIGIBLE_VICTIM` 拒絕。現在的 S6 fixed 就有這個風險。
- 目前沒有任何測試能鎖住 SF／SFCK 的決策序列：
  - B-POLICY 是同一份程式跑兩次互比（`packages/bots/test/sf-game.test.ts:427-486`），決策改了也會通過。
  - Q2 除了一項（`packages/bots/test/sf-game.test.ts:387`）以外都是門檻斷言。
  - golden 只有 base（`packages/bots/test/golden/base-v040.json`）；`packages/bots/test/golden/driver.ts` 的 `GoldenGame` 沒有 `profileId`，`newBotGame` 只建 base 局。
- 規則端已經有可用的資訊：
  - `profile.islandBonus`（`{ points, skip: 'main' | 'home' }`，劇本 spec §5.1）。
  - 投影的 `modules.seafarers` 帶 `home`、`fog`、`tribe`、`cloth`、`pirateIslands`、`world`、`wonders`。
  - hints 的對應欄位（§4.3）。

### 3.2 基線探測（2026-11-28，`b250571`）

方法：用 `packages/bots/test/harness.ts` 的 `runBotGame` 直接讓現有的 easy／standard 混座（`mixedLevels`）上桌。`runBotGame` 本來就不檢查 `botsCanPlay`（`packages/bots/src/modules/registry.ts:29-36`），不需要另外處理。步數上限 6,000，看門狗 N = 60。S2–S6 的 fixed 跑種子 1–5，variable 跑種子 1–2；S7 跑種子 1、2、4，S8 和 S9 只跑種子 1（S9 另跑種子 2）。每個種子 3 人與 4 人各跑一局。另外記錄劇本事件的次數。腳本只是探測用，不提交。

| 劇本 | 完賽 | 卡在哪裡 | 劇本機制（每局） | 判讀 |
|---|---|---|---|---|
| S2 四島（fixed 10 局、variable 4 局） | 14/14 | — | `island.bonus` 0–2，有 7/14 局拿到 | 能玩，但不追獎勵（估值被 `new-shores` 擋掉） |
| S4 荒漠（10 + 4） | 14/14 | — | `island.bonus` 1–3，14/14 局都有 | 外地靠近主島，碰巧就拿到 |
| S3 迷霧（10 + 4） | 14/14 | — | `fog.revealed` **0**，付費造船 0 | 只在已知陸地發展，完全不探索 |
| S5 部落（fixed 10 局） | 9/10 | 4 人種子 4 卡在 `seafarers.harbor`（禮物港口的放置 frame） | `tribe.gift` 0–3，3/10 局有 | 不追禮物；一拿到港口就卡死 |
| S5 部落（variable 4 局） | 4/4 | — | 0 | 同上 |
| S6 布匹（fixed 10 局） | 10/10 | — | `cloth.trade` 0–4，8/10 局有 | 碰巧連上部落 |
| S6 布匹（variable 4 局） | 0/4 | setup 的 `robber` 階段（`cloth.robber`） | — | 開局就卡死 |
| S7 海盜巢穴（種子 1、2、4，共 6 局） | 0/6 | 16–49 步就卡在 `seafarers.sevenSteal`（6 局都是） | `pirate.cruised`、`pirate.attacked` 有發生 | 後面還有 `seafarers.pirateGift`、船線、戰船、堡壘要處理 |
| S8 奇觀（fixed 2 局、variable 2 局） | 0/4 | 看門狗（1,150–1,507 步） | `wonder.*` 0 | 沒人認領奇觀，永遠不會結束 |
| S9 新世界（variable 4 局） | 0/4 | 0 步就卡在 setup 的 `harbor` 階段（`world.harbor`） | — | 開局就卡死 |

- 所有對局都是 0 拒絕、0 次「策略閒置、但保底有動作」、資源守恆通過。這個 0 拒絕沒有涵蓋保底座位擲 7（S5 會卡死，§3.1），也沒有涵蓋 S7 的騎士（對局在 16–49 步就卡在 `sevenSteal`，還打不到第 3 張騎士）。
- 健康局最多 654 步，單局 0.3–2.3 s，和 New Shores 同一量級。

## 4. 共用設計

### 4.1 Gating

- 在 `SUPPORTED_SCENARIOS` 逐一加 scenario id，每個劇本的開放切片（§8）各加一行。`supports(profile)` 維持現有形狀。
- `support.test.ts`：
  - 改寫 S0 的拒絕測試：只斷言「尚未開放的劇本」被拒，清單隨切片縮短。
  - 更新 `packages/bots/test/support.test.ts:70` 既有的快照，列出已開放的劇本。
  - 最後一個劇本開放時，拒絕測試只剩空清單，那時就刪掉它。
- `botLevelsFor` 不用改：這些 profile 有 rules module，`hard` 自然排除（`packages/bots/src/support.ts:25-32`）。
- 測試登記：SB0b 在 `packages/bots/test/families.ts` 新增 `seafarersScenarios` family，和第一個寫出 8 個劇本 profile 的測試檔一起建立（`matrix.test.ts` 的守門要求登記的檔案存在）。劇本測試檔放在 `packages/bots/test/` 根目錄，以單引號字面值寫出 profile id。登記在 family 的 profile 不進 `GENERIC_MATRIX`（`packages/bots/test/harness.ts:152-163`）；沒登記的劇本開放後會被通用矩陣重跑。
- server：每個開放切片做以下修改，並把 §7.3 參數化測試（SB0b 建立）中該劇本那一列改成可以加入：
  - 從 `packages/server/test/bots.test.ts` 的拒絕清單移除該劇本。
  - 從 `packages/server/test/seafarers-scenarios-registry.test.ts` 的 `botSeats`／`botLevels` 移除該劇本。
  - 該劇本的 `packages/server/test/seafarers-<scenario>.test.ts` 拿掉 `botSeats: false` 與「refuses a bot seat」，改成可以加入 easy／standard。

### 4.2 島嶼獎勵泛化（SB0c）

- **回歸基準**：SB0a 在改任何 bot 程式碼之前，以 `createDecisionHasher` 錄製 `packages/bots/test/golden/sf-v046.json`。
  - 不沿用 golden driver：`packages/bots/test/golden/driver.ts:118` 的投影不帶 events，server 會傳入整局歷史（`packages/server/src/bot-driver.ts:378`），而 `bankTradesThisTurn`（`packages/bots/src/trade.ts:226`）依同回合事件改變選擇。
  - 改用 harness 的 `runBotGame`（投影帶歷史，`packages/bots/test/harness.ts:135`），以 `onDecision` 接 `createDecisionHasher`。每局記 `steps`、`seq`、勝者、結束原因與雜湊。
  - `goldenMismatches` 綁定 base 的 `GOLDEN`，SB0a 加可選的 fixture 參數，預設仍是 base 的 fixture。
  - 範圍：`sf-new-shores` 3／4 人、`sf-new-shores-paired` 5／6 人、`sf-ck-new-shores` 3／4 人、`sf-ck-new-shores-paired` 5／6 人；`mixedLevels`；種子 1–6，另每個 profile × 人數各一局保底席（seat 1、種子 1）；完整對局（2026-11-30 由 1–2 擴充：只跑 1–2 抓不到拿掉 `seaAccessValue` 島嶼過濾的改動）。
  - 新增 `packages/bots/test/sf-golden.test.ts` 逐局比對，登記在 `families.ts` 的 seafarers family。SB0a 起每個 PR 都必須 0 差異。
- **讀取規則**：`plan.ts`、`actions.ts`、`setup.ts` 裡寫死的 `scenario === 'new-shores'` 和 `ISLAND_BONUS_VP`，改成讀 `model.profile.islandBonus`：
  - 沒有這個欄位：沒有獎勵（S3、S5、S6、S7）。
  - `points`：1 或 2。
  - `skip: 'main'`：主島（island 1）不計分，S4、S8 和 New Shores 是這種。
  - `skip: 'home'`：只排除自己的 home islands，S2、S9 是這種。設置結束後讀投影的 `modules.seafarers.home[self]`。`home?.[self]` 為 undefined 時（設置還沒結束），一律視為沒有獎勵島，不得使用 rules `bonusIslands` 預設的空 home（空 home 會讓所有島都計分，`packages/rules/src/modules/seafarers/islands.ts:41`）。所以設置第 2 輪的 `islandSetupBonus` 在 home 劇本只計登島價值，不含 VP，和規則「設置階段不計分」一致。
- **地理候選與 VP 加成分開**：「能不能當登島目標」與「值不值獎勵分」是兩件事，不能用同一個篩選。
  - 地理候選（`baseSites`）不依 home 篩選：`skip: 'main'` 時保留 `islandsAt(model, v)` 含非 island 1 的點（New Shores 沒有碰兩座島的交叉點，與現行相同）；`skip: 'home'` 與沒有 `islandBonus` 時不依島編號排除。所以 S2、S9 設置時仍有登島候選，`islandSetupBonus` 不會因 home 未投影而回 0。
  - `IslandSite` 另加 `islands`，記 `islandsAt(model, v)` 的完整清單（S4 有碰到 island 1 和 2 的點）；VP 加成讀它。既有的 `island` 欄位保留（`packages/bots/test/sf-frames.test.ts:1062` 讀它）。
  - VP 加成另算：`bonusIslands(rule, islands, home)` 中還沒領過的島數 × `rule.points`（VP）；設置評分用點數，改成島數 × `ISLAND_VP_VALUE`（下一段）。home 未投影時為 0。
  - `islandSetupBonus(turn, vertex)` 的登島目標依 profile 分流（SB-D7）：
    - `scenario === 'new-shores'`：維持現行迴圈（`ships ≤ SETUP_REACH`），New Shores 與 SFCK 的值不變。
    - 其他 profile：只算 `1 ≤ ships ≤ SETUP_REACH` 的點，並排除 `model.neighbors[vertex]`（距離規則不可建）。
    - `skip: 'home'` 與沒有 `islandBonus` 時，再排除與 `vertex` 同島的點（`site.islands` 與 `islandsAt(model, vertex)` 有交集）。
    - 原因：`reachFrom(model, [vertex], …)` 讓 `distance[vertex] = 0`（`packages/bots/src/modules/seafarers/setup.ts:120-124`），現行只靠 `baseSites` 排除主島。放寬地理候選後，`vertex` 本身與它的鄰點都會被算成登島目標，連內陸點都有加權；S4 同時碰到 island 1、2 的點也進了 `baseSites`，候選點會把自己算進去。
    - New Shores 不套用：`isSeaEdge` 含兩側都是海的邊（`packages/bots/src/board.ts:200`），主島海岸點可能經一條海邊鄰接小島點（`ships = 1`），排除鄰點會改變現行的值。
- **判定**：交叉點碰到哪些島，沿用 bot 的 `islandsAt(model, v)`（`packages/bots/src/sea.ts:58-67`）；哪些島給獎勵，用 rules 的純函式 `bonusIslands`（N1）。SB0c 加 parity 測試：8 個劇本盤面上，每個交叉點的 `islandsAt` 結果都與 rules 相同。
- **寫死處的改法**：
  - `baseSites` 只做上一點的地理篩選；VP 加成在 `islandSites` 以 `bonusIslands` 判定。沒有 `islandBonus` 的劇本不排除 island 1，小島交給 `siteBlocked`。
  - `ISLAND_VP_VALUE = 3 × rule.points`。
  - `islandSettlements` 與 `unclaimedIslandSpots` 都經同一個 `unclaimedIslandsAt(model, v, claimed)` 取值，內部讀 `islandBonus` 與 `home[self]`。
  - 立即建造的倍率：`islandSettlements`（`packages/bots/src/modules/seafarers/actions.ts:77-91`）改成 `unclaimedIslandsAt × rule.points`，不再乘固定的 `ISLAND_BONUS_VP`（`packages/bots/src/modules/seafarers/plan.ts:36`）。`islandSiteValue` 同樣讀 `rule.points`。S8、S9 的立即聚落因此按 1 分估值。
  - 受影響的下游（bandit 的海盜評分、SFCK 的 chase、rescore、setup）由 golden 涵蓋。
- **船計畫的島嶼過濾**：
  - 沒有 `profile.islandBonus` 時不依島編號過濾。
  - 有的話，保留 `bonusIslands(rule, islandsAt(model, v), home)` 非空的點，與是否已領過無關（等同現行 New Shores）。
  - 不能只讓「獎勵島」走船計畫：S3 翻開的陸地島編號是 0（`packages/rules/src/modules/seafarers/fog.ts:84-108`），會被排除。
- **可建性一律交給 `economy.siteBlocked`**（`packages/bots/src/board.ts:206-211` 的 `isFreeSpot` 會呼叫它）。各劇本在自己的切片實作：
  - S5：沒有碰到任何有圓片格的交叉點視為 blocked（SB4）。
  - S6：碰到島 2–5 陸地格的交叉點視為 blocked（SB5，和 `seafarers.tribe` 計畫同一個 PR）。
  - S7：東島以外一律 blocked，**自己的 beachhead 也算**。所以 base 的聚落計畫（`packages/bots/src/economy.ts:403-409`，經 `isFreeSpot`）、`seafarers.coastSettlement` 都不會以 beachhead 為目標。船線到達後 beachhead 進入 `legalSettlements`，base 的立即建造直接讀它、不經 `siteBlocked`（`packages/bots/src/heuristic.ts:396-402`），所以 base 與 `seafarers.line` 都可能送出同一個 `build.settlement`（SB7a，§5.6）。
  - 不交給 `siteBlocked` 的話，S5 會規劃船去沒有圓片的小島，S6 會瞄準小島頂點，S7 會瞄準海盜群島上的任意空點；計畫做不了時 bot 仍會向銀行換牌（`packages/bots/src/heuristic.ts:411-416`）。
- **「島嶼聚落只能靠船」**：New Shores 的 `islandRules` 預設主島上道路到不了的點不值得造船。泛化之後，「道路到得了」照 base 的聚落計畫處理，其他獎勵島走船計畫。
  - S4 那塊被沙漠隔開的外地可以用道路到達，但 base 聚落計畫的值寫死在 `packages/bots/src/economy.ts:414-416`。`scoreExtras` 只能新增 `<module>.<name>` 計畫，`rescore` 不能新增候選。
  - 所以 S4 另開 module plan `seafarers.bonusRoadSettlement`（§5.2）。
- **SB-D7 的回歸**：`sf-new-shores-*` 的 `islandBonus` 是 `{ points: 2, skip: 'main' }`。依 `islandBonus` 分流的共用程式碼，在這個值下的數值與候選集合都必須和現行相同。不得多出 0 分的候選，因為會改變 `packages/bots/src/economy.ts:304-306` 的排序。這由 `sf-golden.test.ts` 強制；work record 記下 SB0a–SB0c 前後 Q2 的精確計數。
- **S4 的分流**：S4 與 New Shores 的 `islandBonus` 相同（`packages/rules/src/profiles.ts:125,342`），所以 S4 專屬的行為一律以 `profile.scenario === 'through-the-desert'` 為條件。
- **要更新的既有測試**：以下斷言鉤子形狀與語意的測試在 SB0b、SB0c 更新，並在 PR 說明。
  - `packages/bots/test/sf-duty.test.ts:584`、`:588-590`、`:595-600`。`:573` 斷言 `SUPPORTED_SCENARIOS`，在各開放切片更新。
  - `packages/bots/test/support.test.ts:163-168`。
  - `packages/bots/test/sf-frames.test.ts:1066-1071`：現行以陣列索引對齊兩組 `islandSites`。放寬後兩組的點不同（沒有 `islandBonus` 的那組多了主島點），索引會錯位。改成：
    - 零加分對照保留相同的地理篩選（同一個 `skip: 'main'` 模型），用「獎勵島已全部領完」的 `claimed`。
    - 以 `site.vertex` 建 `Map` 比對（同檔 `:1083` 的寫法），不用索引。`{ points: 2 }` 差值 = 6，另加 `{ points: 1, skip: 'main' }` 的案例，差值 = 3。
    - `islandBonus: undefined` 時，`skip: 'main'` 那組的每個點按 `vertex` 查到的值都等於零加分對照。
  - New Shores 與 SFCK 的 `botResponseCommands` 會多出 `pirate.gift`，這是預期的變動；test kit 的 `responseCommands` 可以選擇性補上。
  - `sf-decisions` 與 `sfck-strategy` 的期望值不變。

### 4.3 frame、指令與保底表

保底（模組 `duty`）必須回答每個 frame 和 setup 階段，而且只用必定合法的最小動作，不得 throw（I9）。策略（`answerFrame`、`setup`、`actions`、`answerPending`）再做得更好。SB0b 先把整張表的保底做完，之後各劇本的切片只加策略。

| 劇本 | frame／階段 | 指令 | 作答者 | 合法來源（hints／投影） | 保底 | 策略（standard；easy 見 §4.5） |
|---|---|---|---|---|---|---|
| S3 | `seafarers.fog`（一次放置碰到 ≥ 2 個空格） | `fog.choose { hex }` | 放置者 | frame `data.hexes` | `hexes[0]` | 選期望值最高的空格（§5.3） |
| S3 | 探索到金礦 | `gold.choose` | 探索者 | 沿用 `goldRequired`、`goldBank` | 沿用 | 沿用 `plentyPick` |
| S5 | `seafarers.harbor`（禮物港口；以 `pending.kind` 判定） | `harbor.place { edge, harbor }` | 拿到港口的人 | `hints.modules.seafarers.harborChoices`、`targets['harbor.place']` | `{ edge: harborChoices.edges[0], harbor: harborChoices.harbors[0] }` | 選讓自己交易率改善最多的邊（§5.4） |
| S5／S6 | `pending.moveRobber`（7 與騎士） | `pending.moveRobber`、`dev.playKnight` | 行動者 | `hints.modules.seafarers.robberTargets`（陸地）∩ fold、`pirateTargets`（海／null）∩ fold | fold 第一項 | 沿用 base 與 SF 評分 |
| S6 | setup 的 `robber` 階段（只有 variable；以 `setup.stage` 判定） | `cloth.robber { hex }` | 起始玩家 | `targets['cloth.robber']` | `targets['cloth.robber'][0]` | 以假設封鎖格重算開局點分數，選讓自己首選開局點不受影響的 12 號格（§5.5） |
| S6 | `steal`（海盜偷牌） | `pending.steal`，或 `cloth.steal { victim }` | 移動海盜的人 | `pending.candidates`、`hints.modules.seafarers.clothVictims` | `pending.candidates` 中第一位 `handSize > 0` 的玩家送 `pending.steal`；沒有這樣的人時，SF duty 送 `cloth.steal { victim: clothVictims[0] }` | 偷布匹能湊成自己的一對、或拆掉領先者的一對時偷布匹，否則偷資源；經 N5 的 `answerPending` 鉤子接入（§6） |
| S7 | `seafarers.sevenSteal` | `seven.steal { victim \| null }` | 擲出 7 的人 | `hints.modules.seafarers.sevenSteal` | 清單非空偷 `[0]`，否則 `null` | 偷分數最高的對手（同分取手牌多者） |
| S7 | `seafarers.pirateGift`（打贏海盜） | `pirate.gift { resource }` | 每位打贏的人，依序作答，可能不是行動者 | `hints.modules.seafarers.pirateGift` | 清單第一項 | `plentyPick` |
| S7 | 騎士牌（改裝戰船） | `dev.playKnight { hex: null }` | 行動者 | `canPlay(turn, 'knight')` 且 `pirateLine.warshipTarget !== null` | 不打 | §5.6 |
| S8 | 行動階段 | `wonder.choose { wonder }`、`wonder.build` | 行動者 | `hints.modules.seafarers.wonders.claimable`、`.buildable` | 不送（保底不建造） | §5.7 |
| S9 | setup 的 `harbor` 階段（以 `setup.stage` 判定） | `world.harbor { edge }` | 輪到的玩家 | `targets['world.harbor']` | `targets['world.harbor'][0]` | §5.8 |

- **非行動者的指令**：只有 `pirate.gift` 由非行動者送出，因為海盜可能在別人擲骰時攻擊你；`responseCommands` 增加 `pirate.gift`。
  - `harbor.place` 只會由行動者送出，程式碼已確認（`packages/rules/src/modules/seafarers/tribe.ts:104-128`），不必用 B-POLICY 實測。
  - `responseCommands` 只是 harness 的白名單，server 不強制。
  - `pirateGift` 是每位勝者一個 frame，每個 frame 只有一位 responder（`packages/rules/src/modules/seafarers/pirateCruise.ts:129`）。
- **依序作答的 frame**（`pirateGift`、`gold`）：模組自己檢查 `responders[0] === self`，和既有的 gold 一樣。SB0b 的 duty 對每個 module frame 都先做這個檢查。
- **分派依據**：S5 與 S9 的 hints 共用鍵名（`packages/rules/src/modules/seafarers/world.ts:147-157`）。依 `pending.kind === 'seafarers.harbor'`（S5）或 `setup.stage === 'harbor'`（S9）分派，不依 hint 鍵是否存在。I9 的 S9 案例斷言送出的指令是 `world.harbor`。
- **base 的 pending 不經模組**：`heuristic.ts` 對非模組的 pending 一律走 `basePendingDecision`，`steal` 直接回 `pending.steal`；`answerFrame` 只在模組 frame 才被呼叫，`duty` 只在 base 回 null 時才輪到。所以 S6 的偷布匹需要 N5 的新鉤子，否則策略永遠到不了。
- **base 和各劇本的衝突**：
  - **強盜格**：rules hints 在 S7 的 `robberTargets`／`pirateTargets` 都是空的，S7 的 7 也不會產生 `moveRobber`。但 bot 的 `defaultBanditTargets` 不讀 hints。SB0b 在 SF bot 模組新增 `robberTargets` fold：
    - scenario 是 `new-shores` 時原樣回傳（SB-D7）。
    - 其他劇本的陸地部分與 hints 的 `robberTargets` 取交集，海與 null 部分與 `pirateTargets` 取交集。
    - S7 一律回 `[]`。
    - scenario 以 `getProfile(view.profileId)?.scenario` 判定，取不到時不得 throw。
    - 海盜候選本來就讀 hints 的 `pirateTargets`（`packages/bots/src/modules/seafarers/bandit.ts:155-156`），再由 `packages/bots/src/base/robber.ts:105-118` 依 fold 過濾。`defaultBanditTargets` 把陸地排在最前，迷霧格的 terrain 又是 `'sea'`。所以 S3、S8，以及 S6 沒有部落通路時，fold 多出的海格不會被選到，只需要處理陸地部分。
  - **S7 的騎士**：S7 的 fold 回 `[]` → `banditChoice` 回 null → base 的 `knightDecision` 在 S7 永遠不出騎士。改裝戰船由 SF 模組的 `preroll` 與 `actions` 另開 S7 分支送出 `{ type: 'dev.playKnight', hex: null }`，條件是 `canPlay(turn, 'knight') && pirateLine.warshipTarget !== null`。不得重用 `pirateOptions` 或 `banditChoice`（既有 preroll 送的是 `hex: chosen.target`，`packages/bots/src/modules/seafarers/bandit.ts:222-229`），也不改 `knightDecision`。
  - **獎項**：`awards` 鉤子只有 `longestRoad`（`packages/bots/src/modules/types.ts:127`）。S6 和 S7 回 `longestRoad: false`。S7 的最大軍隊在規則端已用 `awardRules` 關閉；bot 的 `knightDecision` 由上一點的 fold 擋掉；`economy.ts` 發展卡的 +0.25 和 S7 提高發展卡權重同向，保留不改。

### 4.4 設置階段

- 合法的起始點一律讀 `hints.legalSettlements`。S4 排除外地、S8 的禁設點、S5 只能放大島、S3 的起始村落只能放在已知島上（只限設置階段），規則端都已經濾好，bot 不重做。
- S6 的第三個起始村落：S6 的第 2、3 個村落都屬於 round 2，base 的 setup 流程照 `turn.setup.order` 走，基線探測已確認可以完成。
  - 靠 `view.turn.setup.third === true` 辨認第三個村落。投影只在 `third === true` 時帶這個欄位（`packages/rules/src/project.ts:278`），S6 的第二個村落與其他劇本的第二個村落一樣只有 `round: 2`。
  - 起始資源的加分（`packages/bots/src/base/setup.ts:30`）改由 `model.profile.scenario === 'cloth-for-catan' ? setup.third === true : setup.round === 2` 決定。S6 只給 third，第二個村落不加；其他 profile 照舊在 round 2 加，逐指令不變。
  - 「組合缺資源」的扣分照舊看 `round === 2`；`seafarersSetupScore` 的第 2 輪加權（`packages/bots/src/modules/seafarers/setup.ts:160`）也照舊，S6 的第 2、3 個村落都套用。
- S7 的預置棋子由規則放好，bot 只放東島的兩個起始村落，基線已確認沒問題。
- S6 variable 的 `robber` 階段和 S9 的 `harbor` 階段不是 base 的 setup 階段，由 SF 模組的 `setup` 鉤子和 `duty` 接手（§4.3）。

### 4.5 easy 與 standard（SB-D3）

| 面向 | standard | easy |
|---|---|---|
| 候選挑選 | `topK = 1` | `topK = 3`（既有 `LEVEL_PARAMS`） |
| 劇本計畫的船路徑上限 | 4 艘（同 New Shores） | 3 艘 |
| 主動開價 | 是 | 否（既有） |
| S3 探索 | `seafarers.explore` 計畫，船路 ≤ 4 艘 | 同一個計畫，船路 ≤ 2 艘（基線顯示沒有探索計畫就 0 次翻開） |
| S5 禮物 | 規劃船路，也用移船去拿 | 只在 3 艘以內可達時規劃（SB4 校準：單一主島聚落到最近的禮物邊至少 3 艘，2 艘時 easy 拿不到禮物、過不了 §7.2 的共同門檻；2026-12-01 追認）；也會移船。`packages/bots/src/modules/seafarers/actions.ts:106` 的 easy 不移船限制只在 S5 解除 |
| S6 布匹 | 依部落點數與剩餘布匹估值 | 同一個估值，路徑較短 |
| S6 海盜 | 移海盜，raid 計入布匹（§5.5） | 也移海盜。`packages/bots/src/modules/seafarers/bandit.ts:209-210` 的 easy 不移海盜限制只在 S6 解除 |
| S7 進攻門檻 | 船線上的戰船數 ≥ `W_eff`（以 `W_STD` 計），才把船線接上堡壘（§5.6） | 以 `W_EASY` 計，比 standard 低，所以 easy 比較早、比較常輸 |
| S8 奇觀 | 認領期望最快完成的奇觀，並把層數當計畫；不跨視窗等待（§5.7） | 同一套計畫。認領一律立即送出，只在 `claimable` 的牌之間用 `topK = 3`；非致勝的蓋層與立即建造的比較用 `topK = 3`；不等更好的奇觀 |
| 必達目標（S7 堡壘、S8 奇觀） | 一定追 | 一定追（硬約束，§1） |

數值（`W_STD`、`W_EASY`、各估值權重）在各劇本切片用 Q3 量測後定稿，寫進 work record。Q3 要用的 `survey.ts` 功能在 SB0a 接好，校準在該切片分支開放劇本之後跑（§7.3）。只要不改變「easy 也追必達目標」，就不需要再經使用者同意。

### 4.6 資訊與公平（SB-D6）

- S3：隱藏資訊只有 `fog.tiles`、`fog.discs` 與 rng（`FogState` 只有 `{ hexes, tiles, discs }`）。剩餘組成只由投影與 N6 推得（SB-D6）：
  - 已翻開的格 = 原始空格 − `modules.seafarers.fog`。
  - 剩餘板塊 = `FOG_TILES` − 已翻開的地形。
  - 剩餘圓片 = 該人數的圓片表 − 已翻開的圓片。
  - 發展牌堆組成讀 `requireProfile(id).devDeck`。
  - B-FAIR 改寫 `fog.tiles` 的計數、輪轉 `fog.discs`（§7.1）。B-FAIR 只證明投影沒有洩漏，推算本身另用單元測試驗證。
- S5：面朝下的發展牌禮物不投影身分，估值用 base 的發展牌基準值 0.55。B-FAIR 把禮物牌與 `devDeck` 互換（§7.1）。
- 其他新資訊全部公開，不需要額外擾動。

### 4.7 節奏與每視窗上限

| 指令 | 延遲（ms） |
|---|---|
| `fog.choose` | 700 |
| `harbor.place`、`world.harbor` | 800 |
| `world.harbor`，`world.placed === 0` 時 | 約 8,000（server `evaluate` 算旗標、`delayFor` 套用，SB-D9） |
| `cloth.robber`、`cloth.steal` | 800（`cloth.steal` 與 `pending.steal` 一致） |
| `seven.steal`、`pirate.gift` | 700 |
| `wonder.choose` | 1,000 |
| `wonder.build` | 900 |

- SB0b 在 `SEAFARERS_PACING` 加上表列的 9 個指令鍵。第一個 `world.harbor` 的例外只在 server 端，bot 的 pacing 鍵不變。
- 每視窗指令上限維持 40，SF 不設 `maxCommandsPerWindow`。S8 一回合可以蓋好幾層，但最多 4 次 `wonder.build`，不會碰到上限。

## 5. 各劇本策略

各節只寫和 New Shores bot 不同的地方。實作放在 `packages/bots/src/modules/seafarers/scenarios/<scenario>.ts`，由既有鉤子依 `model.profile.scenario` 分派。這樣各切片很少改同一個檔，可以並行開發。

### 5.1 S2 四島群島

- 沒有主島，起始村落可放一座或兩座島。
- setup 用 SF 的 `seafarersSetupScore`：第 1 輪 = base；第 2 輪加登島價值、缺 wool 扣分（`packages/bots/src/modules/seafarers/setup.ts:158-169`）。設置階段不估 VP（§4.2）。
- 第一版不考慮 home 的取捨。S2 的 Q2 不足時，再於 SB1 加「第 2 輪與第 1 輪同島」的加權。
- 設置結束後，非 home 的島各值 2 分，走 §4.2 的泛化船計畫。
- Q2 指標：拿到 `island.bonus` 的局數比例。

### 5.2 S4 穿越荒漠

- 起始村落只能放主島（hints）。四處外地各值 2 分。
- 被沙漠隔開的那塊外地可以用道路到達。新增 module plan `seafarers.bonusRoadSettlement`：
  - 比照 `coastSettlementPlans` 的道路 BFS。
  - 價值 = base 聚落值 + `rule.points` × 未領的 `bonusIslands` 數。
  - 只在 `profile.scenario === 'through-the-desert'` 時產生（SB-D7）。
  - `seafarersPlanStep`（`packages/bots/src/modules/seafarers/plan.ts:266-268`）與 `packages/bots/src/modules/seafarers/actions.ts:144` 的 freeRoute 道路白名單都要接受這個 kind。
  - 立即建造的獎勵只由 `islandSettlements` 給，不另用 `rescore`。
- 沙漠可以通路：base 的道路 BFS 本來就把沙漠當成陸地。
- Q2 指標：拿到 `island.bonus` 的局數比例。基線已經很高，主要用來防回歸。

### 5.3 S3 未知海域

- **探索的價值**：放路或船讓它緊鄰有空格的交叉點時，就會翻開一格。道路也會探索，移船不會（`fogOnMove = false`）。
  - EV = Σ P(地形) × 即時獎勵 + P(陸地) × 開拓點值。
  - 即時獎勵：一般陸地 1 張該格資源（`bank` = 0 時為 0）；金礦 1 張自選（開 gold frame）；海 0。
  - P(地形) 都來自剩餘的組成（SB-D6）。
- **計畫**：新增 `seafarers.explore` 計畫。目標是最近的、能碰到空格的邊，可以是道路或船；船路 ≤ 4 艘（easy ≤ 2，§4.5）。
  - 探索路徑在第一條碰到空格的邊結束：那一步就會翻開，之後重新規劃。
  - 翻開陸地後，既有的島嶼聚落計畫自然會接手（§4.2 的過濾不排除 island 0；SB0c 的 I9 驗證這一點）。
- **`fog.choose`**：選讓自己之後最容易開拓的空格，看碰到自己船路末端的交叉點數和相鄰的已知陸地。
    - 實作註記（SB3，2026-12-01；本節沒有給公式的部分由實作決定，未經使用者確認）：即時獎勵 1 張牌 = 0.18 × 該資源權重；開拓點值 = 0.07 × 剩餘圓片平均點數 × 剩餘陸地板塊平均權重，空格旁蓋不了聚落時為 0。`fog.choose` 先比期望值（§4.3；各格差別只在能不能蓋聚落），再比自己的建築、路與船碰到的交叉點數（不只船路末端），最後比相鄰的已知陸地格數。道路探索上限 3 條。自然對局中 bot 的開局棋子不會停在空格旁，`fog.choose` 只由固定盤面與強迫開局的探測驗證。細節見工作紀錄 SB3。
    - 實作註記（v0.4.8，2026-12-04，#269）：`packages/bots/src/modules/seafarers/scenarios/fog.ts` 新增 `onExploreRoute` 與 `blocksExploreTarget`（僅在 `!model.profile.fogOnMove` 時阻擋），接進 `islandShipMoves`（`actions.ts`）保護進行中的 `seafarers.explore` 船路與目標邊；`seafarersFreeRouteCandidates` 的 `approachDistances` 也納入 `exploreTarget` 端點。另以 100 局 3p／4p `survey.mjs`（`sf-fog-islands-2025`、`--roles standard:easy --setup-mode fixed`）實測開局迷霧期望值加權，因 `standard` 勝率雙雙退步（3p `54.0% -> 46.0%`、4p `39.0% -> 28.0%`），依 SB8 原則刻意不納入。
- 強盜和海盜不能進未翻開的格：規則端的 `robberTargets` 和 `pirateTargets` 已經濾掉，bot 的 fold 也不會選到（§4.3）。
- Q2 指標：`fog.revealed` 的平均次數，以及有翻開的局數比例。基線是 0。

### 5.4 S5 世外部落

- **禮物**：讀投影的 `modules.seafarers.tribe`，取得禮物所在的邊和種類。
  - VP 標記值 1 分。
  - 發展牌沿用 base 的基準值 0.55。
  - 港口值「放下之後交易率改善」的估值；沒有海岸村落時打折。
  - 建造和移船都能觸發。`rescore` 不能新增候選，所以移船由 `actions` 新增候選：`movableShips` 中 targets 含禮物邊的船，產生 `ship.move { from, to: 禮物邊 }`，分數 = 禮物估值。只在 S5 產生，easy 也產生（SB-D3）。
  - 造船走 `seafarers.gift` 計畫，船路上限見 §4.5。
    - 實作註記（SB4，2026-12-01；easy 上限 3 艘已由使用者授權的顧問追認並同步到 §4.5，其餘公式與取捨未經使用者確認）：easy 的禮物航線上限是 3 艘（單一主島聚落到最近的禮物邊至少 3 艘，2 艘時 easy 拿不到任何禮物，過不了 §7.2 的共同門檻）。港口值 = 0.14 × Σ 長期產能 ×（1/新匯率 − 1/現在匯率），現在沒有可放的海岸邊時乘 0.5。移船候選另外略過會拖長「價值高於該禮物」的島嶼或禮物船計畫、或讓自己丟掉最長道路的移法；拿禮物的那一步（移船，或付得起時造船到禮物邊）做完就達到目標分時，不受這兩項限制，由 SF 的 `phase` 直接送出，兩種難度都不經 topK；淨分只算確定的分數：VP 標記 +1 與最長道路依這一步之後的持有者 ±2（判定同 `recomputeAwards`），蓋住的發展牌不算。Road Building 的免費船沒有接管。easy 仍不為島嶼計畫移船。細節見工作紀錄 SB4。
    - 實作註記（SB4，2026-12-01；依獨立顧問建議，未經使用者確認）：沿海聚落計畫（`seafarers.coastSettlement`）在本劇本另外看禮物。出海價值取島嶼出海價值與「在該路口蓋聚落後拿得到的最佳禮物（價值 × 0.9^船數，不看海盜）」較大者；已有出發點、但現有的建築與船在船數上限（standard 4、easy 3）內到不了任何禮物時也規劃，出海價值只算禮物。原因是任一主島海岸路口到最近的禮物至少 3 艘船，原本有出發點之後就不再為禮物靠近。520 局成對量測的平均 `tribe.gift` 1.354 → 1.762（+0.408，95% CI [+0.271, +0.554]），26 組發版大小的種子組有 17 組 ≥ 1.5（原本 8 組），最低 1.05。以上數字量於 `6f3b86a`；`83d6a4f` 補上必勝步之後重量是平均 1.78、17 組 ≥ 1.5、最低 1.1（成對區間沒有重算）。§7.2 的門檻仍是 1.5，沒有調低。其他劇本行為不變。細節見工作紀錄 SB4。
    - 實作註記（v0.4.8，2026-12-04，#269；更新上列 SB4 註記之未接管與設置缺口）：`noGiftRoute`（`scenarios/tribe.ts`，與 `plan.ts` 同步）改為對齊 `giftAccessValue`（暫時設 `pirate: null` 忽略海盜並要求 `giftValue > 0`，排除 0 價值港口）；`tribeWinningStep` 與新增的 `tribeAnswerPending`（接進 `index.ts` 的 `seafarersAnswerPending`）現已涵蓋 `freeRoads` 免費船、1 次銀行交易（`winningGiftBankTrade`，不因同回合早先交易而自擋致勝）與 `dev.playYearOfPlenty`（`winningGiftYearOfPlenty` + `pending.takeResource`）；`tribeGiftPlans` 已接入 `bandit.ts` 的 `routeValue`；`tribeSetupReachValue` 與 `tribeSetupBonus`（`setup.ts`／`setupShipScore`）上線後，30 局 Q3 `standard` 勝率提升為 3p `76.7% -> 80.0%`、4p `46.7% -> 56.7%`（`tribe.gift` 3p `0.67 -> 0.73/g`、4p `2.13 -> 2.17/g`），`BOTS_SEEDS=10` Q2 維持 44 份禮物。
- **`harbor.place`**：依 `pending.kind === 'seafarers.harbor'` 分派（§4.3）。選放下後自己最划算的邊（2:1 港口要對上自己產量最高的資源）。暫存的港口（目前沒有合法邊）不需要動作，有合法邊時規則會再開 frame。
- **可建性**：村落只能蓋在有圓片的格旁（hints）。`siteBlocked` 把沒有碰到任何有圓片格的交叉點視為 blocked，船計畫不會去沒有圓片的小島（§4.2）。
- **強盜**：只能放有圓片的格，由 §4.3 的 fold 保證。
- Q2 指標：`tribe.gift` 的平均次數；策略作答的 `harbor.place` 用 §7.1 的鉤子包裝計數。

### 5.5 S6 布匹產地

- **部落的價值**：建立貿易關係時，部落還有布匹就馬上拿 1 枚。之後每次擲中部落的數字再拿 1 枚，直到那個部落的布匹用完。
  - 期望布匹 = (建立時部落剩餘 > 0 ? 1 : 0) + min(剩餘 ÷ 已連上的人數（含自己）, pips/36 × 剩餘回合數 × 玩家數)。
  - 2 枚布匹值 1 分。
  - 通路：從自己的建築沿自己的船到部落的頂點。這條路有一部分已經被別人的船占住時，照既有的船路 BFS 處理。
  - 新增 `seafarers.tribe` 計畫，目標是還沒連上、而且還有布匹的部落。
- **可建性**：`siteBlocked` 把碰到島 2–5 陸地格的交叉點視為 blocked，和 `seafarers.tribe` 計畫在同一個 PR 落地，並用 Q2 的 `cloth.trade` 確認沒有退步。
- **設置**：
  - 第三個村落以 `turn.setup.third` 辨認，拿起始資源，所以它的點值加上起始資源的估值；第二個村落不加。判斷式依 scenario 分流，其他劇本仍以 `round === 2` 判斷（§4.4）。
  - variable 的 `robber` 階段：盤面上還沒有建築，`legalSettlements` 也是空的，可選的格永遠恰好 2 個。合法集合只取 `targets['cloth.robber']`。
    - 只替換 `board.robber` 重算不會有差別：`setupSpotScore`（`packages/bots/src/base/setup.ts:8`）用的 `vertexYield` 沒有傳封鎖格（`packages/bots/src/board.ts:218`），`playerYield(..., true)` 也忽略強盜。
    - 所以 `setupSpotScore` 加可選的 `blockedHex`（預設 null，其他 profile 逐指令不變），傳進 `vertexYield(model, vertex, blockedHex)`。
    - standard：每個候選格 h 的分數 = 所有 `isFreeSpot`（含 S6 的 `siteBlocked`）開局點中 `setupSpotScore(turn, v, h)` 的最大值。選分數高的那格，也就是讓自己首選開局點不受影響的那格；同分取 hex 較小者。easy 用 topK。
- **海盜**：要有通到部落的通路才能移動海盜（`pirateTargets` 已依此給空清單）。
  - raid 分數把布匹計入：偷 1 枚布匹值 0.5 VP，能湊成自己一對或拆掉對手一對時值 1 VP；有布匹、0 張手牌的對手也算可偷。現行 `stealableHand`（`packages/bots/src/modules/seafarers/bandit.ts:143-152`）只看 `handSize`。
    - 實作註記（SB5，2026-12-01；依獨立顧問建議，未經使用者確認）：上面的布匹價值只在 §4.3 的偷牌真的會偷那枚布匹時計入（湊成自己的一對、拆掉領先者的一對、或候選人都沒有手牌），否則該對手只算手牌。所以有候選人持手牌、而且自己的布匹是雙數時，拆非領先者的一對（上面的 1 VP）與單枚布匹的 0.5 VP 都不計入。理由與量測見工作紀錄 SB5。
  - easy 也移海盜（SB-D3）。
- **偷牌**：選擇見 §4.3，由 SF 模組的 `answerPending` 實作（N5）。`hints.modules.seafarers.clothVictims` 非空、而且偷布匹比 base 的 `stealVictim` 更有價值時回 `cloth.steal { victim }`，否則回 `undefined` 交還 base。
- **封閉的通路**：規則不讓通往部落的船移動（`shipMoveBlocked`），`movableShips` 也不會列出它們，bot 不必另外處理。
- **布匹耗盡的終局**：第一版不刻意去耗盡部落來提早結束，只把布匹當分數估值。之後要加，另開 follow-up。
- 沒有最長道路（§4.3 的 `awards`）。
- Q2 指標：有 `cloth.trade` 的局數比例，以及每局 `cloth.trade` 的平均次數；兩者都只計 `gained > 0` 的事件。
- 實作註記（v0.4.8，2026-12-04，#269）：`bandit.ts` 新增納入己方 `clothTribePlans`（`routeValue`）與對手 `openTribeRoutes`／`disruptedTribeEdges`（`ReadonlySet<number>`，若對手有等長繞開路徑則不計入，並於 `FRONT_CAP` 前與 `frontier` 合併）；`actions.ts` 的 `islandShipMoves`（`standard`）改以 `tribeMovePlans(turn)`（內部呼叫 `clothTribePlans(..., Infinity)` 且採 `stock + 1`）保護全部活躍未完成部落航線。

### 5.6 S7 海盜巢穴

這是最大的一塊。贏的條件是「收復自己的堡壘，而且 10 分」，所以這套策略 easy 和 standard 都必須有。

- **船線**：讀 `hints.modules.seafarers.pirateLine`。
  - 欄位：`next`、`target`、`end`、`edges`、`stuck`、`backtrack`、`backtrackBlocked`、`warshipTarget`、`lineWarships`、`attackOnEnd`。
  - hints 沒有距離表，`legalShips` 也混有自由沿岸邊（`packages/rules/src/modules/seafarers/pirateIslands.ts` 的 `lineShip` 會回 `'free'`）。bot 用投影重算 rules `lineContext`（`pirateIslands.ts:296`）的 BFS：
    - 走空海邊，排除 `isBlockedFor`，不經過自己船線上端點以外的頂點。
    - 目標是 beachhead 時避開堡壘。
  - **船線邊的分類**，比照 rules 的 `lineShip`（`pirateIslands.ts:358`）分四個分支：
    - 一般延伸：`end !== null`，邊的一端是 `end`，另一端的 dist = dist[end] − 1，而且不在自己的船線上。
    - 空線起步：`end === null`（船線一艘都不剩），一端是自己在東島的海岸建築，另一端的 dist 比它少 1。
    - 重開：船線只有 1 艘、而且那艘是沿岸船時，可以從自己任一個東島海岸建築以最短路徑的第一步重新開始（`restart: true`，`pirateIslands.ts:386`）。這一步的 dist 取自以空船線重算的 BFS，新邊遠端的 dist 必須小於目前船線 BFS 中端點的 dist；端點已經不通時任何最短第一步都行。原來那艘變成自由船。
    - 移船後延伸：把移出的邊視為空；移出的是末端船時，先把船線截短再算（`lineContext` 的 `vacated`，`pirateIslands.ts:296`；`recordLineShip`，`:422`）。移船不會觸發重開。落點只從 `movableShips[from].targets` 取（`packages/rules/src/modules/seafarers/index.ts:151`），不從 `legalShips`（`:149`）取。
    - 不碰東島陸地格、又不屬於以上分支的邊，rules 一律拒絕；碰東島的邊不屬於以上分支時是自由沿岸船。
    - `next === 'done'`（已到堡壘）時，碰東島的邊一律自由，其他邊一律拒絕。
  - SB7a 加 parity 測試，在 fuzz 狀態下逐分支比對：放置比 `lineShip(state, p, edge)` 的 `kind` 與 `restart`；移船比 `lineShip(state, p, to, { moving: from })`，`to` 取自 `movableShips[from].targets`。四個分支各至少一個確定出現的固定盤面案例。rules 沒有匯出 `lineShip`，測試直接 import 原始檔；N3 不變。
  - 新增 `seafarers.line` 計畫：從 `end`（或空線時從東島海岸建築）沿上述分支的邊前進。移船也能延伸船線。
  - 先到 beachhead；到了之後在 beachhead 蓋村落，直接讀 `legalSettlements`。付得起時 base 的立即建造也會選它（§4.2），所以不另做點值判斷。`siteBlocked` 連 beachhead 一起擋掉，所以其他計畫不會以它為目標；10 分至少需要 6 個建築點。
  - **一般計畫在 S7 的處理**：
    - `seafarers.islandSettlement` 在 S7 不產生：東島用道路就到得了，其他島由 `siteBlocked` 擋掉。它的付費造船分支（`packages/bots/src/modules/seafarers/plan.ts:266`）因此不會在 S7 送船。
    - `shipMoves`（`packages/bots/src/modules/seafarers/actions.ts:105`）在 S7 不依島嶼計畫移船。
    - `seafarersFreeRouteCandidates`（`actions.ts:126`）在 S7 不用 `approachDistances` 的接近分數。
  - **共用的分類與船存量**：付費（`seafarers.line` 的 `planStep`）、免費（`freeRouteCandidates`）、移船（延伸與 backtrack）三個入口都經同一個船線分類函式，再套同一個存量限制。船的存量是 15（`packages/rules/src/profiles.ts:313`）。自由沿岸邊只在船的存量 > 船線剩餘長度 + 2 時才列出。
  - `stuck && backtrack` 時送 `ship.move { from: 末端 }`，落點優先挑會成為嚴格延伸的邊。
    - 例外（SB7a，依審查發現，未經使用者確認）：`next === 'fortress'` 而且 `end` 是自己的 beachhead 路口時不退回。退掉末端船之後目標變回 beachhead，bot 下一步就把它造回去，來回耗船，beachhead 的村落也可能因此拿不到。蓋村落前後都一樣；下面 `attached` 的解圍照舊。
  - `backtrackBlocked` 非 null 時依原因處理（`packages/rules/src/modules/seafarers/index.ts:196-203`）：
    - 時機限制（`phase`、`moved`、`builtThisTurn`）：等下一個行動視窗；`moved` 要等下一回合。
    - `pirate`：海盜每次擲骰後沿航道移動，等下一回合。
    - `attached`（端點接著自己的自由船，`lineBacktrackMovable`，`packages/rules/src/modules/seafarers/pirateIslands.ts:446`）：盤面障礙，換回合不會消失。從 `movableShips` 找出碰到端點 `end` 的自己的自由船，移到它 `targets` 中不碰 `end` 的邊，解除後才能退回。hints 只在 `!view.moved` 時給 `movableShips`，所以解圍與退回落在不同回合。解圍後那條邊空出來，船線可能不再 stuck，下一回合改成直接延伸。沒有這樣的船、或它沒有不碰 `end` 的落點時，不送船線步驟，交給其他計畫。
    - `noTarget`：沒有合法落點，等盤面改變；不送船線步驟，交給其他計畫。
- **堡壘**：未收復的堡壘不產出、不能升級，金礦也一樣（`packages/rules/src/modules/seafarers/gold.ts:32-41`）。只靠 `hexYield` 不夠：
  - 金礦不經 `hexYield`，由 `goldPipsAt`（`packages/bots/src/economy.ts:130`）另外計價。固定盤面的堡壘頂點 4、112 都鄰接金礦。
  - base 的城市計畫只在自己無 pending 的行動階段才以 `legalCities` 過濾（`economy.ts:377-383`），其他時候會挑到堡壘。
  - 所以 SB7a 新增 N8 的 `vertexLocked` 鉤子：S7 對 lairs > 0 的堡壘頂點回 true。`vertexYield` 回空產能、`goldPipsAt` 回 0、城市計畫在所有階段都略過這個頂點。收復（lairs = 0）後照常估值。
- **戰船**：騎士牌只能改裝戰船。
  - 送 `dev.playKnight { hex: null }`，條件與送出位置見 §4.3。沒有可改的船就不打，否則會被拒絕。
  - 牌堆：3 人局移除分數牌（20 張，其中 14 張騎士），4 人局分數牌換成騎士（25 張，其中 19 張騎士）。bot 看到的就是騎士牌。
  - SF 的 `scoreExtras` 在 S7 新增 `seafarers.warship` 計畫：成本 = devCard，value 依可改裝的船數與距 `W_eff` 的差距估計；`planStep` 在 `devDeckSize > 0` 時回 `build.devCard`。base 的 `build.devCard` 不經 `rescore`，所以不壓低 base 那條。
- **進攻時機**：船線接上堡壘之後，每次行動階段結束都會自動進攻（`attackOnEnd`）。
  - 用 1 顆骰：戰船數 > 骰值就贏，拿掉 1 枚巢穴標記；平手失去 1 艘船；輸了失去 2 艘船。失利從末端移除船，戰船從起點端改裝。
  - 有 w 艘戰船時，一次進攻贏的機率是 `max(0, min(w − 1, 6)) / 6`；1 ≤ w ≤ 6 時平手機率 1/6；w ≥ 7 必勝。每座堡壘要贏 3 次。
  - 門檻：`W_eff = max(2, min(W, lineWarships + 手上可打的騎士 + 牌堆可能剩下的騎士))`。
    - `W`：standard 用 `W_STD`（初值 4），easy 用 `W_EASY`（初值 3）。
    - 牌堆可能剩下的騎士 = 配件表騎士數（3 人 14／4 人 19）− 所有人公開的 `playedKnights` − 自己手上的騎士，下限 0，上限 `devDeckSize`。
  - `lineWarships ≥ W_eff` 才接上堡壘；`lineWarships < 2` 時不接上，改為優先買發展牌。
  - `W_eff` 適用於所有會讓船線接上堡壘的放置：付費 `build.ship`、Road Building 的免費船（`freeRouteCandidates`）、`ship.move`。未達門檻時，SF 模組的 `actions`、`freeRouteCandidates` 與 `seafarers.line` 的 `planStep` 都不列出那條邊：只壓低分數不夠，因為 `turn.pick` 在全部候選都是 0 或負分時仍會挑最高的那個，`rescore` 也不能排除候選（R-SC9）。非放不可、又沒有其他候選時交給保底；保底不受門檻限制（`packages/bots/src/modules/seafarers/duty.ts:41` 送 `legalShips[0]`；I9 只求合法）。
  - 未達門檻時 `scoreExtras` 也不讓 `seafarers.line` 卡在主要計畫：`next === 'fortress'` 且 `lineWarships < W_eff` 時，船線已停在接上前一格（`dist[end] === 1`）就不產出 `seafarers.line`；`dist[end] ≥ 2` 時 `ships` 只規劃到接上前一格。否則 `planStep` 回 null 之後，`buildDecision` 會為它做 `primaryBankTrade`，並以 `reserve = SHIP_COST` 擋掉同樣要 wool 的 `seafarers.warship` 與 `build.devCard`（`packages/bots/src/heuristic.ts:411-428`）。`planStep` 的省略保留作為防禦。
  - 打輸丟船以後，船線會變短，計畫會自然重新延伸。
  - 規則把 `attackOnEnd` 綁在結束回合上，bot 不能在接上之後避開進攻；它能控制的只有什麼時候接上去。
- **海盜的攻擊**：海盜每次擲骰後沿航道前進，停在相鄰的海格就會攻擊。戰船也是防禦，所以戰船的估值要包含「減少被攻擊時棄牌」。
- **7**：沒有強盜，改走 `seven.steal`（§4.3）。
- **沒有最長道路和最大軍隊**（§4.3 的獎項）。
- **測試時間**：S7 的 hint 每次呼叫 3–6 ms。每個種子、每個人數各一個 `it`，timeout 取實測最大值的 2 倍以上。
- Q1 的步數上限暫訂 8,000、看門狗 N 暫訂 80（§7.1），在切片中依實測定稿。
- Q2 指標：`fortress.attacked` 中 `warships ≥ 3` 的比例（SB-D10）；`fortress.attacked` 的平均次數只報告。完賽必然代表有人收復，這由 Q1 把關。
- 實作註記（SB7b，2026-12-01；未經使用者確認，細節見 work record 的 SB7b 節）：
  - `W_eff` 的手牌騎士含本回合剛買、下回合才能打的（牌堆那一項已經扣掉它們，不算進手牌就兩邊都漏掉）。
  - `seafarers.warship` 只在堡壘未收復、牌堆非空、手上騎士不到門檻、而且有可改裝的船時產生。船線停在接上前一格時價值 2（同 `seafarers.line`）；否則是 `2 × 補得上的戰船數 / W_eff / (1 + 停下來之前還要造的船數)`。
  - `phase` 直接送做了就獲勝的一步：收復後的城市或聚落；只剩 1 枚 lair、船線戰船 ≥ 7、收復的 1 分就夠時送 `turn.end`。只是「有機會贏」的接上堡壘不例外，仍受門檻限制。
  - 實作註記（v0.4.8，2026-12-04，#265）：`pirateIslands.ts` 新增 `warshipDefenseValue`（依全部持有戰船 `ownedWarships + outlook.handKnights`、航道沿岸建築暴露率、`1 + cities`、`handSize(base.hand)`、`knightProb` 與 `winReduction` 計入巡弋海盜減損）與 `linePlanScore`（於 `convertible === 0 || handKnights >= convertible` 時讓 `seafarers.line` 優先於 `devCard`，避免弱經濟座位先抽乾騎士牌堆）；60 局 4p `survey.mjs` 實測 `fortress.attacked (warships >= 3)` 達 `678/682`（`99.4%`），並於 `packages/bots/test/sf-pirate-islands-gaps.test.ts` 補齊 `backtrackBlocked: 'noTarget'`／`'phase'` 及門檻下退回接堡壘的固定盤面測試。

### 5.7 S8 卡坦奇觀

- **資料來源**：合法性只看 hints 的 `{ claimable, buildable }`，而且只在行動視窗內有值（`packages/rules/src/modules/seafarers/index.ts:219-225`）。估值讀 `WONDERS`（已從 `@katan/rules` 匯出）與投影的 `markers`、`owned`、`levels`。ETA 用 `etaRounds(economy.hand, scaleCost(cost, 4 − level), economy.yield, economy.rates, view.players.length, economy.kinds)`（`packages/bots/src/economy.ts:237`）。
- **費用衝突**：`heuristic.ts` 私有的 `hurts(economy, primary, spend)`（`packages/bots/src/heuristic.ts:374`）移到 `packages/bots/src/economy.ts` 匯出，`heuristic.ts` 改用它，行為不變。SF 模組以 `hurts(turn.economy, nextLevel, spend)` 判斷，`nextLevel` 是牌上一層的 5 張資源，`spend` 是候選指令的花費。
- **認領**：`wonders.claimable` 非空時，由 SF 的 `phase` 直接送 `wonder.choose`，不進 `buildDecision` 的 `turn.pick`（`packages/bots/src/heuristic.ts:405-407`），所以不會被一般建造搶先。沒有可認領的牌、也沒有下述的建造時，`phase` 回 `undefined`，照常走 base。
  - 預設同一視窗認領 ETA 最小的那座。easy 只在 `claimable` 的牌之間用 `topK = 3`，一律立即認領。
  - 不跨視窗等待：策略沒有跨呼叫的狀態（`TurnContext`，`packages/bots/src/modules/types.ts:42`），「等過幾輪」無法從投影重建。
  - 唯一的例外在同一視窗內：唯一可選那座的 ETA 超過最佳未達成牌 ETA 的 2 倍，而且那張牌的條件能由本視窗一次合法、付得起的建造達成（例如在標記點蓋村落）時，`phase` 先送那次建造（指令取自 hints 的合法清單），同一 `windowId` 的下一次決策再依重新計算的 `claimable` 認領。hints 每次決策都重算（`packages/rules/src/modules/seafarers/index.ts:219-225`），所以這個判斷只讀當下的投影。自己有開著的報價時不用這個例外：`phase` 在 `actionDecision` 處理自己的報價之前執行（`packages/bots/src/heuristic.ts:265`），先建造會動到報價要付的牌。其他情況一律立即認領。easy 不用這個例外。
  - 可認領的條件由規則判定，bot 只讀 `claimable`，不寫死牌面資料。
- **規劃條件**：還沒有任何奇觀可認領時，新增 `seafarers.wonderSite` 計畫，朝最容易達成的條件前進。
  - 只考慮沒有人持有的牌；自己已持有奇觀就不產生。
  - 已被占、或因距離規則不能蓋的標記不當作目標（大橋的兩個標記相鄰，占一個另一個也不能蓋）。
  - 各牌的條件：
    - 大橋（`greatBridge`）、長城（`greatWall`）：在標記的交叉點蓋村落。
    - 大劇院（`grandTheater`）：第 2 座城市。
    - 大城堡（`grandCastle`）：1 座城市，而且 6 分以上。分數用 `me.ownScore ?? me.publicScore`，因為規則端含隱藏分。
    - 巨像（`grandMonument`）：至少 1 座港口交叉點上的「城市」，加上自己的最長貿易路線 ≥ 5（道路與船都算，讀 `longestRoadLength`）。規劃時要把港口上的村落升級成城市。
  - 這是避免「沒人能認領、永遠不結束」的關鍵（§1 的硬約束，§10 的 R2）。
- **蓋層**：
  - `seafarers.wonderLevel` 計畫只要 `owned[self] !== null && levels[self] < 4` 就存在，`buildable` 只決定這次能不能送出。成本是牌上的 5 張資源；value 在致勝那一層 = 10（與 T&B 的 `WIN_VALUE` 同階），其他第 n 層 = 0.5 + 0.25·n；設 `immediate: true`。數值在 SB6 用 Q3 校準。
  - base 的立即建造會先挑付得起的 city／settlement（`packages/bots/src/heuristic.ts:387-409`），計畫到後面才輪到，而且奇觀與城市的費用重疊。所以非致勝的 `wonder.build` 由 SF 的 `actions` 提供候選，用勝利分當量和立即建造一起比較；`wonder.choose` 由 `phase` 送出（見「認領」）。
  - 必勝的 `wonder.build`（第 4 層，或分數 ≥ 目標分時蓋這層就嚴格領先）由 SF 的 `phase` 直接送出，不經 topK。
  - 保留奇觀資源不能只靠 `rescore`：`buildDecision` 對非空的候選清單一律 `turn.pick`，全部負分時仍會挑最高的那個（`packages/bots/src/heuristic.ts:404-407`），所以唯一付得起的 city／settlement 照樣會吃掉存下來的資源。SB6 新增 N7 的 `keepCandidate` 鉤子：自己持有未完成的奇觀、而且下一層的 ETA 在保留門檻內時，SF 模組對花費會讓 `hurts(turn.economy, nextLevel, spend)` 成立的指令回 false。涵蓋 `build.city`、`build.settlement`、`build.devCard`、`build.road`（`spend` 取 `COSTS` 的對應成本），以及 `trade.bank`（`spend = { [give]: rate }`）。
    - 只濾立即建造的候選不夠：濾空之後 `buildDecision` 直接執行主要計畫的 `planStep`（`packages/bots/src/heuristic.ts:411-416`），城市仍是主要計畫時同一個指令會從這裡送出。所以 N7 也套用在主要計畫與其他計畫的步驟上（§6 的 N7）。
    - 被略過的計畫不做銀行交易，由下一個計畫遞補；全部略過後照常走發展牌與道路，最後由 `endWindow`／保底結束回合。
    - `buildDecision` 回 null 之後，`actionDecision` 的 `proposeOffer`（`packages/bots/src/heuristic.ts:297`）與 `handRelief`（`:546-551`）也讀主要計畫。兩者改用同一個遞補後的主要計畫；`handRelief` 送出的 `build.devCard`、`build.road`、`trade.bank` 也經 `keepCandidate` 過濾。否則奇觀存牌時手牌常超過 7，`handRelief` 會直接買發展牌或鋪路，吃掉剛保留下來的資源。
- **endgame**：`winCause` 取代了目標分路線（`packages/rules/src/engine.ts:612-616`），base 只看分數的判斷要在 S8 修正：
  - 自己層數已嚴格領先時，任何讓分數到達 10 的建造都算勝利。
  - 分數 ≥ 10 但沒有嚴格領先時，city 與 settlement 不算勝利。
  - 防守（威脅者：對手在第 3 層，或對手 ≥ 8 分且層數 ≥ 自己）：
    - 強盜：由 SF 既有的 `banditCandidates`（`packages/bots/src/modules/seafarers/bandit.ts`）在 S8 回傳威脅者的陸地格，分數是完整分數：`robberCandidates(turn)` 的原分數加上威脅加分。`banditChoice` 把 base 與模組的候選直接串接，不相加、不去重，也不經 `rescore`（`packages/bots/src/base/robber.ts:105-118`），所以只回差值會變成低分的重複項。
    - 只在 standard 執行：S8 保留 `packages/bots/src/modules/seafarers/bandit.ts:210` 的 easy 守門（SB5 只在 S6 解除它）。standard 的 `topK = 1` 取最高分，同一格的重複項不影響結果；easy 不產生重複項，不會在 topK 3 多佔名額。
    - 交易：base 的 `acceptMargin` 已經拒絕分數 ≥ 目標分 − 2 的提案者（`packages/bots/src/trade.ts:152`，S8 即 ≥ 8 分），不另做。「只在第 3 層、分數未到 8」的威脅者，第一版不拒絕交易：`BotTradeHooks` 只估 goods，看不到報價與對手，要做就得新增知道對手的交易鉤子，留給 SB6 依 Q3 決定是否另開 follow-up。
- **小島獎勵**：1 分，`skip: 'main'`（§4.2）。
- 沒有海盜：`pirateTargets` 是空的。
- Q2 指標：每局 `wonder.built` 的平均次數；easy 和 standard 座位各自至少認領過一次（整個 profile 合計）。
- 實作註記（SB6，2026-12-01；未經使用者確認，細節見 work record 的 SB6 節）：
  - 保留門檻是下一層 ETA ≤ 4 輪。N7 除了上列指令另外涵蓋 `build.ship`；當場致勝的指令一律放行，銀行交易只在它通往一個獲勝的建造時放行。
  - `phase` 的致勝步除了 `wonder.build`，也包含層數領先時達到目標分的城市、村落、道路、船與移船；Road Building 的單一致勝免費路線由 `answerPending` 回答。
  - `wonderSite` 的值 =（下一步建築本身的價值 + 1）× 0.9^道路數，依分數保留 3 個；標記只沿道路找（≤ 3 條）。威脅加分 = 3 × 威脅者在該格的產能點數（城市加倍）。
  - 蓋層計畫 `seafarers.wonderLevel` 的 ETA 與保留門檻都只算下一層的費用（`scaleCost(cost, 1)`）。本節「資料來源」的 `4 − level` 只用於認領（含認領例外）比較各牌的完成 ETA；認領時層數是 0，也就是四層。
  - 實作註記（v0.4.8，2026-12-04，#267、#269）：新增 `BotTradeHooks.allowTrade`（`types.ts`，接進 `wonderAllowTrade`，在對手奇觀層數 `>= 3` 時拒絕交易，即使分數未達 8）；將 `wonderKeepCandidate` 擴充至國內交易（`trade.offer`、`trade.respond`、`trade.settle`）；`wondersPhase` 與 `wondersAnswerPending` 支援多步致勝收官（1 次銀行交易 `winningBankTrade`、`winningYearOfPlenty` + `pending.takeResource`、`winningRoadBuilding` + `freeRoads` 兩步內經 `winningRouteFirstStep` 奪線或解鎖建造）；並新增 `isWonderProtectedEdge` 接進 `standard` 的 `islandShipMoves`（`actions.ts`，於自己未持奇觀且 `grandMonument` 無人持有時保護所需的 5 段路線），另新增 `packages/bots/test/trade-hooks.test.ts`。

### 5.8 S9 新世界

- **輪流放港口**：在 setup 的 `harbor` 階段，每次放下抽到的港口（投影的 `modules.seafarers.world`）。依 `setup.stage === 'harbor'` 分派（§4.3）。
  - 這時還沒有任何村落，所以 standard 選「相鄰兩個交叉點點值最高、而且 2:1 港口種類和附近的產出相符」的邊，easy 用 `topK`。
  - 港口是共用的，bot 不刻意把好港口留給自己，第一版只看盤面價值，也不讀港口池的組成。
- **起始村落**：可放一座或兩座島（home islands）。和 S2 一樣走 SF 的 `seafarersSetupScore`：SB2 的 `seafarersSetup` 只把 `harbor` 階段分派給 S9 策略，`building` 階段照舊（`packages/bots/src/modules/seafarers/setup.ts:164-170`）。第 1 輪 = base；第 2 輪加 `islandSetupBonus` 的登島價值（home 未投影，不含 VP，§4.2），兩座都不產 wool 時扣 `SHIP_WOOL_PENALTY`。
- **獎勵**：非 home 的島每座 1 分（`skip: 'home'`，§4.2）。設置結束前 home 還沒投影，視為沒有獎勵島。
- **重抽版圖**：bot 不投票（§1）；第一個港口的延遲見 SB-D9。
- 不少種子是單一陸塊，根本拿不到獎勵（`packages/rules/src/seafarers-new-world-boards.ts` 的 `islandsOf`）。3、4 人結果相同：種子 1 `{1:23}`、2 `{1:22, 2:1}`、3 `{1:18, 2:5}`、4 `{1:2, 2:18, 3:3}`、5 `{1:23}`。
- Q2 指標：
  - 獎勵：分母只算「盤面上至少有一座島不在某位玩家 home 裡」的局，看其中有人拿到 `island.bonus` 的比例。
  - 港口：策略放下的 `world.harbor` 比例，用 §7.1 的鉤子包裝計數。`idleFallbacks = 0` 證明不了這件事。

## 6. 對平台與 rules 的需求

| # | 需求 | 擁有者 | 狀態 |
|---|---|---|---|
| N1 | 只從 `@katan/rules` 匯出 `bonusIslands`（純函式，`packages/rules/src/modules/seafarers/islands.ts:41`）。rules 的 `islandsAt` 吃 `GameState`，bot 呼叫不了，島的判定沿用 bot 的 `packages/bots/src/sea.ts` `islandsAt(model, v)`。`IslandBonusRule` 與 `MAIN_ISLAND` 已經匯出 | SB0b，只改 `packages/rules/src/index.ts`；parity 測試在 SB0c | 已完成（SB0b，#248） |
| N2 | 匯出 `FOG_FRAME`、`PIRATE_GIFT_FRAME`、`SEVEN_STEAL_FRAME`、`HARBOR_FRAME as SF_HARBOR_FRAME`，以及 4 個指令常數 `CLOTH_ROBBER_COMMAND`、`WORLD_HARBOR_COMMAND`、`PIRATE_GIFT_COMMAND`、`SEVEN_STEAL_COMMAND`。其餘沿用 `GOLD_FRAME` 不加前綴的慣例。SF 的 `HARBOR_FRAME`（`packages/rules/src/modules/seafarers/tribe.ts:24`）和 C&K 的同名，後者已匯出成 `CK_HARBOR_FRAME`。`fog.choose`、`harbor.place`、`cloth.steal`、`wonder.choose`、`wonder.build` 在規則端是字面字串，沒有常數，bot 也寫字面字串（與 `gold.choose` 相同），由 I9 保證被接受。`seafarers.pirateResume` 由引擎自動續接（`responders: []`），bot 不必處理 | SB0b，只改 `index.ts` | 已完成（SB0b，#248） |
| N3 | 不新增 hints。§4.3 用到的欄位都已存在 | — | 已確認（`seafarersHints`） |
| N4 | 規則缺陷 | 另開 rules PR，遵守 `sf-2025.3` 的版本紀律 | 基線未發現 |
| N5 | `BotModule` 新增 `answerPending?(turn, pending)`，型別是非模組的 pending（`BasePending`）。`heuristic.ts` 在 `basePendingDecision` 之前用 `firstAnswer` 問模組：`undefined` 表示沒意見、照舊走 base，null 再退回保底。細節見表下 | SB0b，改 `packages/bots/src/modules/types.ts`、`heuristic.ts`、`base/duty.ts` | 已完成（SB0b，#248） |
| N6 | 從 `@katan/rules` 匯出 `FOG_TILES`、`fogIslandsMap`（或 `FOG_ISLANDS_SOURCE`），來源是 `packages/rules/src/seafarers-fog-islands-boards.ts` | SB3，只改 `index.ts` | 已完成（SB3，#253） |
| N7 | `BotModule` 新增 `keepCandidate?(turn, command): boolean`，套用在 `buildDecision` 與 `handRelief` 會送出的每個指令。(a) 立即建造：在 `rescore` 之後、`turn.pick` 之前，丟掉任一模組回 false 的候選。(b) 主要計畫：它的 `planStep` 結果，或它的目標指令（city／settlement 計畫的 `build.city`／`build.settlement { vertex }`）被回 false 時，本次決策略過這個計畫，不送步驟、不做 `primaryBankTrade`，由下一個計畫遞補為主要計畫（`reserve` 也跟著換）。(c) 其他計畫的 `planStep` 結果套同一個過濾。(d) `actionDecision` 的 `proposeOffer`（`packages/bots/src/heuristic.ts:297`）與 `handRelief`（`:546-551`）改用 (b) 遞補後的主要計畫；`handRelief` 送出的 `build.devCard`、`build.road`、`trade.bank` 也套同一個過濾。這是策略上的保留，不是合法性（合法性仍只看 hints，P2），所以不違反 R-SC9。沒有模組提供時完全不呼叫，主要計畫就是 `economy.plans[0]`，候選、計畫、順序與亂數消耗不變（golden 0 差異） | SB6，改 `modules/types.ts`；`heuristic.ts` 的 `buildDecision`（`packages/bots/src/heuristic.ts:381`）、`actionDecision` 的開價與 `handRelief`；`hurts` 從 `heuristic.ts` 移到 `economy.ts` 匯出 | 已完成（SB6，#257） |
| N8 | `BotEconomyHooks` 新增 `vertexLocked?(model, vertex): boolean`，組合進 `BoardModel`（任一模組為 true 就算）。`vertexYield` 對 locked 頂點回空產能，`goldPipsAt` 回 0，`economy.ts` 的城市計畫在所有階段略過它。沒有模組提供時不呼叫，估值不變（golden 0 差異） | SB7a，改 `modules/types.ts`、`board.ts`、`economy.ts` | 已完成（SB7a，#258） |
| N9 | 從 `@katan/rules` 匯出 `canRegenerate`（`packages/rules/src/modules/seafarers/world.ts:110`），供 server 的 `BotDriver.evaluate` 算 S9 第一個港口的旗標（SB-D9） | SB2，只改 `packages/rules/src/index.ts` | 已完成（SB2，#251） |

N5 的細節：
- `BasePending` 移到 `packages/bots/src/modules/types.ts` 匯出。沒有模組實作時行為不變。
- 模組自行檢查 actor；SF 只在 S6 且 `clothVictims` 非空時作答。
- `naiveModule` 不保留這個鉤子（`naivePolicy` 走 `naiveModule`）。
- `base/duty.ts` 的 steal 與 `stealVictim` 都先濾掉 `handSize = 0` 的候選。base 的 `stealCandidates` 本來就要求 `totalCards > 0`（`packages/rules/src/engine.ts:1535`），SFCK 的候選由 SF 的海盜產生，所以其他 profile 逐指令不變。

## 7. 測試與驗收（SB-D4：放寬並減少）

本節的門檻、種子數、步數上限與看門狗 N 都是初值，已經使用者確認（2026-11-29）；各切片依 §7.2 的調整規則校準。

### 7.1 Q1 矩陣（發布閘門）

| 家族 | 範圍 | 種子（CI／發布） | 斷言 |
|---|---|---|---|
| 回歸 golden | `sf-golden.test.ts`，範圍見 §4.2 | 1–6（另有保底席局） | SB0a 起每個 PR 0 差異 |
| B-GAME | 每個已開放的 profile × 3、4 人 × 它所有的 setup mode；座位 `mixedLevels` | 1／5（劇本種子函式，見下） | 有勝者，cause 屬於該劇本合法的終局（見下）；0 拒絕；沒有殘留 pending；資源守恆；船與道路 ≤ 15；0 次「策略閒置、但保底有動作」；每視窗每座位 ≤ 40；非行動者只送 `responseCommands` |
| 保底混座 | 每個 profile 一局：3 人、fixed（S9 用 variable）；座位 `[standard, fallback, easy]`。S6 另跑一局 variable。S6 variable 與 S9 各加一局 `[fallback, standard, easy]`（保底坐 seat 0）。S5 另跑一局全保底座位 `[fallback, fallback, fallback]`。一律明確傳 `setupMode`；每一局都傳 `watchdogRolls: null`（同 `packages/bots/test/sf-fallback.test.ts:65`、`packages/bots/test/fallback.test.ts:43`） | 1 | 800 步內 0 拒絕、不卡死，不要求終局；沒有終局時要跑滿 800 步。S5 全保底那局：擲出 7 的保底座位自己送出至少一次 `pending.moveRobber`，而且被接受（見下）。全保底局永遠不得分，SB6 之前的 S8、SB7b 之前的 S7 也不可能終局，所以不靠看門狗判定。不要求出現 `pirateGift` |
| B-POLICY 決定性 | S3（SB3）和 S7（SB7b）各一局（4 人、種子 1） | 1 | 重播兩次，指令序列逐一相同 |
| B-POLICY-SEA | S2、S4、S9 沿用 `packages/bots/test/sf-sea.test.ts` 的比對；S3、S6、S7 寫在各劇本切片的測試檔（S7 在 SB7a） | 1 | S2、S4、S9：`sea.ts` 與 rules 相同。S3、S6、S7：計畫的下一步依指令類型核對：`build.road` ∈ `legalRoads`、`build.ship` ∈ `legalShips`、`ship.move { from, to }` 的 `to` ∈ `movableShips[from].targets`（`sea.ts` 沒有 S7 的船線規則）。S3 的道路與船各一個確定會產生候選的固定盤面案例（道路也會探索，`packages/rules/src/modules/seafarers/index.ts:266`） |
| B-FAIR | S3、S5，4 人 | 2 個種子 | 比照 `sf-fair.test.ts`：> 20 個狀態、> 50 次比較。擾動未公開資訊，加上換手牌、換 rng，決策相同（見下） |
| H-I3 | `packages/bots/test/history-invariance.test.ts` 加 `sf-fog-islands-2025` 案例，另加一個 S3 固定盤面案例（見下） | — | 決策不讀事件歷史，同回合的 `fog.revealed` 也不讀 |
| fuzz | 一個共用的劇本 fuzz 檔：§4.3 每個新 frame 各 20 個與 state 一致的擾動狀態（見下） | — | 不拋錯；回傳的指令被接受，或回 null 而且確實不欠動作 |
| I9 固定盤面 | §4.3 每一列一個案例，各用 fallback、standard、easy 跑一次 | — | `applyCommand` 接受 |

- **合法的 cause**：S2、S3、S4、S5、S9 沒有 cause（視為 `target`）；S6 為無 cause 或 `clothExhausted`；S7 只有 `fortressRecaptured`；S8 為 `wonderComplete` 或 `wonderLead`，絕不能沒有 cause。
- **劇本種子函式**：`seedsFor`（`packages/bots/test/harness.ts:183-186`）只看 ruleModules，劇本 profile 預設會跑 3 個種子。新增劇本 profile 的種子函式，判定條件是 `ruleModules` 含 `seafarers`，而且 `scenario` 不是 null 也不是 `new-shores`（T&B、E&P 的 profile 也有 `scenario`，只看後者會把它們的種子數降到 1）：`BOTS_SEEDS` 未設 → [1]；設成 n → 1..min(n, 5)。`packages/bots/test/matrix.test.ts` 加兩條斷言。
- **策略作答的計數**：`idleFallbacks = 0` 只抓得到 policy 整體回 null 的情況，不能證明某個 frame 或階段由策略作答。heuristic 在內部會退回 `duty()`（`packages/bots/src/heuristic.ts:71,76,82-83`），harness 仍記成 `source: 'policy'`。
  - 測試以 `createBotPolicy(level, { modules: [instrumented SF] })` 包住 `setup`、`answerFrame`、`answerPending`。只有鉤子本身回傳、且與送出指令 JSON 相同的才算策略。
  - 包裝放在新增的 `packages/bots/test/policy-instrument.ts`：SB0a 包 `setup` 與 `answerFrame`，`answerPending` 的包裝隨 N5 放進 SB0b。
  - S9 的 `world.harbor`、S5 的 `harbor.place`、S3 的 `fog.choose` 都用這套計數。
- **B-FAIR 的擾動**：
  - S3：改寫 `fog.tiles` 的計數、輪轉 `fog.discs`；`packages/bots/test/modules/seafarers.ts` 的 `hideDifferently` 改成實際擾動。
  - S5：kit 把 `tribe.gifts[kind=devcard].card`，以及已被拿到對手 `newDevCards` 的禮物牌，都與 `devDeck` 互換。
  - 必取樣的狀態依 profile 定義。現行 `ensureRequiredFairStates`（`packages/bots/test/sf-fair.test.ts:65`）缺 gold 就注入，`:167-174` 對每個 profile 都要求海盜在海上，兩者都只適用 New Shores：
    - New Shores 兩列：維持現行四項（gold、可移動海盜的 moveRobber、含船的 freeRoads、海盜在海上）。
    - S3：pending fog。開局海盜在框上（`pirate: null`），不要求海盜在海上。
    - S5：不注入 gold（金礦都沒有圓片，`packages/rules/src/seafarers-scenario-boards.ts:217`、`:230`，不會開 gold frame）。moveRobber、freeRoads 與海盜在海上三項照現行（開局海盜在海上，`:242`）。pending harbor、邊上還有發展牌禮物、對手剛拿到禮物牌（在 `newDevCards`）三種狀態，各自斷言至少一次 `hideDifferently` 回 `changed` 而且完成比較。
  - B-FAIR 只證明投影沒有洩漏。SB-D6 的剩餘組成推算另加單元測試（SB3）。
  - S9 不在 B-FAIR：第一版策略不讀港口池的組成，池子在抽的當下才用 rng，沒有隱藏順序可擾動。
- **S5 保底處理 7**：保底直接取 fold 的第一項（`packages/bots/src/base/duty.ts:22-25`），而 7 的移動義務交給當前行動者（`packages/rules/src/engine.ts:1178-1183`）。混座局裡由 standard 或 easy 擲出的 7 量不到保底。全保底座位那局的每個 7 都由保底座位處理，而且不受策略切片影響，種子不必隨切片重選。斷言讀 harness 的 `StepInfo`：至少一步的 `command.type === 'pending.moveRobber'`，`actor` 是 `before` 的當前行動者，而且整局 0 拒絕。
- **H-I3 的 S3 固定盤面**：整局的截斷比對保留自最後一次 `turn.started` 起的事件（`packages/bots/test/history-invariance.test.ts:17`、`:31`），兩次決策會看到同一筆當回合的 `fog.revealed`，抓不到「讀同回合迷霧事件」。另做一個固定盤面：
  - 兩個 view 的投影相同，events 都保留同回合的 `trade.bank`（`bankTradesThisTurn` 合法地讀它，`packages/bots/src/trade.ts:226`）。
  - 一個保留同回合的 `fog.revealed`，另一個移除它，或換成另一種地形。
  - 斷言剩餘組成的推算結果與 `decide` 的指令都相同。
- **fuzz 的一致性**：劇本 fuzz 用自己的 perturb，不用 `packages/bots/test/modules/seafarers.ts` 既有的（它會亂放海盜、佈置 moveRobber）。
  - fog 的 `data.hexes` ⊆ 剩餘空格，且長度 ≥ 2。
  - harbor 的作答者 held ≥ 1 且有合法邊。
  - pirateGift 注入 `pirateIslands.warships ≥ 2`。
  - S7、S8 不佈置 moveRobber，也不把海盜移出航道。
- **I9 的案例與歸屬**：SB0b 的 I9 只驗保底；standard 和 easy 的案例由該劇本的切片補（切片計畫逐一列出）。必有的案例：
  - S5：保底 fold 的第一項是有圓片的格。
  - S6：強盜的最佳候選是小島時不選它；唯一的偷牌候選人有布匹、0 張手牌，fallback、easy、standard 都必須被接受；`answerPending` 回 `cloth.steal` 和回 `undefined` 兩條路。
  - S7：standard、easy 各一案，`playedKnights = 2`、手上有騎士、有可改的船 → 送出 `hex: null` 且被 `applyCommand` 接受；沒有可改的船 → 不送騎士。`lineWarships < W_eff` 而且有一條邊會讓船線接上堡壘時，分兩個盤面，都斷言那條邊不在候選清單內（不是只看分數）：
    - `pending.kind === 'freeRoads'`（築路卡的第二艘船）：測 `freeRouteCandidates`。freeRoads 期間 `movableShips` 恆為空（`packages/rules/src/modules/seafarers/index.ts:127`、`:135`），這個盤面不測 `actions`。
    - 沒有 pending 的行動階段，`movableShips` 確實有一艘船的 `targets` 含那條邊：測 `actions`、`seafarers.line` 的 `scoreExtras`（停在接上前一格時不產出）與 `planStep`。
  - S7：`seven.steal` 清單為空時送 `victim: null`。船線的一般延伸、空線起步、重開、移船後延伸各一案（SB7a）。`backtrackBlocked === 'attached'` 的固定盤面：先從 `movableShips` 移走接在端點上的自由船；推進到下一回合後，仍 stuck 時退回末端船，不再 stuck 時直接延伸，兩者都被接受（SB7a）。未收復的堡壘頂點 4（鄰接金礦）：`goldPipsAt` 為 0、城市計畫在別人的回合也不選它；收復後兩者恢復（SB7a）。
  - S6：`cloth.robber` 在非同分的盤面上，兩個候選格的分數不同，standard 選分數高的那格（SB5）。
  - S8 的 N7 分三案：
    - 付得起的 city 是主要計畫、而且會吃掉下一層資源；盤面上沒有其他立即候選（沒有 `claimable`、`buildable` 為 false、沒有其他付得起的建造）。完整的 `decide` 不送那個 `build.city`：立即建造濾掉之後，計畫路徑也不送。
    - city 缺牌，而且沒有 `keepCandidate` 時 `decide` 確實會為它送 `trade.bank`（同一盤面先拿掉模組的 `keepCandidate` 斷言這點）。有 `keepCandidate` 時 bot 略過這個計畫，不送那筆交易。
    - 手牌 > 7、`buildDecision` 回 null，而且 `handRelief` 的 `build.devCard` 會吃掉下一層資源：拿掉 `keepCandidate` 時 `decide` 會送它（先斷言這點），有 `keepCandidate` 時不送。
  - S8 的認領，同一盤面分難度斷言：更好的牌 1 輪內可達、但本視窗達不成時，兩種難度都當下送 `wonder.choose`。本視窗達得成時，easy 當下送 `wonder.choose`（只在 `claimable` 之間挑）；standard 先送那次建造，`applyCommand` 之後在同一 `windowId` 送 `wonder.choose`（§5.7）。
  - S9：送出的是 `world.harbor`；獎勵案例用種子 3 或 4（種子 1 是單一陸塊）。起始村落直接測 `setup` 鉤子：種子 3 或 4、第 2 輪、`seafarersSetupScore` 與 `setupSpotScore` 首選不同的盤面，`seafarersSetup` 送出 `seafarersSetupScore` 的首選（SB2）。
  - S3：翻開的陸地旁會產生島嶼計畫（SB0c）。S5、S6：小島點不產生計畫（SB4、SB5）。
- **步數與看門狗**：步數上限預設 5,000，S7、S8 暫訂 8,000。看門狗 N 預設 60，S7、S8 暫訂 80。
  - harness 的看門狗只看分數創新高（`packages/bots/test/harness.ts:272-290,612-615`）。S8 的奇觀層數、S7 移除巢穴標記都不加分，會被誤判成停滯。
  - SB6／SB7b 量測「最長無創新高的擲骰段」。接近 N 時，`ModuleTestKit` 新增可選的 `progress?(state): number`：S8 用全體奇觀層數總和，S7 用已移除的 lair 總數加上 `warship.converted` 次數，`createWatchdog` 把它和分數一起當成創新高的依據。
  - 定稿值寫進 `PROFILE_LIMITS`，在開放切片的 PR 說明。
- **時間**：每局 ≤ 2.3 s（基線），CI 全部開放後約 28 局（8 個 profile × 人數 × mode）。每個劇本一個測試檔；timeout 120 s 是每個 `it`，不是每個檔（`packages/bots/test/harness.ts:59` 的 `GAME_TIMEOUT`），沿用劇本 spec D11 的低資源作法。
- 比前幾版少的部分：
  - 不做每個 profile 150 個狀態的 fuzz。
  - 決定性重播只跑兩個劇本。
  - B-FAIR 只跑有隱藏資訊的劇本。
  - 發版種子從 10 降到 5。

### 7.2 Q2 門檻（發布閘門，profile 合計）

用發版的局數（每個 profile 10 或 20 局）一起判定，不逐局判定。計數由 harness 讀 `applyCommand` 回傳的事件（`params` 欄位），策略本身看不到這些事件。CI 不斷言 Q2，只印出計數；Q2 測試寫成 `skipIf(劇本種子數 !== 5)`。

| 劇本 | 門檻 | 基線 |
|---|---|---|
| S2 | ≥ 60% 的局有人拿到 `island.bonus` | 50% |
| S4 | ≥ 80% 的局有人拿到 `island.bonus` | 100% |
| S3 | ≥ 80% 的局有 `fog.revealed`；平均每局 ≥ 2 次 | 0 |
| S5 | 平均每局 `tribe.gift` ≥ 1.5 次；策略作答的 `harbor.place` 至少 1 次（§7.1 的包裝計數） | 0.7；會卡死 |
| S6 | ≥ 90% 的局有 `cloth.trade`；平均每局 ≥ 2.0 次（只計 `gained > 0`） | 80%；1.7 |
| S7 | `fortress.attacked` 中 `warships ≥ 3` 的比例 ≥ 70%（SB-D10）；攻擊次數只報告 | 無法完賽 |
| S8 | 平均每局 `wonder.built` ≥ 4 次；另報 `wonder.chosen` 數與 cause 比例 | 無法完賽 |
| S9 | 策略放下的 `world.harbor` ≥ 90%（§7.1 的包裝計數）；「至少有一座島不在某位玩家 home 裡」的局中，≥ 50% 有人拿到 `island.bonus`，分母與實測值寫進 work record | 無法完賽 |

- S8 的 ≥ 4 是初值，不是從終局條件推出的下限（`wonderLead` 最少只要 1 層）。
- **共同門檻**：在每個 profile 的發版局數中，easy 座位和 standard 座位各自至少送出一次該劇本的關鍵指令（harness 有記錄每個指令的 `level`）：
  - S2、S4、S9：付費 `build.ship`。
  - S3：同一座位的 `build.road`／`build.ship` 直接產生 `fog.revealed`，或之後同一座位的 `fog.choose` 產生，都算數。
  - S5：一次拿到禮物的建造或移船。
  - S6：一次建立 `cloth.trade` 的建造。
  - S7：策略送出的 `dev.playKnight { hex: null }`，同一步產生 `warship.converted`。
  - S8：`wonder.choose`。
- **調整**：表列的值是初值。各切片可以依實測把門檻調低，但不能低於共同門檻，並在 PR 和 work record 記下實測值與理由（SB-D4 已授權放寬）。要連共同門檻都放掉，才需要再經使用者同意。

### 7.3 其他

- **server**：SB0b 新增 `packages/server/test/seafarers-scenario-bots.test.ts`，以 profile 參數化，8 個劇本各一列，一開始都斷言加入 bot 回 `E_INVALID_BOT`。這個檔不依賴任何劇本開放；每個開放切片把自己那一列改成可以加入。
  - 已開放的列依 `profile.setupModes` 各跑一次：建房、加入 easy 和 standard 座位、開始，讓 BotDriver 走完設置、擲出第一次骰。
    - BotDriver 只在有真人在線時推進（`packages/server/src/bot-driver.ts:306`），也只替 bot 出手。測試用 `liveSocket`（`packages/server/test/seafarers-bots.test.ts:83`）開真人連線，輪到真人的設置義務用同檔的 `humanStep`（`:160`）推進；兩者移到共用的 test helper，或在新檔照樣實作。
    - 預設座序下第一擲屬於 seat 0 的房主（`packages/rules/src/engine.ts:1051`）。要驗證 BotDriver 擲出第一次骰，就用 `botFirst` 讓 bot 坐起始座位，斷言第一個 `turn.rolled` 事件的 `playerId` 是那個 bot。
  - `botLevels` 是 `['easy', 'standard']`，尚未開放的列仍然回 `E_INVALID_BOT`。
  - **bot 當起始玩家**：預設的 `join` 座序讓 seat 0 的房主先手（`packages/server/src/http.ts:326`），`createGame` 的設置順序從 seat 0 開始（`packages/server/src/game.ts:171-184`、`packages/rules/src/engine.ts:186-189`）。`cloth.robber` 只接受 `setup.order[0]`（`packages/rules/src/modules/seafarers/robber-choice.ts:43`），第一個 `world.harbor` 也由 `setup.order[0]` 放（`packages/rules/src/modules/seafarers/world.ts:61`、`:95`）。直接改快照的 `turn.seat` 不能讓 bot 拿到 `cloth.robber`。所以建房 helper 加 `botFirst`：開局前用 `service.repo.updateMembership` 把第一個 bot 換到 seat 0、房主換到它原本的座位。開局後先斷言 `state.players[state.turn.setup.order[0]]` 是 bot，再觀察它實際提交的 `cloth.robber` 與第一個 `world.harbor`。
  - SB2：修正 `packages/server/test/seafarers-bots.test.ts:136` 的 `seaGame` helper（S9 只有 variable，要能傳 `setupMode`；也支援 `botFirst`，預設仍是房主坐 seat 0）；加 S9 重抽窗口的測試（SB-D9），用 `botFirst`。另加一條：真人在窗口尾端完成重抽後，bot 的第一個 `world.harbor` 從重抽那一刻重新等一整段延遲（× `delayScale`），不是依原本的 `changedAt` 立刻送出。
  - SB7b：S7 `pirate.gift` 的 server 測試，涵蓋保底接手與 restart 後繼續作答。`pirate.gift` 是唯一由非行動者作答的新 frame。
- **Q3 bench**（只報告）：每個已開放的 profile（fixed，S9 用 variable）跑 `3p 1 standard vs 2 easy` 和 `4p 1 standard vs 3 easy`，各 30 局。
  - 一律用 `packages/bots/bench/survey.ts --roles standard:easy`。不用 `packages/bots/bench/run.ts` 報 S6 的勝率（它只取 `result.playerId`）。
  - 各切片校準要用的功能在 SB0a 接好，不等 SB8：
    - `--setup-mode` 加在 `survey.ts` 自己的 parser（`packages/bots/bench/survey.ts:637`），傳進 `runBotGame`（`:228`）。`packages/bots/bench/args.ts` 是 `run.ts` 的 parser，不改。
    - events 統計（`:226`、`:241-249`）補上 §7.2 的劇本事件。
    - 策略作答的計數與 Q2 共用 `policy-instrument.ts`。`survey.ts` 的 standard／easy 座位現在經 `policyOf`（`packages/bots/bench/roles.ts`）取 `heuristicPolicy(role)`，模組由 profile 決定；計數時改用 `createBotPolicy(level, { modules })`（`packages/bots/src/policy.ts:15`），`modules` 是 `policy-instrument.ts` 包過的模組清單，座位建構處在 `survey.ts:216`。
  - `survey.ts` 拒絕 `botsCanPlay` 不成立的 profile（`:869`），所以各切片在自己的分支把 scenario id 加進 `SUPPORTED_SCENARIOS` 之後才跑校準。SB7a 不開放，S7 的校準在 SB7b。
  - SB8 只跑正式報告。
  - 報告勝率和公平份額、平均回合數、decide 平均與最大、保底次數，以及 §7.2 的機制計數。
  - soft target：standard 的勝率 ≥ 公平份額 + 10 pp。S6 的共同勝利，每位勝者記 1/k 勝（`survey.ts` 已經這樣算）。
- **瀏覽器**：最後一個切片跑一次，桌面與手機各一組。案例依實際開放的劇本選，未開放的劇本 server 會拒絕 bot 座位（`packages/server/src/rooms.ts:513-514`）。
  - 大廳：任一已開放的劇本房可以加 easy／standard bot 座位；另確認一個未開放的劇本房不能加。
  - 一桌 1 位真人加 bot 的 S7 開局，到 bot 改裝戰船。S7 未開放時，改用另一個已開放的劇本，到 bot 第一次使用該劇本的機制（策略作答的 frame 或劇本指令）。
  - 一桌 S2 打到結束。S2 未開放時，改用另一個已開放的劇本。
  - 沒有任何劇本開放時，只做大廳的拒絕案例。
  - 截圖照 SB-D5 處理：同時更新 `docs/screenshots/` 對應集合的 README 和索引表；commit 前執行 `python3 scripts/screenshots/check-duplicates.py`，必須是 0 組重複。

## 8. 交付切片

一個切片一個 PR，都進 `release/v0.4.7`。每個切片的檔案、測試與依賴細節見切片計畫 `docs/aegis/plans/2026-11-29-seafarers-scenario-bots.md`。

依賴：

```
P0（v0.4.6 stable 發版後，最晚在第一個開放切片合併前）
SB0a → SB0b → SB0c → { SB1, SB2, SB3, SB4, SB5, SB6, SB7a → SB7b } → SB8
```

同時進行的切片最多 3 個（劇本 spec D11）。

| 切片 | 內容 | 開放 | 驗收 |
|---|---|---|---|
| P0 | v0.4.6 stable 發版後，把 master merge 回 `release/v0.4.7`。在獨立 worktree 開 merge 分支（`git merge`，不 rebase），以 PR 合併，不直接 push base 分支。這個 PR 是 SB-D5 squash 規則的例外：用 **Create a merge commit** 合併（`RELEASING.md:44-46` 的第 2 條路徑），squash 只會帶入檔案差異，release commit 不會成為祖先。v0.4.6 stable 目前等 PR #240（文件更名）的 AI 審查 | — | `git merge-base --is-ancestor <v0.4.6 stable release commit> release/v0.4.7` 成立；`pnpm verify`；`sf-golden.test.ts` 0 差異（SB0a 已合併時） |
| SB0a | 回歸基準與測試基礎設施，行為不變：`sf-v046.json` 與 `sf-golden.test.ts`（§4.2）；劇本種子函式與 `matrix.test.ts` 斷言；`PROFILE_LIMITS` 的 8 筆暫訂值；`createWatchdog` 與 `ModuleTestKit` 預留可選的 `progress`（預設關閉）；`policy-instrument.ts`（`setup`、`answerFrame`）；`survey.ts` 的 `--setup-mode`、劇本事件統計、策略作答計數、decide 耗時與保底次數（§7.3）；`sf-golden.test.ts` 登記進既有的 `seafarers` family；`RELEASING.md` 註記、劇本 spec §7.4 加註與 work record 開檔 | 不開放 | golden 以 `runBotGame` 在 `9a068ae` 上錄製並自我比對通過；其他測試不受影響；`pnpm verify` |
| SB0b | 保底、安全與平台鉤子：§4.3 全部的保底與 `setup`／`duty` 接手；`robberTargets` fold；S7 騎士不出牌；偷牌過濾；N1、N2、N5（含 `answerPending` 的包裝）；`responseCommands` 加 `pirate.gift`；`SEAFARERS_PACING` 的 9 個鍵；`awards` 關掉 S6、S7 的最長道路；§4.2 列出的鉤子形狀測試更新；共用 fuzz、I9 與保底混座檔；`families.ts` 的 `seafarersScenarios` family；§7.3 的 server 參數化測試檔（8 列都斷言 `E_INVALID_BOT`） | 不開放 | 8 個 profile 的保底混座 0 拒絕、不卡死；S5 全保底那局由保底座位送出 `pending.moveRobber` 且被接受；golden 0 差異；`pnpm verify` |
| SB0c | 島嶼獎勵泛化（§4.2）：`unclaimedIslandsAt`、船計畫過濾、`baseSites`、`islandSetupBonus` 的目標範圍（New Shores 維持現行迴圈）、`ISLAND_VP_VALUE`、`islandSettlements`、`unclaimedIslandSpots`；`islandsAt` parity 測試；`packages/bots/test/sf-frames.test.ts:1066-1071` 改成按 `vertex` 比對 | 不開放 | golden 0 差異；`sf-decisions`、`sfck-strategy` 的期望值不變；I9「S3 翻開的陸地旁會產生島嶼計畫」；`pnpm verify` |
| SB1 | S2 和 S4：獎勵估值接上計畫，S4 的 `seafarers.bonusRoadSettlement`；§7.3 server 參數化測試的 S2、S4 兩列改成可以加入 | `four-islands`、`through-the-desert` | Q1、Q2（S2、S4） |
| SB2 | S9：港口放置策略；N9；SB-D9 的 `delayFor` 與 `tryApplyRegenerate` 通知 BotDriver，以及 server 測試；`seafarers-bots.test.ts` helper 修正 | `new-world` | Q1、Q2（S9） |
| SB3 | S3：N6、剩餘組成推算、探索計畫、`fog.choose`、B-FAIR、H-I3 | `fog-islands` | Q1、Q2、B-FAIR、決定性（S3） |
| SB4 | S5：`siteBlocked`、禮物計畫、移船拿禮物（easy 也做）、`harbor.place`、B-FAIR | `forgotten-tribe` | Q1、Q2、B-FAIR（S5） |
| SB5 | S6：`siteBlocked` 與部落計畫（同一個 PR）、第三個起始村落、偷布匹（`answerPending`，N5）、`cloth.robber`（`setupSpotScore` 的 `blockedHex`）、raid 計入布匹（easy 也移海盜） | `cloth-for-catan` | Q1、Q2（S6，含 variable） |
| SB6 | S8：由 `phase` 送出的認領（不跨視窗等待）、條件計畫、蓋層、N7 的 `keepCandidate`（立即建造、計畫步驟、開價與 `handRelief` 都套用）、`hurts` 移到 `economy.ts` 匯出、endgame（強盜防守只在 standard）；視實測啟用 `progress` | `wonders-of-catan` | Q1、Q2（S8） |
| SB7a | S7 船線與 frame：船線 BFS、四個分支的分類與 parity 測試、`siteBlocked`（含 beachhead）、一般計畫在 S7 的停用與共用船存量限制、N8 的 `vertexLocked`（堡壘不產出、金礦與城市計畫）、`seafarers.line` 計畫、backtrack（依 `backtrackBlocked` 原因處理，含 `attached` 的解圍）、`seven.steal` 與 `pirate.gift` 策略 | 不開放 | 船線 parity 各分支 0 差異；I9（含 backtrack、堡壘的金礦與城市計畫）；golden 0 差異 |
| SB7b | S7 戰船與進攻時機：`dev.playKnight { hex: null }` 分支、`seafarers.warship` 計畫、所有接上堡壘的路徑套用 `W_eff`、`progress` 與 `PROFILE_LIMITS` 定稿、`pirate.gift` server 測試 | `pirate-islands` | Q1、Q2、決定性（S7） |
| SB8 | 收尾：Q3 bench 正式報告（`survey.ts --setup-mode`，SB0a 已接好）、瀏覽器證據（依實際開放的劇本選案例）、player notes、README 與截圖、§9 的最終文件、work record 定稿 | — | §7.3 |

- **順序**：SB0a → SB0b → SB0c → SB1 → SB2 → SB5 → SB3 → SB4 → SB6 → SB7a → SB7b → SB8，由低風險排到高風險。SB6 和 SB7a／SB7b 最大，建議在前面的切片校準好 harness 之後再開始。
- **退路**（SB-D2）：發版前還沒過閘門的劇本不加進 `SUPPORTED_SCENARIOS`，SB8 的文件照實寫，留到下一版。
- **共用清單**：`SUPPORTED_SCENARIOS`、`support.test.ts`、`families.ts`、`PROFILE_LIMITS`、server 測試與文件會被多個切片改到，合併前 rebase 到最新的 `release/v0.4.7`。
- **每個開放切片（SB1–SB6、SB7b）同步改的地方**：
  - `SUPPORTED_SCENARIOS`。
  - `support.test.ts` 的拒絕清單和快照。
  - `packages/server/test/bots.test.ts` 的拒絕清單、registry 的 `botSeats`／`botLevels`、該劇本 server 測試的 `botSeats: false`（§4.1），以及 §7.3 參數化測試中該劇本那一列。
  - `docs/FIDELITY.md` 該劇本的列，把「no bot seats」改成「easy and standard bot seats」，並補測試引用。
  - `docs/SPEC.md` §4.9 的支援清單、§5.7 的「offer no bot seats」那句，以及 `docs/API.md` 的 bot 支援清單。
  - 劇本 spec §7.4 的「拒絕 bot」敘述。
  - 完整清單見切片計畫 §3。
  - `BOTS_SEEDS=10` 的結果貼在 PR（SB-D5）。

## 9. 需同步修改的文件

| 文件 | 修改 | 時機 |
|---|---|---|
| `docs/SPEC.md` §4.9 | 支援清單加上已開放的劇本 profile | 各開放切片 |
| `docs/SPEC.md` §5.7 | 改寫「offer no bot seats」那句，移除已開放的劇本 | 各開放切片；SB8 核對 |
| `docs/API.md` | 支援 bot 座位的 profile 清單 | 各開放切片；SB8 核對 |
| `docs/FIDELITY.md` | R-SFX-S* 各劇本列的 bot 註記與測試引用；順手把 S2–S6、S8 的「fixed setup」改成「fixed or variable」（與 `profiles.ts` 的 `['fixed', 'variable']` 一致） | 各開放切片改自己的列；SB8 定稿測試引用與「fixed or variable」 |
| `docs/aegis/specs/2026-11-22-seafarers-scenarios.md` §7.4 | 加註：「電腦對手見 `2026-11-28-seafarers-scenario-bots.md`」；各開放切片改寫「拒絕 bot」的敘述 | SB0a；各開放切片 |
| `docs/aegis/INDEX.md` | 本 spec 與切片計畫各一列；work record 一列 | 本 PR；SB0a |
| `docs/aegis/work/2026-11-28-seafarers-scenario-bots.md` | 各切片的實測、定稿的門檻與參數、偏離、SB0a–SB0c 前後 Q2 的精確計數 | SB0a 起 |
| `RELEASING.md` | bot 閘門那段註明劇本 profile 在 verify 跑 1 個種子、`BOTS_SEEDS=10` 時跑 5 個 | SB0a；SB8 定稿 |
| player notes（`packages/web/src/news/player-notes.ts`）、README、`docs/screenshots/` | v0.4.7 的劇本 bot | SB8 |

## 10. 風險與未決問題

| # | 風險 | 處理 |
|---|---|---|
| R1 | S7 的全 bot 對局太長，或一直收復不了堡壘（看門狗） | 用 `W_eff` 和 `seafarers.warship` 的權重調整；Q1 的步數上限和 N 在 SB7b 定稿。所有玩家都卡在 `lineWarships < 2`、牌堆也沒有騎士時，這局無解，看門狗觸發後走退路（SB-D2） |
| R2 | S8 的主要風險是 bot 不送指令，或資源被立即建造搶走 | §5.7：`actions` 提供蓋層候選、認領與必勝一手由 `phase` 直接送、`keepCandidate`（N7）保護奇觀費用、`wonderSite` 計畫；Q1 看門狗把關；仍過不了就走退路 |
| R3 | 泛化島嶼獎勵時改到 New Shores 的決策 | SB-D7；SB0a 先錄 `sf-v046.json`，之後每個 PR 以 `sf-golden.test.ts` 逐局比對，0 差異 |
| R4 | S7 的騎士牌被 base 的 `knightDecision` 送出，被規則拒絕 | §4.3：fold 在 S7 回 `[]`，騎士只由 SF 的 S7 分支以 `hex: null` 送出；I9 測「有可改的船」與「沒有可改的船」兩案 |
| R5 | 低資源機器上 CI 時間變長 | §7.1 已減量；每個劇本一個檔、每個 `it` timeout 120 s；全量 verify 照舊在 Instabox 跑 |
| R6 | 實作中發現規則缺陷 | N4：另開 rules PR；bot 切片不繞過規則 |
| R7 | S6 布匹耗盡造成的共同勝利，讓 bench 的勝率失真 | Q3 一律用 `packages/bots/bench/survey.ts`，它已經讓每位勝者記 1/k 勝（§7.3）；不用 `packages/bots/bench/run.ts` |

未決問題：
- SB-D6–SB-D10 與 §7 的數字已經使用者確認（2026-11-29）。
- `W_STD`、`W_EASY`、各估值權重、S7 和 S8 的步數上限與看門狗 N 都屬於實作校準，在各切片定稿（§4.5、§7.1）。

## 11. 驗收總表

- 每個開放的劇本都通過 §7.1 的 Q1 和 §7.2 的 Q2（CI 1 個種子，只印 Q2；發版 `BOTS_SEEDS=10` 時 5 個種子）。開放切片的 `BOTS_SEEDS=10` 結果貼在 PR。
- server 參數化測試通過；尚未開放的劇本仍然拒絕 bot 座位。
- `sf-golden.test.ts` 0 差異，`sf-new-shores-*` 和 `sf-ck-*` 逐指令不變；work record 記下 SB0a–SB0c 前後 Q2 的精確計數。
- `pnpm verify` 綠。
- SB8 附上 Q3 bench 報告和瀏覽器證據；文件（§9）和實際開放的劇本一致。
