/**
 * Seafarers 其餘八個劇本的 bot 座位（劇本 bot spec §7.3），以 profile 參數化。八個劇本都已開放：
 *
 * - 每個 setup mode 各一次。房間坐 1 位真人加 easy、standard 兩個 bot，bot 坐起始座位；BotDriver 走完自己的
 *   設置步驟（真人的由保底策略代走），並擲出第一次骰。布匹產地的 variable 開局另外確認起始座位的 bot 實際提交了
 *   `cloth.robber`。
 * - 海盜巢穴另測 `pirate.gift`（唯一由非行動者作答的新 frame）：策略不作答時由保底接手，服務重啟後繼續作答。
 *
 * New Shores（早已開放）作為對照列。
 */

import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fallbackPolicy, type BotPolicy } from '@katan/bots';
import {
  actionHints,
  applyCommand,
  getTopology,
  projectGame,
  requireProfile,
  seededRng,
  type GameState,
  type SetupMode,
} from '@katan/rules';
import type { BotDriverDeps } from '../src/bot-driver.ts';
import { loadConfig, type BotSettings } from '../src/config.ts';
import type { RunningService } from '../src/main.ts';
import { createClient, restartService, startHarness, type TestClient, type TestHarness } from './helpers.ts';
import { botFirst, humanStep, liveSocket } from './bot-helpers.ts';

const FAST_BOTS: BotSettings = {
  ...loadConfig().bots,
  enabled: true,
  delayScale: 0,
  offerCollectMs: 50,
  offerPatienceMs: 150,
  retryMs: 50,
};

const PROFILES: readonly string[] = [
  'sf-four-islands-2025',
  'sf-through-the-desert-2025',
  'sf-fog-islands-2025',
  'sf-forgotten-tribe-2025',
  'sf-cloth-for-catan-2025',
  'sf-pirate-islands-2025',
  'sf-wonders-of-catan-2025',
  'sf-new-world-2025',
  'sf-new-shores-2025',
];

const LEVELS = ['easy', 'standard'] as const;

let harness: TestHarness;

beforeAll(async () => {
  harness = await startHarness({ bots: { ...FAST_BOTS } });
});

afterAll(async () => {
  await harness.close();
});

interface RoomShape {
  id: string;
  members: { playerId: string; bot: boolean; seat: number }[];
}

async function createRoom(host: TestClient, profileId: string, setupMode: SetupMode, capacity = 3): Promise<RoomShape> {
  const { scenario } = requireProfile(profileId);
  const room = host.expectOk<RoomShape & { profileId: string }>(
    await host.post('/api/rooms', {
      visibility: 'private',
      capacity,
      setupMode,
      ruleset: { expansions: ['seafarers'], scenario },
    }),
  );
  expect(room.profileId).toBe(profileId);
  return room;
}

async function playUntilFirstRoll(host: TestClient, gameId: string): Promise<GameState> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const game = await harness.service.games.rawState(gameId);
    if (game.log.some((event) => event.type === 'turn.rolled')) return game;
    const owner = game.players[game.turn.seat]!.id;
    if (owner === host.playerId) await humanStep(host, gameId);
    else await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('the bot did not roll the first dice in time');
}

describe('bot seats on the Seafarers scenario profiles', () => {
  for (const profileId of PROFILES) {
    for (const setupMode of requireProfile(profileId).setupModes) {
      it(
        `lets a leading bot finish the ${setupMode} setup of ${profileId} and roll`,
        async () => {
          const host = await harness.client('Open');
          let room = await createRoom(host, profileId, setupMode);
          for (const level of LEVELS) {
            room = host.expectOk<RoomShape>(await host.post(`/api/rooms/${room.id}/bots`, { level }));
          }
          const first = room.members.find((member) => member.bot)!;
          await botFirst(harness.service, room.id, host.playerId!, first);
          host.expectOk(await host.post(`/api/rooms/${room.id}/ready`, { ready: true }));
          const { gameId } = host.expectOk<{ gameId: string }>(await host.post(`/api/rooms/${room.id}/start`));
          const started = await harness.service.games.rawState(gameId);
          expect(started.profileId).toBe(profileId);
          expect(started.players[started.turn.setup!.order[0]!]!.id).toBe(first.playerId);

          const disconnect = await liveSocket(harness.service, room.id, host.playerId!);
          try {
            const game = await playUntilFirstRoll(host, gameId);
            const rolled = game.log.find((event) => event.type === 'turn.rolled')!;
            expect(rolled.params.playerId).toBe(first.playerId);
            if (profileId === 'sf-cloth-for-catan-2025' && setupMode === 'variable') {
              // `cloth.robber` 只接受起始玩家（`setup.order[0]`）。
              const chosen = game.log.find((event) => event.type === 'cloth.robberChosen');
              expect(chosen?.params.playerId).toBe(first.playerId);
            }
          } finally {
            await disconnect();
          }
        },
        30_000,
      );
    }
  }
});

/** 策略永遠不作答：欠的動作由保底代送。 */
const silentPolicy: BotPolicy = { decide: () => null };

describe('pirate.gift through the bot driver (sf-pirate-islands-2025)', () => {
  const PROFILE = 'sf-pirate-islands-2025';

  const driverDeps = (service: RunningService): BotDriverDeps => (service.bots as unknown as { deps: BotDriverDeps }).deps;

  /** 讓 `service` 的 bot 策略不作答，並收下 driver 記的「策略閒置、改用保底」。 */
  function silence(service: RunningService): { rescued: { botId: unknown; command: unknown }[] } {
    const deps = driverDeps(service);
    const rescued: { botId: unknown; command: unknown }[] = [];
    deps.policyFor = () => silentPolicy;
    deps.log = (_level, message, meta) => {
      if (!message.startsWith('bot policy idle on a duty')) return;
      const { botId, command } = (meta ?? {}) as { botId?: unknown; command?: unknown };
      rescued.push({ botId, command });
    };
    return { rescued };
  }

  async function until(service: RunningService, gameId: string, done: (game: GameState) => boolean, label: string): Promise<GameState> {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const game = await service.games.rawState(gameId);
      if (done(game)) return game;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`timed out waiting for ${label}`);
  }

  /** 設置階段全部直接用規則端的保底走法推進（沒有真人連線時 BotDriver 不動）。 */
  function finishSetup(state: GameState): GameState {
    let current = state;
    const rng = seededRng(7);
    for (let step = 0; step < 80 && current.turn.phase === 'setup'; step++) {
      const playerId = current.players[current.turn.setup!.order[current.turn.setup!.index]!]!.id;
      const view = projectGame(current, playerId, { hints: actionHints(current, playerId) });
      const command = fallbackPolicy.decide(view, { selfId: playerId, level: 'standard', seed: 1, offerPhases: {} })!;
      const outcome = applyCommand(current, playerId, command, rng);
      if (!outcome.ok) throw new Error(`setup command rejected: ${outcome.error.code}`);
      current = outcome.state;
    }
    expect(current.turn.phase).not.toBe('setup');
    return current;
  }

  const botReceipts = (service: RunningService, gameId: string, playerId: string) =>
    service.repo.db.all<{ outcome: string }>(
      `SELECT outcome FROM command_receipts WHERE game_id = ? AND player_id = ? AND command_id LIKE 'bot:%'`,
      [gameId, playerId],
    );

  it('lets the fallback answer for non-acting bots, before and after a restart', async () => {
    const local: TestHarness = await startHarness({ bots: { ...FAST_BOTS } });
    let restarted: RunningService | null = null;
    let closed = false;
    try {
      const host = await local.client('GiftHost');
      let room = await createRoom(host, PROFILE, 'fixed', 4);
      for (const level of ['easy', 'standard', 'easy']) {
        room = host.expectOk<RoomShape>(await host.post(`/api/rooms/${room.id}/bots`, { level }));
      }
      // 真人坐 seat 2：擲骰的是 seat 0 的 bot，依座位作答是 bot（seat 1）、真人、bot（seat 3）。
      const swap = room.members.find((member) => member.bot && member.seat === 2)!;
      await botFirst(local.service, room.id, host.playerId!, swap);
      host.expectOk(await host.post(`/api/rooms/${room.id}/ready`, { ready: true }));
      const { gameId } = host.expectOk<{ gameId: string }>(await host.post(`/api/rooms/${room.id}/start`));

      const row = (await local.service.repo.findGame(gameId))!;
      const state = finishSetup(JSON.parse(row.state_json) as GameState);
      const ids = state.players.map((player) => player.id);
      expect(ids[2]).toBe(host.playerId);
      const [roller, firstBot, , lastBot] = ids as [string, string, string, string];

      // 海盜從航道第 7 格走 2 步（骰 2 與 2）到第 9 格。三位有 3 艘戰船的玩家在那裡有村落（打贏），擲骰者只有 2 艘（平手）。
      const pirate = (
        state.moduleState as unknown as { seafarers: { pirateIslands: { route: number[]; warships: Record<string, number[]> } } }
      ).seafarers.pirateIslands;
      const hex = pirate.route[9]!;
      const corners = getTopology('sf-pirate-islands').vertices.flatMap((info, vertex) => (info.hexes.includes(hex) ? [vertex] : []));
      for (const id of ids.slice(1)) {
        if (corners.some((vertex) => state.board.buildings[vertex]?.player === id)) continue;
        state.board.buildings[corners.find((vertex) => !state.board.buildings[vertex])!] = { player: id, city: false };
      }
      for (const id of ids) pirate.warships[id] = id === roller ? [1000, 1001] : [1000, 1001, 1002];
      state.board.pirate = pirate.route[7]!;
      state.turn.seat = 0;
      state.turn.phase = 'preroll';
      const dice = [1, 1];
      const rolled = applyCommand(state, roller, { type: 'turn.roll' }, { int: () => dice.shift()! } as never);
      if (!rolled.ok) throw new Error(`roll rejected: ${rolled.error.code}`);
      expect(rolled.state.pending).toMatchObject({ kind: 'seafarers.pirateGift', responders: [firstBot] });
      await local.service.repo.saveGame(gameId, rolled.state, row.revision, 'playing', null);

      const before = silence(local.service);
      const drop = await liveSocket(local.service, room.id, host.playerId!);
      const waiting = await until(
        local.service,
        gameId,
        (game) => game.pending?.kind === 'seafarers.pirateGift' && (game.pending as { responders: string[] }).responders[0] === host.playerId,
        'the first bot to answer',
      );
      expect(before.rescued).toContainEqual({ botId: firstBot, command: 'pirate.gift' });
      expect((await botReceipts(local.service, gameId, firstBot)).map((receipt) => receipt.outcome)).toEqual(['accepted']);
      await drop();
      await local.service.close();
      closed = true;

      restarted = await restartService(local);
      expect(await restarted.games.rawState(gameId)).toEqual(waiting);
      const after = silence(restarted);
      const resumed = Object.assign(createClient(`http://127.0.0.1:${restarted.port}`), {
        cookie: host.cookie,
        playerId: host.playerId,
      });
      const reconnect = await liveSocket(restarted, room.id, host.playerId!);
      expect(await humanStep(resumed, gameId)).toMatchObject({ type: 'pirate.gift' });
      const done = await until(
        restarted,
        gameId,
        (game) => game.log.filter((event) => event.type === 'pirate.gifted').length >= 3,
        'the last bot to answer after the restart',
      );
      expect(after.rescued).toContainEqual({ botId: lastBot, command: 'pirate.gift' });
      // 保底答完後 bot 可能立刻結束回合、下一位擲出 7 再開新的贈送，只看前三筆。
      const gifted = done.log.filter((event) => event.type === 'pirate.gifted').slice(0, 3);
      expect(gifted.map((event) => event.params.playerId)).toEqual([firstBot, host.playerId, lastBot]);
      // 保底拿清單第一項。
      expect([gifted[0]!.params.resource, gifted[2]!.params.resource]).toEqual(['lumber', 'lumber']);
      expect((await botReceipts(restarted, gameId, lastBot))[0]?.outcome).toBe('accepted');
      await reconnect();
    } finally {
      if (restarted) await restarted.close();
      if (!closed) await local.service.close();
      rmSync(local.dataDir, { recursive: true, force: true });
    }
  }, 60_000);
});
