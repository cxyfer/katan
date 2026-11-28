# 航海家其餘劇本的電腦對手（easy／standard，v0.4.7）

日期：2026-11-28。狀態：**spec 草案；尚未實作，沒有改任何 bot、規則或伺服器程式碼。**

前置閱讀：
- bot 規格 `docs/aegis/specs/2026-11-01-bot-opponents.md`（不變式 I1–I9、§5 合約）。
- 整體策略 `docs/aegis/plans/2026-11-04-expansion-bots-roadmap.md`。
- New Shores 的 bot 計畫 `docs/aegis/plans/2026-11-04-bots-seafarers.md`，閘門寫法沿用它和 `docs/aegis/plans/2026-11-04-bots-explorers-pirates.md`。
- 劇本規則 `docs/aegis/specs/2026-11-22-seafarers-scenarios.md`（以下簡稱「劇本 spec」）和各劇本的 work record。
- `docs/SPEC.md` §4.9。
- `packages/bots/src/modules/types.ts` 的 `BotModule` 合約。
- `packages/rules/src/modules/seafarers/`。

基準是 `b250571`（v0.4.6-rc.2）。權威需求仍以 `docs/SPEC.md` 為準，§9 列出要同步修改的文件。

> **摘要**
> 1. v0.4.6 劇本 spec 的 8 個 profile 都加上 easy 和 standard 電腦對手，3 人與 4 人，fixed 與 variable 都做。不做 hard。
> 2. 以劇本為單位開放：過了閘門就加進 `SUPPORTED_SCENARIOS`。發版時還沒過的劇本留到下一版（SB-D2）。
> 3. 基線探測（§3）：現有 bot 在 S2、S4、S3、S5、S6（fixed）已經能完賽，但幾乎不用劇本機制：迷霧 0 次翻開，禮物和布匹多半是碰巧拿到。S7、S9、S6 variable 一開局就卡在沒人回答的 frame。S8 沒人蓋奇觀，所以永遠不會結束。
> 4. 先做共用部分 SB0：每個新 frame 都有保底，所以不會卡死；島嶼獎勵泛化；測試骨架。之後每個劇本一個切片，風險由低到高（§8）。
> 5. 閘門比前幾版寬、測試也少（SB-D4）：CI 每組 1 個種子，發版每組 5 個種子。Q2 只看整個 profile 的合計，不逐局判定。勝率只報告。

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
  - 新世界的「重抽版圖」投票。伺服器只計真人座位的同意（`packages/server/src/game.ts` 的 `humanMembers`），bot 不參與，所以這裡不做任何事。
  - 規則修改。基線探測的 0 次拒絕顯示規則端可以接受 bot 的指令（§3）；若實作中發現規則缺陷，另開 rules PR，並遵守 `sf-2025.3` 的版本紀律（劇本 spec D7），不在 bot 切片裡改。
  - 新增 hints。所有合法性都讀既有的 hints（P2）；§4.3 表列的每個欄位都已存在。
- **硬約束**（不是偏好）：S7 不收復堡壘就贏不了；S8 沒人蓋奇觀就結束不了（`wonderCause` 的分數路線要求 `own > 0` 且層數嚴格高於所有人）。因此這兩個劇本裡 **easy 也必須追劇本目標**，和 E&P 的 P9 一樣。

## 2. 已定案決策

| # | 決策 | 定案 | 來源 |
|---|---|---|---|
| SB-D1 | 發布目標 | v0.4.6 stable 先發；劇本 bot 進 `release/v0.4.7`，各切片以 PR 進該分支 | 使用者，2026-11-28 |
| SB-D2 | 上線粒度 | 逐劇本：過了 §7 的閘門就把 scenario id 加進 `SUPPORTED_SCENARIOS`。開放的單位是 profile，fixed 和 variable 一起開，`BotModule.supports` 看不到 setup mode。發版時沒過的劇本不開放、留到下一版，這是事先約定的退路，不必再問 | 使用者，2026-11-28 |
| SB-D3 | easy 的範圍 | easy 也懂全部劇本機制，弱化方式：`topK = 3`、較短的船路徑、不主動開價、計畫的門檻較保守（§4.5） | 使用者，2026-11-28 |
| SB-D4 | 閘門 | 比前幾版寬、測試也少（§7）：Q1、Q2 擋發布，Q3 勝率只報告。CI 每組 1 個種子，發版每組 5 個種子；Q2 用 profile 合計 | 使用者，2026-11-28 |
| SB-D5 | 合併授權 | 沿用 v0.4.3：slice PR 通過 AI 審查和 `pnpm verify` 後，可以 squash merge 進 `release/v0.4.7`（subject 帶 `(#N)`），並刪除分支。tag 和 GitHub Release 仍要明確授權。截圖存到 `pr-assets` 的 `pr-<N>/`，並放進 `docs/screenshots/` | 使用者，2026-11-28 |
| SB-D6 | 公開資訊的界線 | bot 只讀自己座位的投影和 hints（I1–I3），另外可以用規則書公開的配件表常數：S3 的迷霧牌庫組成、發展牌堆組成。迷霧期望值 = 配件表減去已翻開的格（`fog.revealed` 是公開事件，翻開的格也在盤面上）。這是真人讀過規則書就知道的資訊，B-FAIR 會擾動未公開的牌庫順序與內容（§7.1） | 主代理預設 |
| SB-D7 | New Shores 不變 | `sf-new-shores-*` 和 `sf-ck-*` 的決策必須逐指令相同：所有新行為都依 `profile.scenario` 或 `profile.islandBonus` 分流，既有的 SF／SFCK 測試和 Q2 數字不變 | 主代理預設（同劇本 spec D7 的精神） |
| SB-D8 | 節奏 | 新指令的思考延遲比照既有的 600–1,000 ms（§4.7） | 主代理預設 |

## 3. 現況與基線探測

### 3.1 現況

- `packages/bots/src/modules/seafarers/index.ts:23` 的 `SUPPORTED_SCENARIOS = ['new-shores']`，所以 8 個新 profile 都拒絕 bot 座位。對應的測試是 `support.test.ts` 的「refuses bot seats on the eight further Seafarers scenario profiles (S0)」，以及 server 的 `E_INVALID_BOT`／`profile`。
- SF bot 模組只認得 `seafarers.gold` 一個 frame（`frames.ts`、`duty.ts`）。其他新 frame 和 setup 階段沒有任何人回答，骨架和保底都回 undefined，對局就停住。
- 島嶼獎勵寫死成 New Shores 的規則：`plan.ts` 的 `ISLAND_BONUS_VP = 2`，`unclaimedIslandsAt`、`islandRules` 只在 `scenario === 'new-shores'` 時生效；`setup.ts:88` 也一樣。所以 S2、S4、S8、S9 的 bot 完全不替獎勵估值。
- 規則端已經有可用的資訊：
  - `profile.islandBonus`（`{ points, skip: 'main' | 'home' }`，劇本 spec §5.1）。
  - 投影的 `modules.seafarers` 帶 `home`、`fog`、`tribe`、`cloth`、`pirateIslands`、`world`、`wonders`。
  - hints 的對應欄位（§4.3）。

### 3.2 基線探測（2026-11-28，`b250571`）

方法：用 `packages/bots/test/harness.ts` 的 `runBotGame`，繞過 `botsCanPlay`，直接讓現有的 easy／standard 混座（`mixedLevels`）上桌；步數上限 6,000，看門狗 N = 60。S2–S6 的 fixed 跑種子 1–5，variable 跑種子 1–2；S7 跑種子 1、2、4，S8 和 S9 只跑種子 1（S9 另跑種子 2）。每個種子 3 人與 4 人各跑一局。另外記錄劇本事件的次數。腳本只是探測用，不提交。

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

- 所有對局都是 0 拒絕、0 次「策略閒置、但保底有動作」、資源守恆通過。
- 健康局最多 654 步，單局 0.3–2.3 s，和 New Shores 同一量級。

## 4. 共用設計

### 4.1 Gating

- 在 `SUPPORTED_SCENARIOS` 逐一加 scenario id，每個劇本的開放切片（§8）各加一行。`supports(profile)` 維持現有形狀。
- `support.test.ts`：
  - 改寫 S0 的拒絕測試：只斷言「尚未開放的劇本」被拒，清單隨切片縮短。
  - 另加一條快照，列出已開放的劇本。
  - 最後一個劇本開放時，拒絕測試只剩空清單，那時就刪掉它。
- `botLevelsFor` 不用改：這些 profile 有 rules module，`hard` 自然排除。
- server：每個開放切片在既有的 bot 座位測試加一列 profile，斷言能入座、能開始，`botLevels` 是 `['easy', 'standard']`（§7.3）。

### 4.2 島嶼獎勵泛化（SB0）

- `plan.ts`、`actions.ts`、`setup.ts` 裡寫死的 `scenario === 'new-shores'` 和 `ISLAND_BONUS_VP`，改成讀 `model.profile.islandBonus`：
  - 沒有這個欄位：沒有獎勵（S3、S5、S6、S7）。
  - `points`：1 或 2。
  - `skip: 'main'`：主島（island 1）不計分，S4、S8 和 New Shores 是這種。
  - `skip: 'home'`：只排除自己的 home islands，S2、S9 是這種。設置結束前 home 還不知道，所以設置階段不替獎勵估值，和規則「設置階段不計分」一致。設置結束後讀投影的 `modules.seafarers.home[self]`。
- 交叉點碰到哪些島用 rules 的 `islandsAt` 和 `bonusIslands` 判定，S4 沙漠與外地之間的交叉點歸外地。兩者目前沒有從 `@katan/rules` 匯出，SB0 只在 `packages/rules/src/index.ts` 補匯出，不改規則碼（比照 E&P 的 P8）。
- 「島嶼聚落只能靠船」：New Shores 的 `islandRules` 預設主島上道路到不了的點不值得造船。泛化之後，「道路到得了」照 base 的聚落計畫處理，其他獎勵島走船計畫。S4 那塊被沙漠隔開的外地可以用道路到達，所以它的獎勵要同時加進 base 聚落計畫的估值（`scoreExtras`，或 `rescore` 對 `build.settlement` 的差值）。
- SB-D7 的回歸：`sf-new-shores-*` 的 `islandBonus` 是 `{ points: 2, skip: 'main' }`，泛化後必須得到相同的數值，`sf-game.test.ts` 的 B-POLICY 決定性和 Q2 數字不能變。

### 4.3 frame、指令與保底表

保底（模組 `duty`）必須回答每個 frame 和 setup 階段，而且只用必定合法的最小動作，不得 throw（I9）。策略（`answerFrame`、`setup`、`actions`）再做得更好。SB0 先把整張表的保底做完，之後各劇本的切片只加策略。

| 劇本 | frame／階段 | 指令 | 作答者 | 合法來源（hints／投影） | 保底 | 策略（standard；easy 見 §4.5） |
|---|---|---|---|---|---|---|
| S3 | `seafarers.fog`（一次放置碰到 ≥ 2 個空格） | `fog.choose { hex }` | 放置者 | frame `data.hexes` | `hexes[0]` | 選期望值最高的空格（§5.3） |
| S3 | 探索到金礦 | `gold.choose` | 探索者 | 沿用 `goldRequired`、`goldBank` | 沿用 | 沿用 `plentyPick` |
| S5 | `seafarers.harbor`（禮物港口） | `harbor.place { edge, harbor }` | 拿到港口的人 | `hints.modules.seafarers.harborChoices`、`targets['harbor.place']` | `harbors[0]`、`edges[0]` | 選讓自己交易率改善最多的邊（§5.4） |
| S6 | setup 的 `robber` 階段（只有 variable） | `cloth.robber { hex }` | 起始玩家 | `robberChoiceHints` 的 `board.targets` | `targets[0]` | 選自己損失最少、對手損失最多的 12 號格 |
| S6 | `steal`（海盜偷牌） | `pending.steal`，或 `cloth.steal { victim }` | 移動海盜的人 | `pending.candidates`、`hints.modules.seafarers.clothVictims` | 沿用 base 的 `pending.steal` | 偷布匹能湊成自己的一對、或拆掉領先者的一對時偷布匹，否則偷資源；經 N5 的 `answerPending` 鉤子接入（§6） |
| S7 | `seafarers.sevenSteal` | `seven.steal { victim \| null }` | 擲出 7 的人 | `hints.modules.seafarers.sevenSteal` | 清單非空偷 `[0]`，否則 `null` | 偷分數最高的對手（同分取手牌多者） |
| S7 | `seafarers.pirateGift`（打贏海盜） | `pirate.gift { resource }` | 每位打贏的人，依序作答，可能不是行動者 | `hints.modules.seafarers.pirateGift` | 清單第一項 | `plentyPick` |
| S7 | 騎士牌 | `dev.playKnight`（改裝戰船） | 行動者 | `pirateLine.warshipTarget !== null` | 不打 | §5.6 |
| S8 | 行動階段 | `wonder.choose { wonder }`、`wonder.build` | 行動者 | `hints.modules.seafarers.wonders.claimable`、`.buildable` | 不送（保底不建造） | §5.7 |
| S9 | setup 的 `harbor` 階段 | `world.harbor { edge }` | 輪到的玩家 | `worldHints` 的 `board.targets` | `targets[0]` | §5.8 |

- **非行動者的指令**：`responseCommands` 增加 `pirate.gift`，因為海盜可能在別人擲骰時攻擊你。SB0 用 B-POLICY 測試確認 `harbor.place` 只會由行動者送出；若不是，也加進清單。
- **依序作答的 frame**（`pirateGift`、`gold`）：模組自己檢查 `responders[0] === self`，和既有的 gold 一樣。
- **base 的 pending 不經模組**：`heuristic.ts` 對非模組的 pending 一律走 `basePendingDecision`，`steal` 直接回 `pending.steal`；`answerFrame` 只在模組 frame 才被呼叫，`duty` 只在 base 回 null 時才輪到。所以 S6 的偷布匹需要 N5 的新鉤子，否則策略永遠到不了。
- **base 和各劇本的衝突**：
  - S7 沒有強盜，7 改走 `sevenSteal`；`robberTargets` 是空的，base 的強盜策略不會被叫到。
  - S7 的騎士牌只能改裝戰船，所以 base 的 `knightDecision`（eager knights）在 S7 要改走 §5.6 的條件，以 `warshipTarget` 為準，不得送一張會被拒絕的騎士牌。
  - S6 和 S7 沒有最長道路：用既有的 `awards` 鉤子回 `longestRoad: false`。

### 4.4 設置階段

- 合法的起始點一律讀 `hints.legalSettlements`。S4 排除外地、S8 的禁設點、S5 只能放大島、S3 只能放已知海域，規則端都已經濾好，bot 不重做。
- S6 的第三個起始村落：base 的 setup 流程照 `turn.setup.order` 走，基線探測已確認可以完成。策略上，第三個村落要拿起始資源，所以 SB 的 S6 切片把「起始資源」的估值從第二個村落移到第三個（§5.5）。
- S7 的預置棋子由規則放好，bot 只放東島的兩個起始村落，基線已確認沒問題。
- S6 variable 的 `robber` 階段和 S9 的 `harbor` 階段不是 base 的 setup 階段，由 SF 模組的 `setup` 鉤子和 `duty` 接手（§4.3）。

### 4.5 easy 與 standard（SB-D3）

| 面向 | standard | easy |
|---|---|---|
| 候選挑選 | `topK = 1` | `topK = 3`（既有 `LEVEL_PARAMS`） |
| 劇本計畫的船路徑上限 | 4 艘（同 New Shores） | 3 艘 |
| 主動開價 | 是 | 否（既有） |
| S3 探索 | `seafarers.explore` 計畫，船路 ≤ 4 艘 | 同一個計畫，船路 ≤ 2 艘（基線顯示沒有探索計畫就 0 次翻開） |
| S5 禮物 | 規劃船路，也用移船去拿 | 只在 2 艘以內可達時規劃；也會移船 |
| S6 布匹 | 依部落點數與剩餘布匹估值 | 同一個估值，路徑較短 |
| S7 進攻門檻 | 船線上的戰船數 ≥ `W_STD`，才把船線接上堡壘（§5.6） | ≥ `W_EASY`，比 standard 低，所以 easy 比較早、比較常輸 |
| S8 奇觀 | 認領期望最快完成的奇觀，並把層數當計畫 | 同一套規則，用 `topK` 挑選 |
| 必達目標（S7 堡壘、S8 奇觀） | 一定追 | 一定追（硬約束，§1） |

數值（`W_STD`、`W_EASY`、各估值權重）在各劇本切片用 Q3 量測後定稿，寫進 work record。只要不改變「easy 也追必達目標」，就不需要再經使用者同意。

### 4.6 資訊與公平（SB-D6）

- S3：迷霧牌庫的身分和順序都不在投影裡（劇本 spec D5）。bot 只能用配件表減去已翻開的格，得到剩餘的組成。B-FAIR 擾動未翻開的牌庫順序，以及「組成相同、身分不同」的未翻開格，決策都必須相同。
- S5：面朝下的發展牌禮物不投影身分，估值用發展牌的平均價值。B-FAIR 擾動禮物牌的身分。
- S9：只投影「目前抽到的港口」，池中剩下的港口用公開的配件表減去已放的港口。
- 其他新資訊全部公開，不需要額外擾動。

### 4.7 節奏與每視窗上限

| 指令 | 延遲（ms） |
|---|---|
| `fog.choose` | 700 |
| `harbor.place`、`world.harbor` | 800 |
| `cloth.robber` | 800 |
| `cloth.steal`、`seven.steal`、`pirate.gift` | 700 |
| `wonder.choose` | 1,000 |
| `wonder.build` | 900 |

每視窗指令上限維持 40，SF 不設 `maxCommandsPerWindow`。S8 一回合可以蓋好幾層，但最多 4 次 `wonder.build`，不會碰到上限。

## 5. 各劇本策略

各節只寫和 New Shores bot 不同的地方。實作放在 `packages/bots/src/modules/seafarers/scenarios/<scenario>.ts`，由既有鉤子依 `model.profile.scenario` 分派。這樣各切片很少改同一個檔，可以並行開發。

### 5.1 S2 四島群島

- 沒有主島，起始村落可放一座或兩座島。setup 照 base 的點值估值；島嶼獎勵在設置階段不估（§4.2）。
- 設置結束後，非 home 的島各值 2 分，走 §4.2 的泛化船計畫。
- Q2 指標：拿到 `island.bonus` 的局數比例。

### 5.2 S4 穿越荒漠

- 起始村落只能放主島（hints）。四處外地各值 2 分。被沙漠隔開的那塊外地可以用道路到達，所以要加進 base 聚落計畫的估值（§4.2）。
- 沙漠可以通路：base 的道路 BFS 本來就把沙漠當成陸地。
- Q2 指標：拿到 `island.bonus` 的局數比例。基線已經很高，主要用來防回歸。

### 5.3 S3 未知海域

- **探索的價值**：放路或船讓它緊鄰有空格的交叉點時，就會翻開一格。
  - 期望值 = P(陸地) ×（1 張該格資源 + 之後能在那裡開拓的點值）。
  - P(陸地) 和地形分佈都來自剩餘的組成（SB-D6）。
  - 移船不觸發探索（`fogOnMove = false`），所以只替建造估值。
- **計畫**：新增 `seafarers.explore` 計畫。目標是最近的、能碰到空格的邊，船路 ≤ 4 艘（easy ≤ 2，§4.5）。翻開陸地後，既有的島嶼聚落計畫自然會接手。
- **`fog.choose`**：選讓自己之後最容易開拓的空格，看碰到自己船路末端的交叉點數和相鄰的已知陸地。
- 強盜和海盜不能進未翻開的格：規則端的 `robberTargets` 和 `pirateTargets` 已經濾掉。
- Q2 指標：`fog.revealed` 的平均次數，以及有翻開的局數比例。基線是 0。

### 5.4 S5 世外部落

- **禮物**：讀投影的 `modules.seafarers.tribe`，取得禮物所在的邊和種類。
  - VP 標記值 1 分。
  - 發展牌值發展牌的平均價值。
  - 港口值「放下之後交易率改善」的估值；沒有海岸村落時打折。
  - 建造和移船都能觸發。用 `rescore` 對 `ship.move` 加分：把開放末端的船移到禮物邊，等於免費拿禮物，standard 和 easy 都會做。造船則走 `seafarers.gift` 計畫，船路上限見 §4.5。
- **`harbor.place`**：選放下後自己最划算的邊（2:1 港口要對上自己產量最高的資源）。暫存的港口（目前沒有合法邊）不需要動作，有合法邊時規則會再開 frame。
- 村落只能蓋在有圓片的格旁（hints），強盜也只能放有圓片的格（`robberTargets`）。
- Q2 指標：`tribe.gift` 的平均次數；策略至少回答過一次 `seafarers.harbor`。

### 5.5 S6 布匹產地

- **部落的價值**：建立貿易關係時馬上拿 1 枚布匹。之後每次擲中部落的數字再拿 1 枚，直到那個部落的布匹用完。
  - 期望布匹數 = 部落的點數 × 剩餘的回合數估計，上限是部落剩下的布匹。
  - 2 枚布匹值 1 分。
  - 通路：從自己的建築沿自己的船到部落的頂點。這條路有一部分已經被別人的船占住時，照既有的船路 BFS 處理。
  - 新增 `seafarers.tribe` 計畫，目標是還沒連上、而且還有布匹的部落。
- **設置**：第三個村落拿起始資源，所以它的點值加上起始資源的估值；第二個村落不加。
- **海盜**：要有通到部落的通路才能移動海盜（`pirateTargets` 已依此給空清單）。偷牌的選擇見 §4.3，由 SF 模組的 `answerPending` 實作（N5）：`hints.modules.seafarers.clothVictims` 非空、而且偷布匹比 base 的 `stealVictim` 更有價值時回 `cloth.steal { victim }`，否則回 `undefined` 交還 base。
- **封閉的通路**：規則不讓通往部落的船移動（`shipMoveBlocked`），`movableShips` 也不會列出它們，bot 不必另外處理。
- **布匹耗盡的終局**：第一版不刻意去耗盡部落來提早結束，只把布匹當分數估值。之後要加，另開 follow-up。
- 沒有最長道路（§4.3 的 `awards`）。
- Q2 指標：有 `cloth.trade` 的局數比例，以及每局 `cloth.trade` 的平均次數。

### 5.6 S7 海盜巢穴

這是最大的一塊。贏的條件是「收復自己的堡壘，而且 10 分」，所以這套策略 easy 和 standard 都必須有。

- **船線**：讀 `hints.modules.seafarers.pirateLine`。
  - 欄位：`next`、`target`、`end`、`edges`、`stuck`、`backtrack`、`backtrackBlocked`、`warshipTarget`、`lineWarships`、`attackOnEnd`。
  - 新增 `seafarers.line` 計畫：從 `end` 沿 `legalShips` 裡讓距離減 1 的邊延伸。最短路徑規則由規則端強制，合法的邊只有那些。
  - 先到 beachhead；到了之後依點值決定要不要在 beachhead 蓋村落。
  - `stuck && backtrack` 時，把末端的船移回來（`ship.move`），再走別條最短路。
- **戰船**：騎士牌只能改裝戰船。
  - 只有在 `warshipTarget !== null` 時才打騎士。沒有可改的船就不打，否則會被拒絕。
  - 4 人局的分數牌在牌堆裡已經換成騎士牌（`pirateIslands.ts`），bot 看到的就是騎士牌。
  - 買發展牌的權重提高，因為那是唯一的戰船來源。
- **進攻時機**：船線接上堡壘之後，每次行動階段結束都會自動進攻（`attackOnEnd`）。
  - 用 1 顆骰：戰船數 > 骰值就贏，拿掉 1 枚巢穴標記；平手失去 1 艘船；輸了失去 2 艘船。
  - 有 w 艘戰船時，一次進攻贏的機率是 `min(w − 1, 6) / 6`。
  - 所以「接上堡壘的最後一艘船」要等 `lineWarships ≥ W` 才蓋：standard 用 `W_STD`（初值 4），easy 用 `W_EASY`（初值 3）。
  - 打輸丟船以後，船線會變短，計畫會自然重新延伸。
  - 規則把 `attackOnEnd` 綁在結束回合上，bot 不能在接上之後避開進攻；它能控制的只有什麼時候接上去。
- **海盜的攻擊**：海盜每次擲骰後沿航道前進，停在相鄰的海格就會攻擊。戰船也是防禦，所以戰船的估值要包含「減少被攻擊時棄牌」。
- **7**：沒有強盜，改走 `seven.steal`（§4.3）。
- **沒有最長道路和最大軍隊**（§4.3 的 `awards`）。最大軍隊已經用 `awardRules` 關閉；bot 若有最大軍隊的估值，也要依 `awards` 一併關掉。
- Q1 的步數上限暫訂 8,000、看門狗 N 暫訂 80（§7.1），在切片中依實測定稿。
- Q2 指標：有 `warship.converted` 的局數比例；`fortress.attacked` 的平均次數。完賽必然代表有人收復，這由 Q1 把關。

### 5.7 S8 卡坦奇觀

- **認領**：`wonders.claimable` 非空時，送 `wonder.choose`。
  - 依「每層 5 張資源 × 4 層」和自己的產量算出預期完成時間，選最短的那座。
  - 每人只能認領 1 座，所以 standard 在可認領時就決定。只有一座可選而且完成時間極長時，可以等一輪看是否出現更好的選擇。
  - 可認領的條件（村落在 Great Bridge／Great Wall 標記上、城市數、分數、港口加 5 條路線）由規則判定，bot 只讀 `claimable`，不寫死牌面資料。
- **規劃條件**：還沒有任何奇觀可認領時，新增 `seafarers.wonderSite` 計畫，朝最容易達成的條件前進。
  - Great Bridge／Great Wall：在標記的交叉點蓋村落。
  - 大劇院：第 2 座城市。
  - 大教堂：1 座城市，而且 6 分以上。
  - 巨像：港口，加上連續 5 條路線。
  - 這是避免「沒人能認領、永遠不結束」的關鍵（§1 的硬約束，§10 的 R2）。
- **蓋層**：每層是一個 `seafarers.wonderLevel` 計畫，成本是牌上的 5 張資源，`buildable` 為真時送 `wonder.build`。
  - 第 4 層等於直接獲勝，估值最高。
  - 分數 ≥ 10 而且層數嚴格領先時也會獲勝，所以 endgame 要把「再蓋一層就嚴格領先」算成勝利。
- **小島獎勵**：1 分，`skip: 'main'`（§4.2）。
- 沒有海盜：`pirateTargets` 是空的。
- Q2 指標：每局 `wonder.built` 的平均次數；easy 和 standard 座位各自至少認領過一次（整個 profile 合計）。

### 5.8 S9 新世界

- **輪流放港口**：在 setup 的 `harbor` 階段，每次放下抽到的港口（投影的 `modules.seafarers.world`）。
  - 這時還沒有任何村落，所以 standard 選「相鄰兩個交叉點點值最高、而且 2:1 港口種類和附近的產出相符」的邊，easy 用 `topK`。
  - 港口是共用的，bot 不刻意把好港口留給自己，第一版只看盤面價值。
- **起始村落**：照 base 的估值，可放一座或兩座島（home islands）。
- **獎勵**：非 home 的島每座 1 分（`skip: 'home'`，§4.2）。
- **重抽版圖**：bot 不參與（§1）。
- Q2 指標：拿到 `island.bonus` 的局數比例。港口全部由策略放下，由 Q1 的「策略閒置、但保底有動作 = 0」把關。

## 6. 對平台與 rules 的需求

| # | 需求 | 擁有者 | 狀態 |
|---|---|---|---|
| N1 | `islandsAt`、`bonusIslands` 從 `@katan/rules` 匯出 | SB0，只改 `packages/rules/src/index.ts` | 需要：目前未匯出 |
| N2 | 新 frame kind 的常數（`FOG_FRAME`、`HARBOR_FRAME`、`PIRATE_GIFT_FRAME`、`SEVEN_STEAL_FRAME`）和指令名（`CLOTH_ROBBER_COMMAND`、`WORLD_HARBOR_COMMAND`、`PIRATE_GIFT_COMMAND`、`SEVEN_STEAL_COMMAND`）匯出給 bot 用，不在 bot 端重寫字串 | SB0，只改 `index.ts` | 需要：目前只匯出 `GOLD_FRAME`（`HARBOR_FRAME` 那個名字是 C&K 的） |
| N3 | 不新增 hints。§4.3 用到的欄位都已存在 | — | 已確認（`seafarersHints`） |
| N4 | 規則缺陷 | 另開 rules PR，遵守 `sf-2025.3` 的版本紀律 | 基線未發現 |
| N5 | `BotModule` 新增 `answerPending?(turn, pending)`，型別是非模組的 pending（`BasePending`）；`heuristic.ts` 在 `basePendingDecision` 之前用 `firstAnswer` 問模組，`undefined` 表示沒意見、照舊走 base，null 再退回保底。沒有模組實作時行為不變 | SB0，只改 `modules/types.ts` 與 `heuristic.ts` | 需要：目前 base 的 `steal` 不經模組（§4.3） |

## 7. 測試與驗收（SB-D4：放寬並減少）

### 7.1 Q1 矩陣（發布閘門）

| 家族 | 範圍 | 種子（CI／發布） | 斷言 |
|---|---|---|---|
| B-GAME | 每個已開放的 profile × 3、4 人 × 它所有的 setup mode；座位 `mixedLevels` | 1／5（`BOTS_SEEDS=10` 時，劇本 profile 跑種子 1–5） | 有勝者（`result` 的 cause 屬於該劇本合法的終局）；0 拒絕；沒有殘留 pending；資源守恆；船與道路 ≤ 15；0 次「策略閒置、但保底有動作」；每視窗每座位 ≤ 40；非行動者只送 `responseCommands` |
| 保底混座 | 每個 profile 一局：3 人、fixed（S9 用 variable）；座位 `[standard, fallback, easy]` | 1 | 800 步內 0 拒絕、不卡死，不要求終局 |
| B-POLICY 決定性 | S3 和 S7 各一局（4 人、種子 1） | 1 | 重播兩次，指令序列逐一相同 |
| B-FAIR | S3（迷霧牌庫）、S5（發展牌禮物） | 各 2 個取樣狀態 | 擾動未公開資訊（§4.6），加上換手牌、換 rng，決策相同 |
| fuzz | 一個共用的劇本 fuzz 檔：§4.3 每個新 frame 各 20 個擾動狀態 | — | 不拋錯；回傳的指令被接受，或回 null 而且確實不欠動作 |
| I9 固定盤面 | §4.3 每一列一個案例，各用 fallback、standard、easy 跑一次 | — | `applyCommand` 接受 |

- 步數上限預設 5,000，S7、S8 暫訂 8,000。看門狗 N 預設 60，S7 暫訂 80。各切片用實測校準，定稿值寫在開放切片的 PR。
- 每局在 2 s 以內（基線），CI 全部開放後約 28 局（8 個 profile × 人數 × mode）。每個劇本一個測試檔，timeout 120 s，沿用劇本 spec D11 的低資源作法。
- 比前幾版少的部分：
  - 不做每個 profile 150 個狀態的 fuzz。
  - 決定性重播只跑兩個劇本。
  - B-FAIR 只跑有隱藏資訊的劇本。
  - 發版種子從 10 降到 5。

### 7.2 Q2 門檻（發布閘門，profile 合計）

用發版的局數（每個 profile 10 或 20 局）一起判定，不逐局判定。計數由 harness 讀 `applyCommand` 回傳的事件（`params` 欄位），策略本身看不到這些事件。

| 劇本 | 門檻 | 基線 |
|---|---|---|
| S2 | ≥ 60% 的局有人拿到 `island.bonus` | 50% |
| S4 | ≥ 80% 的局有人拿到 `island.bonus` | 100% |
| S3 | ≥ 80% 的局有 `fog.revealed`；平均每局 ≥ 2 次 | 0 |
| S5 | 平均每局 `tribe.gift` ≥ 1.5 次；策略至少回答一次 `seafarers.harbor` | 0.7；會卡死 |
| S6 | ≥ 90% 的局有 `cloth.trade`；平均每局 ≥ 2.0 次 | 80%；1.7 |
| S7 | ≥ 80% 的局有 `warship.converted` | 無法完賽 |
| S8 | 平均每局 `wonder.built` ≥ 4 次 | 無法完賽 |
| S9 | ≥ 50% 的局有人拿到 `island.bonus` | 無法完賽 |

- **共同門檻**：在每個 profile 的發版局數中，easy 座位和 standard 座位各自至少送出一次該劇本的關鍵指令：
  - S2、S4、S9：付費 `build.ship`。
  - S3：一次會觸發 `fog.revealed` 的建造。
  - S5：一次拿到禮物的建造或移船。
  - S6：一次建立 `cloth.trade` 的建造。
  - S7：`warship.converted`。
  - S8：`wonder.choose`。
- **調整**：表列的值是初值。各切片可以依實測把門檻調低，但不能低於共同門檻，並在 PR 和 work record 記下實測值與理由（SB-D4 已授權放寬）。要連共同門檻都放掉，才需要再經使用者同意。

### 7.3 其他

- **server**：一個以 profile 參數化的測試。每個已開放的劇本建房、加入 easy 和 standard 座位、開始，讓 BotDriver 走完設置、擲出第一次骰。`botLevels` 是 `['easy', 'standard']`，尚未開放的劇本仍然回 `E_INVALID_BOT`。
- **Q3 bench**（只報告）：每個已開放的 profile（fixed，S9 用 variable）跑 `3p 1 standard vs 2 easy` 和 `4p 1 standard vs 3 easy`，各 30 局。
  - 報告勝率和公平份額、平均回合數、decide 平均與最大、保底次數，以及 §7.2 的機制計數。
  - soft target：standard 的勝率 ≥ 公平份額 + 10 pp。S6 的共同勝利，每位勝者記 1/k 勝（`bench/survey.ts` 已經這樣算）。
- **瀏覽器**：最後一個切片跑一次，桌面與手機各一組。
  - 大廳：劇本房可以加 easy／standard bot 座位。
  - 一桌 1 位真人加 bot 的 S7 開局，到 bot 改裝戰船。
  - 一桌 S2 打到結束。
  - 截圖照 SB-D5 處理。

## 8. 交付切片

一個切片一個 PR，都進 `release/v0.4.7`。SB0 先做，之後的切片彼此獨立，依劇本 spec 的 D11 最多同時進行 3 個。

| 切片 | 內容 | 開放 | 驗收 |
|---|---|---|---|
| SB0 | 共用部分：§4.3 全部的保底與 `setup`／`duty` 接手；§4.2 島嶼獎勵泛化（New Shores 逐指令不變）；N1、N2、N5；harness 的劇本 entry、種子數（§7.1）、事件計數；共用 fuzz 與 I9 檔；`responseCommands` 加 `pirate.gift`；`awards` 鉤子關掉 S6、S7 的最長道路 | 不開放任何劇本 | 保底下 8 個 profile 都不再卡死（Q1 的保底混座 0 拒絕）；SF／SFCK 既有測試和 Q2 數字不變；`pnpm verify` |
| SB1 | S2 和 S4：獎勵估值接上計畫，S4 的道路外地 | `four-islands`、`through-the-desert` | Q1、Q2（S2、S4） |
| SB2 | S9：港口放置策略 | `new-world` | Q1、Q2（S9） |
| SB3 | S3：探索計畫、`fog.choose`、B-FAIR | `fog-islands` | Q1、Q2、B-FAIR、決定性（S3） |
| SB4 | S5：禮物計畫、移船拿禮物、`harbor.place`、B-FAIR | `forgotten-tribe` | Q1、Q2、B-FAIR（S5） |
| SB5 | S6：部落計畫、第三個起始村落、偷布匹（`answerPending`，N5）、`cloth.robber` | `cloth-for-catan` | Q1、Q2（S6，含 variable） |
| SB6 | S8：認領、條件計畫、蓋層、endgame | `wonders-of-catan` | Q1、Q2（S8） |
| SB7 | S7：船線、戰船、進攻時機、`seven.steal`、`pirate.gift`、決定性 | `pirate-islands` | Q1、Q2、決定性（S7）。若太大就拆成 SB7a（船線與 frame）和 SB7b（戰船與進攻），只有 SB7b 開放 |
| SB8 | 收尾：Q3 bench 報告、瀏覽器證據、player notes、README 與截圖、work record 定稿 | — | §7.3 |

- **順序**：SB0 → SB1 → SB2 → SB3 → SB4 → SB5 → SB6 → SB7 → SB8，由低風險排到高風險。SB1–SB7 可以並行，但 SB6 和 SB7 最大，建議在前面的切片校準好 harness 之後再開始。
- **退路**（SB-D2）：發版前還沒過閘門的劇本不加進 `SUPPORTED_SCENARIOS`，SB8 的文件照實寫，留到下一版。
- **每個開放切片同步改的文件**：
  - `docs/FIDELITY.md` 該劇本的列，把「no bot seats」改成「easy and standard bot seats」。
  - `docs/SPEC.md` §4.9 的支援清單。
  - `support.test.ts` 的快照。
  - 劇本 spec §7.4 的「拒絕 bot」敘述，加註指向本 spec。

## 9. 需同步修改的文件

| 文件 | 修改 | 時機 |
|---|---|---|
| `docs/SPEC.md` §4.9 | 支援清單加上已開放的劇本 profile | 各開放切片 |
| `docs/FIDELITY.md` | 各劇本列的 bot 註記 | 各開放切片 |
| `docs/aegis/specs/2026-11-22-seafarers-scenarios.md` §7.4 | 加註：「電腦對手見 `2026-11-28-seafarers-scenario-bots.md`」 | SB0 |
| `docs/aegis/INDEX.md` | 本 spec 一列；work record 一列 | 本 PR；SB0 |
| `docs/aegis/work/2026-11-28-seafarers-scenario-bots.md` | 各切片的實測、定稿的門檻與參數、偏離 | SB0 起 |
| `RELEASING.md` | bot 閘門那段註明劇本 profile 在 `BOTS_SEEDS=10` 時只跑 5 個種子 | SB0 |
| player notes、README、`docs/screenshots/` | v0.4.7 的劇本 bot | SB8 |

## 10. 風險與未決問題

| # | 風險 | 處理 |
|---|---|---|
| R1 | S7 的全 bot 對局太長，或一直收復不了堡壘（看門狗） | 用 `W` 和發展牌權重調整；Q1 的步數上限和 N 在 SB7 定稿；仍過不了就走退路（SB-D2） |
| R2 | S8 沒有人能認領奇觀（條件沒達成），永遠不結束 | §5.7 的 `wonderSite` 計畫；Q1 看門狗把關；仍過不了就走退路 |
| R3 | 泛化島嶼獎勵時改到 New Shores 的決策 | SB-D7；SB0 以既有的決定性測試和 Q2 數字逐一比對 |
| R4 | S7 的騎士牌被 eager knights 拿去送出，被規則拒絕 | §4.3：以 `warshipTarget` 為準；I9 固定盤面測一個「沒有可改的船」的案例 |
| R5 | 低資源機器上 CI 時間變長 | §7.1 已減量；每個劇本一個檔、timeout 120 s；全量 verify 照舊在 Instabox 跑 |
| R6 | 實作中發現規則缺陷 | N4：另開 rules PR；bot 切片不繞過規則 |
| R7 | S6 布匹耗盡造成的共同勝利，讓 bench 的勝率失真 | `bench/survey.ts` 已經讓每位勝者記 1/k 勝（§7.3），bench 只要沿用 |

未決問題：無阻塞項。`W_STD`、`W_EASY`、各估值權重、S7 和 S8 的步數上限都屬於實作校準，在各切片定稿（§4.5、§7.1）。

## 11. 驗收總表

- 每個開放的劇本都通過 §7.1 的 Q1 和 §7.2 的 Q2（CI 1 個種子；發版 `BOTS_SEEDS=10` 時 5 個種子）。
- server 參數化測試通過；尚未開放的劇本仍然拒絕 bot 座位。
- `sf-new-shores-*` 和 `sf-ck-*` 的 bot 測試、決定性和 Q2 數字不變。
- `pnpm verify` 綠。
- SB8 附上 Q3 bench 報告和瀏覽器證據；文件（§9）和實際開放的劇本一致。
