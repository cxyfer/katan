// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_ERROR_CODES, createPlayerStats } from '@katan/rules';
import type { GameEvent } from '@katan/protocol';
import { OMNISCIENT, rngFromInt, seatViewer, seedFromString } from '@platform/game-sdk';
import { interpolate, type Locale, type SendResult, type TableSeat } from '@platform/ui-kit';
import { resolvePortalTarget } from '@katan/web/hosted';
import katanEntry, { katanClient } from '../src/client.tsx';
import { KATAN_MESSAGES } from '../src/messages.ts';
import { GAME_ID, RULESET_BASE, katanModule, type KatanHostedState } from '../src/module.ts';

// jsdom 缺少 matchMedia / ResizeObserver / scrollTo；比照 @katan/web 測試環境提供最小實作，
// 並強制 ?renderer=svg 避免載入無 WebGL 的 3D Canvas。
if (typeof globalThis.matchMedia !== 'function') {
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof globalThis.matchMedia;
}

if (typeof globalThis.ResizeObserver !== 'function') {
  globalThis.ResizeObserver = class {
    observe() { /* no-op */ }
    unobserve() { /* no-op */ }
    disconnect() { /* no-op */ }
  } as unknown as typeof globalThis.ResizeObserver;
}

if (typeof globalThis.scrollTo !== 'function') {
  globalThis.scrollTo = (() => undefined) as unknown as typeof globalThis.scrollTo;
}

function makeTranslator(locale: Locale) {
  const dict = KATAN_MESSAGES[locale];
  return (key: string, params?: Record<string, string | number>) =>
    interpolate(dict[key] ?? key, params);
}

function placeholderSet(text: string): string[] {
  const matches = text.match(/\{(\w+)\}/g) ?? [];
  return [...new Set(matches)].sort();
}

function makeSeats(count: number): TableSeat[] {
  return Array.from({ length: count }, (_, seat) => ({
    seat,
    name: `Player ${seat + 1}`,
    userId: seat === 0 ? 'u0' : null,
    bot: seat === 0 ? null : 'normal',
    connected: true,
    autopilot: false,
    left: false,
  }));
}

beforeEach(() => {
  history.replaceState(null, '', '/?renderer=svg');
});

afterEach(() => {
  cleanup();
});

describe('KATAN_MESSAGES & client metadata contract', () => {
  it('enforces game-platform i18n prefix, zh-TW/en key parity, and placeholder parity', () => {
    const zhKeys = Object.keys(KATAN_MESSAGES['zh-TW']).sort();
    const enKeys = Object.keys(KATAN_MESSAGES.en).sort();

    expect(zhKeys).toEqual(enKeys);
    for (const key of zhKeys) {
      expect(key.startsWith(`${GAME_ID}.`)).toBe(true);
      expect(KATAN_MESSAGES['zh-TW'][key]?.trim().length).toBeGreaterThan(0);
      expect(KATAN_MESSAGES.en[key]?.trim().length).toBeGreaterThan(0);
      expect(placeholderSet(KATAN_MESSAGES['zh-TW'][key]!)).toEqual(
        placeholderSet(KATAN_MESSAGES.en[key]!),
      );
    }

    for (const code of COMMAND_ERROR_CODES) {
      expect(KATAN_MESSAGES['zh-TW'][`katan.err.${code}`]).toBeDefined();
      expect(KATAN_MESSAGES.en[`katan.err.${code}`]).toBeDefined();
    }
    expect(KATAN_MESSAGES['zh-TW']['katan.err.bad-command']).toBeDefined();
    expect(KATAN_MESSAGES['zh-TW']['katan.err.illegal']).toBeDefined();
  });

  it('aligns quickPhrases, playerFields, statKeys, optionFields, and rulesets with translations', () => {
    expect(katanEntry.client).toBe(katanClient);
    expect(katanEntry.rules).toEqual([katanModule]);
    expect(katanClient.quickPhrases).toEqual(katanModule.quickPhrases);

    for (const locale of ['zh-TW', 'en'] as const) {
      const msgs = KATAN_MESSAGES[locale];
      expect(msgs[katanClient.nameKey]).toBeDefined();
      if (katanClient.taglineKey) expect(msgs[katanClient.taglineKey]).toBeDefined();

      for (const phrase of katanClient.quickPhrases ?? []) {
        expect(msgs[`katan.phrase.${phrase}`]).toBeDefined();
      }
      for (const field of katanModule.playerFields ?? []) {
        expect(msgs[field.labelKey]).toBeDefined();
        if (field.hintKey) expect(msgs[field.hintKey]).toBeDefined();
        for (const opt of field.options ?? []) {
          expect(msgs[`katan.field.${field.key}.${opt}`]).toBeDefined();
        }
      }
      for (const stat of katanModule.statKeys ?? []) {
        expect(msgs[stat.labelKey]).toBeDefined();
      }
      for (const optField of katanClient.optionFields ?? []) {
        expect(msgs[optField.labelKey]).toBeDefined();
        if (optField.type === 'select') {
          for (const opt of optField.options) {
            expect(msgs[opt.labelKey]).toBeDefined();
          }
        }
      }
      for (const rs of katanModule.rulesets) {
        expect(msgs[rs.nameKey]).toBeDefined();
        if (rs.groupKey) expect(msgs[rs.groupKey]).toBeDefined();
      }
    }
  });
});

describe('katanClient hosted UI components', () => {
  it('renders KatanTable inside .katan-table-root without standalone shell chrome', async () => {
    const seats = makeSeats(3);
    const state = katanModule.setup(
      RULESET_BASE,
      { setupMode: 'variable', orderMode: 'join' },
      3,
      seedFromString('client-render-test'),
    );
    const view = katanModule.view(state, { kind: 'seat', seat: 0 });
    const pending = katanModule.pending(state);
    const events: GameEvent[] = [...view.initialEvents];

    render(
      <div className="match">
        <div className="match__table">
          <katanClient.Table
            view={view}
            viewer={{ kind: 'seat', seat: 0 }}
            legal={[]}
            pending={pending}
            deadlines={{ 0: 0, 1: 0, 2: 0 }}
            banks={{ 0: 300_000, 1: 300_000, 2: 300_000 }}
            timeBankMs={300_000}
            events={events}
            eventSeq={1}
            queued={null}
            seats={seats}
            locale="zh-TW"
            t={makeTranslator('zh-TW')}
            serverNow={() => 0}
            send={async () => ({ ok: true })}
            mode="live"
          />
        </div>
      </div>,
    );

    const root = screen.getByTestId('katan-table-root');
    expect(root.classList.contains('katan-table-root')).toBe(true);
    expect(await screen.findByTestId('board-svg')).toBeTruthy();
    expect(screen.getByTestId('players-panel')).toBeTruthy();
    expect(screen.getByTestId('action-rail')).toBeTruthy();
    expect(screen.getByTestId('hand-panel')).toBeTruthy();

    // 平台託管模式不得渲染獨立版房間外殼與對話框
    expect(screen.queryByTestId('status-strip')).toBeNull();
    expect(screen.queryByTestId('leave-game')).toBeNull();
    expect(screen.queryByTestId('active-elsewhere')).toBeNull();
    expect(screen.queryByTestId('suspend-panel')).toBeNull();
    expect(screen.queryByTestId('abandon-panel')).toBeNull();

    // 託管工具列應省略聊天室分頁，改提供音效與全螢幕按鈕
    expect(screen.queryByTestId('tool-tab-chat')).toBeNull();
    expect(screen.getByTestId('tool-tab-sound')).toBeTruthy();
    expect(screen.getByTestId('toggle-fullscreen')).toBeTruthy();

    fireEvent.click(screen.getByTestId('tool-tab-sound'));
    expect(screen.getByTestId('tool-panel-sound').hidden).toBe(false);
    expect(screen.getByTestId('sound-mute')).toBeTruthy();

    // Portal helper 在託管環境應透過 contextRoot 或祖先 .katan-table-root 定位，不應靠全域 querySelector
    expect(resolvePortalTarget(root)).toBe(root);
    expect(resolvePortalTarget(null, root)).toBe(root);
    expect(resolvePortalTarget(null)).toBe(document.body);
  });

  it('falls back to document.body in standalone mode (no .katan-table-root)', () => {
    render(<div data-testid="standalone-anchor" />);
    const anchor = screen.getByTestId('standalone-anchor');
    expect(resolvePortalTarget(anchor)).toBe(document.body);
  });

  it('updates board and event log when stepping backwards in replay mode', async () => {
    const seats = makeSeats(3);
    const state0 = katanModule.setup(
      RULESET_BASE,
      { setupMode: 'fixed', orderMode: 'join' },
      3,
      seedFromString('replay-back-test'),
    );
    const rng = rngFromInt(7);
    const p0 = katanModule.pending(state0)[0]!;
    const cmd1 = katanModule.sampleCommand!(katanModule.view(state0, seatViewer(p0.seat)), p0.seat, rng)!;
    expect(cmd1.type).toBe('setup.placeBuilding');
    const vertex = cmd1.type === 'setup.placeBuilding' ? cmd1.vertex : -1;
    const res1 = katanModule.apply(state0, p0.seat, cmd1);
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;
    const state1 = res1.state;

    const p1 = katanModule.pending(state1)[0]!;
    const cmd2 = katanModule.sampleCommand!(katanModule.view(state1, seatViewer(p1.seat)), p1.seat, rng)!;
    expect(cmd2.type).toBe('setup.placeRoad');
    const edge = cmd2.type === 'setup.placeRoad' ? cmd2.edge : -1;
    const res2 = katanModule.apply(state1, p1.seat, cmd2);
    expect(res2.ok).toBe(true);
    if (!res2.ok) return;
    const state2 = res2.state;

    const view0 = katanModule.view(state0, OMNISCIENT);
    const view1 = katanModule.view(state1, OMNISCIENT);
    const view2 = katanModule.view(state2, OMNISCIENT);
    const events1 = res1.events.map((e) => katanModule.redact(e, OMNISCIENT)).filter((e): e is GameEvent => e !== null);
    const events2 = [...events1, ...res2.events.map((e) => katanModule.redact(e, OMNISCIENT)).filter((e): e is GameEvent => e !== null)];

    const t = makeTranslator('zh-TW');
    const baseProps = {
      viewer: OMNISCIENT,
      legal: [],
      deadlines: { 0: 0, 1: 0, 2: 0 },
      banks: { 0: 300_000, 1: 300_000, 2: 300_000 },
      timeBankMs: 300_000,
      queued: null,
      seats,
      locale: 'zh-TW' as const,
      t,
      serverNow: () => 0,
      send: async () => ({ ok: false as const, messageKey: 'replay.readonly' }),
      mode: 'replay' as const,
    };

    const { rerender } = render(
      <katanClient.Table
        {...baseProps}
        view={view2}
        pending={katanModule.pending(state2)}
        events={events2}
        eventSeq={3}
      />,
    );

    expect(await screen.findByTestId('board-svg')).toBeTruthy();
    expect(screen.getByTestId(`building-${vertex}`)).toBeTruthy();
    expect(screen.getByTestId(`road-${edge}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId('tool-tab-log'));
    expect(screen.getByTestId('event-list').querySelectorAll('li')).toHaveLength(3);

    // 往回跳一步（seq 3 -> 2）：道路必須消失，村落保留，日誌縮為 2 筆
    rerender(
      <katanClient.Table
        {...baseProps}
        view={view1}
        pending={katanModule.pending(state1)}
        events={events1}
        eventSeq={4}
      />,
    );
    expect(screen.getByTestId(`building-${vertex}`)).toBeTruthy();
    expect(screen.queryByTestId(`road-${edge}`)).toBeNull();
    expect(screen.getByTestId('event-list').querySelectorAll('li')).toHaveLength(2);

    // 再往回跳到開局（seq 2 -> 1）：村落與道路皆必須消失，日誌縮為 1 筆
    rerender(
      <katanClient.Table
        {...baseProps}
        view={view0}
        pending={katanModule.pending(state0)}
        events={[]}
        eventSeq={5}
      />,
    );
    expect(screen.queryByTestId(`building-${vertex}`)).toBeNull();
    expect(screen.queryByTestId(`road-${edge}`)).toBeNull();
    expect(screen.getByTestId('event-list').querySelectorAll('li')).toHaveLength(1);
  });

  it('renders RulesHelp, ResultsSummary, summary, and formatStat cleanly', () => {
    const t = makeTranslator('en');
    const state = katanModule.setup(
      RULESET_BASE,
      { setupMode: 'variable', orderMode: 'join' },
      3,
      seedFromString('summary-test'),
    );
    const baseView = katanModule.view(state, { kind: 'seat', seat: 0 });
    const viewWithStats = {
      ...baseView,
      stats: {
        complete: true,
        turns: 1,
        dice: Array.from({ length: 13 }, () => 0),
        timeline: [[2, 2, 2], [10, 7, 6]],
        players: {
          p0: createPlayerStats(),
          p1: createPlayerStats(),
          p2: createPlayerStats(),
        },
      },
    };
    const summary = katanClient.summary!(baseView, t);
    expect(summary.title).toBe('Base Game (3–4 Players)');
    expect(summary.detail).toContain('10 VP');
    expect(katanClient.formatStat?.('victoryPoints', 10, 'en')).toBe('10');

    const ResultsSummary = katanClient.ResultsSummary!;
    const { container } = render(
      <>
        <katanClient.RulesHelp locale="en" t={t} />
        <ResultsSummary
          outcome={{
            seats: [
              { seat: 0, result: 'win', team: 'p0' },
              { seat: 1, result: 'loss', team: 'p1' },
              { seat: 2, result: 'loss', team: 'p2' },
            ],
            summaryKey: 'katan.outcome.victory',
            stats: {
              0: { victoryPoints: 10, longestRoad: 6, knightsPlayed: 2 },
              1: { victoryPoints: 7, longestRoad: 4, knightsPlayed: 1 },
              2: { victoryPoints: 6, longestRoad: 3, knightsPlayed: 0 },
            },
          }}
          seats={[
            { seat: 0, name: 'Alice', userId: 'u0', bot: null },
            { seat: 1, name: 'Bob', userId: null, bot: 'normal' },
            { seat: 2, name: 'Carol', userId: null, bot: 'hard' },
          ]}
          view={viewWithStats}
          locale="en"
          t={t}
        />
      </>,
    );

    const rulesHelp = screen.getByTestId('katan-rules-help');
    expect(rulesHelp.classList.contains('katan-table-root')).toBe(true);
    expect(rulesHelp.classList.contains('katan-rules-help')).toBe(true);
    const results = screen.getByTestId('katan-results-summary');
    expect(results.classList.contains('katan-table-root')).toBe(true);
    expect(results.classList.contains('katan-table-root--summary')).toBe(true);
    expect(results.textContent).toContain('Alice wins (10 VP)');
    expect(container.querySelector('[data-testid="game-stats"]')).toBeTruthy();
  });

  it('guards double-clicks, locks unknown on timeout until seq advances, and maps errors without error.unknown wrapping', async () => {
    const seats = makeSeats(3);
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('cmd-guard-test'));
    const rng = rngFromInt(12);
    for (let i = 0; i < 12; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, cmd);
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }

    const view = katanModule.view(state, seatViewer(0));
    const pending = katanModule.pending(state);
    let resolveDeferred!: (res: SendResult) => void;
    const send = vi.fn(
      () =>
        new Promise<SendResult>((resolve) => {
          resolveDeferred = resolve;
        }),
    );

    const baseProps = {
      viewer: { kind: 'seat', seat: 0 } as const,
      legal: [],
      pending,
      deadlines: {},
      banks: { 0: 300_000, 1: 300_000, 2: 300_000 },
      timeBankMs: 300_000,
      events: [...view.initialEvents],
      eventSeq: 1,
      queued: null,
      seats,
      locale: 'en' as const,
      t: makeTranslator('en'),
      serverNow: () => 0,
      send,
      mode: 'live' as const,
    };

    const { rerender } = render(<katanClient.Table {...baseProps} view={view} />);
    const rollBtn = await screen.findByTestId('prompt-roll');

    // 連續點擊兩次只能送出一次請求
    fireEvent.click(rollBtn);
    fireEvent.click(rollBtn);
    expect(send).toHaveBeenCalledTimes(1);

    // platform.err.timeout 進入 unknown（禁止盲目重送），渲染 command-resolve
    await act(async () => {
      resolveDeferred({ ok: false, messageKey: 'platform.err.timeout' });
    });
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('unknown');
    expect(screen.getByTestId('command-resolve')).toBeTruthy();

    fireEvent.click(screen.getByTestId('prompt-roll'));
    expect(send).toHaveBeenCalledTimes(1);

    // view.seq 前進後自動解除 unknown 鎖定
    rerender(<katanClient.Table {...baseProps} view={{ ...view, seq: view.seq + 1 }} eventSeq={2} />);
    expect(screen.queryByTestId('command-resolve')).toBeNull();

    // 各類決定性拒絕皆直接對映 Katan 錯誤碼，不應被 error.unknown 雙重包裝
    for (const messageKey of ['platform.err.not-pending', 'katan.err.bad-command'] as const) {
      send.mockImplementationOnce(async () => ({ ok: false, messageKey }));
      await act(async () => {
        fireEvent.click(screen.getByTestId('prompt-roll'));
      });
      const status = screen.getByTestId('command-status');
      expect(status.getAttribute('data-status')).toBe('rejected');
      expect(status.textContent).not.toContain('unrecognised error');
      expect(status.textContent).not.toContain('無法辨識的錯誤');
    }

    // stale-version 進入 stale 並可透過 refreshSnapshot 轉為可重試狀態
    send.mockImplementationOnce(async () => ({ ok: false, messageKey: 'platform.err.stale-version' }));
    await act(async () => {
      fireEvent.click(screen.getByTestId('prompt-roll'));
    });
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('stale');
    expect(screen.getByTestId('command-status').textContent).not.toContain('unrecognised error');
    fireEvent.click(screen.getByTestId('command-refresh'));
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('rejected');
  });

  it('renders TimerRing HUD only when live deadlines exist', async () => {
    const seats = makeSeats(3);
    const state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('timer-hud'));
    const view = katanModule.view(state, seatViewer(0));
    const common = {
      view,
      viewer: { kind: 'seat', seat: 0 } as const,
      legal: [],
      pending: katanModule.pending(state),
      banks: { 0: 120_000, 1: 120_000, 2: 120_000 },
      timeBankMs: 120_000,
      events: [...view.initialEvents],
      eventSeq: 1,
      queued: null,
      seats,
      locale: 'en' as const,
      t: makeTranslator('en'),
      serverNow: () => 10_000,
      send: async () => ({ ok: true as const }),
    };

    const { rerender } = render(<katanClient.Table {...common} deadlines={{ 0: 35_000 }} mode="live" />);
    const timerHud = await screen.findByTestId('hosted-turn-timer');
    expect(within(timerHud).getByRole('timer')).toBeTruthy();
    expect(timerHud.textContent).toContain('Player 1');

    // 無截止時間（不計時）與重播模式都不渲染計時器
    rerender(<katanClient.Table {...common} deadlines={{}} mode="live" />);
    expect(screen.queryByTestId('hosted-turn-timer')).toBeNull();

    rerender(<katanClient.Table {...common} deadlines={{ 0: 35_000 }} mode="replay" />);
    expect(screen.queryByTestId('hosted-turn-timer')).toBeNull();
  });

  it('isolates Dialog portals per KatanHostedTable instance via PortalTargetContext', async () => {
    const seats = makeSeats(3);
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('multi-portal'));
    const rng = rngFromInt(42);
    for (let i = 0; i < 12; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, cmd);
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }
    const forced: KatanHostedState = structuredClone(state);
    forced.game.turn.phase = 'action';
    forced.game.turn.dice = [3, 5];
    forced.game.players[0]!.resources.lumber += 2;
    forced.game.players[1]!.resources.ore += 2;
    const offered = katanModule.apply(forced, 0, { type: 'trade.offer', to: 'all', give: { lumber: 1 }, want: { ore: 1 } });
    if (!offered.ok) throw new Error(offered.code);
    const offerId = offered.state.game.offers[0]!.id;
    const consented = katanModule.apply(offered.state, 1, { type: 'trade.respond', offerId, response: 'consented' });
    if (!consented.ok) throw new Error(consented.code);

    const view = katanModule.view(consented.state, seatViewer(0));
    const props = {
      view,
      viewer: { kind: 'seat', seat: 0 } as const,
      legal: [],
      pending: katanModule.pending(consented.state),
      deadlines: {},
      banks: { 0: 300_000, 1: 300_000, 2: 300_000 },
      timeBankMs: 300_000,
      events: [...view.initialEvents],
      eventSeq: 1,
      queued: null,
      seats,
      locale: 'en' as const,
      t: makeTranslator('en'),
      serverNow: () => 0,
      send: async () => ({ ok: true as const }),
      mode: 'live' as const,
    };

    render(
      <div data-testid="two-tables">
        <katanClient.Table {...props} />
        <katanClient.Table {...props} />
      </div>,
    );

    const roots = screen.getAllByTestId('katan-table-root');
    expect(roots).toHaveLength(2);
    const table1 = roots[0]!;
    const table2 = roots[1]!;

    fireEvent.click(within(table2).getByTestId('tool-tab-trade'));
    fireEvent.click(within(table2).getByTestId(`settle-${offerId}`));

    const dialog = within(table2).getByTestId('settle-dialog');
    expect(table2.contains(dialog)).toBe(true);
    expect(table1.contains(dialog)).toBe(false);
    expect(document.activeElement).toBe(dialog);
  });

  it('disables exchange and trade submission controls in seat-perspective replay mode', async () => {
    const seats = makeSeats(3);
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('replay-readonly'));
    const rng = rngFromInt(31);
    for (let i = 0; i < 12; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, cmd);
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }
    const forced: KatanHostedState = structuredClone(state);
    forced.game.turn.phase = 'action';
    forced.game.turn.dice = [2, 6];
    forced.game.players[0]!.resources.lumber = 4;

    const view = katanModule.view(forced, seatViewer(0));
    render(
      <katanClient.Table
        view={view}
        viewer={{ kind: 'seat', seat: 0 }}
        legal={[]}
        pending={katanModule.pending(forced)}
        deadlines={{}}
        banks={{ 0: 300_000, 1: 300_000, 2: 300_000 }}
        timeBankMs={300_000}
        events={[...view.initialEvents]}
        eventSeq={1}
        queued={null}
        seats={seats}
        locale="en"
        t={makeTranslator('en')}
        serverNow={() => 0}
        send={async () => ({ ok: false, messageKey: 'replay.readonly' })}
        mode="replay"
      />,
    );

    fireEvent.click(screen.getByTestId('tool-tab-exchange'));
    expect((screen.getByTestId('bank-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('bank-hold')).toBeTruthy();

    fireEvent.click(screen.getByTestId('tool-tab-trade'));
    expect((screen.getByTestId('create-offer') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('trade-hold')).toBeTruthy();
  });
});
