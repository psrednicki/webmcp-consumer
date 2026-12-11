// S1: does document.modelContext exist in a content script (ISOLATED world)
//   a) with the flag, without a token (flag half), and
//   b) on a page with an origin-trial token, without the flag (token half, needs WEBMCP_OT_TOKEN, P24)?
import { expect, inContentScript, ORIGIN, pageReady, record, test } from '../fixtures.ts';

type Probe = { hasModelContext: boolean; tools?: string[]; getToolsError?: unknown };

test('S1a: flag, no token: content script sees and executes page tools', async ({ launchWithExtension }, testInfo) => {
  const { context } = await launchWithExtension({ flag: true });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/imperative.html`);
  await pageReady(page);

  const mainWorld = await page.evaluate(() => 'modelContext' in document);
  const probe = await inContentScript<Probe>(page, 'probe');
  const exec = await inContentScript(page, 'execute', { name: 'echo', input: { text: 'hi' } });
  await record(testInfo, 's01a-flag', { mainWorld, probe, exec });

  expect(mainWorld).toBe(true);
  expect(probe.hasModelContext).toBe(true);
  expect(probe.tools).toContain('echo');
  expect(exec).toMatchObject({ type: 'string' });
});

test('S1b: no flag, no token: API absent in both worlds', async ({ launchWithExtension }, testInfo) => {
  const { context } = await launchWithExtension({ flag: false });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/ot.html`);
  const mainWorld = await page.evaluate(() => 'modelContext' in document);
  const probe = await inContentScript<Probe>(page, 'probe');
  await record(testInfo, 's01b-no-flag-no-token', { tokenSet: !!process.env.WEBMCP_OT_TOKEN, mainWorld, probe });
  test.skip(!!process.env.WEBMCP_OT_TOKEN, 'token set: covered by S1c');
  expect(mainWorld).toBe(false);
  expect(probe.hasModelContext).toBe(false);
});

test('S1c: token, no flag: content script sees the OT-enabled API', async ({ launchWithExtension }, testInfo) => {
  test.skip(!process.env.WEBMCP_OT_TOKEN, 'pending: needs the owner-registered origin-trial token in WEBMCP_OT_TOKEN');
  const { context } = await launchWithExtension({ flag: false });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/ot.html`);
  await page.waitForFunction(() => (window as unknown as { otReady?: boolean }).otReady === true);
  const mainWorld = await page.evaluate(() => 'modelContext' in document);
  const probe = await inContentScript<Probe>(page, 'probe');
  const exec = probe.hasModelContext
    ? await inContentScript(page, 'execute', { name: 'ot_echo', input: { text: 'hi' } })
    : null;
  await record(testInfo, 's01c-token', { mainWorld, probe, exec });
  expect(mainWorld).toBe(true);
  // If this fails while mainWorld is true, apply the P27 contingency (MAIN-world recipe).
  expect(probe.hasModelContext).toBe(true);
});
