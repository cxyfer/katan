import './styles/hosted-root.css';

export { KatanTable } from './components/GameScreen.tsx';
export { GameStatsPanel } from './components/GameStats.tsx';
export { HelpPanel, type HelpPanelProps } from './components/HelpPanel.tsx';
export { ResultScreen, type ResultScreenProps } from './components/ResultScreen.tsx';
export { LobbyScreen, type LobbyScreenProps } from './components/LobbyScreen.tsx';
export { RulesetSelector, type RulesetSelectorProps } from './components/RulesetSelector.tsx';
export { SeatColorPicker, SEAT_COLORS, type SeatColor, type SeatColorPickerProps } from './components/SeatColorPicker.tsx';
export { NewWorldPrompt } from './components/NewWorldPrompt.tsx';
export { BoardView } from './components/BoardView.tsx';
export { Legend } from './components/Legend.tsx';
export { BotBadge } from './components/BotBadge.tsx';
export { Dialog } from './components/Dialog.tsx';
export { SoundSettings, SoundSettingsControls } from './components/SoundSettings.tsx';
export { GameBrand, GameIcon, IslandIllustration, PregameScene } from './components/GameArt.tsx';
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
  expansionKey,
  expansionLabelIds,
  resolveRuleset,
  scenarioKey,
  scenarioLabelIds,
  selectionFromProfile,
  type ExpansionChoice,
  type ResolvedRuleset,
  type RulesetSelection,
  type ScenarioChoice,
} from './state/rulesets.ts';
export {
  EMPTY_SELECTION,
  initialTableState,
  tableReducer,
  type TableAction,
  type TableState,
} from './state/table.ts';
export { blocksNewCommands, type CommandPayload } from './state/commands.ts';
export type { TableActions, TableController } from './state/useTable.ts';
