import './styles/hosted-root.css';

export { KatanTable } from './components/GameScreen.tsx';
export { GameStatsPanel } from './components/GameStats.tsx';
export { PortalTargetContext, ownedFullscreenElement, resolvePortalTarget } from './components/portalTarget.ts';
export { LocaleProvider, useLocale, useT } from './i18n/context.tsx';
export { en, zhHant, catalogs } from './i18n/catalogs.ts';
export { translateEvent, translateNotice } from './i18n/events.ts';
export { AudioProvider, useAudio } from './audio/context.tsx';
export { createAudioEngine, SILENT_AUDIO_ENGINE, type AudioEngine } from './audio/engine.ts';
export { useGameSounds } from './audio/useGameSounds.ts';
export { BOARD_ATLAS_URL } from './board/three/atlas.ts';
export { browserStorage, type StorageLike } from './state/session.ts';
export {
  EMPTY_SELECTION,
  initialTableState,
  tableReducer,
  type TableAction,
  type TableState,
} from './state/table.ts';
export { blocksNewCommands, type CommandPayload } from './state/commands.ts';
export type { TableActions, TableController } from './state/useTable.ts';
