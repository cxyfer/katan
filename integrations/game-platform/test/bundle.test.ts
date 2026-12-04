import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildGamePackage } from '@platform/game-build';
import { gameManifest } from '@platform/game-sdk';

const testDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(testDir, '..');
const repoRoot = resolve(pkgRoot, '../..');

describe('hosted bundle isolation & build output', () => {
  it('keeps standalone katan root files and .npmrc isolated from game-platform & tokens', () => {
    const rootPkg = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8')) as {
      version: string;
      workspaces?: string[];
    };
    expect(rootPkg.version).toBe('0.4.7');

    const rootPkgRaw = readFileSync(resolve(repoRoot, 'package.json'), 'utf8');
    const workspaceRaw = readFileSync(resolve(repoRoot, 'pnpm-workspace.yaml'), 'utf8');
    const dockerfileRaw = readFileSync(resolve(repoRoot, 'Dockerfile'), 'utf8');
    for (const content of [rootPkgRaw, workspaceRaw, dockerfileRaw]) {
      expect(content).not.toContain('integrations/game-platform');
      expect(content).not.toContain('@cxyfer');
      expect(content).not.toContain('npm.pkg.github.com');
    }

    const integrationWorkspace = readFileSync(resolve(pkgRoot, 'pnpm-workspace.yaml'), 'utf8');
    expect(integrationWorkspace).not.toContain('../../packages');

    const npmrc = readFileSync(resolve(pkgRoot, '.npmrc'), 'utf8');
    expect(npmrc).toContain('@cxyfer:registry=https://npm.pkg.github.com');
    expect(npmrc).toContain('//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}');
    expect(npmrc).not.toMatch(/gh[po]_|github_pat_/);

    const hostedEntry = readFileSync(resolve(repoRoot, 'packages/web/src/hosted.ts'), 'utf8');
    expect(hostedEntry).not.toMatch(/styles\.css/);
  });

  it('builds a valid SDK v6 bundle with scoped CSS, assets, license files, and production JSX', { timeout: 120_000 }, async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'katan-bundle-test-'));
    try {
      const pkg = JSON.parse(readFileSync(resolve(pkgRoot, 'package.json'), 'utf8')) as { version: string };
      const manifest = await buildGamePackage({
        id: 'katan',
        version: pkg.version,
        server: resolve(pkgRoot, 'src/server.ts'),
        client: resolve(pkgRoot, 'src/client.tsx'),
        outDir,
        reservedNames: ['katan', '卡坦島'],
      });

      const bundleRoot = join(outDir, 'katan');
      copyFileSync(resolve(repoRoot, 'LICENSE'), join(bundleRoot, 'LICENSE'));
      copyFileSync(resolve(repoRoot, 'NOTICE'), join(bundleRoot, 'NOTICE'));

      const parsedManifest = gameManifest.parse(
        JSON.parse(readFileSync(join(bundleRoot, 'manifest.json'), 'utf8')),
      );
      expect(parsedManifest.id).toBe('katan');
      expect(parsedManifest.version).toBe('0.5.0');
      expect(parsedManifest.format).toBe(6);
      expect(parsedManifest.reservedNames).toEqual(['katan', '卡坦島']);

      expect(existsSync(join(bundleRoot, 'LICENSE'))).toBe(true);
      expect(existsSync(join(bundleRoot, 'NOTICE'))).toBe(true);
      expect(existsSync(join(bundleRoot, 'server', manifest.server))).toBe(true);

      const clientScriptPath = join(bundleRoot, 'client', manifest.client.script);
      expect(existsSync(clientScriptPath)).toBe(true);
      expect(existsSync(`${clientScriptPath}.br`)).toBe(true);
      expect(existsSync(`${clientScriptPath}.gz`)).toBe(true);

      const clientJs = readFileSync(clientScriptPath, 'utf8');
      expect(clientJs).not.toContain('jsxDEV');
      expect(clientJs).not.toContain('react/jsx-dev-runtime');
      expect(clientJs).not.toContain('@katan/rules');
      expect(clientJs).not.toContain('@katan/web/hosted');

      expect(manifest.client.styles.length).toBeGreaterThan(0);
      let combinedCss = '';
      for (const style of manifest.client.styles) {
        const cssPath = join(bundleRoot, 'client', style);
        expect(existsSync(cssPath)).toBe(true);
        expect(existsSync(`${cssPath}.br`)).toBe(true);
        expect(existsSync(`${cssPath}.gz`)).toBe(true);
        combinedCss += `${readFileSync(cssPath, 'utf8')}\n`;
      }
      expect(combinedCss).toContain('.katan-table-root');
      expect(combinedCss).toContain('.katan-table-root [hidden]');
      expect(combinedCss).toContain('.screen--game .chat__text');
      expect(combinedCss).toContain('.screen--game .drawer');
      expect(combinedCss).not.toContain(':root');
      expect(combinedCss).not.toContain('#root');
      expect(combinedCss).not.toMatch(/(?:^|[},])\s*(\[hidden\]|\.chat__text\b|\.drawer\b)/);

      const clientDir = join(bundleRoot, 'client');
      const clientJsFiles = readdirSync(clientDir).filter((name) => name.endsWith('.js'));
      const jsChunks = clientJsFiles.map((name) => readFileSync(join(clientDir, name), 'utf8'));
      for (const chunk of jsChunks) {
        expect(chunk).not.toContain('jsxDEV');
        expect(chunk).not.toContain('react/jsx-dev-runtime');
      }

      const assetsDir = join(clientDir, 'assets');
      const hasAtlasAsset =
        existsSync(assetsDir) && readdirSync(assetsDir).some((name) => /^board-atlas-.*\.svg$/.test(name));
      const hasInlinedAtlasSvg = jsChunks.some((chunk) => {
        const match = /data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/.exec(chunk);
        if (!match) return false;
        const decoded = Buffer.from(match[1]!, 'base64').toString('utf8');
        return decoded.includes('<svg') && decoded.includes('viewBox');
      });
      expect(hasAtlasAsset || hasInlinedAtlasSvg).toBe(true);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
