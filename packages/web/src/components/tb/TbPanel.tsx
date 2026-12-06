import { shownTradersBarbarians } from '../../state/table.ts';
import type { ComponentType } from 'react';
import { getProfile } from '@katan/rules';
import { useT } from '../../i18n/context.tsx';
import type { TableController } from '../../state/useTable.ts';
import { BarbariansSection } from './BarbariansSection.tsx';
import { CoinsSection } from './CoinsSection.tsx';
import { FishingSection } from './FishingSection.tsx';
import { RiversSection } from './RiversSection.tsx';
import { TradersSection } from './TradersSection.tsx';
import { TrainsSection } from './TrainsSection.tsx';
import { HarborsSection } from './HarborsSection.tsx';
import { hasTbPanelContent, tbPart } from './model.ts';
import '../../styles/traders-barbarians.css';

export { hasTbPanelContent };

/** Sections per T&B part id, shown when the game's projection has that part. */
const SECTIONS: readonly [string, ComponentType<{ controller: TableController }>][] = [
  ['tb-fishing', FishingSection],
  ['tb-rivers', RiversSection],
  ['tb-merchant-trains', TrainsSection],
  ['tb-barbarian-attack', BarbariansSection],
  ['tb-traders-barbarians', TradersSection],
  ['tb-coins', CoinsSection],
  ['harbors', HarborsSection],
];

/** Scenario/variant status and actions for Traders & Barbarians games. */
export function TbPanel({ controller }: { controller: TableController }) {
  const t = useT();
  const view = shownTradersBarbarians(controller.state) ?? controller.state.game?.view;
  if (!view || !hasTbPanelContent(view)) return null;
  const sections = SECTIONS.filter(([part]) => tbPart(view, part) !== null);
  if (sections.length === 0) return null;
  return (
    <section className="panel tb-panel" aria-labelledby="tb-panel-heading" data-testid="tb-panel">
      <h2 id="tb-panel-heading">{t('expansion.tradersBarbarians')}</h2>
      {sections.map(([part, Section]) => <Section key={part} controller={controller} />)}
    </section>
  );
}

/** Rule summaries for the help panel: the scenario first, then its variants. */
export function TbHelp({ controller, profileId: profileIdProp }: { controller?: TableController; profileId?: string }) {
  const t = useT();
  const view = controller ? (shownTradersBarbarians(controller.state) ?? controller.state.game?.view) : undefined;
  const resolvedProfileId = profileIdProp ?? view?.profileId;
  const profile = resolvedProfileId ? getProfile(resolvedProfileId) : undefined;
  if (!profile || !profile.expansions.includes('tradersBarbarians')) return null;
  const ids = [...(profile.scenario ? [profile.scenario] : []), ...profile.variants];
  return (
    <div className="tb-help" data-testid="tb-help">
      <h3>{t('expansion.tradersBarbarians')}</h3>
      {ids.map((id) => (
        <p key={id}><strong>{t(profile.scenario === id ? `scenario.${id}` : `variant.${id}`)}</strong> — {t(`tb.help.${id}`)}</p>
      ))}
    </div>
  );
}
