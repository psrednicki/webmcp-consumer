// `/rpc` with two ends connected by a MessageChannel, the page end running the core on the fake modelContext.
// Real timers: MessagePort delivery is a macrotask that fake timers do not drive.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebMCPConsumer } from '../../src/index';
import { createWebMCP } from '../../src/index';
import { type Channel, createRemoteWebMCP, exposeWebMCP, type RemoteWebMCPConsumer } from '../../src/rpc/index';
import { RPC_ISSUES } from '../../src/rpc/issues';
import { type FakeModelContext, installFake, uninstallFake } from './fake';

/** A pair of channels over a MessageChannel. `close()` closes it like a Port: messages sent before arrive first. */
function connect(): { page: Channel; remote: Channel; close(): void; sent: unknown[]; received: unknown[] } {
  const { port1, port2 } = new MessageChannel();
  const closers = { page: new Set<() => void>(), remote: new Set<() => void>() };
  const sent: unknown[] = [];
  const received: unknown[] = [];
  let closed = false;
  const CLOSE = '__close__';
  const make = (port: MessagePort, side: 'page' | 'remote', log: unknown[]): Channel => ({
    send(msg) {
      if (closed) throw new Error('Attempting to use a disconnected port object');
      log.push(msg);
      port.postMessage(msg);
    },
    onMessage(cb) {
      const listener = (e: MessageEvent): void => {
        if (e.data === CLOSE) {
          for (const close of [...closers[side]]) close();
          port.close();
        } else cb(e.data);
      };
      port.addEventListener('message', listener);
      port.start();
      return () => port.removeEventListener('message', listener);
    },
    onClose(cb) {
      closers[side].add(cb);
      return () => closers[side].delete(cb);
    },
  });
  return {
    page: make(port1, 'page', sent),
    remote: make(port2, 'remote', received),
    sent,
    received,
    close() {
      if (closed) return;
      port1.postMessage(CLOSE);
      closed = true;
      for (const close of [...closers.page]) close();
    },
  };
}

/** A channel whose other end is driven by the test. */
function manual(): { channel: Channel; deliver(msg: unknown): void; sent: unknown[] } {
  const listeners = new Set<(msg: unknown) => void>();
  const sent: unknown[] = [];
  return {
    channel: {
      send: (msg) => sent.push(msg),
      onMessage(cb) {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    },
    deliver: (msg) => {
      for (const cb of [...listeners]) cb(msg);
    },
    sent,
  };
}

const tick = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function never(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
}

let fake: FakeModelContext;
let webmcp: WebMCPConsumer;
let link: ReturnType<typeof connect>;
let remote: RemoteWebMCPConsumer;
let stop: () => void;
let pageAborts: number;

beforeEach(() => {
  pageAborts = 0;
  fake = installFake(160);
  fake.register({ name: 'echo', description: 'Echo', execute: (input) => input });
  fake.register({
    name: 'slow',
    description: 'Never returns',
    execute: (_input, { signal }) => {
      signal.addEventListener('abort', () => pageAborts++);
      return never(signal);
    },
  });
  webmcp = createWebMCP({ debounceMs: 5 });
  link = connect();
  stop = exposeWebMCP(webmcp, link.page);
  // Default channel timeout: a short one turns a slow first handshake on a cold CI runner into no-receiver.
  // Timeout behaviour is covered below with remotes of its own.
  remote = createRemoteWebMCP(link.remote);
});

afterEach(() => {
  remote.destroy();
  stop();
  link.close();
  webmcp.destroy();
  uninstallFake();
});

describe('createRemoteWebMCP over exposeWebMCP', () => {
  it('fills support, issues and tools once ready resolves', async () => {
    expect(remote.tools).toEqual([]);
    await remote.ready;
    expect(remote.support).toEqual({ supported: true });
    expect(remote.issues).toEqual([]);
    expect(remote.tools).toEqual(webmcp.tools);
    expect(remote.tools.map((t) => t.id)).toEqual([
      expect.stringMatching(/:0:echo:1$/),
      expect.stringMatching(/:0:slow:1$/),
    ]);
    expect(Object.isFrozen(remote.tools[0])).toBe(true);
    expect('getNativeTool' in remote).toBe(false);
  });

  it('sends only plain JSON messages with the v1 envelope', async () => {
    await remote.ready;
    await remote.execute('echo', { a: 1 }).result;
    for (const msg of [...link.sent, ...link.received]) {
      expect(msg).toMatchObject({ ns: 'webmcp-consumer', v: 1, type: expect.any(String) });
      expect(JSON.parse(JSON.stringify(msg))).toEqual(msg);
    }
    expect(link.received.map((m) => (m as { type: string }).type)).toEqual(['connect', 'execute']);
  });

  it('executes by name and by id', async () => {
    await expect(remote.execute('echo', { q: 'shoes' }).result).resolves.toEqual({
      status: 'success',
      data: { q: 'shoes' },
      raw: '{"q":"shoes"}',
    });
    await expect(remote.execute(remote.tools[0]?.id ?? '', [1, 2]).result).resolves.toMatchObject({ data: [1, 2] });
    await expect(remote.execute('nope').result).resolves.toMatchObject({ error: { code: 'not-found' } });
  });

  it('waits for ready before sending a call', async () => {
    const result = await remote.execute('echo', {}).result;
    expect(result.status).toBe('success');
  });

  it('forwards tool changes and refreshes the snapshots', async () => {
    fake.unregister('echo');
    fake.unregister('slow');
    await remote.ready;
    await vi.waitFor(() => expect(remote.tools).toEqual([]));
    expect(remote.issues.map((i) => i.code)).toEqual(['no-tools']);
    const events: unknown[] = [];
    remote.onToolsChange((e) => events.push(e));
    fake.register({ name: 'late', description: 'Late' });
    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events[0]).toMatchObject({
      added: [{ id: expect.stringMatching(/:0:late:1$/), name: 'late' }],
      removed: [],
      changed: [],
    });
    expect(remote.tools.map((t) => t.name)).toEqual(['late']);
    expect(remote.issues).toEqual([]);
  });

  it('forwards issues and activity', async () => {
    await remote.ready;
    const issues: string[] = [];
    const activity: unknown[] = [];
    remote.onIssue((i) => issues.push(i.code));
    remote.onActivity((e) => activity.push(e));
    createWebMCP({ debounceMs: 7 });
    fake.activate('toolactivated', 'echo');
    await vi.waitFor(() => expect(activity).toHaveLength(1));
    expect(issues).toEqual(['multiple-instances']);
    expect(remote.issues.map((i) => i.code)).toEqual(['multiple-instances']);
    expect(activity).toEqual([{ type: 'activated', toolName: 'echo' }]);
  });

  it('cancel() settles at once and aborts the page call', async () => {
    await remote.ready;
    const call = remote.execute('slow');
    await tick(20);
    call.cancel();
    await expect(call.result).resolves.toMatchObject({ status: 'error', error: { code: 'cancelled' } });
    await vi.waitFor(() => expect(pageAborts).toBe(1));
  });

  it('a caller signal cancels, also when already aborted', async () => {
    const controller = new AbortController();
    const call = remote.execute('slow', {}, { signal: controller.signal });
    await remote.ready;
    await tick(20);
    controller.abort();
    await expect(call.result).resolves.toMatchObject({ error: { code: 'cancelled' } });
    await vi.waitFor(() => expect(pageAborts).toBe(1));
    const early = remote.execute('echo', {}, { signal: AbortSignal.abort() });
    await expect(early.result).resolves.toMatchObject({ error: { code: 'cancelled' } });
  });

  it('the page side times out and reports timeout; Infinity crosses as null', async () => {
    const result = await remote.execute('slow', {}, { timeoutMs: 30 }).result;
    expect(result).toMatchObject({ error: { code: 'timeout', execution: 'unknown', retriable: false } });
    remote.execute('slow', {}, { timeoutMs: Number.POSITIVE_INFINITY });
    await vi.waitFor(() =>
      expect(link.received).toContainEqual(expect.objectContaining({ type: 'execute', timeoutMs: null })),
    );
  });

  it('rejects input that cannot cross the channel without ending the remote', async () => {
    await remote.ready;
    await expect(remote.execute('echo', 'text' as never).result).resolves.toMatchObject({
      error: { code: 'invalid-input', message: 'The input must be a JSON object or array, not string.' },
    });
    await expect(remote.execute('echo', { n: 1n } as never).result).resolves.toMatchObject({
      error: { code: 'invalid-input' },
    });
    expect(remote.support).toEqual({ supported: true });
    await expect(remote.execute('echo', { ok: true }).result).resolves.toMatchObject({ status: 'success' });
  });

  it('settles calls in flight as channel-closed when the channel closes', async () => {
    await remote.ready;
    const issues: string[] = [];
    remote.onIssue((i) => issues.push(i.code));
    const call = remote.execute('slow');
    await tick(20);
    link.close();
    await expect(call.result).resolves.toEqual({
      status: 'error',
      error: {
        ...RPC_ISSUES['channel-closed'],
        code: 'channel-closed',
        docs: expect.any(String),
        execution: 'unknown',
        retriable: false,
      },
    });
    expect(issues).toEqual(['channel-closed']);
    expect(remote.support).toMatchObject({ supported: false, issue: { code: 'channel-closed' } });
    await expect(remote.execute('echo').result).resolves.toMatchObject({ error: { code: 'channel-closed' } });
    // The page side cancels the orphaned call.
    expect(pageAborts).toBe(1);
  });

  it('delivers calls settled as navigated on pagehide before the close (S12)', async () => {
    await remote.ready;
    const call = remote.execute('slow');
    await tick(20);
    window.dispatchEvent(new Event('pagehide'));
    link.close();
    await expect(call.result).resolves.toEqual({ status: 'navigated' });
    expect(link.sent.filter((m) => (m as { type: string }).type === 'result')).toHaveLength(1);
  });

  it('stop() on the page side ends the remote with channel-closed', async () => {
    await remote.ready;
    const call = remote.execute('slow');
    await tick(20);
    stop();
    await expect(call.result).resolves.toMatchObject({ error: { code: 'channel-closed' } });
    expect(pageAborts).toBe(1);
  });

  it('destroy() cancels calls in flight here and on the page', async () => {
    await remote.ready;
    const call = remote.execute('slow');
    await tick(20);
    remote.destroy();
    await expect(call.result).resolves.toMatchObject({ error: { code: 'cancelled' } });
    await vi.waitFor(() => expect(pageAborts).toBe(1));
    await expect(remote.execute('echo').result).resolves.toMatchObject({ error: { code: 'cancelled' } });
  });

  it('mirrors an unsupported page', async () => {
    remote.destroy();
    stop();
    webmcp.destroy();
    uninstallFake();
    vi.stubGlobal('isSecureContext', false);
    webmcp = createWebMCP();
    link = connect();
    stop = exposeWebMCP(webmcp, link.page);
    remote = createRemoteWebMCP(link.remote);
    await remote.ready;
    expect(remote.support).toMatchObject({ supported: false, issue: { code: 'insecure-context' } });
    await expect(remote.execute('echo').result).resolves.toMatchObject({ error: { code: 'insecure-context' } });
  });

  it('a remote created before exposeWebMCP gets the announced list', async () => {
    remote.destroy();
    stop();
    link = connect();
    remote = createRemoteWebMCP(link.remote);
    await tick(20);
    stop = exposeWebMCP(webmcp, link.page);
    await remote.ready;
    expect(remote.support).toEqual({ supported: true });
    expect(remote.tools).toHaveLength(2);
  });
});

describe('createRemoteWebMCP without a working page side', () => {
  it('no-receiver when nothing answers', async () => {
    const { channel } = manual();
    const r = createRemoteWebMCP(channel, { channelTimeoutMs: 20 });
    const issues: string[] = [];
    r.onIssue((i) => issues.push(i.code));
    const call = r.execute('echo');
    await r.ready;
    expect(r.support).toMatchObject({ supported: false, issue: { code: 'no-receiver' } });
    expect(r.issues.map((i) => i.code)).toEqual(['no-receiver']);
    expect(issues).toEqual(['no-receiver']);
    await expect(call.result).resolves.toMatchObject({ error: { code: 'no-receiver', retriable: false } });
    await expect(r.execute('echo').result).resolves.toMatchObject({ error: { code: 'no-receiver' } });
    r.destroy();
  });

  it('reports no-receiver once when the channel closes after the connect timeout', async () => {
    const link2 = connect();
    const r = createRemoteWebMCP(link2.remote, { channelTimeoutMs: 20 });
    const issues: string[] = [];
    r.onIssue((i) => issues.push(i.code));
    await r.ready;
    link2.close();
    await tick(20);
    expect(issues).toEqual(['no-receiver']);
    expect(r.issues.map((i) => i.code)).toEqual(['no-receiver']);
  });

  it('the timeout counts from the call while the list has not arrived (P22)', async () => {
    const m = manual();
    const r = createRemoteWebMCP(m.channel, { channelTimeoutMs: 500 });
    const result = await r.execute('echo', {}, { timeoutMs: 20 }).result;
    expect(result).toMatchObject({ error: { code: 'timeout', execution: 'not-started', retriable: false } });
    expect(m.sent.some((msg) => (msg as { type: string }).type === 'execute')).toBe(false);
    r.destroy();
  });

  it('no-receiver when the channel closes before any answer', async () => {
    const link2 = connect();
    const r = createRemoteWebMCP(link2.remote);
    link2.close();
    await r.ready;
    expect(r.support).toMatchObject({ supported: false, issue: { code: 'no-receiver' } });
  });

  it('no-receiver when the first send throws', async () => {
    const r = createRemoteWebMCP({
      send: () => {
        throw new Error('Could not establish connection. Receiving end does not exist.');
      },
      onMessage: () => () => {},
    });
    await r.ready;
    expect(r.support).toMatchObject({ supported: false, issue: { code: 'no-receiver' } });
  });

  it('channel-timeout when the page answers but sends no list, and recovers on a late list', async () => {
    const m = manual();
    const r = createRemoteWebMCP(m.channel, { channelTimeoutMs: 20 });
    m.deliver({ ns: 'webmcp-consumer', v: 1, type: 'connected' });
    await r.ready;
    expect(r.support).toMatchObject({ supported: false, issue: { code: 'channel-timeout' } });
    await expect(r.execute('echo').result).resolves.toMatchObject({
      error: { code: 'channel-timeout', execution: 'not-started', retriable: true },
    });
    m.deliver({ ns: 'webmcp-consumer', v: 1, type: 'ready', support: { supported: true }, issues: [], tools: [] });
    expect(r.support).toEqual({ supported: true });
    expect(r.issues).toEqual([]);
    r.destroy();
  });

  it('channel-timeout when no result arrives after the call timeout', async () => {
    const m = manual();
    const r = createRemoteWebMCP(m.channel, { channelTimeoutMs: 20 });
    m.deliver({ ns: 'webmcp-consumer', v: 1, type: 'ready', support: { supported: true }, issues: [], tools: [] });
    const result = await r.execute('echo', {}, { timeoutMs: 10 }).result;
    expect(result).toMatchObject({ error: { code: 'channel-timeout', execution: 'unknown', retriable: false } });
    expect(m.sent).toContainEqual(expect.objectContaining({ type: 'execute', callId: 1, idOrName: 'echo' }));
    r.destroy();
  });

  it.each([3e9, Number.POSITIVE_INFINITY])('channelTimeoutMs: %d does not overflow the timer', async (ms) => {
    const m = manual();
    const r = createRemoteWebMCP(m.channel, { channelTimeoutMs: ms });
    let settled = false;
    void r.ready.then(() => {
      settled = true;
    });
    await tick(30);
    expect(settled).toBe(false);
    r.destroy();
  });

  it.each([2 ** 31 - 1, 3e9])('timeoutMs: %d overflows neither the wait timer nor the backstop', async (timeoutMs) => {
    const m = manual();
    const r = createRemoteWebMCP(m.channel);
    let settled = 0;
    const count = () => {
      settled++;
    };
    void r.execute('echo', {}, { timeoutMs }).result.then(count);
    await tick(30);
    expect(settled).toBe(0);
    m.deliver({ ns: 'webmcp-consumer', v: 1, type: 'ready', support: { supported: true }, issues: [], tools: [] });
    void r.execute('echo', {}, { timeoutMs }).result.then(count);
    await tick(30);
    expect(settled).toBe(0);
    const sent = m.sent.filter((msg) => (msg as { type: string }).type === 'execute') as { timeoutMs: number }[];
    expect(sent).toHaveLength(2);
    for (const msg of sent) expect(msg.timeoutMs).toBeLessThanOrEqual(2 ** 31 - 1);
    r.destroy();
  });

  it('timeoutMs: -Infinity times out instead of crossing as "no limit"', async () => {
    const m = manual();
    const r = createRemoteWebMCP(m.channel);
    m.deliver({ ns: 'webmcp-consumer', v: 1, type: 'ready', support: { supported: true }, issues: [], tools: [] });
    const { result } = r.execute('echo', {}, { timeoutMs: Number.NEGATIVE_INFINITY });
    expect(await result).toMatchObject({ error: { code: 'timeout', execution: 'not-started' } });
    r.destroy();
  });

  it('protocol-mismatch on a message of another version', async () => {
    const m = manual();
    const r = createRemoteWebMCP(m.channel);
    const call = r.execute('echo');
    m.deliver({ ns: 'webmcp-consumer', v: 2, type: 'hello' });
    await r.ready;
    expect(r.support).toMatchObject({ supported: false, issue: { code: 'protocol-mismatch' } });
    await expect(call.result).resolves.toMatchObject({ error: { code: 'protocol-mismatch' } });
  });

  it('ignores foreign traffic on the channel', async () => {
    const m = manual();
    const r = createRemoteWebMCP(m.channel, { channelTimeoutMs: 20 });
    m.deliver('text');
    m.deliver(null);
    m.deliver({ type: 'ready' });
    m.deliver({ ns: 'webmcp-consumer', v: 1 });
    await r.ready;
    expect(r.support).toMatchObject({ supported: false, issue: { code: 'no-receiver' } });
  });
});

describe('exposeWebMCP', () => {
  it('answers a newer protocol version with mismatch', () => {
    const m = manual();
    const off = exposeWebMCP(webmcp, m.channel);
    m.deliver({ ns: 'webmcp-consumer', v: 2, type: 'connect' });
    expect(m.sent).toEqual([{ ns: 'webmcp-consumer', v: 1, type: 'mismatch' }]);
    off();
  });

  it('ignores malformed calls and duplicate call ids', async () => {
    const m = manual();
    const off = exposeWebMCP(webmcp, m.channel);
    await webmcp.ready;
    m.deliver({ ns: 'webmcp-consumer', v: 1, type: 'execute', callId: 'x', idOrName: 'echo' });
    m.deliver({ ns: 'webmcp-consumer', v: 1, type: 'execute', callId: 7, idOrName: 'slow' });
    m.deliver({ ns: 'webmcp-consumer', v: 1, type: 'execute', callId: 7, idOrName: 'echo' });
    await tick(20);
    expect(m.sent.filter((s) => (s as { type: string }).type === 'result')).toEqual([]);
    off();
    expect(m.sent.at(-1)).toEqual({ ns: 'webmcp-consumer', v: 1, type: 'disconnect' });
    await vi.waitFor(() => expect(pageAborts).toBe(1));
  });

  it('a result the channel refuses → result-not-sent at once', async () => {
    const big = connect();
    const off = exposeWebMCP(webmcp, {
      ...big.page,
      // What a chrome.runtime.Port does with a message over 64 MiB: it throws, and the Port stays open.
      send(msg) {
        const { type, result } = msg as { type: string; result?: { status: string; raw?: string } };
        if (type === 'result' && result?.raw?.includes('huge')) {
          throw new Error('Message exceeded maximum allowed size of 64MiB.');
        }
        big.page.send(msg);
      },
    });
    const other = createRemoteWebMCP(big.remote);
    await expect(other.execute('echo', { a: 'huge' }).result).resolves.toEqual({
      status: 'error',
      error: {
        code: 'result-not-sent',
        severity: 'error',
        message: RPC_ISSUES['result-not-sent'].message,
        hint: RPC_ISSUES['result-not-sent'].hint,
        docs: expect.any(String),
        cause: { name: 'Error', message: 'Message exceeded maximum allowed size of 64MiB.' },
        execution: 'unknown',
        retriable: false,
      },
    });
    // Only that call fails: the channel still works.
    await expect(other.execute('echo', { a: 'small' }).result).resolves.toMatchObject({ status: 'success' });
    expect(other.support).toEqual({ supported: true });
    other.destroy();
    off();
    big.close();
  });

  it('keeps working when send throws', async () => {
    const off = exposeWebMCP(webmcp, {
      send: () => {
        throw new Error('disconnected');
      },
      onMessage: () => () => {},
    });
    await webmcp.ready;
    off();
  });
});

const envelope = { ns: 'webmcp-consumer', v: 1 };
const emptyReady = { ...envelope, type: 'ready', support: { supported: true }, issues: [], tools: [] };

it.each([true, false])('observes late recovery exactly once, empty: %s', async (empty) => {
  const m = manual();
  const r = createRemoteWebMCP(m.channel, { channelTimeoutMs: 10 });
  m.deliver({ ...envelope, type: 'connected' });
  await r.ready;
  await webmcp.ready;
  const update = vi.fn();
  const off = r.onStateChange(update);
  const ready = { ...emptyReady, tools: empty ? [] : webmcp.tools };
  m.deliver(ready);
  m.deliver(structuredClone(ready));
  expect(update).toHaveBeenCalledTimes(1);
  expect(r.support.supported).toBe(true);
  expect(r.tools).toEqual(ready.tools);
  off();
  off();
  r.destroy();
  expect(update).toHaveBeenCalledTimes(1);
});

it('observes issue removal without a tool diff and clears tools on close', async () => {
  await remote.ready;
  const update = vi.fn();
  remote.onStateChange(update);
  fake.getToolsError = new Error('transient');
  fake.dispatchEvent(new Event('toolchange'));
  await vi.waitFor(() => expect(remote.issues[0]?.code).toBe('unknown-error'));
  fake.getToolsError = undefined;
  fake.dispatchEvent(new Event('toolchange'));
  await vi.waitFor(() => expect(remote.issues).toEqual([]));
  link.close();
  await vi.waitFor(() => expect(remote.tools).toEqual([]));
  expect(update).toHaveBeenCalledTimes(3);
});

it('distinguishes cancellation before and after sending execute', async () => {
  const m = manual();
  const r = createRemoteWebMCP(m.channel);
  const waiting = r.execute('t');
  waiting.cancel();
  expect(await waiting.result).toMatchObject({ error: { execution: 'not-started' } });
  m.deliver(emptyReady);
  expect(await r.execute('t', {}, { timeoutMs: 0 }).result).toMatchObject({
    error: { code: 'timeout', execution: 'not-started' },
  });
  for (const pre of [true, false]) {
    const controller = new AbortController();
    if (pre) controller.abort();
    const call = r.execute('t', {}, { signal: controller.signal });
    controller.abort();
    expect(await call.result).toMatchObject({
      error: { code: 'cancelled', execution: pre ? 'not-started' : 'unknown', retriable: false },
    });
  }
  expect(m.sent.map((msg) => (msg as { type: string }).type)).toEqual(['connect', 'execute', 'cancel']);
  const legacy = r.execute('t');
  m.deliver({
    ...envelope,
    type: 'result',
    callId: 2,
    result: { status: 'error', error: { code: 'channel-timeout', retriable: true } },
  });
  expect(await legacy.result).toMatchObject({ error: { execution: 'unknown', retriable: false } });
  r.destroy();
});

it('retains ids on reconnection but refuses them on a replacement consumer', async () => {
  await remote.ready;
  const id = remote.tools[0]?.id ?? '';
  for (const replace of [false, true]) {
    remote.destroy();
    stop();
    link.close();
    if (replace) {
      webmcp.destroy();
      webmcp = createWebMCP({ debounceMs: 0 });
    }
    link = connect();
    stop = exposeWebMCP(webmcp, link.page);
    remote = createRemoteWebMCP(link.remote);
    const result = await remote.execute(id).result;
    expect(result).toMatchObject(
      replace ? { status: 'error', error: { code: 'not-found', execution: 'not-started' } } : { status: 'success' },
    );
  }
  expect(fake.executeCalls).toBe(1);
});

it('does not resume dispatch on an issue before a late ready snapshot', async () => {
  const m = manual();
  const r = createRemoteWebMCP(m.channel, { channelTimeoutMs: 10 });
  m.deliver({ ...envelope, type: 'connected' });
  await r.ready;
  m.deliver({ ...emptyReady, type: 'issue', issue: { code: 'no-tools' } });
  expect(await r.execute('echo').result).toMatchObject({
    error: { code: 'channel-timeout', execution: 'not-started' },
  });
  expect(m.sent).toHaveLength(1);
  r.destroy();
});

it('treats a send exception as uncertain only for the attempted call', async () => {
  const m = manual();
  const r = createRemoteWebMCP({
    ...m.channel,
    send(msg) {
      if ((msg as { type: string }).type === 'execute') throw new Error('delivery uncertain');
    },
  });
  m.deliver(emptyReady);
  expect(await r.execute('echo').result).toMatchObject({
    error: { code: 'channel-closed', execution: 'unknown', retriable: false },
  });
  expect(await r.execute('echo').result).toMatchObject({ error: { code: 'channel-closed', execution: 'not-started' } });
  r.destroy();
});
