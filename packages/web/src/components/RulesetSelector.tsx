import type { ReactNode } from 'react';
import type { ProfileView } from '@katan/protocol';
import { useT } from '../i18n/context.tsx';
import { expansionLabelIds, resolveRuleset, scenarioLabelIds, type ResolvedRuleset } from '../state/rulesets.ts';

export interface RulesetSelectorProps {
  profiles: readonly ProfileView[];
  expansionKey: string;
  scenarioKey: string;
  playerCount: number;
  /** 若呼叫端已算好 `resolveRuleset` 結果可直接傳入，避免重複計算。 */
  resolved?: ResolvedRuleset;
  capacityLimit?: number;
  /** 已有入座玩家時的最小人數（小於此人數的選項會停用）。 */
  minPlayerCount?: number;
  disabled?: boolean;
  adjustedTo?: number | null;
  onExpansionChange: (key: string) => void;
  onScenarioChange: (key: string) => void;
  onPlayerCountChange: (count: number) => void;
  /** 可選：放在三個規則選單前方的欄位（例如 standalone 建房的可見度選單）。 */
  leadingField?: ReactNode;
  /** 表單欄位 id 前綴，預設 `'room'`。 */
  idPrefix?: string;
  /** 是否顯示解析後的規則集名稱、所需實體盒與人數說明，預設 `true`。 */
  showSummary?: boolean;
}

/**
 * 三階聯動規則集選擇器：擴充組合 → 劇本／變體 → 人數。
 * standalone 建房頁與 hosted 房間頁共用同一套選項與提示。
 */
export function RulesetSelector({
  profiles,
  expansionKey,
  scenarioKey,
  playerCount,
  resolved,
  capacityLimit = Infinity,
  minPlayerCount = 0,
  disabled = false,
  adjustedTo = null,
  onExpansionChange,
  onScenarioChange,
  onPlayerCountChange,
  leadingField,
  idPrefix = 'room',
  showSummary = true,
}: RulesetSelectorProps) {
  const t = useT();
  const ruleset = resolved ?? resolveRuleset(profiles, { expansionKey, scenarioKey, playerCount }, capacityLimit);
  const chosenProfile = ruleset.profile;
  const capacityOptions = ruleset.playerCounts;
  const effectiveCapacity = ruleset.playerCount ?? capacityOptions[0] ?? playerCount;
  const joinLabels = (ids: string[]) => ids.map((id) => t(id)).join(' + ');

  return (
    <>
      <div className="form-grid">
        {leadingField}
        <div className="field">
          <label htmlFor={`${idPrefix}-expansions`}>{t('lobby.expansions')}</label>
          <select
            id={`${idPrefix}-expansions`}
            data-testid="expansion-select"
            value={ruleset.expansion?.key ?? ''}
            disabled={disabled || ruleset.expansions.length === 0}
            onChange={(event) => onExpansionChange(event.target.value)}
          >
            {ruleset.expansions.length === 0 && <option value="">{t('app.none')}</option>}
            {ruleset.expansions.map((choice) => (
              <option key={choice.key} value={choice.key}>{joinLabels(expansionLabelIds(choice))}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-scenario`}>{t('lobby.scenario')}</label>
          <select
            id={`${idPrefix}-scenario`}
            data-testid="scenario-select"
            value={ruleset.scenario?.key ?? ''}
            disabled={disabled || ruleset.scenarios.length <= 1}
            onChange={(event) => onScenarioChange(event.target.value)}
          >
            {ruleset.scenarios.length === 0 && <option value="">{t('app.none')}</option>}
            {ruleset.scenarios.map((choice) => (
              <option key={choice.key} value={choice.key}>{joinLabels(scenarioLabelIds(choice))}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-capacity`}>{t('lobby.capacity')}</label>
          <select
            id={`${idPrefix}-capacity`}
            value={effectiveCapacity}
            disabled={disabled || capacityOptions.length === 0}
            onChange={(event) => onPlayerCountChange(Number(event.target.value))}
          >
            {capacityOptions.map((count) => (
              <option key={count} value={count} disabled={count < minPlayerCount}>{count}</option>
            ))}
          </select>
        </div>
      </div>
      {showSummary && chosenProfile && (
        <p className="muted" data-testid="resolved-profile">
          {t('lobby.resolvedProfile', { profile: t(chosenProfile.labelKey) })}
          {' · '}
          {t('lobby.requiredBoxes', { boxes: chosenProfile.requiredBoxes.map((box) => t(`box.${box}`)) })}
        </p>
      )}
      {showSummary && ruleset.scenarioNarrowsPlayers && ruleset.scenarioPlayerRange && (
        <p className="muted" data-testid="scenario-player-counts">
          {t(adjustedTo !== null ? 'lobby.scenarioPlayerCountsAdjusted' : 'lobby.scenarioPlayerCounts', {
            min: ruleset.scenarioPlayerRange.min,
            max: ruleset.scenarioPlayerRange.max,
            count: adjustedTo ?? effectiveCapacity,
          })}
        </p>
      )}
      {showSummary && chosenProfile?.paired && <p className="muted">{t('lobby.pairedNote')}</p>}
    </>
  );
}
