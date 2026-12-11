// `/extension` in the core test extension's service worker (ESM build): `diagnoseTab()` on a healthy tab, a tab
// without host permission (with and without `tabs`), `chrome://`, `file://`, a closed tab and a tab whose content
// script was registered after it loaded (what a tab opened before installation looks like), plus
// `explainChromeError()` on the errors Chrome really throws there.

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Worker } from '@playwright/test';
import { expect, ORIGIN, OTHER_ORIGIN, pageReady, test } from './fixtures.ts';
import { prepareCoreExtension } from './library.ts';

type DiagnoseReport = import('../src/extension/index').DiagnoseReport;
type WebMCPIssue = import('../src/index').WebMCPIssue;
type E2E = {
  registerContentScript(): Promise<void>;
  diagnoseTab(tabId: number): Promise<DiagnoseReport>;
  explain(call: () => Promise<unknown>): Promise<WebMCPIssue | null>;
  tabId(url: string): Promise<number>;
  hold(tabId: number): Promise<void>;
};
declare const e2e: E2E;

const codes = (report: DiagnoseReport) => report.issues.map((issue) => issue.code);

/** Diagnoses the tab showing `url`. */
function diagnose(serviceWorker: Worker, url: string): Promise<DiagnoseReport> {
  return serviceWorker.evaluate(async (url) => e2e.diagnoseTab(await e2e.tabId(url)), url);
}

test('a healthy tab: library-not-loaded until the content script creates an instance', async ({
  launchWithExtension,
  cft,
}) => {
  const { context, serviceWorker } = await launchWithExtension({ path: await prepareCoreExtension() });
  const page = await context.newPage();
  const url = `${ORIGIN}/imperative.html`;
  await page.goto(url);
  await pageReady(page);

  // The test content script loads the IIFE but creates an instance only on demand.
  const before = await diagnose(serviceWorker, url);
  expect(codes(before)).toEqual(['library-not-loaded']);
  expect(before.ok).toBe(false);

  await serviceWorker.evaluate(async (url) => e2e.hold(await e2e.tabId(url)), url);
  const after = await diagnose(serviceWorker, url);
  expect(after).toEqual({ ok: true, issues: [], url, chromeVersion: Number.parseInt(cft.buildId, 10) });
});

test('a tab without host permission → missing-host-permission', async ({ launchWithExtension }) => {
  const { context, serviceWorker } = await launchWithExtension({ path: await prepareCoreExtension() });
  const page = await context.newPage();
  // host_permissions and the content script cover only http://localhost/*.
  const url = `${OTHER_ORIGIN}/imperative.html`;
  await page.goto(url);
  await pageReady(page);

  const report = await diagnose(serviceWorker, url);
  expect(report.url).toBe(url);
  expect(codes(report)).toEqual(['missing-host-permission', 'content-script-not-matching']);
  expect(report.issues[0]?.hint).toContain('"host_permissions": ["http://127.0.0.1/*"]');

  const explained = await serviceWorker.evaluate(async (url) => {
    const tabId = await e2e.tabId(url);
    return e2e.explain(() => chrome.scripting.executeScript({ target: { tabId }, func: () => 1 }));
  }, url);
  expect(explained).toMatchObject({ code: 'missing-host-permission' });
  expect(explained?.hint).toContain('"host_permissions": ["http://127.0.0.1/*"]');
});

test('host permissions are checked by origin and port', async ({ launchWithExtension }) => {
  // A port-specific grant must not be reported as missing (permissions.contains is asked about the exact port).
  const url = `${ORIGIN}/imperative.html`;
  const port = new URL(ORIGIN).port;
  const path = await prepareCoreExtension((manifest) => ({
    ...manifest,
    host_permissions: [`http://localhost:${port}/*`],
  }));
  const { context, serviceWorker } = await launchWithExtension({ path });
  const page = await context.newPage();
  await page.goto(url);
  await pageReady(page);
  const report = await serviceWorker.evaluate(async (url) => {
    const tabId = await e2e.tabId(url);
    await e2e.hold(tabId);
    return e2e.diagnoseTab(tabId);
  }, url);
  expect(report).toMatchObject({ ok: true, issues: [] });
});

test('a host reached only by the content script → missing-host-permission warning', async ({ launchWithExtension }) => {
  // permissions.contains is true for content script hosts, but scripting.executeScript is not allowed there.
  const path = await prepareCoreExtension((manifest) => ({ ...manifest, host_permissions: [] }));
  const { context, serviceWorker } = await launchWithExtension({ path });
  const page = await context.newPage();
  const url = `${ORIGIN}/imperative.html`;
  await page.goto(url);
  await pageReady(page);

  const out = await serviceWorker.evaluate(async (url) => {
    const tabId = await e2e.tabId(url);
    return {
      contains: await chrome.permissions.contains({ origins: ['http://localhost/*'] }),
      executed: await e2e.explain(() => chrome.scripting.executeScript({ target: { tabId }, func: () => 1 })),
      report: await e2e.diagnoseTab(tabId),
    };
  }, url);
  expect(out.contains).toBe(true);
  expect(out.executed).toMatchObject({ code: 'missing-host-permission' });
  expect(codes(out.report)).toEqual(['missing-host-permission']);
  expect(out.report.issues[0]?.severity).toBe('warning');
  expect(out.report.ok).toBe(true);
});

test('without the tabs permission the URL is unreadable → missing-host-permission', async ({ launchWithExtension }) => {
  const path = await prepareCoreExtension((manifest) => ({ ...manifest, permissions: ['scripting'] }));
  const { context, serviceWorker } = await launchWithExtension({ path });
  const page = await context.newPage();
  await page.goto(`${OTHER_ORIGIN}/imperative.html`);
  await pageReady(page);

  const report = await diagnose(serviceWorker, 'unreadable');
  expect(report.url).toBeUndefined();
  expect(codes(report)).toEqual(['missing-host-permission']);
  expect(report.issues[0]?.message).toContain("Cannot read this tab's URL");
});

test('chrome:// → restricted-url', async ({ launchWithExtension }) => {
  const { context, serviceWorker } = await launchWithExtension({ path: await prepareCoreExtension() });
  const page = await context.newPage();
  await page.goto('chrome://version/');

  const report = await diagnose(serviceWorker, 'chrome://version/');
  expect(report.url).toBe('chrome://version/');
  expect(codes(report)).toEqual(['restricted-url']);

  const explained = await serviceWorker.evaluate(async () => {
    const tabId = await e2e.tabId('chrome://version/');
    return e2e.explain(() => chrome.scripting.executeScript({ target: { tabId }, func: () => 1 }));
  });
  expect(explained).toMatchObject({ code: 'restricted-url' });
});

test('file:// follows the file access setting', async ({ launchWithExtension }) => {
  const { context, serviceWorker } = await launchWithExtension({ path: await prepareCoreExtension() });
  const page = await context.newPage();
  const url = pathToFileURL(resolve(import.meta.dirname, 'pages', 'landing.html')).href;
  await page.goto(url);

  // An extension loaded with --load-extension may already have file access; the report must follow the setting.
  const { allowed, report } = await serviceWorker.evaluate(async (url) => {
    const allowed = await chrome.extension.isAllowedFileSchemeAccess();
    return { allowed, report: await e2e.diagnoseTab(await e2e.tabId(url)) };
  }, url);
  expect(report.url).toBe(url);
  expect(codes(report)).toEqual([
    ...(allowed ? [] : ['file-access-disabled']),
    'missing-host-permission',
    'content-script-not-matching',
  ]);
  expect(report.issues.find((issue) => issue.code === 'missing-host-permission')?.hint).toContain('file:///*');
});

test('a closed tab → tab-closed', async ({ launchWithExtension }) => {
  const { serviceWorker } = await launchWithExtension({ path: await prepareCoreExtension() });
  const out = await serviceWorker.evaluate(async () => ({
    report: await e2e.diagnoseTab(999_999),
    sent: await e2e.explain(() => chrome.tabs.sendMessage(999_999, 'ping')),
  }));
  expect(codes(out.report)).toEqual(['tab-closed']);
  // S8: sendMessage to a tab that does not exist says "Receiving end does not exist".
  expect(out.sent).toMatchObject({ code: 'no-receiver' });
});

test('a tab opened before the content script existed → library-not-loaded until it reloads', async ({
  launchWithExtension,
}) => {
  // No manifest content script: the test registers it after the tab loaded, which leaves the tab as if it had been
  // opened before installation (Chrome injects declared scripts on later navigations only).
  const path = await prepareCoreExtension(({ content_scripts: _, ...manifest }) => manifest);
  const { context, serviceWorker } = await launchWithExtension({ path });
  const page = await context.newPage();
  const url = `${ORIGIN}/imperative.html`;
  await page.goto(url);
  await pageReady(page);
  await serviceWorker.evaluate(() => e2e.registerContentScript());

  const out = await serviceWorker.evaluate(async (url) => {
    const tabId = await e2e.tabId(url);
    return {
      report: await e2e.diagnoseTab(tabId),
      sent: await e2e.explain(() => chrome.tabs.sendMessage(tabId, 'ping')),
    };
  }, url);
  expect(codes(out.report)).toEqual(['library-not-loaded']);
  expect(out.report.issues[0]?.hint).toContain('Tabs opened before installation need a reload');
  expect(out.sent).toMatchObject({ code: 'no-receiver' });

  // After a reload the content script runs; a client's script would then create its instance.
  await page.reload();
  await pageReady(page);
  const healed = await serviceWorker.evaluate(async (url) => {
    const tabId = await e2e.tabId(url);
    await e2e.hold(tabId);
    return e2e.diagnoseTab(tabId);
  }, url);
  expect(healed).toMatchObject({ ok: true, issues: [] });
});
