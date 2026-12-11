import { describe, expectTypeOf, test } from 'vitest';
import type { JsonValue, ToolCall, ToolResult, WebMCPConsumer } from '../../src/index';
import type { Channel, RemoteWebMCPConsumer, RemoteWebMCPOptions, RpcMessage } from '../../src/rpc/index';
import * as rpc from '../../src/rpc/index';

type IsSerializable<T> = [T] extends [JsonValue] ? true : false;

describe('rpc entry', () => {
  test('exports exposeWebMCP and createRemoteWebMCP at runtime', () => {
    expectTypeOf<keyof typeof rpc>().toEqualTypeOf<'exposeWebMCP' | 'createRemoteWebMCP'>();
  });

  test('exposeWebMCP takes a core consumer (or a remote one) and a channel', () => {
    const channel = {} as Channel;
    expectTypeOf(rpc.exposeWebMCP).toBeCallableWith({} as WebMCPConsumer, channel);
    expectTypeOf(rpc.exposeWebMCP).toBeCallableWith({} as RemoteWebMCPConsumer, channel);
    expectTypeOf(rpc.exposeWebMCP).returns.toEqualTypeOf<() => void>();
  });

  test('createRemoteWebMCP returns a RemoteWebMCPConsumer', () => {
    const channel = {} as Channel;
    expectTypeOf(rpc.createRemoteWebMCP).toBeCallableWith(channel);
    expectTypeOf(rpc.createRemoteWebMCP).toBeCallableWith(channel, { channelTimeoutMs: 1000 });
    expectTypeOf(rpc.createRemoteWebMCP).returns.toEqualTypeOf<RemoteWebMCPConsumer>();
    expectTypeOf<RemoteWebMCPOptions>().toEqualTypeOf<{ channelTimeoutMs?: number | undefined }>();
  });
});

describe('Channel', () => {
  test('onClose is optional; subscriptions return an unsubscribe function', () => {
    expectTypeOf<Channel['send']>().toEqualTypeOf<(msg: unknown) => void>();
    expectTypeOf<Channel['onMessage']>().toEqualTypeOf<(cb: (msg: unknown) => void) => () => void>();
    expectTypeOf<Channel['onClose']>().toEqualTypeOf<((cb: () => void) => () => void) | undefined>();
    const minimal: Channel = { send: () => {}, onMessage: () => () => {} };
    expectTypeOf(minimal).toExtend<Channel>();
  });
});

describe('RemoteWebMCPConsumer', () => {
  const remote = {} as RemoteWebMCPConsumer;

  test('is the core API without getNativeTool', () => {
    expectTypeOf<RemoteWebMCPConsumer>().toEqualTypeOf<Omit<WebMCPConsumer, 'getNativeTool'>>();
    expectTypeOf<'getNativeTool'>().not.toExtend<keyof RemoteWebMCPConsumer>();
    expectTypeOf(remote.execute<{ sum: number }>('add', { a: 1 })).toEqualTypeOf<ToolCall<{ sum: number }>>();
    expectTypeOf(remote.destroy).toEqualTypeOf<() => void>();
  });
});

describe('RpcMessage', () => {
  test('is plain JSON, versioned and discriminated by type', () => {
    expectTypeOf<IsSerializable<RpcMessage>>().toEqualTypeOf<true>();
    expectTypeOf<RpcMessage['v']>().toEqualTypeOf<1>();
    expectTypeOf<RpcMessage['ns']>().toEqualTypeOf<'webmcp-consumer'>();
    const msg = {} as RpcMessage;
    if (msg.type === 'result') expectTypeOf(msg.result).toEqualTypeOf<ToolResult<JsonValue>>();
    if (msg.type === 'execute') expectTypeOf(msg.timeoutMs).toEqualTypeOf<number | null | undefined>();
  });
});
