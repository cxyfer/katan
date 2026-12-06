/** 5–6 人雙版圖（舊版延伸 `hex-r56` 與官方對稱 `hex-r56-official`）：混合難度的純 Bot 局都能打完且拓撲明確不同。 */

import { describe, expect, it } from 'vitest';
import { OFFICIAL_56_TOPOLOGY_ID, type SetupMode } from '@katan/rules';
import { createBotPolicy } from '../src/index.ts';
import { botSeats, GAME_TIMEOUT, mixedLevels, runBotGame } from './harness.ts';

describe('5–6 board bots (legacy extended vs official)', () => {
  for (const players of [5, 6]) {
    for (const [setupMode, expectedTopology, expectedVertices] of [
      ['fixed', 'hex-r56', 83],
      ['variable', 'hex-r56', 83],
      ['official', OFFICIAL_56_TOPOLOGY_ID, 80],
    ] as readonly [SetupMode, string, number][]) {
      it(`finishes a ${players}-player base mixed-level game on ${setupMode} (${expectedTopology})`, () => {
        const seats = botSeats(mixedLevels(players, 3), (level) => createBotPolicy(level));
        const run = runBotGame({ seats, seed: 21, profileId: 'base-paired-2025', setupMode });
        expect(run.state.board.layout.topologyId).toBe(expectedTopology);
        expect(run.state.board.buildings).toHaveLength(expectedVertices);
        expect(run.failure, JSON.stringify(run.failure)).toBeNull();
        expect(run.stuck).toBeNull();
        expect(run.idleFallbacks).toEqual([]);
        expect(run.state.result?.reason).toBe('victory');
        expect(run.conservation).toEqual([]);
      }, GAME_TIMEOUT);
    }
  }

  it('finishes a 5-player Cities & Knights game on the official 5–6 board', () => {
    const seats = botSeats(['standard', 'easy', 'standard', 'easy', 'standard'], (level) => createBotPolicy(level));
    const run = runBotGame({ seats, seed: 21, profileId: 'ck-paired-2025', setupMode: 'official' });
    expect(run.state.board.layout.topologyId).toBe(OFFICIAL_56_TOPOLOGY_ID);
    expect(run.state.board.buildings).toHaveLength(80);
    expect(run.failure, JSON.stringify(run.failure)).toBeNull();
    expect(run.stuck).toBeNull();
    expect(run.idleFallbacks).toEqual([]);
    expect(run.state.result?.reason).toBe('victory');
  }, GAME_TIMEOUT);
});
