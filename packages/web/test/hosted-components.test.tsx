import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { actionHints, createGame, PROFILES, projectGame, seededRng, type GameView, type GameStats } from '@katan/rules';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AudioProvider,
  HelpPanel,
  KatanTable,
  LocaleProvider,
  LobbyScreen,
  NewWorldPrompt,
  ResultScreen,
  RulesetSelector,
  SILENT_AUDIO_ENGINE,
  SeatColorPicker,
  initialTableState,
  selectionFromProfile,
  type TableActions,
  type TableController,
} from '../src/hosted.ts';
import { memoryStorage } from '../src/state/session.ts';
import { makeMember, makeRoom, makeSnapshot, makeView } from '../src/test/fixtures.ts';
import type { ProfileView } from '@katan/protocol';

afterEach(cleanup);

function makeNoopActions(overrides: Partial<TableActions> = {}): TableActions {
  const noopAsync = async () => undefined;
  const noopBool = async () => false;
  return {
    bootstrap: noopAsync,
    setLocale: () => undefined,
    submitNickname: noopAsync,
    refreshRooms: noopAsync,
    createRoom: noopAsync,
    joinRoom: noopAsync,
    takeSeat: noopAsync,
    setReady: noopAsync,
    updateSettings: noopAsync,
    addBot: async () => null,
    removeBot: noopAsync,
    proposePolicy: noopAsync,
    respondPolicy: noopAsync,
    startGame: noopAsync,
    leaveRoom: noopAsync,
    closeRoom: noopAsync,
    openGame: noopAsync,
    refreshSnapshot: noopAsync,
    submitCommand: async () => null,
    resolveCommand: noopAsync,
    retryCommand: noopAsync,
    clearCommand: () => undefined,
    saveGame: noopAsync,
    suspendGame: noopBool,
    respondSuspend: noopAsync,
    proposeRegenerate: noopBool,
    respondRegenerate: noopAsync,
    endGame: noopBool,
    respondAbandon: noopAsync,
    withdrawGame: noopBool,
    retractWithdrawal: noopBool,
    resumeTable: noopAsync,
    loadChat: noopAsync,
    sendChat: noopAsync,
    retryChat: noopAsync,
    setChatDraft: () => undefined,
    toggleMute: () => undefined,
    setTradeAutoDecline: () => undefined,
    markNewsSeen: () => undefined,
    selectTarget: () => undefined,
    setDevCardChoice: () => undefined,
    cancelSelection: () => undefined,
    confirmSelection: noopAsync,
    setDrawer: () => undefined,
    reclaimControl: noopAsync,
    ...overrides,
  };
}

function makeController(
  view: GameView | null,
  overrides: {
    room?: ReturnType<typeof makeRoom> | null;
    sessionId?: string | null;
    actions?: Partial<TableActions>;
    profiles?: ProfileView[];
  } = {},
): TableController {
  const sessionId = overrides.sessionId === undefined ? 'p1' : overrides.sessionId;
  return {
    state: {
      ...initialTableState('en', 'Alex'),
      bootstrapped: true,
      session: sessionId ? { id: sessionId, nickname: 'Alex', locale: 'en', createdAt: '2026-01-01T00:00:00.000Z' } : null,
      screen: view ? 'game' : 'lobby',
      connection: 'online',
      room: overrides.room === undefined ? makeRoom({ status: view?.result ? 'completed' : 'playing', gameId: 'g1' }) : overrides.room,
      game: view ? makeSnapshot(view) : null,
      profiles: overrides.profiles ?? [],
    },
    dispatch: () => undefined,
    actions: makeNoopActions(overrides.actions),
  };
}

function makeMinimalStats(playerIds: string[]): GameStats {
  const zeros = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
  return {
    complete: true,
    turns: 12,
    rolls: 12,
    rollHistogram: { 2: 0, 3: 1, 4: 1, 5: 2, 6: 2, 7: 1, 8: 2, 9: 1, 10: 1, 11: 1, 12: 0 },
    players: Object.fromEntries(
      playerIds.map((id) => [
        id,
        {
          rolls: 4,
          production: { ...zeros },
          goldProduced: 0,
          robberBlocked: { ...zeros },
          discarded: { ...zeros },
          stolenIn: { ...zeros },
          stolenOut: { ...zeros },
          bankGiven: { ...zeros },
          bankReceived: { ...zeros },
          tradeGiven: { ...zeros },
          tradeReceived: { ...zeros },
          tradeCount: 0,
          built: { road: 2, settlement: 2, city: 0, ship: 0 },
          devBought: 0,
          devPlayed: { knight: 0, roadBuilding: 0, yearOfPlenty: 0, monopoly: 0, victoryPoint: 0 },
          robberMoves: 0,
          sevensRolled: 0,
          longestRoadMax: 2,
          largestArmyMax: 0,
        },
      ]),
    ),
    timeline: [],
  };
}

function wrap(ui: React.ReactNode) {
  return render(
    <LocaleProvider locale="en">
      <AudioProvider engine={SILENT_AUDIO_ENGINE} storage={memoryStorage()}>
        {ui}
      </AudioProvider>
    </LocaleProvider>,
  );
}

describe('HelpPanel with profileId (no live GameView)', () => {
  it('renders base and paired rules without a controller', () => {
    wrap(<HelpPanel profileId="base-paired-2025" />);
    expect(screen.getByTestId('help-panel')).toBeTruthy();
    expect(screen.getByText(/Paired turn/i)).toBeTruthy();
    expect(screen.queryByTestId('help-seafarers')).toBeNull();
    expect(screen.queryByTestId('help-cities-knights')).toBeNull();
    expect(screen.queryByTestId('help-explorers-pirates')).toBeNull();
    expect(screen.queryByTestId('tb-help')).toBeNull();
  });

  it('renders Seafarers scenario rules and target for Wonders of Katan and New World', () => {
    wrap(<HelpPanel profileId="sf-wonders-of-catan-2025" />);
    expect(screen.getByTestId('help-seafarers')).toBeTruthy();
    expect(screen.getByTestId('help-wonders-win').textContent).toContain('10');
    cleanup();

    wrap(<HelpPanel profileId="sf-new-world-2025" />);
    expect(screen.getByTestId('help-seafarers')).toBeTruthy();
    expect(screen.getByTestId('help-world-setup')).toBeTruthy();
    expect(screen.getByTestId('help-world-win').textContent).toContain('12');
  });

  it('renders Cities & Knights and hides devCard cost without GameView', () => {
    wrap(<HelpPanel profileId="ck-2025" />);
    expect(screen.getByTestId('help-cities-knights')).toBeTruthy();
    const costList = screen.getByTestId('help-panel').querySelector('.cost-list')!;
    expect(costList.textContent).not.toContain('Development card');
    expect(screen.getByTestId('help-panel').textContent).toContain('13');
  });

  it('renders combined Seafarers + Cities & Knights without GameView', () => {
    wrap(<HelpPanel profileId="sf-ck-new-shores-2025" />);
    expect(screen.getByTestId('help-seafarers')).toBeTruthy();
    expect(screen.getByTestId('help-cities-knights')).toBeTruthy();
    expect(screen.getByTestId('help-panel').textContent).toContain('16');
  });

  it('renders Traders & Barbarians scenario and variants without GameView', () => {
    wrap(<HelpPanel profileId="tb-friendly-robber-harbors-2025" />);
    expect(screen.getByTestId('tb-help')).toBeTruthy();
    expect(screen.getByTestId('help-panel').textContent).toContain('11');
  });

  it('renders Explorers & Pirates missions and pirate crew cost accurately by scenario', () => {
    wrap(<HelpPanel profileId="ep-land-ho-2025" />);
    const landHo = screen.getByTestId('help-explorers-pirates');
    expect(landHo.textContent).not.toContain('Crew');
    const costList = screen.getByTestId('help-panel').querySelector('.cost-list')!;
    expect(costList.textContent).not.toContain('City');
    expect(costList.textContent).not.toContain('Development card');
    cleanup();

    wrap(<HelpPanel profileId="ep-full-2025" />);
    const fullEp = screen.getByTestId('help-explorers-pirates');
    expect(fullEp.textContent).toContain('Crew');
    expect(screen.getByTestId('help-panel').textContent).toContain('17');
  });

  it('preserves standalone behavior when controller with live GameView is passed', () => {
    const view = makeView();
    wrap(<HelpPanel controller={makeController(view)} />);
    expect(screen.getByTestId('help-panel')).toBeTruthy();
    expect(screen.getByTestId('help-panel').textContent).toContain('10');
  });
});

describe('ResultScreen hosted mode', () => {
  it('hides StatusStrip in hosted mode while keeping winner, stats, final board, and callback overrides', () => {
    const onRematch = vi.fn();
    const onReplay = vi.fn();
    const onLeave = vi.fn();
    const leaveRoom = vi.fn(async () => undefined);
    const view: GameView = {
      ...makeView({
        result: { reason: 'victory', playerId: 'p1', score: 10 },
      }),
      stats: makeMinimalStats(['p1', 'p2', 'p3']),
    };
    const controller = makeController(view, { actions: { leaveRoom } });
    const { container } = wrap(
      <ResultScreen controller={controller} hosted onRematch={onRematch} onReplay={onReplay} onLeave={onLeave} />,
    );

    expect(container.querySelector('.status-strip')).toBeNull();
    expect(container.querySelector('.screen--result')?.getAttribute('data-hosted')).toBe('true');
    expect(screen.getByTestId('result-winner').textContent).toContain('Alex');
    expect(screen.getByTestId('game-stats')).toBeTruthy();
    expect(screen.getByTestId('board-svg')).toBeTruthy();

    fireEvent.click(screen.getByTestId('result-rematch'));
    fireEvent.click(screen.getByTestId('result-replay'));
    fireEvent.click(screen.getByTestId('back-to-lobby'));
    expect(onRematch).toHaveBeenCalledTimes(1);
    expect(onReplay).toHaveBeenCalledTimes(1);
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(leaveRoom).not.toHaveBeenCalled();
  });

  it('preserves shared victory and special victory causes in hosted mode', () => {
    const sharedView = makeView({
      result: { reason: 'victory', playerId: 'p1', playerIds: ['p1', 'p2'], score: 11, cause: 'clothExhausted' },
    });
    wrap(<ResultScreen controller={makeController(sharedView)} hosted />);
    expect(screen.getByTestId('result-winners').getAttribute('data-shared')).toBe('true');
    expect(screen.getByTestId('result-reason').getAttribute('data-cause')).toBe('clothExhausted');
    cleanup();

    for (const cause of ['wonderComplete', 'wonderLead', 'fortressRecaptured'] as const) {
      const specialView = makeView({
        result: { reason: 'victory', playerId: 'p1', score: 10, cause },
      });
      wrap(<ResultScreen controller={makeController(specialView)} hosted />);
      expect(screen.getByTestId('result-reason').getAttribute('data-cause')).toBe(cause);
      cleanup();
    }
  });

  it('keeps StatusStrip and actions.leaveRoom in standalone mode', () => {
    const leaveRoom = vi.fn(async () => undefined);
    const view = makeView({ result: { reason: 'victory', playerId: 'p1', score: 10 } });
    const { container } = wrap(<ResultScreen controller={makeController(view, { actions: { leaveRoom } })} />);
    expect(container.querySelector('.status-strip')).not.toBeNull();
    expect(screen.queryByTestId('result-rematch')).toBeNull();
    expect(screen.queryByTestId('result-replay')).toBeNull();
    fireEvent.click(screen.getByTestId('back-to-lobby'));
    expect(leaveRoom).toHaveBeenCalledTimes(1);
  });
});

describe('NewWorldPrompt hosted mode', () => {
  function newWorldController(sessionId = 'p1') {
    const state = createGame({
      profileId: 'sf-new-world-2025',
      players: [
        { id: 'p1', nickname: 'Alex', color: 'red' },
        { id: 'p2', nickname: 'Bea', color: 'blue' },
        { id: 'p3', nickname: 'Cy', color: 'orange' },
      ],
      setupMode: 'variable',
      rng: seededRng(4),
    });
    const view = projectGame(state, sessionId, { hints: actionHints(state, sessionId) });
    const room = makeRoom({
      status: 'playing',
      gameId: 'g1',
      profileId: 'sf-new-world-2025',
      setupMode: 'variable',
      capacity: 3,
      hostId: 'p1',
      members: [
        makeMember({ playerId: 'p1', nickname: 'Alex', seat: 0, color: 'red', host: true }),
        makeMember({ playerId: 'p2', nickname: 'Bea', seat: 1, color: 'blue', host: false }),
        makeMember({ playerId: 'p3', nickname: 'Cy', seat: 2, color: 'orange', host: false }),
      ],
    });
    return makeController(view, { room, sessionId });
  }

  it('hides standalone regenerate button for host and host note for non-host in hosted mode', () => {
    wrap(<NewWorldPrompt controller={newWorldController('p1')} hosted />);
    expect(screen.getByTestId('world-harbor')).toBeTruthy();
    expect(screen.queryByTestId('world-regenerate')).toBeNull();
    expect(screen.queryByTestId('world-regenerate-note')).toBeNull();
    cleanup();

    wrap(<NewWorldPrompt controller={newWorldController('p2')} hosted />);
    expect(screen.getByTestId('world-harbor')).toBeTruthy();
    expect(screen.queryByTestId('world-regenerate')).toBeNull();
    expect(screen.queryByTestId('world-regenerate-note')).toBeNull();
  });

  it('keeps regenerate button in standalone mode and hides it through KatanTable hosted', () => {
    wrap(<NewWorldPrompt controller={newWorldController('p1')} />);
    expect(screen.getByTestId('world-regenerate')).toBeTruthy();
    cleanup();

    wrap(<KatanTable controller={newWorldController('p1')} hosted />);
    expect(screen.getByTestId('world-harbor')).toBeTruthy();
    expect(screen.queryByTestId('world-regenerate')).toBeNull();
  });
});

describe('Hosted lobby/ruleset/color components and isolation', () => {
  it('hides standalone invite code, policy panel, language switch, and close-room in LobbyScreen hosted mode', () => {
    const room = makeRoom({ status: 'lobby' });
    const controller = makeController(null, { room });
    const { container } = wrap(<LobbyScreen controller={controller} hosted />);
    expect(container.querySelector('.screen--lobby')?.getAttribute('data-hosted')).toBe('true');
    expect(screen.queryByTestId('room-code')).toBeNull();
    expect(screen.queryByTestId('save-policy')).toBeNull();
    expect(screen.queryByTestId('close-room')).toBeNull();
    expect(container.querySelector('.language-switch')).toBeNull();
    expect(screen.getByTestId('lobby-seats')).toBeTruthy();
    expect(screen.getByTestId('start-game')).toBeTruthy();
  });

  it('renders RulesetSelector cascade and resolves profiles via selectionFromProfile', () => {
    const profiles: ProfileView[] = PROFILES.filter((p) => p.enabled).map((p) => ({
      id: p.id,
      labelKey: p.labelKey,
      expansions: [...p.expansions],
      scenario: p.scenario,
      variants: [...p.variants],
      requiredBoxes: [...p.requiredBoxes],
      playerCounts: [...p.playerCounts],
      paired: p.paired,
      setupModes: [...p.setupModes],
      enabled: p.enabled,
    }));
    const sfCk = profiles.find((p) => p.id === 'sf-ck-new-shores-2025')!;
    const sel = selectionFromProfile(sfCk);
    const onExpansion = vi.fn();
    const onScenario = vi.fn();
    const onCount = vi.fn();
    wrap(
      <RulesetSelector
        profiles={profiles}
        expansionKey={sel.expansionKey!}
        scenarioKey={sel.scenarioKey!}
        playerCount={4}
        onExpansionChange={onExpansion}
        onScenarioChange={onScenario}
        onPlayerCountChange={onCount}
      />,
    );
    expect(screen.getByTestId('resolved-profile').textContent).toBeTruthy();
    fireEvent.change(screen.getByTestId('expansion-select'), { target: { value: 'base' } });
    expect(onExpansion).toHaveBeenCalledWith('base');
  });

  it('disables taken colors except the currently selected color in SeatColorPicker', () => {
    const onSelect = vi.fn();
    wrap(
      <SeatColorPicker
        taken={new Set(['red', 'blue'])}
        selected="red"
        onSelect={onSelect}
      />,
    );
    expect((screen.getByTestId('seat-color-red') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId('seat-color-red').getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByTestId('seat-color-blue') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('seat-color-green'));
    expect(onSelect).toHaveBeenCalledWith('green');
  });

  it('keeps packages/web standalone-isolated with zero @cxyfer or @platform dependencies and scoped hosted CSS', () => {
    const pkgJson = readFileSync(resolve(__dirname, '../package.json'), 'utf8');
    expect(pkgJson).not.toContain('@cxyfer');
    expect(pkgJson).not.toContain('@platform');
    for (const cssFile of ['hosted-pregame.css', 'hosted-result.css']) {
      const css = readFileSync(resolve(__dirname, '../src/styles', cssFile), 'utf8');
      expect(css).toContain('.katan-table-root');
      for (const line of css.split('\n')) {
        const trimmed = line.replace(/\/\*.*?\*\//g, '').trim();
        if (!trimmed.includes('{')) continue;
        const selector = trimmed.split('{', 1)[0]!.trim();
        if (!selector || selector.startsWith('@') || ['from', 'to', '0%, 100%', '50%'].includes(selector)) continue;
        expect(selector.startsWith('.katan-table-root'), `${cssFile}: ${selector}`).toBe(true);
      }
    }
  });
});
