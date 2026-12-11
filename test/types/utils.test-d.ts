import { describe, expectTypeOf, test } from 'vitest';
import type { JsonObject, JsonValue, ToolDescriptor, ToolResult } from '../../src/index';
import type {
  AnthropicToolDefinition,
  ConfirmationPolicy,
  JsonSchemaToolDefinition,
  McpToolDefinition,
  OpenAIToolDefinition,
  SpotlightedResult,
  SpotlightOptions,
  ToolDefinitionByFormat,
  ToolDefinitionFormat,
  ToolDefinitions,
  ToolInputSchema,
} from '../../src/utils/index';
import * as utils from '../../src/utils/index';

type IsSerializable<T> = [T] extends [JsonValue] ? true : false;

// The shapes the official SDKs declare (checked 2026-12-12): @anthropic-ai/sdk `Tool`, openai `FunctionTool` and the
// MCP schema `Tool`. Definitions must be assignable to them without a cast.
type AnthropicSdkTool = {
  name: string;
  description?: string;
  input_schema: { type: 'object'; properties?: unknown | null; required?: string[] | null; [k: string]: unknown };
};
type OpenAISdkTool = {
  type: 'function';
  name: string;
  description?: string | null;
  parameters: { [key: string]: unknown } | null;
  strict: boolean | null;
};
type McpSdkTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema: { $schema?: string; type: 'object'; [key: string]: unknown };
  annotations?: { readOnlyHint?: boolean };
};

describe('utils entry', () => {
  test('exports four functions at runtime', () => {
    expectTypeOf<keyof typeof utils>().toEqualTypeOf<
      'needsConfirmation' | 'spotlight' | 'toToolDefinitions' | 'truncate'
    >();
  });
});

describe('toToolDefinitions', () => {
  const tools = {} as ToolDescriptor[];

  test('the format decides the definition type', () => {
    expectTypeOf(utils.toToolDefinitions(tools, 'anthropic')).toEqualTypeOf<ToolDefinitions<'anthropic'>>();
    expectTypeOf(utils.toToolDefinitions(tools, 'anthropic').definitions).toEqualTypeOf<AnthropicToolDefinition[]>();
    expectTypeOf(utils.toToolDefinitions(tools, 'openai').definitions).toEqualTypeOf<OpenAIToolDefinition[]>();
    expectTypeOf(utils.toToolDefinitions(tools, 'mcp').definitions).toEqualTypeOf<McpToolDefinition[]>();
    expectTypeOf(utils.toToolDefinitions(tools, 'json-schema').definitions).toEqualTypeOf<JsonSchemaToolDefinition[]>();
    expectTypeOf(utils.toToolDefinitions(tools, 'mcp').idByName).toEqualTypeOf<Record<string, string>>();
    expectTypeOf<ToolDefinitionFormat>().toEqualTypeOf<'json-schema' | 'anthropic' | 'openai' | 'mcp'>();
    // @ts-expect-error unknown format
    utils.toToolDefinitions(tools, 'gemini');
  });

  test('takes readonly lists', () => {
    expectTypeOf(utils.toToolDefinitions<'mcp'>)
      .parameter(0)
      .toEqualTypeOf<readonly ToolDescriptor[]>();
  });

  test('definitions fit the official SDK types', () => {
    expectTypeOf<AnthropicToolDefinition>().toExtend<AnthropicSdkTool>();
    expectTypeOf<OpenAIToolDefinition>().toExtend<OpenAISdkTool>();
    expectTypeOf<McpToolDefinition>().toExtend<McpSdkTool>();
  });

  test('definitions are plain JSON', () => {
    expectTypeOf<IsSerializable<ToolDefinitionByFormat[ToolDefinitionFormat]>>().toEqualTypeOf<true>();
    expectTypeOf<IsSerializable<ToolDefinitions>>().toEqualTypeOf<true>();
    expectTypeOf<ToolInputSchema['properties']>().toEqualTypeOf<JsonObject>();
  });
});

describe('needsConfirmation', () => {
  test('takes a descriptor and an optional policy', () => {
    const tool = {} as ToolDescriptor;
    expectTypeOf(utils.needsConfirmation).toBeCallableWith(tool);
    expectTypeOf(utils.needsConfirmation).toBeCallableWith(tool, { allow: undefined });
    expectTypeOf(utils.needsConfirmation).returns.toEqualTypeOf<boolean>();
    expectTypeOf<ConfirmationPolicy>().toEqualTypeOf<{ allow?: ((tool: ToolDescriptor) => boolean) | undefined }>();
  });
});

describe('truncate and spotlight', () => {
  test('take a result or text', () => {
    const result = {} as ToolResult<{ a: number }>;
    expectTypeOf(utils.truncate).toBeCallableWith(result);
    expectTypeOf(utils.truncate).toBeCallableWith('text', 100);
    expectTypeOf(utils.truncate).returns.toEqualTypeOf<string>();
    expectTypeOf(utils.spotlight).toBeCallableWith(result, { mode: 'marker' });
    expectTypeOf(utils.spotlight).toBeCallableWith('text', { mode: 'base64' });
    expectTypeOf(utils.spotlight).returns.toEqualTypeOf<SpotlightedResult>();
    expectTypeOf<SpotlightedResult>().toEqualTypeOf<{ text: string; instruction: string }>();
    expectTypeOf<SpotlightOptions['mode']>().toEqualTypeOf<'marker' | 'base64'>();
    // @ts-expect-error the mode is required
    utils.spotlight('text');
  });
});
