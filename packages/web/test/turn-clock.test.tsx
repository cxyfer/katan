import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionRail } from '../src/components/ActionRail.tsx';
import { PlayersPanel } from '../src/components/PlayersPanel.tsx';
import { StatusStrip, turnClockBoundaryKey } from '../src/components/StatusStrip.tsx';
import { LocaleProvider } from '../src/i18n/context.tsx';
import { initialTableState, type TableState } from '../src/state/table.ts';
import type { TableController } from '../src/state/useTable.ts';
import { makeHints, makeIdentity, makePolicy, makeRoom, makeSnapshot, makeView } from '../src/test/fixtures.ts';

function makeClockState(overrides: {
  locale?: 'en' | 'zh-Hant';
  turnClockSeconds?: number;
  roomStatus?: 'lobby' | 'playing' | 'suspended' | 'completed' | 'abandoned';
  view?: ReturnType<typeof makeView>;
  withRoom?: boolean;
} = {}): TableState {
  const locale = overrides.locale ?? 'en';
  const state = initialTableState(locale);
  state.session = makeIdentity({ id: 'p1', locale });
  state.game = makeSnapshot(overrides.view ?? makeView());
  if (overrides.withRoom !== false) {
    state.room = makeRoom({
      id: state.game.roomId,
      status: overrides.roomStatus ?? 'playing',
      gameId: state.game.gameId,
      policy: makePolicy({ turnClockSeconds: overrides.turnClockSeconds ?? 10 }),
    });
  }
  return state;
}

function renderClock(state: TableState, submitCommand = vi.fn(async () => {})) {
  const controller = {
    state,
    dispatch: vi.fn(),
    actions: {
      setLocale: vi.fn(),
      submitCommand,
      selectTarget: vi.fn(),
      clearCommand: vi.fn(),
    },
  } as unknown as TableController;
  return {
    controller,
    submitCommand,
    ...render(
      <LocaleProvider locale={state.locale}>
        <StatusStrip controller={controller} />
        <PlayersPanel controller={controller} />
        <ActionRail controller={controller} />
      </LocaleProvider>,
    ),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('advisory turn clock', () => {
  it('stays hidden when turnClockSeconds is 0, room is absent, suspended, or game is terminal', () => {
    const disabled = makeClockState({ turnClockSeconds: 0 });
    const noRoom = makeClockState({ withRoom: false });
    const suspended = makeClockState({ roomStatus: 'suspended' });
    const completed = makeClockState({ roomStatus: 'completed' });
    const abandoned = makeClockState({ roomStatus: 'abandoned' });
    const terminalView = makeClockState({
      view: makeView({ result: { playerId: 'p1', reason: 'victory', score: 10 } }),
    });
    const gameOverPhase = makeClockState({
      view: makeView({ phase: 'gameOver' }),
    });

    for (const state of [disabled, noRoom, suspended, completed, abandoned, terminalView, gameOverPhase]) {
      expect(turnClockBoundaryKey(state)).toBeNull();
      const { unmount } = renderClock(state);
      expect(screen.queryByTestId('turn-clock')).toBeNull();
      expect(screen.queryByTestId('players-turn-clock')).toBeNull();
      unmount();
    }
  });

  it.each([
    { locale: 'en' as const, left: '0:07 left', overdue: 'Overdue +0:02', ariaOverdue: 'Advisory turn clock overdue by 0:02', announcement: 'Advisory turn clock is overdue.' },
    { locale: 'zh-Hant' as const, left: '剩 0:07', overdue: '已逾時 +0:02', ariaOverdue: '建議回合計時已逾時 0:02', announcement: '建議回合計時已逾時。' },
  ])('counts down live and transitions to an accessible overdue badge in $locale without blocking actions', async ({ locale, left, overdue, ariaOverdue, announcement }) => {
    vi.useFakeTimers();
    const state = makeClockState({ locale, turnClockSeconds: 10 });
    const { submitCommand } = renderClock(state);

    const statusClock = screen.getByTestId('turn-clock');
    const playersClock = screen.getByTestId('players-turn-clock');
    expect(statusClock.getAttribute('data-overdue')).toBe('false');
    expect(playersClock.getAttribute('data-overdue')).toBe('false');
    expect(statusClock.textContent).toContain('0:10');

    act(() => vi.advanceTimersByTime(3000));
    expect(statusClock.textContent).toContain(left);
    expect(playersClock.textContent).toContain('0:07');

    // 剛好到達 10 秒（elapsed === turnClockSeconds）尚未逾時。
    act(() => vi.advanceTimersByTime(7000));
    expect(statusClock.getAttribute('data-overdue')).toBe('false');
    expect(statusClock.textContent).toContain('0:00');

    // 超過 turnClockSeconds（elapsed > 10）後進入逾時警戒：需含文字、警告圖示與無障礙宣告。
    act(() => vi.advanceTimersByTime(2000));
    expect(statusClock.getAttribute('data-overdue')).toBe('true');
    expect(playersClock.getAttribute('data-overdue')).toBe('true');
    expect(statusClock.textContent).toContain(overdue);
    expect(statusClock.getAttribute('aria-label')).toBe(ariaOverdue);
    expect(within(statusClock).getByRole('status').textContent).toBe(announcement);
    expect(statusClock.querySelector('svg')).toBeTruthy();

    // 展開玩家欄時亦顯示完整逾時文字，非僅依賴顏色區分。
    fireEvent.click(screen.getByTestId('players-toggle'));
    expect(playersClock.textContent).toContain(overdue);

    // 建議計時永不自動送出指令，也不阻擋玩家繼續操作。
    expect(submitCommand).not.toHaveBeenCalled();
    const endTurn = screen.getByTestId('action-endTurn') as HTMLButtonElement;
    expect(endTurn.disabled).toBe(false);
    fireEvent.click(endTurn);
    expect(submitCommand).toHaveBeenCalledTimes(1);
  });

  it('resets on turn/action boundary and pending responder changes, not on mid-turn non-boundary updates', () => {
    vi.useFakeTimers();
    const initialView = makeView({ hints: makeHints({ canEndTurn: true }) });
    const state = makeClockState({ turnClockSeconds: 15, view: initialView });
    const { controller, rerender } = renderClock(state);

    const renderUpdated = (nextState: TableState) => {
      controller.state = nextState;
      rerender(
        <LocaleProvider locale={nextState.locale}>
          <StatusStrip controller={controller} />
          <PlayersPanel controller={controller} />
        </LocaleProvider>,
      );
    };

    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByTestId('turn-clock').textContent).toContain('0:10');

    // 同回合內的普通狀態更新（例如 seq 增加、出現交易提案）不應重置計時。
    const sameTurnView = makeView({
      offers: [
        {
          id: 'o1',
          revision: 1,
          from: 'p1',
          to: 'all',
          give: { lumber: 1 },
          want: { ore: 1 },
          windowId: 1,
          status: 'open',
          responses: {},
          agreedWith: null,
          createdSeq: 12,
        },
      ],
    });
    sameTurnView.seq = 13;
    renderUpdated(makeClockState({ turnClockSeconds: 15, view: sameTurnView }));
    expect(screen.getByTestId('turn-clock').textContent).toContain('0:10');

    // 待辦回應人變動（例如多人棄牌 -> 剩餘一人棄牌）應重新起算。
    const discardTwo = makeView({ pending: { kind: 'discard', required: { p1: 4, p2: 4 }, waitingFor: ['p1', 'p2'] } });
    renderUpdated(makeClockState({ turnClockSeconds: 15, view: discardTwo }));
    expect(screen.getByTestId('turn-clock').textContent).toContain('0:15');

    act(() => vi.advanceTimersByTime(4000));
    expect(screen.getByTestId('turn-clock').textContent).toContain('0:11');

    const discardOne = makeView({ pending: { kind: 'discard', required: { p1: 4, p2: 4 }, waitingFor: ['p2'] } });
    renderUpdated(makeClockState({ turnClockSeconds: 15, view: discardOne }));
    expect(screen.getByTestId('turn-clock').textContent).toContain('0:15');

    // 輪替至下一位玩家時重新起算。
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.getByTestId('turn-clock').textContent).toContain('0:09');
    const nextTurn = makeView({ turnPlayerId: 'p2' });
    nextTurn.windowId = 2;
    renderUpdated(makeClockState({ turnClockSeconds: 15, view: nextTurn }));
    expect(screen.getByTestId('turn-clock').textContent).toContain('0:15');

    // 暫停後恢復不得計入暫停期間經過的時間。
    act(() => vi.advanceTimersByTime(4000));
    expect(screen.getByTestId('turn-clock').textContent).toContain('0:11');
    renderUpdated(makeClockState({ turnClockSeconds: 15, roomStatus: 'suspended', view: nextTurn }));
    expect(screen.queryByTestId('turn-clock')).toBeNull();
    act(() => vi.advanceTimersByTime(20000));
    renderUpdated(makeClockState({ turnClockSeconds: 15, roomStatus: 'playing', view: nextTurn }));
    expect(screen.getByTestId('turn-clock').textContent).toContain('0:15');
  });
});
