// `/tabs` in real Chrome: every way to reach a tab by its id. The test extension is the on-demand example; the functions
// run in one of its pages, as they would in a side panel.
import type { Page } from '@playwright/test';
import { expect, ORIGIN, test } from './fixtures.ts';
import type { TabsApi } from './on-demand.ts';
import { demoUrl, FILES, openDemo, openTabsApi, tabId, withDebugger, withHostAccess } from './on-demand.ts';

/** Set by `openTabsApi()`. */
declare const tabs: TabsApi;
declare const files: typeof FILES;
/** Kept on the extension page by the session tests. */
declare let session: ReturnType<TabsApi['connectTab']>;
declare const log: string[];

const TOOLS = ['add_todo', 'export_todos', 'list_todos'];

test.describe('one-shot', () => {
  test('a call runs only in the document that was listed', async ({ launchWithExtension }) => {
    const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withHostAccess() });
    const demo = await openDemo(context, 'Work');
    const page = await openTabsApi(context, extensionId);
    const tab = await tabId(serviceWorker, demoUrl('Work'));

    const listed = await page.evaluate((tab) => tabs.listTabTools(tab, files), tab);
    expect(listed.tools.map((tool) => tool.name)).toEqual(TOOLS);
    expect(listed.issues).toEqual([]);
    const { target } = listed;

    // A navigation while the tool runs: Chrome resolves executeScript with `null`.
    const running = page.evaluate((target) => tabs.executeTabTool(target, 'export_todos', {}, files).result, target);
    await expect(demo.locator('#status')).toHaveText('Exporting…');
    await demo.reload();
    expect(await running).toEqual({ status: 'navigated' });

    // The document that was listed is gone: nothing runs in the new one.
    await expect(demo.locator('#status')).toHaveText(/^Registered/);
    const stale = await page.evaluate(
      (target) => tabs.executeTabTool(target, 'add_todo', { text: 'No' }, files).result,
      target,
    );
    expect(stale).toMatchObject({ status: 'error', error: { code: 'page-changed', retriable: false } });
    await expect(demo.locator('#todos li')).toHaveCount(1);

    // With just the tab id, the call goes to whatever the tab shows now.
    const fresh = await page.evaluate((tab) => tabs.executeTabTool(tab, 'list_todos', {}, files).result, tab);
    expect(fresh).toMatchObject({ status: 'success', data: { list: 'Work' } });

    // What the tool gets and returns is exactly what was passed, also `null`.
    await demo.evaluate(() =>
      document.modelContext!.registerTool({ name: 'echo', description: 'Echo', execute: (input) => input }),
    );
    const value = { a: null, b: { c: null }, d: [null, 1, 'ż\u2028'], e: {}, f: [] };
    const echoed = await page.evaluate(({ tab, value }) => tabs.executeTabTool(tab, 'echo', value, files).result, {
      tab,
      value,
    });
    expect(echoed).toMatchObject({ status: 'success', data: value });
  });

  test('cancel, timeout, a bad input and a closed tab', async ({ launchWithExtension }) => {
    const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withHostAccess() });
    const demo = await openDemo(context, 'Work');
    const page = await openTabsApi(context, extensionId);
    const tab = await tabId(serviceWorker, demoUrl('Work'));

    const running = page.evaluate((tab) => {
      const controller = new AbortController();
      Object.assign(globalThis, { stop: () => controller.abort() });
      return tabs.executeTabTool(tab, 'export_todos', {}, { ...files, signal: controller.signal }).result;
    }, tab);
    await expect(demo.locator('#status')).toHaveText('Exporting…');
    await page.evaluate(() => (globalThis as unknown as { stop(): void }).stop());
    expect(await running).toMatchObject({ status: 'error', error: { code: 'cancelled' } });
    await expect(demo.locator('#status')).toHaveText('Export cancelled.');

    const late = await page.evaluate(
      (tab) => tabs.executeTabTool(tab, 'export_todos', {}, { ...files, timeoutMs: 1_000 }).result,
      tab,
    );
    expect(late).toMatchObject({ status: 'error', error: { code: 'timeout' } });

    const bad = await page.evaluate((tab) => {
      const circular: Record<string, never> = {};
      (circular as { self?: unknown }).self = circular;
      return tabs.executeTabTool(tab, 'list_todos', circular, files).result;
    }, tab);
    expect(bad).toMatchObject({ status: 'error', error: { code: 'invalid-input' } });

    await demo.close();
    const gone = await page.evaluate((tab) => tabs.listTabTools(tab, files), tab);
    expect(gone.support).toMatchObject({ supported: false, issue: { code: 'tab-closed' } });
  });

  test('an unloaded tab is loaded again in the background', async ({ launchWithExtension }) => {
    const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withHostAccess() });
    await openDemo(context, 'Work');
    const page = await openTabsApi(context, extensionId);
    const front = await tabId(serviceWorker, page.url());
    const out = await page.evaluate(
      async ({ front, work }) => {
        await chrome.tabs.update(front, { active: true });
        // Discarding gives the tab a new id.
        const id = (await chrome.tabs.discard(work))!.id!;
        const refused = await tabs.listTabTools(id, { ...files, load: false });
        const { support, tools } = await tabs.listTabTools(id, { ...files, waitForTool: 'list_todos' });
        const { active } = await chrome.tabs.get(id);
        return { sameId: id === work, refused: refused.support, support, tools: tools.length, active };
      },
      { front, work: await tabId(serviceWorker, demoUrl('Work')) },
    );
    expect(out).toMatchObject({
      sameId: false,
      refused: { supported: false, issue: { code: 'tab-discarded' } },
      support: { supported: true },
      active: false,
    });
    expect(out.tools).toBeGreaterThan(0);
  });

  test('the main world, options, and a file that is not there', async ({ launchWithExtension }) => {
    const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withHostAccess() });
    await openDemo(context, 'Work');
    const page = await openTabsApi(context, extensionId);
    const tab = await tabId(serviceWorker, demoUrl('Work'));
    const out = await page.evaluate(async (tab) => {
      const main = await tabs.listTabTools(tab, { ...files, world: 'MAIN' });
      const result = await tabs.executeTabTool(main.target, main.tools[2]!.id, {}, files).result;
      const first = await tabs.listTabTools(tab, { ...files, scope: 'local' });
      const same = await tabs.listTabTools(tab, { ...files, scope: 'local' });
      const other = await tabs.listTabTools(tab, { ...files, scope: 'all' });
      const missing = await tabs.listTabTools(tab);
      return { main, result, issues: [first.issues, same.issues, other.issues], missing: missing.support };
    }, tab);
    expect(out.main.target.world).toBe('MAIN');
    expect(out.result).toMatchObject({ status: 'success', data: { list: 'Work' } });
    // Listing again is silent; other options say that they were ignored.
    expect(out.issues.slice(0, 2)).toEqual([[], []]);
    expect(out.issues[2]).toMatchObject([{ code: 'multiple-instances', hint: expect.stringContaining('`scope`') }]);
    expect(out.missing).toMatchObject({ supported: false, issue: { code: 'library-file-missing' } });
  });
});

/** Starts a session on the extension page and logs its events. */
function start(page: Page, how: 'connectTab' | 'debugTab', tab: number, options: object = {}): Promise<string[]> {
  return page.evaluate(
    async ({ how, tab, options }) => {
      const session = tabs[how](tab, { ...files, ...options });
      const log: string[] = [];
      Object.assign(globalThis, { session, log });
      session.onPageChange(() => log.push(`page ${session.support.supported}`));
      session.onIssue((issue) => log.push(`issue ${issue.code}`));
      session.onToolsChange(({ added, removed }) => log.push(`tools +${added.length} -${removed.length}`));
      await session.ready;
      return session.tools.map((tool) => tool.name).sort();
    },
    { how, tab, options },
  );
}
const names = (page: Page) => page.evaluate(() => session.tools.map((tool) => tool.name).sort());

// The same contract for both, so that a client can swap one for the other.
for (const how of ['connectTab', 'debugTab'] as const) {
  test.describe(how, () => {
    test('follows the tab, and runs, cancels and refuses calls', async ({ launchWithExtension }) => {
      const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withDebugger() });
      const demo = await openDemo(context, 'Work');
      const page = await openTabsApi(context, extensionId);
      await page.bringToFront();
      const tab = await tabId(serviceWorker, demoUrl('Work'));
      expect(await start(page, how, tab)).toEqual(TOOLS);
      expect(await page.evaluate(() => [session.support, session.issues, session.tabId])).toEqual([
        { supported: true },
        [],
        tab,
      ]);

      // Descriptors have the same shape.
      const tool = await page.evaluate(() => session.tools.find(({ name }) => name === 'list_todos')!);
      expect(tool).toMatchObject({
        origin: ORIGIN,
        local: true,
        annotations: { readOnlyHint: true, debugging: false },
      });
      const byId = await page.evaluate((id) => session.execute(id).result, tool.id);
      expect(byId).toMatchObject({ status: 'success', data: { list: 'Work' } });
      if (byId.status === 'success') expect(JSON.parse(byId.raw)).toEqual(byId.data);

      // A tool registered later.
      await demo.evaluate(() =>
        document.modelContext!.registerTool({
          name: 'fails',
          description: 'Throws',
          execute: () => {
            throw new RangeError('no such list');
          },
        }),
      );
      await expect.poll(() => names(page)).toEqual(['add_todo', 'export_todos', 'fails', 'list_todos']);
      const failed = await page.evaluate(() => session.execute('fails').result);
      expect(failed).toMatchObject({ status: 'error', error: { code: 'tool-failed' } });

      // What the tool gets and returns is exactly what was passed, also `null`.
      await demo.evaluate(() =>
        document.modelContext!.registerTool({ name: 'echo', description: 'Echo', execute: (input) => input }),
      );
      await expect.poll(() => names(page)).toContain('echo');
      const value = { a: null, b: { c: null }, d: [null, 1, 'ż\u2028'], e: {}, f: [] };
      const echoed = await page.evaluate((value) => session.execute('echo', value).result, value);
      expect(echoed).toMatchObject({ status: 'success', data: value });

      // Cancel and timeout reach the page.
      for (const [reason, code] of [
        ['cancel', 'cancelled'],
        ['timeout', 'timeout'],
      ]) {
        const running = page.evaluate((reason) => {
          const call = session.execute('export_todos', {}, reason === 'timeout' ? { timeoutMs: 1_000 } : {});
          Object.assign(globalThis, { call });
          return call.result;
        }, reason);
        await expect(demo.locator('#status')).toHaveText('Exporting…');
        if (reason === 'cancel')
          await page.evaluate(() => (globalThis as unknown as { call: { cancel(): void } }).call.cancel());
        expect(await running).toMatchObject({ status: 'error', error: { code } });
        await expect(demo.locator('#status')).toHaveText('Export cancelled.');
      }

      // A reload during a call, then the new page. The old id is dead, the name works.
      const running = page.evaluate(() => session.execute('export_todos').result);
      await expect(demo.locator('#status')).toHaveText('Exporting…');
      await page.evaluate(() => void log.splice(0));
      await demo.reload();
      expect(await running).toEqual({ status: 'navigated' });
      await expect.poll(() => names(page)).toEqual(TOOLS);
      expect(await page.evaluate(() => log)).toContain('page true');
      const stale = await page.evaluate((id) => session.execute(id).result, tool.id);
      expect(stale).toMatchObject({ status: 'error', error: { code: 'not-found' } });
      const byName = await page.evaluate(() => session.execute('list_todos').result);
      expect(byName).toMatchObject({ status: 'success' });

      // A page without tools, on another origin for the debugger: the list is empty, and says so.
      await demo.goto(`${ORIGIN}/landing.html`);
      await expect.poll(() => page.evaluate(() => session.issues.map(({ code }) => code))).toEqual(['no-tools']);
      expect(await names(page)).toEqual([]);

      // The tab closes: the session is over.
      await demo.close();
      await expect
        .poll(() => page.evaluate(() => (session.support.supported ? '' : session.support.issue.code)))
        .toBe('tab-closed');
      const over = await page.evaluate(() => session.execute('list_todos').result);
      expect(over).toMatchObject({ status: 'error', error: { code: 'tab-closed' } });
    });

    test('destroy() ends it, and the tab can be used again', async ({ launchWithExtension }) => {
      const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withDebugger() });
      const demo = await openDemo(context, 'Work');
      const page = await openTabsApi(context, extensionId);
      const tab = await tabId(serviceWorker, demoUrl('Work'));
      await start(page, how, tab);
      const running = page.evaluate(() => session.execute('export_todos').result);
      await expect(demo.locator('#status')).toHaveText('Exporting…');
      await page.evaluate(() => session.destroy());
      expect(await running).toMatchObject({ status: 'error', error: { code: 'cancelled' } });
      await expect(demo.locator('#status')).toHaveText('Export cancelled.');
      expect(await page.evaluate(() => session.execute('list_todos').result)).toMatchObject({
        error: { code: 'cancelled' },
      });
      expect(await start(page, how, tab)).toEqual(TOOLS);
      // Nothing is left of the first session.
      expect(await page.evaluate(() => session.issues)).toEqual([]);
    });

    test('survives other origins, history, protected and failed pages, and unloading', async ({
      launchWithExtension,
    }) => {
      const { context, serviceWorker, extensionId } = await launchWithExtension({
        path: await withDebugger({ host_permissions: ['http://localhost/*', 'http://127.0.0.1/*'] }),
      });
      const demo = await openDemo(context, 'Work');
      const page = await openTabsApi(context, extensionId);
      const tab = await tabId(serviceWorker, demoUrl('Work'));
      await start(page, how, tab);
      const list = () => page.evaluate(() => session.execute<{ list: string }>('list_todos').result);
      const problem = () => page.evaluate(() => (session.support.supported ? '' : session.support.issue.code));
      const cross = demoUrl('Cross').replace('localhost', '127.0.0.1');

      const running = page.evaluate(() => session.execute('export_todos').result);
      await expect(demo.locator('#status')).toHaveText('Exporting…');
      await demo.goto(cross);
      expect(await running).toEqual({ status: 'navigated' });
      expect(await list()).toMatchObject({ data: { list: 'Cross' } });
      await demo.goBack();
      expect(await list()).toMatchObject({ data: { list: 'Work' } });
      await demo.goForward();
      expect(await list()).toMatchObject({ data: { list: 'Cross' } });

      // A page the extension may not touch takes the tools away, and the next page brings them back.
      await demo.goto('chrome://version');
      await expect.poll(problem).toBe('restricted-url');
      expect(await names(page)).toEqual([]);
      expect(await list()).toMatchObject({ error: { code: 'restricted-url' } });
      await demo.goto(demoUrl('Work'));
      await expect.poll(() => names(page)).toEqual(TOOLS);

      // Nothing listens on this port.
      await demo.goto('http://localhost:1/').catch(() => undefined);
      await expect.poll(() => names(page)).toEqual([]);
      await demo.goto(demoUrl('Work'));
      await expect.poll(() => names(page)).toEqual(TOOLS);

      const unloaded = await serviceWorker.evaluate(async (id) => (await chrome.tabs.discard(id))?.id, tab);
      await expect.poll(() => names(page)).toEqual([]);
      expect(await list()).toMatchObject({ status: 'success', data: { list: 'Work' } });
      expect(await page.evaluate(() => session.tabId)).toBe(unloaded);
    });

    test('destroy() at any moment leaves the tab free', async ({ launchWithExtension }) => {
      const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withDebugger() });
      await openDemo(context, 'Work');
      const page = await openTabsApi(context, extensionId);
      const tab = await tabId(serviceWorker, demoUrl('Work'));
      const support = await page.evaluate(
        async ({ how, tab }) => {
          // The moments differ from run to run; none of them may leave a session behind.
          for (let wait = 0; wait < 40; wait += 4) {
            const short = tabs[how](tab, files);
            if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
            short.destroy();
            await short.ready;
          }
          const last = tabs[how](tab, files);
          await last.ready;
          last.destroy();
          return last.support;
        },
        { how, tab },
      );
      expect(support).toEqual({ supported: true });
    });

    test('tools of iframes', async ({ launchWithExtension }) => {
      const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withDebugger() });
      const demo = await context.newPage();
      await demo.goto(`${ORIGIN}/iframe-same.html`);
      const page = await openTabsApi(context, extensionId);
      const tab = await tabId(serviceWorker, `${ORIGIN}/iframe-same.html`);
      await start(page, how, tab);
      await expect.poll(() => names(page)).toEqual(expect.arrayContaining(['frame_echo', 'top_echo']));
      const shared = await page.evaluate(() => session.execute('shared_name').result);
      expect(shared).toMatchObject({ status: 'success', data: { from: 'top' } });
      expect(await page.evaluate(() => session.tools.find(({ name }) => name === 'frame_echo')!.local)).toBe(false);
      await page.evaluate(() => session.destroy());

      // Another origin only when it is listed.
      await demo.goto(`${ORIGIN}/iframe-cross.html`);
      await demo.waitForTimeout(500);
      const own = await start(page, how, tab);
      expect(own.every((name) => name.startsWith('top_'))).toBe(true);
      await page.evaluate(() => session.destroy());
      await demo.reload();
      await demo.waitForTimeout(500);
      await start(page, how, tab, { fromOrigins: [ORIGIN.replace('localhost', '127.0.0.1')] });
      await expect.poll(() => names(page)).toContain('xo_echo');
      const cross = await page.evaluate(() => session.execute('xo_echo', { text: 'hi' }).result);
      expect(cross).toMatchObject({ status: 'success', data: { echo: { text: 'hi' } } });
    });
  });
}

test('connectTab: several at once, the back/forward cache and a page it may not use', async ({
  launchWithExtension,
}) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({
    path: await withHostAccess(),
    bfcache: true,
  });
  const work = await openDemo(context, 'Work');
  await openDemo(context, 'Trip');
  const page = await openTabsApi(context, extensionId);
  const ids = [await tabId(serviceWorker, demoUrl('Work')), await tabId(serviceWorker, demoUrl('Trip'))];
  const lists = await page.evaluate(async (ids) => {
    const sessions = ids.map((id) => tabs.connectTab(id, files));
    // A call waits for the connection.
    const results = await Promise.all(sessions.map((session) => session.execute('list_todos').result));
    for (const session of sessions) session.destroy();
    return results.map((result) => (result.status === 'success' ? (result.data as { list: string }).list : result));
  }, ids);
  expect(lists).toEqual(['Work', 'Trip']);

  expect(await start(page, 'connectTab', ids[0] as number)).toEqual(TOOLS);
  await work.evaluate(() => Object.assign(globalThis, { kept: true }));
  await work.goto(`${ORIGIN}/landing.html`);
  await expect.poll(() => names(page)).toEqual([]);
  await serviceWorker.evaluate((id) => chrome.tabs.goBack(id), ids[0] as number);
  await expect.poll(() => names(page)).toEqual(TOOLS);
  expect(await work.evaluate(() => (globalThis as { kept?: boolean }).kept)).toBe(true);

  // The manifest covers `localhost` only. The session says so, and recovers when the tab comes back.
  await work.goto(`${ORIGIN.replace('localhost', '127.0.0.1')}/landing.html`);
  await expect
    .poll(() => page.evaluate(() => (session.support.supported ? '' : session.support.issue.code)))
    .toBe('missing-host-permission');
  await work.goto(demoUrl('Work'));
  await expect.poll(() => names(page)).toEqual(TOOLS);
  expect(await page.evaluate(() => session.support)).toEqual({ supported: true });
});

test('connectTab with `inject: false` uses the ready-made content script', async ({ launchWithExtension }) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({
    // No `scripting` and no host permission: the content script is all there is.
    path: await withHostAccess({
      permissions: ['sidePanel', 'tabs'],
      host_permissions: [],
      content_scripts: [{ matches: [`http://localhost/*`], js: ['vendor/webmcp-consumer/webmcp-consumer.content.js'] }],
    }),
  });
  await openDemo(context, 'Work');
  const page = await openTabsApi(context, extensionId);
  const tab = await tabId(serviceWorker, demoUrl('Work'));
  expect(await start(page, 'connectTab', tab, { inject: false })).toEqual(TOOLS);
  const result = await page.evaluate(() => session.execute('list_todos').result);
  expect(result).toMatchObject({ status: 'success', data: { list: 'Work' } });

  const refused = await page.evaluate((tab) => tabs.listTabTools(tab, files), tab);
  expect(refused.support).toMatchObject({ supported: false, issue: { code: 'missing-permission' } });

  const self = await tabId(serviceWorker, page.url());
  await page.evaluate(() => session.destroy());
  await start(page, 'connectTab', self, { inject: false });
  expect(await page.evaluate(() => session.support)).toMatchObject({ issue: { code: 'no-receiver' } });
});

test('debugTab: says what is wrong', async ({ launchWithExtension }) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withDebugger() });
  await openDemo(context, 'Work');
  const page = await openTabsApi(context, extensionId);
  const tab = await tabId(serviceWorker, demoUrl('Work'));
  await start(page, 'debugTab', tab);
  const busy = await page.evaluate(async (tab) => {
    const second = tabs.debugTab(tab, files);
    await second.ready;
    return { support: second.support, issues: second.issues, result: await second.execute('list_todos').result };
  }, tab);
  expect(busy).toMatchObject({
    support: { supported: false, issue: { code: 'debugger-busy' } },
    result: { status: 'error', error: { code: 'debugger-busy' } },
  });
  // The second one did not break the first.
  expect(await page.evaluate(() => session.execute('list_todos').result)).toMatchObject({ status: 'success' });
  const badForm = await page.evaluate(() => session.execute('list_todos', 'x' as never).result);
  expect(badForm).toMatchObject({ error: { code: 'invalid-input' } });

  const blocked = await context.newPage();
  await blocked.goto(`${ORIGIN}/blocked.html`);
  const codes = await page.evaluate(
    async (tab) => {
      const session = tabs.debugTab(tab, files);
      await session.ready;
      const { support } = session;
      session.destroy();
      return support.supported || support.issue.code;
    },
    await tabId(serviceWorker, blocked.url()),
  );
  expect(codes).toBe('permissions-policy');
});

test('sites: the user allows one, its pages report their tools, an update keeps it', async ({
  launchWithExtension,
}) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({
    path: await withHostAccess(),
  });
  const demo = await openDemo(context, 'Work');
  const page = await openTabsApi(context, extensionId);
  expect(await page.evaluate(() => tabs.enabledSites())).toEqual([]);

  // Playwright cannot answer the prompt, so the manifest has the permission, and both contexts are told that it is one
  // granted at run time.
  for (const extensionContext of [page, serviceWorker]) {
    await (extensionContext as Page).evaluate(() => {
      const { host_permissions: _, ...manifest } = chrome.runtime.getManifest() as chrome.runtime.ManifestV3;
      chrome.runtime.getManifest = () => manifest as chrome.runtime.Manifest;
    });
  }
  // The content script shares the instance of an earlier one-shot, without a warning.
  const before = await tabId(serviceWorker, demoUrl('Work'));
  await page.evaluate((id) => tabs.listTabTools(id, files), before);
  expect(await page.evaluate(() => tabs.enableSite(tabs.sitePattern('http://localhost:1/a?b'), files))).toBeUndefined();

  // The content script starts in the tab that is already open, and the service worker hears from it.
  const work = await tabId(serviceWorker, demoUrl('Work'));
  const badge = (tabId: number) => serviceWorker.evaluate((tabId) => chrome.action.getBadgeText({ tabId }), tabId);
  await expect.poll(() => badge(work)).toBe('3');
  expect((await page.evaluate((id) => tabs.listTabTools(id, files), work)).issues).toEqual([]);
  expect(await page.evaluate(() => tabs.enabledSites())).toEqual(['http://localhost/*']);
  await openDemo(context, 'Trip');
  const trip = await tabId(serviceWorker, demoUrl('Trip'));
  await expect.poll(() => badge(trip)).toBe('3');

  // What a page reports is enough to run a tool in it.
  const reported = page.evaluate(async () => {
    const event = await new Promise<import('../src/tabs/index').TabToolsEvent>((resolve) => tabs.onTabTools(resolve));
    return { url: event.url, result: await tabs.executeTabTool(event.target, event.tools[0]!.id, {}, files).result };
  });
  await page.waitForTimeout(200);
  await demo.reload();
  expect(await reported).toMatchObject({ url: demoUrl('Work'), result: { status: expect.any(String) } });

  // An update removes registered scripts and keeps the permission: `syncSites()` brings them back.
  const scripts = () => serviceWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  await serviceWorker.evaluate(() => chrome.scripting.unregisterContentScripts());
  expect(await page.evaluate(() => tabs.syncSites(files))).toBeUndefined();
  expect(await scripts()).toMatchObject([{ matches: ['http://localhost/*'] }]);
  expect(await page.evaluate(() => tabs.syncSites())).toMatchObject({ code: 'library-file-missing' });

  // Disabled: the scripts are gone. A permission from the manifest cannot be removed, so this is pretended too.
  const left = await page.evaluate(async (pattern) => {
    chrome.permissions.remove = async () => true;
    chrome.permissions.getAll = async () => ({ origins: [], permissions: [] });
    return [await tabs.disableSite(pattern, files), await tabs.enabledSites()];
  }, 'http://localhost/*');
  expect(left).toEqual([undefined, []]);
  expect(await scripts()).toEqual([]);
  await demo.reload();
  await expect(demo.locator('#status')).toHaveText(/^Registered/);
  await demo.waitForTimeout(500);
  expect(await badge(work)).toBe('');
});

test('watchTab: a tab reports to the service worker until it is unwatched', async ({ launchWithExtension }) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withHostAccess() });
  const demo = await openDemo(context, 'Work');
  await openDemo(context, 'Trip');
  const page = await openTabsApi(context, extensionId);
  const work = await tabId(serviceWorker, demoUrl('Work'));
  const trip = await tabId(serviceWorker, demoUrl('Trip'));
  // The service worker of the example shows what `onTabTools()` tells it.
  const badge = (tabId: number) => page.evaluate((tabId) => chrome.action.getBadgeText({ tabId }), tabId);
  const register = (name: string) =>
    demo.evaluate((name) => {
      document.modelContext!.registerTool({ name, description: 'Extra', execute: () => 'extra' });
    }, name);
  await page.evaluate(() => {
    const log: string[] = [];
    tabs.onTabTools(({ support, tools }) => log.push(support.supported ? `${tools.length}` : support.issue.code));
    Object.assign(globalThis, { log });
  });
  const last = () => page.evaluate(() => log.at(-1));

  expect(await page.evaluate((id) => tabs.watchTab(id, files), work)).toBeUndefined();
  await expect.poll(() => badge(work)).toBe('3');
  await register('extra1');
  await expect.poll(() => badge(work)).toBe('4');

  // A stopped worker wakes up for a change, and for the next page.
  const cdp = await context.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await register('extra2');
  await expect.poll(() => badge(work)).toBe('5');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await demo.reload();
  await expect.poll(() => badge(work)).toBe('3');

  // A page it may not use: the list is gone, the reason is told, and the next page works again.
  await demo.goto('chrome://version');
  await expect.poll(last).toBe('restricted-url');
  await demo.goto(demoUrl('Work'));
  await expect.poll(() => badge(work)).toBe('3');
  await expect.poll(last).toBe('3');
  await demo.goto(demoUrl('Other'));
  await demo.goBack();
  await expect.poll(() => badge(work)).toBe('3');

  // Only the watched tab reports, and nothing does after `unwatchTab()`.
  expect(await badge(trip)).toBe('');
  expect(await page.evaluate(() => tabs.watchedTabs())).toEqual([work]);
  await page.evaluate((id) => tabs.unwatchTab(id), work);
  expect(await page.evaluate(() => tabs.watchedTabs())).toEqual([]);
  const before = await page.evaluate(() => log.length);
  await register('extra3');
  await demo.waitForTimeout(1500);
  await demo.reload();
  await demo.waitForTimeout(1500);
  expect(await page.evaluate(() => log.length)).toBe(before);
  expect(await badge(work)).toBe('');

  // Watched again in a page that has the script already, and followed when Chrome unloads the tab.
  await page.evaluate((id) => tabs.watchTab(id, files), work);
  await expect.poll(() => badge(work)).toBe('3');
  await page.evaluate((id) => tabs.unwatchTab(id), work);
  await page.evaluate((id) => tabs.watchTab(id, files), work);
  await expect.poll(() => page.evaluate(() => log.length)).toBeGreaterThan(before + 1);
  const replaced = await page.evaluate(async (id) => (await chrome.tabs.discard(id))?.id, work);
  await expect.poll(last).toBe('tab-discarded');
  expect(await page.evaluate(() => tabs.watchedTabs())).toEqual([replaced]);
  await page.evaluate((id) => chrome.tabs.reload(id!), replaced);
  await expect.poll(() => badge(replaced!)).toBe('3');
  await page.evaluate((id) => chrome.tabs.remove(id!), replaced);
  await expect.poll(() => page.evaluate(() => tabs.watchedTabs())).toEqual([]);
});

test('the entry of one approach loads only its own code', async ({ launchWithExtension }) => {
  const { context, serviceWorker, extensionId } = await launchWithExtension({ path: await withHostAccess() });
  await openDemo(context, 'Work');
  const page = await context.newPage();
  // A page of the extension without the library.
  await page.goto(`chrome-extension://${extensionId}/manifest.json`);
  const loaded: string[] = [];
  page.on('request', (request) => loaded.push(request.url().replace(/^.*\/|(-\w{8})?\.js$/g, '')));
  const out = await page.evaluate(
    async ({ id, files }) => {
      const { executeTabTool, listTabTools } = (await import(
        '/vendor/webmcp-consumer/tabs/one-shot.js' as string
      )) as TabsApi;
      const { target, tools } = await listTabTools(id, files);
      const { status } = await executeTabTool(target, 'list_todos', {}, files).result;
      return { tools: tools.length, status };
    },
    { id: await tabId(serviceWorker, demoUrl('Work')), files: FILES },
  );
  expect(out).toEqual({ tools: 3, status: 'success' });
  expect(loaded).toContain('one-shot');
  for (const other of ['connect', 'watch', 'sites', 'background', 'debug', 'follow']) {
    expect(loaded).not.toContain(other);
  }
});

test('withBackgroundTab runs in an inactive tab and closes it, also when the work fails', async ({
  launchWithExtension,
}) => {
  const { context, extensionId } = await launchWithExtension({ path: await withHostAccess() });
  const page = await openTabsApi(context, extensionId);
  const out = await page.evaluate(async (url) => {
    const count = async () => (await chrome.tabs.query({})).length;
    const before = await count();
    const done = await tabs.withBackgroundTab(url, async (tabId) => {
      const { target } = await tabs.listTabTools(tabId, { ...files, waitForTool: 'list_todos' });
      const { active } = await chrome.tabs.get(tabId);
      return { active, result: await tabs.executeTabTool(target, 'list_todos', {}, files).result };
    });
    const error = await tabs
      .withBackgroundTab(url, () => Promise.reject(new Error('work failed')))
      .catch((error) => error.message);
    return { done, error, left: (await count()) - before };
  }, demoUrl('Background'));
  expect(out).toMatchObject({
    done: { active: false, result: { status: 'success', data: { list: 'Background' } } },
    error: 'work failed',
    left: 0,
  });
});
