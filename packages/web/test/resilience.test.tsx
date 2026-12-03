import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ClientMessage, ServerMessage } from '@katan/protocol';
import type { SocketLike } from '../src/api/socket.ts';
import { App } from '../src/App.tsx';
import { memoryStorage } from '../src/state/session.ts';
import { activeTurnKey, initialTableState, tableReducer } from '../src/state/table.ts';
import type { GameView } from '@katan/rules';
import { createFakeApi, type FakeApi } from '../src/test/fake-api.ts';
import { makeIdentity, makeRoom, makeSnapshot, makeView } from '../src/test/fixtures.ts';

function renderApp(api: FakeApi) {
  return render(
    <App services={{ api, storage: memoryStorage(), languages: ['en'], connectSocket: false }} />,
  );
}

async function openGame(api: FakeApi): Promise<void> {
  renderApp(api);
  fireEvent.click(await screen.findByTestId('resume-g1'));
  await screen.findByTestId('board-svg');
}

describe('persistence UX', () => {
  it('reports a pending save, then a failed save, and never claims success', async () => {
    const api = createFakeApi({
      snapshot: makeSnapshot(makeView()),
      saveResult: {
        ok: true,
        data: {
          requestId: 'r',
          gameId: 'g1',
          revision: 12,
          savedAt: '2026-01-02T00:00:00.000Z',
          outcome: 'failed',
          error: { messageId: 'error.E_NETWORK' },
        },
      },
    });
    await openGame(api);

    fireEvent.click(screen.getByTestId('leave-game'));
    fireEvent.click(screen.getByTestId('leave-keep'));
    await waitFor(() =>
      expect(screen.getByTestId('save-state').getAttribute('data-state')).toBe('failed'),
    );
    expect(screen.getByTestId('leave-save-failed')).toBeTruthy();
    expect(api.callsOf('saveGame')).toHaveLength(1);
    // Still on the game screen: a failed save must not look like a success.
    expect(screen.getByTestId('board-svg')).toBeTruthy();
  });

  it('returns to the resume list only after an acknowledged save', async () => {
    const api = createFakeApi({ snapshot: makeSnapshot(makeView()) });
    await openGame(api);
    fireEvent.click(screen.getByTestId('leave-game'));
    fireEvent.click(screen.getByTestId('leave-keep'));
    await waitFor(() => expect(api.callsOf('saveGame')).toHaveLength(1));
    const saved = await screen.findByTestId('resume-list');
    expect(saved.textContent).toContain('Alex');
  });

  it('offers resume readiness while the table is suspended', async () => {
    const api = createFakeApi({
      room: makeRoom({ status: 'suspended', gameId: 'g1' }),
      snapshot: makeSnapshot(makeView()),
    });
    renderApp(api);
    fireEvent.change(await screen.findByTestId('join-code'), { target: { value: 'ABC123' } });
    fireEvent.click(screen.getByTestId('join-room'));
    await screen.findByTestId('board-svg');

    expect(screen.getByTestId('resume-bar')).toBeTruthy();
    fireEvent.click(screen.getByTestId('resume-ready'));
    await waitFor(() => expect(api.callsOf('resumeGame')).toHaveLength(1));
    expect(api.callsOf('resumeGame')[0]!.args[1]).toBe(true);
  });

  it('proposes a shared save/suspend without pretending it is agreed', async () => {
    const api = createFakeApi({
      room: makeRoom({ status: 'playing', gameId: 'g1' }),
      snapshot: makeSnapshot(makeView()),
    });
    renderApp(api);
    fireEvent.change(await screen.findByTestId('join-code'), { target: { value: 'ABC123' } });
    fireEvent.click(screen.getByTestId('join-room'));
    await screen.findByTestId('board-svg');
    fireEvent.click(screen.getByTestId('leave-game'));
    fireEvent.click(screen.getByTestId('leave-suspend'));
    await waitFor(() => expect(api.callsOf('suspendGame')).toHaveLength(1));
    // 只有提案：房間仍在進行中，沒有出現「已暫停」的準備繼續橫幅。
    await waitFor(() => expect(api.callsOf('getRoom').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('resume-bar')).toBeNull();
    expect(screen.getByTestId('board-svg')).toBeTruthy();
  });
});

describe('result screen', () => {
  it('announces a winner with the final score and keeps the board inspectable', async () => {
    const api = createFakeApi({
      snapshot: makeSnapshot(
        makeView({ result: { playerId: 'p1', reason: 'victory', score: 10 } }),
      ),
    });
    await openGame(api);
    expect(await screen.findByTestId('result-winner')).toBeTruthy();
    expect(screen.getByTestId('result-winner').textContent).toContain('Alex');
    expect(screen.getByTestId('result-score').textContent).toContain('10');
    expect(screen.getByTestId('board-svg')).toBeTruthy();
    expect(screen.queryByTestId('required-action-prompt')).toBeNull();
  });

  it('shows an abandoned game as having no winner', async () => {
    const api = createFakeApi({
      snapshot: makeSnapshot(makeView({ result: { playerId: null, reason: 'abandoned' } })),
    });
    await openGame(api);
    expect(await screen.findByTestId('result-no-winner')).toBeTruthy();
    expect(screen.queryByTestId('result-winner')).toBeNull();
  });

  it('explains a game the operator retention policy closed', async () => {
    const api = createFakeApi({
      snapshot: makeSnapshot(makeView({ result: { playerId: null, reason: 'expired' } })),
    });
    await openGame(api);
    const summary = await screen.findByTestId('result-no-winner');
    expect(summary).toBeTruthy();
    expect(screen.queryByTestId('result-winner')).toBeNull();
    expect(screen.getByText(/long period of inactivity/)).toBeTruthy();
  });
});

describe('state-level resilience', () => {
  it('records a recovery-blocked condition without inventing a new game', () => {
    const state = initialTableState('en', 'Alex');
    const next = tableReducer(state, {
      type: 'fatal',
      error: { messageId: 'error.E_NETWORK' },
    });
    expect(next.fatal?.messageId).toBe('error.E_NETWORK');
    expect(next.screen).toBe(state.screen);
  });

  it('keys the active turn by window and setup progress', () => {
    const stateFor = (windowId: number, setup: GameView['turn']['setup'] = null) => {
      const view = makeView({ setup });
      view.windowId = windowId;
      return tableReducer(initialTableState('en'), { type: 'snapshot', snapshot: makeSnapshot(view) });
    };
    const first = stateFor(1);
    expect(activeTurnKey(stateFor(1))).toBe(activeTurnKey(first));
    expect(activeTurnKey(stateFor(2))).not.toBe(activeTurnKey(first));

    // The real three-player setup order is 0,1,2,2,1,0; the fourth step is the
    // same seat (2) taking its reverse placement, so only the progress changes.
    const setupTurns: NonNullable<GameView['turn']['setup']>[] = [
      { seat: 0, stage: 'building', round: 1, remaining: 6 },
      { seat: 1, stage: 'building', round: 1, remaining: 5 },
      { seat: 2, stage: 'building', round: 1, remaining: 4 },
      { seat: 2, stage: 'building', round: 2, remaining: 3 },
      { seat: 1, stage: 'building', round: 2, remaining: 2 },
      { seat: 0, stage: 'building', round: 2, remaining: 1 },
    ];
    const setupKeys = setupTurns.map((setup) => activeTurnKey(stateFor(1, setup)));
    expect(new Set(setupKeys).size).toBe(setupTurns.length);
    expect(setupKeys[3]).not.toBe(setupKeys[2]);

    const play = stateFor(2);
    expect(activeTurnKey(play)).not.toBe(setupKeys[5]);
    expect(activeTurnKey(stateFor(7))).not.toBe(activeTurnKey(play));
  });

  it('gives repeated toast messages a new run id', () => {
    const first = tableReducer(initialTableState('en'), {
      type: 'toast',
      notice: { messageId: 'lobby.settingsSaved' },
    });
    const second = tableReducer(first, {
      type: 'toast',
      notice: { messageId: 'lobby.settingsSaved' },
    });
    expect(second.toastId).toBe(first.toastId + 1);
  });

  it('keeps a draft nickname across a locale change but resets nothing else', () => {
    const state = initialTableState('en', '');
    const typed = tableReducer(state, { type: 'draft-nickname', value: '小美' });
    const switched = tableReducer(typed, { type: 'locale', locale: 'zh-Hant' });
    expect(switched.draftNickname).toBe('小美');
    expect(switched.locale).toBe('zh-Hant');
  });

  it('merges streamed events in order and ignores replays', () => {
    const state = initialTableState('en', 'Alex');
    const withGame = tableReducer(state, { type: 'snapshot', snapshot: makeSnapshot(makeView()) });
    const streamed = tableReducer(withGame, {
      type: 'events',
      events: [
        { seq: 13, type: 'turn.rolled', params: { total: 7 } },
        { seq: 14, type: 'robber.moveRequired', params: {} },
      ],
    });
    expect(streamed.game?.view.events).toHaveLength(2);
    const replayed = tableReducer(streamed, {
      type: 'events',
      events: [{ seq: 13, type: 'turn.rolled', params: { total: 7 } }],
    });
    expect(replayed.game?.view.events).toHaveLength(2);
    expect(replayed.game?.revision).toBe(12);
    expect(replayed.game?.view.seq).toBe(12);
  });

  it('does not replace an authoritative projection with old revisions, sequences or generations (E04)', () => {
    const current = makeSnapshot({ ...makeView(), seq: 100 }, 3);
    let state = tableReducer(initialTableState('en'), { type: 'snapshot', snapshot: current });
    state = tableReducer(state, { type: 'game-sync', generation: 2, cause: 'reconnect' });
    for (const snapshot of [makeSnapshot({ ...makeView(), seq: 101 }, 2), makeSnapshot({ ...makeView(), seq: 99 }, 4)]) {
      expect(tableReducer(state, { type: 'snapshot', snapshot, generation: 2 })).toBe(state);
    }
    const otherGame = { ...makeSnapshot(), gameId: 'g2' };
    expect(tableReducer(state, { type: 'snapshot', snapshot: otherGame, generation: 1 })).toBe(state);
    expect(tableReducer(state, { type: 'snapshot', snapshot: otherGame, generation: 2 }).game?.gameId).toBe('g2');
  });

  it('sorts and deduplicates events without deriving revision from their seq or accepting another game', () => {
    const state = tableReducer(initialTableState('en'), { type: 'snapshot', snapshot: makeSnapshot({ ...makeView(), seq: 100 }, 3) });
    const events = [{ seq: 102, type: 'production.resolved', params: {} }, { seq: 101, type: 'turn.rolled', params: {} }, { seq: 102, type: 'production.resolved', params: {} }];
    expect(tableReducer(state, { type: 'events', events, gameId: 'other' })).toBe(state);
    const next = tableReducer(state, { type: 'events', events, gameId: 'g1', revision: 4 });
    expect(next.game?.view.events.map((event) => event.seq)).toEqual([101, 102]);
    expect(next.game?.revision).toBe(4);
    expect(next.game?.view.seq).toBe(100);
  });
});

describe('WebSocket auth gating and seat reclaim', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('makes 0 WebSocket connection attempts when getSession returns null, then connects immediately after submitNickname', async () => {
    const wsUrls: string[] = [];
    class StubWebSocket {
      onopen: (() => void) | null = null;
      onclose: ((event: { code: number; reason: string }) => void) | null = null;
      onmessage: ((event: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(url: string) {
        wsUrls.push(url);
      }
      send() {}
      close() {}
    }
    vi.stubGlobal('WebSocket', StubWebSocket);

    const api = createFakeApi({
      identity: null,
      sessionResult: { ok: true, data: { player: makeIdentity({ id: 'p1', nickname: 'Alex' }) } },
    });
    render(<App services={{ api, storage: memoryStorage(), languages: ['en'] }} />);

    // 未登入進入首頁／暱稱入口時不得嘗試開 /ws（避免觸發 401）。
    await screen.findByTestId('nickname-input');
    expect(wsUrls).toHaveLength(0);

    fireEvent.change(screen.getByTestId('nickname-input'), { target: { value: 'Alex' } });
    fireEvent.submit(screen.getByTestId('nickname-input').closest('form')!);
    await screen.findByTestId('create-room');
    await waitFor(() => expect(wsUrls).toHaveLength(1));
  });

  it('shows active-elsewhere banner with reclaim-control on superseded and clears only after fresh authoritative state', async () => {
    class FakeSocket implements SocketLike {
      sent: ClientMessage[] = [];
      #open: (() => void) | null = null;
      #message: ((data: string) => void) | null = null;
      send(data: string) {
        this.sent.push(JSON.parse(data) as ClientMessage);
      }
      close() {}
      onOpen(handler: () => void) {
        this.#open = handler;
      }
      onClose() {}
      onMessage(handler: (data: string) => void) {
        this.#message = handler;
      }
      onError() {}
      open() {
        this.#open?.();
      }
      push(message: ServerMessage) {
        this.#message?.(JSON.stringify(message));
      }
    }

    const socket = new FakeSocket();
    const api = createFakeApi({
      room: makeRoom({ status: 'playing', gameId: 'g1' }),
      snapshot: makeSnapshot(makeView()),
    });
    render(<App services={{ api, storage: memoryStorage(), languages: ['en'], socketFactory: () => socket }} />);
    act(() => socket.open());
    fireEvent.click(await screen.findByTestId('resume-g1'));
    await screen.findByTestId('board-svg');

    act(() => {
      socket.push({ type: 'superseded', payload: { roomId: 'r1' } });
    });

    const banner = await screen.findByTestId('active-elsewhere');
    expect(banner.textContent).toContain('Active in another tab');
    const reclaimBtn = screen.getByTestId('reclaim-control');
    expect(reclaimBtn.textContent).toBe('Reclaim control here');

    // 點擊取回控制權會送出 reclaim，在伺服器回傳最新權威狀態前橫幅仍維持顯示。
    fireEvent.click(reclaimBtn);
    await waitFor(() => expect(socket.sent).toContainEqual({ type: 'reclaim', payload: { roomId: 'r1' } }));
    expect(screen.getByTestId('active-elsewhere')).toBeTruthy();

    // 收到最新 room 與 snapshot 後才解除 activeElsewhere。
    act(() => {
      socket.push({ type: 'room', payload: makeRoom({ status: 'playing', gameId: 'g1' }) });
    });
    expect(screen.getByTestId('active-elsewhere')).toBeTruthy();

    act(() => {
      socket.push({ type: 'snapshot', payload: makeSnapshot(makeView()) });
    });
    await waitFor(() => expect(screen.queryByTestId('active-elsewhere')).toBeNull());
  });

  it('clears active-elsewhere when a superseded tab loses WS and automatically reconnects + resubscribes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      class ReconnectSocket implements SocketLike {
        sent: ClientMessage[] = [];
        #open: (() => void) | null = null;
        #close: ((info: { code: number; reason: string }) => void) | null = null;
        #message: ((data: string) => void) | null = null;
        send(data: string) {
          this.sent.push(JSON.parse(data) as ClientMessage);
        }
        close() {}
        onOpen(handler: () => void) {
          this.#open = handler;
        }
        onClose(handler: (info: { code: number; reason: string }) => void) {
          this.#close = handler;
        }
        onMessage(handler: (data: string) => void) {
          this.#message = handler;
        }
        onError() {}
        open() {
          this.#open?.();
        }
        drop() {
          this.#close?.({ code: 1006, reason: 'lost' });
        }
        push(message: ServerMessage) {
          this.#message?.(JSON.stringify(message));
        }
      }

      const sockets: ReconnectSocket[] = [];
      const api = createFakeApi({
        room: makeRoom({ status: 'playing', gameId: 'g1' }),
        snapshot: makeSnapshot(makeView()),
      });
      render(
        <App
          services={{
            api,
            storage: memoryStorage(),
            languages: ['en'],
            socketFactory: () => {
              const s = new ReconnectSocket();
              sockets.push(s);
              return s;
            },
          }}
        />,
      );
      act(() => sockets[0]!.open());
      fireEvent.click(await screen.findByTestId('resume-g1'));
      await screen.findByTestId('board-svg');

      act(() => {
        sockets[0]!.push({ type: 'superseded', payload: { roomId: 'r1' } });
      });
      await screen.findByTestId('active-elsewhere');

      // 斷線後自動重連：SocketClient 重送 subscribe，伺服器隨即回傳最新 room + snapshot。
      act(() => sockets[0]!.drop());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(sockets).toHaveLength(2);
      act(() => sockets[1]!.open());
      await waitFor(() =>
        expect(sockets[1]!.sent).toContainEqual({ type: 'subscribe', payload: { roomId: 'r1', gameId: 'g1' } }),
      );
      // 權威狀態尚未回到重連後的分頁前，橫幅仍維持顯示。
      expect(screen.getByTestId('active-elsewhere')).toBeTruthy();

      act(() => {
        sockets[1]!.push({ type: 'room', payload: makeRoom({ status: 'playing', gameId: 'g1' }) });
        sockets[1]!.push({ type: 'snapshot', payload: makeSnapshot(makeView()) });
      });
      await waitFor(() => expect(screen.queryByTestId('active-elsewhere')).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears active-elsewhere when an aborted lobby leave resubscribes and receives fresh room state', async () => {
    class LobbyLeaveSocket implements SocketLike {
      sent: ClientMessage[] = [];
      #open: (() => void) | null = null;
      #message: ((data: string) => void) | null = null;
      send(data: string) {
        const message = JSON.parse(data) as ClientMessage;
        this.sent.push(message);
        if (message.type === 'subscribe' && !message.payload.roomId) {
          setTimeout(() => this.push({ type: 'unsubscribed', payload: { roomId: 'r1', entryEpoch: 1 } }), 0);
        }
      }
      close() {}
      onOpen(handler: () => void) {
        this.#open = handler;
      }
      onClose() {}
      onMessage(handler: (data: string) => void) {
        this.#message = handler;
      }
      onError() {}
      open() {
        this.#open?.();
      }
      push(message: ServerMessage) {
        this.#message?.(JSON.stringify(message));
      }
    }

    const socket = new LobbyLeaveSocket();
    const api = createFakeApi({ room: makeRoom({ status: 'lobby', gameId: null }) });
    api.leaveRoom = async (roomId: string) => {
      api.calls.push({ method: 'leaveRoom', args: [roomId] });
      return { ok: true, data: { left: false, hostTransferredTo: null, reason: 'present' } };
    };

    render(<App services={{ api, storage: memoryStorage(), languages: ['en'], socketFactory: () => socket }} />);
    act(() => socket.open());
    fireEvent.change(await screen.findByTestId('join-code'), { target: { value: 'ABC123' } });
    fireEvent.click(screen.getByTestId('join-room'));
    await screen.findByTestId('room-code');

    // 先在大廳被另一個分頁取代，嘗試離開但因仍有連線被伺服器忽略（left: false）。
    act(() => {
      socket.push({ type: 'superseded', payload: { roomId: 'r1' } });
    });
    fireEvent.click(screen.getByTestId('leave-room'));
    await waitFor(() => expect(api.callsOf('leaveRoom')).toHaveLength(1));
    await waitFor(() =>
      expect(socket.sent.at(-1)).toEqual({ type: 'subscribe', payload: { roomId: 'r1' } }),
    );

    // 恢復訂閱後伺服器回傳最新大廳與開局狀態，不再殘留 activeElsewhere。
    act(() => {
      socket.push({ type: 'room', payload: makeRoom({ status: 'lobby', gameId: null }) });
      socket.push({ type: 'room', payload: makeRoom({ status: 'playing', gameId: 'g1' }) });
    });
    await screen.findByTestId('board-svg');
    expect(screen.queryByTestId('active-elsewhere')).toBeNull();
  });
});
