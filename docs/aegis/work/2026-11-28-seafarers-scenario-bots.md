# 航海家其餘劇本的電腦對手（v0.4.7）：實作紀錄

本檔是諮詢性的工作紀錄，對應 [劇本 bot spec](../specs/2026-11-28-seafarers-scenario-bots.md) 與 [切片計畫](../plans/2026-11-29-seafarers-scenario-bots.md)。各切片的實測、定稿的門檻與參數、偏離都記在這裡。

**整體狀態（2026-12-02）**：SB0a–SB7b 全部合併進 `release/v0.4.7`，八個 Seafarers 劇本都已開放 easy 與 standard 的 bot 座位（`SUPPORTED_SCENARIOS` 含全部八個劇本）；hard 不提供。SB8（收尾：Q3 正式報告、瀏覽器證據、文件定稿）在分支 `feat/sf-bots-finish`，結果見檔尾「SB8：收尾」。各劇本的最終參數、門檻與發版閘門結果見該節的總表；延後到 v0.4.8 的項目與未經使用者確認的偏離也在那一節彙整。

| 切片 | 內容 | PR |
|---|---|---|
| P0 | v0.4.6 的 master merge 回 `release/v0.4.7` | #246 |
| SB0a | 回歸基準 golden 與測試基礎設施 | #247 |
| SB0b | 保底、安全與平台鉤子 | #248 |
| SB0c | 島嶼獎勵泛化 | #249 |
| SB1 | 開放四島群島（S2）與穿越荒漠（S4） | #250 |
| SB2 | 開放新世界（S9） | #251 |
| SB5 | 開放布匹產地（S6） | #252 |
| SB3 | 開放未知海域（S3） | #253 |
| SB4 | 開放世外部落（S5） | #254 |
| （周邊） | C&K 批次測試補上對局逾時；記錄 easy 禮物船上限與後續事項 | #255、#256 |
| SB6 | 開放卡坦奇觀（S8） | #257 |
| SB7a | S7 船線與 frame（不開放） | #258 |
| SB7b | 開放海盜巢穴（S7），最後一個劇本 | #259 |
| SB8 | 收尾 | 本分支，PR 編號待補 |

## SB0a：回歸基準與測試基礎設施（行為不變）

分支 `test/sf-scenario-baseline`。`packages/bots/src` 與 `packages/rules/src` 沒有任何修改。

### 內容

| 位置 | 內容 |
|---|---|
| `packages/bots/test/golden/sf-games.ts`、`record-sf.ts`、`sf-v046.json` | SF／SF+CK golden 的對局定義、錄製腳本（指令寫在檔頭）與 fixture |
| `packages/bots/test/sf-golden.test.ts` | 逐局比對步數、seq、勝者、結束原因、決策雜湊；登記在 `families.ts` 的 `seafarers` family |
| `packages/bots/test/harness.ts` | 劇本 profile 的種子數（`seedsFor` 內分派，呼叫端不必改）；`PROFILE_LIMITS` 8 筆暫訂值；`createWatchdog` 的可選 `progress`；`goldenMismatches` 的可選 fixture |
| `packages/bots/test/modules/types.ts` | `ModuleTestKit.progress?`（目前沒有 kit 提供，看門狗行為不變） |
| `packages/bots/test/policy-instrument.ts`（與 `.test.ts`） | 策略作答計數，包 `setup` 與 `answerFrame`；`answerPending` 隨 SB0b |
| `packages/bots/test/matrix.test.ts` | 劇本種子數的兩條斷言 |
| `packages/bots/bench/survey.ts`、`survey-records.ts`、`survey-merge.ts`（與兩個 `.test.ts`） | `--setup-mode`、§7.2 劇本事件與終局原因、策略作答表、decide 耗時與保底次數 |
| 文件 | `RELEASING.md` bot 閘門段落、劇本 spec §7.4 加註、本檔、`docs/aegis/INDEX.md` |

### golden 基準

- fixture 在本分支（head `613a15a`，把 master merge 進 `release/v0.4.7` 的 commit）錄製。`packages/bots/src` 相對計畫指定的 `9a068ae` 沒有差異；`packages/rules/src` 的差異是更名造成的註解、`modules/README.md` 與兩處版圖建構拋錯訊息的字樣。
- 範圍：4 個 profile × 各 2 個人數，每格是種子 1–6 加一局保底席（seat 1、種子 1，id 帶 `/fallback`），共 56 局，其餘座位 `mixedLevels`，完整對局；全部有勝者，0 拒絕、0 次「策略閒置、由保底代打」。開局模式取 harness 預設：兩個 3–4 人 profile 是 `fixed`，兩個 5–6 人 paired profile 是 `variable`。
- 耗時：錄製 36.8 s（56 局合計），單局最長約 1.6 s。沒有改用 checkpoint 雜湊。
- 擴充理由（2026-11-30 的審查，mutation 實測）：
  - 原本的 16 局（種子 1–2）抓不到拿掉 `plan.ts` 裡 `seaAccessValue` 的島嶼過濾（SB0c 要改的地方）；`sf-coast`、`sf-decisions` 的測試也抓不到。種子 5、6 人的種子 4、5 有 3 局會變，擴到 1–6 後 golden 失敗。
  - 保底的 `pending.moveRobber` 改取最後一格時，48 局策略局全部不變，只有 8 局保底席失敗。
  - 保底席沒有涵蓋的 duty：base 的偷牌由 `fallback.test.ts` 與 `golden-base` 守住，SF 的金礦順序由 `sf-duty.test.ts` 守住；SF 設置時「沒有合法道路才放船」改取最後一艘沒有測試抓到（推測 New Shores 走不到這條路，未證實）。
- 原本 16 局在擴充後逐欄不變；56 局同樣以 `9a068ae` 原始碼重錄過一次，逐位元相同（sha256 `a0f760e847fa7008bdafdfb200db93ee7975c651e37c1c8bb0e8b1c1026dfbb3`）。

### Q2 基準：SF（`sf-game.test.ts`）

表中「次數（局）」是全部局的合計，括號是該值大於 0 的局數。`paid` 是付費造船，`std`／`easy` 是該難度策略座位的付費造船，`gold` 是策略作答的 `gold.choose`，`moved` 是 standard 座位的移船。

預設 3 種子：

| profile／人數 | 步數 | paid | island bonus | std | easy | gold | moved | 單視窗最多指令 | 最長無創新高 |
|---|---|---|---|---|---|---|---|---|---|
| NS 3p | 1134 | 28 (3) | 9 (3) | 4 (1) | 24 (3) | 12 (2) | 1 (1) | 12 | 16 |
| NS 4p | 1103 | 33 (3) | 12 (3) | 14 (3) | 19 (3) | 18 (2) | 0 (0) | 10 | 11 |
| NS paired 5p | 1575 | 40 (3) | 13 (3) | 23 (3) | 17 (3) | 15 (2) | 3 (3) | 10 | 13 |
| NS paired 6p | 1388 | 48 (3) | 17 (3) | 25 (3) | 23 (3) | 11 (2) | 1 (1) | 9 | 14 |

`BOTS_SEEDS=10`：

| profile／人數 | 步數 | paid | island bonus | std | easy | gold | moved | 單視窗最多指令 | 最長無創新高 |
|---|---|---|---|---|---|---|---|---|---|
| NS 3p | 3418 | 88 (10) | 29 (10) | 26 (6) | 62 (10) | 18 (5) | 2 (2) | 12 | 28 |
| NS 4p | 4051 | 112 (10) | 40 (10) | 55 (10) | 57 (10) | 53 (8) | 1 (1) | 13 | 20 |
| NS paired 5p | 4817 | 126 (10) | 42 (10) | 65 (10) | 61 (10) | 85 (9) | 7 (6) | 10 | 13 |
| NS paired 6p | 5056 | 172 (10) | 55 (10) | 88 (10) | 84 (10) | 75 (9) | 3 (3) | 10 | 14 |

每個 profile 合計（Q2-3、Q2-4、Q2-5 的局數）：

| profile | 種子 | 局數 | std 付費造船局 | easy 付費造船局 | gold 局 | moved 局 |
|---|---|---|---|---|---|---|
| `sf-new-shores-2025` | 3 | 6 | 4 | 6 | 4 | 1 |
| `sf-new-shores-paired-2025` | 3 | 6 | 6 | 6 | 4 | 4 |
| `sf-new-shores-2025` | 10 | 20 | 16 | 20 | 13 | 3 |
| `sf-new-shores-paired-2025` | 10 | 20 | 20 | 20 | 18 | 9 |

### Q2 基準：SFCK（`sfck-game.test.ts`）

欄位：S1 付費造船局、S2 有島嶼加分的局、C2 有人改良到 3 級的局；`paid`、`bonus`、`gold`、`recruit`、`activate`、`plays`、`defended`、`metro` 是合計次數；`min` 是單局最少的 `knight.recruit`／`knight.activate`／`progress.play`。

預設 3 種子：

| profile／人數 | 步數 | 最大步數 | S1 | S2 | C2 | paid（std／easy） | bonus | gold | recruit | activate | plays | min | defended | metro | 最長無創新高 | 單視窗最多指令 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| SFCK 3p | 1118 | 428 | 3/3 | 3/3 | 3/3 | 29（9／20） | 10 | 10 | 11 | 22 | 42 | 2／3／9 | 4 | 4 | 25 | 11 |
| SFCK 4p | 1411 | 519 | 3/3 | 3/3 | 3/3 | 47（29／18） | 14 | 10 | 14 | 30 | 84 | 4／9／17 | 3 | 6 | 25 | 13 |
| SFCK paired 5p | 1689 | 800 | 3/3 | 3/3 | 3/3 | 50（20／30） | 15 | 25 | 22 | 45 | 127 | 6／14／20 | 2 | 6 | 12 | 15 |
| SFCK paired 6p | 2521 | 975 | 3/3 | 3/3 | 3/3 | 46（25／21） | 17 | 53 | 26 | 69 | 178 | 8／18／50 | 2 | 7 | 11 | 11 |

`BOTS_SEEDS=10`：

| profile／人數 | 步數 | 最大步數 | S1 | S2 | C2 | paid（std／easy） | bonus | gold | recruit | activate | plays | min | defended | metro | 最長無創新高 | 單視窗最多指令 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| SFCK 3p | 3866 | 581 | 10/10 | 10/10 | 9/10 | 102（36／66） | 33 | 29 | 38 | 84 | 173 | 2／3／5 | 15 | 9 | 26 | 13 |
| SFCK 4p | 4043 | 519 | 10/10 | 10/10 | 10/10 | 150（96／54） | 50 | 23 | 41 | 79 | 204 | 3／3／9 | 11 | 15 | 25 | 13 |
| SFCK paired 5p | 5292 | 804 | 10/10 | 10/10 | 10/10 | 116（58／58） | 39 | 66 | 63 | 127 | 302 | 4／10／8 | 4 | 22 | 14 | 15 |
| SFCK paired 6p | 7027 | 975 | 10/10 | 10/10 | 10/10 | 112（68／44） | 47 | 137 | 80 | 189 | 429 | 6／11／25 | 3 | 24 | 20 | 16 |

每個 profile 合計：

| profile | 種子 | S3 std | S3 easy | S4 gold 局 | chase | either 強盜／海盜 | self-pinned／可移船視窗 | 騎士在島嶼點 |
|---|---|---|---|---|---|---|---|---|
| `sf-ck-new-shores-2025` | 3（6 局） | 6 | 6 | 4 | 0 | 61／9 | 22／207 | 0 |
| `sf-ck-new-shores-paired-2025` | 3（6 局） | 6 | 6 | 6 | 0 | 75／8 | 5／362 | 8 |
| `sf-ck-new-shores-2025` | 10（20 局） | 20 | 20 | 14 | 0 | 184／30 | 28／594 | 0 |
| `sf-ck-new-shores-paired-2025` | 10（20 局） | 20 | 19 | 19 | 0 | 200／27 | 17／809 | 8 |

B-POLICY-SEA+K：3 種子 1352 次比對、其中 10 次騎士阻擋改變答案、檢查 153 個 `moveRobber` 決策；10 種子為 4062、113、442。

### 偏離

- 劇本種子函式的判定在原本 spec 的「`scenario` 不是 null 也不是 `new-shores`」之上，加上 `ruleModules` 含 `seafarers`。T&B 與 E&P 的 profile 也有 `scenario`，照字面判定會把它們的種子數從 3 降到 1。`matrix.test.ts` 一併斷言這些 profile 與 SF+CK 不受影響；審查列舉 registry 全部 profile，`BOTS_SEEDS` 未設、1、3、10 時只有 8 個劇本 profile 改變。接受此偏離（2026-11-30），spec §7.1 與計畫 SB0a 已改。
- golden 範圍超出原本 spec §4.2 的種子 1–2（見「golden 基準」），spec 與計畫已改。
- golden 另分出 `golden/sf-games.ts`（錄製與比對共用的對局定義），錄製腳本是 `golden/record-sf.ts`。
- `survey.ts` 的分片多了可選欄位（逐局 `cause`、`decideCount`、`decideTotalMs`、`decideMaxMs`、`idleFallbacks`；逐座位 `scenarioEvents`、`commandTotals`、`policyAnswers`；meta `setupMode`），只在 Seafarers profile 或指定 `--setup-mode` 時寫入；`--merge` 拒絕合併不同 `setupMode` 的分片。

### 驗證

- `survey.ts` 改用 `createBotPolicy(level, { modules })` 後，與 `613a15a` 的舊版以相同參數各跑一次（`sf-new-shores-2025` 3 人 6 局與 4 人 4 局、`sf-ck-new-shores-paired-2025` 6 人 3 局、`base-2025` 4 人 4 局），去掉新增欄位後逐局記錄相同。
- `--setup-mode fixed` 對 `sf-new-shores-2025` 跑一局：meta 與標題帶 `fixed`。該 profile 只支援 `fixed`，指定 `variable` 會被拒絕。選項改變開局另以 `base-2025` 確認（預設 `variable` 與 `fixed` 的起始頂點不同）。
- 開 PR 前的兩路唯讀審查（2026-11-30：對照計畫的合規審查、golden 與計數決定性的對抗審查）沒有發現改變 bot 決策的缺陷。修正了：golden 覆蓋不足、Q3 缺 decide 耗時與保底次數、`--setup-from naive` 時 naive 的 setup 決策被算成策略作答、`RELEASING.md` 過時註解。
- 審查指出、留給後續切片的覆蓋空洞：SFCK 的 `knight.chasePirate`、`sfckRobberTargets` 的 `pirate`／`robber` 分支、開局前出騎士移海盜在原本 16 局沒有走到（擴充後未重新量測）；海盜評分的覆蓋薄；`policy-instrument.test.ts` 只測 SF；`createWatchdog` 的 `progress` 沒有單元測試（第一個提供 `progress` 的切片補）。
- 最新 head 的 `pnpm verify` 結果寫在 PR 內文。

## SB0b：保底、安全與平台鉤子（不開放任何劇本）

分支 `feat/sf-scenario-fallback`。

### 內容

| 位置 | 內容 |
|---|---|
| `packages/rules/src/index.ts` | 只新增匯出：`bonusIslands`（N1）、四個 SF frame kind（`HARBOR_FRAME` 匯出成 `SF_HARBOR_FRAME`）與四個指令常數（N2） |
| `packages/bots/src/modules/seafarers/targets.ts`（新） | `robberTargets` fold：New Shores 原樣回傳、海盜巢穴回 `[]`、其他劇本與 hints 取交集 |
| `seafarers/duty.ts` | 迷霧、禮物港口、海盜獎勵、擲 7 偷牌的 frame，布匹產地的偷布匹與選強盜、新世界的放港口 |
| `seafarers/index.ts`、`plan.ts` | 掛上 fold、9 個 pacing 鍵、`pirate.gift` 回應指令；布匹產地與海盜巢穴 `longestRoad: false` |
| `modules/types.ts`、`heuristic.ts` | N5 `answerPending`；`BasePending` 移到合約匯出 |
| `base/duty.ts`、`heuristic.ts` | 偷牌先濾掉 `handSize = 0` 的候選 |
| 測試 | `sf-scenarios-{fallback,fixed,fuzz}.test.ts`、`sf-scenario-states.ts`、`seafarersScenarios` family；server 的 `seafarers-scenario-bots.test.ts` 與 `bot-helpers.ts` |

### 實測

- `sf-golden`、`golden-base` 0 差異。
- 偷牌過濾在布匹產地以外是 no-op：投影的 `handSize` 是 `totalCards`（含 C&K 商品）；偷牌候選只來自 base 的 `stealCandidates`（要求有牌，模組只會再縮小）與 SF 的海盜（只有布匹產地會列出 0 張手牌的人）。
- 開發中另跑過一次不提交的探測：8 個劇本 × 各 setup mode × 3、4 人 × 種子 1–5 × 兩種混座（策略與保底），800 步、看門狗關閉，共 340 局，0 拒絕、0 卡死。保底局裡沒有出現 `fog.choose`、`pirate.gift`、`cloth.steal`，這三個靠固定盤面與 fuzz。
- 本切片沒有劇本策略：standard 與 easy 在新 frame 上都退回保底。

### 偏離

- `sf-scenarios-fixed.test.ts` 另放三個鉤子案例（`awards`、New Shores 與海盜巢穴的 fold、未知 profile 不拋錯）。
- server 參數化測試多一列 New Shores 對照，讓「已開放」的流程（`botFirst`、BotDriver 走完設置並擲第一次骰）在還沒有劇本開放時也有測到。
- `liveSocket`、`humanStep` 移到 `packages/server/test/bot-helpers.ts`，`seafarers-bots.test.ts` 改為引用。

### 驗證

- 開 PR 前的雙審與最新 head 的 `pnpm verify` 結果寫在 PR 內文。

## SB0c：島嶼獎勵泛化（New Shores 逐指令不變）

分支 `feat/sf-island-bonus`。只改 `packages/bots`。

### 內容

| 位置 | 內容 |
|---|---|
| `seafarers/plan.ts` | `bonusIslandsAt`（讀 `profile.islandBonus` 與投影的 `home[self]`，以 rules 的 `bonusIslands` 判定）、`unclaimedIslandsAt`、`islandBonusVp`；船計畫與出海價值只在有島嶼獎勵時依獎勵島過濾 |
| `seafarers/actions.ts` | 立即聚落的加分改讀 `islandBonus.points` |
| `seafarers/setup.ts` | 地理候選與獎勵分分開；`IslandSite.islands`；`ISLAND_VP_VALUE` 換成 `islandVpValue(rule) = 3 × points`；New Shores 以外的 `islandSetupBonus` 排除自身、鄰點與（只排除 home 或沒有獎勵時）同島的點 |
| 測試 | `sf-islands-parity.test.ts`（新）；`sf-frames.test.ts` 的 VP 案例改依 `profile.islandBonus`，以路口比對 |

`ISLAND_BONUS_VP` 保留匯出（`sf-decisions.test.ts` 對照用），估值不再讀它。`bandit.ts` 與 SF+CK 的 `chase`、`rescore`、`setup` 沒有修改。

### 實測

- `sf-golden`、`golden-base` 0 差異；`sf-decisions`、`sfck-strategy` 的期望值未改。
- Q2：`sf-game.test.ts`、`sfck-game.test.ts` 以 3 種子與 `BOTS_SEEDS=10` 各跑一次（各 23/23 通過），輸出的計數與上面 SB0a 的各表逐欄相同。
- 新測試以 mutation 確認會失敗：船計畫改回依島編號過濾、拿掉設置加權的排除條件、立即聚落固定乘 2、home 未投影時用空 home。

### 偏離

- `setupShipScore`（設置時的路或船）也套用「New Shores 與 `skip: 'main'` 以外，排除與聚落同島的點」。計畫只列了 `islandSetupBonus`；地理候選放寬後，不排除的話朝自己島上海岸放船也會得到分數。New Shores 的值不變（golden）。

### 驗證

- 最新 head 的 `pnpm verify` 結果寫在 PR 內文。

## SB1：開放四島群島（S2）與穿越荒漠（S4）

分支 `feat/sf-bots-islands`，基準 `a37cb74`（含 SB0a #247、SB0b #248、SB0c #249）。

### 內容

| 位置 | 內容 |
|---|---|
| `seafarers/scenarios/islands.ts`（新） | `seafarers.bonusRoadSettlement`（只在 `through-the-desert`）：沿 base 道路 BFS 到還有加分可領的空點；價值＝base 聚落值（依道路數打折）＋`rule.points` × 未領的獎勵島數（不打折） |
| `seafarers/plan.ts`、`actions.ts` | 新計畫接在島嶼、沿海計畫之後；`planStep` 與沿海聚落共用 `roadSettlementStep`；免費道路的計畫種類清單加上它 |
| `seafarers/index.ts` | `SUPPORTED_SCENARIOS` 加 `four-islands`、`through-the-desert` |
| `seafarers/bandit.ts` | 註解的 `ISLAND_VP_VALUE` 改成 `islandVpValue`（#249 審查項） |
| 測試 | `sf-four-islands.test.ts`、`sf-through-the-desert.test.ts`（新）與共用走法 `sf-scenario-game.ts`；`sf-islands-parity.test.ts` 補 `setupShipScore` 的同島排除（S2、S9）與 S4 開局加權的鄰點排除（#249 審查項）；`families.ts`、`support.test.ts`、`sf-duty.test.ts` 同步 |
| server 測試 | `seafarers-scenario-bots.test.ts` 的 S2、S4 改成可加入；`bots.test.ts`、`seafarers-scenarios-registry.test.ts`、`seafarers-four-islands.test.ts`、`seafarers-through-the-desert.test.ts` 同步 |
| 文件 | `docs/SPEC.md` §4.9、§5.7（含矩陣兩列）、`docs/API.md`、`docs/FIDELITY.md`（S2、S4）、劇本 spec §1 非目標與 §7.4 |

S2 沒有新策略：設置沿用 `seafarersSetupScore`，非 home 島走 SB0c 泛化的船計畫。第一版不加「第 2 輪與第 1 輪同島」的加權。

### 實測

- `sf-golden`、`golden-base` 0 差異，fixture 未重錄。
- CI 種子數（每組 1 個，各 4 局）的 Q1 全過。`paid` 是策略付費造船次數：

| profile／人數／setup | 步數 | 最長無創新高 | `island.bonus` | std paid | easy paid |
|---|---|---|---|---|---|
| S2 3p fixed | 306 | 13 | 1 | 4 | 1 |
| S2 3p variable | 322 | 14 | 2 | 2 | 11 |
| S2 4p fixed | 309 | 11 | 1 | 1 | 3 |
| S2 4p variable | 274 | 13 | 2 | 7 | 3 |
| S4 3p fixed | 475 | 18 | 5 | 3 | 4 |
| S4 3p variable | 155 | 11 | 4 | 7 | 0 |
| S4 4p fixed | 336 | 12 | 5 | 5 | 0 |
| S4 4p variable | 285 | 15 | 6 | 7 | 2 |

- 合計：S2 有加分的局 4／4、付費造船 std 14、easy 18；S4 4／4、std 22、easy 6。
- 新測試以 mutation 確認會失敗：拿掉 `setupShipScore` 的同島排除、拿掉 `islandSetupBonus` 的鄰點排除、拿掉新計畫的劇本條件／加分值／已領過濾、從 `scoreExtras`、`planStep`、免費道路清單各拿掉新計畫。

### 發版閘門與校準（2026-11-30）

以下在實作 commit `3930793` 上量測；Q1／Q2 另在 `ca2d057`（之後只多了 `PROFILE_LIMITS` 註解、`sf-through-the-desert.test.ts` 的固定盤面案例、rules 一處註解與本紀錄）重跑一次，結果相同。沒有調整任何策略或門檻。

指令：

```bash
BOTS_SEEDS=10 pnpm --filter @katan/bots exec vitest run test/sf-four-islands.test.ts test/sf-through-the-desert.test.ts --maxWorkers 2
```

`ca2d057` 上 2 檔 22 passed、0 skipped（`3930793` 上是 17 passed，差在之後補的 5 個固定盤面案例；加 `--silent=false --disableConsoleIntercept` 才看得到計數表）。每個 profile 是 3、4 人 × fixed／variable × 種子 1–5 共 20 局，Q1 全過。

Q2（profile 合計）：

| profile | 有 `island.bonus` 的局（門檻） | std 付費造船次數 | easy 付費造船次數（共同門檻：兩者各 ≥ 1） | 最多步數 | 最長無創新高 |
|---|---|---|---|---|---|
| S2 | 19／20 = 95%（≥ 60%） | 83 | 72 | 437 | 18 |
| S4 | 20／20 = 100%（≥ 80%） | 79 | 59 | 475 | 20 |

`PROFILE_LIMITS` 定稿：兩個劇本都是 5,000 步、N=60（與暫訂值、預設值相同）。另用不提交的暫存腳本跑同樣四組的種子 1–30（每個 profile 120 局，`mixedLevels`）：全部由達到目標分終局，0 拒絕、0 卡死、看門狗未觸發、0 次保底代打、守恆通過、沒有殘留 pending。腳本不含 B-POLICY-SEA、非行動者指令與配件數檢查。

| profile | 步數（中位數／p95／最多） | 最長無創新高（中位數／p95／最多） | 單視窗最多指令 |
|---|---|---|---|
| S2 | 327／465／626 | 13／21／35 | 12 |
| S4 | 347／501／615 | 13／20／24 | 14 |

Q3（只報告）：`bench/survey.mjs 30 --profile <id> --players <n> --roles standard:easy --setup-mode fixed --trajectory`，game 0–29（種子自 10000 起）。120 局全部由達到目標分終局，0 problems。

| profile／人數 | standard 勝率（95% CI） | 公平份額 | 平均回合 | decide 平均／最大（ms） | 保底次數 | 有 `island.bonus` 的局（總次數） | 付費造船總次數（std／easy 有造船的局） |
|---|---|---|---|---|---|---|---|
| S2 3p | 86.7%（70.3–94.7） | 33.3% | 24.3 | 0.085／73.9 | 0 | 21／30（26） | 105（19／24） |
| S2 4p | 56.7%（39.2–72.6） | 25.0% | 22.5 | 0.064／78.7 | 0 | 30／30（83） | 246（27／30） |
| S4 3p | 83.3%（66.4–92.7） | 33.3% | 26.0 | 0.077／63.2 | 0 | 30／30（118） | 192（30／29） |
| S4 4p | 50.0%（33.2–66.8） | 25.0% | 20.8 | 0.057／62.9 | 0 | 30／30（153） | 327（28／30） |

- 四組的 standard 勝率都達到 soft target（公平份額 + 10 pp）。
- S2 4p 依 standard 所坐座位的勝率是 87.5%、62.5%、57.1%、14.3%（座位 1–4，各 7–8 局；同質性卡方 p = 0.040）。每格樣本小，只記錄，沒有據此調整。
- S2 3p fixed 有加分的局是 70%，低於發版局合計的 95%，仍高於 60% 門檻。
- 策略作答：設置的聚落由模組策略回答（standard、easy 全部），S4 的 `gold.choose` 也是（std 189、easy 140，全部由策略回答）。

`3930793` 之後的 tree 另跑 `sf-golden`、`golden-base`、`matrix`：3 檔 39 passed（golden 0 差異，fixture 未重錄）。最新 head 的 `pnpm verify` 結果寫在 PR 內文。

### 偏離與待辦

- 兩個劇本測試檔共用的 B-GAME 與 B-POLICY-SEA 放在 `sf-scenario-game.ts`，之後的開放切片可以沿用。
- `scenarios/islands.ts` 與 `plan.ts` 互相 import：只在函式內使用對方的匯出，模組載入時不取值。
- 計畫 §3 清單之外，一併改了 `docs/SPEC.md` 矩陣的 S2、S4 兩列與劇本 spec §1 的非目標敘述，避免文件互相矛盾。`docs/FIDELITY.md` 的「fixed setup」照切片計畫留給 SB8。

## SB2：開放新世界（S9）

分支 `feat/sf-bots-new-world`，基準 `ccf21da`（含 SB0a–SB0c、SB1：#247–#250）。

### 內容

| 位置 | 內容 |
|---|---|
| `seafarers/scenarios/world.ts`（新） | 設置 `harbor` 階段的策略：邊兩端路口的加權點值相加，2:1 港口再加兩端碰到的格（每格一次）裡同種資源的點數（權重 1）；standard 取最高分，easy 由 `turn.pick` 的 topK 3。合法的邊只讀 `targets['world.harbor']`，不讀港口池 |
| `seafarers/setup.ts` | `seafarersSetup` 依 `setup.stage === 'harbor'` 分派到上面的策略；`building`、`road` 階段不變 |
| `seafarers/index.ts` | `SUPPORTED_SCENARIOS` 加 `new-world` |
| `packages/rules/src/index.ts` | 只補匯出 `canRegenerate`（N9） |
| `packages/server/src/bot-driver.ts` | `evaluate` 對 `world.harbor` 用 `canRegenerate(state)` 算 `firstHarbor`，`delayFor` 據此改用 8,000 ms（乘 `delayScale`） |
| `packages/server/src/game.ts` | `tryApplyRegenerate` 在寫入與 `publish` 之後呼叫 `notifyCommitted`（`actorId` 是讓同意到齊的玩家、`commandId` 是提案 id）；未全員同意或重抽失敗時不通知。仍在對局鎖內，與 `submit` 的順序相同 |
| bots 測試 | `sf-new-world.test.ts`（新）：B-GAME、B-POLICY-SEA、Q2、放港口／島嶼加分／起始村落的 I9；`sf-scenario-game.ts` 加可選的 `countStrategy`；`families.ts`、`support.test.ts`、`sf-duty.test.ts` 同步 |
| server 測試 | `seafarers-bots.test.ts` 的 `seaGame` 加 `setupMode`、`botFirst`、`guests`，並加三條重抽窗口案例；`botFirst` 移到 `bot-helpers.ts`；`seafarers-scenario-bots.test.ts` 的 S9 改成可加入；`bots.test.ts`、`seafarers-scenarios-registry.test.ts`、`seafarers-new-world.test.ts` 同步 |
| 文件 | `docs/SPEC.md` §4.9（含節奏一條）、§5.7（含矩陣 S9 列）、`docs/API.md`（支援清單與重抽一節）、`docs/FIDELITY.md`（S9） |

起始村落沒有新策略：沿用 `seafarersSetupScore`。重啟後排程器的計時從頭算起，第一個港口還沒放下時窗口重新開始，不需要持久化任何狀態。

### 實測

- `sf-golden`、`golden-base` 0 差異，fixture 未重錄。
- CI 種子數（種子 1，3、4 人各一局，variable）的 Q1 通過：3p 335 步、最長無創新高 28 次擲骰；4p 517 步、13 次。策略放下的 `world.harbor` 20／20。種子 1 是單一陸塊，這兩局拿不到島嶼加分，也沒有造船。
- 新測試以 mutation 確認會失敗：
  - bots：拿掉 `harbor` 分派、拿掉 2:1 相符加分、拿掉路口點值、easy 改成永遠取最高分、拿掉島嶼加分估值、第 2 輪改用 `setupSpotScore`。
  - server：拿掉 `tryApplyRegenerate` 的通知（尾端重抽案例在重抽後 10 ms 就送出而失敗）、拿掉長延遲（三條都失敗）、每個 `world.harbor` 都用長延遲（第二個港口的上限失敗）。

### 發版閘門與校準（2026-11-30）

以下在實作 commit `a6cbcb3` 上量測。沒有調整任何策略或門檻。

指令：

```bash
BOTS_SEEDS=10 pnpm --filter @katan/bots exec vitest run test/sf-new-world.test.ts --maxWorkers 2 --testTimeout 120000 --silent=false --disableConsoleIntercept
```

1 檔 10 passed、0 skipped。profile 是 3、4 人 × variable × 種子 1–5 共 10 局，Q1 全過（含 B-POLICY-SEA）。

Q2（profile 合計）：

| 指標 | 實測 | 門檻 |
|---|---|---|
| 策略放下的 `world.harbor` | 100／100 = 100% | ≥ 90% |
| 分母局（至少一座島不在某位玩家 home 裡）中，有人拿到 `island.bonus` | 4／6 = 66.7% | ≥ 50% |
| 付費造船次數 standard／easy | 11／6 | 共同門檻：各 ≥ 1 |

| 種子 | 版圖各島格數 | 在分母內 | `island.bonus` 次數 3p／4p | 付費造船（std／easy）3p；4p |
|---|---|---|---|---|
| 1 | 23 | 否 | 0／0 | 0／0；0／0 |
| 2 | 22、1 | 是 | 0／0 | 0／0；0／1 |
| 3 | 18、5 | 是 | 1／1 | 0／2；0／3 |
| 4 | 2、18、3 | 是 | 1／1 | 5／0；6／0 |
| 5 | 23 | 否 | 0／0 | 0／0；0／0 |

最多步數 517、最長無創新高 28 次擲骰（都和 CI 種子 1 相同）。

`PROFILE_LIMITS` 定稿：5,000 步、N=60（與暫訂值、預設值相同）。另用不提交的暫存腳本跑 3、4 人 × 種子 1–30 共 60 局（`mixedLevels`、variable）：全部由達到目標分終局，0 拒絕、0 卡死、看門狗未觸發、0 次保底代打、守恆通過、沒有殘留 pending、非行動者指令與配件數檢查 0 違規。腳本不含 B-POLICY-SEA。

| 範圍 | 步數（中位數／p95／最多） | 最長無創新高（中位數／p95／最多） | 單視窗最多指令 | 策略 `world.harbor` | 分母局中拿到加分 |
|---|---|---|---|---|---|
| 60 局 | 369.5／463／517 | 13／24／28 | 11 | 600／600 | 27／48 = 56.3% |
| 3p 30 局 | 367／495／505 | 14／25／28 | 11 | 300／300 | 11／24 = 45.8% |
| 4p 30 局 | 375.5／463／517 | 12／24／24 | 11 | 300／300 | 16／24 = 66.7% |

- 60 局裡 12 局是單一陸塊（不在分母內，也沒有任何加分）；付費造船 std 91、easy 51。
- 加分比例在大樣本只比門檻高約 6 個百分點，3 人局單獨看低於 50%。閘門以發版局的 profile 合計判定（spec §7.2），發版分母只有 6 局，所以沒有依此調整；之後改到出海或開局估值時要重量。

Q3（只報告）：`bench/survey.mjs 30 --profile sf-new-world-2025 --players <n> --roles standard:easy --setup-mode variable --trajectory`，game 0–29（種子自 10000 起）。60 局全部由達到目標分終局，0 problems。

| 人數 | standard 勝率（95% CI） | 公平份額 | 平均回合 | decide 平均／最大（ms） | 保底次數 | 有 `island.bonus` 的局（總次數） | 付費造船總次數（std／easy 有造船的局） | 策略 `world.harbor`（std；easy） |
|---|---|---|---|---|---|---|---|---|
| 3p | 40.0%（24.6–57.7） | 33.3% | 27.4 | 0.086／66.1 | 0 | 11／30（19） | 59（10／12） | 100／100；200／200 |
| 4p | 36.7%（21.9–54.5） | 25.0% | 21.9 | 0.065／78.1 | 0 | 16／30（24） | 85（14／15） | 76／76；224／224 |

- soft target（公平份額 + 10 pp）：4p 達到（+11.7 pp）；3p 未達（+6.7 pp，目標 43.3%）。30 局的信賴區間涵蓋公平份額。Q3 不擋發布，沒有據此調整。
- 「有 `island.bonus` 的局」的分母是全部 30 局（含拿不到加分的版圖），與 Q2 的分母不同。
- standard 依所坐座位的勝率沒有看出差異（同質性卡方 3p p = 0.66、4p p = 0.87；每格 7–10 局）。

定稿註解之後的 tree（只改 `harness.ts` 的註解與條目位置）重跑上面的發版指令，計數相同；另跑 `sf-golden`、`golden-base`、`matrix`：3 檔 39 passed（golden 0 差異，fixture 未重錄），`@katan/bots` 的 `tsc --noEmit` 通過。最新 head 的 `pnpm verify` 結果寫在 PR 內文。

### 偏離

- 尾端重抽的 server 案例不靠抓時間點：包住 `GameCoordinator.submit`，在 Bot 第一次送 `world.harbor`（計時已走完）時先透過 HTTP 完成重抽，再放行原指令。這一刻在窗口九成以後，原指令得到 `E_STALE_REVISION`，之後斷言下一次送出不早於重抽時刻加一整段延遲。舊計時器在重抽後才醒來的路徑由同一個重新計時涵蓋，沒有另做靠時間點的案例。
- server 案例的 `delayScale` 是 0.75（窗口 6 秒）；另外多做了重啟後窗口重新開始的案例。
- `delayFor` 的 `firstHarbor` 是可省略的選項（預設 false），既有的節奏測試不必改。

## SB5：開放布匹產地（S6）

分支 `feat/sf-bots-cloth`，基準 `4333486`（含 SB0a–SB0c、SB1、SB2：#247–#251）。

### 內容

| 位置 | 內容 |
|---|---|
| `seafarers/scenarios/cloth.ts`（新） | 小島的 `siteBlocked`；部落計畫 `seafarers.tribe` 與它的下一步；`answerPending`（偷布匹）；variable 開局的選強盜；`onTribeRoute`（移船保護）。全部以 `scenario === 'cloth-for-catan'` 為條件 |
| `seafarers/plan.ts` | 掛上 `siteBlocked`、部落計畫（排在其他模組計畫之後）與 `planStep` |
| `seafarers/actions.ts` | 免費路線照部落計畫的下一艘船，離部落的遠近也列入其他船的分數；移船不拆通往部落的半途航線 |
| `seafarers/bandit.ts` | 偷一次的價值依對手逐一計，取最高者：偷牌會偷他的布匹時（`cloth.ts` 的 `stealsCloth`，與 `answerPending` 共用）是 0.5 VP，湊成自己或拆掉對方一對時 1 VP（換成點數用 `1 / PIP_VALUE`），否則是手牌的價值；布匹產地的 easy 也移海盜 |
| `seafarers/setup.ts`、`index.ts` | `robber` 階段分派；掛上 `answerPending`；`SUPPORTED_SCENARIOS` 加 `cloth-for-catan` |
| `base/setup.ts` | `setupSpotScore` 加可選的 `blockedHex`；起始資源加分在布匹產地只給第三個村落（`setup.third`），其他劇本照舊看 `round === 2` |
| `packages/rules/src/index.ts` | 只補匯出 `CFC_SMALL_ISLANDS` |
| bots 測試 | `sf-cloth-for-catan.test.ts`（新）：B-GAME、B-POLICY-SEA、Q2、固定盤面；`sf-scenario-game.ts` 加可選的 `kits`、`sampleProblems`；`sf-scenarios-fixed.test.ts` 兩個偷牌案例固定行動者的布匹數（讓劇本策略不插手）；`families.ts`、`support.test.ts`、`sf-duty.test.ts` 同步 |
| server 測試 | `seafarers-scenario-bots.test.ts` 的 S6 改成可加入，variable 另外斷言起始座位的 bot 提交 `cloth.robber`；`bots.test.ts`、`seafarers-scenarios-registry.test.ts`、`seafarers-cloth-for-catan.test.ts` 同步 |
| 文件 | `docs/SPEC.md` §4.9、§5.7（含矩陣 S6 列）、`docs/API.md`、`docs/FIDELITY.md`（S6） |

參數（沿用實作值；發版閘門一次通過，校準時沒有依對局調整）：

- 剩餘回合數 =（目標分 − 領先者公開分數）× `ROUNDS_PER_VP`（2），下限 `MIN_ROUNDS_LEFT`（2）。spec §5.5 沒有給估法。
- 部落計畫的 `immediate`：只差 1 艘船、而且自己的布匹是單數（這 1 枚立即湊成 1 分）。
- 偷布匹的人選：先拆別人的一對，再看公開分數、布匹數；easy 由 `turn.pick` 的 topK 3 挑。「領先者」是公開分數最高的對手（同分都算）。

### 實測（校準前，`6823a73`）

- `sf-golden`、`golden-base` 0 差異，fixture 未重錄。
- 已開放與其他 Seafarers 劇本行為不變：以不提交的暫存腳本在 `4333486` 與本分支各跑四島群島、穿越荒漠、新世界、New Shores、未知海域 × 3、4 人 × 各 setup mode × 種子 1–4（最多 700 步），64 局的決策雜湊逐局相同。
- CI 種子數（種子 1，3、4 人 × fixed／variable）的 Q1 通過：

| 人數／setup | 步數 | 最長無創新高 | `cloth.trade`（`gained > 0`） | 建立關係的造船／移船 std／easy |
|---|---|---|---|---|
| 3p fixed | 334 | 12 | 6 | 4／2 |
| 3p variable | 358（`46bcf29`：383） | 21 | 5 | 1／4 |
| 4p fixed | 326 | 7 | 9 | 6／3 |
| 4p variable | 264 | 8 | 6 | 5／1 |

- 移船保護的量測（暫存腳本，3、4 人 × fixed／variable × 種子 1–5 共 20 局）：沒有保護時 18 次移船有 12 次讓該座位最好的部落航線變長（原本的移船只保護島嶼計畫的路徑）；加上 `onTribeRoute` 後移船 4 次、變長 0 次，`cloth.trade` 135 → 140，20 局都有 `cloth.trade`、全部終局（1 局 `clothExhausted`）。
- 新測試以 mutation 確認會失敗（逐一破壞後 `sf-cloth-for-catan.test.ts` 失敗，再還原）：拿掉 `siteBlocked`、部落計畫、`planStep`、免費路線的兩處、移船保護；部落計畫的劇本條件、已連上／沒布匹的過濾、分母人數、產量上限、建立時的 1 枚、easy 船數、`immediate`、通路網路；`answerPending` 的掛載、湊對、拆對、領先者條件、沒有手牌、交還 base、人選排序、劇本條件；選強盜的分派、忽略 `blockedHex`、分數反向、同分順序；第三個村落的判斷（改看 `round`、其他劇本也看 `third`）；布匹的 raid 計分（拿掉、固定 0.5、少湊對、少拆對、要求手牌、劇本條件）；easy 移海盜的限制（恢復、全部解除）。
- `c339f9e` 追加的 mutation（逐一破壞後同一檔失敗，再還原）：不沿 `detached` 的船走；把它們當起點；沿它們走時不看 `moving`、不看對手建築；每一層擴張後不再補走；路徑不濾掉既有的船；移船保護不傳 `detached`。
- `46bcf29` 追加的 mutation（逐一破壞後同一檔失敗，再還原）：`stealsCloth` 的「候選人都沒有手牌」只看有布匹的人選（`pending.candidates` 換成 `victims`）；領先者的計算含自己；拿掉領先者條件；raid 評分不經 `stealsCloth`；raid 的候選人只列有布匹的對手。

### 發版閘門與校準（2026-11-30）

發版指令、Q2 與 Q3 在 `46bcf29`（raid 評分改用偷牌判斷，見下面的「偏離與待辦」）於 2026-12-01 重新量測；120 局的表與 `PROFILE_LIMITS` 的定稿是在原本的實作 commit `6823a73` 上量測，沒有重跑。校準本身沒有調整任何策略、參數或門檻。

指令：

```bash
BOTS_SEEDS=10 pnpm --filter @katan/bots exec vitest run test/sf-cloth-for-catan.test.ts --maxWorkers 2 --testTimeout 120000 --silent=false --disableConsoleIntercept
```

1 檔 48 passed、0 skipped。profile 是 3、4 人 × fixed／variable × 種子 1–5 共 20 局，Q1 全過（含 B-POLICY-SEA）：19 局達到目標分、1 局 `clothExhausted`（4p fixed 種子 4）。

Q2（profile 合計）：

| 指標 | 實測 | 門檻 | 基線（spec §7.2） |
|---|---|---|---|
| 有 `cloth.trade`（`gained > 0`）的局 | 20／20 = 100% | ≥ 90% | 80% |
| 平均每局 `cloth.trade`（`gained > 0`） | 140／20 = 7.0 | ≥ 2.0 | 1.7 |
| 建立關係的造船／移船次數 standard／easy | 64／76 | 共同門檻：各 ≥ 1 | — |

| 人數／setup（各 5 局） | `cloth.trade` | 單局最少 | 建立關係的造船／移船 std／easy |
|---|---|---|---|
| 3p fixed | 31 | 4 | 9／22 |
| 3p variable | 27 | 3 | 10／17 |
| 4p fixed | 46 | 7 | 23／23 |
| 4p variable | 36 | 4 | 22／14 |

最多步數 467、最長無創新高 21 次擲骰。

`PROFILE_LIMITS` 定稿：5,000 步、N=60（與暫訂值、預設值相同）。另（`6823a73`）用不提交的暫存腳本跑 3、4 人 × fixed／variable × 種子 1–30 共 120 局（`mixedLevels`）：全部終局，0 拒絕、0 卡死、看門狗未觸發、0 次保底代打、資源守恆通過、終局時布匹總數（供應堆＋部落＋玩家）都是 50、沒有殘留 pending、非行動者指令與配件數檢查 0 違規。腳本不含 B-POLICY-SEA。

| 範圍 | 終局：目標分／`clothExhausted` | 步數（中位數／p95／最多） | 最長無創新高（中位數／p95／最多） | 單視窗最多指令 | 有 `cloth.trade` 的局／總次數 | 建立關係的造船／移船 std／easy |
|---|---|---|---|---|---|---|
| 120 局 | 105／15（87.5%／12.5%） | 290／413／455 | 9／18／25 | 12 | 120／838 | 448／390 |
| 3p fixed 30 局 | 28／2 | 276.5／370／371 | 9.5／17／20 | 10 | 30／196 | 96／100 |
| 3p variable 30 局 | 28／2 | 275.5／358／363 | 11／21／21 | 11 | 30／186 | 106／80 |
| 4p fixed 30 局 | 24／6 | 302／413／423 | 8／22／25 | 12 | 30／233 | 118／115 |
| 4p variable 30 局 | 25／5 | 305.5／447／455 | 9／16／18 | 12 | 30／223 | 128／95 |

- 120 局都沒有共同勝利。
- 策略作答：variable 的 `cloth.robber` 60／60、`cloth.steal` 165／165。

Q3（只報告）：`bench/survey.mjs 30 --profile sf-cloth-for-catan-2025 --players <n> --roles standard:easy --setup-mode fixed --trajectory`，game 0–29（種子自 10000 起）。60 局全部終局，0 problems；3p 29 局達到目標分、1 局 `clothExhausted`，4p 28／2。

| 人數 | standard 勝率（95% CI） | 公平份額 | 平均回合 | decide 平均／最大（ms） | 保底次數 | `cloth.trade` 總次數（有的局；std／easy 有的局） | 付費造船總次數（std／easy 有造船的局） | 策略 `cloth.steal`（std；easy） |
|---|---|---|---|---|---|---|---|---|
| 3p | 63.3%（45.5–78.1） | 33.3% | 22.3 | 0.118／72.2 | 0 | 173（30；24／23） | 402（27／25） | 11／11；29／29 |
| 4p | 33.3%（19.2–51.2） | 25.0% | 18.4 | 0.063／72.6 | 0 | 220（30；17／26） | 519（20／28） | 4／4；38／38 |

- soft target（公平份額 + 10 pp）：3p 達到（+30.0 pp）；4p 未達（+8.3 pp，目標 35.0%）。Q3 不擋發布，沒有據此調整。
- 座位順序的勝率偏差：4p 座位 1–4 是 16.7%、6.7%、23.3%、53.3%（均勻分布卡方 p = 0.0023）；3p 是 33.3%、20.0%、46.7%（p = 0.20）。standard 依所坐座位的勝率：3p 80.0%、30.0%、80.0%（同質性卡方 p = 0.028），4p 37.5%、12.5%、14.3%、71.4%（p = 0.062）；每格 7–10 局。fixed 盤面每局相同，成因沒有分析，只記錄。
- 改 raid 評分之前（`6823a73`）同一指令的 standard 勝率是 3p 66.7%、4p 33.3%；30 局的樣本分辨不出這個差異。

`6823a73` 定稿註解之後的 tree（只改 `harness.ts` 的註解與條目位置）重跑當時的發版指令，計數表逐欄相同；另跑 `sf-golden`、`golden-base`、`matrix`：3 檔 39 passed。`46bcf29` 的內容另跑 `sf-cloth-for-catan`（CI 種子數）、`sf-golden`、`golden-base`：3 檔 64 passed、1 skipped（golden 0 差異，fixture 未重錄），`@katan/bots` 的 `typecheck`（含 bench）通過。`matrix` 沒有在 `46bcf29` 重跑；開 PR 前的雙審與最新 head 的驗證結果寫在 PR 內文。

### PR 審查後的修正（`c339f9e`，2026-12-01）

- 發版指令重跑：1 檔 52 passed，20 局的計數表與上面逐欄相同（20／20、140 次、64／76、最多 467 步、最長無創新高 21）。Q3 與 120 局表沒有重跑：發版閘門的 20 局裡沒有任何計數改變。
- 與規則端的暴力比對（唯讀 agent、暫存腳本，不提交；固定種子產生的 1,600 盤、12,317 個部落案例，盤面含對手切斷與留空隙）：新版部落計畫在暴力搜尋 4 艘（easy 3 艘）內接得上的案例全部給出最少船數，每艘依序合法、放完最後一艘才建立關係；舊版（`d92db59`）在 standard 漏掉 1,113 個、多算 224 個。10,673 次 `onTribeRoute` 檢查與規則端一致；不傳 `detached` 時 `searchShips` 的輸出與 `4333486` 相同。沒有涵蓋：船的存量少於上限、一次傳入多個計畫的 `onTribeRoute`。

### 偏離與待辦

- 部落計畫的船路徑只從「沿自己的船接得到自己建築」的網路出發（規則端的通路不穿過別人的建築）。接不回建築的船（被對手建築切斷）不當起點，但新船接上它之後可以沿著它走、不花新船（`searchShips` 的 `detached`，只有布匹產地傳入），移船保護用同一份路徑。這是 PR #252 的 Codex P2（原本把這些船當成別人占住的邊，會多算船數或漏掉計畫），在 `c339f9e` 修正。
- 移船保護（`onTribeRoute`）不在計畫的 SB5 清單內，理由見上面的量測。移船仍只朝島嶼計畫移，不會主動朝部落移。
- 移船保護只看目前的部落計畫，也就是分數前 3 名（`PLANS_KEPT`）：排在後面、已蓋一半的部落航線不受保護（島嶼計畫的保護是同樣的截斷）。船的存量用完時部落計畫是空的，移船保護同樣看不到部落航線。兩者是推送前審查讀碼指出的條件，實際發生次數沒有量測。
- 免費路線與其他船的接近分數也把部落計畫算進去（比照 SB1 把新計畫加進免費道路清單）。
- 為了不在 bot 端重抄小島編號，多了一個 rules 匯出（`CFC_SMALL_ISLANDS`），規則行為不變。
- 海盜評分的「自己的航線」仍只看島嶼聚落計畫，沒有算部落航線：同一支暫存腳本裡，44 次移海盜（移動者當時有部落計畫）有 3 次讓自己最好的部落航線變長或消失。打騎士移開擋路海盜（`preroll`）也仍只有 standard、只看島嶼航線。
- 劇本 spec §7.4 的敘述在 SB1 已改成只指尚未開放的劇本，本切片不需要再改。
- raid 評分與偷牌條件的落差（`46bcf29` 處理）：原本海盜評分對每位對手取手牌與布匹的較高者，偷牌（spec §4.3）卻只在湊成自己的一對、拆掉領先者的一對或候選人都沒有手牌時偷布匹。布匹 0.5 VP 約 7.1 點、1 VP 約 14.3 點，手牌最多 3.5 點，所以評分常由拿不到的布匹主導。
  - 決定：採獨立顧問的建議（選項 B），讓評分與偷牌共用 `stealsCloth`，偷牌行為不變，只影響布匹產地。沒有經過使用者確認。
  - 偏離 spec §5.5 字面（spec 該句已加註）：有候選人持手牌、而且自己的布匹是雙數時，拆非領先者的一對（原 1 VP）與單枚布匹（原 0.5 VP）都不計入，該對手只算手牌。數值沿用 spec，解讀為「§4.3 決定這枚布匹拿不拿得到」。
  - 顧問量測（暫存腳本，不提交；3、4 人 × fixed／variable × game 0–299，每個變體 1,200 局，focus 座位 standard、其餘 easy，成對種子；A 是 `813a3a7`，B 是與本次相同的判斷）：

    | 指標 | A | B | B − A（95% CI） |
    |---|---|---|---|
    | standard 勝利份額 | 46.7% | 46.5% | −0.17 pp（−1.42 到 +1.08） |
    | 移海盜後偷資源的比例（分母是移到 hex 的次數） | 24.4%（664／2722） | 17.5%（450／2568） | −6.9 pp（−8.1 到 −5.7） |
    | 評分由布匹主導、實際偷資源（A 的公式） | 567 次 | 339 次 | — |
    | 每次移海盜實拿的價值（點） | 9.86 | 10.15 | +0.29（+0.14 到 +0.43） |
    | 每局 `cloth.trade` | 6.65 | 6.62 | −0.03（−0.07 到 +0.01） |

    兩個變體的拒絕、卡死、看門狗、守恆問題與保底代打都是 0，全部終局。1,200 局有 902 局的步數與各座位結果相同。B 的 339 次是照 A 的公式回算的，不是 B 自己的估值。前兩列的信賴區間是用保存的逐局資料重抽重算的值（顧問的重抽腳本沒有保存）。
  - 限制：easy 也用同一份評分，雙方同時受影響；「新 standard 對舊 standard」的頭對頭沒有跑；約 1.5 pp 以下的勝率差這個樣本量不出來。
  - 沒有做：改成「只要有布匹就偷」（選項 C）。顧問量到每次移海盜實拿 +1.44 點、勝率同樣沒有可量測的差異，但它推翻 §4.3，要做需另開 follow-up 請使用者決定。

## SB3：開放未知海域（S3）

分支 `feat/sf-bots-fog-islands`，基準 `138b641`（含 SB0a–SB0c、SB1、SB2、SB5：#247–#252）。實作 commit `4ed2934`。

### 內容

| 位置 | 內容 |
|---|---|
| `packages/rules/src/index.ts` | N6：只補匯出 `FOG_TILES`、`fogIslandsMap` 與型別 `FogTile`，規則行為不變 |
| `seafarers/scenarios/fog.ts`（新） | 剩餘組成推算 `fogRemaining`；探索期望值 `fogHexValue`；探索路徑 `explorePaths`；計畫 `seafarers.explore` 與它的下一步；`fog.choose` 策略。計畫以 `scenario === 'fog-islands'` 為條件 |
| `seafarers/plan.ts`、`actions.ts` | 掛上探索計畫（排在其他模組計畫之後）與 `planStep`；免費路線照探索計畫的下一條路或下一艘船 |
| `seafarers/frames.ts` | `seafarers.fog` frame 由 `responders[0]` 以策略作答 |
| `seafarers/index.ts` | `SUPPORTED_SCENARIOS` 加 `fog-islands` |
| `sea.ts` | `searchShips` 加可選的 `passable`（只有探索路徑傳入）；匯出 `touchesPirate` |
| bots 測試 | `sf-fog-islands.test.ts`（新）；`sf-fair.test.ts` 加 S3，必取樣清單改成依 profile 定義；`modules/seafarers.ts` 的 `hideDifferently` 改寫面朝下的板塊計數、輪轉圓片；`history-invariance.test.ts` 加 S3 整局案例與固定盤面；`families.ts`、`support.test.ts`、`sf-duty.test.ts` 同步 |
| server 測試 | `seafarers-scenario-bots.test.ts` 的 S3 改成可加入；`bots.test.ts`、`seafarers-scenarios-registry.test.ts`、`seafarers-fog-islands.test.ts` 同步 |
| 文件 | `docs/SPEC.md` §4.9、§5.7（含矩陣 S3 列）、`docs/API.md`、`docs/FIDELITY.md`（S3）、spec §5.3 加實作註記 |

策略與參數（實作值，沒有依對局調校；spec 沒給公式的部分見下面的「偏離與待辦」）：

- 剩餘組成：原始空格（`fogIslandsMap(人數).fog`）扣掉投影的 `modules.seafarers.fog` 就是已翻開的格；`FOG_TILES` 扣掉它們的地形，該人數的圓片表扣掉它們的圓片。不讀 `view.events`。
- 期望值（勝利分當量）＝ Σ P(地形) × 即時獎勵 ＋ P(陸地) × 開拓點值。
  - 即時獎勵：一般陸地 0.18（`EXPLORE_CARD_VP`：發展卡基準值 0.55 ÷ 3 張成本）× 該資源權重，銀行沒有該資源時為 0；金礦 0.18 × 最高的資源權重，銀行全空時為 0；海 0。
  - 開拓點值：`PIP_VALUE` × 剩餘圓片的平均點數 × 剩餘陸地板塊的平均權重；那一格旁邊依距離規則已經蓋不了聚落時為 0。
- 探索路徑：只走兩端都不碰空格的邊，最後一步是緊鄰空格交叉點的邊（放下就翻開）。道路 ≤ 3 條（`MAX_PLAN_ROADS`），船 ≤ 4 艘（easy ≤ 2），都不超過存量。每條終點邊取最短路徑。
- 計畫：價值＝終點邊碰到的空格中最高的期望值；成本、eta（每個棋子 +0.35）與分數的算法同其他船計畫；不算立即得分；依分數保留前 3 名（同分先取步數少的，再取 edge 較小者）。
- `fog.choose`：先比期望值（各格剩餘組成相同，差別只在旁邊還能不能蓋聚落），再比自己的建築、路、船碰到幾個交叉點，再比相鄰的已知陸地格數，同分取 hex 較小者；easy 由 `turn.pick` 的 topK 3 挑。

### 實測（`4ed2934`）

- `sf-golden`、`golden-base` 0 差異，fixture 未重錄。
- 其他 Seafarers 劇本行為不變：以不提交的暫存腳本在 `138b641` 與 `4ed2934` 各跑四島群島、穿越荒漠、新世界、布匹產地、New Shores、世外部落、海盜巢穴、喀坦奇觀 × 3、4 人 × 各 setup mode × 種子 1–4（`mixedLevels`，最多 700 步），104 局的決策雜湊逐局相同。
- CI 種子數（種子 1）的 Q1、B-POLICY-SEA、決定性（4 人、種子 1）通過：

| 人數／setup | 步數 | 最長無創新高 | `fog.revealed` | 策略翻開的指令數 std／easy | `fog.choose` |
|---|---|---|---|---|---|
| 3p fixed | 266 | 17 | 4 | 4／0 | 0 |
| 3p variable | 324 | 13 | 1 | 1／0 | 0 |
| 4p fixed | 387 | 13 | 1 | 1／0 | 0 |
| 4p variable | 597 | 21 | 8 | 4／4 | 0 |

- 暫存腳本（不提交）：3、4 人 × fixed／variable × 種子 1–30 共 120 局（`mixedLevels`）。對照組是同一份 tree 只拿掉 `scoreExtras` 裡的探索計畫那一行。這不是發版閘門；閘門、Q3 與 `PROFILE_LIMITS` 定稿見下面的「發版閘門與校準」。

| 指標 | `4ed2934` | 拿掉探索計畫 |
|---|---|---|
| 終局／拒絕或卡死／策略閒置的保底 | 120／0／0 | 120／0／0 |
| 有 `fog.revealed` 的局 | 107（89%） | 2 |
| `fog.revealed` 總次數 | 583（平均 4.9） | 7 |
| 造路／造船直接翻開的指令數 std／easy | 261／322 | 7／0 |
| 其中道路／船 | 90／493 | 2／5 |
| 其中免費路線（Road Building） | 36 | 1 |
| 步數 中位數／p95／最多 | 385.5／551／650 | 404／572／696 |
| 最長無創新高 中位數／p95／最多 | 14／23／33 | 14／23／33 |
| 單視窗最多指令 | 14 | 15 |

| 人數／setup（各 30 局） | 有翻開的局 | 翻開次數 |
|---|---|---|
| 3p fixed | 27 | 155 |
| 3p variable | 27 | 136 |
| 4p fixed | 29 | 174 |
| 4p variable | 24 | 118 |

- 上面 120 局用的是步數上限 5,000、N=60（定稿值相同）；最多 650 步、最長無創新高 33 次擲骰，沒有觸發。
- 同一個 commit 另跑通過：`sf-fog-islands`、`sf-fair`、`history-invariance`、`sf-golden`、`golden-base`（83 passed、1 skipped）；`sf-duty`、`support`、`matrix`、劇本保底／固定盤面／fuzz、`sf-islands-parity`、`sf-frames`、`sf-fuzz`、`sf-sea`、其他四個已開放劇本、`sfck-fair`、`policy-instrument`（356 passed、4 skipped）；server 的劇本 bot 座位、未知海域、registry、`bots`（68 passed）；rules 的 `seafarers-exports`、`seafarers-fog-islands`（57 passed）；rules、server、bots 的型別檢查。沒有跑整個套件與 `pnpm verify`。
- **`fog.choose` 在 bot 對局裡沒有出現**（上面 120 局 0 次）。另一支暫存腳本（3、4 人 × 兩種 setup × 種子 1–8，逐步檢查行動者的 `legalRoads`／`legalShips`）看到的緊鄰空格的合法邊都只碰到 1 個空格（路 481、船 2,068 次取樣；碰到 2 個以上 0 次）。幾何上，從不碰空格的交叉點出發的第一條邊只會碰到 1 個空格；要碰到 2 個，起點必須已經緊鄰空格（例如設置時放下的棋子）。所以策略只由固定盤面驗證（含一個由真實放置開出 frame 的案例），整局的「`fog.choose` 全由策略作答」目前是 0／0（強迫開局的探測見「發版閘門與校準」）。
- 移船：120 局中 27 次 `ship.move`，其中 4 次讓該座位到空格的最短船路變長（以 4 艘為上限量）。
- 與規則端的比對（提交在 `sf-fog-islands.test.ts`）：取樣局面的每個座位與固定盤面上，`explorePaths`（深度 3）的終點邊與最少步數等於用規則端合法邊暴力搜尋的結果；取樣到的探索計畫逐步 `applyCommand`，每步都被接受，只在最後一步翻開或開出選格 frame。含：對手建築在終點遠端／路徑中間、海盜旁的邊、已有棋子的邊、接不回建築的自己的船（規則端允許從它續建，`searchShips` 預設即如此，不需要 `detached`）。
- Mutation 確認（暫存腳本逐一破壞、跑對應測試、還原）：剩餘組成的各項（板塊、圓片、未翻開格、翻開的海、兩張配件表）；期望值的各項（bank = 0、金礦的空銀行與權重、牌值、資源權重、海、開拓點值與機率、圓片平均、陸地權重、距離規則、封鎖點）；路徑停在第一條碰空格的邊（道路、船、`passable`）、海盜、搜尋深度、兩端、已占用的邊；道路與船兩種目標、easy 船路上限、standard 上限、道路上限、存量、劇本條件、eta、`planStep`、免費路線；`fog.choose` 的掛載、各項評分與順序、輪到誰作答；讀 `view.events`（歷史不變性）；B-FAIR 的 `hideDifferently`（不擾動、不改板塊、不輪轉圓片）。第一輪有三個存活：已占用的邊與 eta 沒有測到（補測試後會失敗）；`>= cap` 的判斷是多餘的（搜尋深度已限制），改成只排除到不了的邊。

### 發版閘門與校準（2026-12-01）

以下在 `f00a60e` 上量測；它和實作 commit `4ed2934` 只差本紀錄，程式碼相同。閘門一次通過，沒有調整任何策略、參數或門檻。

指令：

```bash
BOTS_SEEDS=10 pnpm --filter @katan/bots exec vitest run test/sf-fog-islands.test.ts --maxWorkers 2 --testTimeout 120000 --silent=false --disableConsoleIntercept
```

1 檔 48 passed、0 skipped。profile 是 3、4 人 × fixed／variable × 種子 1–5 共 20 局，Q1 全過（含 B-POLICY-SEA 與決定性）：20 局都由達到目標分終局（沒有 `cause`）。

Q2（profile 合計）：

| 指標 | 實測 | 門檻 | 基線（spec §7.2） |
|---|---|---|---|
| 有 `fog.revealed` 的局 | 20／20 = 100% | ≥ 80% | 0 |
| 平均每局 `fog.revealed` | 107／20 = 5.35 | ≥ 2.0 | 0 |
| 策略座位自己造路／造船（或 `fog.choose`）翻開的指令數 std／easy | 44／63 | 共同門檻：各 ≥ 1 | — |
| `fog.choose`（策略作答／總數） | 0／0 | 無次數門檻 | — |

| 人數／setup（各 5 局） | `fog.revealed` | 單局最少 | 翻開的指令數 std／easy |
|---|---|---|---|
| 3p fixed | 29 | 2 | 13／16 |
| 3p variable | 23 | 1 | 13／10 |
| 4p fixed | 25 | 1 | 4／21 |
| 4p variable | 30 | 4 | 14／16 |

步數中位數 397.5、最多 597；最長無創新高中位數 14、最多 32 次擲骰。翻開的指令全部來自造路或造船（`fog.choose` 0 次），「`fog.choose` 全由策略作答」的斷言因此是 0／0，沒有驗到任何一局。

`PROFILE_LIMITS` 定稿：5,000 步、N=60（與暫訂值、預設值相同）。另用不提交的暫存腳本跑 3、4 人 × fixed／variable × 種子 1–30 共 120 局（`mixedLevels`）：全部由達到目標分終局，0 拒絕、0 卡死、看門狗未觸發、0 次保底代打、資源守恆通過、沒有殘留 pending、非行動者指令、每視窗上限與道路／船配件數檢查 0 違規。腳本不含 B-POLICY-SEA。翻開次數、std／easy 翻開指令數、全體的步數與停滯分布、單視窗最多指令和上面「實測」表的 `4ed2934` 欄相同；道路／船、免費路線的拆分與拿掉探索計畫的對照組沒有重跑。

| 範圍 | 步數（最少／中位數／p95／最多） | 最長無創新高（最少／中位數／p95／最多） | 單視窗最多指令 | 有翻開的局／總次數 | 翻開的指令數 std／easy |
|---|---|---|---|---|---|
| 120 局 | 252／385.5／551／650 | 6／14／23／33 | 14 | 107／583 | 261／322 |
| 3p fixed 30 局 | 255／346.5／489／551 | 9／14.5／27／29 | 11 | 27／155 | 71／84 |
| 3p variable 30 局 | 252／363／567／614 | 9／16／32／33 | 10 | 27／136 | 80／56 |
| 4p fixed 30 局 | 294／421／546／650 | 9／14／20／23 | 13 | 29／174 | 63／111 |
| 4p variable 30 局 | 258／402.5／581／597 | 6／12／19／21 | 14 | 24／118 | 47／71 |

- 探索壓過一般發展、讓 Q1 變慢的風險（切片計畫 SB3）：`138b641` 上 S3 沒有開放，沒有可直接比較的基準，所以記錄步數分布。上面「實測」節的對照組（`4ed2934`，只拿掉探索計畫）步數中位數 404、p95 572、最多 696，開著探索計畫沒有比較慢。沒有為此調整船路上限或期望值權重；定稿值就是實作值（常數 0.18、船路 standard 4／easy 2、道路 3）。
- `fog.choose`：上面 120 局 0 次，Q3 的 60 局也是 0 次。暫存腳本（不提交）量到的成因與強迫案例（3、4 人 × 兩種 setup）：
  - 合法的起始聚落點沒有一個碰到空格。「起始聚落 × 相鄰邊」中有 11 組的邊碰到空格（各人數、setup 相同）：11 組都能以 `setup.placeShip` 放下、不翻開，之後也都有一條相鄰邊同時碰到 2 個以上的空格。也就是說真人與 bot 在規則上都走得到，但種子 1–30 的 120 局設置結束時沒有任何一局有路或船碰到空格。
  - 強迫每局一個座位把第一艘開局船放在這種邊（其餘決策照 bot；種子 1–30 共 120 局）：92 局出現 `fog.choose`，214 次全部由策略作答（standard 座位 148、easy 66），0 拒絕、0 卡死、看門狗未觸發、0 次保底代打，全部終局、守恆通過、沒有殘留 pending。這是改過開局的探測，不算發版閘門的計數。

Q3（只報告）：`bench/survey.mjs 30 --profile sf-fog-islands-2025 --players <n> --roles standard:easy --setup-mode fixed --trajectory`，game 0–29（種子自 10000 起）。60 局全部由達到目標分終局，0 problems。

| 人數 | standard 勝率（95% CI） | 公平份額 | 平均回合 | decide 平均／最大（ms） | 保底次數 | `fog.revealed` 總次數（有的局；std／easy 有的局） | 付費造船總次數（std／easy 有造船的局） | 策略 `gold.choose`（std；easy） | `fog.choose` |
|---|---|---|---|---|---|---|---|---|---|
| 3p | 50.0%（33.2–66.8） | 33.3% | 34.1 | 0.105／78.8 | 0 | 180（28；17／26） | 281（19／28） | 26／26；46／46 | 0 |
| 4p | 46.7%（30.2–63.9） | 25.0% | 23.9 | 0.057／62.1 | 0 | 150（27；13／25） | 263（20／26） | 2／2；49／49 | 0 |

- soft target（公平份額 + 10 pp）：3p（+16.7 pp）與 4p（+21.7 pp）都達到。30 局的樣本，3p 信賴區間的下緣約等於公平份額。
- 每個座位的翻開次數（standard 一席、其餘 easy）：3p standard 55 次、easy 兩席共 125 次；4p standard 20 次、easy 三席共 130 次。成因沒有分析。
- 座位順序的勝率偏差：3p 座位 1–3 是 10.0%、40.0%、50.0%（均勻分布卡方 p = 0.020）；4p 座位 1–4 是 33.3%、20.0%、3.3%、43.3%（p = 0.013）。standard 依所坐座位的勝率：3p 10.0%、60.0%、80.0%（同質性卡方 p = 0.0055），4p 75.0%、12.5%、0%、100%（p = 0.0001）；每格 7–10 局。fixed 盤面每局相同，成因沒有分析，只記錄。

定稿註解之後的 tree（只改 `harness.ts` 的註解與條目位置）重跑上面的發版指令，計數表逐欄相同；另跑 `sf-golden`、`golden-base`、`matrix`、`sf-fog-islands`（CI 種子數）：4 檔 86 passed、1 skipped（golden 0 差異，fixture 未重錄），`@katan/bots` 的 `typecheck`（含 bench）通過。最新 head 的 `pnpm verify` 結果寫在 PR 內文。

### 開 PR 前的審查修正（2026-12-01）

唯讀審查與反駁驗證確認的四項，都不擋合併：

- `fog.choose` 的分數原本是「期望值 × 1000 ＋ 接觸點 × 10 ＋ 已知陸地」，牌庫快用完、以海為主時兩格的期望值差小於約 0.066，接觸點會蓋過期望值，和「先比期望值」不符。倍數改成 1,000,000（同一次選擇裡最小的非零差約 0.003）。上面的量測裡 `fog.choose` 只出現在強迫開局的探測（`f00a60e`，改倍數之前），該探測沒有重跑；發版閘門、120 局與 Q3 沒有任何 `fog.choose`。
- `docs/FIDELITY.md` 的「造到最近的邊」改成實際行為。
- 歷史不變性的固定盤面另外比對整份計畫；探索計畫「取碰到的空格中最高期望值」補固定盤面。三處以 mutation 確認會失敗（倍數改回 1000、`Math.max` 改 `Math.min`、讓期望值讀同回合的 `fog.revealed`）。

### 偏離與待辦

spec 沒給公式或前後不一致、由實作決定的部分（未經使用者確認）：

- 即時獎勵與開拓點值的公式、常數 0.18 是實作決定（見上）。開拓點值不依距離打折，距離只反映在成本與 eta。
- 金礦在銀行全空時獎勵為 0（規則端會跳過選牌）；spec 只寫「金礦 1 張自選」。
- `fog.choose`：§4.3 寫「期望值最高」，§5.3 寫「之後最容易開拓」。實作先比期望值、再比開拓難易。§5.3 的「船路末端」放寬成自己的建築、路與船碰到的任何交叉點。
- easy 的探索船路上限依 §5.3 與 §4.5 的 S3 列取 2 艘（§4.5 一般列的 3 艘是其他劇本的上限）。道路上限 spec 沒寫，兩種難度都沿用 base 的 3 條。
- 「目標是最近的、能碰到空格的邊」：每條終點邊取最短路徑，再依分數保留 3 個候選；距離相同價值時，近的靠 eta 排前面，但不保證主要候選一定是步數最少的那條（資源較容易湊齊的種類可能排前面）。
- 剩下的板塊全是海時不產生探索計畫。
- 沒有加移船保護，也沒有探索用的 `ship.move` 候選（移船不翻開）。島嶼計畫的移船可能拆掉朝空格造到一半的船路（上面的 4／27）。
- 免費路線中不在任何計畫第一步上的船，接近分數仍只看島嶼與部落計畫（探索計畫沒有目標路口，`vertex: null`）；影響沒有量測。
- 切片計畫 §3：第 13 列沒有新鉤子可移除；第 14 列的敘述在 SB1 已改成只指尚未開放的劇本，不需再改。
- 開 PR 前的雙審與最新 head 的 `pnpm verify` 已完成（#253 已合併，結果見 PR 內文）。
- 後續事項（v0.4.8 以後；2026-12-01 由使用者授權的顧問決定本版不做）：開局棋子不估迷霧，自然對局的 `fog.choose` 是 0 次。要改的話，在本劇本的開局評分加入相鄰空格的期望值，重跑 S3 的發版閘門、120 局與 Q3，並以 Q3 的棋力（不是 `fog.choose` 次數）決定是否採用。

## SB4：開放世外部落（S5）

分支 `feat/sf-bots-forgotten-tribe`，基準 `42f7ebf`（含 SB0a–SB0c、SB1、SB2、SB5、SB3：#247–#253）。實作 commit `8ba1289`；審查後在 `0d80125` 改了移船拿禮物的行為，`6f3b86a` 讓沿海聚落看禮物，`83d6a4f` 補上必勝的付費造船與取得最長道路。現行數字見「必勝的拿禮物步」。

### 內容

| 位置 | 內容 |
|---|---|
| `seafarers/scenarios/tribe.ts`（新） | `siteBlocked`（沒有碰到有圓片格的路口）；禮物估值 `giftValue`、`portGain`、`hasHarborSite`；航線 `giftRoutes`；計畫 `seafarers.gift` 與它的下一步；移船候選 `tribeGiftMoves` 與保護 `lengthensRoute`；`harbor.place` 策略。都以 `scenario === 'forgotten-tribe'` 為條件（航線與港口只在有禮物或港口 frame 時有作用） |
| `seafarers/plan.ts` | 掛上 `siteBlocked`、禮物計畫（排在其他模組計畫之後）與 `planStep`；`6f3b86a` 起本劇本的沿海聚落計畫也看禮物（`tribe.ts` 的 `giftAccessValue`、`noGiftRoute`） |
| `seafarers/actions.ts` | 移船分成島嶼與禮物兩部分：easy 的「不移船」只在本劇本放寬到禮物移船；島嶼移船另外不拖長禮物航線；免費路線照禮物計畫的下一艘船，接近分數把禮物邊算進目標；`0d80125` 起掛 `phase`（`seafarersPhase`）送出必勝的拿禮物步（`tribe.ts` 的 `tribeWinningStep`） |
| `seafarers/frames.ts` | `seafarers.harbor` frame 由 `responders[0]` 以策略作答 |
| `seafarers/index.ts` | `SUPPORTED_SCENARIOS` 加 `forgotten-tribe` |
| bots 測試 | `sf-forgotten-tribe.test.ts`（新）；`modules/seafarers.ts` 的 `hideDifferently` 把邊上的禮物牌與對手的 `newDevCards` 和 `devDeck` 互換；`sf-fair.test.ts` 加 S5（必取樣：moveRobber、freeRoads、海盜在海上、待放港口、邊上有發展牌禮物、對手剛拿到禮物牌）；`families.ts`、`support.test.ts`、`sf-duty.test.ts` 同步 |
| server 測試 | `seafarers-scenario-bots.test.ts` 的 S5 改成可加入；`bots.test.ts`、`seafarers-scenarios-registry.test.ts`、`seafarers-forgotten-tribe.test.ts` 同步 |
| 文件 | `docs/SPEC.md` §4.9、§5.7（含矩陣 S5 列）、`docs/API.md`、`docs/FIDELITY.md`（S5 與 S10b）、spec §5.4 加實作註記 |

策略與參數（實作值，沒有依對局調校；spec 沒給公式的部分見下面的「偏離與待辦」）：

- 禮物價值（勝利分當量）：VP 標記 1；發展牌 0.55（投影沒有身分）；港口 0.14 × Σ 長期產能 ×（1/新匯率 − 1/現在匯率），現在沒有可放的海岸邊時乘 0.5。現在匯率讀 `hints.bankRates`。價值 0 的港口不規劃、不移船。
- 航線：`searchShips` 到禮物邊任一端點再加禮物邊；不放在海盜旁或已占用的邊。接續條件與規則端的 `canPlaceShip` 相同，接不回建築的自己的船本來就是起點，所以不需要 `detached`。
- 計畫：船 ≤ 4 艘（easy ≤ 3），不超過存量；只有船的成本，eta 每艘 +0.35；下一艘就拿到 VP 標記時算立即得分；依分數保留前 3 名（同分先取船數少的，再取 edge 較小者）。
- 移船：`movableShips` 的 targets 含禮物邊就產生候選，分數是禮物價值。略過兩種：拖長保護中、而且價值高於這份禮物的船計畫（以移動後的盤面算；島嶼聚落計畫與禮物計畫，容量都以「存量 + 1」計）；自己持有最長道路、移完不足 5 段或比別人短。做完就達到目標分的移法不受這兩項限制。價值比較與致勝移船是 `0d80125` 加的；`8ba1289`–`0fd096e` 只要拖長任何保護中的計畫就略過。
- 必勝的拿禮物步（`tribeWinningStep`，`83d6a4f`）：移到禮物邊，或付得起時造船到禮物邊（`legalShips`），做完就達到目標分的一步由 SF 的 `phase` 直接送出，排在報價與發展卡之前，兩種難度都不經 topK；兩者都有時先送移船。淨分＝總分（含自己未公開的分數卡）+ VP 標記的 1 + 最長道路依這一步之後的持有者 ±2；持有者的判定同 rules 的 `recomputeAwards`（至少 5 段；持有者仍有資格時要嚴格超過才易手；否則取最長者，同長取座位最前）。蓋住的發展牌不算分；不擴大到不拿禮物的造船。`0d80125`–`6f3b86a` 只有移船、淨分只算 VP 標記與丟掉最長道路。
- `harbor.place`：先比匯率改善量，再比放下後其他可放的邊數（港口要隔一條邊），同分取 edge 較小者；easy 在前 3 名裡挑。
- 沿海聚落（`6f3b86a`）：本劇本的出海價值取「島嶼出海價值」與「在那個路口蓋聚落後拿得到的最佳禮物（價值 × 0.9^船數，不看海盜）」較大者；已有出發點、但現有的建築與船在船數上限（standard 4、easy 3，且不超過存量）內到不了任何禮物時也規劃，出海價值只算禮物。其餘公式（`ACCESS_WEIGHT`、成本、eta）沒有改。

### 實測（`8ba1289`）

- `sf-golden`、`golden-base` 0 差異，fixture 未重錄。
- 其他 Seafarers 劇本行為不變：以不提交的暫存腳本在 `42f7ebf` 的 bot 原始碼與提交前的工作樹（bot 原始碼同 `8ba1289`）各跑四島群島、穿越荒漠、新世界、布匹產地、未知海域、New Shores、海盜巢穴、喀坦奇觀 × 3、4 人 × 各 setup mode × 種子 1–4（`mixedLevels`，最多 700 步），104 局的決策雜湊逐局相同。
- 測試（工作樹的 bot 與 server 程式碼同 `8ba1289`）：`sf-golden`、`golden-base`、`sf-forgotten-tribe`、`sf-fair`（83 passed、1 skipped）；`sf-duty`、`support`、`matrix`、劇本保底／固定盤面／fuzz、`sf-islands-parity`、`sf-frames`、`sf-fuzz`、`sf-sea`、`sf-decisions`、`policy-instrument`、`history-invariance`（13 檔 312 passed）；其他五個已開放劇本、`sf-game`、`sfck-fair`（7 檔 144 passed、5 skipped）；server 的劇本 bot 座位、世外部落、registry、`bots`、variable setup（81 passed）；bots 與 server 的型別檢查。提交後在 `8ba1289` 重跑 `sf-forgotten-tribe`、`sf-golden`、`golden-base`、`sf-fair`、`sf-duty`、`support`、`matrix`（7 檔 156 passed、1 skipped）與 bots 型別檢查。沒有跑整個套件、`pnpm verify` 與 `BOTS_SEEDS=10`。
- CI 種子數（種子 1）的 Q1 與 B-POLICY-SEA 通過：

| 人數／setup | 步數 | 最長無創新高 | `tribe.gift` | 拿到禮物的造船或移船 std／easy | 策略 `harbor.place` |
|---|---|---|---|---|---|
| 3p fixed | 405 | 22 | 0 | 0／0 | 0 |
| 3p variable | 342 | 11 | 0 | 0／0 | 0 |
| 4p fixed | 561 | 13 | 4 | 4／0 | 1 |
| 4p variable | 549 | 8 | 2 | 2／0 | 1 |

- 暫存腳本（不提交）：3、4 人 × fixed／variable（`mixedLevels`）的種子 1–5（20 局，與發版局相同的組合）與種子 1–30（120 局）。對照組是同一份 tree 只把 easy 的上限改回 2。這不是發版閘門；閘門、Q3 與 `PROFILE_LIMITS` 定稿由校準步驟做。

| 指標 | 20 局 | 20 局（easy ≤ 2） | 120 局 | 120 局（easy ≤ 2） |
|---|---|---|---|---|
| 終局／拒絕或卡死／策略閒置的保底 | 20／0／0 | 20／0／0 | 120／0／0 | 120／0／0 |
| `tribe.gift`（平均每局） | 44（2.2） | 37（1.85） | 186（1.55） | 151（1.26） |
| 有禮物的局 | 11 | 11 | 52 | 48 |
| VP／發展牌／港口 | 17／12／15 | 17／8／12 | 76／51／59 | 67／36／48 |
| 拿到禮物的造船 std／easy | 31／8 | 32／0 | 138／41 | 141／0 |
| 拿到禮物的移船 std／easy | 5／0 | 5／0 | 6／1 | 10／0 |
| `harbor.place`（策略／總數） | 15／15 | 12／12 | 58／58 | 46／46 |
| 付費與免費造船 std／easy | 104／20 | 102／1 | 475／105 | 488／11 |
| 步數 中位數／p95／最多 | 468／617／617 | 468／586／586 | 435／635／856 | 440／642／856 |
| 最長無創新高 中位數／p95／最多 | 12／22／22 | 12／22／22 | 13／24／35 | 13／24／35 |

- 上表的中位數取上中位數（排序後第 `floor(n/2)` 個，從 0 起算）、p95 取第 `floor(0.95 n)` 個；下面各節的中位數取中間兩個值的平均、p95 取最近秩。同一組 20 局步數排序後中間兩個值是 432 與 468，所以這裡是 468、發版閘門節是 450。本節整表在 `8ba1289` 上量測，行為改變後沒有重量（含 easy ≤ 2 的對照欄）。

- spec §7.2 的基線是平均每局 0.7 次、而且一拿到港口就卡死。120 局的 1.55 只比門檻 1.5 高一點，68 局完全沒有禮物。
- 移船（120 局，easy ≤ 3）：拿禮物 7 次、其他 7 次。把剛移到的船移回原位 0 次；同一艘船再次被移動，兩類各 1 次。移完讓某份禮物（4 艘以內、含沒保留成計畫的與價值 0 的）要多造船：拿禮物 2 次、其他 1 次；讓最近的那份變遠：各 1 次。另一支暫存腳本確認這 3 次變長的禮物都不在移動前保留的禮物計畫裡，保留的計畫被拖長 0 次。因移船丟掉最長道路 0 次。
- Mutation 確認（暫存腳本逐一破壞、跑對應測試、還原）：`siteBlocked`（失效、不看劇本、沒掛上）；三種估值、港口改善量的各項與無海岸折扣；航線（深度、占用、海盜、端點）；計畫（兩種難度的上限、存量、價值 0、eta、立即得分、排序、前 3 名、劇本條件、掛載）；`planStep`；免費路線與接近目標；移船候選（easy 例外、easy 不做島嶼移船、分數、targets、價值 0、島嶼與禮物兩種保護、島嶼移船的禮物保護、存量 + 1、最長道路的四個條件）；`harbor.place`（掛載、responder、排序各鍵）；B-FAIR 的禮物牌互換（邊上、`newDevCards`、沒呼叫、換到自己的牌）。第一輪的存活項：前 3 名與 responder 補了測試；三個是等價寫法（2:1 匯率取 min、多餘的 easy 提前返回、以 open 數當分數），前兩個改掉多餘的寫法。

### 發版閘門與校準（2026-12-01）

以下在 `8fbfd61` 上量測；它和實作 commit `8ba1289` 只差本紀錄，程式碼相同。閘門一次通過，沒有調整任何策略、參數或門檻。這是改移船行為之前的數字；閘門、120 局、400 局、移船與 Q3 在 `a7d1b0c` 的重量結果見「審查修正」，`6f3b86a` 的見「沿海聚落看禮物」，現行（`83d6a4f`）的見「必勝的拿禮物步」。

指令：

```bash
BOTS_SEEDS=10 pnpm --filter @katan/bots exec vitest run test/sf-forgotten-tribe.test.ts --maxWorkers 2 --testTimeout 120000 --silent=false --disableConsoleIntercept
```

1 檔 49 passed、0 skipped。profile 是 3、4 人 × fixed／variable × 種子 1–5 共 20 局，Q1 全過（含 B-POLICY-SEA）：20 局都由達到目標分終局（沒有 `cause`）。

Q2（profile 合計）：

| 指標 | 實測 | 門檻 | 基線（spec §7.2） |
|---|---|---|---|
| 平均每局 `tribe.gift` | 44／20 = 2.2 | ≥ 1.5 | 0.7；會卡死 |
| `harbor.place`（策略作答／總數） | 15／15 | 策略作答 ≥ 1 | — |
| 策略座位拿到禮物的造船或移船 std／easy | 36／8 | 共同門檻：各 ≥ 1 | — |

| 人數／setup（各 5 局） | `tribe.gift` | 有禮物的局 | 拿到禮物的造船或移船 std／easy | 策略 `harbor.place` |
|---|---|---|---|---|
| 3p fixed | 4 | 1 | 4／0 | 1 |
| 3p variable | 0 | 0 | 0／0 | 0 |
| 4p fixed | 20 | 5 | 18／2 | 7 |
| 4p variable | 20 | 5 | 14／6 | 7 |

禮物種類：VP 17、發展牌 12、港口 15；其中 5 份靠移船拿到。步數中位數 450、最多 617；最長無創新高中位數 12、最多 22 次擲骰。

**Q2 的平均次數靠發版的這組種子才過。** 較大的樣本低於 1.5（見下面兩張表）；門檻依 spec §7.2 以發版局數判定，所以沒有調低，也沒有調整估值或路徑上限。

`PROFILE_LIMITS` 定稿：5,000 步、N=60（與暫訂值、預設值相同）。另用不提交的暫存腳本跑 3、4 人 × fixed／variable × 種子 1–30 共 120 局（`mixedLevels`）：全部由達到目標分終局，0 拒絕、0 卡死、看門狗未觸發、0 次保底代打、資源守恆通過、沒有殘留 pending、非行動者指令、每視窗上限與道路／船配件數檢查 0 違規。腳本不含 B-POLICY-SEA。`tribe.gift`、禮物種類、std／easy 的造船與移船次數、`harbor.place` 和上面「實測」節的 120 局欄相同；下表的 p95 取最近秩（同 SB3），所以和該節的 635／24 不同。

| 範圍 | 步數（最少／中位數／p95／最多） | 最長無創新高（最少／中位數／p95／最多） | 單視窗最多指令 | 有禮物的局／`tribe.gift`（平均） | VP／發展牌／港口 | 拿到禮物 std／easy | `harbor.place` | 移船（拿禮物） |
|---|---|---|---|---|---|---|---|---|
| 120 局 | 238／435／618／856 | 6／13／23／35 | 13 | 52／186（1.55） | 76／51／59 | 144／42 | 58／58 | 14（7） |
| 3p fixed 30 局 | 308／417.5／582／609 | 10／17.5／31／35 | 12 | 7／21（0.70） | 9／7／5 | 21／0 | 5／5 | 0（0） |
| 3p variable 30 局 | 238／397／516／538 | 9／12／24／25 | 12 | 5／15（0.50） | 6／4／5 | 9／6 | 5／5 | 3（1） |
| 4p fixed 30 局 | 300／473.5／635／640 | 7／13／17／18 | 13 | 20／72（2.40） | 28／19／25 | 57／15 | 25／25 | 1（0） |
| 4p variable 30 局 | 261／468／779／856 | 6／13／21／24 | 12 | 20／78（2.60） | 33／21／24 | 57／21 | 23／23 | 10（6） |

另外跑種子 31–130 共 400 局（同一支腳本，只加起始種子與計數欄位；不在切片要求內）：全部由達到目標分終局，上述各項違規都是 0；步數 231／422／591／767、最長無創新高 6／13／21／30；`harbor.place` 160／160。

| 樣本 | 局數 | 平均 `tribe.gift` | 有禮物的局 | 3p | 4p |
|---|---|---|---|---|---|
| 種子 1–5（發版） | 20 | 2.20 | 11 | 0.40 | 4.00 |
| 種子 1–30 | 120 | 1.55 | 52 | 0.60 | 2.50 |
| 種子 31–130 | 400 | 1.29 | 174 | 0.81 | 1.78 |

把種子 1–130 的 520 局（平均 1.35）依連續 5 個種子分成 26 組（每組 20 局，與發版局數相同）：只有 8 組 ≥ 1.5，範圍 0.45–2.2，種子 1–5 是最高的一組。之後任何讓對局結果改變的修改，都可能讓這個閘門翻成不過。

禮物少的成因（暫存腳本的計數加上讀程式；沒有試改法）：

- 要先有出海的建築或船才造得到禮物。種子 1–30 的 120 局，第一次擲骰前有任何一條到禮物邊船路的座位：3p fixed 0／90、3p variable 4／90、4p fixed 0／120、4p variable 23／120。
- 整局用過 `build.ship`（付費或免費）的座位：3p 42／180、4p 100／240；拿過禮物的座位：3p 13／180、4p 62／240。沒有任何座位用過的局：3p 28／60、4p 8／60。沒有禮物的局：3p 48（其中 20 局有人用過）、4p 20（12 局）。
- 只有沿海聚落計畫（`coastSettlementPlans`）是為了取得出海點而規劃，它的價值只看出海後能蓋的聚落（`seaAccessValue`），不看禮物，所以禮物不會讓 bot 去蓋沿海聚落。

移船（`ship.move`）：

| 指標 | 種子 1–30（120 局） | 種子 31–130（400 局） |
|---|---|---|
| 總數（拿禮物／朝島嶼計畫） | 14（7／7） | 77（17／60） |
| standard／easy | 13／1 | 69／8 |
| 有移船的局；單一座位單局最多 | 8；4 次 | 37；6 次 |
| 同一座位把船移回先前移出的位置（含原路移回） | 0 | 0 |
| 再次移動先前移過去的船 | 2 | 3 |
| 同一座位連續兩個自己的回合都移船 | 5 | 33 |
| 移動前保留的禮物或島嶼計畫被拖長 | 0 | 0 |
| 4 艘以內的某份禮物要多造船 | 3 | 1 |
| 任一禮物（15 艘以內）要多造船 | 8 | 25 |
| 丟掉最長道路 | 0 | 1 |
| 最長無創新高 中位數／最多：有移船的局；沒有移船的局 | 13／21；13／35 | 12／21；13／30 |

- 沒有看到來回移動或移船造成的停滯，沒有當作缺陷修正。
- 會拆掉的是沒保留成計畫的禮物航線。例：4p variable 種子 8，standard 座位為了 1 艘船的島嶼聚落把船從 81 移到 100，邊 80 的穀物港口（價值 0.28，排在保留的 3 名之外）從 1 艘變 2 艘。
- 丟掉最長道路的那一次（3p fixed 種子 44）是島嶼移船；島嶼移船不檢查最長道路，這段邏輯與 New Shores 共用，沒有改。

Q3（只報告）：`bench/survey.mjs 30 --profile sf-forgotten-tribe-2025 --players <n> --roles standard:easy --setup-mode fixed --trajectory`，game 0–29（種子自 10000 起）。60 局全部由達到目標分終局，0 problems。

| 人數 | standard 勝率（95% CI） | 公平份額 | 平均回合 | decide 平均／最大（ms） | 保底次數 | `tribe.gift` 總次數（有的局；std／easy 有的局） | 付費造船總次數（有的局；std／easy 有的局） | 策略 `harbor.place`（std；easy） |
|---|---|---|---|---|---|---|---|---|
| 3p | 76.7%（59.1–88.2） | 33.3% | 32.1 | 0.078／73.0 | 0 | 19（7；4／3） | 63（21；11／13） | 3／3；3／3 |
| 4p | 33.3%（19.2–51.2） | 25.0% | 28.0 | 0.055／76.8 | 0 | 47（15；8／11） | 141（26；19／18） | 6／6；10／10 |

- soft target（公平份額 + 10 pp）：3p 達到（+43.3 pp）；4p 未達（+8.3 pp，目標 35.0%）。Q3 不擋發布，沒有據此調整。
- Q3 每局 `tribe.gift`：3p 0.63、4p 1.57。
- 座位順序的勝率偏差：3p 座位 1–3 是 33.3%、40.0%、26.7%（均勻分布卡方 p = 0.67）；4p 座位 1–4 是 33.3%、53.3%、10.0%、3.3%（p = 0.0003）。standard 依所坐座位的勝率：3p 90.0%、80.0%、60.0%（同質性卡方 p = 0.27），4p 37.5%、87.5%、0%、0%（p = 0.0005）；每格 7–10 局。fixed 盤面每局相同，成因沒有分析，只記錄。

定稿註解之後的 tree（只改 `harness.ts` 的註解與條目位置）重跑上面的發版指令，計數表逐欄相同；另跑 `sf-golden`、`golden-base`、`matrix`、`sf-forgotten-tribe`（CI 種子數）：4 檔 87 passed、1 skipped（golden 0 差異，fixture 未重錄），`@katan/bots` 的 `typecheck`（含 bench）通過。沒有跑整個套件與 `pnpm verify`。

### 審查修正（2026-12-01）

三面向審查加反駁驗證指出的問題。行為改在 `0d80125`（連同測試）；`a7d1b0c` 只改文件。以下除另外註明外都在 `a7d1b0c` 上量測；「測試與 mutation」是提交前的工作樹跑的，程式碼與 `0d80125` 相同。本節是沿海聚落改動之前的數字：本節的 18 個 mutation 沒有在 `6f3b86a` 重跑，其餘量測的重量結果見「沿海聚落看禮物」。

| 問題 | 修正 |
|---|---|
| FIDELITY 的 profile 總表仍寫 `sf-forgotten-tribe-2025` 沒有 bot 座位 | 改為 easy 與 standard；R-SFX-S5 列的移船敘述一併更新 |
| 禮物移船只要拖長任何保護中的計畫就略過，不比價值、不看是否致勝 | 只保護價值高於該禮物的計畫（同值不保護）；致勝移船不受計畫與最長道路保護，由 `phase` 直接送出 |
| 固定盤面用了不可能的位置（聚落、海盜、被占的禮物邊） | 對手擋點改成合法的聚落位置並斷言要多造船或到不了；海盜與對手的船改放中段的合法海格與邊。禮物邊只夾在陸地格與框之間（新增斷言），海盜碰不到、放上去就拿走禮物，`giftRoutes` 對這兩種情況的檢查是不可達的防禦性檢查 |
| B-POLICY-SEA 的 `checked.moves` 沒有斷言 | 加斷言。每 5 步的取樣點上 CI 種子一個移船候選也沒有，所以 `sf-scenario-game.ts` 加 `stepProblems`，移船候選每一步都核對；CI 種子仍然很少（4p fixed 的 2 個） |
| 同一組 20 局的步數中位數有 468 與 450 | 兩套算法，見「實測」表下的說明 |

審查重現的三個局面（暫存腳本用 `0fd096e` 的 bot 走到該局面，再分別問舊版與 `a7d1b0c`；「調整」是用其他來源分數改總分）：

| 局面 | 總分 | `0fd096e` | `a7d1b0c` |
|---|---|---|---|
| 4p variable 種子 322 seq 349（港口計畫 0.28） | 11（實際）／12（調整） | `turn.end`／`turn.end` | 移船拿 VP／移船獲勝 |
| 4p variable 種子 315 seq 397（禮物計畫 0.55） | 9（實際）／12（調整） | `trade.offer`／`trade.offer` | 移船拿 VP／移船獲勝 |
| 3p fixed 種子 359 seq 576（島嶼計畫 1.07、0.92） | 12（實際）／11（調整） | `turn.end`／`turn.end` | 移船獲勝／`turn.end`（不致勝時 1.07 的計畫仍受保護） |

測試與 mutation：

- `sf-golden`、`golden-base` 0 差異，fixture 未重錄。以「實測」節的暫存雜湊腳本重跑其他 8 個 Seafarers profile 的 104 局，決策雜湊與 `42f7ebf` 逐局相同。
- bots 28 檔（上述兩個 golden、本劇本、`sf-fair`、`sf-duty`、`support`、`matrix`、`policy-instrument`、`skeleton`、`history-invariance`、`sf-decisions`、`sf-frames`、`sf-sea`、`sf-islands-parity`、其他五個已開放劇本、`sf-game`、劇本保底／固定盤面／fuzz、`sf-fuzz`、`sfck-fair`、`sfck-hooks`、`sfck-strategy`、`sfck-duty`）734 passed、6 skipped；server 的劇本 bot 座位、世外部落、registry、`bots` 4 檔 69 passed；bots 型別檢查。沒有跑整個套件與 `pnpm verify`。
- `sf-duty` 的「骨架不呼叫的鉤子」清單拿掉 `phase`（本模組現在提供）。
- Mutation（暫存腳本逐一破壞、跑本劇本測試、還原，18 個都讓測試失敗）：價值比較改成 ≥、保護全部、完全不保護；致勝不放行、`phase` 沒掛上或永遠不回指令；發展牌算致勝、不扣最長道路、分數多算 1、改成大於目標、只看公開分數；丟最長道路的移法不略過；劇本條件拿掉、移船不看 targets、沒有移船候選；船路搜尋忽略對手建築、海盜、對手的船。

發版閘門（同一個指令，`BOTS_SEEDS=10`）：1 檔 60 passed、0 skipped。平均每局 `tribe.gift` 44／20 = 2.2、`harbor.place` 15／15、std／easy 拿到禮物 36／8、VP／發展牌／港口 17／12／15、步數中位數 450、最多 617、最長無創新高中位數 12、最多 22。與 `8fbfd61` 逐局比，只有 4p fixed 種子 1 不同（561 → 513 步，多 1 次拿禮物的移船，共 6 份靠移船拿到）；各人數／setup 的禮物數、std／easy 次數與 `harbor.place` 不變。

120 局（種子 1–30）與 400 局（種子 31–130），暫存腳本：兩批都全部由達到目標分終局，拒絕、卡死、看門狗、保底代打、守恆、殘留 pending、違規都是 0。

| 範圍 | 步數（最少／中位數／p95／最多） | 最長無創新高 | 單視窗最多指令 | 有禮物的局／`tribe.gift`（平均） | VP／發展牌／港口 | 拿到禮物 std／easy | `harbor.place` | 移船（拿禮物） |
|---|---|---|---|---|---|---|---|---|
| 120 局 | 238／435／618／856 | 6／13／23／35 | 13 | 52／186（1.55） | 76／51／59 | 144／42 | 58／58 | 15（8） |
| 3p fixed 30 局 | 308／417.5／582／609 | 10／17.5／31／35 | 12 | 7／21（0.70） | 9／7／5 | 21／0 | 5／5 | 0（0） |
| 3p variable 30 局 | 238／397／516／538 | 9／12／24／25 | 12 | 5／15（0.50） | 6／4／5 | 9／6 | 5／5 | 3（1） |
| 4p fixed 30 局 | 300／473.5／635／640 | 7／13／17／18 | 13 | 20／72（2.40） | 28／19／25 | 57／15 | 25／25 | 2（1） |
| 4p variable 30 局 | 261／468／779／856 | 6／13／21／24 | 12 | 20／78（2.60） | 33／21／24 | 57／21 | 23／23 | 10（6） |
| 400 局 | 231／422／591／767 | 6／12.5／21／30 | 13 | 175／518（1.30） | 195／157／166 | 372／146 | 161／161 | 83（23） |

| 樣本 | 局數 | 平均 `tribe.gift` | 有禮物的局 | 3p | 4p |
|---|---|---|---|---|---|
| 種子 1–5（發版） | 20 | 2.20 | 11 | 0.40 | 4.00 |
| 種子 1–30 | 120 | 1.55 | 52 | 0.60 | 2.50 |
| 種子 31–130 | 400 | 1.30 | 175 | 0.82 | 1.78 |

- 種子 1–130 的 520 局平均 1.35；依連續 5 個種子分 26 組，8 組 ≥ 1.5，範圍 0.45–2.2，種子 1–5 仍是最高的一組。Q2 只靠發版的種子組過門檻這一點沒有改變。
- 「禮物少的成因」的種子 1–30 計數（用過 `build.ship` 的座位、拿過禮物的座位、沒人用過與沒有禮物的局、開局有船路的座位）重量後逐項相同。

| 移船指標 | 種子 1–30（120 局） | 種子 31–130（400 局） |
|---|---|---|
| 總數（拿禮物／朝島嶼計畫） | 15（8／7） | 83（23／60） |
| standard／easy | 14／1 | 74／9 |
| 有移船的局；單一座位單局最多 | 9；4 次 | 41；6 次 |
| 同一座位把船移回先前移出的位置（含原路移回） | 0 | 0 |
| 再次移動先前移過去的船 | 2 | 3 |
| 同一座位連續兩個自己的回合都移船 | 5 | 35 |
| 移動前保留的、價值高於該禮物的計畫被拖長 | 0 | 0 |
| 移動前保留的、價值不高於該禮物的計畫被拖長 | 1 | 5 |
| 4 艘以內的某份禮物要多造船 | 4 | 7 |
| 任一禮物（15 艘以內）要多造船 | 9 | 31 |
| 丟掉最長道路 | 0 | 1 |
| 最長無創新高 中位數／最多：有移船的局；沒有移船的局 | 13／21；13／35 | 12／21；13／30 |

- 沒有看到來回移動。「8fbfd61」節的例子（4p variable 種子 8，島嶼移船拆掉沒保留的穀物港口航線）仍在。

致勝的一步（暫存腳本在行動者每個行動決策上，以規則端試套用所有到禮物邊的移船與造船；另跑種子 301–400 的 400 局，包含審查的三個種子。舊版列在 `0fd096e` 的 bot 原始碼上跑同一支腳本，對局軌跡和新版不同）：

| 樣本 | 有致勝移船卻送了別的指令（決策／視窗／局） | 有致勝付費造船卻送了別的指令（決策／視窗／局） |
|---|---|---|
| `a7d1b0c` 種子 1–30 | 0／0／0（沒有出現過致勝移船） | 2／1／1 |
| `a7d1b0c` 種子 31–130 | 0／0／0（沒有出現過致勝移船） | 3／3／3 |
| `a7d1b0c` 種子 301–400 | 0／0／0（出現 4 次，4 次都送出） | 12／5／3 |
| `0fd096e` 種子 301–400 | 15／7／2（出現 19 次決策，其中 15 次送了不會獲勝的指令） | 13／6／4 |

- 致勝**造船**沒有修（不在本次範圍，造船走 `planStep`，只有主要或不動用主要計畫資源的計畫會輪到）。上面 `a7d1b0c` 的 9 個視窗裡，3 個在同一視窗以別的建造獲勝；其餘 6 個視窗沒有當下獲勝，其中 3p fixed 種子 62 那一局下一個視窗由對手獲勝，另外幾局該座位之後仍獲勝。

Q3（只報告；同「8fbfd61」節的指令，`--players 3`／`4` 各 30 局）：60 局全部由達到目標分終局，0 problems。

| 人數 | standard 勝率（95% CI） | 平均回合 | decide 平均／最大（ms） | 保底次數 | `tribe.gift` 總次數（有的局；std／easy 有的局） | 付費造船總次數（有的局；std／easy 有的局） | 策略 `harbor.place`（std；easy） |
|---|---|---|---|---|---|---|---|
| 3p | 76.7%（59.1–88.2） | 32.1 | 0.091／74.4 | 0 | 19（7；4／3） | 63（21；11／13） | 3／3；3／3 |
| 4p | 33.3%（19.2–51.2） | 28.1 | 0.053／63.7 | 0 | 48（15；8／11） | 141（26；19／18） | 7／7；10／10 |

- 3p 除 decide 時間外與 `8fbfd61` 相同。4p 的座位勝場與 standard 依座位勝率不變，soft target 的結論不變（3p 達到、4p 未達）。

### 沿海聚落看禮物（2026-12-01，`6f3b86a`）

依獨立顧問建議，未經使用者確認。只在 `forgotten-tribe` 生效；改動在 `seafarers/plan.ts` 的 `coastSettlementPlans` 與 `scenarios/tribe.ts`（`giftAccessValue`、`noGiftRoute`），規則見上面的策略清單。以下除另外註明外都在 `6f3b86a` 上量測。之後 `83d6a4f` 改了行為，重量結果見「必勝的拿禮物步」。

成因：

- fixed 盤面上，主島 34 個沿海路口到最近的禮物邊，要 3 艘船的 4 個、4 艘的 12 個、5 艘以上的 18 個（暫存腳本）。
- `islandSetupBonus` 與 `setupShipScore` 在本劇本恆為 0。沿海聚落計畫原本一有出發點就不產生，出海價值也只看島嶼聚落（`seaAccessValue`）。所以開局在離禮物遠的海岸出海之後，bot 不會再為禮物蓋更近的沿海聚落。

成對種子量測（種子 1–130 × 3、4 人 × fixed／variable 共 520 局，`mixedLevels`；對照組 `a7d1b0c`）。顧問在 `63ed766`（bot 程式碼同 `0d80125`、`a7d1b0c`）的複本上量過同一份改法；`6f3b86a` 的 520 局與它的禮物數、步數逐局相同，對照組複本也與 `a7d1b0c` 的紀錄逐局相同。

| 組合 | 局數 | 平均 `tribe.gift`（前 → 後） | 成對差（95% bootstrap CI） |
|---|---|---|---|
| 全部 | 520 | 1.354 → 1.762 | +0.408 [+0.271, +0.554]（126 局變多、56 變少、338 相同） |
| 3p fixed | 130 | 0.79 → 1.44 | +0.65 [+0.30, +1.01] |
| 3p variable | 130 | 0.74 → 1.05 | +0.31 [+0.12, +0.52] |
| 4p fixed | 130 | 2.18 → 2.38 | +0.20 [−0.06, +0.46] |
| 4p variable | 130 | 1.71 → 2.18 | +0.48 [+0.18, +0.76] |

- 步數成對差 −1.7 [−7.1, +3.8]；最長無創新高的最大值 35 → 35。`mixedLevels` 下 standard 座位勝局 410 → 415（顧問量測；只是棋力的粗估）。
- 只看種子 1–30 的 120 局是 +0.258 [−0.042, +0.550]，樣本小時區間跨 0。

比較過而沒有採用的改法（顧問在 `63ed766` 的複本上量測，本次沒有重量；成對差的對照組是沒有本改動的行為）：

| 改法 | 結果 |
|---|---|
| 只在沒有出發點時計入禮物 | 520 局 +0.073 [+0.000, +0.152]；發版種子 2.20 → 2.05。效果主要來自「已有出發點但到不了禮物」這一支 |
| 開局第 2 輪計入禮物 | 120 局 +0.025 [−0.017, +0.083]，量不到效果 |
| 上一項加本改法 | 520 局 1.719（+0.365 [+0.223, +0.512]），比只用本改法低 |
| 依 spec §7.2 調低 Q2 門檻 | 沒有用，門檻仍是 1.5。保留為退路：之後的改動讓發版組低於 1.5 時，可依 §7.2 調到不低於 1.0 並記錄實測值（本改法下 26 組最低 1.05） |

實作時另外量過一個變體：`noGiftRoute` 也不看海盜（和 `giftAccessValue` 一致）。520 局 1.721（對沒有本改動 +0.367 [+0.235, +0.510]），比 `6f3b86a` 的做法 −0.040 [−0.092, +0.012]；26 組有 16 組 ≥ 1.5、最低 0.95；發版種子相同（44、easy 2、`harbor.place` 13）。量的是沒有提交的工作樹。它沒有比較好，所以保留顧問量過的版本（`noGiftRoute` 看海盜），不一致之處列在待辦。

測試與 mutation：

- `sf-golden`、`golden-base` 0 差異，fixture 未重錄。以「實測」節的暫存雜湊腳本重跑其他 8 個 Seafarers profile 的 104 局（含 New Shores），決策雜湊與 `42f7ebf` 逐局相同。
- bots 29 檔（「審查修正」列的 28 檔加 `sf-coast`）758 passed、6 skipped；server 的劇本 bot 座位、世外部落、registry、`bots` 4 檔 69 passed；bots 型別檢查通過。沒有跑整個套件與 `pnpm verify`。
- `sf-forgotten-tribe.test.ts` 新增固定盤面：有出發點但上限內沒有禮物（easy、只剩 3 艘船的 standard）時的沿海計畫與價值（航線以規則端比對）；上限內有禮物時不規劃（含靠自己的船進到上限內）；海盜擋住時仍規劃；禮物拿完不規劃；沒有出發點時取兩種出海價值較大者；禮物估值不看海盜；只在本劇本。
- Mutation（暫存腳本逐一破壞、跑上述固定盤面、還原；提交前的工作樹，程式碼同 `6f3b86a`）：21 個之中 20 個讓測試失敗（`noGiftRoute` 恆真、恆假、拿掉劇本條件、拿掉禮物清單條件、改成不看海盜；`giftAccessValue` 回 0、拿掉劇本條件、不打距離折扣、不放新聚落、改成看海盜、上限固定 4；`coastSettlementPlans` 回到舊條件、拿掉整個條件、有出發點時不歸零島嶼價值、島嶼價值恆 0、不算禮物、只在有出發點時算禮物、禮物取代島嶼價值、兩者相加、`noGiftRoute` 上限固定 4）。存活 1 個：`giftAccessValue` 不放計畫要修的路；試過的單一聚落盤面上放不放路的估值相同，沒有找到能分辨的盤面。

發版閘門（`BOTS_SEEDS=10`，指令同上）：1 檔 68 passed、0 skipped。

| 指標 | `a7d1b0c` | `6f3b86a` | 門檻 |
|---|---|---|---|
| 平均每局 `tribe.gift` | 44／20 = 2.2 | 44／20 = 2.2 | ≥ 1.5 |
| `harbor.place`（策略作答／總數） | 15／15 | 13／13 | 策略作答 ≥ 1 |
| 拿到禮物的造船或移船 std／easy | 36／8 | 42／2 | 各 ≥ 1 |

| 人數／setup（各 5 局） | `tribe.gift` | 有禮物的局 | 拿到禮物 std／easy | 策略 `harbor.place` |
|---|---|---|---|---|
| 3p fixed | 8 | 2 | 8／0 | 2 |
| 3p variable | 8 | 2 | 6／2 | 2 |
| 4p fixed | 13 | 5 | 13／0 | 4 |
| 4p variable | 15 | 4 | 15／0 | 5 |

- VP 20、發展牌 10、港口 14；其中 4 份靠移船拿到。步數中位數 406.5、最多 587；最長無創新高中位數 11.5、最多 22。
- **easy 的共同門檻在發版組只剩 2 次，都在 3p variable 的同一局（種子 5）。** 種子 1–130 依連續 5 個種子分 26 組，每組都有 easy 拿到禮物（最少 2 次）。
- CI 種子（種子 1）的 B-POLICY-SEA：禮物計畫下一步核對 1426 次、移船候選 2 個。

120 局（種子 1–30）與 400 局（種子 31–130），「審查修正」的暫存腳本：兩批都全部由達到目標分終局，拒絕、卡死、看門狗、保底代打、守恆、殘留 pending、違規都是 0。`PROFILE_LIMITS`（5,000 步、N=60）不變。

| 範圍 | 步數（最少／中位數／p95／最多） | 最長無創新高 | 單視窗最多指令 | 有禮物的局／`tribe.gift`（平均） | VP／發展牌／港口 | 拿到禮物 std／easy | `harbor.place` | 移船（拿禮物） |
|---|---|---|---|---|---|---|---|---|
| 120 局 | 238／435／612／699 | 6／13／22／35 | 12 | 57／217（1.81） | 94／55／68 | 176／41 | 65／65 | 20（10） |
| 3p fixed 30 局 | 308／421／576／580 | 10／15.5／23／35 | 12 | 12／41（1.37） | 16／15／10 | 33／8 | 9／9 | 1（1） |
| 3p variable 30 局 | 238／378.5／516／585 | 9／12／24／25 | 12 | 8／29（0.97） | 12／8／9 | 18／11 | 8／8 | 4（1） |
| 4p fixed 30 局 | 300／500.5／613／640 | 8／13／17／18 | 12 | 20／71（2.37） | 33／14／24 | 64／7 | 24／24 | 4（2） |
| 4p variable 30 局 | 261／434／669／699 | 6／12／19／21 | 12 | 17／76（2.53） | 33／18／25 | 61／15 | 24／24 | 11（6） |
| 400 局 | 231／421／591／757 | 6／12／22／35 | 13 | 213／699（1.75） | 268／205／226 | 528／171 | 221／221 | 102（39） |

| 樣本 | 局數 | 平均 `tribe.gift` | 有禮物的局 | 3p | 4p |
|---|---|---|---|---|---|
| 種子 1–5（發版） | 20 | 2.20 | 13 | 1.60 | 2.80 |
| 種子 1–30 | 120 | 1.81 | 57 | 1.17 | 2.45 |
| 種子 31–130 | 400 | 1.75 | 213 | 1.27 | 2.23 |

- 種子 1–130 的 520 局平均 1.76；26 組中 17 組 ≥ 1.5（原本 8 組），範圍 1.05–2.75。仍有 9 組低於門檻，這 520 局裡 3 人局的平均仍低於 1.5。
- 禮物少的計數（種子 1–30，括號是 `a7d1b0c`）：用過 `build.ship` 的座位 3p 68／180（42）、4p 108／240（100）；拿過禮物的座位 3p 28（13）、4p 57（62）；沒有任何座位用過的局 3p 19（28）、4p 7（8）；沒有禮物的局 3p 40，其中 21 局有人用過（48，20 局）、4p 23，其中 16 局有人用過（20，12 局）。第一次擲骰前有任何一條到禮物邊船路的座位不變（設置沒有改）。

| 移船指標 | 種子 1–30（120 局） | 種子 31–130（400 局） |
|---|---|---|
| 總數（拿禮物／朝島嶼計畫） | 20（10／10） | 102（39／63） |
| standard／easy | 19／1 | 96／6 |
| 有移船的局；單一座位單局最多 | 13；6 次 | 55；6 次 |
| 同一座位把船移回先前移出的位置（含原路移回；其中原路移回） | 1（0） | 0（0） |
| 再次移動先前移過去的船 | 3 | 2 |
| 同一座位連續兩個自己的回合都移船 | 5 | 39 |
| 移動前保留的、價值高於該禮物的計畫被拖長（非致勝） | 0 | 0 |
| 移動前保留的、價值不高於該禮物的計畫被拖長 | 5 | 12 |
| 4 艘以內的某份禮物要多造船 | 6 | 16 |
| 任一禮物（15 艘以內）要多造船 | 12 | 43 |
| 丟掉最長道路 | 1 | 0 |
| 最長無創新高 中位數／最多：有移船的局；沒有移船的局 | 13／21；13／35 | 12／22；12／35 |

- 沒有看到原路來回移動。丟掉最長道路的那一次（3p variable 種子 12）是島嶼移船。

致勝的一步（同「審查修正」的腳本與定義）：

| 樣本 | 有致勝移船卻送了別的指令（決策／視窗／局） | 有致勝付費造船卻送了別的指令（決策／視窗／局） |
|---|---|---|
| 種子 1–30 | 4／2／1（有致勝移船的決策 7 次，送出 3 次） | 5／3／3 |
| 種子 31–130 | 0／0／0（5 次，都送出） | 7／6／6 |
| 種子 301–400 | 0／0／0（5 次，都送出） | 16／9／7 |

- 沒送出的致勝移船在 3p fixed 種子 6：把船移到穀物港口禮物會同時拿到最長道路（+2）而達標。這是既有限制（致勝判定只算 VP 標記），`a7d1b0c` 的樣本沒有遇到。該座位之後用另一步移船獲勝。
- 致勝造船的 18 個視窗：12 個在同一視窗稍後以建造獲勝；6 個沒有當下獲勝，其中 4p fixed 種子 43 之後由對手獲勝，其餘 5 個該座位之後仍獲勝。
- 審查重現的三個局面（同一支腳本，局面仍由 `0fd096e` 的軌跡取得）決策與「審查修正」表相同。

Q3（只報告；指令同「8fbfd61」節）：60 局全部由達到目標分終局，0 problems。

| 人數 | standard 勝率（95% CI） | 公平份額 | 平均回合 | decide 平均／最大（ms） | 保底次數 | `tribe.gift` 總次數（有的局；std／easy 有的局） | 付費造船總次數（有的局；std／easy 有的局） | 策略 `harbor.place`（std；easy） |
|---|---|---|---|---|---|---|---|---|
| 3p | 76.7%（59.1–88.2） | 33.3% | 31.8 | 0.100／74.4 | 0 | 19（10；6／4） | 76（22；12／14） | 3／3；1／1 |
| 4p | 46.7%（30.2–63.9） | 25.0% | 28.6 | 0.067／72.9 | 0 | 64（21；11／16） | 185（30；22／24） | 9／9；12／12 |

- soft target（公平份額 + 10 pp）：3p 達到（+43.3 pp）；4p 達到（+21.7 pp；`a7d1b0c` 是 33.3%、未達）。各 30 局、區間寬，不據此宣稱棋力提升。
- 座位順序的勝率偏差：3p 座位 1–3 是 30.0%、43.3%、26.7%（均勻分布卡方 p = 0.50）；4p 座位 1–4 是 43.3%、46.7%、3.3%、6.7%（p = 0.0002）。standard 依所坐座位的勝率：3p 80.0%、90.0%、60.0%（同質性卡方 p = 0.27），4p 75.0%、87.5%、0%、14.3%（p = 0.0007）；每格 7–10 局。

### 必勝的拿禮物步（2026-12-01，`83d6a4f`）

唯讀驗證指出的缺口。行為改在 `83d6a4f`（連同測試）；以下除另外註明外都在該 commit 上量測。只在 `forgotten-tribe` 生效，沒有改 rules。

| 缺口 | 處理 |
|---|---|
| 付費造船到禮物就能獲勝時沒有立即送出 | `phase` 另外看付費造船（`winningGiftBuild`），standard 與 easy 都直接送 |
| 致勝判定沒算拿禮物那一步同時取得最長道路 | 淨分改看這一步之後的最長道路持有者（`longestRoadAfter`），任何禮物種類、造船與移船都算；丟獎勵的判定改用同一個函式（結果與原本相同） |
| 港口禮物的沿海估值、不放計畫的路兩項沒有固定盤面 | 補上，見下面的 mutation |
| FIDELITY 的 R-SFX-S5 沒寫沿海聚落看禮物 | 補一句；同列的致勝敘述一併更新 |

回報的局面：

- 3p fixed 種子 6（移船 103→127 拿穀物港口、取得最長道路，11 → 13 分）：`83d6a4f` 在 seq 475 送出並獲勝。
- 4p fixed 種子 426 的 bot1：以 `8da8273` 的 bot（程式碼同 `6f3b86a`）重跑，seq 760、784、788、794、813、823 唯一能獲勝的拿禮物步是造船到邊 30 的**蓋住的發展牌**，牌剛好是分數卡。投影沒有牌的身分，bot 不能依此行動（B-FAIR），所以這個重現不屬於付費造船的缺口，`83d6a4f` 在同一局的 seq 760 仍然沒有送出；之後的軌跡和舊版不同（bot3 勝，529 步；舊版 575 步）。3p fixed 種子 483 的 bot2（邊 2）也是同一種情況。

測試與 mutation：

- `sf-golden`、`golden-base` 0 差異，fixture 未重錄。以「實測」節的暫存雜湊腳本重跑其他 8 個 Seafarers profile 的 104 局，決策雜湊與 `42f7ebf` 逐局相同。
- bots 29 檔（同「沿海聚落看禮物」）776 passed、6 skipped；server 的劇本 bot 座位、世外部落、registry、`bots` 4 檔 69 passed；bots 型別檢查通過。沒有跑整個套件與 `pnpm verify`。
- `sf-forgotten-tribe.test.ts` 新增固定盤面：必勝的付費造船（排在報價、發展卡、城市與聚落之前；付不起、蓋住的分數卡、其他劇本都不送）；造船與移船（含價值 0 的港口）取得最長道路而獲勝、少 1 分時不送；最長道路的持有者語意（改投影的持有者、長度與座位）與 5 段下限；250 個三家都有航線的盤面上，各差 1–4 分時是否有必勝步與規則端試套用一致；新聚落帶來港口位置時港口禮物不打折（位置被占掉時打折）；沿海估值先放上計畫要修的路（路口 43 的聚落沿海岸修到路口 31，放路後 4 艘內到不了禮物）。「沿海聚落看禮物」記載存活的 mutation（不放計畫的路）現在由最後一個盤面分辨。
- 原本用 `dearPlanBoard` 的三個固定盤面測試改為先依規則端重算最長道路（放置 helper 不重算，原盤面是 5 段以上卻無人持有的狀態，在新判定下那一步會取得獎勵而獲勝）。
- Mutation（暫存腳本逐一破壞、跑本劇本的必勝步、移船與沿海聚落三組測試、還原；提交前的工作樹，bot 程式碼同 `83d6a4f`）：31 個全部讓測試失敗（`phase` 沒掛上；沒有必勝造船、沒有必勝移船；造船不看費用、劇本、`legalShips`；造船與移船用舊長度；不算最長道路、只算取得、回到只認 VP 標記、獎勵算 1 分、VP 不計、每種禮物都計 1 分、改成大於目標、只看公開分數；下限 4 段、沒有下限、不代入自己的長度；平手易手、持有者永不易手、取最長的挑戰者、忽略持有者、持有者不看資格；同長取座位最後、依玩家順序、取最短；永不丟獎勵；沿海估值用原盤面算港口、港口永不打折、不放計畫的路）。前兩節的 mutation 沒有在 `83d6a4f` 重跑。

發版閘門（`BOTS_SEEDS=10`，指令同上）：1 檔 86 passed、0 skipped。平均每局 `tribe.gift` 44／20 = 2.2、`harbor.place` 13／13、std／easy 拿到禮物 42／2、VP／發展牌／港口 20／10／14、其中 4 份靠移船拿到，各人數／setup 的表與 `6f3b86a` 相同；步數中位數 406.5、最多 587、最長無創新高中位數 11.5、最多 22。與 `6f3b86a` 逐局比，只有 3p fixed 種子 4（474 → 472 步）與 3p variable 種子 5（314 → 310 步）不同。easy 的共同門檻仍只有同一局的 2 次。CI 種子的 B-POLICY-SEA 核對次數沒有重量（斷言通過）。

120 局（種子 1–30）與 400 局（種子 31–130），同前的暫存腳本（加上免費路線的計數）：兩批都全部由達到目標分終局，拒絕、卡死、看門狗、保底代打、守恆、殘留 pending、違規都是 0。`PROFILE_LIMITS` 不變。

| 範圍 | 步數（最少／中位數／p95／最多） | 最長無創新高 | 單視窗最多指令 | 有禮物的局／`tribe.gift`（平均） | VP／發展牌／港口 | 拿到禮物 std／easy | `harbor.place` | 移船（拿禮物） |
|---|---|---|---|---|---|---|---|---|
| 120 局 | 238／435／612／699 | 6／13／22／35 | 12 | 57／218（1.82） | 94／55／69 | 177／41 | 65／65 | 20（10） |
| 3p fixed 30 局 | 308／421／576／580 | 10／15.5／23／35 | 12 | 12／41（1.37） | 15／15／11 | 33／8 | 9／9 | 1（1） |
| 3p variable 30 局 | 238／378.5／516／585 | 9／12／24／25 | 12 | 8／29（0.97） | 12／8／9 | 18／11 | 8／8 | 4（1） |
| 4p fixed 30 局 | 300／500.5／613／640 | 8／13／17／18 | 12 | 20／71（2.37） | 33／14／24 | 64／7 | 24／24 | 4（2） |
| 4p variable 30 局 | 261／434／669／699 | 6／12／19／21 | 12 | 17／77（2.57） | 34／18／25 | 62／15 | 24／24 | 11（6） |
| 400 局 | 231／421／591／757 | 6／12／22／35 | 13 | 215／706（1.77） | 273／206／227 | 535／171 | 220／220 | 101（38） |

| 樣本 | 局數 | 平均 `tribe.gift` | 有禮物的局 | 3p | 4p |
|---|---|---|---|---|---|
| 種子 1–5（發版） | 20 | 2.20 | 13 | 1.60 | 2.80 |
| 種子 1–30 | 120 | 1.82 | 57 | 1.17 | 2.47 |
| 種子 31–130 | 400 | 1.77 | 215 | 1.29 | 2.25 |

- 種子 1–130 的 520 局平均 1.78（924 份）；26 組中 17 組 ≥ 1.5，範圍 1.1–2.8，每組都有 easy 拿到禮物（最少 2 次）。與 `a7d1b0c` 的成對區間沒有重算。與 `6f3b86a` 比，1–30 有 4 局、31–130 有 10 局的步數、禮物數、移船數或停滯欄不同。
- 禮物少的計數（種子 1–30）：用過 `build.ship` 的座位 3p 68／180、4p 108／240；拿過禮物的座位 3p 28、4p 57；沒有任何座位用過的局 3p 19、4p 7；沒有禮物的局 3p 40（21 局有人用過）、4p 23（16 局）。和 `6f3b86a` 相同。

| 移船指標 | 種子 1–30（120 局） | 種子 31–130（400 局） |
|---|---|---|
| 總數（拿禮物／朝島嶼計畫） | 20（10／10） | 101（38／63） |
| standard／easy | 19／1 | 96／5 |
| 有移船的局；單一座位單局最多 | 13；6 次 | 54；6 次 |
| 同一座位把船移回先前移出的位置（含原路移回；其中原路移回） | 1（0） | 0（0） |
| 再次移動先前移過去的船 | 3 | 2 |
| 同一座位連續兩個自己的回合都移船 | 5 | 39 |
| 移動前保留的、價值高於該禮物的計畫被拖長（非致勝） | 0 | 0 |
| 移動前保留的、價值不高於該禮物的計畫被拖長 | 4 | 12 |
| 4 艘以內的某份禮物要多造船 | 6 | 16 |
| 任一禮物（15 艘以內）要多造船 | 12 | 43 |
| 丟掉最長道路 | 1 | 0 |
| 最長無創新高 中位數／最多：有移船的局；沒有移船的局 | 13／21；13／35 | 12／22；12／35 |

必勝的拿禮物步（行動階段、沒有 pending 的每個行動決策上，以規則端試套用所有到禮物邊的移船與付費造船；「沒送出」是有必勝步卻送了不會獲勝的指令。401–500 的舊版數字是唯讀驗證用同一支腳本在 `6f3b86a` 的 bot 程式碼上跑的）：

| 樣本（局數） | `6f3b86a` 沒送出的移船（決策／視窗／局） | `6f3b86a` 沒送出的造船 | `83d6a4f` 沒送出的移船 | `83d6a4f` 沒送出的造船 | `83d6a4f` 有必勝步的決策（移船／造船） |
|---|---|---|---|---|---|
| 種子 1–30（120） | 4／2／1 | 5／3／3 | 0／0／0 | 0／0／0 | 3／17 |
| 種子 31–130（400） | 0／0／0 | 7／6／6 | 0／0／0 | 0／0／0 | 5／44 |
| 種子 301–400（400） | 0／0／0 | 16／9／7 | 0／0／0 | 0／0／0 | 5／42 |
| 種子 401–500（400） | 0／0／0 | 30／12／8 | 0／0／0 | 6／2／2 | 5／60 |

- `83d6a4f` 剩下的 6 個決策就是上面的 3p fixed 種子 483 與 4p fixed 種子 426：蓋住的分數卡。
- Road Building 的免費船（不在上表的定義內，另外計數）：有必勝的免費造船卻放了別的棋子，四批共 1,320 局只有種子 31–130 的 3 個決策、2 局。3p fixed 種子 88 在同一視窗稍後造那艘船獲勝；4p fixed 種子 61（視窗 94）放了兩條路後結束回合，該座位在視窗 98 才獲勝。沒有修（本次只補付費造船與移船）。
- 審查重現的三個局面（同一支腳本，局面仍由 `0fd096e` 的軌跡取得）決策與「審查修正」表相同。

Q3（只報告；指令同「8fbfd61」節）：60 局全部由達到目標分終局，0 problems。

| 人數 | standard 勝率（95% CI） | 公平份額 | 平均回合 | decide 平均／最大（ms） | 保底次數 | `tribe.gift` 總次數（有的局；std／easy 有的局） | 付費造船總次數（有的局；std／easy 有的局） | 策略 `harbor.place`（std；easy） |
|---|---|---|---|---|---|---|---|---|
| 3p | 76.7%（59.1–88.2） | 33.3% | 31.8 | 0.096／73.7 | 0 | 20（10；6／5） | 77（22；12／15） | 3／3；1／1 |
| 4p | 46.7%（30.2–63.9） | 25.0% | 28.6 | 0.062／67.9 | 0 | 64（21；11／16） | 185（30；22／24） | 9／9；12／12 |

- 勝局、座位勝場與依座位的勝率和 `6f3b86a` 相同，soft target 的結論不變（3p、4p 都達到）。

### 偏離與待辦

已決事項（2026-12-01，使用者授權的顧問決定）：

- easy 的禮物航線上限維持 3 艘，spec §4.5 世外部落列已同步改成 3 艘。理由：3 艘仍短於 standard 的 4 艘，符合 SB-D3 的「較短的船路徑」，§4.5 一般列本來就是 3，屬於切片校準範圍；改回 2 艘就得放掉 §7.2 的共同門檻（那需要使用者本人同意）或讓 easy 在設置放船。顧問在 `63ed766` 的複本（沒有沿海聚落改動）量種子 1–30 的 120 局：上限 2 時 easy 拿到禮物 0 次（上限 3 是 42 次）、easy 付費造船 11 次（105 次），平均禮物成對差 −0.29 [−0.48, −0.14]；發版種子 1–5 的 easy 也是 0。幾何上最近的禮物至少 3 艘（見「沿海聚落看禮物」的成因）。上限 2 沒有在沿海聚落改動之上量過。

spec 沒給公式或前後不一致、由實作決定的部分（未經使用者確認）：

- **easy 的禮物航線上限 3 艘（原本 §4.5 世外部落列寫 2 艘，已追認，見上面的已決事項）。** 單一主島聚落到最近的禮物邊至少 3 艘（固定盤面測試），而 easy 設置時只放路；上限 2 艘時 120 局 easy 造船 11 次、拿到禮物 0 次，過不了 §7.2 的共同門檻。3 艘是 §4.5 一般列的上限。
- 港口估值的公式、0.14 與 0.5 是實作決定；「沒有海岸村落」讀成「現在沒有可放港口的邊」（有海岸村落但旁邊已有港口也打折）。暫存中、還沒放下的港口不算進現在匯率。
- `harbor.place` 的邊：同一種港口放哪裡匯率都一樣，改以保留之後可放的位置決定。
- 「easy 解除移船限制」只解除到禮物移船；easy 在世外部落仍不為島嶼計畫移船。
- 移船保護與最長道路的檢查不在切片計畫內。保護只看目前保留的計畫（各前 3 名）之中價值高於該禮物的，其他禮物航線不受保護（見「審查修正」的移船表）。島嶼移船對禮物計畫的保護沒有比價值，維持原樣。
- 必勝判定只算確定的分數（VP 標記與最長道路）。蓋住的發展牌剛好是分數卡時 bot 看不到，不為此造船或移船（見「必勝的拿禮物步」的 401–500）；差 1 分時是否值得賭一張蓋住的牌沒有做、也沒有量。
- 必勝一步只看現在就能送出的移船與付費造船。Road Building 的免費船沒有接管（1,320 局有 2 局漏掉當下的必勝放置，見同節）；先用銀行交易或豐收之年湊船的費用才贏得到的情況沒有處理、也沒有量。
- 擲骰前打的騎士（base 的 `knightDecision`）沒有檢查海盜會不會擋住之後的必勝步；沒有量測。
- 禮物計畫的價值只算目標禮物；路徑經過其他禮物邊時順路拿到的不加分。
- 海盜評分與打騎士移海盜仍只看島嶼聚落計畫，沒有算禮物航線；影響沒有量測。
- 設置沒有改：起始村落與開局船不看禮物（`islandSetupBonus` 在本劇本恆為 0，因為其他島都不能蓋）。沒有離禮物夠近的建築時，只能靠之後的沿海聚落靠近；`83d6a4f` 種子 1–30 仍有 63／120 局沒有禮物。
- Q2 的平均次數仍不穩：`83d6a4f` 的種子 1–130 分 26 組有 9 組低於 1.5（最低 1.1），其中 3 人局的平均低於 1.5；easy 在發版組只拿到 2 次禮物。之後任何讓對局結果改變的修改都要重跑閘門。
- `noGiftRoute` 看海盜、`giftAccessValue` 不看：海盜暫時擋住上限內所有航線時，現有棋子的航線會算進每個沿海路口的出海價值，沒有帶來新航線的路口也可能被規劃。改成一致的變體量過，沒有比較好（見「沿海聚落看禮物」）。
- `noGiftRoute` 把到得了但價值 0 的港口也算到得了：上限內只剩這種禮物時，不會為其他禮物蓋沿海聚落。沒有量過。
- 沿海聚落改動對棋力只有 `mixedLevels` 勝局與 Q3 30 局的粗估。
- 切片計畫 §3：第 13 列：`0d80125` 起 SF 模組提供 `phase`，已從 `sf-duty.test.ts` 的清單移除；第 14 列的敘述在 SB1 已改成只指尚未開放的劇本，不需再改。
- 開 PR 前的雙審與最新 head 的 `pnpm verify` 已完成（#254 已合併，結果見 PR 內文）。
- 發版閘門守門（同一顧問決定）：rc 閘門時若 S5 的平均掉到 1.5 以下，依 §7.2 調低門檻（不低於 1.0）並記錄實測值；若 easy 的共同門檻掉到 0，除非使用者同意放掉門檻，依 SB-D2 把 `forgotten-tribe` 留到下一版。

## SB6：開放卡坦奇觀（S8）

分支 `feat/sf-bots-wonders`，基準 `62e1722`（含 SB0a–SB5：#247–#254）。平台改動 commit `e8a0f55`，劇本策略 commit `9529131`。開 PR 前 rebase 到 `90a9413`（只多 #255 的測試逾時與 #256 的文件），本節引用的 `e8a0f55`、`9529131`、`4ab1dd8`、`138051e` 對應分支上的 `f5579fc`、`605bea5`、`243fc39`、`0e9639a`。

### 內容

| 位置 | 內容 |
|---|---|
| `modules/types.ts`、`heuristic.ts`、`economy.ts`（`e8a0f55`） | N7 的 `keepCandidate`：立即建造、主要計畫（目標指令或下一步被擋時略過整個計畫，由下一個遞補）、其他計畫的步驟、銀行交易、發展卡與道路；主動開價與 `handRelief` 讀遞補後的主要計畫。`hurts` 移到 `economy.ts` 匯出。沒有模組提供時不呼叫 |
| `seafarers/scenarios/wonders.ts`（新） | `wondersPhase`（致勝步、認領與 standard 的認領例外）；`wondersAnswerPending`（致勝的免費路線）；`wonderLevelPlans`／`wonderSitePlans` 與下一步；`wonderActions`；`wonderKeepCandidate`；`wonderDefenseCandidates`。都以 `scenario === 'wonders-of-catan'` 為條件 |
| `seafarers/scenarios/awards.ts`（新） | `longestRoadAfter` 從 `tribe.ts` 抽出，改成讀每位玩家的假設長度；世外部落的行為不變 |
| `seafarers/plan.ts`、`actions.ts`、`bandit.ts`、`index.ts` | 掛上兩種計畫與下一步、行動候選、免費路線（奇觀條件的路與船）、`phase`、防守候選（接在海盜候選之後，easy 守門不變）、`answerPending`、`keepCandidate`；`SUPPORTED_SCENARIOS` 加 `wonders-of-catan` |
| bots 測試 | `sf-wonders-of-catan.test.ts`（新）：B-GAME（另逐步以規則端試套用，核對有致勝步就送出）、Q2、固定與隨機盤面；`keep-candidate.test.ts`（新）：N7 各套用點；`families.ts`、`support.test.ts`、`sf-duty.test.ts` 同步 |
| server 測試 | `seafarers-scenario-bots.test.ts` 的 S8 改成可加入；`bots.test.ts`、`seafarers-scenarios-registry.test.ts`、`seafarers-wonders-of-catan.test.ts` 同步 |
| 文件 | `docs/SPEC.md` §4.9、§5.7（含矩陣 S8 列）、`docs/API.md`、`docs/FIDELITY.md`（S8、S10b）、spec §5.7 加實作註記 |

策略與參數（實作值；校準步驟沒有改任何一項，對照結果見「發版閘門與校準」）：

- `wondersPhase` 依序：（1）做了就獲勝的一步，順序是移船、蓋層、城市、村落、道路、船，兩種難度都不經 topK，排在報價與發展卡之前。蓋層致勝＝第 4 層，或分數 ≥ 10 而且這一層讓層數嚴格領先；其他指令要自己層數已嚴格領先，而且確定得到的分數（建築 1 分、首登小島 1 分、最長道路依這一步之後所有人的長度 ±2）達到 10。（2）`claimable` 非空時認領完成 ETA 最小的一張（easy 由 topK 3 挑）；standard 在只有一張、而且認領例外成立時先送那次建造（依序試城市、村落、道路、船）。
- 蓋層：非致勝第 n 層的值 0.5 + 0.25·n，致勝 10；計畫的 ETA 是一層的費用（四層的完成 ETA 只用於認領）。
- 保留（`WONDER_KEEP_ETA = 4`）：下一層 ETA ≤ 4 輪時，擋掉會讓已持有的下一層費用減少的 `build.city`、`build.settlement`、`build.devCard`、`build.road`、`build.ship` 與 `trade.bank`。當場致勝的指令放行；銀行交易只在通往一個獲勝的建造時放行（換進它還缺的牌，而且剩下的缺口能再靠銀行交易補滿；`29123d5` 之前是層數嚴格領先、分數 ≥ 9 就放行所有銀行交易）。
- 認領條件計畫：每張無人持有的牌估一個下一步，值 =（建築本身的價值 + `WONDER_SITE_VALUE` 1）× 0.9^道路數，除以（1 + 整個條件成本的 ETA + 0.35 × 道路數）；同一步只留分數高者，保留前 3 名；已有任何一張符合條件時不產生。標記與港口只沿道路找（≤ 3 條）。大城堡還差的分數每分以一座城市的成本估計；巨像缺的路線每段以一條路估計，路線那一步取加長最多的一條合法路或船。下一步就是建築時另外回傳立即候選。
- 防守：威脅者建築旁的陸地格，分數 = `robberCandidates` 原分數 + `WONDER_THREAT_WEIGHT` 3 × 威脅者在該格的產能點數（城市加倍）。

### 實測（`9529131`）

以下的量測用的 bot 原始碼同 `9529131`。兩批較大樣本、雜湊比對與本劇本／golden 測試在提交後跑；其餘 bots 與 server 測試在提交前的工作樹跑（原始碼相同）。這一步沒有跑 `BOTS_SEEDS=10`、Q3、整個套件與 `pnpm verify`；前兩項見下面的「發版閘門與校準」。

- `sf-golden`、`golden-base` 0 差異，fixture 未重錄。
- 其他 Seafarers 劇本行為不變：以不提交的暫存腳本在 `62e1722` 的 bot 原始碼與 `9529131` 各跑四島群島、穿越荒漠、新世界、布匹產地、未知海域、世外部落、New Shores（3、4 人）、海盜巢穴 × 各 setup mode × 種子 1–4（`mixedLevels`，最多 700 步），104 局的步數、seq 與決策雜湊逐局相同。
- 測試：bots 19 檔（golden、`sf-duty`、`support`、`matrix`、劇本保底／固定盤面／fuzz、`sf-islands-parity`、`sf-frames`、`sf-fuzz`、`sf-sea`、`sf-decisions`、`policy-instrument`、`history-invariance`、`keep-candidate`、`hand-relief`、`plan-bank-trade`、本劇本）419 passed、1 skipped；另 15 檔（六個已開放劇本、`sf-fair`、`sf-game`、`sf-coast`、`sfck-game`、`sfck-strategy`、`sfck-hooks`、`decisions`、`policy`、`harness-guards`）400 passed、6 skipped；server 6 檔（劇本 bot 座位、奇觀、registry、`bots`、variable setup S10b、`seafarers-bots`）91 passed；bots 與 server 型別檢查通過。提交後在 `9529131` 重跑本劇本、`sf-golden`、`golden-base`：77 passed、1 skipped。
- CI 種子（種子 1）的 Q1 通過：

| 人數／setup | 步數 | 最長無創新高 | 終局 | `wonder.built` | 認領 std／easy |
|---|---|---|---|---|---|
| 3p fixed | 298 | 9 | `wonderComplete` | 5 | 1／1 |
| 3p variable | 368 | 18 | `wonderLead` | 1 | 1／2 |
| 4p fixed | 354 | 12 | `wonderComplete` | 10 | 2／2 |
| 4p variable | 339 | 19 | `wonderComplete` | 4 | 2／0 |

- 較大樣本（暫存腳本，不提交；3、4 人 × fixed／variable，`mixedLevels`）。每一步另以規則端試套用蓋層、城市、村落、道路、船、移船與手上的騎士（行動階段，含 Road Building 進行中），有當場獲勝的指令而 bot 送了不會獲勝的指令記一次「漏掉」。不含需要兩個指令以上的獲勝方式。中位數取排序後第 `floor(n/2)` 個、p95 取第 `floor(0.95 n)` 個（從 0 起算）。

| 範圍 | 終局 `wonderComplete`／`wonderLead` | 平均 `wonder.built` | 認領 std／easy | 步數（中位數／p95／最多） | 最長無創新高 | 拒絕、卡死、看門狗、保底代打 | 有致勝步的決策／漏掉 |
|---|---|---|---|---|---|---|---|
| 種子 1–30（120 局） | 106／14 | 5.975 | 186／139 | 346／520／586 | 15／28／33 | 0 | 120／0 |
| 種子 31–130（400 局） | 358／42 | 6.10 | 607／458 | 352／515／626 | 15／26／36 | 0 | 399／0 |

- 兩批 520 局全部終局。認領的牌（種子 31–130，std／easy）：大城堡 217／140、大劇院 159／143、長城 161／92、大橋 42／41、巨像 28／42。
- **standard 的認領例外在這 520 局裡一次都沒有觸發**（可認領時送出的指令全是 `wonder.choose`）；它只由固定盤面測試涵蓋。
- 最長無創新高最多 36 次擲骰，遠低於暫訂的 N=80，所以沒有啟用 `progress`。
- Mutation 確認（暫存腳本逐一破壞、跑對應測試、還原）：N7 骨架 14 個（四個套用點與其細節）全部讓 `keep-candidate.test.ts` 失敗。劇本 96 個（勝利判定與得分、致勝步的各來源、五張牌的條件、認領與例外、蓋層、保留規則與放行、兩種計畫與免費路線、防守與威脅者、easy 的例外與防守限制），94 個讓 `sf-wonders-of-catan.test.ts` 失敗；存活的 2 個是等價寫法（拿掉 `wondersOf` 的劇本條件：其他劇本本來就沒有 `wonders` 投影；`leads` 拿掉 `level > 0`：有對手時 0 層不會嚴格高於任何人）。大部分是在測試還沒加完的版本上確認的，之後只重跑了先前存活的項目與依賴改過的隨機盤面的項目，沒有在最後版本全部重跑。

### 發版閘門與校準（2026-12-01）

以下在 `4ab1dd8` 上量測；它和實作 commit `9529131` 只差本紀錄，程式碼相同。閘門一次通過，沒有調整任何策略、參數或門檻，沒有發現需要修的未終局、卡死、被拒或停滯。

指令：

```bash
BOTS_SEEDS=10 pnpm --filter @katan/bots exec vitest run test/sf-wonders-of-catan.test.ts --maxWorkers 2 --testTimeout 120000 --silent=false --disableConsoleIntercept
```

1 檔 61 passed、0 skipped。profile 是 3、4 人 × fixed／variable × 種子 1–5 共 20 局，Q1 全過（含 B-POLICY-SEA 與逐步的致勝步掃描）：20 局都終局，`cause` 是 `wonderComplete` 16（80%）、`wonderLead` 4（20%），沒有一局缺 `cause`。

Q2（profile 合計）：

| 指標 | 實測 | 門檻 | 基線（spec §7.2） |
|---|---|---|---|
| 平均每局 `wonder.built` | 112／20 = 5.6 | ≥ 4 | 無法完賽 |
| 策略送出的 `wonder.choose` std／easy | 31／20 | 共同門檻：各 ≥ 1 | — |

| 人數／setup（各 5 局） | `wonderComplete`／`wonderLead` | `wonder.built`（平均） | 認領 std／easy | 步數（最少–最多） | 最長無創新高（最多） |
|---|---|---|---|---|---|
| 3p fixed | 3／2 | 22（4.4） | 6／4 | 295–343 | 20 |
| 3p variable | 3／2 | 21（4.2） | 6／5 | 259–396 | 28 |
| 4p fixed | 5／0 | 43（8.6） | 10／7 | 266–511 | 21 |
| 4p variable | 5／0 | 26（5.2） | 9／4 | 211–452 | 20 |

較大樣本（不提交的暫存腳本，3、4 人 × fixed／variable，`mixedLevels`）。種子 1–130 共 520 局全部終局；拒絕、卡死、看門狗、保底代打、殘留 pending、資源守恆、非行動者指令、每視窗上限與道路／船配件數違規都是 0（腳本不含 B-POLICY-SEA）。每個行動者決策（擲骰前與行動階段）另以規則端試套用蓋層、城市、村落、道路、船、移船與手上的騎士，有當場獲勝的指令而送出的指令不會獲勝時記一次「漏掉」。中位數是中間兩值的平均、p95 取最近秩，所以和「實測」節的中位數、p95 略有不同。

| 範圍 | `wonderComplete`／`wonderLead` | 平均 `wonder.built` | 認領 std／easy | 步數（最少／中位數／p95／最多） | 最長無創新高（最少／中位數／p95／最多） | 單視窗最多指令 | 有致勝步的決策／漏掉 |
|---|---|---|---|---|---|---|---|
| 種子 1–5（發版） | 16／4 | 5.60 | 31／20 | 211／339／452／511 | 9／15／21／28 | 11 | 20／0 |
| 種子 1–30（120 局） | 106／14 | 5.98 | 186／139 | 156／345.5／511／586 | 6／15／27／33 | 11 | 120／0 |
| 種子 31–130（400 局） | 358／42 | 6.10 | 607／458 | 158／351.5／515／626 | 7／15／26／36 | 15 | 400／0 |
| 1–30 的 3p fixed 30 局 | 24／6 | 5.57 | 41／31 | 156／338／544／580 | 8／17／30／33 | 11 | 30／0 |
| 1–30 的 3p variable 30 局 | 26／4 | 5.60 | 38／34 | 167／345.5／576／586 | 9／15.5／28／33 | 11 | 30／0 |
| 1–30 的 4p fixed 30 局 | 27／3 | 6.57 | 57／37 | 216／351.5／501／511 | 6／13／21／25 | 11 | 30／0 |
| 1–30 的 4p variable 30 局 | 29／1 | 6.17 | 50／37 | 211／349.5／476／510 | 7／14／22／23 | 11 | 30／0 |

- Q2 穩定：種子 1–130 依連續 5 個種子分成 26 組（每組 20 局，與發版局數相同），平均 `wonder.built` 4.95–6.80，26 組全部 ≥ 4；每組 standard 至少認領 27 次、easy 至少 17 次。
- 認領次數（standard／easy）：

| 範圍 | 長城 | 大橋 | 大劇院 | 大城堡 | 巨像 |
|---|---|---|---|---|---|
| 種子 1–5 | 8／2 | 2／3 | 7／9 | 13／6 | 1／0 |
| 種子 1–30 | 44／36 | 14／13 | 49／41 | 71／41 | 8／8 |
| 種子 31–130 | 161／92 | 42／41 | 159／143 | 217／140 | 28／42 |

- 520 局的勝者持有：大城堡 209、大劇院 164、長城 115、大橋 26、巨像 6。standard 與 easy 的座位數相同（各 910 座位局），勝場 368／152。
- standard 的認領例外在 520 局裡仍然 0 次（可認領時送出的都是 `wonder.choose`）。
- **要兩步才贏得到**：另在每個 `turn.end`（43,484 次）試「一筆銀行交易 ＋ 一個指令」，3 次可以獲勝而 bot 結束回合（種子 22、41、46，都是換一張牌後蓋村落）。種子 22、41 的該座位之後仍獲勝；種子 46（4p fixed，easy 座位 bot2）由別人獲勝，即 520 局中 1 局因此改變勝者。沒有掃豐收之年與 Road Building 的兩步。依切片範圍這不是當場致勝，沒有改。

`PROFILE_LIMITS` 定稿：8,000 步、N=80（沿用暫訂值）。最長無創新高 36 次擲骰不到 N 的一半，沒有啟用 `progress`；最長局 626 步。量測寫在 `harness.ts` 的條目旁。

Q3（只報告）：`bench/survey.mjs 30 --profile sf-wonders-of-catan-2025 --players <n> --roles standard:easy --setup-mode fixed --trajectory`，game 0–29（種子自 10000 起）。60 局全部終局，0 problems。

| 人數 | standard 勝率（95% CI） | 公平份額 | 平均回合 | decide 平均／最大（ms） | 保底次數 | `wonder.chosen`（有的局；std／easy 有的局） | `wonder.built`（每局；有的局；std／easy 有的局） | `wonderComplete`／`wonderLead` | 付費造船（有的局；std／easy 有的局） |
|---|---|---|---|---|---|---|---|---|---|
| 3p | 66.7%（48.8–80.8） | 33.3% | 27.6 | 0.123／103.4 | 0 | 66（30；27／25） | 158（5.27；30；26／21） | 24／6 | 93（27；14／23） |
| 4p | 43.3%（27.4–60.8） | 25.0% | 21.5 | 0.085／76.0 | 0 | 89（30；27／29） | 187（6.23；30；27／26） | 28／2 | 96（26；12／20） |

- soft target（公平份額 + 10 pp）：3p（+33.3 pp）與 4p（+18.3 pp）都達到。
- 較大樣本（同指令改 200 局、game 0–199，含上面的 30 局，輸出不加 `--jsonl`）：3p 61.5%（54.6–68.0，+28.2 pp）、4p 47.0%（40.2–53.9，+22.0 pp），400 局全部終局、保底 0 次；`wonder.built` 每局 5.16／6.45，`wonderComplete`／`wonderLead` 153／47 與 183／17。
- 座位順序的勝率偏差（30 局）：3p 座位 1–3 是 23.3%、43.3%、33.3%（均勻分布卡方 p = 0.41）；4p 座位 1–4 是 23.3%、23.3%、16.7%、36.7%（p = 0.47）。standard 依所坐座位的勝率：3p 50.0%、80.0%、70.0%（同質性卡方 p = 0.35；200 局是 46.3%、62.7%、75.8%，p = 0.0022），4p 37.5%、25.0%、42.9%、71.4%（p = 0.33；200 局 46%、40%、44%、58%，p = 0.31）。fixed 盤面每局相同，成因沒有分析，只記錄。

spec §5.7 數值的對照（不提交的暫存腳本，只換掉焦點座位的模組鉤子）：種子 1–100 × 3、4 人 × fixed／variable，每個變體 400 局；全部座位 standard，焦點座位（逐局輪換）換成變體，其餘用現行值。成對差是同種子、同焦點座位和現行比的勝率差（常態近似）。把現行值照抄進腳本的版本和原版逐項相同；所有變體 400 局全部終局。

| 保留門檻（下一層 ETA ≤ n 輪） | 焦點勝場（勝率） | 成對差 pp（95% CI） | 焦點勝負不同的局 | 焦點座位／全桌 `wonder.built` 每局 |
|---|---|---|---|---|
| 4（現行） | 113（28.3%） | — | — | 1.72／6.01 |
| 沒有 `keepCandidate` | 68（17.0%） | −11.3（−15.1～−7.4） | 67 | 0.83／5.39 |
| 2 | 112（28.0%） | −0.3（−3.3～2.8） | 39 | 1.55／5.83 |
| 8 | 116（29.0%） | +0.8（−1.6～3.1） | 23 | 1.78／6.06 |
| 不限 | 119（29.8%） | +1.5（−1.2～4.2） | 30 | 1.80／6.06 |

| 防守的威脅權重 | 焦點勝場（勝率） | 成對差 pp（95% CI） | 焦點勝負不同的局 |
|---|---|---|---|
| 3（現行） | 113（28.3%） | — | — |
| 拿掉防守 | 115（28.8%） | +0.5（−0.9～1.9） | 8 |
| 6 | 114（28.5%） | +0.3（−0.2～0.7） | 1 |

- 保留費用本身有量得到的作用；門檻 2 到不限之間看不出勝率差異，維持 4。防守的強盜權重看不出作用（焦點座位約 300 次決策有防守候選），維持 3。
- 蓋層價值（0.5 + 0.25·n、致勝 10）、`WONDER_SITE_VALUE`、認領例外的倍數沒有個別對照。Q2 有餘裕、Q3 達標，沒有調整。

只在第 3 層、公開分數未到 8 的威脅者（spec §5.7 的 follow-up 判斷；種子 1–130 的 520 局，`mixedLevels`，暫存腳本）：1,005 筆完成的交易中有 116 筆的一方是這種威脅者（97 局）。其中 61 局是它交易前付不起下一層、交易後付得起，並在同一回合以 `wonderComplete` 獲勝（`wonderComplete` 共 464 局）；交易對手 standard 22 局、easy 39 局。這是上限：沒有檢查它不靠這筆交易能不能改用銀行湊齊。**建議另開 follow-up**（讓 standard 拒絕這種交易需要一個看得到對手的交易鉤子，本切片不做）；防守限 standard，影響範圍最多是這 22／520 局。

定稿註解之後的 tree（只改 `harness.ts` 的註解與條目順序）重跑上面的發版指令，計數表逐欄相同；另跑 `sf-golden`、`golden-base`、`matrix`、`harness-guards`、本劇本（CI 種子數）：5 檔 124 passed、1 skipped（golden 0 差異，fixture 未重錄），`@katan/bots` 的 `typecheck`（含 bench）通過。bot 原始碼沒有改，「實測」節的雜湊比對沒有重跑。沒有跑整個套件、server 測試與 `pnpm verify`。

### 審查修正（2026-12-01）

審查加反駁驗證指出的問題，都不擋合併。只改測試與文件，`packages/bots/src` 沒有改。

| 問題 | 修正 |
|---|---|
| N7 (c) 段的保留牌改用遞補後的主要計畫、以及 `plans.slice(index + 1)`，沒有測試守住 | `keep-candidate.test.ts` 加兩個固定盤面（standard 與 easy，各先斷言沒有保留規則時的行為）：城市被略過、聚落遞補時不拿聚落的木材與磚鋪路；目標聚落被擋的計畫，下一步本身沒被擋也不由 (c) 段送出 |
| 固定盤面違反規則 | 認領與保留案例的分數不低於建築分（`atScore` 加斷言）；銀行交易案例改為 4 座城市；認領例外與「開奇觀的村落」的路從自己的建築鋪起；最長道路案例的 p2 在路線兩端有村落；同類的走船盤面（`shipRouteBoard`）裡擋路的對手路也接到對手村落 |
| `handRelief` 案例沒有走到 `handRelief`（沒有保留規則時發展卡是 `buildDecision` 送的） | 改成城市是主要計畫、`buildDecision` 回 null 的盤面，先斷言 `handRelief` 送 `build.devCard` |
| 銀行交易與 `handRelief` 案例只跑 standard；認領案例沒有斷言更好的牌 1 輪內可達 | 兩案跑 standard 與 easy（各 12 個種子）；認領案例斷言標記是合法村落點、村落 ETA ≤ 1 輪、現在付不起 |
| FIDELITY 的 R-SFX-S8 列把 easy 的認領寫成和 standard 一樣 | 改為 standard 取完成 ETA 最短、easy 在可認領的牌之間 topK 3 |
| 蓋層計畫的 ETA 只算一層，沒有寫成偏離 | 寫進「偏離與待辦」與 spec §5.7 實作註記 |
| 校準提出的兩項沒有去處 | 記為 v0.4.8 後續事項（見「偏離與待辦」） |

仍然沒有處理：隨機盤面（`contested`）裡的路線不保證接回自己的建築，只用來比對 bot 與規則的判定。

測試與 mutation：

- `keep-candidate`、本劇本（CI 種子數）、`sf-golden`、`golden-base`、`sf-duty`（`--maxWorkers 1`）：5 檔 136 passed、1 skipped（golden 0 差異，fixture 未重錄）；`@katan/bots` 的 `typecheck`（含 bench）通過。沒有跑整個套件、`BOTS_SEEDS=10` 與 `pnpm verify`。
- Mutation（暫存目錄裡的複本逐一破壞、跑對應測試、還原）：`reserve` 改回 `economy.plans[0]?.cost`、`slice(index + 1)` 改成 `slice(1)` 各讓一個新案例失敗；N7 骨架原有的 14 個仍全部讓 `keep-candidate.test.ts` 失敗。依賴改過的盤面抽查劇本的勝利得分、認領與例外、保留與放行、蓋層、條件候選與免費路線，加上骨架的 `a-immediate`、`b-target`、`d-relief-devcard`，全部讓對應案例失敗。

### PR 審查後的修正（`29123d5`，2026-12-01）

- PR #257 的 Codex P2：層數領先、只差 1 分時保留規則放行所有銀行交易。改成只放行通往獲勝建造的交易（見「內容」的保留策略）。固定盤面以 3 個 mutation 確認（恢復舊放行、拿掉「缺口要變少」、拿掉「剩下的缺口換得到」）。
- 重跑：發版指令 63 passed，20 局的計數表與上面逐欄相同（`wonder.built` 112、認領 31／20、`wonderComplete` 16／`wonderLead` 4）。520 局、Q3 與保留門檻的對照沒有重跑，那些數字量於改這條放行之前。

### 偏離與待辦

spec／切片計畫沒給公式、或由實作決定與偏離的部分（未經使用者確認）：

- **N7 另外涵蓋 `build.ship`。** spec §5.7 列的是城市、村落、發展卡、道路與銀行交易；造船花木材與羊毛，S8 的島嶼與沿海計畫會從 `planStep` 送出，同樣會吃掉大橋、大劇院的費用。
- **N7 的放行條件**是實作加的：當場致勝的指令，以及通往獲勝建造的銀行交易（`29123d5`，PR #257 的 Codex P2 指出原本「只差 1 分就放行所有銀行交易」會無謂拖慢下一層）。缺口只看手牌與匯率，不看銀行存量；需要兩段路線才拿到最長道路的情況不算獲勝建造。
- N7 骨架的兩個細節：主要計畫的銀行交易被擋時只是不送（計畫仍是主要計畫）；`handRelief` 首選的 give 被擋時依序試下一種。(c) 照計畫只過濾 `planStep` 的結果，不看目標指令。
- 致勝步除了計畫列的 `wonder.build`，也包含 spec §5.7 endgame 的「讓分數到達 10 的建造」與移船，以及 Road Building 進行中一次就獲勝的免費路或船（經 `answerPending`）。
- 認領例外的「最佳未達成牌」讀成：無人持有、現在不可認領的牌中完成 ETA 最小的一張；只看這一張能不能一步達成，移船不算建造。
- 巨像的路線長度用 `routeLength` 計算（要評估假設盤面），不直接讀投影的 `longestRoadLength`；兩者在行動盤面上相同（B-POLICY-SEA 核對）。
- 蓋層計畫的 ETA 只算下一層（`wonderEta(…, 1)`），保留門檻用的也是它。spec §5.7 的 `etaRounds(…, scaleCost(cost, 4 − level), …)` 只用於認領與認領例外（認領時層數是 0，所以是四層）。
- 保留門檻 4、`WONDER_SITE_VALUE`、威脅權重 3 與上列估值公式都是起點值；校準只對照了保留門檻與威脅權重，沒有改任何值。

已知沒有處理（沒有量測影響）：

- 交易不受保留規則管理：回應報價、結算與主動開價仍可能付出下一層要用的牌；被略過的計畫仍是 `economy.plans[0]` 時，`offerGain`、豐收之年與棄牌照舊以它為目標。
- 島嶼移船只保護島嶼計畫，可能拆短巨像正在湊的 5 段路線。
- Q3 的較大樣本裡 3p standard 的勝率依座位差異明顯（46.3%–75.8%），成因沒有分析。
- N7 對模組的聚落計畫（`seafarers.islandSettlement`、`coastSettlement`）與 base 的最長道路、發展卡計畫沒有看目標指令：某些手牌下會先向銀行換出稍後被保留規則擋掉的牌，浪費一次交易、拖慢一層。符合 spec §6 N7(b) 的字面（只看 city／settlement 計畫），不產生非法指令或停滯；推送前審查讀碼指出，沒有量測。
- 開 PR 前的雙審與最新 head 的 `pnpm verify` 結果寫在 PR 內文。

v0.4.8 後續事項（本版不做；兩項由校準步驟提出，數字見「發版閘門與校準」）：

- **拒絕與「只在第 3 層、公開分數未到 8」的威脅者交易。** 本版照舊不拒絕（spec §5.7），讓 standard 拒絕需要一個看得到對手的交易鉤子。種子 1–130 的 520 局：1,005 筆完成的交易中有 116 筆的一方是這種威脅者（97 局）；其中 61 局是它交易前付不起下一層、交易後付得起，並在同一回合以 `wonderComplete` 獲勝（`wonderComplete` 共 464 局），交易對手 standard 22 局、easy 39 局。這是上限（沒有檢查它不靠這筆交易能不能改用銀行湊齊）；防守限 standard，影響範圍最多是 22／520 局。
- **接管要兩步以上的致勝。** 銀行交易後建造：520 局的 43,484 次 `turn.end` 中有 3 次可以獲勝而 bot 結束回合（種子 22、41、46），其中 1 局（種子 46）因此改變勝者。豐收之年，以及打出 Road Building 後要兩段才取得最長道路，同樣沒有接管（這兩種沒有量）；為了致勝主動打出 Road Building 的判斷也沒有。

## SB7a：S7 船線與 frame（不開放）

分支 `feat/sf-bots-pirate-line`，基準 `62e1722`（含 #247–#254；不含同時進行的 SB6，合併前要 rebase 到 SB6 之上）。平台 commit `bb453e0`（N8 的 `vertexLocked`），S7 commit `87fd73a`。`pirate-islands` 沒有加進 `SUPPORTED_SCENARIOS`，沒有改 rules、server 與 web，沒有重錄任何 fixture。開 PR 前 rebase 到 SB6 分支的 `8259276`（SB6 以 squash 併入 release 後，基準改由該 squash commit 取代），本節引用的 `bb453e0`、`87fd73a`、`1f28855` 對應 rebase 後的 `2791e6e`、`1b37afb`、`a1ef62f`；衝突處理與重跑結果見本節末「rebase 到 SB6 之後」。

### 內容

| 位置 | 內容 |
|---|---|
| `modules/types.ts`、`board.ts`、`economy.ts`（`bb453e0`） | N8：`BotEconomyHooks.vertexLocked`（OR 組合進 `BoardModel`）；`vertexYield` 回空產能、`goldPipsAt` 回 0、城市計畫在所有階段略過。沒有模組提供時 `BoardModel` 不帶這個欄位 |
| `seafarers/scenarios/pirateIslands.ts`（新） | 船線模型 `lineContext`、`lineShip`（對應 rules 同名函式）；共用入口 `admitShip` 與 `lineRemaining`；`siteBlocked`、`vertexLocked`；計畫 `seafarers.line` 與下一步；移船 `pirateLineMoves`（延伸、退回、解圍）；`seven.steal`、`pirate.gift`。都以 `scenario === 'pirate-islands'` 為條件 |
| `seafarers/plan.ts` | 掛上兩個 economy 鉤子、船線計畫與 `planStep`；海盜巢穴不產生 `seafarers.islandSettlement` |
| `seafarers/actions.ts` | 海盜巢穴的移船改走 `pirateLineMoves`；免費路線的船候選經 `admitShip`，不用接近分數 |
| `seafarers/frames.ts` | `seafarers.sevenSteal`、`seafarers.pirateGift` 由 `responders[0]` 以策略作答 |
| bots 測試 | `sf-pirate-line-parity.test.ts`、`sf-pirate-line.test.ts`、`sf-pirate-line-states.ts`（新）；`sf-duty.test.ts` 加 `vertexLocked` 斷言（切片計畫 §3 第 13 列；`siteBlocked` 在 SB5 已移出清單） |

策略與參數（實作值，沒有依對局調校）：

- 船線的下一步：放下後離目前目標最近的邊；同距離時一般延伸先於重開，再取 edge 較小者。路徑沿距離表每步取 edge 最小者。
- 計畫最多一個。船線到過 beachhead、那裡沒有建築且符合距離規則（自己的行動階段另看 `legalSettlements`）時是蓋村落：價值與 base 的聚落相同，立即得分。否則是造船到目前的目標：成本是這一段的船，eta 每艘 +0.35，價值 `LINE_VALUE = 2`，不算立即得分。自己的行動階段（沒有待決效果）只考慮 `legalShips` 裡的第一步，沒有就不產生計畫。
- 免費路線：計畫的下一艘沿用 `100 + 計畫分數`；其他延伸船線的邊 90；自由沿岸船 0。道路候選與原本相同，所以分數更高的道路計畫仍排在船線前面。
- 自由沿岸船（付費、免費）：只在「船的存量 > 完成船線還需要的船 + 2」時列出。
- 移船：沒被圍死時，把可移動的自由船移成延伸（移後離目標近的在前），分數 0.9，easy 也做。被圍死而且 `backtrack` 時退回末端船（端點停在自己的 beachhead 時除外，見「審查後修正」），能成為延伸的落點優先，否則取 edge 最小者。`attached` 時把接在端點上、edge 最小而且有落點的自由船移到不碰端點的邊，優先不碰船線上任何路口的。其他原因不送船線步驟。
- 移船保護：付得起村落時，不列出會讓某個合法村落位置失去唯一連接的移法（蓋完之後同一視窗仍可移）。
- `seven.steal`：公開分數最高 → 手牌多 → 座位序在前。`pirate.gift`：在 `hints.pirateGift` 的種類裡用 `plentyPick`。兩者 easy 與 standard 相同，不消耗亂數。
- `lineContext` 的結果依 `BoardModel` 快取（同一次決策逐邊判定會重複問）。

### 實測（`87fd73a`）

- 測試：`sf-golden`、`golden-base`、`sf-pirate-line`、`sf-pirate-line-parity`、劇本保底／固定盤面／fuzz、`sf-duty`、`support`、`matrix`、`sf-islands-parity`、`sf-frames`、`sf-decisions`、`sf-sea`、`sf-coast`、`sfck-strategy`、`sfck-duty`、`sfck-hooks`、`skeleton`、`guard`、`harness-guards`，21 檔 582 passed（`--maxWorkers 1 --testTimeout 120000`）；`sf-golden` 與 `golden-base` 0 差異。bots 與 server 的型別檢查通過。沒有跑整個套件與 `pnpm verify`。
- 平台改動單獨確認：提交 `bb453e0` 前的工作樹跑 `sf-golden`、`golden-base`，17 passed。
- 已開放劇本逐決策相同：golden 只涵蓋 New Shores 與 SF+CK，另以不提交的暫存測試讓 `62e1722` 的 bot 原始碼與 `87fd73a` 對同一個 view 各決定一次。四島群島、穿越荒漠、新世界、布匹產地、未知海域、世外部落 × 3、4 人 × 各 setup mode × 種子 1–3，66 局 80,660 個決策，0 差異。
- parity：固定盤面涵蓋一般延伸、空線起步、重開、移船後延伸；真實對局取樣加擾動的 90 個狀態上每位玩家比對全部邊的放置與 `movableShips` 的每個目標，0 差異，四個分支與自由、拒絕都出現。另有固定種子盤面把計畫的整條路徑交給規則端逐艘建造，到達目標。
- B-POLICY-SEA（600 步，種子 1）：3 人局核對 `build.ship` 1,869 次、`ship.move` 1 次，4 人局 1,683 次與 1 次，全部在 hints 裡。對局裡的移船候選很少，移船主要由固定盤面驗證。
- 暫存腳本的對局（不提交；3、4 人 × 種子 1–5，`mixedLevels`，各 800 步，看門狗關閉）：10 局 0 拒絕、不卡死、0 次「策略閒置、但保底有動作」。35 個座位的船線全部接上過堡壘，33 個蓋過 beachhead 村落；擲 7 偷牌 297 次全部由策略作答。每局 `fortress.attacked` 42–62 次、`pirate.gift` 0 次（沒有戰船，SB7b 之前打不贏）；付費造船 108–142 艘、免費 0–4 艘；延伸移船 0–2 次，退回 0 次。單局 4.6–8.2 秒，decide 平均 0.17–0.55 ms、最大 76 ms。同機另有切片在跑，時間只供參考。
- 被圍死的盤面：以暫存腳本在固定版圖上做合法的隨機造船、移船與建村落（規則端程式碼同 `62e1722`；887 個種子、每個最多 80 步），沒有任何玩家出現 `stuck`。固定盤面因此比照 `packages/rules/test/seafarers-pirate-islands.test.ts` 直接放置對手的船。
- Mutation 確認（`87fd73a`，暫存腳本逐一破壞、跑對應測試、還原）：34 個全部被抓到。涵蓋船線模型（截短、重開的四個條件、起點、避開堡壘、不成環、路徑）、存量限制（1／3、只算第一段、套到移船）、`siteBlocked`、`vertexLocked` 與三個使用處、島嶼計畫停用、移船入口、免費路線、`legalShips` 過濾、beachhead 計畫、解圍（不做、移回端點）、退回的落點優先、移船保護、兩個 frame 策略、`planStep`。實作期間的第一輪有存活項，補了固定盤面（移船不重開、外海唯一船不重開、資源格堡壘、解圍唯一落點碰端點、移船盤面同時有自由目標）；「退回時避開新端點」找不到能區分它的盤面，連同程式一起拿掉。

### 偏離與待辦

spec 沒給公式或前後不一致、由實作決定的部分（未經使用者確認）：

- **端點停在 beachhead 時不退回**（`1f28855`，依審查發現加入）：spec §5.6 寫 `stuck && backtrack` 就退回末端船；§5.6 已加註這個例外。
- **存量限制不套用到移船。** spec §5.6 寫三個入口套同一個限制。移船不花存量；解圍的落點一定是自由邊、退回常常也是，套用限制會讓存量不足的玩家永遠卡住。三個入口仍經同一個 `admitShip`。
- 「船線剩餘長度」取到目前目標的距離，目標是 beachhead 時再加 beachhead 到堡壘那一段（以現在的空海邊估計）；走不通時視為無限大，不列自由船。
- `seafarers.line` 的價值、成本與 eta（見上），以及「能蓋 beachhead 時只給村落計畫」。
- easy 也做船線的延伸、退回與解圍。SB-D3 只點名 S5、S6 的 easy 例外；S7 的堡壘是必達目標（spec §1）。
- 移船保護不在切片計畫內。只看村落（城市升級不需要船）。
- 解圍與退回的落點排序、`seven.steal` 的最後一個同分鍵、`pirate.gift` 沿用 `plentyPick`。
- 海盜巢穴的設置行為跟著 `siteBlocked` 改變：`islandSetupBonus` 在本劇本變成 0（其他島都不能蓋），第 2 輪選點與開局的船不再看西邊的島。劇本未開放，沒有對照量測。

沒有涵蓋與待辦：

- `backtrackBlocked` 的 `noTarget` 與 `phase` 沒有固定盤面（走同一個「不送船線步驟」分支；`moved`、`builtThisTurn`、`pirate`、`attached` 有）。
- 新測試檔沒有登記進 `families.ts`（切片計畫 §3 本切片只做第 13 列）；SB7b 開放時一起登記。
- SB7b：沒有戰船時 bot 會直接接上堡壘，每個回合結束都打輸丟 2 艘再重造。`W_eff` 掛在 `admitShip`（回 null 就是不列出，付費、免費、移船都經它）；`pirateLinePlans` 的 `ships` 目前規劃到堡壘，要改成停在接上前一格。保底（`legalShips[0]`）照舊不受限制。
- `LINE_VALUE`、免費路線的 90 都沒有依對局調校，Q3 在 SB7b。

### 審查後修正（`1f28855`）

PR 前的審查加反駁驗證確認了下列問題（都不擋合併），全部修掉。

- **停在 beachhead 的船線退回後原地重造。** 端點停在 beachhead、往堡壘走不通時，退掉末端船之後目標變回 beachhead，到那裡的一步只有原來那條邊，所以 bot 把它造回去，下一個視窗再退：standard、easy 都一直移船、耗船，也可能拿不到 beachhead 村落。現在 `next === 'fortress'` 而且 `end` 是自己的 beachhead 路口時，`pirateLineMoves` 不送退回；蓋村落前後都一樣。`attached` 的解圍與越過 beachhead 之後的退回照舊。**這是 spec §5.6 的例外，依審查發現加入，未經使用者確認。**
- **I9 缺空線起步與重開（spec §7.1）。** 補 standard、easy 經 `decide`、`applyCommand` 接受的案例，斷言 `plan.ships[0]` 是規則端判定的那一類邊、長度是最短的，並沿 `plan.ships` 逐艘建造到 `plan.vertex`。重開三個盤面：比一般延伸近（p1 在 17 號路口多一座村落）；有一條重開要穿過舊船線起點（`detourRestartBoard`，3 人局 p2）；兩者一樣近時維持一般延伸（村落在 20 號路口）。
- **parity** 補 `restartBoard` 加 `wall`（端點不通）：先斷言 `dist[end] < 0` 且規則端的重開邊非空，再逐邊比對。
- **斷言缺口。** 堡壘另用別人的模型看（鎖定時 `goldPipsAt`、`vertexYield` 為 0）；`stuckBoard` 上 `lineRemaining` 是 Infinity，行動階段與 Road Building 的 `freeRouteCandidates` 都不列自由沿岸邊。非 responder 的 `seven.steal` 是等價 mutant，沒有另做。

驗證（`1f28855`）：

- `sf-pirate-line`、`sf-pirate-line-parity`、`sf-golden`、`golden-base`、`sf-duty`、`sf-frames`，6 檔 191 passed（`--maxWorkers 1 --testTimeout 120000`）；`sf-golden` 與 `golden-base` 0 差異。bots 型別檢查通過。其他測試檔、`pnpm verify` 與上面的暫存對局沒有重跑。
- Mutation 確認（暫存腳本逐一破壞、只跑新測試、還原）：16 個全部被抓到。退回例外 5 個（拿掉、不看端點、只在蓋村落前、連解圍也擋、只有 standard）；重開與起步 8 個（跳過重開、重開用目前船線的距離表（排序與路徑一起、只有排序）、同距離順序反轉、一般延伸恆先、重開恆先、整個排序反轉、空線不能起步）；端點不通不能重開 1 個；只鎖自己的堡壘、走不通時剩餘長度算 0 各 1 個。

### rebase 到 SB6 之後（2026-12-01）

`git rebase --onto 8259276 62e1722`，5 個 commit。上面各小節的量測是 rebase 前在 `62e1722` 之上做的，本小節只列 rebase 後重跑的部分。

衝突與處理（兩邊行為都保留，各自只在自己的劇本生效）：

- `seafarers/actions.ts`：免費路線的船計畫同時列 `seafarers.line` 與走船的 `seafarers.wonderSite`；檔頭說明合併。
- `seafarers/plan.ts`：`scoreExtras` 依序是原有六種、奇觀兩種、船線；`planStep` 三個分支都在；`siteBlocked`（布匹、世外部落、海盜巢穴取 OR）與 `vertexLocked` 照 SB7a。
- `sf-duty.test.ts`：`keepCandidate` 與 `vertexLocked` 的斷言都留。
- 本紀錄：兩節都保留，SB7a 排在 SB6 之後。

兩邊互動：

- SF 模組的 `phase`、`banditCandidates`、`answerPending`、`keepCandidate` 只有 SB6 改過，SB7a 的 `answerFrame` 分支與 `vertexLocked` 只有 SB7a 改過，沒有互相覆蓋。奇觀的各鉤子在海盜巢穴回空值、`undefined` 或放行，船線的各入口在奇觀不生效。
- SB6 讓 SF 模組提供 `keepCandidate`，所以海盜巢穴的骨架現在也走保留路徑（找主要計畫時會先呼叫 `planStep`）。`wonderKeepCandidate` 在其他劇本恆為 true，`pirateLineStep` 不消耗亂數；下面的比對決策相同。
- `families.ts` 只有 SB6 加的一列；SB7a 的新測試檔仍留到 SB7b 登記（見「偏離與待辦」）。

驗證（程式碼同 `a1ef62f`）：

- bots（含 bench）與 server 型別檢查通過。
- `sf-golden`、`golden-base`、`sf-pirate-line`、`sf-pirate-line-parity`、`sf-duty`、`sf-frames`、`keep-candidate`、`sf-wonders-of-catan`、`sf-forgotten-tribe`、`sf-cloth-for-catan`、`sf-fog-islands`（以上都是 CI 種子數）、`support`、`matrix`、`harness-guards`，14 檔 511 passed、4 skipped（`--maxWorkers 1 --testTimeout 120000`）；`sf-golden` 與 `golden-base` 0 差異，fixture 未重錄。
- 其他劇本行為不變：以不提交的暫存腳本分別打包 `8259276` 與 rebase 後的 rules、bots 原始碼，跑 New Shores、四島群島、穿越荒漠、新世界、布匹產地、未知海域、世外部落、卡坦奇觀 × 3、4 人 × 各 setup mode × 種子 1–4（`mixedLevels`，步數上限取各 profile 的值，看門狗關閉）。112 局都終局、0 拒絕、不卡死，步數、seq、勝者、結束原因與決策雜湊逐局相同。
- 海盜巢穴行為不變：同一腳本比對 rebase 前的 `1bcacda`，3、4 人 × fixed × 種子 1–4、各 800 步，8 局決策雜湊逐局相同；對照組 `8259276`（沒有船線）8 局都不同。
- 沒有跑整個套件、`pnpm verify`、`BOTS_SEEDS=10`、server 測試、先前的暫存對局與 mutation。

### 併入前的最終基準

SB6 以 `cf9037c`（#257）併入後，本分支 rebase 到它上面：與驗證過的 `6281923`（疊在 SB6 的 `546a273`）tree 相同。上面的 `8259276` 到 `546a273` 之間只多 SB6 的保留規則修正（只影響卡坦奇觀），決策雜湊比對沒有重跑。本節引用的舊 commit 編號依序對應分支上的 `aa9587a`（平台）、`c793257`（船線）、`9404244`、`caa5a26`、`6addfbb`、`da08041`。開 PR 前的 `pnpm verify` 結果寫在 PR 內文。

## SB7b：S7 戰船與進攻時機（開放 `pirate-islands`）

分支 `feat/sf-bots-pirate-islands`，基準 `6281923`（SB7a 分支 head；SB7a 還沒併入 release，疊在 `release/v0.4.7` @ `cf9037c` 的內容之上）。實作 commit `6ecf9ea`。沒有改 rules、server 原始碼與 web，沒有重錄任何 fixture。

### 內容

| 位置 | 內容 |
|---|---|
| `seafarers/scenarios/pirateIslands.ts` | `warshipOutlook`（`W_eff` 的各項）；`admitShip` 加難度參數與門檻（付費、免費、移船三個入口）；船線計畫在戰船不足時停在接上前一格；`seafarers.warship` 計畫與下一步；`pirateWarshipPlay`（`dev.playKnight { hex: null }`）；`pirateWinningStep` |
| `seafarers/plan.ts`、`actions.ts`、`bandit.ts`、`index.ts` | 掛上戰船計畫與下一步、行動階段的打騎士候選、`preroll` 的海盜巢穴分支（兩種難度，不經 `pirateOptions`）、`phase` 的致勝步；`SUPPORTED_SCENARIOS` 加 `pirate-islands` |
| `test/modules/seafarers.ts`、`harness.ts` | `seafarersKit.progress`：移除的 lair 數加上所有人的 `playedKnights`（本劇本每張騎士剛好改裝一艘，所以等於 `warship.converted` 次數），其他劇本恆為 0。`PROFILE_LIMITS` 暫訂 8000 步、N=80，只改註解（定稿見「發版閘門與校準」） |
| bots 測試 | `sf-pirate-islands.test.ts`（新）：B-GAME（每個人數、種子各一個 `it`）、B-POLICY-SEA、Q2、決定性、I9；`sf-scenario-game.ts` 加 `perSeed`、`seaModel` 與帶 `StepInfo` 的 `stepProblems`；`families.ts` 登記三個 S7 測試檔；`support.test.ts`（最後一個劇本開放，刪掉拒絕測試）、`sf-duty.test.ts`、`sf-scenarios-fixed.test.ts` 同步 |
| `sf-pirate-line*.ts` | SB7a 的 600 步 B-POLICY-SEA 併進新檔的整局 B-GAME（有戰船之後對局會在 600 步前結束）；路徑 parity 改成「到達目標，或戰船不足時停在前一格」；固定盤面加 `arm`、`approachBoard`、`rulesThreshold` |
| server 測試 | `seafarers-scenario-bots.test.ts`：八列都改成可加入，另加 `pirate.gift` 由保底接手、重啟後繼續作答；`bots.test.ts` 刪掉拒絕清單的測試；registry 與 `seafarers-pirate-islands.test.ts` 同步 |
| 文件 | `docs/SPEC.md` §4.9、§5.7（含矩陣 S7 列）、`docs/API.md`、`docs/FIDELITY.md`（profile 列與 R-SFX-S7）、劇本 spec §7.4、bot spec §5.6 加實作註記 |

策略與參數（實作值，沒有依對局校準；`W_STD = 4`、`W_EASY = 3` 是 spec 初值）：

- `W_eff = max(2, min(W, 船線戰船 + 手上的騎士 + 牌堆可能剩下的騎士))`。戰船讀投影的 `warships` 與船線（B-GAME 逐步核對等於規則端 `lineWarships`）；配件表騎士數由 `profile.devDeck` 推得（4 人局把分數牌算進去）。
- 門檻：延伸會到堡壘、自己的堡壘還有 lair、而且船線戰船 < `W_eff` 時，`admitShip` 回 null。判定用放置前的船線戰船數。
- `seafarers.warship`：堡壘未收復、牌堆非空、`差 = W_eff − 船線戰船 − 手上騎士` 與 `可改裝的船 − 手上騎士` 的較小者大於 0、船線走得通時產生。停在接上前一格時價值 `WARSHIP_VALUE = LINE_VALUE = 2`；否則 `2 × 補得上的數量 / W_eff / (1 + 停下來之前還要造的船數)`。
- 打騎士的候選分數 0.95（低於立即建造，高於移船 0.9）。
- 致勝步：收復後差 1 分時付得起的城市、村落；只剩 1 枚 lair、船線戰船 ≥ 7、`attackOnEnd` 而且收復的 1 分就夠時送 `turn.end`。

戰船計畫價值的取捨：先試過不看距離的 `2 × 補得上的數量 / W_eff`。開局時它常是主要計畫、保留羊毛，SB7a 的重開固定盤面上 easy 拿著 1 木 1 羊直接結束回合。改成再依距離打折。實作期間的暫存比較（提交前的工作樹，3、4 人 × 種子 101–120 共 40 局，暫存腳本不提交；三種都 40／40 終局）：不看距離，擲骰中位數 98、進攻中 `warships ≥ 3` 94.4%；看距離 94、92.7%；停下來之前一律不高於 base 發展卡 93、92.3%。其中「看距離」的版本在船線走不通時還沒有省略計畫，和提交版略有不同，沒有重量。

### 實測（`6ecf9ea`）

200 局樣本、其他劇本的雜湊比對與 mutation 在提交前的工作樹量測，bot 原始碼與 `seafarersKit` 同 `6ecf9ea`；下面的測試批次在提交後重跑。

- 測試（`--maxWorkers 1 --testTimeout 120000`）：bots 12 檔（`sf-golden`、`golden-base`、三個 S7 檔、劇本保底／固定盤面／fuzz、`sf-duty`、`support`、`matrix`、`harness-guards`）249 passed、1 skipped；另 21 檔（`sf-islands-parity`、`sf-frames`、`sf-decisions`、`sf-sea`、`sf-coast`、`sfck-strategy`、`sfck-duty`、`sfck-hooks`、`skeleton`、`guard`、`keep-candidate`、七個其他劇本檔、`policy-instrument`、`bench-args`、`bench-stats`）701 passed、7 skipped；server 7 檔（劇本 bot 座位、海盜巢穴、registry、`bots`、`rooms`、`session`、`seafarers-bots`）127 passed。`sf-golden`、`golden-base` 0 差異。bots（含 bench）與 server 型別檢查通過。
- CI 種子（種子 1）：

| 人數 | 步數 | 最長無創新高（含 `progress`） | `fortress.attacked` | 其中 `warships ≥ 3` | 改裝戰船 std／easy |
|---|---|---|---|---|---|
| 3p | 361 | 12 | 7 | 7 | 7／7 |
| 4p | 496 | 10 | 15 | 15 | 10／9 |

- 其他劇本決策不變（SB-D7）：以暫存腳本分別打包 `6281923` 與本實作的 rules、bots，跑 New Shores 與 SF+CK（含 paired）、其他七個劇本 × 各人數 × 各 setup mode × 種子 1–3（`mixedLevels`，看門狗關閉），102 局的步數、seq、勝者、結束原因、拒絕數與決策雜湊逐局相同。
- 較大樣本（暫存腳本；3、4 人 × 種子 1–100 共 200 局，`mixedLevels`，步數與看門狗用暫訂上限，`progress` 啟用）：200 局全部 `fortressRecaptured`，0 拒絕、卡死、看門狗、保底代打。步數中位數 408、p95 525、最多 677；最長無創新高（含 `progress`）中位數 10、p95 17、最多 22。進攻 1,898 次，其中 `warships ≥ 3` 1,870 次（98.5%）；把種子切成 20 個 5 種子 × 3、4 人的組，最低 90.8%。每一步另以規則端試套用城市與村落：77 個有當場致勝建造的決策沒有漏掉；船線接上堡壘時戰船不到門檻的次數 0（含保底）；移船 65 次，沒有同一座位把船移回原處；單一視窗最多 14 個指令；decide 最大 74 ms。勝者 standard 154、easy 46（混座，不是 Q3）。沒有量不含 `progress` 的停滯。
- 停在接上前一格時一定有船可改：空盤面上從任一起點算，停下時的船線至少 6 艘，大於 `W_STD`（暫存腳本，3、4 人各座位）。
- Mutation 確認（暫存腳本逐一破壞、跑新測試檔的固定盤面、還原）：打騎士 6、戰船計畫 11、`W_eff` 14、門檻與停在前一格 14、致勝步 7、`progress` 3，共 55 個全部讓測試失敗；第一輪有 2 個存活（停下時取全額、必勝結束回合），補斷言後重跑通過。server 另 2 個（保底不回答 `pirate.gift`、不開放劇本）讓新測試失敗。

### 偏離與待辦

spec 沒給公式或前後不一致、由實作決定的部分（未經使用者確認）：

- **`W_eff` 的手牌騎士含本回合剛買的。** spec 寫「手上可打的騎士」，牌堆那一項扣的是「自己手上的騎士」；只算可打的話，剛買的那張兩邊都漏掉，門檻會低一格、提早接上。取門檻較高（較晚進攻）的讀法。
- `seafarers.warship` 的價值公式與產生條件（見上），包含堡壘收復後與船線走不通時不產生。
- 門檻用放置前的船線戰船數；把船線外的戰船移上去接堡壘時不把它算進去（偏保守）。
- **門檻沒有「差一步獲勝」的例外。** 只剩 1 枚 lair、分數夠、戰船 2 到 `W_eff − 1` 時，接上堡壘只是有機會贏，照 spec 不接。必勝（≥ 7 艘）時門檻本來就不擋。
- 切片計畫沒有的 `phase` 致勝步（含必勝的 `turn.end`）。只處理一步致勝；銀行交易後建造這種兩步的沒有接管。
- 保底在 Road Building 裡仍可能在戰船不足時接上堡壘（spec 允許）；200 局樣本裡 0 次。
- 退回與解圍的落點也經 `admitShip`，但沒有構造出「退回或解圍的落點剛好接上堡壘」的固定盤面；移船入口的門檻只由延伸移船的固定盤面涵蓋。

待辦（校準者）：`BOTS_SEEDS=10`、Q2 判定、`PROFILE_LIMITS` 定稿、Q3 bench 與 `W_STD`／`W_EASY`／`WARSHIP_VALUE`／`LINE_VALUE` 的對照；`pnpm verify` 與整個套件這一步沒有跑；SB7a 併入 release 後要 rebase。前四項與 `W_STD`／`W_EASY`、`LINE_VALUE` 的對照見下面的「發版閘門與校準」；`WARSHIP_VALUE` 沒有單獨對照（它等於 `LINE_VALUE`，只在停下來之前打折，沒有量測）。

### 發版閘門與校準（2026-12-01）

以下在 `b56d08b` 上量測；bot 原始碼同實作 commit `6ecf9ea`（`b56d08b` 只改本紀錄）。閘門一次通過，沒有調整任何策略、參數或門檻；本節的 commit 只改 `harness.ts` 的 `PROFILE_LIMITS` 註解與本紀錄，閘門在改完註解後的 tree 重跑，計數表逐欄相同。

指令：

```bash
BOTS_SEEDS=10 pnpm --filter @katan/bots exec vitest run test/sf-pirate-islands.test.ts --maxWorkers 2 --testTimeout 600000 --silent=false --disableConsoleIntercept
```

1 檔 53 passed、0 skipped（含 Q2 的 `skipIf` 測試實際斷言），耗時約 38 秒。profile 是 3、4 人 × fixed × 種子 1–5 共 10 局，Q1 全過（含 B-POLICY-SEA 與逐步的致勝、門檻核對）：10 局都由 `fortressRecaptured` 終局，0 拒絕、卡死、看門狗與保底代打。

Q2（SB-D10，profile 合計）：

| 指標 | 實測 | 門檻 |
|---|---|---|
| `fortress.attacked` 中 `warships ≥ 3` 的比例 | 89／89 = 100% | ≥ 70% |
| `fortress.attacked` 次數（只報告） | 89（每局 8.9）；進攻贏 51（57.3%） | — |
| 策略送出的 `dev.playKnight { hex: null }` 且同一步 `warship.converted`，standard／easy | 82／61 | 共同門檻：各 ≥ 1 |
| `pirate.gift`（只報告） | 79 | — |

| 人數 | 步數（最少–最多） | 最長無創新高（最多，含 `progress`） | 進攻 | 其中 `warships ≥ 3` | 改裝 std／easy |
|---|---|---|---|---|---|
| 3p 種子 1–5 | 281–404 | 12 | 33 | 33 | 37／25 |
| 4p 種子 1–5 | 360–497 | 15 | 56 | 56 | 45／36 |

較大樣本（不提交的暫存腳本，3、4 人 × fixed，`mixedLevels`，使用 `PROFILE_LIMITS` 的 8000 步與 N=80、`progress` 啟用）。種子 1–200 共 400 局：400 局全部 `fortressRecaptured`；拒絕、卡死、看門狗、保底代打、殘留 pending、資源守恆違規都是 0。逐步另以規則端試套用：157 個有當場致勝建造的決策沒有漏掉，43 個「只剩 1 枚 lair、船線戰船 ≥ 7、收復的 1 分就夠」的結束回合沒有漏掉；船線接上堡壘時戰船不到門檻的次數 0（含保底）。單局時間是扣掉暫存腳本自己的核對之後的實際 `runBotGame` 時間，同機另有別的切片在跑，只供參考。

| 範圍 | 局數 | 步數（最少／中位數／p95／最多） | 最長無創新高，含 `progress`（同） | 不含 `progress`（同） | `fortress.attacked`（每局） | `warships ≥ 3` | 進攻贏 | 改裝 std／easy | 勝者 std／easy | 單視窗最多指令 | 單局最長秒 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 種子 1–5（發版） | 10 | 281／385.5／497／497 | 8／10.5／15／15 | 8／15／32／32 | 89（8.90） | 89（100.0%） | 57.3% | 82／61 | 8／2 | 12 | 1.8 |
| 種子 1–30 | 60 | 269／429.5／523／677 | 5／10／19／22 | 8／15／33／43 | 601（10.02） | 595（99.0%） | 53.9% | 494／348 | 48／12 | 14 | 1.9 |
| 種子 31–80 | 100 | 296／408.5／524／628 | 5／11／17／22 | 8／16／27／50 | 989（9.89） | 973（98.4%） | 51.4% | 788／567 | 73／27 | 14 | 2.3 |
| 種子 81–200 | 240 | 264／415／529／631 | 5／10／16／22 | 8／15.5／27／42 | 2149（8.95） | 2062（96.0%） | 54.9% | 1981／1354 | 200／40 | 18 | 2.9 |
| 種子 1–200 | 400 | 264／413.5／529／677 | 5／10／16／22 | 8／16／28／50 | 3739（9.35） | 3630（97.1%） | 53.8% | 3263／2269 | 321／79 | 18 | 2.9 |
| 1–200 的 3p | 200 | 264／383／479／614 | 5／11／17／22 | 8／16／32／50 | 1973（9.87） | 1919（97.3%） | 51.1% | 1437／1020 | 147／53 | 18 | 2.2 |
| 1–200 的 4p | 200 | 267／448.5／563／677 | 5／10／16／22 | 8／15／25／43 | 1766（8.83） | 1711（96.9%） | 56.9% | 1826／1249 | 174／26 | 17 | 2.9 |

- Q2 穩定：種子 1–200 依連續 5 個種子分成 40 組（每組 3、4 人共 10 局，與發版局相同），`warships ≥ 3` 的比例最低 76.3%（種子 106–110，71／93），其次 84.2%（151–155）、90.8%（56–60）；組內中位數 100%；0 組低於 70%。實作者先前 1–100 的 20 組最低 90.8%，這裡多出的組來自種子 101–200。
- 低戰船的進攻（`warships < 3`）共 109 次（2.9%），集中在少數局：400 局裡 367 局 0 次，10 局 1 次，其餘 23 局 2–15 次。最多的兩局是 3p 種子 151（15 次，兩個 easy 座位各進攻 8、7 次、戰船 2 艘）與 4p 種子 110（12 次，一個 standard 座位全以 2 艘戰船進攻）。成因（追蹤 4p 種子 110）：bot1（standard）的經濟弱，base 的發展卡計畫（價值 0.8，ETA 0 到 1.5 輪）排在船線計畫（價值 2、要 4 艘船、ETA 9–13 輪）之前，它買到 7 張騎士，船線只有 1–2 艘船（沒有可改的船），牌堆的騎士因此全在它手上；bot3 的牌堆項因此剩 0，`W_eff` 降到下限 2，以 2 艘戰船進攻 12 次（贏 2 次、平手 1 次）。這是 spec 的設計（「湊得到的戰船比 W 少時門檻跟著降低」）加上 base 發展卡計畫不壓低，沒有被當成缺陷修；對 Q2 的影響是這類局若在同一組 5 個種子裡出現兩局，比例會掉到門檻附近。
- 進攻的勝率（400 局，依進攻時戰船數：進攻次數，贏的比例）：2 艘 109，21.1%；3 艘 863，32.7%；4 艘 1,583，52.2%；5 艘 729，66.0%；6 艘 307，81.8%；7 艘以上 148，100%。standard 每座堡壘進攻 4.00 次（贏 59.9%）、easy 3.99 次（贏 44.7%）。
- 每座被進攻過的堡壘（936 座）進攻次數中位數 4、p95 7、最多 14；收復過的（542 座）中位數 4、p95 8、最多 13。收復過堡壘的座位不一定獲勝（還要 10 分）。
- 無解與停滯：
  - 所有人卡在 `lineWarships < 2` 且牌堆沒有騎士的狀態（每一步檢查）：0 局。
  - 所有人都有 lair 而且「船線戰船 ＋ 手牌騎士 ＋ 牌堆實際剩下的騎士 < 2」（真正的無解）：0 局。至少一位玩家達到這個狀態（他自己永遠打不贏，其他人仍可獲勝）：58 局（14.5%；3p 16 局、4p 42 局）。牌堆的騎士曾經抽完：272 局（68%）。
  - 來回移船（同座位把船移回原處）：0 次；移船共 116 次；退回末端船 0 次；退回後原地重造 0 次。
  - 「兩步才贏得到」（另在每個行動階段的 `turn.end`，共 37,481 次，試「接上堡壘、戰船 ≥ 2」與「一筆銀行交易加一次致勝建造」；種子 1–200）：0 次。最後一枚 lair、分數夠、單一步驟就能接上堡壘但戰船不足而沒接的狀態：0 次（`lastLair` 且未接上的結束回合 11 次，都沒有單一步驟接得上；種子 1–60 的計數）。沒有掃豐收之年與 Road Building 的兩步。

`PROFILE_LIMITS` 定稿：8,000 步、N=80（沿用暫訂值）。最長局 677 步（8000 步約 11.8 倍）；含 `progress` 的最長無創新高 22 次擲骰（N 約 3.6 倍）；不含 `progress` 最長 50，已超過 N 的一半，所以保留 `seafarersKit.progress`。量測寫在 `harness.ts` 的條目旁。單局最長 2.9 秒、decide 最大 77 ms，`GAME_TIMEOUT`（每個 `it` 120 秒）有 40 倍以上餘裕。

Q3（只報告）：`bench/survey.mjs <局數> --profile sf-pirate-islands-2025 --players <n> --roles standard:easy --setup-mode fixed [--trajectory]`，game 0–29 與 0–199（種子自 10000 起）。四批共 460 局（30 局的兩批各是 200 局那批的前 30 局）全部由 `fortressRecaptured` 終局，0 problems、保底 0 次。

| 範圍 | standard 勝率（95% CI） | 公平份額 | 與公平份額的差 | 平均回合 | decide 平均／最大（ms） | `fortress.attacked`（每局） | `warship.converted`（每局） |
|---|---|---|---|---|---|---|---|
| 3p 30 局 | 63.3%（45.5–78.1） | 33.3% | +30.0 pp | 31.5 | 0.089／56.1 | 10.17 | 12.43 |
| 4p 30 局 | 63.3%（45.5–78.1） | 25.0% | +38.3 pp | 25.7 | 0.070／69.6 | 10.03 | 14.80 |
| 3p 200 局 | 64.5%（57.7–70.8） | 33.3% | +31.2 pp | 30.9 | 0.069／72.2 | 10.20 | 12.24 |
| 4p 200 局 | 50.5%（43.6–57.4） | 25.0% | +25.5 pp | 26.1 | 0.046／69.9 | 10.94 | 15.71 |

- soft target（公平份額 + 10 pp）：四批都達到。
- 有 `warship.converted` 的局（std 座位／easy 座位）：3p 30 局 30／30、4p 30 局 29／30；3p 200 局 199／199、4p 200 局 196／200。
- 座位順序的勝率偏差（200 局）：3p 座位 1–3 是 23.5%、42.0%、34.5%（均勻分布卡方 p = 0.0055）；4p 座位 1–4 是 23.0%、23.0%、33.5%、20.5%（p = 0.045）。standard 依所坐座位的勝率：3p 49.3%、76.1%、68.2%（同質性卡方 p = 0.0038），4p 40.0%、52.0%、64.0%、46.0%（p = 0.098）。fixed 盤面每局相同，成因沒有分析，只記錄。
- 策略作答計數（200 局）：`seven.steal` 3p 3,128 次、4p 3,471 次全由策略作答；`pirate.gift` 3p standard 631／easy 937、4p standard 678／easy 1,562；`gold.choose` 3p 47、4p 51。

`W_STD`、`W_EASY`、`LINE_VALUE` 的對照（不提交的暫存腳本，只換掉部分座位的常數）：同難度對打，部分座位用變體，其餘用現行值（standard 的 `W_STD = 4`、easy 的 `W_EASY = 3`、`LINE_VALUE = 2`）；變體座位逐局輪換（4p 取 6 種兩座位組合、3p 取 1 座位）；種子 1–100 × 3、4 人，每個變體 200 局，全部 `fortressRecaptured`、0 拒絕、卡死、看門狗、保底代打。「變體勝場」對照公平份額下的期望勝場（z 是二項近似）；只有 `W_EASY = 2` 的差異超過 2 個標準差。

| 變體 | 變體勝場／期望 | z | 變體座位的進攻 `warships ≥ 3` | 現行座位的 `warships ≥ 3` | 最多步數 |
|---|---|---|---|---|---|
| `W_STD = 3` | 79／83.3 | −0.63 | 98.0%（1,007 次） | 98.7%（1,222 次） | 696 |
| `W_STD = 5` | 88／83.3 | +0.68 | 97.6%（742 次） | 95.6%（1,169 次） | 696 |
| `W_STD = 6` | 84／83.3 | +0.10 | 96.9%（651 次） | 95.0%（1,195 次） | 696 |
| `W_EASY = 2` | 65／83.3 | −2.67 | 60.1%（1,058 次） | 97.4%（1,368 次） | 586 |
| `W_EASY = 4` | 81／83.3 | −0.34 | 96.5%（821 次） | 96.6%（1,279 次） | 619 |
| `LINE_VALUE = 3`（standard） | 93／83.3 | +1.41 | 見下 | 見下 | 629 |
| `LINE_VALUE = 4`（standard） | 83／83.3 | −0.05 | 見下 | 見下 | 625 |

- `W_STD`：3 到 6 之間看不出勝率差異（z 都在 ±0.7 內），維持 4。`W_EASY = 2` 明顯較差（−22%、z = −2.67），而且讓 Q2 的比例掉到 60%，維持 3；4 與 3 沒有差異。
- `LINE_VALUE`（只對 standard，變體座位對 2；只換 `seafarers.line` 計畫的價值與分數，`WARSHIP_VALUE` 仍是 2）：每座位平均進攻次數 3.45（3）／3.35（4）對 2.62／2.84，`warships < 3` 的進攻 22／22 對 38／47，每座位持有的騎士高點 1.60／1.48 對 1.80／1.81；勝場差異不顯著。價值高一點讓船線計畫更常排在 base 的發展卡計畫之前，更多座位接上堡壘，囤騎士的情況較少；沒有達到有統計意義的勝率差，而且 Q2 有餘裕，維持 2，列為 v0.4.8 以後的選項。`WARSHIP_VALUE` 沒有單獨對照。
- 這些對照不是合併條件；`W_EASY`、`W_STD` 沒有因此調整。

驗證（本節的 commit，只改 `harness.ts` 的註解與本紀錄）：發版指令 1 檔 53 passed（計數表與上面逐欄相同）；`sf-golden`、`golden-base`、`matrix`、`harness-guards`、`sf-pirate-islands`、`sf-duty`（`--maxWorkers 1 --testTimeout 120000`）6 檔 149 passed、1 skipped，`sf-golden` 與 `golden-base` 0 差異，fixture 未重錄；`@katan/bots` 的 `typecheck`（含 bench）通過。bot 原始碼沒有改，「實測」節的雜湊比對與 mutation 沒有重跑。沒有跑整個套件、server 測試與 `pnpm verify`。

校準後仍開著的事項：

- 囤騎士：base 發展卡計畫在經濟弱的座位上排在船線計畫前面，手上累積騎士卻沒有可改的船，牌堆的騎士被抽乾後其他座位的 `W_eff` 降到 2。上面 400 局裡 2 局嚴重（12、15 次低戰船進攻）、全部仍終局。要改的話是 `LINE_VALUE`（見上）或讓 `seafarers.line` 排在發展卡之前；本版沒有動。
- 真正的無解（所有人都不可能湊到 2 艘戰船）0 局，但至少一位玩家無解的局有 14.5%；若之後有局真的無解，看門狗會觸發，退路是 SB-D2。
- `pnpm verify`、整個套件、瀏覽器證據沒有跑；SB7a 併入 release 後要 rebase。

### 審查結果（2026-12-02，rebase 到 `35e3dee` 之後）

三位唯讀審查（規格符合度、策略、測試與公平性）加對抗驗證的 workflow 把驗證階段的回呼寫錯，審查結果改由主 session 逐項處理。策略審查沒有發現；另外自跑 320 局（easy／standard、3、4 人、種子 301–380）全部 `fortressRecaptured`，0 拒絕、卡死、看門狗與保底代打，沒有戰船不足時接上堡壘。

已修（只改測試，bot 原始碼不變，閘門數字仍有效）：

- `sf-pirate-islands.test.ts`：發版樣本（`BOTS_SEEDS=10`）加 `seen.winnable > 0`，致勝建造的核對不能空轉。CI 種子 1 只有 1 次觸發，所以只在發版樣本斷言。
- `sf-scenarios-fixed.test.ts`：「never plays a knight onto a hex」加 `played > 0`，策略真的打了騎士才算過。

不修、列為 v0.4.8 的事項：

- spec §5.6 的「戰船估值含減少海盜攻擊時的損失」沒有實作（防禦項）。戰船計畫只看接上堡壘的門檻；影響只在買牌時機，沒有造成錯誤指令或卡死。
- 收復堡壘後仍打騎士改裝戰船、占用當回合發展卡額度（內部審查列為 nit）：Codex 在 #259 提為 P2，改成「所有堡壘都收復、海盜移出遊戲後不再打騎士」（`pirateWarshipPlay` 檢查還有堡壘有 lair），加固定盤面測試，拿掉閘門測試會失敗。這只影響所有堡壘收復之後的對局尾段，進攻與 Q2 計數不受影響；發版閘門在修正後重跑。
- 騎士囤積者（手上最多 11 張）讓其他座位的 `deckKnights` 高估牌堆，延後進攻時機到牌堆抽空；有牌堆張數為上限，全部仍終局。與上面「囤騎士」同源，處理方式見 `LINE_VALUE`。
- 刪掉「拒絕未開放劇本」的 server 測試後，`rooms.ts` 的 `reason:'profile'` 路徑沒有真實 profile 能觸發；`botsCanPlay` 的拒絕仍由 `support.test.ts` 的假 profile（未註冊模組）覆蓋。

## SB8：收尾

分支 `feat/sf-bots-finish`，基準 `release/v0.4.7` @ `b584640`（#259）。本節是整份紀錄的定稿：先列各劇本的最終參數、門檻與發版閘門結果（總表），再彙整延後到 v0.4.8 的項目與未經使用者確認的偏離，最後是這一步改的文件與周邊。表中的數字都取自上面各切片的章節，「出處」欄寫明章節與量測的 commit，沒有重量。

### 總表

三張表，劇本順序依開放順序：S2、S4（#250）、S9（#251）、S6（#252）、S3（#253）、S5（#254）、S8（#257）、S7（#259）。

#### 發版閘門結果（`BOTS_SEEDS=10`，發版種子 1–5）

指令與各劇本的測試檔見 `RELEASING.md` 的 bot 閘門段落。「共同門檻」是 easy 與 standard 座位各自至少送出一次劇本的關鍵指令，欄位寫的是 standard／easy 次數。八個劇本的 Q2 門檻都沒有調整，沒有放掉共同門檻。

| 劇本 | profile | 發版局數 | Q2 門檻 | 實測 | 共同門檻 std／easy | 終局 | 出處 |
|---|---|---|---|---|---|---|---|
| S2 四島群島 | `sf-four-islands-2025` | 20 | ≥ 60% 的局有 `island.bonus` | 19／20 = 95% | 付費造船 83／72 | Q1 全過 | SB1「發版閘門與校準」，`ca2d057` |
| S4 穿越荒漠 | `sf-through-the-desert-2025` | 20 | ≥ 80% 的局有 `island.bonus` | 20／20 = 100% | 付費造船 79／59 | Q1 全過 | SB1，同上 |
| S9 新世界 | `sf-new-world-2025` | 10（只有 variable） | 策略放下的 `world.harbor` ≥ 90%；分母局中有人拿到 `island.bonus` ≥ 50% | 100／100 = 100%；4／6 = 66.7% | 付費造船 11／6 | Q1 全過 | SB2「發版閘門與校準」，`a6cbcb3` |
| S6 布匹產地 | `sf-cloth-for-catan-2025` | 20 | ≥ 90% 的局有 `cloth.trade`；平均每局 ≥ 2.0（`gained > 0`） | 20／20 = 100%；140／20 = 7.0 | 建立關係的造船或移船 64／76 | 19 局達到目標分、1 局 `clothExhausted` | SB5「PR 審查後的修正」，`c339f9e` 重跑（計數同 `46bcf29`） |
| S3 未知海域 | `sf-fog-islands-2025` | 20 | ≥ 80% 的局有 `fog.revealed`；平均每局 ≥ 2 | 20／20 = 100%；107／20 = 5.35 | 翻開的造路或造船 44／63 | 20 局都達到目標分 | SB3「發版閘門與校準」，`f00a60e`；`fog.choose` 0／0（沒有驗到） |
| S5 世外部落 | `sf-forgotten-tribe-2025` | 20 | 平均每局 `tribe.gift` ≥ 1.5；策略作答的 `harbor.place` ≥ 1 | 44／20 = 2.2；13／13 | 拿到禮物的造船或移船 42／2 | 20 局都達到目標分 | SB4「必勝的拿禮物步」，`83d6a4f`（86 passed）。easy 只有同一局的 2 次，穩定性見下面的延後項目 |
| S8 卡坦奇觀 | `sf-wonders-of-catan-2025` | 20 | 平均每局 `wonder.built` ≥ 4 | 112／20 = 5.6 | `wonder.choose` 31／20 | `wonderComplete` 16、`wonderLead` 4 | SB6「PR 審查後的修正」，`29123d5` 重跑（計數同 `4ab1dd8`） |
| S7 海盜巢穴 | `sf-pirate-islands-2025` | 10（只有 fixed） | `fortress.attacked` 中 `warships ≥ 3` ≥ 70% | 89／89 = 100%（攻擊 89 次，進攻贏 57.3%） | 打騎士改裝戰船 82／61 | 10 局都 `fortressRecaptured` | SB7b「發版閘門與校準」，`b56d08b`。#259 的 Codex 修正（收復全部堡壘後不再打騎士）之後閘門有重跑，結果沒有記數字（SB7b「審查結果」） |

#### 定稿的參數與 `PROFILE_LIMITS`

參數都是實作值，校準步驟沒有改任何一項（S7 的 `W_STD`、`W_EASY`、`LINE_VALUE` 與 S8 的保留門檻、威脅權重有對照，見各節，結論都是維持現值）。「量測範圍」是定稿 `PROFILE_LIMITS` 的依據。

| 劇本 | 關鍵參數 | `PROFILE_LIMITS`（步數、看門狗 N） | 量測範圍（局數；最多步數；最長無創新高） | 出處 |
|---|---|---|---|---|
| S2 | 無新策略：設置沿用 `seafarersSetupScore`，非 home 島走 SB0c 泛化的船計畫 | 5,000、60 | 120 局；626；35 | SB1「內容」「發版閘門與校準」 |
| S4 | `seafarers.bonusRoadSettlement`：價值＝base 聚落值（依道路數打折）＋ `rule.points` × 未領的獎勵島數 | 5,000、60 | 120 局；615；24 | SB1 |
| S9 | 放港口：邊兩端路口加權點值相加，2:1 港口再加同種資源點數；standard 取最高分、easy topK 3；第一個港口的延遲 8,000 ms（乘 `delayScale`） | 5,000、60 | 60 局；517；28 | SB2「內容」「發版閘門與校準」 |
| S6 | `ROUNDS_PER_VP` 2、`MIN_ROUNDS_LEFT` 2；部落船路徑 standard 4 艘、easy 3 艘；偷布匹人選 easy topK 3；raid 評分與偷牌共用 `stealsCloth` | 5,000、60 | 120 局；455；25 | SB5「內容」「發版閘門與校準」「偏離與待辦」 |
| S3 | `EXPLORE_CARD_VP` 0.18；道路上限 3 條、船 standard 4 艘／easy 2 艘；保留前 3 個計畫；`fog.choose` 倍數 1,000,000 | 5,000、60 | 120 局；650；33 | SB3「內容」「發版閘門與校準」「開 PR 前的審查修正」 |
| S5 | 港口 0.14 ×（匯率改善），無可放的海岸邊時 ×0.5；禮物船 standard 4 艘／easy 3 艘；保留前 3 個計畫；必勝的拿禮物步 | 5,000、60 | 120 局；699；35 | SB4「內容」「必勝的拿禮物步」「偏離與待辦」 |
| S8 | `WONDER_KEEP_ETA` 4；`WONDER_SITE_VALUE` 1；`WONDER_THREAT_WEIGHT` 3；蓋層價值 0.5 + 0.25·n（致勝 10）；認領條件計畫保留前 3 名 | 8,000、80 | 520 局；626；36 | SB6「內容」「發版閘門與校準」 |
| S7 | `W_STD` 4、`W_EASY` 3、`WARSHIP_VALUE` 2、`LINE_VALUE` 2；打騎士候選分數 0.95 | 8,000、80（`seafarersKit.progress` 啟用：不含 `progress` 最長停滯 50，已超過 N 的一半） | 400 局；677；22（含 `progress`） | SB7b「內容」「發版閘門與校準」 |

#### 切片校準時的 Q3（30 局，只報告）

指令與樣本見各節；`survey.mjs`，`--roles standard:easy`，種子自 10000 起，S9 用 `--setup-mode variable`，其他用 `fixed`。「達到」指 standard 勝率 ≥ 公平份額 + 10 pp（soft target）。**這不是 SB8 的正式報告**，正式報告見下面的「Q3 bench」，兩者的 commit 與樣本可能不同。

| 劇本 | 3p standard 勝率（公平份額 33.3%） | 4p standard 勝率（公平份額 25.0%） | soft target | 出處 |
|---|---|---|---|---|
| S2 | 86.7% | 56.7% | 兩者達到 | SB1 |
| S4 | 83.3% | 50.0% | 兩者達到 | SB1 |
| S9 | 40.0% | 36.7% | 3p 未達（+6.7 pp，目標 43.3%）、4p 達到 | SB2 |
| S6 | 63.3% | 33.3% | 3p 達到、4p 未達（+8.3 pp，目標 35.0%） | SB5，`46bcf29` |
| S3 | 50.0% | 46.7% | 兩者達到 | SB3 |
| S5 | 76.7% | 46.7% | 兩者達到 | SB4，`83d6a4f` |
| S8 | 66.7% | 43.3% | 兩者達到 | SB6 |
| S7 | 63.3%（200 局 64.5%） | 63.3%（200 局 50.5%） | 兩者達到 | SB7b |

### 延後到 v0.4.8 的項目

分兩類：紀錄裡明確寫成 v0.4.8（或「之後」）的後續事項，以及已知沒有處理、沒有排程的缺口。重複出現的項目只列一次。

**明確延後（v0.4.8 以後）**

| 劇本 | 項目 | 出處 |
|---|---|---|
| S3 | 開局棋子不估迷霧，自然對局的 `fog.choose` 是 0 次。要改的話，在本劇本的開局評分加入相鄰空格的期望值，重跑 S3 的發版閘門、120 局與 Q3，以 Q3 的棋力（不是 `fog.choose` 次數）決定是否採用。2026-12-01 由使用者授權的顧問決定本版不做 | SB3「偏離與待辦」 |
| S8 | 拒絕「只在第 3 層、公開分數未到 8」的威脅者交易，需要一個看得到對手的交易鉤子。520 局中 1,005 筆交易有 116 筆的一方是這種威脅者（97 局）；上限 22／520 局可能受影響（standard 交易對手） | SB6「偏離與待辦」 |
| S8 | 接管要兩步以上的致勝：銀行交易後建造（43,484 次 `turn.end` 有 3 次漏掉，1 局因此改變勝者）、豐收之年、打出 Road Building 後兩段才取得最長道路、為致勝主動打 Road Building（後三項沒有量） | SB6「偏離與待辦」 |
| S7 | 戰船估值含「減少海盜攻擊時的損失」（spec §5.6 的防禦項）沒有實作；影響只在買牌時機 | SB7b「審查結果」 |
| S7 | 囤騎士：base 發展卡計畫在經濟弱的座位排在船線計畫前面，手上累積騎士卻沒有可改的船，牌堆被抽乾後其他座位的 `W_eff` 降到 2（400 局中 2 局嚴重）。可行的處理是 `LINE_VALUE` 或讓 `seafarers.line` 排在發展卡之前；`LINE_VALUE` 3 與 4 的對照勝場差異不顯著，列為 v0.4.8 以後的選項。騎士囤積者讓其他座位的 `deckKnights` 高估牌堆，延後進攻時機，同源 | SB7b「發版閘門與校準」「審查結果」 |

**已知沒有處理（沒有排程；都沒有造成錯誤指令或卡死）**

| 劇本 | 項目 | 出處 |
|---|---|---|
| S5 | Q2 平均 `tribe.gift` 不穩：種子 1–130 分 26 組有 9 組低於 1.5（最低 1.1），3 人局平均低於 1.5；easy 在發版組只拿到 2 次（同一局）。之後任何讓對局結果改變的修改都要重跑閘門。守門：rc 閘門時平均掉到 1.5 以下，依 spec §7.2 調低到不低於 1.0 並記錄；easy 共同門檻掉到 0，除非使用者同意放掉，依 SB-D2 把 `forgotten-tribe` 留到下一版 | SB4「偏離與待辦」 |
| S5 | 必勝判定只算確定的分數：蓋住的發展牌剛好是分數卡時不為此行動；Road Building 的免費船沒有接管（1,320 局有 2 局漏掉）；先靠銀行交易或豐收之年湊船費才贏得到的情況沒有處理；擲骰前打的騎士不檢查海盜會不會擋住之後的必勝步 | SB4 |
| S5 | 設置不看禮物（`islandSetupBonus` 在本劇本恆為 0）；`noGiftRoute` 看海盜而 `giftAccessValue` 不看；`noGiftRoute` 把價值 0 的港口算成到得了；海盜評分與打騎士移海盜只看島嶼聚落計畫，沒算禮物航線；禮物計畫的價值只算目標禮物 | SB4 |
| S6 | 移船只朝島嶼計畫移，不會主動朝部落移；移船保護只看目前保留的前 3 名計畫；海盜評分與打騎士移海盜只看島嶼聚落計畫、沒算部落航線（44 次移海盜有 3 次讓部落航線變長或消失）；「只要有布匹就偷」（選項 C）推翻 spec §4.3，要做需另開 follow-up 請使用者決定 | SB5 |
| S3 | 沒有移船保護與探索用的移船候選：島嶼計畫的移船可能拆掉朝空格造到一半的船路（120 局中 27 次移船有 4 次）；免費路線中不在任何計畫第一步上的船，接近分數只看島嶼與部落計畫 | SB3 |
| S8 | 交易不受保留規則管理（回應報價、結算與主動開價仍可能付出下一層要用的牌）；島嶼移船只保護島嶼計畫，可能拆短巨像的 5 段路線；N7 對聚落計畫與 base 的最長道路、發展卡計畫沒有看目標指令，某些手牌下浪費一次銀行交易；3p standard 勝率依座位差異明顯（成因沒有分析） | SB6 |
| S7 | `backtrackBlocked` 的 `noTarget` 與 `phase` 沒有固定盤面；退回與解圍的落點剛好接上堡壘的固定盤面沒有構造出來；保底在 Road Building 裡仍可能在戰船不足時接上堡壘（spec 允許，400 局 0 次）；1 枚 lair 剩下時戰船 2 到 `W_eff − 1` 只是有機會贏的接上不例外 | SB7a、SB7b |
| S7 | 400 局裡至少一位玩家無解（他自己永遠打不贏）的局佔 14.5%（真正全桌無解 0 局）；若之後有局真的無解，看門狗會觸發，退路是 SB-D2 | SB7b「校準後仍開著的事項」 |
| 共用 | SB0a 當時列出的覆蓋空洞：SFCK 的 `knight.chasePirate`、`sfckRobberTargets` 的 `pirate`／`robber` 分支、開局前出騎士移海盜在原本 16 局 golden 沒有走到（擴充到 56 局後未重新量測）。`createWatchdog` 的 `progress` 單元測試已由 `harness-guards.test.ts` 的「progress watchdog」涵蓋；其餘三項之後是否補上，這一步沒有逐項核對 | SB0a「驗證」 |
| 共用 | 刪掉「拒絕未開放劇本」的 server 測試後，`rooms.ts` 的 `reason: 'profile'` 路徑沒有真實 profile 能觸發；`botsCanPlay` 的拒絕仍由 `support.test.ts` 的假 profile（未註冊模組）涵蓋 | SB7b「審查結果」 |

### 未經使用者確認的偏離

下表彙整各切片「偏離與待辦」「審查修正」中標明未經使用者確認的項目，已去重。「已追認」指已由使用者授權的顧問決定並同步到 spec；其餘只有實作者或獨立顧問的判斷，需要使用者在發版前看過。

| 劇本 | 偏離 | 狀態 | 出處 |
|---|---|---|---|
| 共用 | 劇本種子函式的判定在「`scenario` 不是 null 也不是 `new-shores`」之上加 `ruleModules` 含 `seafarers`（否則 T&B、E&P 的種子數會從 3 降到 1） | 已回寫 spec §7.1 與計畫（2026-11-30 接受） | SB0a「偏離」 |
| 共用 | golden 範圍擴大到種子 1–6 加保底席（56 局），原 spec 是種子 1–2 | 已回寫 spec 與計畫 | SB0a「golden 基準」 |
| 共用 | `setupShipScore` 也套用「New Shores 與 `skip: 'main'` 以外，排除與聚落同島的點」，計畫只列 `islandSetupBonus` | 未確認；New Shores 逐指令不變（golden） | SB0c「偏離」 |
| S9 | `delayFor` 的 `firstHarbor` 是可省略的選項；尾端重抽的 server 案例改包 `GameCoordinator.submit` 而不靠時間點 | 未確認（測試與介面細節） | SB2「偏離」 |
| S6 | 移船保護 `onTribeRoute` 不在計畫的 SB5 清單內；部落船路徑沿 `detached` 的船走（PR #252 的 Codex P2） | 未確認 | SB5「偏離與待辦」 |
| S6 | raid 評分與偷牌共用 `stealsCloth`（採顧問選項 B），偏離 spec §5.5 字面：有候選人持手牌且自己的布匹是雙數時，拆非領先者的一對與單枚布匹都不計入 | 未確認；spec §5.5 已加註 | SB5「偏離與待辦」 |
| S6 | 剩餘回合數估法（`ROUNDS_PER_VP` 2、`MIN_ROUNDS_LEFT` 2）、部落計畫的 `immediate` 條件、偷布匹人選順序 | 未確認（spec §5.5 沒有給估法） | SB5「內容」 |
| S3 | 即時獎勵與開拓點值的公式與常數 0.18；金礦在銀行全空時獎勵為 0；`fog.choose` 先比期望值再比開拓難易（§4.3 與 §5.3 不一致處）；easy 船路上限 2 艘、道路上限 3 條；「最近的邊」只保證每條終點邊取最短路徑；剩下板塊全是海時不產生計畫；不加移船保護 | 未確認 | SB3「偏離與待辦」 |
| S5 | easy 的禮物航線上限 3 艘（原 §4.5 寫 2 艘） | **已追認**（2026-12-01，使用者授權的顧問），§4.5 已改 | SB4「偏離與待辦」 |
| S5 | 港口估值的公式、0.14 與 0.5，「沒有海岸村落」讀成「現在沒有可放港口的邊」；`harbor.place` 的邊依保留之後可放的位置決定；easy 的移船限制只解除到禮物移船 | 未確認 | SB4 |
| S5 | 移船保護（只保護價值高於該禮物的計畫）與最長道路的檢查，不在切片計畫內；必勝的拿禮物步（`tribeWinningStep`，含付費造船與最長道路）不在切片計畫內 | 未確認 | SB4「審查修正」「必勝的拿禮物步」 |
| S5 | 沿海聚落計畫看禮物（`6f3b86a`） | 未確認（依獨立顧問建議；spec §5.4 已加註實作註記） | SB4「沿海聚落看禮物」 |
| S8 | N7 另外涵蓋 `build.ship`；放行條件（當場致勝，以及通往獲勝建造的銀行交易）是實作加的；致勝步包含 §5.7 endgame 的建造與移船及 Road Building 的免費路線；認領例外的「最佳未達成牌」讀法；蓋層計畫的 ETA 只算下一層；保留門檻 4、`WONDER_SITE_VALUE`、威脅權重 3 與估值公式是起點值 | 未確認；spec §5.7 已加註 | SB6「偏離與待辦」 |
| S7 | 端點停在 beachhead 時不退回末端船（spec §5.6 的例外，依審查發現加入） | 未確認；spec §5.6 已加註 | SB7a「審查後修正」 |
| S7 | 存量限制不套用到移船（spec §5.6 寫三個入口套同一個限制）；「船線剩餘長度」的算法；`seafarers.line` 的價值、成本與 eta；easy 也做船線的延伸、退回與解圍；移船保護；解圍與退回的落點排序；海盜巢穴的設置行為跟著 `siteBlocked` 改變 | 未確認 | SB7a「偏離與待辦」 |
| S7 | `W_eff` 的手牌騎士含本回合剛買的；`seafarers.warship` 的價值公式與產生條件；門檻用放置前的船線戰船數；門檻沒有「差一步獲勝」的例外；`phase` 致勝步（含必勝的 `turn.end`）不在切片計畫內 | 未確認；spec §5.6 已加註 | SB7b「偏離與待辦」 |
| S7 | 所有堡壘都收復、海盜移出遊戲後不再打騎士改裝戰船（#259 的 Codex P2） | 未確認；只影響收復全部堡壘後的對局尾段 | SB7b「審查結果」 |

### 文件與周邊（本步改動）

| 檔案 | 內容 |
|---|---|
| `docs/FIDELITY.md` | profile 總表 S2–S6、S8 六列的「fixed setup」改成「fixed or variable setup」（S1、S7 維持 fixed，S9 維持 variable，與 `profiles.ts` 的 `setupModes` 一致）；加一段八個劇本 bot 座位的說明與「R-SFX bots」共用層一列；R-SFX-S2 到 S9 各列的測試引用逐一核對，檔案都存在、名稱正確，沒有需要改的引用 |
| `RELEASING.md` | bot 閘門段落定稿：劇本 profile 在 `pnpm verify` 跑 1 個種子、`BOTS_SEEDS=10` 時跑 5 個（`SCENARIO_RELEASE_SEED_COUNT`），列出各劇本的閘門測試檔、發版局數、Q2 門檻與指令 |
| `packages/web/src/news/player-notes.ts` | 新增 `0.4.7` 一則（zh-Hant 與 en 各 5 條）；日期 `2026-12-02` 是暫填，發版時依實際日期更新 |
| `README.md` | 「What is supported today」加八個劇本的一條，註明 easy 與 standard 電腦對手、hard 只在基本版 |
| `docs/aegis/INDEX.md`、本紀錄、bot spec、切片計畫、劇本 spec | INDEX 的 work 一列標題更新；bot spec 與切片計畫的狀態列改成已實作；bot spec §6 的 N1、N2、N5–N9 狀態欄由「需要」改成「已完成」附切片與 PR；劇本 spec §1 非目標那句補「v0.4.7 起八個劇本都已開放」 |

核對（沒有改）：`docs/SPEC.md` §4.9 的支援清單與 §5.7 矩陣（八列都寫 easy and standard bot seats，「As built」段落也寫 v0.4.7 八個都開放）、`docs/API.md` 的 bot 支援清單，與 `packages/bots/src/modules/seafarers/index.ts` 的 `SUPPORTED_SCENARIOS`（`new-shores` 加八個劇本）一致；劇本 spec §7.4 已寫 v0.4.7 起八個劇本都已開放；bot spec 的各「實作註記」（SB3、SB4 兩則、SB5、SB6、SB7b）與本紀錄的最終實測抽查一致（SB4 註記的 1.78、17 組 ≥ 1.5、最低 1.1 與「必勝的拿禮物步」節相同；SB7b 註記的三項與「偏離與待辦」相同）。

### Q3 bench

正式報告，只報告。基準 `origin/release/v0.4.7` @ `b584640`（分支 `feat/sf-bots-finish`），沒有改任何原始碼、策略、參數或門檻。

**指令**（於 `packages/bots`，一次只跑一個行程，`--maxWorkers 1` 的機器上執行）：

```
node bench/survey.mjs 30 --profile <id> --players <n> --roles standard:easy --setup-mode <fixed|variable> --trajectory
```

- 每批 30 局（game 0–29，種子自 10000 起）；10 個 profile × 3、4 人 = 20 批、600 局。
- profile：S1 `sf-new-shores-2025`、S2、S3、S4、S5、S6、S7、S8、S9 `sf-new-world-2025`，以及 SF+CK `sf-ck-new-shores-2025`。
- `--setup-mode`：S9 用 `variable`，其餘一律 `fixed`（S1、SF+CK、S7 只支援 fixed）。所有 profile 都支援 3、4 人，沒有略過的批次。S1 與 SF+CK 的 5–6 人 paired profile 不在 Q3 範圍，沒有跑。
- S6 共同勝利由 survey 的 `winCredit` 處理（每位勝者記 1/k 勝）；這次 S6 兩批的勝場都是整數，沒有共同勝利的局。
- 公平份額 = 1/人數；「差」＝ standard 勝率 − 公平份額（pp）；soft target ＝ 差 ≥ +10 pp。

**Q3 只報告，不構成通過或不通過的判定。每批只有 30 局，standard 勝率的 95% CI（Wilson）寬約 ±15–18 pp，不能用來比較劇本之間的強弱，也沒有據此調整任何東西。依座位分組（每格約 7–10 局）更不可靠。**

#### 總表

| profile | 人數 | setup | standard 勝率（95% CI） | 勝場 | 公平份額 | 差（pp） | soft target | 平均回合 | decide 平均／最大（ms） | 保底次數 | 終局／problems | 終局原因分布 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| S1 New Shores (`sf-new-shores-2025`) | 3p | fixed | 63.3%（45.5–78.1） | 19/30 | 33.3% | +30.0 | 達到 | 29.1 | 0.061／60.79 | 0 | 30/30 終局，0 problems | target 30 |
| S1 New Shores (`sf-new-shores-2025`) | 4p | fixed | 33.3%（19.2–51.2） | 10/30 | 25.0% | +8.3 | **未達** | 24.3 | 0.037／67.51 | 0 | 30/30 終局，0 problems | target 30 |
| S2 Four Islands (`sf-four-islands-2025`) | 3p | fixed | 86.7%（70.3–94.7） | 26/30 | 33.3% | +53.4 | 達到 | 24.3 | 0.090／73.69 | 0 | 30/30 終局，0 problems | target 30 |
| S2 Four Islands (`sf-four-islands-2025`) | 4p | fixed | 56.7%（39.2–72.6） | 17/30 | 25.0% | +31.7 | 達到 | 22.5 | 0.047／74.11 | 0 | 30/30 終局，0 problems | target 30 |
| S3 Fog Islands (`sf-fog-islands-2025`) | 3p | fixed | 50.0%（33.2–66.8） | 15/30 | 33.3% | +16.7 | 達到 | 34.1 | 0.126／78.20 | 0 | 30/30 終局，0 problems | target 30 |
| S3 Fog Islands (`sf-fog-islands-2025`) | 4p | fixed | 46.7%（30.2–63.9） | 14/30 | 25.0% | +21.7 | 達到 | 23.9 | 0.061／65.18 | 0 | 30/30 終局，0 problems | target 30 |
| S4 Through the Desert (`sf-through-the-desert-2025`) | 3p | fixed | 83.3%（66.4–92.7） | 25/30 | 33.3% | +50.0 | 達到 | 26.0 | 0.053／54.06 | 0 | 30/30 終局，0 problems | target 30 |
| S4 Through the Desert (`sf-through-the-desert-2025`) | 4p | fixed | 50.0%（33.2–66.8） | 15/30 | 25.0% | +25.0 | 達到 | 20.8 | 0.056／78.40 | 0 | 30/30 終局，0 problems | target 30 |
| S5 Forgotten Tribe (`sf-forgotten-tribe-2025`) | 3p | fixed | 76.7%（59.1–88.2） | 23/30 | 33.3% | +43.4 | 達到 | 31.8 | 0.105／77.93 | 0 | 30/30 終局，0 problems | target 30 |
| S5 Forgotten Tribe (`sf-forgotten-tribe-2025`) | 4p | fixed | 46.7%（30.2–63.9） | 14/30 | 25.0% | +21.7 | 達到 | 28.6 | 0.061／74.00 | 0 | 30/30 終局，0 problems | target 30 |
| S6 Cloth for Catan (`sf-cloth-for-catan-2025`) | 3p | fixed | 63.3%（45.5–78.1） | 19/30 | 33.3% | +30.0 | 達到 | 22.3 | 0.099／74.83 | 0 | 30/30 終局，0 problems | target 29, clothExhausted 1 |
| S6 Cloth for Catan (`sf-cloth-for-catan-2025`) | 4p | fixed | 33.3%（19.2–51.2） | 10/30 | 25.0% | +8.3 | **未達** | 18.4 | 0.065／70.14 | 0 | 30/30 終局，0 problems | target 28, clothExhausted 2 |
| S7 Pirate Islands (`sf-pirate-islands-2025`) | 3p | fixed | 63.3%（45.5–78.1） | 19/30 | 33.3% | +30.0 | 達到 | 31.5 | 0.074／61.90 | 0 | 30/30 終局，0 problems | fortressRecaptured 30 |
| S7 Pirate Islands (`sf-pirate-islands-2025`) | 4p | fixed | 63.3%（45.5–78.1） | 19/30 | 25.0% | +38.3 | 達到 | 25.7 | 0.067／65.51 | 0 | 30/30 終局，0 problems | fortressRecaptured 30 |
| S8 Wonders of Catan (`sf-wonders-of-catan-2025`) | 3p | fixed | 66.7%（48.8–80.8） | 20/30 | 33.3% | +33.4 | 達到 | 27.6 | 0.096／79.91 | 0 | 30/30 終局，0 problems | wonderLead 6, wonderComplete 24 |
| S8 Wonders of Catan (`sf-wonders-of-catan-2025`) | 4p | fixed | 43.3%（27.4–60.8） | 13/30 | 25.0% | +18.3 | 達到 | 21.5 | 0.071／71.59 | 0 | 30/30 終局，0 problems | wonderComplete 28, wonderLead 2 |
| S9 New World (`sf-new-world-2025`) | 3p | variable | 40.0%（24.6–57.7） | 12/30 | 33.3% | +6.7 | **未達** | 27.4 | 0.070／77.41 | 0 | 30/30 終局，0 problems | target 30 |
| S9 New World (`sf-new-world-2025`) | 4p | variable | 36.7%（21.9–54.5） | 11/30 | 25.0% | +11.7 | 達到 | 21.9 | 0.054／75.26 | 0 | 30/30 終局，0 problems | target 30 |
| SF+CK New Shores (`sf-ck-new-shores-2025`) | 3p | fixed | 83.3%（66.4–92.7） | 25/30 | 33.3% | +50.0 | 達到 | 29.9 | 0.125／78.64 | 0 | 30/30 終局，0 problems | target 30 |
| SF+CK New Shores (`sf-ck-new-shores-2025`) | 4p | fixed | 63.3%（45.5–78.1） | 19/30 | 25.0% | +38.3 | 達到 | 27.0 | 0.108／102.61 | 0 | 30/30 終局，0 problems | target 30 |

#### 異常與解讀（只陳述事實）

- **problems、卡死、保底：** 20 批全部 0 problems、30/30 終局、rc=0、stderr 為空。保底代打（policy idle、fallback acted）全部 0 次。
- **非 `target` 的終局原因：** 都是各劇本的規則終局，不是卡死或看門狗。S6 `clothExhausted` 3p 1 局、4p 2 局；S7 全部 `fortressRecaptured`；S8 `wonderComplete`／`wonderLead` 3p 24／6、4p 28／2。
- **soft target 未達 3 批（20 批中 17 批達到）：** S1 New Shores 4p 33.3%（+8.3 pp，CI 19.2–51.2）；S6 Cloth for Catan 4p 33.3%（+8.3 pp，CI 19.2–51.2）；S9 New World 3p 40.0%（+6.7 pp，CI 24.6–57.7）。30 局的 CI 都涵蓋 soft target，只記錄。
- **勝率明顯高於公平份額：** S2 3p 86.7%、S4 3p 83.3%、SF+CK 3p 83.3%，只記錄。
- **S9 付費造船較少：** `paid build.ship` 只出現在 15/30 局（3p）與 19/30 局（4p），是 20 批中最少。
- **座位順序同質性 p < 0.05 共 6 批**（每格約 10 局，20 批做了多重比較，僅供參考，只記錄）：S2 4p（p=0.0397）、S3 3p（p=0.0055）、S3 4p（p=0.0001）、S5 4p（p=0.0007）、S6 3p（p=0.0276）、S7 3p（p=0.0009）。
- **decide 耗時：** 平均都低於 0.13 ms；最大 54–103 ms，最大的是 SF+CK 4p 的 102.6 ms。
- **可重現性：** S2、S4 的四批與 SB1 紀錄相同（勝率 86.7／56.7／83.3／50.0、平均回合 24.3／22.5／26.0／20.8）；S7 兩批與 SB7b 紀錄的 30 局列相同（63.3%、31.5／25.7 回合）。
- **工作樹：** 本步 bench 沒有改任何原始碼，沒有 commit 或 push；工作樹中 README、RELEASING、docs 與 `player-notes.ts` 的修改是並行的其他 agent 所為，不是本次 bench 造成。

各批原始輸出與座位順序表、§7.2 機制計數、策略作答計數在 bench 執行時的暫存目錄，不隨 repo 提交；上表是正式數字。

### 瀏覽器證據

在 `release/v0.4.7` @ `b584640` 的 `pnpm build` 產物上，起一個伺服器（暫存 SQLite、`BOTS_ENABLED=1`、`BOT_DELAY_SCALE=0.15`），headless Chromium（Playwright），zh-Hant、SVG 棋盤；桌面 1440×900、手機 390×844（touch、DPR 2）。截圖 10 張在 `docs/screenshots/seafarers-scenario-bots/`（README 逐張說明），`check-duplicates.py` 對 463 張 PNG 為 0 組重複。八個劇本全部開放，所以「未開放劇本不能加 bot」的案例改測「劇本房要求 hard bot 被拒」。

| 案例 | 桌面 | 手機 | UI 操作 | 腳本驅動 |
|---|---|---|---|---|
| 大廳：四島群島房加 standard 與 easy bot；難度只有 easy、standard，並提示困難只支援基本版；API 要求 hard 回 400 `E_INVALID_BOT`（`profileLevel`） | 通過 | 通過 | 建房、選難度、加入 | hard 的拒絕用 API |
| 海盜巢穴 1 真人 + 2 bot，到 bot 改裝戰船 | 通過（seq 57 `warship.converted`，接 seq 58 `dev.knight`，`hex: null`） | 通過（seq 77、78） | 開局放置（2 聚落 + 2 路）、前 2–3 個真人回合 | 之後少數指令：桌面 3 條、手機 2 條，以 standard 策略 |
| 四島群島一桌打到結束 | 通過（standard bot 15／13，`victory`，revision 313、seq 478、77 次擲骰） | 通過（standard bot 13／13，`victory`，revision 252、seq 395、68 次擲骰） | 建房、加 bot、開局放置、前 2–3 個真人回合 | 其餘真人座位：桌面 76 條、手機 70 條指令 |

- bot 沒有卡住，沒有被拒的指令，保底代打 0 次。
- 腳本驅動的真人座位很被動（四島群島桌面局最終只有 2 分），所以這兩局不能用來評估 bot 對真人的強度；用途只是證明整條路徑（大廳、開局、bot 作答、結算畫面）在瀏覽器裡跑得通。海盜巢穴沒有打到結束，按計畫只到 bot 第一次改裝戰船。
- console 只有一種錯誤：還沒輸入暱稱（未登入）時載入首頁，WebSocket 連線失敗 `HTTP Authentication failed`；登入後連線成功，與本版改動無關。
- 手機版觀察（非本版改動，只記錄）：開局放置時聚落點密集，點一次會先跳出「選擇目標」清單；右側行動欄蓋住部分棋盤；沒有水平溢出。
- 沒有推送 `pr-assets`；截圖只放在 repo 的 `docs/screenshots/`。
