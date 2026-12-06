import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  GAME_ORDER_MODES,
  POLICY_BOUNDS,
  type ApiError,
  type BotLevel,
  type GameOrderMode,
  type RoomPolicy,
} from '@katan/protocol';
import type { SetupMode } from '@katan/rules';
import { useT } from '../i18n/context.tsx';
import { botsEnabled, DEFAULT_BOT_LEVEL, offeredBotLevels, pickBotLevel, profileAllowsBots } from '../state/bots.ts';
import { BotBadge } from './BotBadge.tsx';
import { Dialog } from './Dialog.tsx';
import { LanguageSwitch } from './LanguageSwitch.tsx';
import { SoundSettings } from './SoundSettings.tsx';
import { GameBrand, GameIcon, PregameScene } from './GameArt.tsx';
import { PolicyProposalPanel } from './PolicyProposalPanel.tsx';
import type { ScreenProps } from './props.ts';

const COLORS = ['red', 'blue', 'orange', 'white', 'green', 'brown'] as const;

/** 同時提供官方 5–6 人版圖與舊版延伸版圖時，明確區分兩種版圖的標籤。 */
function setupModeLabelKey(mode: SetupMode, hasOfficial56: boolean): string {
  if (hasOfficial56 && mode === 'fixed') return 'lobby.setupMode.pairedFixed';
  if (hasOfficial56 && mode === 'variable') return 'lobby.setupMode.pairedVariable';
  return `lobby.setupMode.${mode}`;
}

/** 同時提供官方 5–6 人版圖時，依目前選項顯示對應的版圖結構說明。 */
function setupModeNoteKey(mode: SetupMode, hasOfficial56: boolean): string | null {
  if (!hasOfficial56) return null;
  if (mode === 'official') return 'lobby.setupModeNote.official';
  if (mode === 'variable') return 'lobby.setupModeNote.pairedVariable';
  return 'lobby.setupModeNote.pairedFixed';
}


/**
 * Lobby (docs/SPEC.md §4.2, §5.8).
 *
 * - only the host can change settings or start, and start is disabled with the
 *   server's own blockers rather than a client guess;
 * - before start a policy change applies, after start it becomes a proposal
 *   that needs every seat's consent;
 * - host transfer is displayed from `RoomView.hostId`;
 * - 開局前房主可從空位加入電腦座位，逐一設定名稱與難度；電腦座位永遠已準備，
 *   不顯示準備與連線狀態。
 */
export function LobbyScreen({ controller }: ScreenProps) {
  const t = useT();
  const { state, actions } = controller;
  const room = state.room;
  const [policyDraft, setPolicyDraft] = useState<RoomPolicy | null>(null);
  const [capacityDraft, setCapacityDraft] = useState<number | null>(null);
  const [setupDraft, setSetupDraft] = useState<SetupMode | null>(null);
  const [orderDraft, setOrderDraft] = useState<GameOrderMode | null>(null);
  const [copied, setCopied] = useState(false);
  const [botLevel, setBotLevel] = useState<BotLevel>(DEFAULT_BOT_LEVEL);
  // 請求進行中停用按鈕，避免連點加入多個電腦。
  const [botBusy, setBotBusy] = useState(false);
  const [botDialogOpen, setBotDialogOpen] = useState(false);
  const [botName, setBotName] = useState('');
  const [botError, setBotError] = useState<ApiError | null>(null);
  // 穩定的 onClose：Dialog 會在 onClose 變動時重新接管焦點。
  const closeBotDialog = useCallback(() => setBotDialogOpen(false), []);
  const selfId = state.session?.id ?? null;
  const canManageBots = room !== null && room.hostId === selfId && room.status === 'lobby';
  const offerBots = canManageBots && botsEnabled(state.config);
  const profile = room ? state.profiles.find((item) => item.id === room.profileId) : undefined;
  const capacityLimit = state.config?.limits.roomCapacityMax ?? Infinity;
  // Only counts the ruleset and deployment allow, never below the seated players.
  const capacityOptions = useMemo(
    () =>
      room
        ? Array.from(new Set([...(profile?.playerCounts ?? []), room.capacity]))
            .filter((count) => count >= room.members.length && count <= capacityLimit)
            .sort((a, b) => a - b)
        : [],
    [profile, room?.capacity, room?.members.length, capacityLimit],
  );
  useEffect(() => {
    setCapacityDraft(null);
    setSetupDraft(null);
    setOrderDraft(null);
    setPolicyDraft(null);
  }, [room?.id]);
  useEffect(() => {
    if (capacityDraft !== null && (!capacityOptions.includes(capacityDraft) || capacityDraft === room?.capacity)) {
      setCapacityDraft(null);
    }
  }, [capacityDraft, capacityOptions, room?.capacity]);
  useEffect(() => {
    if (setupDraft !== null && setupDraft === room?.setupMode) {
      setSetupDraft(null);
    }
  }, [setupDraft, room?.setupMode]);
  useEffect(() => {
    if (orderDraft !== null && orderDraft === room?.orderMode) {
      setOrderDraft(null);
    }
  }, [orderDraft, room?.orderMode]);
  // 房間在對話框開著時坐滿或開局，就收起對話框，避免它之後又自己冒出來。
  useEffect(() => {
    if (botDialogOpen && !offerBots) {
      setBotDialogOpen(false);
      setBotError(null);
    }
  }, [botDialogOpen, offerBots]);

  if (!room) {
    return (
      <main className="screen" id="main">
        <p className="muted">{t('app.loading')}</p>
      </main>
    );
  }

  const isHost = room.hostId === selfId;
  const selfMember = room.members.find((member) => member.playerId === selfId) ?? null;
  const takenColors = new Set(room.members.map((member) => member.color));
  const policy = policyDraft ?? room.policy;
  const host = room.members.find((member) => member.playerId === room.hostId) ?? null;
  const occupiedSeats = new Set(room.members.map((member) => member.seat));
  const emptySeats = Array.from({ length: room.capacity }, (_, seat) => seat)
    .filter((seat) => !occupiedSeats.has(seat));
  const desiredCapacity = capacityDraft ?? room.capacity;
  // A join can invalidate a pending value; fall back to the first legal count.
  const selectedCapacity = capacityOptions.includes(desiredCapacity)
    ? desiredCapacity
    : (capacityOptions[0] ?? room.capacity);
  // 只列出規則集允許的佈局模式，並保留房間目前的值。
  const setupOptions = Array.from(new Set<SetupMode>([...(profile?.setupModes ?? ['fixed', 'variable']), room.setupMode]));
  const hasOfficial56 = setupOptions.includes('official');
  const selectedSetupMode = setupDraft !== null && setupOptions.includes(setupDraft) ? setupDraft : room.setupMode;
  const setupNoteKey = setupModeNoteKey(selectedSetupMode, hasOfficial56);
  const selectedOrderMode = orderDraft ?? room.orderMode;
  const settingsDirty =
    selectedCapacity !== room.capacity ||
    selectedSetupMode !== room.setupMode ||
    selectedOrderMode !== room.orderMode;
  // 避免房主切了佈局模式卻忘記保存就直接開局，導致開成舊的版圖。
  const startBlockers = isHost && settingsDirty
    ? [...room.startBlockers, { messageId: 'lobby.settings.unsavedBlocker' }]
    : room.startBlockers;
  const canStart = isHost && startBlockers.length === 0;

  const setPolicyField = <K extends keyof RoomPolicy>(key: K, value: RoomPolicy[K]) => {
    setPolicyDraft({ ...policy, [key]: value });
  };

  const botLevels = offeredBotLevels(state.config, profile);
  const chosenBotLevel = pickBotLevel(botLevels, botLevel);
  const roomFull = room.members.length >= room.capacity;
  const profileBots = profileAllowsBots(profile);
  // 伺服器有困難、這個規則組合卻沒有時說明原因，免得選項看起來像是不見了。
  const hardBaseOnly = profileBots && offeredBotLevels(state.config).includes('hard') && !botLevels.includes('hard');
  const addBotNote = !profileBots ? 'lobby-bots-unsupported' : roomFull ? 'lobby-bots-full' : undefined;
  const runBotAction = (work: () => Promise<unknown>) => {
    setBotBusy(true);
    void work().finally(() => setBotBusy(false));
  };
  const openBotDialog = () => {
    setBotName('');
    setBotError(null);
    setBotDialogOpen(true);
    // 對話框聚焦面板後，再把焦點移到名稱輸入，讓鍵盤使用者可直接輸入。
    requestAnimationFrame(() => document.getElementById('bot-name')?.focus());
  };
  const submitBot = async () => {
    setBotBusy(true);
    const error = await actions.addBot(chosenBotLevel, botName);
    setBotBusy(false);
    if (error) {
      setBotError(error);
      return;
    }
    setBotDialogOpen(false);
    setBotName('');
  };

  return (
    <main className="screen screen--lobby pregame" id="main">
      <PregameScene />
      <header className="pregame__topbar">
        <GameBrand compact />
        <div className="pregame__topbar-end">
          <SoundSettings />
          <LanguageSwitch onChange={actions.setLocale} />
        </div>
      </header>

      <div className="lobby__layout">
        <div className="lobby__heading">
          <h1 className="lobby__title">{t('island.lobby.title')}</h1>
          <p className="lobby__description">{t('island.lobby.description')}</p>
          <ul className="lobby__summary" aria-label={t('lobby.rulesSummary')}>
            <li><GameIcon name="book" size={15} />{t(`profile.${room.profileId}`)}</li>
            <li><GameIcon name="compass" size={15} />{t(`lobby.roomStatus.${room.status}`)}</li>
            <li><GameIcon name="mountain" size={15} />{t(setupModeLabelKey(room.setupMode, hasOfficial56))}</li>
            <li><GameIcon name="flag" size={15} />{t('lobby.orderModeSummary', { mode: t(`lobby.orderMode.${room.orderMode}`) })}</li>
            <li><GameIcon name={room.visibility === 'public' ? 'globe' : 'key'} size={15} />{t('lobby.visibility.' + room.visibility)}</li>
          </ul>
        </div>

        <div className="lobby__main">
          <section className="plaque lobby-players" aria-labelledby="seats-heading">
            <div className="section-heading">
              <span className="section-heading__icon"><GameIcon name="users" size={25} /></span>
              <div className="section-heading__copy"><h2 id="seats-heading">{t('lobby.members')}</h2></div>
              <span className="lobby__seat-count">{room.members.length}/{room.capacity}</span>
            </div>
            <div className="lobby__seats">
              <ul className="seat-list lobby__occupied" data-testid="lobby-seats">
                {room.members.map((member) => (
                  <li
                    key={member.playerId}
                    className={`seat lobby-seat lobby-seat--${member.color}${member.bot ? ' lobby-seat--bot' : member.ready ? ' lobby-seat--ready' : ''}${member.self ? ' lobby-seat--self' : ''}`}
                    data-testid={`member-${member.seat}`}
                    data-bot={member.bot ? 'true' : undefined}
                  >
                    <span className="lobby-seat__avatar" aria-hidden="true">
                      {member.bot
                        ? <GameIcon name="bot" size={26} />
                        : Array.from(member.nickname.trim()).slice(0, 2).join('').toUpperCase()}
                    </span>
                    <p className="lobby-seat__number muted">{t('island.lobby.seatNumber', { number: member.seat + 1 })}</p>
                    <h3 className="seat__name lobby-seat__name">
                      {member.nickname}{member.self ? ` (${t('app.you')})` : ''}
                    </h3>
                    <p className="lobby-seat__meta muted">
                      {t('lobby.color.' + member.color)}
                      {member.host && <span className="lobby-seat__host"><GameIcon name="crown" size={16} />{t('app.host')}</span>}
                    </p>
                    {member.bot ? (
                      <div className="lobby-seat__status">
                        <BotBadge level={member.botLevel} testId={`bot-badge-${member.seat}`} />
                        {canManageBots && (
                          <button
                            type="button"
                            className="button button--ghost button--small lobby-seat__remove"
                            data-testid={`remove-bot-${member.playerId}`}
                            aria-label={t('lobby.bots.removeLabel', { name: member.nickname })}
                            disabled={botBusy}
                            onClick={() => runBotAction(() => actions.removeBot(member.playerId))}
                          >
                            <GameIcon name="close" size={14} />{t('lobby.bots.remove')}
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="lobby-seat__status">
                        <span className={`status-tag${member.ready ? ' status-tag--ready' : ''}`}>
                          <GameIcon name={member.ready ? 'check' : 'compass'} size={15} />
                          {member.ready ? t('lobby.ready') : t('lobby.notReady')}
                        </span>
                        <span className="lobby-seat__connection muted">
                          {member.connected ? t('lobby.connected') : t('lobby.disconnected')}
                        </span>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {emptySeats.length > 0 && (
                <ul className="lobby__empty" aria-label={t('island.lobby.emptySeats')}>
                  {emptySeats.map((seat) => (
                    <li key={seat} className="lobby-seat lobby-seat--empty">
                      <span className="lobby-seat__avatar"><GameIcon name="users" size={30} /></span>
                      <p className="lobby-seat__number muted">{t('island.lobby.seatNumber', { number: seat + 1 })}</p>
                      <h3 className="lobby-seat__name">{t('island.lobby.emptySeat')}</h3>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {offerBots && (
              <div className="lobby-bots" role="group" aria-labelledby="lobby-bots-heading" data-testid="lobby-bots">
                <h3 id="lobby-bots-heading" className="lobby-bots__title">
                  <GameIcon name="bot" size={16} />{t('lobby.bots.title')}
                </h3>
                <div className="field field--inline">
                  <label htmlFor="lobby-bot-level">{t('lobby.bots.level')}</label>
                  <select
                    id="lobby-bot-level"
                    data-testid="lobby-bot-level"
                    value={chosenBotLevel}
                    disabled={botBusy}
                    onChange={(event) => setBotLevel(event.target.value as BotLevel)}
                  >
                    {botLevels.map((level) => (
                      <option key={level} value={level}>{t(`bot.level.${level}`)}</option>
                    ))}
                  </select>
                </div>
                {hardBaseOnly && (
                  <p className="muted lobby-bots__full" data-testid="lobby-bots-hard-base-only">{t('lobby.bots.hardBaseOnly')}</p>
                )}
                <div className="lobby-bots__actions">
                  <button
                    type="button"
                    className="button"
                    data-testid="add-bot"
                    disabled={roomFull || botBusy || !profileBots}
                    aria-describedby={addBotNote}
                    onClick={() => runBotAction(() => actions.addBot(chosenBotLevel))}
                  >
                    <GameIcon name="plus" />{t('lobby.bots.add')}
                  </button>
                  <button
                    type="button"
                    className="button button--ghost lobby-bots__name"
                    data-testid="add-bot-named"
                    aria-describedby={addBotNote}
                    aria-label={t('lobby.bots.customName')}
                    title={t('lobby.bots.customName')}
                    disabled={roomFull || botBusy || !profileBots}
                    onClick={openBotDialog}
                  >
                    <GameIcon name="pencil" size={16} />
                  </button>
                </div>
                {!profileBots && (
                  <p id="lobby-bots-unsupported" className="muted lobby-bots__full" data-testid="lobby-bots-unsupported">
                    {t('lobby.bots.unsupported')}
                  </p>
                )}
                {profileBots && roomFull && <p id="lobby-bots-full" className="muted lobby-bots__full">{t('lobby.bots.full')}</p>}
              </div>
            )}

            {!selfMember && (
              <fieldset className="seat-picker">
                <legend>{t('lobby.selectSeat')}</legend>
                <ul className="color-list">
                  {COLORS.map((color) => (
                    <li key={color}>
                      <button
                        type="button"
                        className={`button button--chip color-choice color-choice--${color}`}
                        data-testid={`seat-color-${color}`}
                        disabled={takenColors.has(color)}
                        onClick={() => void actions.takeSeat(color)}
                      >
                        {t('lobby.color.' + color)}
                      </button>
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}

            {selfMember && (
              <div className="form-actions">
                <button
                  type="button"
                  className={`button${selfMember.ready ? '' : ' button--primary'}`}
                  data-testid="toggle-ready"
                  aria-pressed={selfMember.ready}
                  onClick={() => void actions.setReady(!selfMember.ready)}
                >
                  <GameIcon name="check" />
                  {selfMember.ready ? t('lobby.markNotReady') : t('lobby.markReady')}
                </button>
              </div>
            )}
          </section>

          {profile?.paired && <p className="lobby__paired-note">{t('lobby.pairedNote')}</p>}
          <PolicyProposalPanel controller={controller} />
        </div>

        <div className="lobby__aside">
          <section className="lobby-invite" aria-labelledby="invite-heading">
            <h2 id="invite-heading" className="lobby-invite__label">{t('lobby.inviteCode')}</h2>
            <p className="lobby-invite__code"><code data-testid="room-code">{room.code}</code></p>
            <div className="lobby-invite__actions">
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => {
                  void navigator.clipboard?.writeText(room.code).then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 2400);
                  }, () => setCopied(false));
                }}
              >
                <GameIcon name={copied ? 'check' : 'copy'} size={16} />{t('lobby.copyInvite')}
              </button>
              <span className="lobby-invite__copied" role="status">{copied ? t('lobby.inviteCopied') : ''}</span>
            </div>
            <p className="lobby-invite__hint">{t('island.lobby.inviteDescription')}</p>
            {host && (
              <p className="lobby-invite__host" data-testid="host-name">
                <GameIcon name="crown" size={16} />{t('app.host')}: {host.nickname}
              </p>
            )}
          </section>
          <section className="plaque lobby-start" aria-labelledby="start-heading">
            <h2 id="start-heading">{t('lobby.start')}</h2>
            {startBlockers.length > 0 ? (
              <div className="lobby-start__blockers" id="start-blockers" data-testid="start-blockers" role="status">
                <p><strong>{t('lobby.startBlocked')}</strong></p>
                <ul>
                  {startBlockers.map((blocker, index) => (
                    <li key={`${blocker.messageId}-${index}`}>
                      {t(blocker.messageId, blocker.params)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : <p className="muted">{t('island.lobby.readyToStart')}</p>}
            {!isHost && <p className="muted">{t('lobby.notHost')}</p>}
            <button
              type="button"
              className="button button--primary button--hero"
              data-testid="start-game"
              disabled={!canStart}
              aria-describedby={startBlockers.length > 0 ? 'start-blockers' : undefined}
              onClick={() => void actions.startGame()}
            >
              <GameIcon name="ship" />{t('lobby.start')}
            </button>
            <div className="form-actions lobby-start__leave">
              <button type="button" className="button button--ghost" data-testid="leave-room" onClick={() => void actions.leaveRoom()}>
                {t('lobby.leave')}
              </button>
              {isHost && (
                <button type="button" className="button button--ghost" data-testid="close-room" onClick={() => void actions.closeRoom()}>
                  {t('lobby.closeRoom')}
                </button>
              )}
            </div>
          </section>

        </div>

        <div className="lobby__config">
          <section className="plaque lobby-settings" aria-labelledby="room-settings-heading">
            <div className="section-heading">
              <span className="section-heading__icon"><GameIcon name="users" size={23} /></span>
              <div className="section-heading__copy">
                <h2 id="room-settings-heading">{t('lobby.settingsTitle')}</h2>
                <p className="muted">{t('lobby.settings.help')}</p>
              </div>
            </div>
            <div className="lobby-settings__form">
              <div className="field">
                <label htmlFor="lobby-capacity">{t('lobby.capacity')}</label>
                <select
                  id="lobby-capacity"
                  data-testid="lobby-capacity"
                  value={selectedCapacity}
                  disabled={!isHost}
                  onChange={(event) => setCapacityDraft(Number(event.target.value))}
                >
                  {capacityOptions.map((count) => (
                    <option key={count} value={count}>{count}</option>
                  ))}
                </select>
                <p className="muted">{t('lobby.capacityNote')}</p>
              </div>
              <div className="field">
                <label htmlFor="lobby-setup">{t('lobby.setupMode')}</label>
                <select
                  id="lobby-setup"
                  data-testid="lobby-setup"
                  value={selectedSetupMode}
                  disabled={!isHost || setupOptions.length <= 1}
                  onChange={(event) => setSetupDraft(event.target.value as SetupMode)}
                >
                  {setupOptions.map((mode) => (
                    <option key={mode} value={mode}>{t(setupModeLabelKey(mode, hasOfficial56))}</option>
                  ))}
                </select>
                {setupNoteKey && <p className="muted" data-testid="lobby-setup-note">{t(setupNoteKey)}</p>}
              </div>
              <div className="field">
                <label htmlFor="lobby-order">{t('lobby.orderMode')}</label>
                <select
                  id="lobby-order"
                  data-testid="lobby-order"
                  value={selectedOrderMode}
                  disabled={!isHost}
                  onChange={(event) => setOrderDraft(event.target.value as GameOrderMode)}
                >
                  {GAME_ORDER_MODES.map((mode) => (
                    <option key={mode} value={mode}>{t(`lobby.orderMode.${mode}`)}</option>
                  ))}
                </select>
                <p className="muted">{t('lobby.orderModeNote')}</p>
              </div>
              {isHost && settingsDirty && (
                <p className="lobby-settings__unsaved" role="status" data-testid="lobby-settings-unsaved">
                  {t('lobby.settings.unsavedHint')}
                </p>
              )}
              <button
                type="button"
                className={`button${isHost && settingsDirty ? ' button--primary' : ''}`}
                data-testid="save-settings"
                disabled={!isHost || !settingsDirty}
                onClick={() => {
                  if (!settingsDirty) return;
                  void actions.updateSettings({
                    ...(selectedCapacity !== room.capacity ? { capacity: selectedCapacity } : {}),
                    ...(selectedSetupMode !== room.setupMode ? { setupMode: selectedSetupMode } : {}),
                    ...(selectedOrderMode !== room.orderMode ? { orderMode: selectedOrderMode } : {}),
                  });
                }}
              >
                {t('lobby.settings.save')}
              </button>
            </div>
          </section>
          <section className="plaque lobby-policy" aria-labelledby="policy-heading">
            <div className="section-heading">
              <span className="section-heading__icon"><GameIcon name="settings" size={23} /></span>
              <div className="section-heading__copy"><h2 id="policy-heading">{t('lobby.policyTitle')}</h2></div>
            </div>
            <div className="field">
              <label htmlFor="policy-clock">{t('lobby.policy.turnClockSeconds')}</label>
              <input
                id="policy-clock"
                data-testid="policy-clock"
                type="number"
                min={POLICY_BOUNDS.turnClockSeconds.min}
                max={POLICY_BOUNDS.turnClockSeconds.max}
                value={policy.turnClockSeconds}
                disabled={!isHost}
                onChange={(event) => setPolicyField('turnClockSeconds', Number(event.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="policy-grace">{t('lobby.policy.disconnectGraceSeconds')}</label>
              <input
                id="policy-grace"
                data-testid="policy-grace"
                type="number"
                min={POLICY_BOUNDS.disconnectGraceSeconds.min}
                max={POLICY_BOUNDS.disconnectGraceSeconds.max}
                value={policy.disconnectGraceSeconds}
                disabled={!isHost}
                onChange={(event) => setPolicyField('disconnectGraceSeconds', Number(event.target.value))}
              />
            </div>
            <div className="field field--checkbox">
              <input
                id="policy-abandon"
                data-testid="policy-abandon"
                type="checkbox"
                checked={policy.allowAbandonment}
                disabled={!isHost}
                onChange={(event) => setPolicyField('allowAbandonment', event.target.checked)}
              />
              <label htmlFor="policy-abandon">{t('lobby.policy.allowAbandonment')}</label>
            </div>
            <p className="muted">
              {t('lobby.policy.hostSuccession')}: {t('lobby.policy.hostSuccession.automatic')}
            </p>
            <button
              type="button"
              className="button"
              data-testid="save-policy"
              disabled={!isHost || policyDraft === null}
              onClick={() => {
                void actions.proposePolicy(policy);
                setPolicyDraft(null);
              }}
            >
              {room.status === 'lobby' ? t('lobby.policy.save') : t('lobby.policyPropose')}
            </button>
          </section>
        </div>
      </div>

      {botDialogOpen && offerBots && (
        <Dialog title={t('lobby.bots.addTitle')} onClose={closeBotDialog} testId="bot-dialog">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submitBot();
            }}
          >
            <div className="field">
              <label htmlFor="bot-name">{t('lobby.bots.name')}</label>
              <input
                id="bot-name"
                data-testid="bot-name"
                value={botName}
                maxLength={state.config?.limits.nicknameMaxLength ?? 24}
                placeholder={t('lobby.bots.namePlaceholder')}
                aria-describedby="bot-name-hint"
                autoComplete="off"
                onChange={(event) => {
                  setBotName(event.target.value);
                  setBotError(null);
                }}
              />
              <p className="muted" id="bot-name-hint">{t('lobby.bots.nameHint')}</p>
            </div>
            {botError && (
              <p className="error" role="alert" data-testid="bot-error">
                {t(botError.messageId, botError.params)}
              </p>
            )}
            <div className="form-actions">
              <button type="submit" className="button button--primary" data-testid="confirm-add-bot" disabled={botBusy}>
                <GameIcon name="bot" />{t('lobby.bots.add')}
              </button>
              <button type="button" className="button button--ghost" disabled={botBusy} onClick={closeBotDialog}>
                {t('app.cancel')}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {state.roomError && (
        <p className="error" role="alert">
          {t(state.roomError.messageId, state.roomError.params)}
        </p>
      )}
    </main>
  );
}
