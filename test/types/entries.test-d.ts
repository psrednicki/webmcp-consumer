import { describe, expectTypeOf, test } from 'vitest';
import type { WebMCP } from 'webmcp-types';
import type {
  ActivityEvent,
  CreateWebMCPOptions,
  ExecuteOptions,
  IssueCode,
  IssueSeverity,
  JsonObject,
  JsonValue,
  NativeTool,
  Support,
  ToolCall,
  ToolDescriptor,
  ToolResult,
  ToolsChangeEvent,
  WebMCPConsumer,
  WebMCPIssue,
} from '../../src/index';
import * as core from '../../src/index';

/** True when T is assignable to JsonValue: no functions, symbols, bigint, Window or native Tools anywhere inside. */
type IsSerializable<T> = [T] extends [JsonValue] ? true : false;

describe('core entry', () => {
  test('exports only createWebMCP at runtime', () => {
    expectTypeOf<keyof typeof core>().toEqualTypeOf<'createWebMCP'>();
    expectTypeOf(core.createWebMCP).toBeCallableWith();
    expectTypeOf(core.createWebMCP).toBeCallableWith({ scope: 'local', fromOrigins: ['https://a.example'] });
    expectTypeOf(core.createWebMCP).returns.toEqualTypeOf<WebMCPConsumer>();
  });
});

describe('serializable public data', () => {
  test('ToolDescriptor, ToolResult, WebMCPIssue and events are plain JSON', () => {
    expectTypeOf<IsSerializable<ToolDescriptor>>().toEqualTypeOf<true>();
    // `data` is whatever the caller declares; parsed from JSON at runtime.
    expectTypeOf<IsSerializable<ToolResult<JsonValue>>>().toEqualTypeOf<true>();
    expectTypeOf<IsSerializable<ToolResult<{ a: number }>>>().toEqualTypeOf<true>();
    expectTypeOf<IsSerializable<WebMCPIssue>>().toEqualTypeOf<true>();
    expectTypeOf<IsSerializable<Support>>().toEqualTypeOf<true>();
    expectTypeOf<IsSerializable<ToolsChangeEvent>>().toEqualTypeOf<true>();
    expectTypeOf<IsSerializable<ActivityEvent>>().toEqualTypeOf<true>();
    expectTypeOf<IsSerializable<JsonValue>>().toEqualTypeOf<true>();
  });

  test('the helper rejects non-serializable fields', () => {
    expectTypeOf<IsSerializable<{ f: () => void }>>().toEqualTypeOf<false>();
    expectTypeOf<IsSerializable<{ w: Window }>>().toEqualTypeOf<false>();
    expectTypeOf<IsSerializable<{ t: WebMCP.Tool }>>().toEqualTypeOf<false>();
  });

  test('ToolDescriptor keeps the spec annotation names', () => {
    expectTypeOf<keyof ToolDescriptor['annotations']>().toEqualTypeOf<keyof WebMCP.ToolAnnotations>();
    expectTypeOf<ToolDescriptor['inputSchema']>().toEqualTypeOf<JsonObject | undefined>();
    expectTypeOf<ToolDescriptor['annotationsUnknown']>().toEqualTypeOf<true | undefined>();
  });

  test('WebMCPIssue.cause is plain JSON', () => {
    expectTypeOf<WebMCPIssue['cause']>().toEqualTypeOf<{ name: string; message: string } | undefined>();
    expectTypeOf<WebMCPIssue['severity']>().toEqualTypeOf<IssueSeverity>();
    expectTypeOf<'aborted'>().not.toExtend<IssueCode>();
    expectTypeOf<'api-disabled'>().toExtend<IssueCode>();
  });
});

describe('ToolResult', () => {
  test('narrows on status', () => {
    const result = {} as ToolResult<{ sum: number }>;
    if (result.status === 'success') {
      expectTypeOf(result.data).toEqualTypeOf<{ sum: number }>();
      expectTypeOf(result.raw).toEqualTypeOf<string>();
    } else if (result.status === 'error') {
      expectTypeOf(result.error.code).toEqualTypeOf<IssueCode>();
      expectTypeOf(result.error.retriable).toEqualTypeOf<boolean>();
    } else {
      expectTypeOf(result).toEqualTypeOf<{ status: 'navigated' }>();
    }
  });

  test('data defaults to unknown', () => {
    expectTypeOf<Extract<ToolResult, { status: 'success' }>['data']>().toEqualTypeOf<unknown>();
  });

  test('Support narrows on supported', () => {
    const support = {} as Support;
    if (!support.supported) expectTypeOf(support.issue).toEqualTypeOf<WebMCPIssue>();
  });
});

describe('WebMCPConsumer', () => {
  const webmcp = {} as WebMCPConsumer;

  test('execute takes a JSON object or array and a result type', () => {
    expectTypeOf(webmcp.execute<{ sum: number }>('add', { a: 1 })).toEqualTypeOf<ToolCall<{ sum: number }>>();
    expectTypeOf(webmcp.execute('add', [1, 2])).toEqualTypeOf<ToolCall<unknown>>();
    expectTypeOf(webmcp.execute('add')).toEqualTypeOf<ToolCall<unknown>>();
    // @ts-expect-error primitives are not tool input
    webmcp.execute('add', 'text');
    expectTypeOf<ExecuteOptions>().toEqualTypeOf<{
      timeoutMs?: number | undefined;
      signal?: AbortSignal | undefined;
    }>();
  });

  test('ToolCall exposes a result promise and cancel()', () => {
    expectTypeOf<ToolCall['result']>().toEqualTypeOf<Promise<ToolResult<unknown>>>();
    expectTypeOf<ToolCall['cancel']>().toEqualTypeOf<() => void>();
  });

  test('listeners return an unsubscribe function', () => {
    expectTypeOf(webmcp.onStateChange).toEqualTypeOf<(listener: () => void) => () => void>();
    expectTypeOf<Extract<ToolResult, { status: 'error' }>['error']['execution']>().toEqualTypeOf<
      'not-started' | 'unknown'
    >();
    expectTypeOf(webmcp.onToolsChange).parameter(0).toEqualTypeOf<(event: ToolsChangeEvent) => void>();
    expectTypeOf(webmcp.onIssue).parameter(0).toEqualTypeOf<(issue: WebMCPIssue) => void>();
    expectTypeOf(webmcp.onActivity).parameter(0).toEqualTypeOf<(event: ActivityEvent) => void>();
    expectTypeOf(webmcp.onToolsChange(() => {})).toEqualTypeOf<() => void>();
  });

  test('getNativeTool is the only way to a native Tool', () => {
    expectTypeOf(webmcp.getNativeTool).returns.toEqualTypeOf<NativeTool | undefined>();
    expectTypeOf(webmcp.tools).toEqualTypeOf<ToolDescriptor[]>();
    expectTypeOf(webmcp.ready).toEqualTypeOf<Promise<void>>();
  });

  test('NativeTool and the official WebMCP.Tool are assignable to each other', () => {
    expectTypeOf<NativeTool>().toExtend<WebMCP.Tool>();
    expectTypeOf<WebMCP.Tool>().toExtend<NativeTool>();
    // `webmcp-types` does not have the new API's `execute()` yet.
    expectTypeOf<Exclude<keyof NativeTool, 'execute'>>().toEqualTypeOf<keyof WebMCP.Tool>();
    expectTypeOf<keyof NonNullable<NativeTool['annotations']>>().toEqualTypeOf<keyof WebMCP.ToolAnnotations>();
  });

  test('options', () => {
    // Explicit `undefined` is fine under `exactOptionalPropertyTypes`: callers pass optional values through.
    const unset = { scope: undefined, fromOrigins: undefined, debounceMs: undefined, debug: undefined };
    expectTypeOf(core.createWebMCP).toBeCallableWith(unset);
    expectTypeOf<CreateWebMCPOptions['scope']>().toEqualTypeOf<'all' | 'local' | undefined>();
    // @ts-expect-error unknown scope
    core.createWebMCP({ scope: 'frame' });
  });
});
