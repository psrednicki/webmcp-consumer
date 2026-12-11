// S7: can "flag off", "no OT token" and "tools policy disabled" be told apart without getTools()?
import { expect, ORIGIN, OTHER_ORIGIN, record, test } from '../fixtures.ts';

const probe = () => {
  const fp = (document as unknown as { featurePolicy?: { allowsFeature(f: string): boolean; features(): string[] } })
    .featurePolicy;
  return {
    hasModelContext: 'modelContext' in document,
    modelContextInterface: typeof (globalThis as Record<string, unknown>).ModelContext,
    toolActivatedEventInterface: typeof (globalThis as Record<string, unknown>).ToolActivatedEvent,
    featurePolicyAllowsTools: fp?.allowsFeature('tools') ?? null,
    featurePolicyKnowsTools: fp?.features().includes('tools') ?? null,
    hasPermissionsPolicy: 'permissionsPolicy' in document,
    userAgentData: (navigator as unknown as { userAgentData?: { brands: { brand: string; version: string }[] } })
      .userAgentData?.brands,
  };
};

test('S7: signals available before getTools()', async ({ page, launchChrome }, testInfo) => {
  const out: Record<string, unknown> = {};
  // Flag on: normal page, blocked page, cross-origin iframe without allow="tools".
  await page.goto(`${ORIGIN}/landing.html`);
  out.flagOn = await page.evaluate(probe);
  await page.goto(`${ORIGIN}/blocked.html`);
  out.flagOnBlocked = await page.evaluate(probe);
  out.flagOnBlockedGetTools = await page.evaluate(async () =>
    document.modelContext!.getTools().then(
      (t) => `resolved ${t.length}`,
      (e: Error) => `${e.name}: ${e.message}`,
    ),
  );
  await page.goto(`${ORIGIN}/iframe-cross.html`);
  await page.frameLocator('#noallow').locator('p').waitFor();
  const noAllow = page.frames().find((f) => f.url().startsWith(OTHER_ORIGIN) && f.url().includes('xna_'))!;
  out.flagOnCrossIframeNoAllow = await noAllow.evaluate(probe);
  const allowed = page.frames().find((f) => f.url().startsWith(OTHER_ORIGIN) && f.url().includes('xo_'))!;
  out.flagOnCrossIframeAllow = await allowed.evaluate(probe);
  // Flag off (equivalent to a page without an OT token).
  const off = await (await launchChrome({ flag: false })).newPage();
  await off.goto(`${ORIGIN}/landing.html`);
  out.flagOff = await off.evaluate(probe);
  await off.goto(`${ORIGIN}/blocked.html`);
  out.flagOffBlocked = await off.evaluate(probe);
  await record(testInfo, 's07-detection', out);
  expect((out.flagOnBlocked as { hasModelContext: boolean }).hasModelContext).toBe(true);
});
