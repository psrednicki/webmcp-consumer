import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebMCP, type ToolResult, type WebMCPConsumer } from '../../src/index';
import { type FakeModelContext, flush, installFake, RESOLVE_NULL, type Shape, uninstallFake } from './fake';

let fake: FakeModelContext;

const otherFrame = {};

function never(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
}

async function setup(shape: Shape = 160): Promise<WebMCPConsumer> {
  fake = installFake(shape);
  fake.register({ name: 'echo', description: 'Echo', execute: (input) => ({ echo: input }) });
  fake.register({ name: 'text', description: 'Plain text', execute: () => 'plain string' });
  fake.register({ name: 'nothing', description: 'Undefined', execute: () => undefined });
  fake.register({ name: 'throws', description: 'Throws', execute: () => Promise.reject(new Error('boom')) });
  fake.register({ name: 'slow', description: 'Never returns', execute: (_input, { signal }) => never(signal) });
  fake.register({ name: 'deaf', description: 'Ignores the signal', execute: () => new Promise(() => {}) });
  const webmcp = createWebMCP();
  await flush();
  return webmcp;
}

async function run<T = unknown>(promise: Promise<ToolResult<T>>, ms = 0): Promise<ToolResult<T>> {
  await flush(ms);
  return promise;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  uninstallFake();
  vi.useRealTimers();
});

describe.each([157, 159, 160] as Shape[])('execute on Chrome %i', (shape) => {
  it('parses JSON results and keeps raw', async () => {
    const webmcp = await setup(shape);
    const result = await run(webmcp.execute<{ echo: unknown }>('echo', { text: 'hi' }).result);
    expect(result).toEqual({ status: 'success', data: { echo: { text: 'hi' } }, raw: '{"echo":{"text":"hi"}}' });
  });

  it('falls back to the raw string for non-JSON results', async () => {
    const webmcp = await setup(shape);
    expect(await run(webmcp.execute('text').result)).toEqual({
      status: 'success',
      data: 'plain string',
      raw: 'plain string',
    });
    expect(await run(webmcp.execute('nothing').result)).toEqual({
      status: 'success',
      data: 'undefined',
      raw: 'undefined',
    });
  });

  it('accepts arrays as input (P34)', async () => {
    const webmcp = await setup(shape);
    expect(await run(webmcp.execute('echo', [1, 'two']).result)).toMatchObject({ data: { echo: [1, 'two'] } });
  });

  it('maps a throwing tool to tool-failed (157: UnknownError, P33)', async () => {
    const webmcp = await setup(shape);
    const result = await run(webmcp.execute('throws').result);
    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'tool-failed',
        execution: 'unknown',
        retriable: false,
        cause: { name: shape === 157 ? 'UnknownError' : 'OperationError' },
      },
    });
  });

  it('runs by id and rejects a stale id without running the new definition', async () => {
    const webmcp = await setup(shape);
    const v1 = webmcp.tools.find((t) => t.name === 'echo')!.id;
    const ran = vi.fn(() => 'v2');
    fake.register({ name: 'echo', description: 'Echo v2', execute: ran });
    await flush();
    const stale = await run(webmcp.execute(v1).result);
    expect(stale).toMatchObject({ status: 'error', error: { code: 'not-found' } });
    expect(ran).not.toHaveBeenCalled();
    expect(await run(webmcp.execute('echo').result)).toMatchObject({ status: 'success', raw: 'v2' });
  });

  it('applies a pending change before running by id (157 runs stale Tools, S10)', async () => {
    const webmcp = await setup(shape);
    const v1 = webmcp.tools.find((t) => t.name === 'echo')!.id;
    const ran = vi.fn(() => 'v2');
    fake.register({ name: 'echo', description: 'Echo v2', execute: ran });
    // Still inside the debounce window: the instance has not re-read the list yet.
    const result = await run(webmcp.execute(v1).result);
    expect(result).toMatchObject({ status: 'error', error: { code: 'not-found' } });
    expect(ran).not.toHaveBeenCalled();
  });
});

describe('execute', () => {
  it('waits for ready before resolving the name (P22)', async () => {
    fake = installFake();
    fake.register({ name: 'echo', description: 'Echo', execute: (input) => input });
    const webmcp = createWebMCP();
    const call = webmcp.execute('echo', { a: 1 });
    expect(fake.executeCalls).toBe(0);
    expect(await run(call.result, 150)).toMatchObject({ status: 'success', data: { a: 1 } });
  });

  it('times out from the call even if the page ignores the signal', async () => {
    const webmcp = await setup();
    const call = webmcp.execute('deaf', {}, { timeoutMs: 1000 });
    let settled: ToolResult | undefined;
    void call.result.then((r) => {
      settled = r;
    });
    await flush(999);
    expect(settled).toBeUndefined();
    await flush(1);
    expect(settled).toMatchObject({
      status: 'error',
      error: { code: 'timeout', execution: 'unknown', retriable: false },
    });
  });

  it('keeps a failure the tool reports in its own result as success (P44)', async () => {
    const webmcp = await setup();
    const data = { content: [{ type: 'text', text: 'No matching row' }], isError: true };
    fake.register({ name: 'fails', description: 'Reports a failure', execute: () => data });
    await flush();
    expect(await run(webmcp.execute('fails').result)).toEqual({ status: 'success', data, raw: JSON.stringify(data) });
  });

  it('defaults timeoutMs to 60 000', async () => {
    const webmcp = await setup();
    const result = webmcp.execute('slow').result;
    let settled = false;
    void result.then(() => {
      settled = true;
    });
    await flush(59_999);
    expect(settled).toBe(false);
    await flush(1);
    expect(await result).toMatchObject({ error: { code: 'timeout' } });
  });

  it.each([2 ** 31, 3e9, 2 ** 32 + 100])('caps timeoutMs: %d at the longest timer delay', async (timeoutMs) => {
    const webmcp = await setup();
    let settled: ToolResult | undefined;
    void webmcp.execute('slow', {}, { timeoutMs }).result.then((r) => {
      settled = r;
    });
    await flush(2 ** 31 - 2);
    expect(settled).toBeUndefined();
    await flush(1);
    expect(settled).toMatchObject({ error: { code: 'timeout' } });
  });

  it('never times out with timeoutMs: Infinity', async () => {
    const webmcp = await setup();
    const call = webmcp.execute('slow', {}, { timeoutMs: Number.POSITIVE_INFINITY });
    let settled = false;
    void call.result.then(() => {
      settled = true;
    });
    await flush(10 * 60_000);
    expect(settled).toBe(false);
    call.cancel();
    expect(await call.result).toMatchObject({ error: { code: 'cancelled' } });
  });

  it('cancel() settles at once and aborts the page signal', async () => {
    const webmcp = await setup();
    const call = webmcp.execute('slow');
    await flush(10);
    call.cancel();
    expect(await call.result).toMatchObject({ status: 'error', error: { code: 'cancelled', retriable: false } });
    call.cancel();
  });

  it('a caller signal cancels, also when already aborted', async () => {
    const webmcp = await setup();
    const controller = new AbortController();
    const call = webmcp.execute('slow', {}, { signal: controller.signal });
    await flush(10);
    controller.abort(new Error('caller reason'));
    expect(await call.result).toMatchObject({ error: { code: 'cancelled' } });
    const before = fake.executeCalls;
    const early = webmcp.execute('echo', {}, { signal: AbortSignal.abort() });
    expect(await run(early.result)).toMatchObject({ error: { code: 'cancelled' } });
    expect(fake.executeCalls).toBe(before);
  });

  it('reports a navigation as navigated: null result and foreign AbortError (P31)', async () => {
    const webmcp = await setup();
    fake.register({ name: 'submit', description: 'Declarative', execute: () => RESOLVE_NULL });
    fake.register({
      name: 'navigate',
      description: 'Imperative',
      execute: () => Promise.reject(new DOMException('Tool execution aborted.', 'AbortError')),
    });
    await flush();
    expect(await run(webmcp.execute('submit').result)).toEqual({ status: 'navigated' });
    expect(await run(webmcp.execute('navigate').result)).toEqual({ status: 'navigated' });
  });

  it('settles in-flight calls as navigated on pagehide and aborts them', async () => {
    const webmcp = await setup();
    const aborted = vi.fn();
    fake.register({
      name: 'watch',
      description: 'Records the abort',
      execute: (_input, { signal }) => {
        signal.addEventListener('abort', aborted);
        return never(signal);
      },
    });
    await flush();
    const call = webmcp.execute('watch');
    await flush(10);
    window.dispatchEvent(new Event('pagehide'));
    expect(await call.result).toEqual({ status: 'navigated' });
    expect(aborted).toHaveBeenCalledTimes(1);
  });

  it('destroy() cancels in-flight calls and later calls', async () => {
    const webmcp = await setup();
    const call = webmcp.execute('slow');
    await flush(10);
    webmcp.destroy();
    expect(await call.result).toMatchObject({
      error: { code: 'cancelled', execution: 'unknown', message: 'The instance was destroyed.' },
    });
    expect(await run(webmcp.execute('echo').result)).toMatchObject({ error: { code: 'cancelled' } });
  });

  it('rejects primitive and null input without calling the page', async () => {
    const webmcp = await setup();
    for (const input of ['str', 42, null]) {
      const result = await run(webmcp.execute('echo', input as never).result);
      expect(result).toMatchObject({
        status: 'error',
        error: { code: 'invalid-input', execution: 'not-started', retriable: false },
      });
    }
    expect(fake.executeCalls).toBe(0);
  });

  it('maps a TypeError from the browser to invalid-input', async () => {
    const webmcp = await setup();
    fake.register({
      name: 'bigint',
      description: 'Browser rejects input',
      execute: () => Promise.reject(new DOMException('ignored', 'AbortError')),
    });
    await flush();
    vi.spyOn(fake, 'executeTool').mockRejectedValueOnce(new TypeError('Do not know how to serialize a BigInt'));
    expect(await run(webmcp.execute('bigint', {}).result)).toMatchObject({ error: { code: 'invalid-input' } });
  });

  it.each([
    ['InvalidStateError', 'invalid-state', true],
    ['NotAllowedError', 'permissions-policy', false],
    ['NotSupportedError', 'opaque-origin', false],
    ['DataError', 'invalid-input', false],
    ['SyntaxError', 'unknown-error', false],
  ])('maps %s to %s', async (name, code, retriable) => {
    const webmcp = await setup();
    vi.spyOn(fake, 'executeTool').mockRejectedValueOnce(new DOMException('x', name));
    expect(await run(webmcp.execute('echo').result)).toMatchObject({
      error: { code, retriable, execution: code === 'unknown-error' ? 'unknown' : 'not-started', cause: { name } },
    });
  });

  it('reports an unknown name and id as not-found', async () => {
    const webmcp = await setup();
    expect(await run(webmcp.execute('missing').result)).toMatchObject({ error: { code: 'not-found' } });
    expect(await run(webmcp.execute('old:missing:1').result)).toMatchObject({ error: { code: 'not-found' } });
  });

  it('resolves a name to the local tool first, else the only match, else ambiguous-name', async () => {
    const webmcp = await setup();
    fake.register({ name: 'echo', description: 'frame echo', execute: () => 'frame' }, { frame: otherFrame });
    fake.register({ name: 'remote', description: 'frame only', execute: () => 'remote' }, { frame: otherFrame });
    fake.register({ name: 'twin', description: 'a', execute: () => 'a' }, { frame: otherFrame });
    fake.register({ name: 'twin', description: 'b', execute: () => 'b' }, { frame: {} });
    await flush();
    expect(await run(webmcp.execute('echo', {}).result)).toMatchObject({ data: { echo: {} } });
    expect(await run(webmcp.execute('remote').result)).toMatchObject({ raw: 'remote' });
    const ambiguous = await run(webmcp.execute('twin').result);
    expect(ambiguous).toMatchObject({ error: { code: 'ambiguous-name' } });
    if (ambiguous.status === 'error') expect(ambiguous.error.hint).toMatch(/Call it by id: .+:1:twin:1, .+:2:twin:1$/);
    expect(await run(webmcp.execute(webmcp.tools.filter((t) => t.name === 'twin')[1]?.id ?? '').result)).toMatchObject({
      raw: 'b',
    });
  });

  it('retries once after NotFoundError when the definition is unchanged', async () => {
    const webmcp = await setup(159);
    const ran = vi.fn(() => 'again');
    // An identical re-registration the instance has not seen: the native Tool it holds is stale.
    fake.register({ name: 'echo', description: 'Echo', execute: ran }, { silent: true });
    const result = await run(webmcp.execute('echo').result);
    expect(result).toMatchObject({ status: 'success', raw: 'again' });
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it('does not retry after NotFoundError when the definition changed', async () => {
    const webmcp = await setup(159);
    const ran = vi.fn(() => 'v2');
    fake.register({ name: 'echo', description: 'Echo v2', execute: ran }, { silent: true });
    const result = await run(webmcp.execute('echo').result);
    expect(result).toMatchObject({ status: 'error', error: { code: 'not-found', cause: { name: 'NotFoundError' } } });
    expect(ran).not.toHaveBeenCalled();
  });

  it('returns the support issue when WebMCP is unsupported', async () => {
    vi.stubGlobal('isSecureContext', true);
    const webmcp = createWebMCP();
    const result = await run(webmcp.execute('echo').result);
    expect(result).toMatchObject({ status: 'error', error: { code: 'browser-unsupported', retriable: false } });
  });
});

it('never dispatches a cancelled or expired call waiting for readiness', async () => {
  fake = installFake(160);
  fake.register({ name: 'echo', description: 'echo' });
  const consumer = createWebMCP();
  const cancelled = consumer.execute('echo');
  cancelled.cancel();
  expect(await cancelled.result).toMatchObject({ error: { code: 'cancelled', execution: 'not-started' } });
  const timed = consumer.execute('echo', {}, { timeoutMs: 5 });
  await flush();
  expect(await timed.result).toMatchObject({ error: { code: 'timeout', execution: 'not-started' } });
  expect(await consumer.execute('echo', {}, { timeoutMs: 0 }).result).toMatchObject({
    error: { code: 'timeout', execution: 'not-started' },
  });
  expect(fake.executeCalls).toBe(0);
});
