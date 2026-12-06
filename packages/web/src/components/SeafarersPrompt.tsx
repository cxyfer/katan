import { useState } from 'react';
import { RESOURCES, type Resource } from '@katan/rules';
import { useLocale, useT } from '../i18n/context.tsx';
import { formatResourceMap } from '../i18n/format.ts';
import { seafarersHints, seafarersView } from '../board/seafarers.ts';
import { banditTargets, seafarersCitiesKnightsHints } from '../board/seafarersCitiesKnights.ts';
import { blocksNewCommands } from '../state/commands.ts';
import { followUpsHeld, nameOf as resolveName, shownBank } from '../state/table.ts';
import type { TableController } from '../state/useTable.ts';
import { NewWorldPrompt } from './NewWorldPrompt.tsx';
import { ResourceIcon } from './GameArt.tsx';
import '../styles/seafarers.css';

/**
 * Seafarers parts of the required-action prompt: the gold picker, the
 * robber-or-pirate explanation with the frame option, and the road-or-ship
 * switch for a starting settlement or Road Building. Renders nothing in base
 * games (no `hints.modules.seafarers`).
 */
export function SeafarersPrompt({ controller, hosted = false }: { controller: TableController; hosted?: boolean }) {
  const t = useT();
  const { state, actions } = controller;
  const view = state.game?.view ?? null;
  const sea = seafarersHints(view);
  const selfId = state.session?.id ?? null;
  if (!view || !sea || !selfId || followUpsHeld(state)) return null;
  const blocked = blocksNewCommands(state.command);
  const nameOf = resolveName(state);
  const pending = view.pending;
  const armed = state.selection.commandType;

  const robberMine = pending?.kind === 'moveRobber' && pending.actor === selfId;
  const knightArmed = armed === 'dev.playKnight';
  const frameOpen = banditTargets(view, sea.robberTargets, sea.pirateTargets).pirate.includes(null);
  // With Cities & Knights a knight chases one bandit only (COMB-6).
  const bandit = seafarersCitiesKnightsHints(view)?.bandit ?? null;
  // 海盜沒有任何合法目標（例如布匹產地還沒有通到部落的通路）時只提強盜。
  const pirateLocked = sea.pirateTargets.length === 0 && !frameOpen;
  // 沒有海盜的劇本（喀坦奇觀）不提海盜；其他劇本海盜暫時不能動時才說「海盜現在不能移動」。
  const noPirate = !!seafarersView(view)?.wonders;
  const banditText = knightArmed
    ? noPirate ? 'sf.bandit.knightRobberOnly' : pirateLocked ? 'sf.bandit.knightRobber' : 'sf.bandit.knight'
    : bandit === 'robber' ? 'sfck.bandit.robber' : bandit === 'pirate' ? 'sfck.bandit.pirate'
    : noPirate ? 'sf.bandit.robberOnly' : pirateLocked ? 'sf.bandit.robber' : 'sf.bandit.choose';

  const setup = view.turn.setup;
  const setupMine = !!setup && setup.stage === 'road' && view.turn.playerId === selfId;
  const freeMine = pending?.kind === 'freeRoads' && pending.actor === selfId;
  const shipChoice = (setupMine && sea.setupShips.length > 0) || (freeMine && sea.legalShips.length > 0);
  const shipArmed = armed === 'setup.placeShip' || armed === 'build.ship';
  const roadsOpen = (view.hints?.legalRoads.length ?? 0) > 0;

  return <>
    <NewWorldPrompt controller={controller} hosted={hosted} />
    {pending?.kind === 'seafarers.gold' && sea.goldRequired > 0 && (
      <GoldPicker key={`${view.seq}`} count={sea.goldRequired} bank={sea.goldBank ?? shownBank(state) ?? view.bank} disabled={blocked}
        onSubmit={(resources) => void actions.submitCommand({ type: 'gold.choose', resources }, 'play.pending.seafarers.gold')} />
    )}
    {/* 海盜巢穴：贏了海盜，從供應堆任選 1 張（沿用金礦選資源的版面，桌機與手機相同）。 */}
    {pending?.kind === 'seafarers.pirateGift' && sea.pirateGift.length > 0 && (
      <div className="prompt__body gold-picker pirate-gift" data-testid="pirate-gift">
        <p>{t('sf.pirate.gift.pick', { strength: pirateStrength(pending.data) })}</p>
        <ul className="resource-picker">
          {RESOURCES.map((resource) => (
            <li key={resource}>
              <button type="button" className="button button--chip" data-testid={`pirate-gift-${resource}`}
                disabled={blocked || !sea.pirateGift.includes(resource)}
                onClick={() => void actions.submitCommand({ type: 'pirate.gift', resource }, 'play.pending.seafarers.pirateGift')}>
                <ResourceIcon resource={resource} size={20} />{t(`resource.${resource}`)}
              </button>
            </li>
          ))}
        </ul>
      </div>
    )}
    {/* 海盜巢穴：擲出 7 之後，擲骰者可偷任一位有牌的玩家，也可以不偷。 */}
    {pending?.kind === 'seafarers.sevenSteal' && pending.responders.includes(selfId) && (
      <div className="prompt__body pirate-steal" data-testid="seven-steal">
        <p className="muted">{t('sf.seven.steal.pick')}</p>
        <ul className="resource-picker" data-testid="seven-steal-candidates">
          {sea.sevenSteal.map((candidate) => (
            <li key={candidate}>
              <button type="button" className="button" data-testid={`seven-steal-${candidate}`} disabled={blocked}
                onClick={() => void actions.submitCommand({ type: 'seven.steal', victim: candidate }, 'play.pending.seafarers.sevenSteal')}>
                {nameOf(candidate)}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="button" data-testid="seven-steal-skip" disabled={blocked}
          onClick={() => void actions.submitCommand({ type: 'seven.steal', victim: null }, 'play.pending.seafarers.sevenSteal')}>
          {t('sf.seven.steal.skip')}
        </button>
      </div>
    )}
    {pending?.kind === 'seafarers.harbor' && sea.harborChoices.harbors.length > 0 && (
      <div className="prompt__body harbor-choice" data-testid="harbor-choice">
        <p className="muted" data-testid="harbor-choice-text">{t(sea.harborChoices.harbors.length > 1 ? 'sf.harbor.pick' : 'sf.harbor.choose')}</p>
        {/* 暫存了不同種港口時先選種類（只有一種時棋盤自動進入選邊）。 */}
        {sea.harborChoices.harbors.length > 1 && (
          <ul className="resource-picker">
            {sea.harborChoices.harbors.map((type) => {
              const port = t(type === 'generic' ? 'sf.gift.port.generic' : 'sf.gift.port.resource', { resource: t(`resource.${type}`) });
              return (
                <li key={type}>
                  <button type="button" className="button button--chip" data-testid={`harbor-type-${type}`} disabled={blocked}
                    aria-pressed={state.selection.commandType === 'harbor.place' && state.selection.extra?.harbor === type}
                    onClick={() => actions.selectTarget({ kind: 'edge', index: null, commandType: 'harbor.place', labelId: 'sf.harbor.place', extra: { harbor: type }, targetsKey: 'harbor.place' })}>
                    {t('sf.harbor.type', { port })}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    )}
    {(robberMine || knightArmed) && (
      <div className="prompt__body bandit-choice" data-testid="bandit-choice">
        <p className="muted" data-testid="bandit-choice-text">{t(banditText)}</p>
        {frameOpen && (
          <button type="button" className="button" data-testid="pirate-to-frame" disabled={blocked}
            onClick={() => void actions.submitCommand(knightArmed ? { type: 'dev.playKnight', hex: null } : { type: 'pending.moveRobber', hex: null }, 'sf.pirate.frame')}>
            {t('sf.pirate.frame')}
          </button>
        )}
      </div>
    )}
    {shipChoice && (
      <div className="prompt__body ship-choice" data-testid="ship-choice">
        {setupMine && <p className="muted">{t('sf.setup.choice')}</p>}
        {shipArmed
          ? roadsOpen && <button type="button" className="button" data-testid="choose-road" onClick={() => actions.cancelSelection()}>{t('sf.setup.roadInstead')}</button>
          : <button type="button" className="button" data-testid="choose-ship"
              onClick={() => actions.selectTarget({ kind: 'edge', index: null, commandType: setupMine ? 'setup.placeShip' : 'build.ship', labelId: 'sf.build.ship' })}>
              {t('sf.setup.shipInstead')}
            </button>}
      </div>
    )}
  </>;
}

/** 贏了海盜的選牌 frame 帶的海盜戰力（`data.strength`，公開）。 */
function pirateStrength(data: Record<string, unknown>): number {
  return typeof data.strength === 'number' ? data.strength : 0;
}

/**
 * Picks `count` resources of the player's choice, never more than the bank holds.
 * `bank` is the gold supply hint (`min(supply, count)` per resource), not the
 * public bank, which stops at two (#137).
 */
function GoldPicker({ count, bank, disabled, onSubmit }: {
  count: number; bank: Record<Resource, number>; disabled: boolean; onSubmit: (resources: Resource[]) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [picked, setPicked] = useState<Resource[]>([]);
  const left = (resource: Resource) => bank[resource] - picked.filter((entry) => entry === resource).length;
  const tally: Partial<Record<Resource, number>> = {};
  for (const resource of picked) tally[resource] = (tally[resource] ?? 0) + 1;
  return (
    <div className="prompt__body gold-picker" data-testid="gold-picker">
      <p>{t('sf.gold.pick', { count })}</p>
      <ul className="resource-picker">
        {RESOURCES.map((resource) => (
          <li key={resource}>
            <button type="button" className="button button--chip" data-testid={`gold-${resource}`}
              disabled={disabled || picked.length >= count || left(resource) <= 0}
              aria-label={t('sf.gold.add', { resource: t(`resource.${resource}`), left: left(resource) })}
              onClick={() => setPicked([...picked, resource])}>
              <ResourceIcon resource={resource} size={20} />{t(`resource.${resource}`)}
            </button>
          </li>
        ))}
      </ul>
      <p className="muted" data-testid="gold-selected">
        {picked.length > 0 ? t('sf.gold.chosen', { resources: formatResourceMap(locale, tally) }) : t('sf.gold.none')}
      </p>
      <div className="gold-picker__actions">
        <button type="button" className="button" data-testid="gold-clear" disabled={picked.length === 0} onClick={() => setPicked([])}>
          {t('sf.gold.clear')}
        </button>
        <button type="button" className="button button--primary" data-testid="gold-confirm"
          disabled={disabled || picked.length !== count} onClick={() => onSubmit(picked)}>
          {t('sf.gold.confirm')}
        </button>
      </div>
    </div>
  );
}
