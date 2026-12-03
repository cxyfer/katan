import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GameTools } from '../src/components/GameTools.tsx';
import { hasTbPanelContent, TbPanel } from '../src/components/tb/TbPanel.tsx';
import { hasTbPanelContent as hasTbPanelContentFromModel } from '../src/components/tb/model.ts';
import { LocaleProvider } from '../src/i18n/context.tsx';
import { makeSnapshot, makeView } from '../src/test/fixtures.ts';
import { tbController, tbState } from './tb-helpers.tsx';

const SCENARIO_PROFILES = [
  'tb-fishing-2025',
  'tb-rivers-2025',
  'tb-merchant-trains-2025',
  'tb-barbarian-attack-2025',
  'tb-traders-barbarians-2025',
] as const;

describe('T&B scenario tab visibility', () => {
  it('detects panel content accurately for base, variants and all 5 scenarios', () => {
    expect(hasTbPanelContent).toBe(hasTbPanelContentFromModel);
    expect(hasTbPanelContent(null)).toBe(false);
    expect(hasTbPanelContent(undefined)).toBe(false);
    expect(hasTbPanelContent(makeView())).toBe(false);

    const friendlyRobber = tbController(tbState('tb-friendly-robber-2025')).state.game!.view;
    expect(hasTbPanelContent(friendlyRobber)).toBe(false);

    const emptyNullSlot = makeView();
    emptyNullSlot.profileId = 'tb-fishing-2025';
    emptyNullSlot.modules = { tradersBarbarians: { 'tb-fishing': null } };
    expect(hasTbPanelContent(emptyNullSlot)).toBe(false);

    const harborsOnly = tbController(tbState('tb-harbors-2025')).state.game!.view;
    expect(hasTbPanelContent(harborsOnly)).toBe(true);

    const comboHarbors = tbController(tbState('tb-friendly-robber-harbors-2025')).state.game!.view;
    expect(hasTbPanelContent(comboHarbors)).toBe(true);

    for (const profileId of SCENARIO_PROFILES) {
      const view = tbController(tbState(profileId)).state.game!.view;
      expect(hasTbPanelContent(view), profileId).toBe(true);
    }
  });

  it('hides the scenario tab and renders no TbPanel when only Friendly Robber is active', () => {
    const controller = tbController(tbState('tb-friendly-robber-2025'));
    render(
      <LocaleProvider locale="en">
        <GameTools controller={controller} />
        <TbPanel controller={controller} />
      </LocaleProvider>,
    );
    expect(screen.queryByTestId('tool-tab-scenario')).toBeNull();
    expect(screen.queryByTestId('tool-panel-scenario')).toBeNull();
    expect(screen.queryByTestId('tb-panel')).toBeNull();
  });

  it.each(['tb-harbors-2025', ...SCENARIO_PROFILES])('shows the scenario tab and panel content for %s', (profileId) => {
    const controller = tbController(tbState(profileId));
    render(
      <LocaleProvider locale="en">
        <GameTools controller={controller} />
      </LocaleProvider>,
    );
    const tab = screen.getByTestId('tool-tab-scenario');
    fireEvent.click(tab);
    expect(screen.getByTestId('tool-panel-scenario').hidden).toBe(false);
    expect(screen.getByTestId('tb-panel')).toBeTruthy();
  });

  it('resets tool to null if the scenario tab was open when panel content disappears', () => {
    const harborsController = tbController(tbState('tb-harbors-2025'));
    const { container, rerender } = render(
      <LocaleProvider locale="en">
        <GameTools controller={harborsController} />
      </LocaleProvider>,
    );

    fireEvent.click(screen.getByTestId('tool-tab-scenario'));
    expect(container.querySelector('.game-tools')?.getAttribute('data-open')).toBe('true');

    const friendlyController = tbController(tbState('tb-friendly-robber-2025'));
    rerender(
      <LocaleProvider locale="en">
        <GameTools controller={friendlyController} />
      </LocaleProvider>,
    );
    expect(screen.queryByTestId('tool-tab-scenario')).toBeNull();
    expect(container.querySelector('.game-tools')?.getAttribute('data-open')).toBe('false');
    expect(container.querySelector('.game-tools__surface')?.hasAttribute('hidden')).toBe(true);

    // 切回有內容的劇本時，先前被重設的面板不應自動重新打開。
    const baseReset = makeSnapshot(tbController(tbState('tb-harbors-2025')).state.game!.view);
    harborsController.state.game = baseReset;
    rerender(
      <LocaleProvider locale="en">
        <GameTools controller={harborsController} />
      </LocaleProvider>,
    );
    expect(screen.getByTestId('tool-tab-scenario').getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('.game-tools')?.getAttribute('data-open')).toBe('false');
  });
});
