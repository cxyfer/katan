// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COMMAND_ERROR_CODES, createPlayerStats } from '@katan/rules';
import type { GameEvent } from '@katan/protocol';
import { makeRng, rngStateFromSeed, seedFromString } from '@platform/game-sdk';
import { interpolate, type Locale, type TableSeat } from '@platform/ui-kit';
import { resolvePortalTarget } from '@katan/web/hosted';
import katanEntry, { katanClient } from '../src/client.ts';
import { KATAN_MESSAGES } from '../src/messages.ts';
import { GAME_ID, RULESET_BASE, katanModule } from '../src/module.ts';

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
      {
        rulesetId: RULESET_BASE,
        seats: seats.map((s) => ({ seat: s.seat, name: s.name })),
        options: { setupMode: 'variable', orderMode: 'join' },
      },
      makeRng(rngStateFromSeed(seedFromString('client-render-test'))),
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

    // Portal helper 在託管環境應定位到 .katan-table-root 而非 document.body
    expect(resolvePortalTarget(root)).toBe(root);
    expect(resolvePortalTarget(null)).toBe(root);
  });

  it('falls back to document.body in standalone mode (no .katan-table-root)', () => {
    render(<div data-testid="standalone-anchor" />);
    const anchor = screen.getByTestId('standalone-anchor');
    expect(resolvePortalTarget(anchor)).toBe(document.body);
  });

  it('renders RulesHelp, ResultsSummary, summary, and formatStat cleanly', () => {
    const t = makeTranslator('en');
    const state = katanModule.setup(
      {
        rulesetId: RULESET_BASE,
        seats: [
          { seat: 0, name: 'Alice' },
          { seat: 1, name: 'Bob' },
          { seat: 2, name: 'Carol' },
        ],
        options: { setupMode: 'variable', orderMode: 'join' },
      },
      makeRng(rngStateFromSeed(seedFromString('summary-test'))),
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

    const { container } = render(
      <>
        <katanClient.RulesHelp locale="en" t={t} />
        <katanClient.ResultsSummary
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

    expect(screen.getByTestId('katan-rules-help')).toBeTruthy();
    const results = screen.getByTestId('katan-results-summary');
    expect(results.classList.contains('katan-table-root')).toBe(true);
    expect(results.classList.contains('katan-table-root--summary')).toBe(true);
    expect(results.textContent).toContain('Alice wins (10 VP)');
    expect(container.querySelector('[data-testid="game-stats"]')).toBeTruthy();
  });
});
