/**
 * Downloads Chrome for Testing for the e2e matrix into `.cache/cft` and writes
 * `.cache/cft/browsers.json`, which `playwright.config.ts` reads.
 *
 * - `157` is pinned to an exact build (P23: minimum supported version).
 * - `stable` and `beta` resolve to the current channel builds at install time.
 * - `canary` is installed only when named: the nightly CI run uses it to catch WebMCP changes early.
 *
 * Branded Chrome ignores `--load-extension` since 137, so the spike extension needs Chrome for Testing.
 *
 * Usage: `pnpm e2e:install` (optionally `pnpm e2e:install stable` to install a subset).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Browser, detectBrowserPlatform, install, resolveBuildId } from '@puppeteer/browsers';

/** Exact build for the pinned minimum (P23). */
const PINNED_157 = '157.0.8103.78';

const channels: Record<string, string> = {
  '157': PINNED_157,
  stable: 'stable',
  beta: 'beta',
  canary: 'canary',
};
const defaults = ['157', 'stable', 'beta'];

const cacheDir = resolve(import.meta.dirname, '..', '.cache', 'cft');
const platform = detectBrowserPlatform();
if (!platform) throw new Error('Unsupported platform for Chrome for Testing');

const wanted = process.argv.slice(2);
const names = wanted.length > 0 ? wanted : defaults;
const manifest = resolve(cacheDir, 'browsers.json');
const result: Record<string, { buildId: string; executablePath: string }> = await readFile(manifest, 'utf8')
  .then((text) => JSON.parse(text))
  .catch(() => ({}));

for (const name of names) {
  const tag = channels[name];
  if (!tag) throw new Error(`Unknown channel "${name}". Use one of: ${Object.keys(channels).join(', ')}`);
  const buildId = await resolveBuildId(Browser.CHROME, platform, tag);
  const installed = await install({ browser: Browser.CHROME, buildId, cacheDir });
  result[name] = { buildId, executablePath: installed.executablePath };
  console.log(`chrome ${name}: ${buildId} → ${installed.executablePath}`);
}

await mkdir(cacheDir, { recursive: true });
await writeFile(manifest, `${JSON.stringify(result, null, 2)}\n`);
