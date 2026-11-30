# 航海家其餘劇本的電腦對手（v0.4.7）：實作紀錄

本檔是諮詢性的工作紀錄，對應 [劇本 bot spec](../specs/2026-11-28-seafarers-scenario-bots.md) 與 [切片計畫](../plans/2026-11-29-seafarers-scenario-bots.md)。各切片的實測、定稿的門檻與參數、偏離都記在這裡。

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
| `packages/bots/bench/survey.ts`、`survey-records.ts`、`survey-merge.ts` | `--setup-mode`、§7.2 劇本事件與終局原因、策略作答表 |
| 文件 | `RELEASING.md` bot 閘門段落、劇本 spec §7.4 加註、本檔、`docs/aegis/INDEX.md` |

### golden 基準

- fixture 在本分支（head `613a15a`，把 master merge 進 `release/v0.4.7` 的 commit）錄製。`packages/bots/src` 相對計畫指定的 `9a068ae` 沒有差異；`packages/rules/src` 的差異是更名造成的註解、`modules/README.md` 與兩處版圖建構拋錯訊息的字樣。
- 另以 `9a068ae` 的 `packages/bots`、`packages/rules` 原始碼（套上本切片的 harness 與錄製腳本）在暫存目錄重錄一次，輸出與提交的 fixture 逐位元相同（sha256 `b1c7c9cff707357135a25e2831fb8851ac981222bf46054d105150daa48cc79c`）。
- 範圍：4 個 profile × 各 2 個人數 × 種子 1–2，共 16 局，`mixedLevels`，完整對局；全部有勝者，0 拒絕、0 次保底代打。開局模式取 harness 預設：兩個 3–4 人 profile 是 `fixed`，兩個 5–6 人 paired profile 是 `variable`。
- 耗時：錄製 13.6 s（16 局合計），單局最長 2.0 s（`sf-ck-new-shores-paired-2025` 6 人種子 2，975 步）。沒有改用 checkpoint 雜湊。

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

- 劇本種子函式的判定在 spec 的「`scenario` 不是 null 也不是 `new-shores`」之上，加上 `ruleModules` 含 `seafarers`。T&B 與 E&P 的 profile 也有 `scenario`，照字面判定會把它們的種子數從 3 降到 1。`matrix.test.ts` 一併斷言這些 profile 與 SF+CK 不受影響。
- golden 另分出 `golden/sf-games.ts`（錄製與比對共用的對局定義），錄製腳本是 `golden/record-sf.ts`。
- `survey.ts` 的分片多了可選欄位（逐局 `cause`；逐座位 `scenarioEvents`、`commandTotals`、`policyAnswers`；meta `setupMode`），只在 Seafarers profile 或指定 `--setup-mode` 時寫入；`--merge` 拒絕合併不同 `setupMode` 的分片。

### 驗證

- `survey.ts` 改用 `createBotPolicy(level, { modules })` 後，與 `613a15a` 的舊版以相同參數各跑一次（`sf-new-shores-2025` 3 人 6 局與 4 人 4 局、`sf-ck-new-shores-paired-2025` 6 人 3 局、`base-2025` 4 人 4 局），去掉新增欄位後逐局記錄相同。
- `--setup-mode fixed` 對 `sf-new-shores-2025` 跑一局：meta 與標題帶 `fixed`。該 profile 只支援 `fixed`，指定 `variable` 會被拒絕。選項改變開局另以 `base-2025` 確認（預設 `variable` 與 `fixed` 的起始頂點不同）。
