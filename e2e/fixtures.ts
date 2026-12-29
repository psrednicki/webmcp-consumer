import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  type Browser,
  type BrowserContext,
  test as base,
  chromium,
  type Page,
  type TestInfo,
  type Worker,
} from '@playwright/test';

/** Per-project option set in `playwright.config.ts`. */
export type CftOptions = {
  cft: {
    channel: string;
    buildId: string;
    executablePath: string;
    /** Only the new API is on (`ToolSource`, no `document.modelContext`). */
    newApi?: boolean;
  };
};

/**
 * Whether this Chrome has the WebMCP changes of 162: no annotations and no `tools` policy on `document.modelContext`,
 * and results that always go through JSON (docs/05, S14).
 */
export function isChrome162(cft: CftOptions['cft']): boolean {
  return Number.parseInt(cft.buildId, 10) >= 162;
}

/** Whether this Chrome drops the annotations of the test pages' tools: 162+, but not with the new API alone. */
export function dropsAnnotations(cft: CftOptions['cft']): boolean {
  return isChrome162(cft) && !cft.newApi;
}

const PORT: number = Number(process.env.E2E_PORT ?? 4317);
/** Primary origin of the e2e pages. */
export const ORIGIN = `http://localhost:${PORT}`;
/** Second origin on the same server, for cross-origin tests. */
export const OTHER_ORIGIN = `http://127.0.0.1:${PORT}`;

export const ENABLE_WEBMCP = '--enable-features=WebMCP';
export const ENABLE_NEW_API = '--enable-features=WebMCPv2';

const enable = (cft: CftOptions['cft']): string => (cft.newApi ? ENABLE_NEW_API : ENABLE_WEBMCP);
const EXTENSION_PATH: string = resolve(import.meta.dirname, 'spikes', 'extension');

type ExtensionSession = {
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
};

type Fixtures = {
  /** Launches an extra Chrome for Testing of this project with custom flags (closed after the test). */
  launchChrome: (options?: { flag?: boolean; args?: string[] }) => Promise<Browser>;
  /**
   * Launches a persistent context with an extension loaded, by default the spike extension (closed after the test).
   * `bfcache: true` turns the back/forward cache on, as in a real Chrome: Playwright disables it by default.
   */
  launchWithExtension: (options?: {
    flag?: boolean;
    args?: string[];
    path?: string;
    bfcache?: boolean;
  }) => Promise<ExtensionSession>;
};

export const test = base.extend<Fixtures & CftOptions>({
  cft: [{ channel: 'unknown', buildId: 'unknown', executablePath: '' }, { option: true }],

  launchChrome: async ({ cft }, use) => {
    const browsers: Browser[] = [];
    await use(async ({ flag = true, args = [] } = {}) => {
      const browser = await chromium.launch({
        executablePath: cft.executablePath,
        headless: true,
        args: [...(flag ? [enable(cft)] : []), ...args],
      });
      browsers.push(browser);
      return browser;
    });
    await Promise.all(browsers.map((b) => b.close()));
  },

  launchWithExtension: async ({ cft }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async ({ flag = true, args = [], path = EXTENSION_PATH, bfcache = false } = {}) => {
      const context = await chromium.launchPersistentContext('', {
        executablePath: cft.executablePath,
        headless: true,
        args: [
          ...(flag ? [enable(cft)] : []),
          `--disable-extensions-except=${path}`,
          `--load-extension=${path}`,
          ...args,
        ],
        ignoreDefaultArgs: bfcache ? ['--disable-back-forward-cache'] : [],
      });
      contexts.push(context);
      const serviceWorker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
      const extensionId = new URL(serviceWorker.url()).host;
      return { context, serviceWorker, extensionId };
    });
    await Promise.all(contexts.map((c) => c.close()));
  },
});

export { expect } from '@playwright/test';

/**
 * Runs an operation in the spike extension's content script (ISOLATED world) of `page`
 * and returns its result. Talks over `window.postMessage`; see `spikes/extension/content.js`.
 */
export async function inContentScript<T = unknown>(page: Page, op: string, args: unknown = {}): Promise<T> {
  return page.evaluate(
    ([op, args]) =>
      new Promise<T>((resolvePromise, reject) => {
        const id = Math.random().toString(36).slice(2);
        const timer = setTimeout(() => reject(new Error(`content script did not answer "${op}"`)), 15_000);
        addEventListener('message', function onMessage(e: MessageEvent) {
          if (e.source !== window || e.data?.spike !== 'cs-result' || e.data.id !== id) return;
          removeEventListener('message', onMessage);
          clearTimeout(timer);
          resolvePromise(e.data.result as T);
        });
        postMessage({ spike: 'cs-run', id, op, args }, '*');
      }),
    [op, args] as const,
  );
}

/** Waits until the page's `window.spike.ready` is true (tools registered). */
export async function pageReady(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { spike?: { ready?: boolean } }).spike?.ready === true);
}

/**
 * Records a spike observation: attached to the test report and written to
 * `.cache/spike-results/<project>/<file>.json` (aggregated into docs/05 by hand).
 */
export async function record(testInfo: TestInfo, name: string, data: unknown): Promise<void> {
  const json = JSON.stringify(data, null, 2);
  await testInfo.attach(name, { body: json, contentType: 'application/json' });
  const dir = resolve(import.meta.dirname, '..', '.cache', 'spike-results', testInfo.project.name);
  await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, `${name}.json`), `${json}\n`);
}
