// The example extension (`examples/minimal-extension`) end to end: its demo page, content script and side panel.
// The panel page is opened as a normal tab, pinned to the demo tab with `?tabId=`.

import type { Locator, Page, Worker } from '@playwright/test';
import { type CftOptions, dropsAnnotations, expect, ORIGIN, OTHER_ORIGIN, test } from './fixtures.ts';
import { prepareExampleExtension } from './library.ts';

/** The id of the tab showing `url`. */
function tabId(serviceWorker: Worker, url: string): Promise<number> {
  return serviceWorker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    if (!tab?.id) throw new Error(`no tab shows ${url}`);
    return tab.id;
  }, url);
}

/** Runs a tool that is not consequential. Chrome 162+ hides that with the old API, so the panel asks first. */
async function runHarmless(tool: Locator, cft: CftOptions['cft']): Promise<void> {
  if (dropsAnnotations(cft)) tool.page().once('dialog', (dialog) => dialog.accept());
  await tool.getByRole('button', { name: 'Run' }).click();
}

/** Opens the side panel page as a tab pinned to `tab`. */
async function openPanel(page: Page, extensionId: string, tab: number): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html?tabId=${tab}`);
}

test('lists, runs and diagnoses the demo page tools', async ({ launchWithExtension, cft }) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await prepareExampleExtension() });
  // The toolbar icon opens the side panel.
  await expect
    .poll(() => serviceWorker.evaluate(() => chrome.sidePanel.getPanelBehavior()))
    .toEqual({ openPanelOnActionClick: true });

  const demo = await context.newPage();
  const url = `${ORIGIN}/example/`;
  await demo.goto(url);
  await expect(demo.locator('#status')).toHaveText(/^Registered 3 WebMCP tools/);

  const panel = await context.newPage();
  await openPanel(panel, extensionId, await tabId(serviceWorker, url));
  await expect(panel.locator('#url')).toHaveText(url);
  await expect(panel.locator('#status')).toHaveText('3 tools on this page.');
  const tools = panel.locator('li.tool');
  await expect(tools.locator('strong')).toHaveText(['Add a to-do', 'Clear all to-dos', 'List to-dos']);
  const badges = (hint: string) => (dropsAnnotations(cft) ? [] : [hint]);
  await expect(tools.filter({ hasText: 'List to-dos' }).locator('.badge')).toHaveText(badges('readOnlyHint'));
  await expect(tools.filter({ hasText: 'Clear all to-dos' }).locator('.badge')).toHaveText(badges('consequentialHint'));

  // Run a tool with input: the page changes and the panel shows the result.
  const add = tools.filter({ hasText: 'Add a to-do' });
  await add.getByLabel('Input for add_todo').fill('{ "text": "Buy milk" }');
  await runHarmless(add, cft);
  await expect(add.locator('pre')).toHaveText(JSON.stringify({ added: 'Buy milk', count: 2 }, null, 2));
  await expect(demo.locator('#todos li')).toHaveText(['Try the side panel', 'Buy milk']);

  // A tool that throws comes back as an actionable issue.
  await add.getByLabel('Input for add_todo').fill('{}');
  await runHarmless(add, cft);
  await expect(add.locator('pre')).toContainText('tool-failed');

  // Invalid JSON never reaches the page.
  await add.getByLabel('Input for add_todo').fill('{ text');
  await add.getByRole('button', { name: 'Run' }).click();
  await expect(add.locator('pre')).toHaveText('The input is not valid JSON.');

  // A consequential tool asks first; declining does not run it.
  const clear = tools.filter({ hasText: 'Clear all to-dos' });
  panel.once('dialog', (dialog) => dialog.dismiss());
  await clear.getByRole('button', { name: 'Run' }).click();
  await expect(clear.locator('pre')).toHaveText('');
  panel.once('dialog', (dialog) => dialog.accept());
  await clear.getByRole('button', { name: 'Run' }).click();
  await expect(clear.locator('pre')).toHaveText(JSON.stringify({ removed: 2 }, null, 2));
  await expect(demo.locator('#todos li')).toHaveCount(0);

  await panel.getByRole('button', { name: 'Diagnose this tab' }).click();
  await expect(panel.locator('#diagnosis li')).toHaveText(['No problems found.']);

  // After a reload the new content script announces itself and the panel reconnects with a fresh list.
  await tools.first().evaluate((li) => li.setAttribute('data-stale', ''));
  await demo.reload();
  await expect(panel.locator('li.tool[data-stale]')).toHaveCount(0);
  await expect(panel.locator('#status')).toHaveText('3 tools on this page.');
  const list = tools.filter({ hasText: 'List to-dos' });
  await runHarmless(list, cft);
  await expect(list.locator('pre')).toHaveText(JSON.stringify({ todos: ['Try the side panel'] }, null, 2));
});

test('a page outside the host permissions: no receiver, and the diagnosis says why', async ({
  launchWithExtension,
}) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await prepareExampleExtension() });
  const demo = await context.newPage();
  // The example covers only http://localhost/*, not http://127.0.0.1.
  const url = `${OTHER_ORIGIN}/example/`;
  await demo.goto(url);
  await expect(demo.locator('#status')).toHaveText(/^Registered 3 WebMCP tools/);

  const panel = await context.newPage();
  await openPanel(panel, extensionId, await tabId(serviceWorker, url));
  await expect(panel.locator('#status')).toHaveText(/^WebMCP is not usable here \(no-receiver\)/);
  await expect(panel.locator('#issues li strong')).toHaveText(['no-receiver']);

  await panel.getByRole('button', { name: 'Diagnose this tab' }).click();
  await expect(panel.locator('#diagnosis li strong')).toHaveText([
    'missing-host-permission',
    'content-script-not-matching',
  ]);
  await expect(panel.locator('#diagnosis li').first()).toContainText('"host_permissions"');
});

test('a page restored from the back/forward cache reconnects the panel', async ({ launchWithExtension, cft }) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({
    path: await prepareExampleExtension(),
    bfcache: true,
  });
  const demo = await context.newPage();
  const url = `${ORIGIN}/example/`;
  await demo.goto(url);
  await expect(demo.locator('#status')).toHaveText(/^Registered 3 WebMCP tools/);
  const tab = await tabId(serviceWorker, url);
  const panel = await context.newPage();
  await openPanel(panel, extensionId, tab);
  const tools = panel.locator('li.tool');
  await expect(tools).toHaveCount(3);
  const add = tools.filter({ hasText: 'Add a to-do' });
  await add.getByLabel('Input for add_todo').fill('{ "text": "Kept" }');
  await runHarmless(add, cft);
  await expect(add.locator('pre')).toContainText('"count": 2');

  // Away to a page without the content script: the old page's tools must not stay in the panel.
  await demo.goto(`${OTHER_ORIGIN}/landing.html`);
  await expect(panel.locator('#status')).toHaveText(/^WebMCP is not usable here \(channel-closed\)/);
  await expect(tools).toHaveCount(0);

  // Back: the page returns as it was, its content script does not run again and the old Port is closed.
  await serviceWorker.evaluate((tab) => chrome.tabs.goBack(tab), tab);
  await expect(panel.locator('#url')).toHaveText(url);
  await expect(panel.locator('#status')).toHaveText('3 tools on this page.');
  const list = tools.filter({ hasText: 'List to-dos' });
  await runHarmless(list, cft);
  // "Kept" is still there: the page came from the cache, it was not loaded again.
  await expect(list.locator('pre')).toContainText('Kept');
});

test('a change of the tool list keeps the results and inputs of the other tools', async ({
  launchWithExtension,
  cft,
}) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await prepareExampleExtension() });
  const demo = await context.newPage();
  const url = `${ORIGIN}/example/`;
  await demo.goto(url);
  await expect(demo.locator('#status')).toHaveText(/^Registered 3 WebMCP tools/);
  const panel = await context.newPage();
  await openPanel(panel, extensionId, await tabId(serviceWorker, url));
  const tools = panel.locator('li.tool');
  await expect(tools).toHaveCount(3);

  const list = tools.filter({ hasText: 'List to-dos' });
  await runHarmless(list, cft);
  await expect(list.locator('pre')).toContainText('Try the side panel');
  const input = panel.getByLabel('Input for add_todo');
  await input.fill('{ "text": "half-typed');

  // The page adds a tool that sorts first, then removes it, as a single-page app does.
  await demo.evaluate(async () => {
    const controller = new AbortController();
    Object.assign(globalThis, { removeExtra: () => controller.abort() });
    const { signal } = controller;
    const tool = { name: 'a_extra', execute: () => 'extra' };
    const { toolManager } = window as unknown as { toolManager?: { registerTool(tool: object): Promise<void> } };
    if (toolManager) {
      const about = { description: 'Extra tool', inputSchema: { type: 'object' }, outputSchema: {} };
      await toolManager.registerTool({ ...tool, signal, naturalLanguageProperties: about });
    } else await document.modelContext!.registerTool({ ...tool, description: 'Extra tool' }, { signal });
  });
  await expect(tools.locator('strong')).toHaveText(['a_extra', 'Add a to-do', 'Clear all to-dos', 'List to-dos']);
  await expect(list.locator('pre')).toContainText('Try the side panel');
  await expect(input).toHaveValue('{ "text": "half-typed');
  await expect(input).toBeFocused();

  await demo.evaluate(() => (globalThis as unknown as { removeExtra(): void }).removeExtra());
  await expect(tools).toHaveCount(3);
  await expect(list.locator('pre')).toContainText('Try the side panel');
  await expect(input).toBeFocused();
});

test('the panel warns about a cancelled checkout and reconnects to a fresh shop', async ({ launchWithExtension }) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await prepareExampleExtension() });
  const shop = await context.newPage();
  const url = `${ORIGIN}/shop.html?shop=a`;
  await shop.goto(url);
  await expect(shop.locator('#status')).toHaveText('Checkout ready.');
  const panel = await context.newPage();
  await openPanel(panel, extensionId, await tabId(serviceWorker, url));
  const run = panel.getByRole('button', { name: 'Run' });
  const result = panel.locator('li.tool pre');
  panel.once('dialog', (dialog) => dialog.dismiss());
  await run.click();
  await expect(shop.locator('#orders')).toHaveText('0');
  await shop.locator('#hold').check();
  panel.once('dialog', (dialog) => dialog.accept());
  await run.click();
  await expect(shop.locator('#orders')).toHaveText('1');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(result).toContainText('The tool may have run.');
  await expect(shop.locator('#orders')).toHaveText('1');
  await shop.getByRole('link', { name: 'Switch shops' }).click();
  await expect(shop.getByRole('heading')).toHaveText('Shop B');
  await expect(shop.locator('#orders')).toHaveText('0');
  await expect(panel.locator('#url')).toHaveText(shop.url());
  await expect(result).toHaveText('');
  panel.once('dialog', (dialog) => dialog.accept());
  await run.click();
  await expect(result).toContainText('"orders": 1');
  await expect(shop.locator('#orders')).toHaveText('1');
});
