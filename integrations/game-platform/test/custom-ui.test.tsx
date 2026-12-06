// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlayerStats } from '@katan/rules';
import type { GameEvent } from '@katan/protocol';
import { seedFromString } from '@platform/game-sdk';
import {
  PlatformHostContext,
  interpolate,
  type ChatController,
  type Locale,
  type MatchController,
  type ReplayController,
  type RoomController,
  type RoomSeatView,
  type TableSeat,
} from '@platform/ui-kit';
import {
  KatanMatchPage,
  KatanResultsPage,
  KatanRoomPage,
  KatanRulesHelp,
  katanClient,
} from '../src/client.tsx';
import { KATAN_MESSAGES } from '../src/messages.ts';
import {
  RULESET_BASE,
  RULESETS,
  katanModule,
  rulesetIdForProfile,
  seatMetaSchema,
  validateSeatMeta,
  type KatanCommand,
  type KatanHostedView,
} from '../src/module.ts';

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

function makeChatController(): ChatController {
  return {
    messages: [],
    unreadCount: 1,
    markRead: vi.fn(),
    quickPhrases: ['goodLuck'],
    phraseText: (p) => p,
    sendText: vi.fn(),
    sendPhrase: vi.fn(),
    muted: [],
    toggleMute: vi.fn(),
    report: vi.fn(async () => true),
  };
}

function makeRoomController(overrides: Partial<RoomController> = {}): RoomController {
  const seats: RoomSeatView[] = [
    {
      seat: 0,
      user: { id: 'u0', name: 'Alice', kind: 'member' },
      bot: null,
      ready: true,
      connected: true,
      meta: { color: 'red' },
    },
    {
      seat: 1,
      user: null,
      bot: 'normal',
      ready: true,
      connected: true,
      meta: { color: 'blue' },
    },
    {
      seat: 2,
      user: null,
      bot: null,
      ready: false,
      connected: false,
    },
  ];
  const base: RoomController = {
    room: {
      id: 'room-1',
      code: 'KATAN1',
      hostId: 'u0',
      state: 'waiting',
      settings: {
        gameId: 'katan',
        rulesetId: RULESET_BASE,
        seats: 3,
        visibility: 'private',
        ranked: false,
        timing: 'untimed',
        windowMode: 'standard',
        botFill: null,
        spectators: true,
        gameOptions: { setupMode: 'variable', orderMode: 'random' },
      },
      seats,
      spectators: [],
      matchId: null,
      lastMatchId: null,
      blockedKey: null,
      quick: false,
      resume: null,
    },
    me: { id: 'u0', name: 'Alice', kind: 'member' },
    selfSeat: seats[0]!,
    isHost: true,
    canRanked: false,
    canStart: true,
    startBlockers: [],
    availableRulesets: RULESETS.map((rs) => ({
      id: rs.id,
      family: rs.family,
      nameKey: rs.nameKey,
      seats: rs.seats,
      rankedEligible: rs.rankedEligible,
      groupKey: rs.groupKey,
      quickMatchEligible: rs.quickMatchEligible,
      botLevels: rs.botLevels,
      defaultTiming: rs.defaultTiming,
      timeBankMs: rs.timeBankMs,
    })),
    botLevelsForCurrentRuleset: ['easy', 'normal', 'hard'],
    connectionState: 'open',
    chat: makeChatController(),
    inviteUrl: 'https://example.test/room/KATAN1',
    locale: 'en',
    t: makeTranslator('en'),
    setRuleset: vi.fn(),
    setSeats: vi.fn(),
    setSettings: vi.fn(),
    setOptions: vi.fn(),
    setTiming: vi.fn(),
    setSeatMeta: vi.fn(),
    sit: vi.fn(),
    stand: vi.fn(),
    toggleReady: vi.fn(),
    setReady: vi.fn(),
    addBot: vi.fn(),
    removeBot: vi.fn(),
    kick: vi.fn(),
    transferHost: vi.fn(),
    startMatch: vi.fn(),
    rematch: vi.fn(),
    leaveRoom: vi.fn(),
    copyInviteCode: vi.fn(async () => undefined),
    copyInviteLink: vi.fn(async () => undefined),
  };
  return { ...base, ...overrides };
}

function makeMatchController(
  mode: 'live' | 'replay' = 'live',
  overrides: Partial<MatchController<KatanHostedView, KatanCommand, GameEvent>> = {},
): MatchController<KatanHostedView, KatanCommand, GameEvent> {
  const state = katanModule.setup(
    RULESET_BASE,
    { setupMode: 'variable', orderMode: 'join' },
    3,
    seedFromString('custom-match-page'),
  );
  const view = katanModule.view(state, { kind: 'seat', seat: 0 });
  const seats: TableSeat[] = [
    { seat: 0, name: 'Alice', userId: 'u0', bot: null, connected: true, autopilot: false, left: false, meta: { color: 'red' } },
    { seat: 1, name: 'Bot 1', userId: null, bot: 'normal', connected: true, autopilot: false, left: false, meta: { color: 'blue' } },
    { seat: 2, name: 'Bot 2', userId: null, bot: 'easy', connected: true, autopilot: false, left: false, meta: { color: 'orange' } },
  ];
  const replay: ReplayController | null =
    mode === 'replay'
      ? {
          step: 1,
          maxStep: 10,
          playing: false,
          speed: 1,
          viewerKey: 'omniscient',
          viewerOptions: [{ value: 'omniscient', label: 'Omniscient' }],
          suspensions: [],
          seek: vi.fn(),
          first: vi.fn(),
          prev: vi.fn(),
          next: vi.fn(),
          last: vi.fn(),
          togglePlay: vi.fn(),
          setSpeed: vi.fn(),
          setViewerKey: vi.fn(),
        }
      : null;

  const base: MatchController<KatanHostedView, KatanCommand, GameEvent> = {
    view,
    viewer: mode === 'replay' ? { kind: 'omniscient' } : { kind: 'seat', seat: 0 },
    legal: [],
    pending: katanModule.pending(state),
    deadlines: {},
    banks: { 0: 300_000, 1: 300_000, 2: 300_000 },
    timeBankMs: 300_000,
    events: [...view.initialEvents],
    eventSeq: 1,
    queued: null,
    seats,
    locale: 'en',
    t: makeTranslator('en'),
    serverNow: () => 0,
    send: vi.fn(async () => ({ ok: true as const })),
    mode,
    matchId: 'match-1',
    roomId: 'room-1',
    gameId: 'katan',
    rulesetId: RULESET_BASE,
    rulesVersion: '1',
    status: 'playing',
    ranked: false,
    isHost: true,
    seated: mode === 'live',
    meId: 'u0',
    connectionState: 'open',
    autopass: false,
    supportsAutopass: false,
    setAutopass: vi.fn(),
    suspend: {
      canSuspend: false,
      proposal: null,
      nameOf: (id) => id,
      propose: vi.fn(),
      agree: vi.fn(),
      decline: vi.fn(),
      cancel: vi.fn(),
    },
    chat: mode === 'live' ? makeChatController() : null,
    replay,
    end: null,
    actions: {
      leave: vi.fn(),
      requestLeave: vi.fn(),
      openRules: vi.fn(),
      openChat: vi.fn(),
      reportPlayer: vi.fn(),
      rematch: vi.fn(),
      openReplay: vi.fn(),
      returnToLobby: vi.fn(),
      dismissResults: vi.fn(),
    },
  };
  return { ...base, ...overrides };
}

beforeEach(() => {
  history.replaceState(null, '', '/?renderer=svg');
});

afterEach(() => {
  cleanup();
});

describe('SDK 6.1 seatMetaSchema & validateSeatMeta', () => {
  it('validates piece colors strictly and rejects duplicate colors across occupied seats', () => {
    expect(katanModule.seatMetaSchema).toBe(seatMetaSchema);
    expect(katanModule.validateSeatMeta).toBe(validateSeatMeta);

    expect(seatMetaSchema.safeParse({ color: 'blue' }).success).toBe(true);
    expect(seatMetaSchema.safeParse({ color: 'purple' }).success).toBe(false);
    expect(seatMetaSchema.safeParse({ color: 'red', extra: true }).success).toBe(false);

    expect(
      validateSeatMeta(
        [
          { seat: 0, occupied: true, meta: { color: 'red' } },
          { seat: 1, occupied: true, meta: { color: 'blue' } },
          { seat: 2, occupied: false, meta: { color: 'red' } },
        ],
        RULESET_BASE,
        'edit',
      ),
    ).toBeNull();

    expect(
      validateSeatMeta(
        [
          { seat: 0, occupied: true, meta: { color: 'red' } },
          { seat: 1, occupied: true, meta: { color: 'red' } },
        ],
        RULESET_BASE,
        'start',
      ),
    ).toBe('katan.err.colorTaken');
  });
});

describe('katanClient preset: custom wiring & fallback compatibility', () => {
  it('declares preset custom pages while keeping shell fallback slots intact', () => {
    expect(katanClient.ui?.preset).toBe('custom');
    expect(katanClient.ui?.RoomPage).toBe(KatanRoomPage);
    expect(katanClient.ui?.MatchPage).toBe(KatanMatchPage);
    expect(katanClient.ui?.ResultsPage).toBe(KatanResultsPage);
    expect(katanClient.ui?.handlesReplayControls).toBe(true);
    expect(katanClient.Table).toBeDefined();
    expect(katanClient.ResultsSummary).toBeDefined();
    expect(katanClient.optionFields?.length).toBeGreaterThan(0);
  });
});

describe('KatanRoomPage', () => {
  it('switches expansion rulesets, picks seat colors via setSeatMeta, and manages bots', () => {
    const controller = makeRoomController();
    render(<KatanRoomPage controller={controller} />);

    expect(screen.getByTestId('katan-room-page')).toBeTruthy();

    // Switch expansion from Base to Seafarers
    const expansionSelect = screen.getByTestId('expansion-select') as HTMLSelectElement;
    fireEvent.change(expansionSelect, { target: { value: 'seafarers' } });
    expect(
      (controller.setRuleset as ReturnType<typeof vi.fn>).mock.calls.length +
        (controller.setSettings as ReturnType<typeof vi.fn>).mock.calls.length,
    ).toBeGreaterThan(0);

    // Self seat color picker: blue is taken by bot seat 1, orange is free
    expect((screen.getByTestId('seat-0-color-blue') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('seat-0-color-orange'));
    expect(controller.setSeatMeta).toHaveBeenCalledWith(0, { color: 'orange' });

    // Host can change bot seat color too
    fireEvent.click(screen.getByTestId('seat-1-color-green'));
    expect(controller.setSeatMeta).toHaveBeenCalledWith(1, { color: 'green' });

    // Bot controls: add bot into empty seat 2, remove bot from seat 1
    fireEvent.change(screen.getByTestId('lobby-bot-level'), { target: { value: 'hard' } });
    fireEvent.click(screen.getByTestId('add-bot'));
    expect(controller.addBot).toHaveBeenCalledWith(2, 'hard');

    fireEvent.click(screen.getByTestId('remove-bot-1'));
    expect(controller.removeBot).toHaveBeenCalledWith(1);

    // Ready & Start
    fireEvent.click(screen.getByTestId('toggle-ready'));
    expect(controller.toggleReady).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('start-game'));
    expect(controller.startMatch).toHaveBeenCalledTimes(1);

    // Open rules help dialog
    fireEvent.click(screen.getByTestId('room-open-rules'));
    expect(screen.getByTestId('room-rules-dialog')).toBeTruthy();
    expect(screen.getByTestId('help-panel')).toBeTruthy();
  });

  it('allows seat sit/ready in a suspended resume room while locking room edits, and offers rematch when finished', () => {
    const resumeController = makeRoomController({
      me: { id: 'u2', name: 'Bob', kind: 'member' },
      isHost: false,
      selfSeat: null,
      room: {
        ...makeRoomController().room,
        resume: {
          matchId: 'm-prev',
          reserved: [{ seat: 2, userId: 'u2', name: 'Bob' }],
        },
      },
    });
    const { rerender } = render(<KatanRoomPage controller={resumeController} />);
    expect((screen.getByTestId('expansion-select') as HTMLSelectElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('sit-seat-2'));
    expect(resumeController.sit).toHaveBeenCalledWith(2);

    const finishedController = makeRoomController({
      canStart: false,
      room: {
        ...makeRoomController().room,
        state: 'finished',
      },
    });
    rerender(<KatanRoomPage controller={finishedController} />);
    expect(screen.queryByTestId('start-game')).toBeNull();
    fireEvent.click(screen.getByTestId('room-rematch'));
    expect(finishedController.rematch).toHaveBeenCalledTimes(1);
  });
});

describe('KatanMatchPage', () => {
  it('renders full-bleed KatanTable, PlatformMenuButton (top-right), and PlatformStatusBanner in live/spectator mode', () => {
    const controller = makeMatchController('live', {
      viewer: { kind: 'spectator' },
      seated: false,
    });
    render(<KatanMatchPage controller={controller} />);

    expect(screen.getByTestId('katan-match-page')).toBeTruthy();
    expect(screen.getByTestId('katan-table-root')).toBeTruthy();
    expect(screen.getByTestId('platform-menu').className).toContain('platform-menu--top-right');
    expect(screen.getByTestId('platform-status-banner')).toBeTruthy();
    expect(screen.queryByTestId('platform-replay-bar')).toBeNull();
  });

  it('renders PlatformReplayBar in replay mode and forwards step controls', () => {
    const controller = makeMatchController('replay');
    render(<KatanMatchPage controller={controller} />);

    const bar = screen.getByTestId('platform-replay-bar');
    expect(bar).toBeTruthy();
    fireEvent.click(within(bar).getByText(/replay\.next/));
    expect(controller.replay!.next).toHaveBeenCalledTimes(1);
  });
});

describe('KatanRulesHelp', () => {
  it('renders full expansion HelpPanel matching the active PlatformHostContext ruleset', () => {
    const matchCtrl = makeMatchController('live', {
      rulesetId: rulesetIdForProfile('sf-new-shores-2025'),
    });
    render(
      <PlatformHostContext.Provider
        value={{ match: matchCtrl, locale: 'en', t: makeTranslator('en') }}
      >
        <KatanRulesHelp locale="en" t={makeTranslator('en')} />
      </PlatformHostContext.Provider>,
    );

    expect(screen.getByTestId('katan-rules-help')).toBeTruthy();
    expect(screen.getByTestId('help-panel')).toBeTruthy();
    expect(screen.getByTestId('help-seafarers')).toBeTruthy();
  });
});

describe('KatanResultsPage', () => {
  it('renders full ResultScreen with stats, inspectable board, and action buttons', () => {
    const state = katanModule.setup(
      RULESET_BASE,
      { setupMode: 'variable', orderMode: 'join' },
      3,
      seedFromString('custom-results-page'),
    );
    const baseView = katanModule.view(state, { kind: 'seat', seat: 0 });
    const terminalView: KatanHostedView = {
      ...baseView,
      result: { reason: 'victory', playerId: 'p0', score: 10 },
      stats: {
        complete: true,
        turns: 12,
        dice: [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1],
        timeline: [[2, 2, 2], [10, 6, 5]],
        players: Object.fromEntries(baseView.players.map((p) => [p.id, createPlayerStats()])),
      },
    };
    const onRematch = vi.fn();
    const onReplay = vi.fn();
    const onReturnToLobby = vi.fn();
    const onLeaveRoom = vi.fn();

    render(
      <KatanResultsPage
        end={{
          matchId: 'match-1',
          status: 'finished',
          outcome: {
            seats: [
              { seat: 0, team: 'p0', result: 'win' },
              { seat: 1, team: 'p1', result: 'loss' },
              { seat: 2, team: 'p2', result: 'loss' },
            ],
            stats: { 0: { victoryPoints: 10 }, 1: { victoryPoints: 6 }, 2: { victoryPoints: 5 } },
            summaryKey: 'katan.outcome.victory',
          },
          ratings: null,
          achievements: [],
          view: terminalView,
        }}
        outcome={{
          seats: [
            { seat: 0, team: 'p0', result: 'win' },
            { seat: 1, team: 'p1', result: 'loss' },
            { seat: 2, team: 'p2', result: 'loss' },
          ],
          stats: { 0: { victoryPoints: 10 }, 1: { victoryPoints: 6 }, 2: { victoryPoints: 5 } },
          summaryKey: 'katan.outcome.victory',
        }}
        seats={[
          { seat: 0, name: 'Alice', userId: 'u0', bot: null, meta: { color: 'red' } },
          { seat: 1, name: 'Bot 1', userId: null, bot: 'normal', meta: { color: 'blue' } },
          { seat: 2, name: 'Bot 2', userId: null, bot: 'easy', meta: { color: 'orange' } },
        ]}
        view={terminalView}
        isHost
        meId="u0"
        statKeys={[]}
        locale="en"
        t={makeTranslator('en')}
        onRematch={onRematch}
        onReplay={onReplay}
        onReturnToLobby={onReturnToLobby}
        onLeaveRoom={onLeaveRoom}
      />,
    );

    expect(screen.getByTestId('katan-results-page')).toBeTruthy();
    expect(screen.getByTestId('result-screen')).toBeTruthy();
    expect(screen.getByTestId('result-winner').textContent).toContain('Alice');

    fireEvent.click(screen.getByTestId('result-rematch'));
    expect(onRematch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('result-replay'));
    expect(onReplay).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('back-to-lobby'));
    expect(onReturnToLobby).toHaveBeenCalledTimes(1);
  });

  it('renders fallback cleanly when view is absent', () => {
    const onReplay = vi.fn();
    const onReturnToLobby = vi.fn();
    render(
      <KatanResultsPage
        end={{
          matchId: 'match-2',
          status: 'aborted',
          outcome: null,
          ratings: null,
          achievements: [],
        }}
        outcome={null}
        seats={[{ seat: 0, name: 'Alice', userId: 'u0', bot: null }]}
        isHost={false}
        meId="u0"
        statKeys={[]}
        locale="en"
        t={makeTranslator('en')}
        onReplay={onReplay}
        onReturnToLobby={onReturnToLobby}
        onLeaveRoom={vi.fn()}
      />,
    );
    expect(screen.getByTestId('katan-results-fallback')).toBeTruthy();
    fireEvent.click(screen.getByTestId('result-replay'));
    expect(onReplay).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('back-to-lobby'));
    expect(onReturnToLobby).toHaveBeenCalledTimes(1);
  });
});
