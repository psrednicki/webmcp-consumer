import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Project } from '@playwright/test';
import type { CftOptions } from './e2e/fixtures.ts';

/**
 * E2E matrix: Chrome for Testing 157 (pinned, P23), stable and beta, each with WebMCP enabled by
 * `--enable-features=WebMCP` (spike S0). Install the browsers first: `pnpm e2e:install`.
 *
 * Chrome 162+ also gets a `cft-<channel>-new-api` project: the same specs with the new API alone (docs/09).
 */
const manifestPath = resolve(import.meta.dirname, '.cache', 'cft', 'browsers.json');
if (!existsSync(manifestPath)) {
  throw new Error('Chrome for Testing is not installed. Run `pnpm e2e:install` first.');
}
const browsers: Record<string, { buildId: string; executablePath: string }> = JSON.parse(
  readFileSync(manifestPath, 'utf8'),
);

const port = Number(process.env.E2E_PORT ?? 4317);

const projects: Project<CftOptions>[] = Object.entries(browsers).flatMap(([channel, { buildId, executablePath }]) => {
  const project = (newApi: boolean) => ({
    name: `cft-${channel}${newApi ? '-new-api' : ''}`,
    // The spikes and `tool-source.spec.ts` choose the API themselves.
    ...(newApi && { testIgnore: ['**/spikes/**', '**/tool-source.spec.ts'] }),
    use: {
      browserName: 'chromium',
      cft: { channel, buildId, executablePath, newApi },
      launchOptions: { executablePath, args: [`--enable-features=${newApi ? 'WebMCPv2' : 'WebMCP'}`] },
    },
  });
  return Number.parseInt(buildId, 10) >= 162 ? [project(false), project(true)] : [project(false)];
});

export default defineConfig<CftOptions>({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 60_000,
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: `http://localhost:${port}`,
    headless: true,
    trace: 'retain-on-failure',
  },
  projects,
  webServer: {
    command: 'node e2e/server.ts',
    url: `http://localhost:${port}/health`,
    reuseExistingServer: !process.env.CI,
    env: { E2E_PORT: String(port) },
  },
});
