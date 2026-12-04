/**
 * B-FAIR：Land Ho! 與 Pirate Lairs 的隱藏資訊與公平性（E&P 計畫 §6.1；E3 加入 Pirate Lairs）。
 *
 * 兩個只差在隱藏資訊的狀態，投影相同，決策也必須相同：
 * - 對手的資源組成互換、發展卡與牌庫順序（harness `hideDifferently`）；
 * - 霧區的圓片順序（E&P kit：`pools.discs`、`abilities`、`lairTokens`；view 不投影它們，Pirate Lairs 的巢穴數字也在內）；
 * - view 有沒有附事件歷史（策略只讀公開狀態，不讀事件）。
 * 決策不得修改傳入的投影；同一局重播，決策序列逐一相同。
 * 取樣涵蓋 Action 與 Movement 兩個子階段，standard 與 easy 各至少 100 次比較。
 */

import { describe, expect, it } from 'vitest';
import { EP_PIRATE_FRAME, getTopology, type GameState, type GameView } from '@katan/rules';
import { epHints, epView } from '../src/modules/explorersPirates/view.ts';
import { createBotPolicy } from '../src/policy.ts';
import { botSeed } from '../src/seed.ts';
import { bankTradesThisTurn } from '../src/trade.ts';
import type { BotLevel } from '../src/types.ts';
import { slotOf, toAction } from './ep-fixtures.ts';
import { botSeats, cloneState, GAME_TIMEOUT, hideDifferently, mixedLevels, runBotGame, viewFor } from './harness.ts';
import { explorersPiratesKit } from './modules/explorersPirates.ts';

const PROFILES = ['ep-land-ho-2025', 'ep-pirate-lairs-2025', 'ep-fish-2025', 'ep-spices-2025', 'ep-full-2025'] as const;
const KITS = [explorersPiratesKit];

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function snapshots(profileId: string, players: number, seed: number, every: number): GameState[] {
  const seats = botSeats(mixedLevels(players, seed), (level) => createBotPolicy(level));
  const out: GameState[] = [];
  let step = 0;
  runBotGame({
    seats,
    seed,
    profileId,
    kits: KITS,
    onDecision: (state) => {
      if (step++ % every === 0 && !state.result) out.push(cloneState(state));
    },
  });
  return out;
}

const ctxOf = (id: string, level: BotLevel, state: GameState) => ({ selfId: id, level, seed: botSeed('fair', id, state.seq), offerPhases: {} });

/** 掃描原始事件判斷本 Movement 階段是否已發生該玩家的貨艙轉移（不依賴被測模組的守門函式）。 */
function hasMovementCargoEvent(events: GameView['events'], playerId: string): boolean {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]!;
    if (event.type === 'turn.started' || event.type === 'ep.movementStarted') break;
    if (event.params.playerId !== playerId) continue;
    if (event.type === 'ep.loaded' || event.type === 'ep.unloaded' || event.type === 'ep.swapped') return true;
  }
  return false;
}

function currentTurnStartIndex(events: GameView['events']): number {
  for (let index = events.length - 1; index >= 0; index--) {
    if (events[index]!.type === 'turn.started') return index;
  }
  return -1;
}

for (const [PROFILE, players] of PROFILES.flatMap((id) => [3, 4].map((count) => [id, count] as const))) {
  describe(`B-FAIR hidden information (${PROFILE}, ${players} players)`, () => {
    const states = [...snapshots(PROFILE, players, 61, 3), ...snapshots(PROFILE, players, 62, 4)];

    it('samples both the Action and the Movement sub-phases', () => {
      const phases = new Set(states.flatMap((state) => state.players.map((player) => epHints(viewFor(state, player.id).hints)?.phase)));
      expect(phases.has('action')).toBe(true);
      expect(phases.has('movement')).toBe(true);
      // Pirate Lairs 另外取到海盜 frame 與開局的決策。
      if (PROFILE !== 'ep-land-ho-2025') {
        expect(states.some((state) => state.pending?.kind === EP_PIRATE_FRAME)).toBe(true);
        expect(states.some((state) => state.turn.phase === 'setup')).toBe(true);
      }
    });

    for (const level of ['standard', 'easy'] as const) {
      it(
        `decides identically when only hidden information differs (${level})`,
        () => {
          const policy = createBotPolicy(level);
          let compared = 0;
          for (const state of states) {
            for (const player of state.players) {
              const { variant, changed } = hideDifferently(state, player.id, KITS);
              if (!changed) continue;
              const original = viewFor(state, player.id);
              const altered = viewFor(variant, player.id);
              expect(JSON.stringify(altered)).toBe(JSON.stringify(original));
              const ctx = ctxOf(player.id, level, state);
              expect(policy.decide(altered, ctx)).toEqual(policy.decide(original, ctx));
              compared += 1;
            }
          }
          expect(compared).toBeGreaterThan(100);
        },
        GAME_TIMEOUT,
      );

      it(
        `decides identically with and without the event history (${level})`,
        () => {
          const policy = createBotPolicy(level);
          let compared = 0;
          for (const state of states) {
            for (const player of state.players) {
              const withEvents = viewFor(state, player.id);
              // 同回合的銀行交易（base 的來回換守門）與同 Movement 階段的貨艙轉移守門本來就讀該回合／階段的事件；其餘不讀。
              const bank = bankTradesThisTurn(withEvents, player.id);
              if (bank.received.size > 0 || bank.gave.size > 0) continue;
              if (hasMovementCargoEvent(withEvents.events, player.id)) continue;
              const bare: GameView = { ...withEvents, events: [] };
              const ctx = ctxOf(player.id, level, state);
              expect(policy.decide(bare, ctx)).toEqual(policy.decide(withEvents, ctx));
              compared += 1;
            }
          }
          expect(compared).toBeGreaterThan(100);
        },
        GAME_TIMEOUT,
      );

      it(
        `ignores prior-turn event history across all states (${level})`,
        () => {
          const policy = createBotPolicy(level);
          let compared = 0;
          for (const state of states) {
            for (const player of state.players) {
              const withEvents = viewFor(state, player.id);
              const start = currentTurnStartIndex(withEvents.events);
              if (start < 0) continue;
              const ctx = ctxOf(player.id, level, state);
              const expected = policy.decide(withEvents, ctx);
              const trimmed: GameView = { ...withEvents, events: withEvents.events.slice(start) };
              expect(policy.decide(trimmed, ctx)).toEqual(expected);
              const ep = epView(withEvents);
              const ship = ep?.ships.find((entry) => entry.player === player.id)?.id ?? 's1';
              const harbor = ep?.harbors.find((entry) => entry.player === player.id)?.vertex ?? 0;
              const withPriorCargo: GameView = {
                ...withEvents,
                events: [
                  { seq: -4, type: 'ep.movementStarted', params: { playerId: player.id } },
                  { seq: -3, type: 'ep.loaded', params: { playerId: player.id, ship, harbor, piece: 'settler' } },
                  { seq: -2, type: 'ep.unloaded', params: { playerId: player.id, ship, harbor, piece: 'settler' } },
                  { seq: -1, type: 'ep.swapped', params: { playerId: player.id, ship, harbor } },
                  ...trimmed.events,
                ],
              };
              expect(policy.decide(withPriorCargo, ctx)).toEqual(expected);
              compared += 1;
            }
          }
          expect(compared).toBeGreaterThan(100);
        },
        GAME_TIMEOUT,
      );
    }

    it(
      'never mutates the projection it is given',
      () => {
        for (const level of ['standard', 'easy'] as const) {
          const policy = createBotPolicy(level);
          for (const state of states.slice(0, 40)) {
            for (const player of state.players) {
              const view = deepFreeze(viewFor(state, player.id));
              const ctx = deepFreeze(ctxOf(player.id, level, state));
              expect(() => policy.decide(view, ctx)).not.toThrow();
            }
          }
        }
      },
      GAME_TIMEOUT,
    );
  });
}

for (const PROFILE of PROFILES) {
  describe(`B-POLICY determinism (${PROFILE})`, () => {
    it(
      'replays a game identically',
      () => {
        const record = (): string[] => {
          const out: string[] = [];
          runBotGame({
            seats: botSeats(mixedLevels(4, 3), (level) => createBotPolicy(level)),
            seed: 3,
            profileId: PROFILE,
            kits: KITS,
            onDecision: (_, decision) => out.push(`${decision.actor}:${JSON.stringify(decision.command)}`),
          });
          return out;
        };
        const first = record();
        expect(first.length).toBeGreaterThan(0);
        expect(record()).toEqual(first);
      },
      GAME_TIMEOUT,
    );
  });
}

describe('B-FAIR turn.started boundary for E&P cargo guard', () => {
  it('ignores prior-turn ep.loaded before turn.started but enforces same-turn ep.loaded after turn.started', () => {
    const { state, me } = toAction('ep-fish-2025', 3, 1);
    state.players.find((entry) => entry.id === me)!.resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
    const slot = slotOf(state);
    slot.gold[me] = 0;
    slot.fog = [];
    const harbor = slot.harbors.find((entry) => entry.player === me)!;
    harbor.cargo = [];
    const ship = slot.ships.find((entry) => entry.player === me)!;
    const topo = getTopology(state.board.layout.topologyId);
    const edge = topo.vertices[harbor.vertex]!.edges.find((e) =>
      topo.edges[e]!.vertices.some((v) => topo.vertices[v]!.hexes.some((h) => state.board.layout.terrain[h] === 'sea')),
    )!;
    ship.edge = edge;
    ship.cargo = ['settler'];
    for (let v = 0; v < topo.vertices.length && epView(viewFor(state, me))!.players[me]!.supply.settlements > 0; v++) {
      if (!state.board.buildings[v]) state.board.buildings[v] = { player: me, city: false };
    }
    const fishHex = topo.edges[edge]!.vertices.flatMap((v) => topo.vertices[v]!.hexes).find((h) => state.board.layout.terrain[h] === 'sea')!;
    slot.sites = [{ hex: fishHex, kind: 'shoal', fish: true } as never];

    const baseView = viewFor(state, me);
    const policy = createBotPolicy('standard');
    const ctx = ctxOf(me, 'standard', state);
    const loadedEvent = { seq: state.seq, type: 'ep.loaded', params: { playerId: me, ship: ship.id, harbor: harbor.vertex, piece: 'settler' } };
    const turnStartedEvent = { seq: state.seq + 1, type: 'turn.started', params: { playerId: me } };

    // 放在 turn.started 之前的舊回合裝載事件不得影響本回合進入 Movement。
    expect(policy.decide({ ...baseView, events: [loadedEvent, turnStartedEvent] }, ctx)).toEqual({ type: 'ep.startMovement' });
    // 同一筆事件放在 turn.started 之後則阻擋同艙卸貨，Action 因無工作直接結束回合。
    expect(policy.decide({ ...baseView, events: [turnStartedEvent, loadedEvent] }, ctx)).toEqual({ type: 'turn.end' });
  });
});
