/** Helpers for the on-demand example (`examples/on-demand-extension`), which is also the test extension of `/tabs`. */
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, ORIGIN } from './fixtures.ts';
import { prepareExampleExtension } from './library.ts';

/** What `openTabsApi()` puts on an extension page. */
export type TabsApi = typeof import('../src/tabs/index');

/** The options of the example: where its library files are. */
export const FILES = {
  libraryFile: 'vendor/webmcp-consumer/webmcp-consumer.iife.js',
  contentFile: 'vendor/webmcp-consumer/webmcp-consumer.content.js',
};

/** The demo page with a to-do list of this name. */
export const demoUrl = (list: string): string => `${ORIGIN}/on-demand/?list=${list}`;

/**
 * The example with access to localhost from the start, because Playwright cannot answer Chrome's permission prompt.
 * Returns its path.
 */
export const withHostAccess = (extra: Record<string, unknown> = {}): Promise<string> =>
  prepareExampleExtension('on-demand-extension', (manifest) => ({
    ...manifest,
    host_permissions: ['http://localhost/*'],
    ...extra,
  }));

/** The example with the `debugger` permission, which it does not ask for by default. */
export const withDebugger = (extra: Record<string, unknown> = {}): Promise<string> =>
  withHostAccess({ permissions: ['activeTab', 'debugger', 'scripting', 'sidePanel', 'storage'], ...extra });

/** Opens the demo page and waits for its tools. */
export async function openDemo(context: BrowserContext, list: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(demoUrl(list));
  await expect(page.locator('#status')).toHaveText(/^Registered 3 WebMCP tools/);
  return page;
}

/** Opens the side panel's page as a normal tab. */
export async function openPanel(context: BrowserContext, extensionId: string): Promise<Page> {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  return panel;
}

/** Opens an extension page with the exports of `/tabs` on `globalThis.tabs`. */
export async function openTabsApi(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await openPanel(context, extensionId);
  await page.evaluate(async (files) => {
    Object.assign(globalThis, { tabs: await import('/vendor/webmcp-consumer/tabs/index.js' as string), files });
  }, FILES);
  return page;
}

/** The id of the tab that shows `url`. */
export function tabId(serviceWorker: Worker, url: string): Promise<number> {
  return serviceWorker.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((tab) => tab.url === url);
    if (!tab?.id) throw new Error(`no tab shows ${url}`);
    return tab.id;
  }, url);
}
