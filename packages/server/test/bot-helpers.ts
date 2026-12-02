/** Bot 對局測試共用的步驟：真人的假連線與真人座位的保底走法。 */

import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { GameView } from '@katan/rules';
import { fallbackPolicy, type BotCommand } from '@katan/bots';
import type { Connection } from '../src/rooms.ts';
import type { RunningService } from '../src/main.ts';
import type { TestClient } from './helpers.ts';

export interface Snapshot {
  revision: number;
  view: GameView;
}

export interface Receipt {
  outcome: 'accepted' | 'rejected';
  revision: number;
  error?: { messageId: string };
}

export function id(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

/**
 * 開局前把 `bot` 換到 seat 0、房主換到它原本的座位。預設是房主坐 seat 0 先手；設置階段的起始選擇
 * （布匹產地的強盜、新世界的第一個港口）只有 `setup.order[0]` 能做，改開局後的快照換不到。
 */
export async function botFirst(
  service: RunningService,
  roomId: string,
  hostId: string,
  bot: { playerId: string; seat: number },
): Promise<void> {
  await service.repo.updateMembership(roomId, hostId, { seat: bot.seat });
  await service.repo.updateMembership(roomId, bot.playerId, { seat: 0 });
}

/** 以假連線模擬真人的 live socket；Bot 只在有真人在線時推進。 */
export async function liveSocket(service: RunningService, roomId: string, playerId: string): Promise<() => Promise<void>> {
  const connection: Connection = { id: randomUUID(), playerId, roomId, send() {}, close() {} };
  await service.rooms.registerConnection(connection);
  return () => service.rooms.unregisterConnection(connection);
}

/** 真人座位用保底策略走一步（放置、擲骰、結束回合）。 */
export async function humanStep(client: TestClient, gameId: string): Promise<BotCommand | null> {
  const snapshot = client.expectOk<Snapshot>(await client.get(`/api/games/${gameId}`));
  const command = fallbackPolicy.decide(snapshot.view, {
    selfId: client.playerId!,
    level: 'standard',
    seed: 1,
    offerPhases: {},
  });
  if (!command) return null;
  const receipt = client.expectOk<Receipt>(
    await client.post(`/api/games/${gameId}/commands`, {
      commandId: id('human'),
      expectedRevision: snapshot.revision,
      command,
    }),
  );
  expect(receipt.outcome).toBe('accepted');
  return command;
}
