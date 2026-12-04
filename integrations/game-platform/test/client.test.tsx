// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_ERROR_CODES, createPlayerStats } from '@katan/rules';
import type { GameEvent } from '@katan/protocol';
import { OMNISCIENT, rngFromInt, seatViewer, seedFromString } from '@platform/game-sdk';
import { interpolate, type Locale, type SendResult, type TableSeat } from '@platform/ui-kit';
import { resolvePortalTarget } from '@katan/web/hosted';
import katanEntry, { getAudioEngine, katanClient } from '../src/client.tsx';
import { KATAN_MESSAGES } from '../src/messages.ts';
import { GAME_ID, RULESET_BASE, katanModule, type KatanCommand, type KatanHostedState, type KatanHostedView } from '../src/module.ts';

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

  it('guards double-clicks, resolves lost ACKs via recentAccepted, and maps errors without error.unknown wrapping', async () => {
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
      (_cmd: KatanCommand) =>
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

    // (a) 連續點擊兩次只能送出一次，且若含相符 opId 的新 view 先於 timeout 抵達，直接收斂為 accepted
    fireEvent.click(rollBtn);
    fireEvent.click(rollBtn);
    expect(send).toHaveBeenCalledTimes(1);
    const opA = (send.mock.calls.at(-1)![0] as { opId?: string }).opId!;
    expect(typeof opA).toBe('string');

    const viewMineApplied = {
      ...view,
      seq: view.seq + 1,
      recentAccepted: [{ opId: opA, actorSeat: 0, baseSeq: view.seq, seq: view.seq + 1 }],
    };
    rerender(<katanClient.Table {...baseProps} view={viewMineApplied} eventSeq={2} />);
    await act(async () => {
      resolveDeferred({ ok: false, messageKey: 'platform.err.timeout' });
    });
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('accepted');
    expect(screen.queryByTestId('command-resolve')).toBeNull();
    expect(screen.queryByTestId('command-retry')).toBeNull();

    // (b) 先收到 timeout 進入 unknown（鎖定重複送出），隨後收到含相符 opId 的 view 自動轉為 accepted
    fireEvent.click(screen.getByTestId('prompt-roll'));
    await act(async () => {
      resolveDeferred({ ok: false, messageKey: 'platform.err.timeout' });
    });
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('unknown');
    expect(screen.getByTestId('command-resolve')).toBeTruthy();

    fireEvent.click(screen.getByTestId('prompt-roll'));
    expect(send).toHaveBeenCalledTimes(2);
    const opB = (send.mock.calls.at(-1)![0] as { opId?: string }).opId!;

    const viewMineLater = {
      ...viewMineApplied,
      seq: viewMineApplied.seq + 1,
      recentAccepted: [{ opId: opB, actorSeat: 0, baseSeq: viewMineApplied.seq, seq: viewMineApplied.seq + 1 }],
    };
    rerender(<katanClient.Table {...baseProps} view={viewMineLater} eventSeq={3} />);
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('accepted');
    expect(screen.queryByTestId('command-resolve')).toBeNull();
    expect(screen.queryByTestId('command-retry')).toBeNull();

    // (c) 先收到 timeout 進入 unknown，即使同一座位以不同 opId、或 opId 碰撞但不同座位／不同 baseSeq 推進，皆須判定為 stale
    fireEvent.click(screen.getByTestId('prompt-roll'));
    const opC = (send.mock.calls.at(-1)![0] as { opId?: string }).opId!;
    await act(async () => {
      resolveDeferred({ ok: false, messageKey: 'platform.err.timeout' });
    });
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('unknown');

    const viewOtherAdvanced = {
      ...viewMineLater,
      seq: viewMineLater.seq + 1,
      recentAccepted: [
        { opId: 'other-tab-or-timeout-op', actorSeat: 0, baseSeq: viewMineLater.seq, seq: viewMineLater.seq + 1 },
        // 模擬無 randomUUID 時假設 opId 碰撞但 actorSeat 或 baseSeq 不同，同樣不得誤認成 accepted
        { opId: opC, actorSeat: 1, baseSeq: viewMineLater.seq, seq: viewMineLater.seq + 1 },
        { opId: opC, actorSeat: 0, baseSeq: viewMineLater.seq + 1, seq: viewMineLater.seq + 2 },
      ],
    };
    rerender(<katanClient.Table {...baseProps} view={viewOtherAdvanced} eventSeq={4} />);
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('stale');
    expect(screen.queryByTestId('command-retry')).toBeNull();
    fireEvent.click(screen.getByTestId('command-refresh'));
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('rejected');
    expect(screen.getByTestId('command-retry')).toBeTruthy();

    // (d) 各類決定性拒絕皆直接對映 Katan 錯誤碼，不應被 error.unknown 雙重包裝
    for (const messageKey of ['platform.err.not-pending', 'katan.err.bad-command', 'katan.err.E_ALREADY_RESPONDED'] as const) {
      send.mockImplementationOnce(async () => ({ ok: false, messageKey }));
      await act(async () => {
        fireEvent.click(screen.getByTestId('prompt-roll'));
      });
      const status = screen.getByTestId('command-status');
      expect(status.getAttribute('data-status')).toBe('rejected');
      expect(status.textContent).not.toContain('unrecognised error');
      expect(status.textContent).not.toContain('無法辨識的錯誤');
    }

    // stale-version 進入 stale 並可透過 refreshSnapshot（seq 前進後）轉為可重試狀態
    send.mockImplementationOnce(async () => ({ ok: false, messageKey: 'platform.err.stale-version' }));
    await act(async () => {
      fireEvent.click(screen.getByTestId('prompt-roll'));
    });
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('stale');
    expect(screen.getByTestId('command-status').textContent).not.toContain('unrecognised error');
    const viewStaleRefresh = { ...viewOtherAdvanced, seq: viewOtherAdvanced.seq + 1 };
    rerender(<katanClient.Table {...baseProps} view={viewStaleRefresh} eventSeq={5} />);
    fireEvent.click(screen.getByTestId('command-refresh'));
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('rejected');

    // (e) recentAccepted 超過 64 筆溢位時保守留在 unknown（不得誤轉可重試 rejected），點擊 Resolve 清空解鎖
    fireEvent.click(screen.getByTestId('prompt-roll'));
    await act(async () => {
      resolveDeferred({ ok: false, messageKey: 'platform.err.timeout' });
    });
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('unknown');
    const overflowRecent = Array.from({ length: 64 }, (_, i) => ({
      opId: `overflow-${i}`,
      actorSeat: 1,
      baseSeq: viewStaleRefresh.seq + 2 + i,
      seq: viewStaleRefresh.seq + 3 + i,
    }));
    const viewOverflow = {
      ...viewStaleRefresh,
      seq: viewStaleRefresh.seq + 66,
      recentAccepted: overflowRecent,
    };
    rerender(<katanClient.Table {...baseProps} view={viewOverflow} eventSeq={6} />);
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('unknown');
    expect(screen.queryByTestId('command-retry')).toBeNull();
    fireEvent.click(screen.getByTestId('command-resolve'));
    expect(screen.queryByTestId('command-status')).toBeNull();

    // (f) 不計時局無新 view 抵達時點擊 Resolve 直接清除 unknown 並解除送出鎖定
    fireEvent.click(screen.getByTestId('prompt-roll'));
    await act(async () => {
      resolveDeferred({ ok: false, messageKey: 'platform.err.network' });
    });
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('unknown');
    fireEvent.click(screen.getByTestId('command-resolve'));
    expect(screen.queryByTestId('command-status')).toBeNull();
    const callsBeforeUnlock = send.mock.calls.length;
    fireEvent.click(screen.getByTestId('prompt-roll'));
    expect(send).toHaveBeenCalledTimes(callsBeforeUnlock + 1);
    await act(async () => {
      resolveDeferred({ ok: true });
    });
  });

  it('renders TimerRing HUD inside game-stage and counts down live into timeBank', async () => {
    vi.useFakeTimers();
    try {
      let nowMs = 10_000;
      const seats = makeSeats(3);
      const state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('timer-hud'));
      const view = katanModule.view(state, seatViewer(0));
      const common = {
        view,
        viewer: { kind: 'seat', seat: 0 } as const,
        legal: [],
        pending: katanModule.pending(state),
        banks: { 0: 10_000, 1: 10_000, 2: 10_000 },
        timeBankMs: 10_000,
        events: [...view.initialEvents],
        eventSeq: 1,
        queued: null,
        seats,
        locale: 'en' as const,
        t: makeTranslator('en'),
        serverNow: () => nowMs,
        send: async () => ({ ok: true as const }),
      };

      const { rerender } = render(<katanClient.Table {...common} deadlines={{ 0: 12_000 }} mode="live" />);
      const stage = screen.getByTestId('game-stage');
      const timerHud = screen.getByTestId('hosted-turn-timer');
      expect(stage.contains(timerHud)).toBe(true);
      const timer = within(timerHud).getByRole('timer');
      expect(timer.getAttribute('aria-label')).toContain('2s');
      expect(timerHud.textContent).toContain('Player 1');

      // 推進時間超過 deadline (12_000) 進入時間銀行，驗證秒數持續遞減
      await act(async () => {
        nowMs = 13_000;
        vi.advanceTimersByTime(1000);
      });
      expect(within(screen.getByTestId('hosted-turn-timer')).getByRole('timer').getAttribute('aria-label')).toContain('9s');

      await act(async () => {
        nowMs = 15_000;
        vi.advanceTimersByTime(2000);
      });
      expect(within(screen.getByTestId('hosted-turn-timer')).getByRole('timer').getAttribute('aria-label')).toContain('7s');

      // 同回合 deadline 下若伺服器扣完 timeBank 下推新 bank，不得重複扣除已超時的秒數（290s 而非 280s）
      nowMs = 30_000;
      rerender(<katanClient.Table {...common} deadlines={{ 0: 32_000 }} banks={{ 0: 300_000, 1: 300_000, 2: 300_000 }} timeBankMs={300_000} mode="live" />);
      await act(async () => {
        nowMs = 42_000;
        vi.advanceTimersByTime(12_000);
      });
      rerender(<katanClient.Table {...common} deadlines={{ 0: 32_000 }} banks={{ 0: 290_000, 1: 300_000, 2: 300_000 }} timeBankMs={300_000} mode="live" />);
      expect(within(screen.getByTestId('hosted-turn-timer')).getByRole('timer').getAttribute('aria-label')).toContain('290s');
      await act(async () => {
        nowMs = 43_000;
        vi.advanceTimersByTime(1000);
      });
      expect(within(screen.getByTestId('hosted-turn-timer')).getByRole('timer').getAttribute('aria-label')).toContain('289s');

      // 已超時後才首次進桌（serverNow = deadline + 10s）時，應直接自 deadline 起扣除 10s（顯示 290s 而非 300s）
      nowMs = 60_000;
      rerender(<katanClient.Table {...common} deadlines={{ 0: 50_000 }} banks={{ 0: 300_000, 1: 300_000, 2: 300_000 }} timeBankMs={300_000} mode="live" />);
      expect(within(screen.getByTestId('hosted-turn-timer')).getByRole('timer').getAttribute('aria-label')).toContain('290s');

      // 無截止時間（不計時）與重播模式都不渲染計時器
      rerender(<katanClient.Table {...common} deadlines={{}} mode="live" />);
      expect(screen.queryByTestId('hosted-turn-timer')).toBeNull();

      rerender(<katanClient.Table {...common} deadlines={{ 0: 35_000 }} mode="replay" />);
      expect(screen.queryByTestId('hosted-turn-timer')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('isolates Dialog portals, Escape handling, and fullscreenElement per KatanHostedTable instance', async () => {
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
      <>
        <div data-testid="foreign-fullscreen" />
        <div data-testid="two-tables">
          <katanClient.Table {...props} />
          <katanClient.Table {...props} />
        </div>
      </>,
    );

    const roots = screen.getAllByTestId('katan-table-root');
    expect(roots).toHaveLength(2);
    const table1 = roots[0]!;
    const table2 = roots[1]!;

    // 他處的 fullscreenElement 不得劫持本桌的 portal 目標
    const foreign = screen.getByTestId('foreign-fullscreen');
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => foreign });
    try {
      expect(resolvePortalTarget(table1, table1)).toBe(table1);
      expect(resolvePortalTarget(table2, table2)).toBe(table2);
    } finally {
      delete (document as { fullscreenElement?: Element | null }).fullscreenElement;
    }

    // 同時於兩桌開啟對話框，在第二桌按 Escape 只應關閉第二桌，第一桌保持開啟
    fireEvent.click(within(table1).getByTestId('tool-tab-trade'));
    fireEvent.click(within(table1).getByTestId(`settle-${offerId}`));
    const dialog1 = within(table1).getByTestId('settle-dialog');

    fireEvent.click(within(table2).getByTestId('tool-tab-trade'));
    fireEvent.click(within(table2).getByTestId(`settle-${offerId}`));
    const dialog2 = within(table2).getByTestId('settle-dialog');

    expect(table1.contains(dialog1)).toBe(true);
    expect(table2.contains(dialog2)).toBe(true);
    expect(table1.contains(dialog2)).toBe(false);
    expect(document.activeElement).toBe(dialog2);

    fireEvent.keyDown(dialog2, { key: 'Escape' });
    expect(within(table2).queryByTestId('settle-dialog')).toBeNull();
    expect(within(table1).getByTestId('settle-dialog')).toBe(dialog1);

    // 外層祖先進入全螢幕（fs.contains(table1)）時，對話框仍留於 .katan-table-root 內且可用 Escape 關閉
    const outerWrapper = screen.getByTestId('two-tables');
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => outerWrapper });
    try {
      expect(resolvePortalTarget(table1, table1)).toBe(table1);
      fireEvent.click(within(table2).getByTestId(`settle-${offerId}`));
      const ancestorFsDialog = within(table2).getByTestId('settle-dialog');
      expect(table2.contains(ancestorFsDialog)).toBe(true);
      expect(ancestorFsDialog.parentElement?.parentElement).toBe(table2);
      fireEvent.keyDown(ancestorFsDialog, { key: 'Escape' });
      expect(within(table2).queryByTestId('settle-dialog')).toBeNull();
    } finally {
      delete (document as { fullscreenElement?: Element | null }).fullscreenElement;
    }
  });

  it('lets active turn player consent and settle a non-active counteroffer in hosted UI', async () => {
    const seats = makeSeats(3);
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('counter-settle-ui'));
    const rng = rngFromInt(21);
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

    // 非主動方 p1 對主動方 p0 送出反提案
    const counter = katanModule.apply(forced, 1, {
      type: 'trade.offer',
      to: 'p0',
      give: { ore: 1 },
      want: { lumber: 1 },
    });
    if (!counter.ok) throw new Error(counter.code);
    const offerId = counter.state.game.offers[0]!.id;

    let currentState = counter.state;
    const send = vi.fn(async (cmd: Parameters<typeof katanModule.apply>[2]): Promise<SendResult> => {
      const res = katanModule.apply(currentState, 0, cmd);
      if (!res.ok) return { ok: false, messageKey: `katan.err.${res.code}` };
      currentState = res.state;
      return { ok: true };
    });

    const view1 = katanModule.view(currentState, seatViewer(0));
    const { rerender } = render(
      <katanClient.Table
        view={view1}
        viewer={{ kind: 'seat', seat: 0 }}
        legal={[]}
        pending={katanModule.pending(currentState)}
        deadlines={{}}
        banks={{ 0: 300_000, 1: 300_000, 2: 300_000 }}
        timeBankMs={300_000}
        events={[...view1.initialEvents]}
        eventSeq={1}
        queued={null}
        seats={seats}
        locale="en"
        t={makeTranslator('en')}
        serverNow={() => 0}
        send={send}
        mode="live"
      />,
    );

    fireEvent.click(screen.getByTestId('tool-tab-trade'));
    expect(screen.queryByTestId(`settle-${offerId}`)).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByTestId(`consent-${offerId}`));
    });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'trade.respond', offerId, response: 'consented', opId: expect.any(String) }));

    const view2 = katanModule.view(currentState, seatViewer(0));
    rerender(
      <katanClient.Table
        view={view2}
        viewer={{ kind: 'seat', seat: 0 }}
        legal={[]}
        pending={katanModule.pending(currentState)}
        deadlines={{}}
        banks={{ 0: 300_000, 1: 300_000, 2: 300_000 }}
        timeBankMs={300_000}
        events={[...view2.initialEvents]}
        eventSeq={2}
        queued={null}
        seats={seats}
        locale="en"
        t={makeTranslator('en')}
        serverNow={() => 0}
        send={send}
        mode="live"
      />,
    );

    // 開啟結算確認框後，若對方突然 revise 變更條款，確認框必須自動關閉並提示
    fireEvent.click(screen.getByTestId(`settle-${offerId}`));
    expect(screen.getByTestId('settle-dialog-terms').textContent).toBe('1×Lumber → 1×Ore');
    const revised = katanModule.apply(currentState, 1, {
      type: 'trade.revise',
      offerId,
      give: { ore: 1 },
      want: { lumber: 2 },
    });
    if (!revised.ok) throw new Error(revised.code);
    const viewRevised = katanModule.view(revised.state, seatViewer(0));
    rerender(
      <katanClient.Table
        view={viewRevised}
        viewer={{ kind: 'seat', seat: 0 }}
        legal={[]}
        pending={katanModule.pending(revised.state)}
        deadlines={{}}
        banks={{ 0: 300_000, 1: 300_000, 2: 300_000 }}
        timeBankMs={300_000}
        events={[...viewRevised.initialEvents]}
        eventSeq={3}
        queued={null}
        seats={seats}
        locale="en"
        t={makeTranslator('en')}
        serverNow={() => 0}
        send={send}
        mode="live"
      />,
    );
    expect(screen.queryByTestId('settle-dialog')).toBeNull();
    expect(screen.getByTestId(`trade-hint-${offerId}`)).toBeTruthy();

    // 重新 consent 新版並完成結算
    currentState = revised.state;
    await act(async () => {
      fireEvent.click(screen.getByTestId(`consent-${offerId}`));
    });
    const viewReconsented = katanModule.view(currentState, seatViewer(0));
    rerender(
      <katanClient.Table
        view={viewReconsented}
        viewer={{ kind: 'seat', seat: 0 }}
        legal={[]}
        pending={katanModule.pending(currentState)}
        deadlines={{}}
        banks={{ 0: 300_000, 1: 300_000, 2: 300_000 }}
        timeBankMs={300_000}
        events={[...viewReconsented.initialEvents]}
        eventSeq={4}
        queued={null}
        seats={seats}
        locale="en"
        t={makeTranslator('en')}
        serverNow={() => 0}
        send={send}
        mode="live"
      />,
    );
    fireEvent.click(screen.getByTestId(`settle-${offerId}`));
    expect(screen.getByTestId('settle-dialog-terms').textContent).toBe('2×Lumber → 1×Ore');
    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-settle'));
    });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'trade.settle', offerId, opId: expect.any(String) }));
  });

  it('disables exchange and trade submission controls and hides OfferRow actions in seat-perspective replay mode', async () => {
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
    forced.game.players[1]!.resources.ore = 2;

    const myOffer = katanModule.apply(forced, 0, { type: 'trade.offer', to: 'all', give: { lumber: 1 }, want: { ore: 1 } });
    if (!myOffer.ok) throw new Error(myOffer.code);
    const counterOffer = katanModule.apply(myOffer.state, 1, { type: 'trade.offer', to: 'p0', give: { ore: 1 }, want: { lumber: 1 } });
    if (!counterOffer.ok) throw new Error(counterOffer.code);

    const myOfferId = myOffer.state.game.offers[0]!.id;
    const counterOfferId = counterOffer.state.game.offers[1]!.id;

    const view = katanModule.view(counterOffer.state, seatViewer(0));
    render(
      <katanClient.Table
        view={view}
        viewer={{ kind: 'seat', seat: 0 }}
        legal={[]}
        pending={katanModule.pending(counterOffer.state)}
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
    expect(screen.queryByTestId(`revise-${myOfferId}`)).toBeNull();
    expect(screen.queryByTestId(`withdraw-${myOfferId}`)).toBeNull();
    expect(screen.queryByTestId(`decline-${counterOfferId}`)).toBeNull();
    expect(screen.queryByTestId(`interested-${counterOfferId}`)).toBeNull();
    expect(screen.queryByTestId(`consent-${counterOfferId}`)).toBeNull();
    expect(screen.queryByTestId(`settle-${counterOfferId}`)).toBeNull();
  });

  it('prevents tight auto-decline retry loop on platform.err.stale-version until view.seq advances', async () => {
    const seats = makeSeats(3);
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('auto-decline-stale'));
    const rng = rngFromInt(37);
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
    forced.game.players[0]!.resources.lumber = 2;
    forced.game.players[1]!.resources.ore = 0;

    const offered = katanModule.apply(forced, 0, {
      type: 'trade.offer',
      to: 'all',
      give: { lumber: 1 },
      want: { ore: 1 },
    });
    if (!offered.ok) throw new Error(offered.code);
    const offerId = offered.state.game.offers[0]!.id;

    let attempts = 0;
    const send = vi.fn(async (): Promise<SendResult> => {
      attempts += 1;
      if (attempts === 1) return { ok: false, messageKey: 'platform.err.stale-version' };
      return { ok: true };
    });

    const view1 = katanModule.view(offered.state, seatViewer(1));
    const common = {
      viewer: { kind: 'seat', seat: 1 } as const,
      legal: [],
      pending: katanModule.pending(offered.state),
      deadlines: {},
      banks: { 0: 300_000, 1: 300_000, 2: 300_000 },
      timeBankMs: 300_000,
      events: [...view1.initialEvents],
      queued: null,
      seats,
      locale: 'en' as const,
      t: makeTranslator('en'),
      serverNow: () => 0,
      send,
      mode: 'live' as const,
    };

    const { rerender } = render(<katanClient.Table {...common} view={view1} eventSeq={1} />);
    fireEvent.click(screen.getByTestId('tool-tab-trade'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('trade-auto-decline'));
    });

    // stale-version 回傳後，seq 未前進前必須停止在同一版重送
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'trade.respond', offerId, response: 'declined' }));

    // 投影 seq 前進後才允許重試一次並成功
    const view2 = { ...view1, seq: view1.seq + 1 };
    await act(async () => {
      rerender(<katanClient.Table {...common} view={view2} eventSeq={2} />);
    });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('stops background music only when the last live KatanHostedTable unmounts (and survives StrictMode)', () => {
    const seats = makeSeats(3);
    const state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('audio-unmount'));
    const view = katanModule.view(state, seatViewer(0));
    const common = {
      view,
      viewer: { kind: 'seat', seat: 0 } as const,
      legal: [],
      pending: katanModule.pending(state),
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

    const engine = getAudioEngine();
    const setSceneSpy = vi.spyOn(engine, 'setScene');

    try {
      // 1. 單桌卸載時須呼叫 setScene(null)
      const single = render(<katanClient.Table {...common} />);
      expect(setSceneSpy).toHaveBeenLastCalledWith('island');
      setSceneSpy.mockClear();
      single.unmount();
      expect(setSceneSpy).toHaveBeenCalledWith(null);

      // 2. 雙桌並存時僅卸載第一桌不得關音樂，卸載最後一桌才呼叫 setScene(null)
      setSceneSpy.mockClear();
      const t1 = render(<katanClient.Table {...common} />);
      const t2 = render(<katanClient.Table {...common} />);
      setSceneSpy.mockClear();
      t1.unmount();
      expect(setSceneSpy).not.toHaveBeenCalledWith(null);
      t2.unmount();
      expect(setSceneSpy).toHaveBeenCalledWith(null);

      // 3. Live 與 Replay 雙桌並存時，Replay 桌掛載與卸載皆不得停掉 Live 桌的背景音樂
      setSceneSpy.mockClear();
      const liveTable = render(<katanClient.Table {...common} mode="live" />);
      const replayTable = render(<katanClient.Table {...common} mode="replay" />);
      expect(setSceneSpy).toHaveBeenLastCalledWith('island');
      setSceneSpy.mockClear();
      replayTable.unmount();
      expect(setSceneSpy).not.toHaveBeenCalledWith(null);
      liveTable.unmount();
      expect(setSceneSpy).toHaveBeenCalledWith(null);

      // 4. StrictMode 重複掛載後仍維持島嶼場景，卸載才停音樂
      setSceneSpy.mockClear();
      const strict = render(
        <StrictMode>
          <katanClient.Table {...common} />
        </StrictMode>,
      );
      expect(setSceneSpy).toHaveBeenLastCalledWith('island');
      setSceneSpy.mockClear();
      strict.unmount();
      expect(setSceneSpy).toHaveBeenCalledWith(null);
    } finally {
      setSceneSpy.mockRestore();
    }
  });

  it('pins original offerRevision on stale consent/settle retries and rejects with E_OFFER_CHANGED after revise', async () => {
    const seats = makeSeats(3);
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('retry-offer-revision'));
    const rng = rngFromInt(43);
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
    forced.game.players[0]!.resources.lumber = 4;
    forced.game.players[1]!.resources.ore = 4;

    const offered = katanModule.apply(forced, 1, {
      type: 'trade.offer',
      to: 'p0',
      give: { ore: 1 },
      want: { lumber: 1 },
    });
    if (!offered.ok) throw new Error(offered.code);
    const offerId = offered.state.game.offers[0]!.id;

    // 模擬首次點擊 consent 時在途被對手 revise 升版至 revision 2
    const revised = katanModule.apply(offered.state, 1, {
      type: 'trade.revise',
      offerId,
      give: { ore: 1 },
      want: { lumber: 3 },
    });
    if (!revised.ok) throw new Error(revised.code);

    let currentState = offered.state;
    let forceStaleOnce = true;
    const send = vi.fn(async (cmd: KatanCommand): Promise<SendResult> => {
      if (forceStaleOnce) {
        forceStaleOnce = false;
        currentState = revised.state;
        return { ok: false, messageKey: 'platform.err.stale-version' };
      }
      const res = katanModule.apply(currentState, 0, cmd);
      if (!res.ok) return { ok: false, messageKey: `katan.err.${res.code}` };
      currentState = res.state;
      return { ok: true };
    });

    const view1 = katanModule.view(offered.state, seatViewer(0));
    const common = {
      viewer: { kind: 'seat', seat: 0 } as const,
      legal: [],
      deadlines: {},
      banks: { 0: 300_000, 1: 300_000, 2: 300_000 },
      timeBankMs: 300_000,
      queued: null,
      seats,
      locale: 'en' as const,
      t: makeTranslator('en'),
      serverNow: () => 0,
      send,
      mode: 'live' as const,
    };

    const { rerender } = render(
      <katanClient.Table {...common} view={view1} pending={katanModule.pending(offered.state)} events={[...view1.initialEvents]} eventSeq={1} />,
    );
    fireEvent.click(screen.getByTestId('tool-tab-trade'));
    await act(async () => {
      fireEvent.click(screen.getByTestId(`consent-${offerId}`));
    });
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'trade.respond', offerId, response: 'consented', offerRevision: 1 }),
    );
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('stale');

    // 投影更新帶來改版後（revision 2）的提案，refresh 后按 retry 仍必須帶著原本的 offerRevision: 1 並遭 E_OFFER_CHANGED 拒絕
    const viewRevised = katanModule.view(revised.state, seatViewer(0));
    rerender(
      <katanClient.Table {...common} view={viewRevised} pending={katanModule.pending(revised.state)} events={[...viewRevised.initialEvents]} eventSeq={2} />,
    );
    fireEvent.click(screen.getByTestId('command-refresh'));
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('rejected');

    await act(async () => {
      fireEvent.click(screen.getByTestId('command-retry'));
    });
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'trade.respond', offerId, response: 'consented', offerRevision: 1 }),
    );
    const status = screen.getByTestId('command-status');
    expect(status.getAttribute('data-status')).toBe('rejected');
    expect(status.textContent).toContain('revised or is no longer open');
    expect(status.textContent).not.toContain('unrecognised error');
  });

  it('synchronizes audio mute and volume preferences across coexisting live and replay tables', async () => {
    const seats = makeSeats(3);
    const state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('audio-pref-sync'));
    const view = katanModule.view(state, seatViewer(0));
    const common = {
      view,
      viewer: { kind: 'seat', seat: 0 } as const,
      legal: [],
      pending: katanModule.pending(state),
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
    };

    const engine = getAudioEngine();
    const prefSpy = vi.spyOn(engine, 'setPreferences');
    const storageSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });

    try {
      const { rerender } = render(
        <div data-testid="table-live">
          <katanClient.Table {...common} mode="live" />
        </div>,
      );

      const live = screen.getByTestId('table-live');
      fireEvent.click(within(live).getByTestId('tool-tab-sound'));
      const liveMusic = within(live).getByTestId('sound-music') as HTMLInputElement;
      fireEvent.change(liveMusic, { target: { value: '20' } });
      fireEvent.click(within(live).getByTestId('sound-mute'));
      expect(prefSpy).toHaveBeenLastCalledWith(expect.objectContaining({ muted: true, music: 20 }));

      // 即便 localStorage 寫入失敗，後掛載的 replay 桌仍應繼承目前引擎偏好，不可用舊值蓋回 muted: false
      const callCountBeforeMount = prefSpy.mock.calls.length;
      rerender(
        <>
          <div data-testid="table-live">
            <katanClient.Table {...common} mode="live" />
          </div>
          <div data-testid="table-replay">
            <katanClient.Table {...common} mode="replay" />
          </div>
        </>,
      );

      const replay = screen.getByTestId('table-replay');
      expect(prefSpy.mock.calls.length).toBe(callCountBeforeMount);
      fireEvent.click(within(replay).getByTestId('tool-tab-sound'));
      expect((within(replay).getByTestId('sound-mute') as HTMLInputElement).checked).toBe(true);
      expect((within(replay).getByTestId('sound-music') as HTMLInputElement).value).toBe('20');

      const replayEffects = within(replay).getByTestId('sound-effects') as HTMLInputElement;
      fireEvent.change(replayEffects, { target: { value: '0' } });

      // replay 桌於靜音狀態將效果音量調至 0 時不可用舊的 muted: false / music 蓋回 live 桌設定
      expect(prefSpy).toHaveBeenLastCalledWith(expect.objectContaining({ muted: true, effects: 0, music: 20 }));
      expect((within(live).getByTestId('sound-mute') as HTMLInputElement).checked).toBe(true);

      // 即使先前先卸載所有桌再開啟新 replay 桌，共用引擎保留的 ENGINE_PREFS 仍不可被失敗寫入前的舊 storage 覆蓋
      const callCountBeforeReopen = prefSpy.mock.calls.length;
      rerender(<div data-testid="empty-host" />);
      rerender(
        <div data-testid="table-replay-reopened">
          <katanClient.Table {...common} mode="replay" />
        </div>,
      );
      const reopened = screen.getByTestId('table-replay-reopened');
      expect(prefSpy.mock.calls.length).toBe(callCountBeforeReopen);
      fireEvent.click(within(reopened).getByTestId('tool-tab-sound'));
      expect((within(reopened).getByTestId('sound-mute') as HTMLInputElement).checked).toBe(true);
      expect((within(reopened).getByTestId('sound-music') as HTMLInputElement).value).toBe('20');
    } finally {
      storageSpy.mockRestore();
      prefSpy.mockRestore();
    }
  });

  it('reveals hidden scores and active player hand in omniscient replay while keeping controls read-only', async () => {
    const seats = makeSeats(3);
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('omniscient-replay'));
    const rng = rngFromInt(64);
    for (let i = 0; i < 12; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, cmd);
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }

    const withSecret: KatanHostedState = structuredClone(state);
    withSecret.game.players[0]!.resources.ore = 2;
    withSecret.game.players[1]!.devCards.push('victoryPoint');
    withSecret.game.turn.phase = 'action';
    withSecret.game.turn.dice = [2, 6];

    const omniView = katanModule.view(withSecret, OMNISCIENT);
    render(
      <katanClient.Table
        view={omniView}
        viewer={OMNISCIENT}
        legal={[]}
        pending={katanModule.pending(withSecret)}
        deadlines={{}}
        banks={{ 0: 300_000, 1: 300_000, 2: 300_000 }}
        timeBankMs={300_000}
        events={omniView.events}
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

    expect(await screen.findByTestId('board-svg')).toBeTruthy();
    // 主動玩家手牌面板與隱藏勝利點皆應正確呈現，且全知重播不將回合玩家標成 (You) 或「Your total」
    expect(screen.getByTestId('hand-panel')).toBeTruthy();
    expect(screen.getByTestId('resource-ore').querySelector('.resource-tally__count')?.textContent).toBe('2');
    expect(screen.getByTestId('resource-card-ore-0')).toBeTruthy();
    expect(screen.getByTestId('resource-card-ore-1')).toBeTruthy();
    expect(screen.getByTestId('players-panel').textContent).not.toContain('(You)');
    expect(screen.getByTestId('players-hidden-vp-0')).toBeTruthy();
    expect(screen.getByTestId('players-hidden-vp-1').getAttribute('title')).toContain('Hidden victory-point cards');
    expect(screen.getByTestId('seat-0').querySelector('.seat__score')?.getAttribute('title')).toBe('Total score');
    expect(screen.getByTestId('seat-1').querySelector('.seat__score')?.getAttribute('title')).toBe('Total score');
    expect(screen.getByTestId('seat-1').querySelector('.seat__score')?.textContent).toContain('3');

    fireEvent.click(screen.getByTestId('tool-tab-trade'));
    expect((screen.getByTestId('create-offer') as HTMLButtonElement).disabled).toBe(true);
  });

  it('scopes GameTools Escape handling to the focused table when two tables have tool panels open', async () => {
    const seats = makeSeats(3);
    const state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('tool-escape-scope'));
    const view = katanModule.view(state, seatViewer(0));
    const common = {
      view,
      viewer: { kind: 'seat', seat: 0 } as const,
      legal: [],
      pending: katanModule.pending(state),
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
      <>
        <div data-testid="tools-table-1">
          <katanClient.Table {...common} />
        </div>
        <div data-testid="tools-table-2">
          <katanClient.Table {...common} />
        </div>
      </>,
    );

    const t1 = screen.getByTestId('tools-table-1');
    const t2 = screen.getByTestId('tools-table-2');
    fireEvent.click(within(t1).getByTestId('tool-tab-log'));
    fireEvent.click(within(t2).getByTestId('tool-tab-log'));
    expect(within(t1).getByTestId('tool-panel-log').hidden).toBe(false);
    expect(within(t2).getByTestId('tool-panel-log').hidden).toBe(false);

    fireEvent.keyDown(within(t2).getByTestId('event-list'), { key: 'Escape' });
    expect(within(t2).getByTestId('tool-panel-log').hidden).toBe(true);
    expect(within(t2).getByTestId('tool-tab-log').getAttribute('aria-expanded')).toBe('false');
    expect(within(t1).getByTestId('tool-panel-log').hidden).toBe(false);
    expect(within(t1).getByTestId('tool-tab-log').getAttribute('aria-expanded')).toBe('true');

    // 點擊 t1 非可聚焦區域使 document.activeElement 退回 body 後再按 Escape，仍只關閉最近操作的 t1
    fireEvent.pointerDown(within(t1).getByTestId('event-list'));
    (document.activeElement as HTMLElement | null)?.blur?.();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(within(t1).getByTestId('tool-panel-log').hidden).toBe(true);
  });

  it('clears unknown command state on matchTag change and ignores late send resolution from the previous match', async () => {
    const seats = makeSeats(3);
    let state = katanModule.setup(RULESET_BASE, { setupMode: 'fixed', orderMode: 'join' }, 3, seedFromString('match-epoch-switch'));
    const rng = rngFromInt(71);
    for (let i = 0; i < 12; i++) {
      const p = katanModule.pending(state)[0]!;
      const cmd = katanModule.sampleCommand!(katanModule.view(state, seatViewer(p.seat)), p.seat, rng)!;
      const r = katanModule.apply(state, p.seat, cmd);
      if (!r.ok) throw new Error(r.code);
      state = r.state;
    }
    const viewA: KatanHostedView = { ...katanModule.view(state, seatViewer(0)), matchTag: 'match-a', seq: 25 };
    const viewB: KatanHostedView = { ...katanModule.view(state, seatViewer(0)), matchTag: 'match-b', seq: 1 };
    const viewC: KatanHostedView = { ...katanModule.view(state, seatViewer(0)), matchTag: 'match-c', seq: 1 };

    let resolvePending!: (result: SendResult) => void;
    let rejectPending!: (err: unknown) => void;
    const send = vi.fn(() => new Promise<SendResult>((res, rej) => {
      resolvePending = res;
      rejectPending = rej;
    }));

    const baseProps = {
      viewer: { kind: 'seat', seat: 0 } as const,
      legal: [],
      pending: katanModule.pending(state),
      deadlines: {},
      banks: { 0: 300_000, 1: 300_000, 2: 300_000 },
      timeBankMs: 300_000,
      eventSeq: 1,
      queued: null,
      seats,
      locale: 'en' as const,
      t: makeTranslator('en'),
      serverNow: () => 0,
      send,
      mode: 'live' as const,
    };

    const { rerender } = render(
      <katanClient.Table {...baseProps} view={viewA} events={[...viewA.initialEvents]} />,
    );

    // 1. 對局 A 送出指令逾時進入 unknown 狀態
    fireEvent.click(screen.getByTestId('prompt-roll'));
    await act(async () => {
      resolvePending({ ok: false, messageKey: 'platform.err.timeout' });
    });
    expect(screen.getByTestId('command-status').getAttribute('data-status')).toBe('unknown');

    // 2. 切換到 seq 更小的對局 B：必須立刻清除 unknown 狀態且解除送出鎖定
    rerender(<katanClient.Table {...baseProps} view={viewB} events={[...viewB.initialEvents]} eventSeq={2} />);
    expect(screen.queryByTestId('command-status')).toBeNull();

    // 3. 在對局 B 送出一筆尚未完成的指令，途中切換到對局 C，隨後讓對局 B 的舊請求逾時/失敗返回
    fireEvent.click(screen.getByTestId('prompt-roll'));
    rerender(<katanClient.Table {...baseProps} view={viewC} events={[...viewC.initialEvents]} eventSeq={3} />);
    await act(async () => {
      resolvePending({ ok: false, messageKey: 'platform.err.timeout' });
    });
    expect(screen.queryByTestId('command-status')).toBeNull();

    // 對局 C 自己送出的請求也必須正常運作，且即使前筆改以 reject 遲到也不得干擾
    fireEvent.click(screen.getByTestId('prompt-roll'));
    const callsOnC = send.mock.calls.length;
    expect(callsOnC).toBe(3);
    rerender(
      <katanClient.Table
        {...baseProps}
        view={{ ...viewC, matchTag: 'match-d' }}
        events={[...viewC.initialEvents]}
        eventSeq={4}
      />,
    );
    await act(async () => {
      rejectPending(new Error('late network drop'));
    });
    expect(screen.queryByTestId('command-status')).toBeNull();
  });
});
