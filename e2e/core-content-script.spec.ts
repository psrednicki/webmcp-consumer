// Core in an extension content script (ISOLATED world): `local` and frame 0 rely on `tool.source === window`
// holding across worlds, which spike S10 only showed in the main world.
import { expect, inContentScript, ORIGIN, pageReady, test } from './fixtures.ts';
import { prepareCoreExtension } from './library.ts';

type Listed = { support: unknown; tools: { id: string; name: string; local: boolean }[] };

test('marks this frame’s tools as local in the ISOLATED world', async ({ launchWithExtension }) => {
  const { context } = await launchWithExtension({ path: await prepareCoreExtension() });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/iframe-same.html`);
  await pageReady(page);
  await page.waitForFunction(
    () => (document.getElementById('child') as HTMLIFrameElement | null)?.contentWindow?.spike?.ready === true,
  );

  const all = await inContentScript<Listed>(page, 'list');
  expect(all.support).toEqual({ supported: true });
  const top = all.tools.filter((t) => t.name.startsWith('top_'));
  const frame = all.tools.filter((t) => t.name.startsWith('frame_'));
  expect(top).toHaveLength(8);
  expect(top.every((t) => t.local && t.id.startsWith('0:'))).toBe(true);
  expect(frame).toHaveLength(8);
  expect(frame.every((t) => !t.local && t.id.startsWith('1:'))).toBe(true);

  const local = await inContentScript<Listed>(page, 'list', { scope: 'local' });
  expect(local.tools.map((t) => t.name).sort()).toEqual([...top.map((t) => t.name), 'shared_name'].sort());

  const shared = await inContentScript(page, 'execute', { name: 'shared_name' });
  expect(shared).toMatchObject({ status: 'success', data: { from: 'top' } });
});
