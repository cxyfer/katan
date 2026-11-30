/**
 * Seafarers 的 Bot 席位：Heading for New Shores（SF-4，策略 §4.7 第 5 點），以及新世界的重抽版圖窗口
 * （劇本 bot spec SB-D9）。全都經過 HTTP 與真實的 BotDriver。
 *
 * Heading for New Shores 四類案例：
 * 1. 真人房主加上 Bot 的完整對局，跑到終局有勝者；
 * 2. 策略不作答的模組 frame（gold）由保底接手，送出合法的 `gold.choose`，BotDriver 不卡住；
 * 3. 多位 responder 的 gold frame 中真人與 Bot 並存：Bot 依序作答，輪到真人時等待，真人作答後繼續；
 * 4. gold frame 等待中重啟伺服器，恢復後 Bot 繼續作答，對局可以推進。
 *
 * 新世界（Bot 當起始玩家）：第一個港口延後放下，窗口內的重抽會生效；窗口尾端完成的重抽讓 Bot 重新等一整段；
 * 重啟後也是。時間用 `delayScale` 控制；長延遲的斷言只看「不早於」的下限，唯一的上限（第二個港口用一般延遲）
 * 留有約 5 秒的餘裕，機器忙的時候不會誤判。
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GOLD_FRAME, RESOURCES, type GameState, type GameView, type SetupMode } from '@katan/rules';
import { createBotPolicy, type BotPolicy } from '@katan/bots';
import { loadConfig, type BotSettings } from '../src/config.ts';
import type { BotDriverDeps } from '../src/bot-driver.ts';
import type { CommitNotice } from '../src/game.ts';
import { startService, type RunningService } from '../src/main.ts';
import { createClient, startHarness, type TestClient, type TestHarness } from './helpers.ts';
import { botFirst, humanStep, id, liveSocket, type Receipt, type Snapshot } from './bot-helpers.ts';

const FAST_BOTS: BotSettings = {
  ...loadConfig().bots,
  enabled: true,
  delayScale: 0,
  offerCollectMs: 50,
  offerPatienceMs: 150,
  retryMs: 50,
};

let harness: TestHarness;

beforeAll(async () => {
  harness = await startHarness({ bots: { ...FAST_BOTS } });
});

afterAll(async () => {
  await harness.close();
});

interface RoomShape {
  id: string;
  code: string;
  members: { playerId: string; bot: boolean; seat: number }[];
}

interface LogEntry {
  level: string;
  message: string;
  meta: Record<string, unknown>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check: () => Promise<boolean>, label: string, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(15);
  }
  throw new Error(`timed out waiting for ${label}`);
}

function driverDeps(service: RunningService): BotDriverDeps {
  return (service.bots as unknown as { deps: BotDriverDeps }).deps;
}

/** 攔截排程器的記錄（仍轉交原本的 logger）；測試結束要呼叫 `restore`。 */
function captureLogs(deps: BotDriverDeps): { entries: LogEntry[]; restore(): void } {
  const original = deps.log;
  const entries: LogEntry[] = [];
  deps.log = (level, message, meta) => {
    entries.push({ level, message, meta: (meta ?? {}) as Record<string, unknown> });
    original(level, message, meta);
  };
  return {
    entries,
    restore() {
      deps.log = original;
    },
  };
}

/** 「欠動作卻沒有動作」的診斷 warn。 */
function isIdleDutyWarn(entry: LogEntry): boolean {
  return entry.level === 'warn' && entry.message.startsWith('bot owes an action');
}

async function state(gameId: string, service: RunningService): Promise<GameState> {
  return service.games.rawState(gameId);
}

async function revision(gameId: string, service: RunningService): Promise<number> {
  return (await service.repo.findGame(gameId))!.revision;
}

function actorOf(game: GameState): string {
  return game.players[game.turn.seat]!.id;
}

/** 直接改寫快照（比照 bots.test.ts），用來建立特定局面。 */
async function rewrite(gameId: string, service: RunningService, edit: (game: GameState) => void): Promise<number> {
  const row = await service.repo.findGame(gameId);
  const game = JSON.parse(row!.state_json) as GameState;
  edit(game);
  await service.repo.saveGame(gameId, game, row!.revision + 1, 'playing', null);
  return row!.revision + 1;
}

/**
 * 建一間 Seafarers 房：真人房主、`guests` 指定的其他真人，加上 `bots` 個 Bot，全員就緒後開局。`botFirst` 讓第一個
 * Bot 坐 seat 0 當起始玩家；預設是房主。
 */
async function seaGame(
  service: RunningService,
  host: TestClient,
  options: {
    bots: number;
    guests?: readonly TestClient[];
    profileId?: string;
    capacity?: number;
    setupMode?: SetupMode;
    botFirst?: boolean;
  },
): Promise<{ roomId: string; gameId: string; botIds: string[] }> {
  const guests = options.guests ?? [];
  let room = host.expectOk<RoomShape>(
    await host.post('/api/rooms', {
      visibility: 'private',
      capacity: options.capacity ?? options.bots + guests.length + 1,
      profileId: options.profileId ?? 'sf-new-shores-2025',
      // 5–6 人的 paired profile 只提供 variable 擺法。
      setupMode: options.setupMode ?? (options.profileId?.includes('paired') ? 'variable' : 'fixed'),
    }),
  );
  for (const guest of guests) guest.expectOk(await guest.post('/api/rooms/join', { code: room.code }));
  for (let index = 0; index < options.bots; index++) {
    room = host.expectOk<RoomShape>(await host.post(`/api/rooms/${room.id}/bots`, {}));
  }
  const bots = room.members.filter((member) => member.bot);
  if (options.botFirst) await botFirst(service, room.id, host.playerId!, bots[0]!);
  for (const client of [host, ...guests]) {
    client.expectOk(await client.post(`/api/rooms/${room.id}/ready`, { ready: true }));
  }
  const { gameId } = host.expectOk<{ gameId: string }>(await host.post(`/api/rooms/${room.id}/start`));
  expect((await state(gameId, service)).profileId).toBe(options.profileId ?? 'sf-new-shores-2025');
  return { roomId: room.id, gameId, botIds: bots.map((member) => member.playerId) };
}

/** 走完 setup：輪到真人時以保底放置，Bot 的席位由排程器推進（需要真人在線）。 */
async function finishSetup(client: TestClient, gameId: string, service: RunningService): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const game = await state(gameId, service);
    if (game.turn.phase !== 'setup') return;
    if (actorOf(game) === client.playerId) await humanStep(client, gameId);
    else await sleep(10);
  }
  throw new Error('setup did not finish');
}

/** 把局面改成 `actor` 的行動階段，並開出一個 gold frame；`owed` 是每位 responder 欠的張數。 */
async function openGold(
  gameId: string,
  service: RunningService,
  actor: string,
  responders: string[],
  owed: number,
): Promise<number> {
  return rewrite(gameId, service, (game) => {
    game.turn.seat = game.players.findIndex((player) => player.id === actor);
    game.turn.phase = 'action';
    game.turn.setup = null;
    game.pending = {
      kind: GOLD_FRAME,
      module: 'seafarers',
      responders,
      data: { picks: Object.fromEntries(responders.map((playerId) => [playerId, owed])) },
    };
  });
}

/** gold frame 還在等的 responders；沒有待決效果時為 `undefined`。 */
function goldResponders(game: GameState): string[] | undefined {
  return (game.pending as { responders?: string[] } | null)?.responders;
}

/** 依序記下的 `gold.chosen` 事件：誰、拿了什麼。 */
function goldChoices(game: GameState): { playerId: string; resources: string[] }[] {
  return game.log
    .filter((event) => event.type === 'gold.chosen')
    .map((event) => ({ playerId: event.params.playerId as string, resources: event.params.resources as string[] }));
}

async function rejectedBotReceipts(service: RunningService, gameId: string): Promise<string[]> {
  const rows = await service.repo.db.all<{ error_json: string }>(
    `SELECT error_json FROM command_receipts WHERE game_id = ? AND outcome = 'rejected' AND command_id LIKE 'bot:%'`,
    [gameId],
  );
  return rows.map((row) => row.error_json).filter((error) => !error.includes('E_STALE_REVISION'));
}

/** 策略從不作答：所有欠的動作都得由保底接手。 */
const silentPolicy: BotPolicy = { decide: () => null };

describe('Heading for New Shores with bot seats', () => {
  // 1. 完整對局：真人座位也交給同一套策略，透過 HTTP 送指令；Bot 座位由排程器推進。
  const fullGames = [
    { profileId: 'sf-new-shores-2025', players: 3 },
    { profileId: 'sf-new-shores-2025', players: 4 },
    { profileId: 'sf-new-shores-paired-2025', players: 5 },
  ] as const;
  for (const { profileId, players } of fullGames) {
    it(`plays a whole ${players}-player ${profileId} game to a winner`, async () => {
      const logs = captureLogs(driverDeps(harness.service));
      let disconnect: (() => Promise<void>) | null = null;
      try {
        const host = await harness.client('SeaHost');
        const { roomId, gameId, botIds } = await seaGame(harness.service, host, { bots: players - 1, profileId });
        disconnect = await liveSocket(harness.service, roomId, host.playerId!);
        const policy = createBotPolicy('standard');
        const deadline = Date.now() + 100_000;
        let humanCommands = 0;
        let view: GameView | null = null;
        while (Date.now() < deadline) {
          const snapshot = host.expectOk<Snapshot>(await host.get(`/api/games/${gameId}`));
          view = snapshot.view;
          if (view.result) break;
          const command = policy.decide(view, {
            selfId: host.playerId!,
            level: 'standard',
            seed: snapshot.revision,
            offerPhases: {},
          });
          if (!command) {
            await sleep(5);
            continue;
          }
          const receipt = host.expectOk<Receipt>(
            await host.post(`/api/games/${gameId}/commands`, {
              commandId: id('human'),
              expectedRevision: snapshot.revision,
              command,
            }),
          );
          // 與 Bot 同時送出時可能落後一個 revision，其他拒絕都代表策略或伺服器有誤。
          if (receipt.outcome === 'rejected') expect(receipt.error?.messageId).toBe('error.E_STALE_REVISION');
          else humanCommands += 1;
        }
        expect(logs.entries.filter(isIdleDutyWarn)).toEqual([]);
        expect(view?.result?.playerId).toBeTruthy();
        expect(humanCommands).toBeGreaterThan(10);
        const game = await state(gameId, harness.service);
        expect(game.profileId).toBe(profileId);
        expect(game.pending).toBeNull();
        // 每個 Bot 都真的蓋了東西，而不是只靠保底擲骰與結束回合。
        for (const botId of botIds) {
          const built = game.board.buildings.filter((building) => building?.player === botId).length;
          expect(built, botId).toBeGreaterThanOrEqual(2);
        }
        expect((await harness.service.repo.findRoom(roomId))?.status).toBe('completed');
        expect(await rejectedBotReceipts(harness.service, gameId)).toEqual([]);
      } finally {
        // 逾時或斷言失敗時也要還原 logger、放掉真人連線，避免汙染共用的 BotDriverDeps。
        logs.restore();
        await disconnect?.();
      }
    }, 130_000);
  }

  // 2. 保底接手模組 frame：策略不作答，gold frame 仍由保底送出合法指令。
  it('answers a gold frame through the fallback when the strategy stays silent', async () => {
    const service = harness.service;
    const deps = driverDeps(service);
    const original = deps.policyFor;
    const logs = captureLogs(deps);
    const host = await harness.client('GoldFallback');
    const { roomId, gameId, botIds } = await seaGame(service, host, { bots: 2 });
    const [botId] = botIds as [string, string];
    const drop = await liveSocket(service, roomId, host.playerId!);
    try {
      await finishSetup(host, gameId, service);
      deps.policyFor = () => silentPolicy;
      const opened = await openGold(gameId, service, botId, [botId], 2);
      service.bots.kick(gameId);
      await waitFor(async () => (await revision(gameId, service)) > opened, 'the fallback to answer the gold frame');

      const game = await state(gameId, service);
      // 保底依 RESOURCES 順序湊滿欠額，每種不超過銀行存量。
      expect(goldChoices(game)).toEqual([{ playerId: botId, resources: [RESOURCES[0], RESOURCES[0]] }]);
      expect(logs.entries.some((entry) => entry.message.startsWith('bot policy idle on a duty') && entry.meta.botId === botId && entry.meta.command === 'gold.choose')).toBe(true);
      const receipt = await service.repo.db.all<{ outcome: string }>(
        `SELECT outcome FROM command_receipts WHERE game_id = ? AND player_id = ? AND command_id = ?`,
        [gameId, botId, `bot:${opened}:0`],
      );
      expect(receipt.map((row) => row.outcome)).toEqual(['accepted']);

      // frame 結束後 BotDriver 沒有卡住：回合繼續輪下去，直到輪到真人。
      await waitFor(async () => actorOf(await state(gameId, service)) === host.playerId, 'the turn to reach the person');
      expect(logs.entries.filter(isIdleDutyWarn)).toEqual([]);
      expect(await rejectedBotReceipts(service, gameId)).toEqual([]);
    } finally {
      deps.policyFor = original;
      logs.restore();
      await drop();
    }
  }, 30_000);

  // 3. 真人與 Bot 並存於同一個 gold frame：依序作答，輪到真人時 Bot 等待。
  it('lets bots answer a shared gold frame in turn around a person', async () => {
    const service = harness.service;
    const logs = captureLogs(driverDeps(service));
    const host = await harness.client('GoldShared');
    const { roomId, gameId, botIds } = await seaGame(service, host, { bots: 2 });
    const [first, last] = botIds as [string, string];
    const drop = await liveSocket(service, roomId, host.playerId!);
    try {
      await finishSetup(host, gameId, service);
      // 擲骰者是第一個 Bot，順序是 Bot → 真人 → 另一個 Bot。
      await openGold(gameId, service, first, [first, host.playerId!, last], 2);
      service.bots.kick(gameId);

      // 第一個 Bot 先答；輪到真人後 frame 停住。
      await waitFor(async () => goldResponders(await state(gameId, service))?.[0] === host.playerId, 'the first bot to answer');
      expect(goldChoices(await state(gameId, service)).map((choice) => choice.playerId)).toEqual([first]);
      const waiting = await revision(gameId, service);
      await sleep(300);
      expect(await revision(gameId, service)).toBe(waiting);
      expect(goldResponders(await state(gameId, service))).toEqual([host.playerId, last]);

      // 真人的投影：自己是第一位 responder，欠 2 張。
      const mine = host.expectOk<Snapshot>(await host.get(`/api/games/${gameId}`));
      expect(mine.view.pending).toMatchObject({ kind: GOLD_FRAME, responders: [host.playerId, last] });
      const hints = mine.view.hints?.modules as { seafarers?: { goldRequired?: number } } | undefined;
      expect(hints?.seafarers?.goldRequired).toBe(2);

      const answer = host.expectOk<Receipt>(
        await host.post(`/api/games/${gameId}/commands`, {
          commandId: id('gold'),
          expectedRevision: mine.revision,
          command: { type: 'gold.choose', resources: ['ore', 'ore'] },
        }),
      );
      expect(answer.outcome).toBe('accepted');

      // 真人之後輪到最後一個 Bot；frame 結束，回合繼續到再次輪到真人。
      await waitFor(async () => (await state(gameId, service)).pending === null, 'the last bot to answer');
      const game = await state(gameId, service);
      expect(goldChoices(game).map((choice) => choice.playerId)).toEqual([first, host.playerId, last]);
      expect(goldChoices(game)[1]!.resources).toEqual(['ore', 'ore']);
      for (const choice of goldChoices(game)) expect(choice.resources).toHaveLength(2);
      await waitFor(async () => {
        const current = await state(gameId, service);
        return current.pending === null && actorOf(current) === host.playerId;
      }, 'the turn to reach the person');
      expect(logs.entries.filter(isIdleDutyWarn)).toEqual([]);
      expect(await rejectedBotReceipts(service, gameId)).toEqual([]);
    } finally {
      logs.restore();
      await drop();
    }
  }, 30_000);

  // 4. gold frame 等待真人時重啟：frame 與 Bot 的後續作答都由已提交的狀態恢復。
  it('resumes a waiting gold frame after a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'katan-sea-bots-restart-'));
    const overrides = { port: 0, host: '127.0.0.1', sqlitePath: join(dir, 'sea.sqlite'), bots: { ...FAST_BOTS } };
    try {
      const first = await startService(overrides, () => undefined);
      const host = createClient(`http://127.0.0.1:${first.port}`);
      host.playerId = host.expectOk<{ player: { id: string } }>(
        await host.post('/api/session', { nickname: 'SeaRestart', locale: 'en' }),
      ).player.id;
      const { roomId, gameId, botIds } = await seaGame(first, host, { bots: 2 });
      const drop = await liveSocket(first, roomId, host.playerId!);
      await finishSetup(host, gameId, first);
      // 擲骰者是真人前一座的 Bot，欠 gold 的是順序在後的真人與另一個 Bot：Bot 在等真人。
      const seats = (await state(gameId, first)).players.map((player) => player.id);
      const hostSeat = seats.indexOf(host.playerId!);
      const roller = seats[(hostSeat + seats.length - 1) % seats.length]!;
      const botId = seats[(hostSeat + 1) % seats.length]!;
      expect(new Set([roller, botId])).toEqual(new Set(botIds));
      const opened = await openGold(gameId, first, roller, [host.playerId!, botId], 1);
      first.bots.kick(gameId);
      await sleep(200);
      expect(await revision(gameId, first)).toBe(opened);
      await drop();
      const cookie = host.cookie;
      await first.close();
      expect(first.bots.stats()).toMatchObject({ games: 0, timers: 0, tasks: 0 });

      const second = await startService(overrides, () => undefined);
      try {
        const logs = captureLogs(driverDeps(second));
        // frame 與等待的順序原樣恢復。
        expect(await revision(gameId, second)).toBe(opened);
        expect((await state(gameId, second)).pending).toMatchObject({ kind: GOLD_FRAME, responders: [host.playerId, botId] });
        const again = createClient(`http://127.0.0.1:${second.port}`);
        again.cookie = cookie;
        again.playerId = host.playerId;
        const dropAgain = await liveSocket(second, roomId, host.playerId!);
        await sleep(200);
        // 輪到真人，Bot 不搶答，也不算卡住。
        expect(await revision(gameId, second)).toBe(opened);
        expect(logs.entries.filter(isIdleDutyWarn)).toEqual([]);

        const snapshot = again.expectOk<Snapshot>(await again.get(`/api/games/${gameId}`));
        expect(snapshot.revision).toBe(opened);
        const answer = again.expectOk<Receipt>(
          await again.post(`/api/games/${gameId}/commands`, {
            commandId: id('gold'),
            expectedRevision: snapshot.revision,
            command: { type: 'gold.choose', resources: ['grain'] },
          }),
        );
        expect(answer.outcome).toBe('accepted');

        // 重啟後的 Bot 接著作答，frame 結束，擲骰者繼續回合直到輪到真人。
        await waitFor(async () => (await state(gameId, second)).pending === null, 'the bot to answer after the restart');
        expect(goldChoices(await state(gameId, second)).map((choice) => choice.playerId)).toEqual([host.playerId, botId]);
        await waitFor(async () => actorOf(await state(gameId, second)) === host.playerId, 'the turn to reach the person');
        expect(logs.entries.filter(isIdleDutyWarn)).toEqual([]);
        expect(await rejectedBotReceipts(second, gameId)).toEqual([]);
        await dropAgain();
      } finally {
        await second.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

// -- 新世界的重抽版圖窗口（SB-D9） ---------------------------------------------

const NEW_WORLD = 'sf-new-world-2025';
/** 第一個港口的思考延遲（毫秒，spec §4.7）。刻意不從 server 匯入：改了值要在這裡看得到。 */
const FIRST_HARBOR_MS = 8_000;
/** 窗口 6 秒：忙碌的機器也來得及在窗口內送完兩個 HTTP 請求。 */
const WINDOW_SCALE = 0.75;
const WINDOW_MS = FIRST_HARBOR_MS * WINDOW_SCALE;
/** `setTimeout` 以 `Date.now()` 量可能早幾毫秒觸發。 */
const TIMER_SLACK_MS = 50;
const WINDOW_BOTS: BotSettings = { ...FAST_BOTS, delayScale: WINDOW_SCALE };

interface HarborAttempt {
  playerId: string;
  at: number;
}

/** 記下 Bot 每次送出 `world.harbor` 的時間；`before` 在指令交給服務之前執行，參數是第幾次（從 1 起）。 */
function watchHarbors(
  service: RunningService,
  botIds: readonly string[],
  before?: (attempt: number) => Promise<void>,
): { attempts: HarborAttempt[]; restore(): void } {
  const games = service.games;
  const submit = games.submit.bind(games);
  const attempts: HarborAttempt[] = [];
  games.submit = async (playerId, gameId, request) => {
    if (botIds.includes(playerId) && request.command.type === 'world.harbor') {
      attempts.push({ playerId, at: Date.now() });
      await before?.(attempts.length);
    }
    return submit(playerId, gameId, request);
  };
  return {
    attempts,
    // 拿掉實例上的覆寫，回到原型方法。
    restore: () => void Reflect.deleteProperty(games, 'submit'),
  };
}

/** 記下這一局送給排程器的提交通知（仍轉交給排程器）。 */
function watchNotices(service: RunningService, gameId: string): { notices: CommitNotice[]; restore(): void } {
  const bots = service.bots;
  const onCommitted = bots.onCommitted.bind(bots);
  const notices: CommitNotice[] = [];
  bots.onCommitted = (notice) => {
    if (notice.gameId === gameId) notices.push(notice);
    onCommitted(notice);
  };
  return { notices, restore: () => void Reflect.deleteProperty(bots, 'onCommitted') };
}

async function worldOf(gameId: string, service: RunningService): Promise<{ placed: number; rerolls: number }> {
  const game = await state(gameId, service);
  return (game.moduleState as unknown as { seafarers: { world: { placed: number; rerolls: number } } }).seafarers.world;
}

async function expectBotStarts(gameId: string, service: RunningService, botId: string): Promise<void> {
  const game = await state(gameId, service);
  expect(game.players[game.turn.setup!.order[0]!]!.id).toBe(botId);
  expect(game.turn.setup!.stage).toBe('harbor');
}

describe('New World redraw window when a bot places the first harbour', () => {
  let world: TestHarness;

  beforeAll(async () => {
    world = await startHarness({ bots: { ...WINDOW_BOTS } });
  });

  afterAll(async () => {
    await world.close();
  });

  it('holds the first harbour back, lets the table redraw meanwhile, then closes the window', async () => {
    const service = world.service;
    const host = await world.client('RedrawHost');
    const guest = await world.client('RedrawGuest');
    const { roomId, gameId, botIds } = await seaGame(service, host, {
      bots: 1,
      guests: [guest],
      profileId: NEW_WORLD,
      setupMode: 'variable',
      botFirst: true,
    });
    await expectBotStarts(gameId, service, botIds[0]!);
    const logs = captureLogs(driverDeps(service));
    const harbors = watchHarbors(service, botIds);
    const watched = watchNotices(service, gameId);
    let drop: (() => Promise<void>) | null = null;
    try {
      const connectedAt = Date.now();
      drop = await liveSocket(service, roomId, host.playerId!);
      const regenerate = `/api/games/${gameId}/regenerate`;
      // 還缺一位真人同意：版圖不動，也不通知排程器。
      const proposed = host.expectOk<{ proposalId: string; regenerated: boolean }>(await host.post(regenerate, {}));
      expect(proposed.regenerated).toBe(false);
      expect(watched.notices).toEqual([]);
      const agreed = guest.expectOk<{ regenerated: boolean }>(
        await guest.post(regenerate, { proposalId: proposed.proposalId, approve: true }),
      );
      expect(agreed.regenerated).toBe(true);
      // 回應之前就通知了一次，指向已寫入的新修訂版本。
      expect(watched.notices).toEqual([
        expect.objectContaining({
          roomId,
          revision: 2,
          actorId: guest.playerId,
          commandId: proposed.proposalId,
          finished: false,
        }),
      ]);
      expect(watched.notices[0]!.events.map((event) => event.type)).toContain('world.regenerated');
      expect(await revision(gameId, service)).toBe(2);
      expect(await worldOf(gameId, service)).toMatchObject({ placed: 0, rerolls: 1 });

      await waitFor(
        async () => (await worldOf(gameId, service)).placed === 1,
        'the bot to place the first harbour',
        WINDOW_MS + 20_000,
      );
      expect(harbors.attempts).toHaveLength(1);
      expect(harbors.attempts[0]!.at - connectedAt).toBeGreaterThanOrEqual(WINDOW_MS - TIMER_SLACK_MS);

      host.expectError(await host.post(regenerate, {}), 'E_REGENERATE_UNAVAILABLE');
      // 版圖已經往下走，殘留的提案即使全員同意也重抽失敗：不通知排程器。
      await service.repo.insertGameProposal({
        id: 'late-redraw',
        game_id: gameId,
        kind: 'regenerate',
        proposed_by: host.playerId!,
        status: 'open',
        created_at: new Date().toISOString(),
      });
      await service.repo.insertGameConsent('late-redraw', host.playerId!);
      const before = watched.notices.length;
      const late = guest.expectOk<{ regenerated: boolean }>(
        await guest.post(regenerate, { proposalId: 'late-redraw', approve: true }),
      );
      expect(late.regenerated).toBe(false);
      expect(watched.notices).toHaveLength(before);
      expect(logs.entries.filter(isIdleDutyWarn)).toEqual([]);
      expect(await rejectedBotReceipts(service, gameId)).toEqual([]);
    } finally {
      harbors.restore();
      watched.restore();
      logs.restore();
      await drop?.();
    }
  }, 60_000);

  it('waits the whole window again after a redraw lands at the end of it', async () => {
    const service = world.service;
    const host = await world.client('TailRedraw');
    const { roomId, gameId, botIds } = await seaGame(service, host, {
      bots: 2,
      profileId: NEW_WORLD,
      setupMode: 'variable',
      botFirst: true,
    });
    await expectBotStarts(gameId, service, botIds[0]!);
    const logs = captureLogs(driverDeps(service));
    let regeneratedAt = 0;
    let redrawn: boolean | null = null;
    // Bot 的計時已經走完、指令還沒進到服務時，真人的重抽搶先完成：窗口最尾端，而且不靠抓時間點。
    const harbors = watchHarbors(service, botIds, async (attempt) => {
      if (attempt !== 1) return;
      regeneratedAt = Date.now();
      redrawn = host.expectOk<{ regenerated: boolean }>(await host.post(`/api/games/${gameId}/regenerate`, {})).regenerated;
    });
    let drop: (() => Promise<void>) | null = null;
    try {
      const connectedAt = Date.now();
      drop = await liveSocket(service, roomId, host.playerId!);
      await waitFor(
        async () => (await worldOf(gameId, service)).placed === 1,
        'the bot to place the first harbour after the redraw',
        2 * WINDOW_MS + 20_000,
      );
      // 座序是 Bot、真人、Bot：真人放完後，第二個 Bot 照一般的延遲放。
      const passedAt = Date.now();
      expect((await humanStep(host, gameId))?.type).toBe('world.harbor');
      // 等到輪回真人（第二、第一個 Bot 各放一個）：停在 placed 3 時下一個 Bot 的計時器還在跑，滿載時輪詢可能跳過它。
      await waitFor(
        async () => (await worldOf(gameId, service)).placed === 4,
        'both bots to place their next harbours',
        WINDOW_MS + 20_000,
      );
      const [stale, first, second] = harbors.attempts as [HarborAttempt, HarborAttempt, HarborAttempt];
      expect(harbors.attempts).toHaveLength(4);
      expect(redrawn).toBe(true);
      expect(stale.at - connectedAt).toBeGreaterThanOrEqual(0.9 * WINDOW_MS);
      // 重抽那一刻起重新等一整段，而不是依原本的計時立刻送出。
      expect(first.playerId).toBe(botIds[0]);
      expect(first.at - regeneratedAt).toBeGreaterThanOrEqual(WINDOW_MS - TIMER_SLACK_MS);
      // 長延遲只用在第一個港口。
      expect(second.playerId).toBe(botIds[1]);
      expect(second.at - passedAt).toBeLessThan(WINDOW_MS - TIMER_SLACK_MS);
      expect(await worldOf(gameId, service)).toMatchObject({ rerolls: 1 });
      expect(logs.entries.filter(isIdleDutyWarn)).toEqual([]);
      expect(await rejectedBotReceipts(service, gameId)).toEqual([]);
    } finally {
      harbors.restore();
      logs.restore();
      await drop?.();
    }
  }, 60_000);

  it('opens a full window again after a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'katan-world-bots-restart-'));
    const overrides = { port: 0, host: '127.0.0.1', sqlitePath: join(dir, 'world.sqlite'), bots: { ...WINDOW_BOTS } };
    try {
      const first = await startService(overrides, () => undefined);
      const host = createClient(`http://127.0.0.1:${first.port}`);
      host.playerId = host.expectOk<{ player: { id: string } }>(
        await host.post('/api/session', { nickname: 'WorldRestart', locale: 'en' }),
      ).player.id;
      const { roomId, gameId, botIds } = await seaGame(first, host, {
        bots: 2,
        profileId: NEW_WORLD,
        setupMode: 'variable',
        botFirst: true,
      });
      await expectBotStarts(gameId, first, botIds[0]!);
      const drop = await liveSocket(first, roomId, host.playerId!);
      await drop();
      await first.close();

      const second = await startService(overrides, () => undefined);
      const harbors = watchHarbors(second, botIds);
      try {
        expect(await worldOf(gameId, second)).toMatchObject({ placed: 0 });
        const connectedAt = Date.now();
        const dropAgain = await liveSocket(second, roomId, host.playerId!);
        await waitFor(
          async () => (await worldOf(gameId, second)).placed >= 1,
          'the bot to place the first harbour after the restart',
          WINDOW_MS + 20_000,
        );
        expect(harbors.attempts[0]!.at - connectedAt).toBeGreaterThanOrEqual(WINDOW_MS - TIMER_SLACK_MS);
        await dropAgain();
      } finally {
        harbors.restore();
        await second.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
