import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RoomPolicy } from '@katan/protocol';
import { App } from '../src/App.tsx';
import { createIslandPreviewBoard } from '../src/board/island-preview.ts';
import { memoryStorage } from '../src/state/session.ts';
import { createFakeApi, type FakeApi } from '../src/test/fake-api.ts';
import {
  makeConfig,
  makeMember,
  makePolicy,
  makeProfile,
  makeRoom,
  makeSnapshot,
  makeView,
} from '../src/test/fixtures.ts';

function renderApp(api: FakeApi) {
  return render(
    <App services={{ api, storage: memoryStorage(), languages: ['en'], connectSocket: false }} />,
  );
}

async function joinLobby(api: FakeApi): Promise<void> {
  renderApp(api);
  const code = await screen.findByTestId('join-code');
  fireEvent.change(code, { target: { value: 'ABC123' } });
  fireEvent.click(screen.getByTestId('join-room'));
  await screen.findByTestId('room-code');
}

async function joinPlayingRoom(api: FakeApi): Promise<void> {
  renderApp(api);
  const code = await screen.findByTestId('join-code');
  fireEvent.change(code, { target: { value: 'ABC123' } });
  fireEvent.click(screen.getByTestId('join-room'));
  await screen.findByTestId('board-svg');
}

describe('lobby', () => {
  it('shows the invite code, host and seat readiness, and blocks start with a reason', async () => {
    const api = createFakeApi({
      room: makeRoom({
        startBlockers: [{ messageId: 'lobby.notReady' }, { messageId: 'lobby.disconnected' }],
      }),
    });
    await joinLobby(api);

    expect(screen.getByTestId('room-code').textContent).toBe('ABC123');
    expect(screen.getByTestId('host-name').textContent).toContain('Alex');
    expect(screen.getByTestId('lobby-seats').querySelectorAll('li')).toHaveLength(2);

    const start = screen.getByTestId('start-game') as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    const blockers = screen.getByTestId('start-blockers');
    expect(blockers.textContent).toContain('Not ready');
    expect(blockers.textContent).toContain('Disconnected');
    expect(start.getAttribute('aria-describedby')).toBe('start-blockers');
  });

  it('starts the game once the server reports no blockers', async () => {
    const api = createFakeApi({ room: makeRoom() });
    await joinLobby(api);
    expect(screen.queryByTestId('start-blockers')).toBeNull();
    fireEvent.click(screen.getByTestId('start-game'));
    await waitFor(() => expect(api.callsOf('startGame')).toHaveLength(1));
  });

  it('lets the host lower the capacity to the seated count', async () => {
    const api = createFakeApi({ room: makeRoom({ capacity: 4 }) });
    await joinLobby(api);

    const capacity = screen.getByTestId('lobby-capacity') as HTMLSelectElement;
    expect(capacity.disabled).toBe(false);
    expect([...capacity.options].map((option) => option.value)).toEqual(['3', '4']);

    fireEvent.change(capacity, { target: { value: '3' } });
    fireEvent.click(screen.getByTestId('save-settings'));
    await waitFor(() => expect(api.callsOf('updateSettings')).toHaveLength(1));
    expect(api.callsOf('updateSettings')[0]!.args[1]).toEqual({ capacity: 3 });
  });

  it('lets the host switch the game order to a random draw before start', async () => {
    const api = createFakeApi({ room: makeRoom({ orderMode: 'join' }) });
    await joinLobby(api);

    const order = screen.getByTestId('lobby-order') as HTMLSelectElement;
    expect(order.disabled).toBe(false);
    expect(order.value).toBe('join');

    fireEvent.change(order, { target: { value: 'random' } });
    fireEvent.click(screen.getByTestId('save-settings'));
    await waitFor(() => expect(api.callsOf('updateSettings')).toHaveLength(1));
    expect(api.callsOf('updateSettings')[0]!.args[1]).toEqual({ orderMode: 'random' });
    await waitFor(() => {
      expect((screen.getByTestId('lobby-order') as HTMLSelectElement).value).toBe('random');
    });
  });

  it('lets the host switch the setup mode to a variable board before start', async () => {
    const api = createFakeApi({ room: makeRoom({ setupMode: 'fixed' }) });
    await joinLobby(api);

    const setup = screen.getByTestId('lobby-setup') as HTMLSelectElement;
    expect(setup.disabled).toBe(false);
    expect([...setup.options].map((option) => option.value)).toEqual(['fixed', 'variable']);

    fireEvent.change(setup, { target: { value: 'variable' } });
    fireEvent.click(screen.getByTestId('save-settings'));
    await waitFor(() => expect(api.callsOf('updateSettings')).toHaveLength(1));
    expect(api.callsOf('updateSettings')[0]!.args[1]).toEqual({ setupMode: 'variable' });
    await waitFor(() => {
      expect((screen.getByTestId('lobby-setup') as HTMLSelectElement).value).toBe('variable');
    });
  });

  it('offers the official 5–6 board on the paired base profile, distinguishes it clearly, and blocks start until saved', async () => {
    const api = createFakeApi({
      room: makeRoom({ profileId: 'base-paired-2025', capacity: 5, setupMode: 'fixed' }),
      profiles: [makeProfile({ id: 'base-paired-2025', playerCounts: [5, 6], paired: true, setupModes: ['fixed', 'variable', 'official'] })],
    });
    await joinLobby(api);

    const setup = screen.getByTestId('lobby-setup') as HTMLSelectElement;
    expect([...setup.options].map((option) => option.value)).toEqual(['fixed', 'variable', 'official']);
    expect([...setup.options].map((option) => option.textContent)).toEqual([
      'Extended 5–6 board (fixed)',
      'Extended 5–6 board (variable)',
      'Official 5–6 board (symmetric)',
    ]);
    expect(screen.getByTestId('lobby-setup-note').textContent).toContain('Legacy extended 30-hex board');
    expect((screen.getByTestId('start-game') as HTMLButtonElement).disabled).toBe(false);

    fireEvent.change(setup, { target: { value: 'official' } });
    expect(screen.getByTestId('lobby-setup-note').textContent).toContain('Symmetric 30-hex official board');
    expect(screen.getByTestId('lobby-settings-unsaved').textContent).toContain('Save settings');
    expect((screen.getByTestId('start-game') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('start-blockers').textContent).toContain('unsaved changes');

    fireEvent.click(screen.getByTestId('save-settings'));
    await waitFor(() => expect(api.callsOf('updateSettings')).toHaveLength(1));
    expect(api.callsOf('updateSettings')[0]!.args[1]).toEqual({ setupMode: 'official' });
    await waitFor(() => {
      expect(screen.queryByTestId('lobby-settings-unsaved')).toBeNull();
      expect((screen.getByTestId('start-game') as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it('distinguishes legacy hex-r56 and official hex-r56-official in the in-game help panel', async () => {
    for (const [topologyId, expected] of [
      ['hex-r56', 'Extended 5–6 board'],
      ['hex-r56-official', 'Official 5–6 board'],
    ] as const) {
      const api = createFakeApi({
        room: makeRoom({ status: 'playing', gameId: 'g1', profileId: 'base-paired-2025', capacity: 5 }),
        snapshot: makeSnapshot({
          ...makeView({ board: createIslandPreviewBoard(topologyId) }),
          profileId: 'base-paired-2025',
        }),
      });
      const { unmount } = renderApp(api);
      fireEvent.change(await screen.findByTestId('join-code'), { target: { value: 'ABC123' } });
      fireEvent.click(screen.getByTestId('join-room'));
      await screen.findByTestId('board-svg');
      fireEvent.click(screen.getByTestId('tool-tab-help'));
      expect(screen.getByTestId('help-board-variant').textContent).toContain(expected);
      unmount();
    }
  });

  it('leaves setup mode and game order out of the create form', async () => {
    const api = createFakeApi({ room: null });
    renderApp(api);

    fireEvent.click(await screen.findByTestId('create-room'));
    expect(document.getElementById('room-setup')).toBeNull();
    expect(screen.queryByTestId('room-order')).toBeNull();
    await waitFor(() => expect(api.callsOf('createRoom')).toHaveLength(1));
    const body = api.callsOf('createRoom')[0]!.args[0] as Record<string, unknown>;
    expect(body.setupMode).toBe('fixed');
    expect(body).not.toHaveProperty('orderMode');
  });

  it('filters capacity options above the deployment maximum', async () => {
    const config = makeConfig();
    const api = createFakeApi({
      config: makeConfig({ limits: { ...config.limits, roomCapacityMax: 5 } }),
      profiles: [makeProfile({ id: 'base-paired-2025', playerCounts: [5, 6], paired: true })],
      room: makeRoom({ profileId: 'base-paired-2025', capacity: 5 }),
    });
    await joinLobby(api);
    const capacity = screen.getByTestId('lobby-capacity') as HTMLSelectElement;
    expect([...capacity.options].map((option) => option.value)).toEqual(['5']);
  });

  it('does not offer a capacity below the seated players', async () => {
    const api = createFakeApi({
      room: makeRoom({
        capacity: 4,
        members: [
          makeMember(),
          makeMember({ playerId: 'p2', nickname: '小美', seat: 1, color: 'blue', host: false }),
          makeMember({ playerId: 'p3', nickname: '阿明', seat: 2, color: 'orange', host: false }),
          makeMember({ playerId: 'p4', nickname: '小華', seat: 3, color: 'white', host: false }),
        ],
      }),
    });
    await joinLobby(api);
    const capacity = screen.getByTestId('lobby-capacity') as HTMLSelectElement;
    expect([...capacity.options].map((option) => option.value)).toEqual(['4']);
  });

  it('takes an open colour and toggles readiness', async () => {
    const api = createFakeApi({
      room: makeRoom({
        hostId: 'p2',
        members: [makeMember({ playerId: 'p2', nickname: '小美', host: true, ready: true })],
      }),
    });
    await joinLobby(api);

    expect(screen.queryByTestId('toggle-ready')).toBeNull();
    fireEvent.click(screen.getByTestId('seat-color-green'));
    await waitFor(() => expect(api.callsOf('takeSeat')).toHaveLength(1));
    expect(api.callsOf('takeSeat')[0]!.args[1]).toBe('green');
    expect(screen.getByText('Only the host can change settings or start the game.')).toBeTruthy();
    expect((screen.getByTestId('lobby-capacity') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByTestId('save-settings') as HTMLButtonElement).disabled).toBe(true);
  });

  it('toggles readiness for a seated viewer', async () => {
    const api = createFakeApi({ room: makeRoom() });
    await joinLobby(api);
    const toggle = screen.getByTestId('toggle-ready');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(toggle);
    await waitFor(() => expect(api.callsOf('setReady')).toHaveLength(1));
    expect(api.callsOf('setReady')[0]!.args[1]).toBe(false);
  });

  it('lets the host save a policy edit before start', async () => {
    const api = createFakeApi({ room: makeRoom() });
    await joinLobby(api);

    const clock = screen.getByTestId('policy-clock');
    fireEvent.change(clock, { target: { value: '120' } });
    fireEvent.click(screen.getByTestId('save-policy'));

    await waitFor(() => expect(api.callsOf('proposePolicy')).toHaveLength(1));
    const policy = api.callsOf('proposePolicy')[0]!.args[1] as RoomPolicy;
    expect(policy.turnClockSeconds).toBe(120);
    expect(policy.disconnectGraceSeconds).toBe(300);
  });

  it('collects consent for a post-start policy proposal', async () => {
    const api = createFakeApi({
      room: makeRoom({
        status: 'playing',
        gameId: 'g1',
        pendingPolicy: {
          id: 'prop-1',
          baseRevision: 1,
          before: makePolicy(),
          after: makePolicy({ turnClockSeconds: 60 }),
          proposedBy: 'p2',
          consents: ['p2'],
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      }),
      snapshot: makeSnapshot(makeView()),
    });
    await joinPlayingRoom(api);

    const proposal = await screen.findByTestId('policy-proposal');
    expect(screen.getByTestId('policy-consent-count').textContent).toContain('1 of 2 seats approved');
    expect(proposal.textContent).toContain('→ 60');
    fireEvent.click(screen.getByTestId('policy-approve'));
    await waitFor(() => expect(api.callsOf('respondPolicy')).toHaveLength(1));
    expect(api.callsOf('respondPolicy')[0]!.args[1]).toEqual({ proposalId: 'prop-1', approve: true });
  });

  it('shows an invite-code error instead of a dead screen', async () => {
    const api = createFakeApi({ room: null });
    renderApp(api);
    fireEvent.change(await screen.findByTestId('join-code'), { target: { value: 'NOPE' } });
    fireEvent.click(screen.getByTestId('join-room'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('does not exist');
  });
});

describe('room creation picker', () => {
  it('picks expansion set → scenario → player count from the registry and sends the resolved profile', async () => {
    const api = createFakeApi({
      profiles: [
        makeProfile(),
        makeProfile({ id: 'base-paired-2025', labelKey: 'profile.base-paired-2025', playerCounts: [5, 6], paired: true, requiredBoxes: ['base', 'base-5-6'] }),
        makeProfile({ id: 'sf-new-shores-2025', labelKey: 'profile.sf-new-shores-2025', expansions: ['seafarers'], scenario: 'new-shores', enabled: false }),
      ],
    });
    renderApp(api);
    const expansions = await screen.findByTestId('expansion-select') as HTMLSelectElement;
    // Disabled profiles never appear; today only the base game is offered.
    expect([...expansions.options].map((option) => option.textContent)).toEqual(['Base game only']);
    const scenario = screen.getByTestId('scenario-select') as HTMLSelectElement;
    expect([...scenario.options].map((option) => option.textContent)).toEqual(['Standard board']);
    const capacity = document.getElementById('room-capacity') as HTMLSelectElement;
    expect([...capacity.options].map((option) => option.value)).toEqual(['3', '4', '5', '6']);
    expect(screen.getByTestId('resolved-profile').textContent).toContain('Base game, 3–4 players');

    fireEvent.change(capacity, { target: { value: '6' } });
    expect(screen.getByTestId('resolved-profile').textContent).toContain('Base game, 5–6 players (paired)');
    expect(screen.getByTestId('resolved-profile').textContent).toContain('Katan 5–6 player extension');
    fireEvent.click(screen.getByTestId('create-room'));
    await waitFor(() => expect(api.callsOf('createRoom')).toHaveLength(1));
    expect(api.callsOf('createRoom')[0]!.args[0]).toMatchObject({ capacity: 6, profileId: 'base-paired-2025' });
  });
});
