/**
 * Seafarers 其餘八個劇本的 bot 座位（劇本 bot spec §7.3），以 profile 參數化。各開放切片把自己那一列的
 * `open` 改成 `true`：
 *
 * - 尚未開放：加入 easy 或 standard bot 座位都回 `E_INVALID_BOT`。
 * - 已開放：每個 setup mode 各一次。房間坐 1 位真人加 easy、standard 兩個 bot，bot 坐起始座位；BotDriver
 *   走完自己的設置步驟（真人的由保底策略代走），並擲出第一次骰。
 *
 * New Shores（早已開放）作為對照列，讓已開放的流程在還沒有任何劇本開放時也有測到。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requireProfile, type GameState, type SetupMode } from '@katan/rules';
import { loadConfig, type BotSettings } from '../src/config.ts';
import { startHarness, type TestClient, type TestHarness } from './helpers.ts';
import { humanStep, liveSocket } from './bot-helpers.ts';

const FAST_BOTS: BotSettings = {
  ...loadConfig().bots,
  enabled: true,
  delayScale: 0,
  offerCollectMs: 50,
  offerPatienceMs: 150,
  retryMs: 50,
};

const ROWS: readonly { readonly profileId: string; readonly open: boolean }[] = [
  { profileId: 'sf-four-islands-2025', open: false },
  { profileId: 'sf-through-the-desert-2025', open: false },
  { profileId: 'sf-fog-islands-2025', open: false },
  { profileId: 'sf-forgotten-tribe-2025', open: false },
  { profileId: 'sf-cloth-for-catan-2025', open: false },
  { profileId: 'sf-pirate-islands-2025', open: false },
  { profileId: 'sf-wonders-of-catan-2025', open: false },
  { profileId: 'sf-new-world-2025', open: false },
  { profileId: 'sf-new-shores-2025', open: true },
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

async function createRoom(host: TestClient, profileId: string, setupMode: SetupMode): Promise<RoomShape> {
  const { scenario } = requireProfile(profileId);
  const room = host.expectOk<RoomShape & { profileId: string }>(
    await host.post('/api/rooms', {
      visibility: 'private',
      capacity: 3,
      setupMode,
      ruleset: { expansions: ['seafarers'], scenario },
    }),
  );
  expect(room.profileId).toBe(profileId);
  return room;
}

/**
 * 開局前把第一個 bot 換到 seat 0、房主換到它原本的座位。預設是房主坐 seat 0 先手；設置階段的起始選擇
 * （布匹產地的強盜、新世界的第一個港口）只有 `setup.order[0]` 能做，改開局後的快照換不到。
 */
async function botFirst(roomId: string, hostId: string, bot: { playerId: string; seat: number }): Promise<void> {
  await harness.service.repo.updateMembership(roomId, hostId, { seat: bot.seat });
  await harness.service.repo.updateMembership(roomId, bot.playerId, { seat: 0 });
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
  for (const { profileId, open } of ROWS) {
    if (!open) {
      it(`refuses bot seats on ${profileId}`, async () => {
        const host = await harness.client('Closed');
        const room = await createRoom(host, profileId, requireProfile(profileId).setupModes[0]!);
        for (const level of LEVELS) {
          const refused = await host.post(`/api/rooms/${room.id}/bots`, { level });
          host.expectError(refused, 'E_INVALID_BOT');
          expect(refused.body.ok ? null : refused.body.error.params).toMatchObject({ reason: 'profile', profileId });
        }
      });
      continue;
    }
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
          await botFirst(room.id, host.playerId!, first);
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
          } finally {
            await disconnect();
          }
        },
        30_000,
      );
    }
  }
});
