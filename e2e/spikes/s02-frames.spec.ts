// S2: can the top frame list and execute tools of same-origin and cross-origin iframes?
// S10: does getTools() return new Tool objects on every call; is source/window stable?
// S11: field shapes (undefined vs null, window vs source, absent title, inputSchema as object).
import { expect, ORIGIN, OTHER_ORIGIN, pageReady, record, test } from '../fixtures.ts';

test('S2: same-origin iframe tools are listed and executable from the top frame', async ({ page }, testInfo) => {
  await page.goto(`${ORIGIN}/iframe-same.html`);
  await pageReady(page);
  await page.frameLocator('#child').locator('body').waitFor();
  await page.waitForFunction(() => (document.getElementById('child') as HTMLIFrameElement).contentWindow?.spike?.ready);

  const out = await page.evaluate(async () => {
    const mc = document.modelContext!;
    const tools = await mc.getTools();
    const listed = tools.map((t) => ({ name: t.name, from: window.spike.describe(t).frame }));
    const run = async (name: string, from: string) => {
      const tool = tools.find((t) => t.name === name && window.spike.describe(t).frame === from);
      if (!tool) return { missing: true };
      try {
        return { result: await mc.executeTool(tool, { text: 'x' }) };
      } catch (e) {
        return { error: `${(e as Error).name}: ${(e as Error).message}` };
      }
    };
    // From inside the iframe: does it see the top frame's tools?
    const child = (document.getElementById('child') as HTMLIFrameElement).contentWindow as Window & typeof globalThis;
    const childTools = await child.document.modelContext!.getTools();
    return {
      listed,
      frameEcho: await run('frame_echo', 'frame[0]'),
      sharedTop: await run('shared_name', 'self'),
      sharedFrame: await run('shared_name', 'frame[0]'),
      childSees: childTools.map((t) => t.name),
    };
  });
  await record(testInfo, 's02-same-origin', out);
  expect(out.listed.filter((t) => t.name === 'shared_name')).toHaveLength(2);
  expect(out.frameEcho).toHaveProperty('result');
  expect(String((out.frameEcho as { result: string }).result)).toContain('frame-tools.html');
});

test('S2: cross-origin iframe tools need allow, exposedTo and fromOrigins', async ({ page }, testInfo) => {
  await page.goto(`${ORIGIN}/iframe-cross.html`);
  await pageReady(page);
  for (const id of ['allowed', 'noallow', 'noexpose']) {
    await page.frameLocator(`#${id}`).locator('p').waitFor();
  }
  await page.waitForTimeout(500); // let the iframes register

  const out = await page.evaluate(async (other) => {
    const mc = document.modelContext!;
    const names = async (opts?: WebMCP.ModelContextGetToolOptions) => {
      try {
        return (await mc.getTools(opts)).map((t) => `${t.name}@${t.origin}`);
      } catch (e) {
        return `${(e as Error).name}: ${(e as Error).message}`;
      }
    };
    const withOrigins = await mc.getTools({ fromOrigins: [other] });
    const xo = withOrigins.find((t) => t.name === 'xo_echo');
    let exec: unknown = 'not listed';
    if (xo) {
      try {
        exec = await mc.executeTool(xo, { text: 'cross' });
      } catch (e) {
        exec = `${(e as Error).name}: ${(e as Error).message}`;
      }
    }
    return {
      noOptions: await names(),
      fromOrigins: await names({ fromOrigins: [other] }),
      fromOwnAndOther: await names({ fromOrigins: [location.origin, other] }),
      exec,
      xoDescribed: xo ? window.spike.describe(xo) : null,
    };
  }, OTHER_ORIGIN);
  await record(testInfo, 's02-cross-origin', out);
  expect(out.noOptions).not.toContainEqual(expect.stringContaining('xo_'));
});

test('S10: getTools() returns new objects; source/window is stable', async ({ page }, testInfo) => {
  await page.goto(`${ORIGIN}/iframe-same.html`);
  await pageReady(page);
  await page.waitForFunction(() => (document.getElementById('child') as HTMLIFrameElement).contentWindow?.spike?.ready);
  const out = await page.evaluate(async () => {
    const mc = document.modelContext!;
    const a = await mc.getTools();
    const b = await mc.getTools();
    const frameOf = (t: WebMCP.Tool) => t.source ?? t.window;
    const pairs = a.map((t, i) => {
      const u = b[i]!;
      return {
        name: t.name,
        sameObject: t === u,
        sameSource: frameOf(t) === frameOf(u),
        sourceIsWindow: frameOf(t) === window,
        sourceIsChild: frameOf(t) === window.frames[0],
      };
    });
    // Re-registration with the same definition: old object rejects?
    const before = (await mc.getTools()).find((t) => t.name === 'top_echo')!;
    window.spike.unregister('top_echo');
    await window.spike.register({
      name: 'top_echo',
      title: 'Echo',
      description: 'Returns its input.',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
      annotations: { readOnlyHint: true },
      execute: (input: object) => ({ echo: input }),
    });
    let staleCall: string;
    try {
      staleCall = `resolved ${await mc.executeTool(before, {})}`;
    } catch (e) {
      staleCall = `${(e as Error).name}: ${(e as Error).message}`;
    }
    return {
      count: a.length,
      sameOrder: a.map((t) => t.name).join() === b.map((t) => t.name).join(),
      pairs,
      staleCall,
    };
  });
  await record(testInfo, 's10-identity', out);
  expect(out.pairs.every((p) => !p.sameObject)).toBe(true);
  expect(out.pairs.every((p) => p.sameSource)).toBe(true);
  // Not asserted: the behaviour differs per version (recorded in docs/05).
});

test('S11: field shapes of Tool', async ({ page }, testInfo) => {
  await page.goto(`${ORIGIN}/imperative.html`);
  await pageReady(page);
  const out = await page.evaluate(async () => {
    const tools = await document.modelContext!.getTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, window.spike.describe(t)]));
    const bare = tools.find((t) => t.name === 'bare')!;
    let clone: string;
    try {
      structuredClone(bare);
      clone = 'ok';
    } catch (e) {
      clone = `${(e as Error).name}: ${(e as Error).message}`;
    }
    return {
      order: tools.map((t) => t.name),
      bare: byName.bare,
      add: byName.add,
      echo: byName.echo,
      stringify: (() => {
        try {
          return JSON.stringify(bare);
        } catch (e) {
          return `${(e as Error).name}: ${(e as Error).message.split('\n')[0]}`;
        }
      })(),
      spreadKeys: Object.keys({ ...bare }),
      structuredClone: clone,
    };
  });
  await record(testInfo, 's11-shapes', out);
  expect(out.order).toEqual([...out.order].sort());
});
