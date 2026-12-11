// S0: how to enable WebMCP from the command line for Playwright / CI.
import { ENABLE_WEBMCP, expect, ORIGIN, record, test } from '../fixtures.ts';

const variants: { label: string; args: string[]; expected: boolean }[] = [
  { label: 'no flag', args: [], expected: false },
  { label: '--enable-features=WebMCP', args: [ENABLE_WEBMCP], expected: true },
  { label: '--enable-features=WebMCPTesting', args: ['--enable-features=WebMCPTesting'], expected: false },
  {
    label: '--enable-experimental-web-platform-features',
    args: ['--enable-experimental-web-platform-features'],
    expected: true,
  },
];

test('S0: command-line switches that expose document.modelContext', async ({ launchChrome }, testInfo) => {
  const results: Record<string, unknown> = {};
  for (const { label, args, expected } of variants) {
    const browser = await launchChrome({ flag: false, args });
    const page = await browser.newPage();
    await page.goto(`${ORIGIN}/landing.html`);
    const probe = await page.evaluate(async () => ({
      isSecureContext,
      hasModelContext: 'modelContext' in document,
      getTools: document.modelContext ? (await document.modelContext.getTools()).length : null,
    }));
    results[label] = { version: browser.version(), ...probe };
    expect.soft(probe.hasModelContext, label).toBe(expected);
  }
  await record(testInfo, 's00-enable', results);
});
