import type { GameServerEntry } from '@platform/game-sdk';
import { katanBots } from './bots.ts';
import { katanModule } from './module.ts';

const entry: GameServerEntry = {
  modules: [{ module: katanModule, bots: katanBots }],
};

export default entry;
