// S13: exact rejections of executeTool / getTools / registerTool.
import { ORIGIN, pageReady, record, test } from '../fixtures.ts';

test('S13: rejections for bad input, options, aborts and stale tools', async ({ page }, testInfo) => {
  await page.goto(`${ORIGIN}/imperative.html`);
  await pageReady(page);
  const out = await page.evaluate(async () => {
    const mc = document.modelContext!;
    const fmt = (e: unknown) =>
      e instanceof Error || e instanceof DOMException
        ? { name: e.name, message: e.message, isDOMException: e instanceof DOMException }
        : { nonError: String(e), type: typeof e };
    const attempt = async (p: () => Promise<unknown>) => {
      try {
        const v = await p();
        return { resolved: v };
      } catch (e) {
        return { rejected: fmt(e) };
      }
    };
    const tools = await mc.getTools();
    const echo = tools.find((t) => t.name === 'echo')!;
    const slow = tools.find((t) => t.name === 'slow')!;
    const throws = tools.find((t) => t.name === 'throws')!;
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const exec = (input: unknown) => attempt(() => mc.executeTool(echo, input as object));
    const results: Record<string, unknown> = {
      inputString: await exec('{"text":"x"}'),
      inputArray: await exec([1]),
      inputNumber: await exec(42),
      inputNull: await exec(null),
      inputUndefined: await exec(undefined),
      inputBigInt: await exec({ a: 1n }),
      inputCyclic: await exec(cyclic),
      inputFunction: await exec({ f() {} }),
      inputDate: await exec({ d: new Date(0) }),
      fakeTool: await attempt(() => mc.executeTool({} as WebMCP.Tool, {})),
      nullTool: await attempt(() => mc.executeTool(null as unknown as WebMCP.Tool, {})),
      throwingTool: await attempt(() => mc.executeTool(throws, {})),
      fromOriginsHttpRemote: await attempt(
        async () => (await mc.getTools({ fromOrigins: ['http://example.com'] })).length,
      ),
      fromOriginsHttpsRemote: await attempt(
        async () => (await mc.getTools({ fromOrigins: ['https://example.com'] })).length,
      ),
      fromOriginsGarbage: await attempt(async () => (await mc.getTools({ fromOrigins: ['not a url'] })).length),
      fromOriginsWildcard: await attempt(async () => (await mc.getTools({ fromOrigins: ['*'] })).length),
      fromOriginsWithPath: await attempt(
        async () => (await mc.getTools({ fromOrigins: [`${location.origin}/x`] })).length,
      ),
    };
    // Aborts.
    const c1 = new AbortController();
    setTimeout(() => c1.abort(), 100);
    results.abortNoReason = await attempt(() => mc.executeTool(slow, { ms: 5000 }, { signal: c1.signal }));
    const c2 = new AbortController();
    const reason = { custom: 'timeout-marker' };
    setTimeout(() => c2.abort(reason), 100);
    const r2 = await attempt(() => mc.executeTool(slow, { ms: 5000 }, { signal: c2.signal }));
    results.abortCustomReason = r2;
    results.abortCustomReasonIdentity = await mc
      .executeTool(slow, { ms: 5000 }, { signal: AbortSignal.abort(reason) })
      .then(
        () => 'resolved',
        (e) => (e === reason ? 'same object' : fmt(e)),
      );
    results.abortAlreadyAborted = await attempt(() =>
      mc.executeTool(slow, { ms: 5000 }, { signal: AbortSignal.abort() }),
    );
    // Unregistered tool.
    window.spike.unregister('echo');
    results.unregistered = await attempt(() => mc.executeTool(echo, {}));
    await new Promise((r) => setTimeout(r, 300));
    results.pageLog = window.spike.log.filter((e) => e.event.startsWith('event:tool') || e.event.startsWith('slow'));
    return results;
  });
  await record(testInfo, 's13-rejections', out);
});

test('S13: blocked tools policy', async ({ page }, testInfo) => {
  await page.goto(`${ORIGIN}/blocked.html`);
  await pageReady(page);
  const out = await page.evaluate(async () => {
    const mc = document.modelContext!;
    const fmt = (e: unknown) => ({ name: (e as Error).name, message: (e as Error).message });
    const attempt = async (p: () => unknown) => {
      try {
        return { resolved: await p() };
      } catch (e) {
        return { rejected: fmt(e) };
      }
    };
    return {
      getTools: await attempt(async () => (await mc.getTools()).length),
      waitForToolsUntil: await attempt(() => (mc.waitForToolsUntil ? mc.waitForToolsUntil(Promise.resolve()) : 'n/a')),
      registerLog: window.spike.log,
    };
  });
  await record(testInfo, 's13-blocked', out);
});
