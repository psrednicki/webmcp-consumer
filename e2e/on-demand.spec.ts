// The on-demand example (`examples/on-demand-extension`): its panel and service worker. `tabs.spec.ts` covers the
// library functions behind them. The panel page is opened as a normal tab.
import type { CDPSession, Page, Worker } from '@playwright/test';
import { expect, ORIGIN, test } from './fixtures.ts';
import { prepareExampleExtension } from './library.ts';
import type { TabsApi } from './on-demand.ts';
import { demoUrl, openDemo, openPanel, tabId, withDebugger, withHostAccess } from './on-demand.ts';

const activeUrl = (serviceWorker: Worker) =>
  serviceWorker.evaluate(async () => (await chrome.tabs.query({ active: true }))[0]?.url);

const tabItem = (panel: Page, list: string) => panel.locator('li.tab').filter({ hasText: `To-do: ${list}` });

test('the panel runs tools in inactive tabs, one-shot and live', async ({ launchWithExtension }) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withHostAccess() });
  const work = await openDemo(context, 'Work');
  await openDemo(context, 'Trip');
  const panel = await openPanel(context, extensionId);
  await serviceWorker.evaluate(
    async (id) => {
      await chrome.tabs.update(id, { active: true });
    },
    await tabId(serviceWorker, panel.url()),
  );
  await expect(tabItem(panel, 'Work').locator('.badge')).toHaveText('inactive');
  await expect(tabItem(panel, 'Trip').locator('.badge')).toHaveText('inactive');

  // One-shot: list and run. A tool that is not read-only asks first and names the site.
  await tabItem(panel, 'Work').getByRole('button', { name: 'Use this tab' }).click();
  await expect(panel.locator('#status')).toHaveText('3 tools in this tab.');
  const tool = (name: string) => panel.locator('li.tool').filter({ hasText: name });
  await panel.getByLabel('Input for add_todo').fill('{ "text": "Call Ann" }');
  panel.once('dialog', (dialog) => {
    expect(dialog.message()).toBe(`Run "add_todo" on ${ORIGIN}?`);
    void dialog.accept();
  });
  await tool('add_todo').getByRole('button', { name: 'Run' }).click();
  await expect(tool('add_todo').locator('pre')).toContainText('"count": 2');
  await expect(work.locator('#todos li')).toHaveText(['First item of Work', 'Call Ann']);

  // Live session: the list follows the page, a call can be cancelled, and a reload reconnects.
  await panel.getByRole('radio', { name: 'Live session' }).check();
  await expect(panel.locator('#status')).toHaveText('3 tools in this tab.');
  await work.evaluate(() =>
    document.modelContext!.registerTool({ name: 'extra', description: 'Extra', execute: () => 'extra' }),
  );
  await expect(panel.locator('#status')).toHaveText('4 tools in this tab.');
  await tool('export_todos').getByRole('button', { name: 'Run' }).click();
  await expect(work.locator('#status')).toHaveText('Exporting…');
  await tool('export_todos').getByRole('button', { name: 'Cancel' }).click();
  await expect(tool('export_todos').locator('pre')).toContainText('cancelled');
  await expect(work.locator('#status')).toHaveText('Export cancelled.');
  await work.reload();
  await expect(panel.locator('#status')).toHaveText('3 tools in this tab.');

  // Nothing brought a page to the front.
  expect(await activeUrl(serviceWorker)).toBe(panel.url());
});

test('one click runs a read-only tool in every tab, from the service worker', async ({ launchWithExtension }) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withHostAccess() });
  await openDemo(context, 'Work');
  await openDemo(context, 'Trip');
  const unloaded = await openDemo(context, 'Old');
  const panel = await openPanel(context, extensionId);
  const closed = unloaded.waitForEvent('close');
  await serviceWorker.evaluate(
    async ({ panelTab, oldTab }) => {
      await chrome.tabs.update(panelTab, { active: true });
      await chrome.tabs.discard(oldTab);
    },
    { panelTab: await tabId(serviceWorker, panel.url()), oldTab: await tabId(serviceWorker, demoUrl('Old')) },
  );
  await closed.catch(() => {});

  await panel.getByRole('button', { name: 'Run in every tab' }).click();
  const output = panel.locator('#every-output');
  await expect(output).toContainText('First item of Work');
  await expect(output).toContainText('First item of Trip');
  await expect(output).toContainText('To-do: Old: tab-discarded');

  await panel.getByLabel('Read-only tool').fill('add_todo');
  await panel.getByRole('button', { name: 'Run in every tab' }).click();
  await expect(output).toContainText('To-do: Work: not a read-only tool');
});

test('the debugger is offered only with its permission, and works like a live session', async ({
  launchWithExtension,
}) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withDebugger() });
  const work = await openDemo(context, 'Work');
  const panel = await openPanel(context, extensionId);
  await expect(panel.locator('#no-debugger')).toBeHidden();
  await panel.getByRole('radio', { name: 'Debugger' }).check();
  await tabItem(panel, 'Work').getByRole('button', { name: 'Use this tab' }).click();
  await expect(panel.locator('#status')).toHaveText('3 tools in this tab.');
  const tool = panel.locator('li.tool').filter({ hasText: 'list_todos' });
  await tool.getByRole('button', { name: 'Run' }).click();
  await expect(tool.locator('pre')).toContainText('First item of Work');
  await work.reload();
  await expect(panel.locator('#status')).toHaveText('3 tools in this tab.');
  // Leaving it detaches, so that Chrome's bar goes away.
  await panel.getByRole('radio', { name: 'One-shot' }).check();
  await expect(panel.locator('#status')).toHaveText('3 tools in this tab.');
  const attached = await serviceWorker.evaluate(
    async (id) => (await chrome.debugger.getTargets()).find((target) => target.tabId === id)?.attached,
    await tabId(serviceWorker, demoUrl('Work')),
  );
  // Playwright is attached too, so this only checks that the extension can ask.
  expect(attached).toBeDefined();
});

test('a URL without an open tab: runs in an inactive tab and closes it', async ({ launchWithExtension }) => {
  const { context, extensionId, serviceWorker } = await launchWithExtension({ path: await withHostAccess() });
  const panel = await openPanel(context, extensionId);
  const count = () => serviceWorker.evaluate(async () => (await chrome.tabs.query({})).length);
  const before = await count();
  await panel.getByLabel('URL').fill(demoUrl('Background'));
  await panel.getByRole('button', { name: 'Open, run and close' }).click();
  await expect(panel.locator('#background-output')).toContainText('First item of Background');
  await expect.poll(count).toBe(before);

  await panel.getByLabel('Tool', { exact: true }).fill('missing');
  await panel.getByRole('button', { name: 'Open, run and close' }).click();
  await expect(panel.locator('#background-output')).toHaveText('The page has no tool named missing.', {
    timeout: 15_000, // waits 5 s for the tool to appear
  });
  await expect.poll(count).toBe(before);
});

/** Clicks the extension's toolbar icon on the tab showing `url`. */
async function clickAction(cdp: CDPSession, extensionId: string, url: string): Promise<void> {
  // `Extensions.triggerAction` is newer than Playwright's protocol types.
  const send = cdp.send.bind(cdp) as (method: string, params: object) => Promise<unknown>;
  const { targetInfos } = (await send('Target.getTargets', { filter: [{ type: 'tab' }] })) as {
    targetInfos: { targetId: string; url: string }[];
  };
  const targetId = targetInfos.find((target) => target.url === url)?.targetId;
  await send('Extensions.triggerAction', { id: extensionId, targetId });
}

test('activeTab only: a click on the icon is enough, also after the tab goes to the background', async ({
  launchWithExtension,
}) => {
  // The example as it ships: no host permission is granted.
  const { context, serviceWorker, extensionId } = await launchWithExtension({
    path: await prepareExampleExtension('on-demand-extension'),
    args: ['--enable-unsafe-extension-debugging'],
  });
  const demo = await openDemo(context, 'Work');
  await openDemo(context, 'Trip');
  const page = await openPanel(context, extensionId);
  await expect(page.getByRole('radio', { name: 'Debugger' })).toBeDisabled();
  await expect(page.locator('#no-tabs')).toBeVisible();

  const cdp = await context.browser()!.newBrowserCDPSession();
  await demo.bringToFront();
  await clickAction(cdp, extensionId, demoUrl('Work'));
  // The open panel hears about it and lists this tab, and only this one.
  await expect(page.locator('#status')).toHaveText('3 tools in this tab.');
  await expect(page.locator('li.tab strong')).toHaveText(['To-do: Work']);

  const work = await tabId(serviceWorker, demoUrl('Work'));
  await page.evaluate(async () => {
    const me = await chrome.tabs.getCurrent();
    await chrome.tabs.update(me!.id!, { active: true });
  });
  await demo.reload();
  await expect(demo.locator('#status')).toHaveText(/^Registered/);
  await page.getByRole('button', { name: 'List again' }).click();
  const tool = page.locator('li.tool').filter({ hasText: 'list_todos' });
  await tool.getByRole('button', { name: 'Run' }).click();
  await expect(tool.locator('pre')).toContainText('First item of Work');
  expect(await serviceWorker.evaluate(async (id) => (await chrome.tabs.get(id)).active, work)).toBe(false);

  // Watched: the icon shows the count, also after a reload, with nothing but that click.
  const badge = () => page.evaluate((tabId) => chrome.action.getBadgeText({ tabId }), work);
  await page.getByRole('button', { name: 'Watch', exact: true }).click();
  await expect.poll(badge).toBe('3');
  await demo.reload();
  await expect.poll(badge).toBe('3');
  // Another origin ends `activeTab`, and `onTabTools()` hears that.
  await page.evaluate(async () => {
    const { onTabTools } = (await import('/vendor/webmcp-consumer/tabs/index.js' as string)) as TabsApi;
    onTabTools(({ support }) => {
      document.title = support.supported ? 'usable' : support.issue.code;
    });
  });
  await demo.goto(demoUrl('Work').replace('localhost', '127.0.0.1'));
  await expect(page).toHaveTitle('missing-host-permission');
  await demo.goto(demoUrl('Work'));
  await demo.bringToFront();
  await clickAction(cdp, extensionId, demoUrl('Work'));
  await expect(page.locator('#status')).toHaveText('3 tools in this tab.');
  await page.evaluate((id) => chrome.tabs.reload(id), work);
  await expect(page).toHaveTitle('usable');
  await expect.poll(badge).toBe('3');
  await page.getByRole('button', { name: 'Stop watching' }).click();
  await expect.poll(badge).toBe('');
  await expect(page.getByRole('button', { name: 'Watch', exact: true })).toBeVisible();
  await expect(page.locator('#problem')).toBeEmpty();
});
