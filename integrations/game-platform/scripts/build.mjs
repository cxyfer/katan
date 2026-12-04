import { copyFileSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGamePackage } from '@platform/game-build';

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(pkgRoot, '../..');
const pkg = JSON.parse(readFileSync(resolve(pkgRoot, 'package.json'), 'utf8'));
const outDir = process.env.KATAN_BUNDLE_OUT_DIR ? resolve(process.env.KATAN_BUNDLE_OUT_DIR) : resolve(pkgRoot, 'dist');

const manifest = await buildGamePackage({
  id: 'katan',
  version: pkg.version,
  server: resolve(pkgRoot, 'src/server.ts'),
  client: resolve(pkgRoot, 'src/client.tsx'),
  outDir,
  reservedNames: ['katan', '卡坦島'],
});

copyFileSync(resolve(repoRoot, 'LICENSE'), resolve(outDir, 'katan/LICENSE'));
copyFileSync(resolve(repoRoot, 'NOTICE'), resolve(outDir, 'katan/NOTICE'));

console.log(`Built ${manifest.id}@${manifest.version}: server/${manifest.server}, client/${manifest.client.script}`);
