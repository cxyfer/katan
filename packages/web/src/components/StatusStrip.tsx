import { useEffect, useState } from 'react';
import { useT } from '../i18n/context.tsx';
import { formatDateTime } from '../i18n/format.ts';
import { requiredActionFor } from '../state/pending.ts';
import { activeTurnKey, tableSuspended, type TableState } from '../state/table.ts';
import { LanguageSwitch } from './LanguageSwitch.tsx';
import { SoundSettings } from './SoundSettings.tsx';
import { GameBrand, GameIcon } from './GameArt.tsx';
import type { TableController } from '../state/useTable.ts';
import '../styles/leave.css';

export function formatClockDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function pendingResponderKey(pending: NonNullable<TableState['game']>['view']['pending']): string {
  if (!pending) return 'none';
  switch (pending.kind) {
    case 'discard':
      return `discard:${[...pending.waitingFor].sort().join(',')}`;
    case 'moveRobber':
    case 'steal':
    case 'yearOfPlenty':
    case 'freeRoads':
      return `${pending.kind}:${pending.actor}`;
    default:
      return `${pending.kind}:${[...pending.responders].sort().join(',')}`;
  }
}

/** 回合／回應者邊界鍵值：用於輪替或待辦回應人變動時重新起算建議回合計時。 */
export function turnClockBoundaryKey(state: TableState): string | null {
  const limit = state.room?.policy.turnClockSeconds ?? 0;
  if (limit <= 0) return null;
  if (state.room?.status !== 'playing' || tableSuspended(state)) return null;
  const game = state.game;
  if (!game || state.room.id !== game.roomId) return null;
  const { view } = game;
  if (view.result != null || view.turn.phase === 'gameOver') return null;
  const turnKey = activeTurnKey(state) ?? `${game.gameId}:${view.windowId}`;
  return `${turnKey}:${view.turn.playerId}:${view.turn.pairedActor}:${pendingResponderKey(view.pending)}`;
}

export interface TurnClockState {
  active: boolean;
  limit: number;
  elapsedSeconds: number;
  remainingSeconds: number;
  overdueSeconds: number;
  overdue: boolean;
  formatted: string;
}

/**
 * 建議性質的回合計時（SPEC §5.8）：僅在遊戲進行中且政策秒數大於 0 時顯示與倒數，
 * 不會阻擋操作或自動送出指令。
 */
export function useTurnClock(state: TableState): TurnClockState {
  const limit = state.room?.policy.turnClockSeconds ?? 0;
  const boundaryKey = turnClockBoundaryKey(state);
  const active = boundaryKey !== null && limit > 0;
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    if (!active || !boundaryKey) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    setElapsedSeconds(0);
    const timer = globalThis.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => globalThis.clearInterval(timer);
  }, [active, boundaryKey]);

  const overdue = active && elapsedSeconds > limit;
  const remainingSeconds = active ? Math.max(0, limit - elapsedSeconds) : 0;
  const overdueSeconds = overdue ? elapsedSeconds - limit : 0;
  const formatted = overdue
    ? `+${formatClockDuration(overdueSeconds)}`
    : formatClockDuration(remainingSeconds);

  return {
    active,
    limit,
    elapsedSeconds,
    remainingSeconds,
    overdueSeconds,
    overdue,
    formatted,
  };
}

export function ClockIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export function turnClockLabels(t: ReturnType<typeof useT>, clock: TurnClockState) {
  if (clock.overdue) {
    const time = formatClockDuration(clock.overdueSeconds);
    return {
      short: t('play.turnClock.overdueBadge', { time }),
      full: t('play.turnClock.overdue', { time }),
    };
  }
  return {
    short: t('play.turnClock.remainingShort', { time: clock.formatted }),
    full: t('play.turnClock.remaining', { time: clock.formatted }),
  };
}

const CONNECTION_LABEL: Record<string, string> = {
  online: 'app.online',
  offline: 'app.offline',
  reconnecting: 'app.reconnecting',
};

const CONNECTION_GLYPH: Record<string, string> = {
  online: '●',
  offline: '✕',
  reconnecting: '◐',
};

/**
 * Compact status strip: connectivity, save state and the current obligation.
 * It stays visible on every viewport and is never inside a closable tool surface
 * (docs/SPEC.md §8.1/§8.4).
 */
export function StatusStrip({ controller, fullscreen, onLeave }: {
  controller: TableController;
  fullscreen?: { active: boolean; supported: boolean; toggle: () => Promise<void> };
  /** 牌桌專用：開啟離開對話框。結果畫面不傳，就不顯示離開鈕。 */
  onLeave?: () => void;
}) {
  const t = useT();
  const { state, actions } = controller;
  const action = requiredActionFor(state);
  const save = state.save;
  const clock = useTurnClock(state);
  const clockText = clock.active ? turnClockLabels(t, clock) : null;

  return (
    <header className="status-strip" data-testid="status-strip">
      <GameBrand compact />
      <span
        className={`status-strip__item status-strip__item--${state.connection}`}
        data-testid="connection-state"
        data-state={state.connection}
      >
        <span aria-hidden="true">{CONNECTION_GLYPH[state.connection] ?? '?'}</span>{' '}
        {t(CONNECTION_LABEL[state.connection] ?? 'app.online')}
      </span>

      <span className="status-strip__item status-strip__save" data-testid="save-state" data-state={save.status}>
        <GameIcon name="anchor" size={15} />
        {save.status === 'idle' && t('play.save')}
        {save.status === 'pending' && t('play.savePending')}
        {save.status === 'saved' && t('play.saveSaved')}
        {save.status === 'failed' && t('play.saveFailed')}
      </span>

      {save.status === 'saved' && (
        <span className="status-strip__item muted" data-testid="save-time">
          {t('play.saveLastSavedAt', {
            time: formatDateTime(state.locale, save.savedAt),
            revision: save.revision,
          })}
        </span>
      )}

      <span className="visually-hidden" data-testid="turn-state" data-mine={action?.mine ? 'true' : 'false'}>
        {action ? t(action.messageId, action.params) : t('app.loading')}
      </span>

      {clock.active && clockText && (
        <span
          className={`status-strip__item status-strip__clock${clock.overdue ? ' status-strip__clock--overdue' : ''}`}
          data-testid="turn-clock"
          data-overdue={clock.overdue ? 'true' : 'false'}
          aria-label={clockText.full}
          title={clockText.full}
        >
          {clock.overdue ? <GameIcon name="alert" size={14} /> : <ClockIcon size={14} />}
          <span className="status-strip__clock-text">{clockText.short}</span>
          <span className="visually-hidden" role="status" aria-live="polite">
            {clock.overdue ? t('play.turnClock.overdueAnnouncement') : ''}
          </span>
        </span>
      )}

      <span className="status-strip__spacer" />
      <SoundSettings testId="sound-settings-game" />
      <LanguageSwitch onChange={actions.setLocale} testId="locale-switch-game" />
      {fullscreen && <button
        type="button"
        className="button table-fullscreen"
        data-testid="toggle-fullscreen"
        aria-label={t(fullscreen.active ? 'table.exitFullscreen' : 'table.fullscreen')}
        aria-pressed={fullscreen.active}
        disabled={!fullscreen.supported}
        title={t(!fullscreen.supported ? 'table.fullscreenUnavailable' : fullscreen.active ? 'table.exitFullscreen' : 'table.fullscreen')}
        onClick={() => void fullscreen.toggle()}
      >
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d={fullscreen.active ? 'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5' : 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5'} /></svg>
        <span>{t(fullscreen.active ? 'table.exitFullscreen' : 'table.fullscreen')}</span>
      </button>}
      {onLeave && <button
        type="button"
        className="button table-leave"
        data-testid="leave-game"
        aria-label={t('table.leaveGame')}
        title={t('table.leaveGame')}
        onClick={onLeave}
      >
        <GameIcon name="exit" size={19} />
        <span>{t('table.leave')}</span>
      </button>}
    </header>
  );
}
