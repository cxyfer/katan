import { describe, expect, it } from 'vitest';
import {
  ERROR_MESSAGE_IDS,
  EVENT_MESSAGE_IDS,
  REQUIRED_MESSAGE_IDS,
  catalogs,
} from '../src/i18n/catalogs.ts';
import {
  ERROR_MESSAGE_IDS as PROTOCOL_ERROR_IDS,
  EVENT_MESSAGE_IDS as PROTOCOL_EVENT_IDS,
  REQUIRED_MESSAGE_IDS as PROTOCOL_REQUIRED_IDS,
} from '@katan/protocol';
import { asLocale, detectLocale, hasMessage, interpolate, t } from '../src/i18n/index.ts';
import { translateEvent, translateNotice } from '../src/i18n/events.ts';
import { makeEvent } from '../src/test/fixtures.ts';

describe('catalog parity', () => {
  it('zh-Hant and en expose exactly the same key set', () => {
    const zh = Object.keys(catalogs['zh-Hant']).sort();
    const en = Object.keys(catalogs.en).sort();
    expect(zh.length).toBeGreaterThan(200);
    expect(zh).toEqual(en);
  });

  it('every catalogued template is non-empty in both locales', () => {
    for (const locale of ['zh-Hant', 'en'] as const) {
      for (const [key, value] of Object.entries(catalogs[locale])) {
        expect(value.trim().length, `${locale}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('shows the Katan name, never the trademarked one, in both locales', () => {
    // 訊息 id 沿用舊拼法（已存進房間與對局資料），這裡只檢查玩家看得到的文字。
    for (const locale of ['zh-Hant', 'en'] as const) {
      for (const [key, value] of Object.entries(catalogs[locale])) {
        expect(value, `${locale}:${key}`).not.toMatch(/catan|卡坦/i);
      }
    }
  });

  it('covers every id in the protocol’s derived ERROR_MESSAGE_IDS list', () => {
    expect(PROTOCOL_ERROR_IDS.length).toBeGreaterThanOrEqual(20);
    for (const id of PROTOCOL_ERROR_IDS) {
      expect(id.startsWith('error.'), `unexpected id shape: ${id}`).toBe(true);
      expect(hasMessage('zh-Hant', id), `zh-Hant missing ${id}`).toBe(true);
      expect(hasMessage('en', id), `en missing ${id}`).toBe(true);
    }
  });

  it('covers every id in the protocol’s derived EVENT_MESSAGE_IDS list', () => {
    expect(PROTOCOL_EVENT_IDS.length).toBeGreaterThanOrEqual(30);
    for (const id of PROTOCOL_EVENT_IDS) {
      expect(id.startsWith('event.'), `unexpected id shape: ${id}`).toBe(true);
      expect(hasMessage('zh-Hant', id), `zh-Hant missing ${id}`).toBe(true);
      expect(hasMessage('en', id), `en missing ${id}`).toBe(true);
    }
  });

  it('re-exports the protocol lists and adds only client-side extras', () => {
    expect(EVENT_MESSAGE_IDS).toEqual(PROTOCOL_EVENT_IDS);
    for (const id of PROTOCOL_ERROR_IDS) expect(ERROR_MESSAGE_IDS).toContain(id);
    expect(ERROR_MESSAGE_IDS).toContain('error.E_NETWORK');
    for (const id of REQUIRED_MESSAGE_IDS) {
      expect(hasMessage('zh-Hant', id), `zh-Hant missing ${id}`).toBe(true);
      expect(hasMessage('en', id), `en missing ${id}`).toBe(true);
    }
  });

  it('renders every service-owned id, including lobby blockers', () => {
    // The server authors its own notices and rejections; a missing key here
    // previously showed a raw id such as `blocker.seats` to players.
    expect(PROTOCOL_REQUIRED_IDS.length).toBeGreaterThanOrEqual(90);
    for (const id of PROTOCOL_REQUIRED_IDS) {
      expect(hasMessage('zh-Hant', id), `zh-Hant missing ${id}`).toBe(true);
      expect(hasMessage('en', id), `en missing ${id}`).toBe(true);
      const params = { capacity: 4, min: 3, playerCount: 4, seated: 2, players: ['A', 'B'], field: 'x', max: 6, seatedCount: 1, profileId: 'base-2025', color: 'red', seatedPlayers: 1, code: 'E_X' };
      expect(t('en', id, params)).not.toBe(id);
      expect(t('zh-Hant', id, params)).not.toBe(id);
    }
  });

  it('renders every catalogued rule event as a real sentence in both locales', () => {
    for (const id of EVENT_MESSAGE_IDS) {
      expect(t('en', id, {})).not.toBe(id);
      expect(t('zh-Hant', id, {})).not.toBe(id);
    }
  });
});

describe('t()', () => {
  it('interpolates named parameters and leaves unknown slots visible', () => {
    expect(interpolate('a {b} c', { b: 3 })).toBe('a 3 c');
    expect(interpolate('a {b} c', {})).toBe('a {b} c');
  });

  it('falls back to the default locale and finally to the id', () => {
    expect(t('en', 'app.title')).toBe('Katan Table');
    expect(t('zh-Hant', 'app.title')).toBe('喀坦桌遊桌');
    expect(t('en', 'not.a.real.key')).toBe('not.a.real.key');
  });

  it('renders a real sentence for an event in both locales', () => {
    const event = makeEvent(4, 'build.road', { playerId: 'p1', edge: 41, free: false });
    const nameOf = (id: string) => (id === 'p1' ? 'Alex' : id);
    const en = translateEvent('en', event, nameOf);
    const zh = translateEvent('zh-Hant', event, nameOf);
    expect(en.unknown).toBe(false);
    expect(en.messageId).toBe('event.build.road');
    expect(en.text).toContain('41');
    expect(zh.text).toContain('41');
    expect(zh.text).not.toBe(en.text);
  });

  it('renders the newly added game.abandoned event without a raw parameter', () => {
    const translated = translateEvent('en', makeEvent(9, 'game.abandoned', { reason: 'abandoned' }), (id) => id);
    expect(translated.unknown).toBe(false);
    expect(translated.text).toBe('The game was abandoned: Ended without a winner.');
  });

  it('localizes paired 5–6 setup modes in game.created so legacy and official boards stay distinct', () => {
    const fixedZh = translateEvent('zh-Hant', makeEvent(1, 'game.created', {
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      profileId: 'base-paired-2025',
      setupMode: 'fixed',
    }), (id) => id);
    const officialZh = translateEvent('zh-Hant', makeEvent(1, 'game.created', {
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      profileId: 'base-paired-2025',
      setupMode: 'official',
    }), (id) => id);
    expect(fixedZh.text).toContain('延伸 5–6 人版圖（固定）');
    expect(officialZh.text).toContain('官方 5–6 人版圖（對稱）');

    const officialEn = translateEvent('en', makeEvent(1, 'game.created', {
      playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      profileId: 'base-paired-2025',
      setupMode: 'official',
    }), (id) => id);
    expect(officialEn.text).toContain('Official 5–6 board (symmetric)');
  });

  it('explains why an offer expired in the reader\'s language', () => {
    const suspended = makeEvent(11, 'trade.expired', { offerId: 'offer-1', reason: 'suspended' });
    expect(translateEvent('en', suspended, (id) => id).text).toBe('An offer expired (the table was paused).');
    expect(translateEvent('zh-Hant', suspended, (id) => id).text).toBe('有提案已逾期（全桌已暫停）。');
    for (const reason of ['window', 'withdrawn', 'gameOver']) {
      const text = translateEvent('zh-Hant', makeEvent(12, 'trade.expired', { reason }), (id) => id).text;
      expect(text).not.toContain(reason);
    }
  });

  it('renders a bank shortage with the dice total, not as a shortfall amount', () => {
    const event = makeEvent(10, 'production.starved', { hex: 4, resource: 'ore', total: 6 });
    expect(translateEvent('en', event, (id) => id).text).toBe(
      'Roll of 6: the bank is short of Ore, so hex 4 paid nothing.',
    );
    expect(translateEvent('zh-Hant', event, (id) => id).text).toBe('擲出 6：銀行的礦石不足，六角格 4 本次不發放。');
  });

  it.each([
    ['trade.offered', { from: 'p1', to: 'p2', give: {}, want: { ore: 1 }, giveGoods: { gold: 2 } }],
    ['trade.revised', { revision: 2, give: { lumber: 1 }, want: {}, giveGoods: { gold: 2 } }],
    ['trade.completed', { from: 'p1', to: 'p2', give: { lumber: 1 }, want: {}, giveGoods: { gold: 2 } }],
  ] as const)('includes module goods in %s events in both locales', (type, params) => {
    const event = makeEvent(11, type, params);
    const en = translateEvent('en', event, (id) => id);
    const zh = translateEvent('zh-Hant', event, (id) => id);

    expect(en.text).toContain('2×Gold');
    expect(zh.text).toContain('2×金幣');
    if (type !== 'trade.offered') {
      expect(en.text).toContain('1×Lumber');
      expect(zh.text).toContain('1×木材');
    }
  });

  it.each(['trade.offered', 'trade.revised', 'trade.completed'])('keeps C&K commodities and module goods in %s text', (type) => {
    const event = makeEvent(12, type, {
      from: 'p1', to: 'p2', revision: 2,
      give: { paper: 1, cloth: 2 }, want: { coin: 3 },
      giveGoods: { gold: 4 }, wantGoods: { gold: 5 },
    });
    for (const locale of ['en', 'zh-Hant'] as const) {
      const translated = translateEvent(locale, event, (id) => id);
      expect(translated.params.give).toContain(`1×${t(locale, 'resource.paper')}`);
      expect(translated.params.give).toContain(`2×${t(locale, 'resource.cloth')}`);
      expect(translated.params.give).toContain(`4×${t(locale, 'tb.trade.goodName.gold')}`);
      expect(translated.params.want).toContain(`3×${t(locale, 'resource.coin')}`);
      expect(translated.params.want).toContain(`5×${t(locale, 'tb.trade.goodName.gold')}`);
      expect(translated.text).not.toContain('resource.');
      expect(translated.text).not.toContain('tb.trade.');
    }
  });

  it('never leaks a raw message id for an unknown error code', () => {
    expect(translateNotice('en', { messageId: 'error.E_TOTALLY_NEW' })).toContain('E_TOTALLY_NEW');
    expect(translateNotice('en', { messageId: 'error.E_ILLEGAL_TARGET' })).toBe(
      'That target is not legal.',
    );
    expect(translateNotice('en', null)).toBe('');
  });
});

describe('locale detection', () => {
  it('prefers the first supported browser language', () => {
    expect(detectLocale(['en-GB', 'zh-TW'])).toBe('en');
    expect(detectLocale(['zh-HK'])).toBe('zh-Hant');
    expect(detectLocale(['zh-CN'])).toBe('zh-Hant');
  });

  it('falls back to Traditional Chinese for unsupported languages', () => {
    expect(detectLocale(['fr-FR', 'de'])).toBe('zh-Hant');
    expect(detectLocale([])).toBe('zh-Hant');
    expect(detectLocale(undefined)).toBe('zh-Hant');
  });

  it('narrows persisted values and rejects anything else', () => {
    expect(asLocale('en')).toBe('en');
    expect(asLocale('zh-Hant')).toBe('zh-Hant');
    expect(asLocale('ja')).toBeNull();
    expect(asLocale(7)).toBeNull();
  });
});

describe('per-module catalogs', () => {
  it('keep locale parity and never redefine a base key', async () => {
    const { MODULE_CATALOGS, en, zhHant } = await import('../src/i18n/catalogs.ts');
    expect(Object.keys(MODULE_CATALOGS).sort()).toEqual(['citiesKnights', 'explorersPirates', 'seafarers', 'seafarersCitiesKnights', 'tradersBarbarians']);
    const seen = new Set<string>();
    for (const [id, catalog] of Object.entries(MODULE_CATALOGS)) {
      expect(Object.keys(catalog.en).sort(), id).toEqual(Object.keys(catalog['zh-Hant']).sort());
      for (const key of Object.keys(catalog.en)) {
        expect(key in en || key in zhHant, `${id} redefines ${key}`).toBe(false);
        expect(seen.has(key), `${key} defined by two modules`).toBe(false);
        seen.add(key);
      }
    }
  });
});
