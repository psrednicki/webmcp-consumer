/**
 * Public types of `/utils`. The definition types describe plain data; they are assignable to the tool types of the
 * official SDKs without importing them.
 */
import type { JsonObject, ToolDescriptor } from '../core/types';

/**
 * A JSON Schema for tool input that model APIs accept: the root is always an object schema with `properties`.
 *
 * @example
 * ```ts
 * const schema: ToolInputSchema = {
 *   type: 'object',
 *   properties: { query: { type: 'string' } },
 *   required: ['query'],
 * };
 * ```
 */
export type ToolInputSchema = JsonObject & { type: 'object'; properties: JsonObject; required?: string[] };

/**
 * A provider-neutral definition, to map to any other API yourself.
 *
 * @example
 * ```ts
 * const { definitions } = toToolDefinitions(webmcp.tools, 'json-schema');
 * const declarations = definitions.map(({ name, description, inputSchema }) => ({
 *   name,
 *   description,
 *   parametersJsonSchema: inputSchema,
 * }));
 * ```
 */
export type JsonSchemaToolDefinition = { name: string; description: string; inputSchema: ToolInputSchema };

/**
 * A client tool of the Anthropic Messages API (`tools`).
 *
 * @example
 * ```ts
 * const tool: AnthropicToolDefinition = {
 *   name: 'search',
 *   description: 'Search the shop.',
 *   input_schema: { type: 'object', properties: {} },
 * };
 * ```
 */
export type AnthropicToolDefinition = { name: string; description: string; input_schema: ToolInputSchema };

/**
 * A function tool of the OpenAI Responses API (`tools`). `strict` is always `false`: when it is left out, the API
 * tries to rewrite the page's schema for strict mode, where every property is required.
 *
 * @example
 * ```ts
 * // Chat Completions nests the same fields:
 * const { definitions } = toToolDefinitions(webmcp.tools, 'openai');
 * const chatTools = definitions.map(({ type, ...fn }) => ({ type, function: fn }));
 * ```
 */
export type OpenAIToolDefinition = {
  type: 'function';
  name: string;
  description: string;
  parameters: ToolInputSchema;
  strict: false;
};

/**
 * A tool of an MCP `tools/list` result. It has no `outputSchema`: an MCP server that declares one must return
 * matching `structuredContent`, and nothing checks that the page's tool does.
 *
 * @example
 * ```ts
 * const tool: McpToolDefinition = {
 *   name: 'shop.search',
 *   description: 'Search the shop.',
 *   inputSchema: { type: 'object', properties: {} },
 *   annotations: { readOnlyHint: true },
 * };
 * ```
 */
export type McpToolDefinition = {
  name: string;
  title?: string;
  description: string;
  inputSchema: ToolInputSchema;
  annotations: { readOnlyHint: boolean };
};

/**
 * The definition type of each format of {@link toToolDefinitions}.
 *
 * @example
 * ```ts
 * type Definition = ToolDefinitionByFormat['anthropic']; // AnthropicToolDefinition
 * ```
 */
export type ToolDefinitionByFormat = {
  'json-schema': JsonSchemaToolDefinition;
  anthropic: AnthropicToolDefinition;
  openai: OpenAIToolDefinition;
  mcp: McpToolDefinition;
};

/**
 * A format of {@link toToolDefinitions}. `'openai'` is the Responses API.
 *
 * @example
 * ```ts
 * const format: ToolDefinitionFormat = 'anthropic';
 * ```
 */
export type ToolDefinitionFormat = keyof ToolDefinitionByFormat;

/**
 * What {@link toToolDefinitions} returns.
 *
 * @example
 * ```ts
 * const { definitions, idByName }: ToolDefinitions<'openai'> = toToolDefinitions(webmcp.tools, 'openai');
 * ```
 */
export type ToolDefinitions<F extends ToolDefinitionFormat = ToolDefinitionFormat> = {
  /** One definition per tool, in the same order. */
  definitions: ToolDefinitionByFormat[F][];
  /**
   * Tool id by the name the model sees. A model can make a name up, so check for `undefined`. The object has no
   * prototype: a lookup of e.g. `constructor` finds nothing.
   */
  idByName: Record<string, string>;
};

/**
 * Policy of {@link needsConfirmation}.
 *
 * @example
 * ```ts
 * // "Always allow on this site"
 * const policy: ConfirmationPolicy = { allow: (tool) => allowedOrigins.has(tool.origin) };
 * ```
 */
export type ConfirmationPolicy = {
  /**
   * Returns `true` for a tool the user has already allowed. Not asked about tools with `consequentialHint` or
   * `annotationsUnknown`: those always need a confirmation.
   */
  allow?: ((tool: ToolDescriptor) => boolean) | undefined;
};

/**
 * Options of {@link spotlight}.
 *
 * - `marker`: the text stays readable, between markers with a random id the page cannot guess.
 * - `base64`: the text is Base64-encoded. Stronger, but longer, and only capable models read it reliably.
 *
 * @example
 * ```ts
 * const options: SpotlightOptions = { mode: 'marker' };
 * ```
 */
export type SpotlightOptions = { mode: 'marker' | 'base64' };

/**
 * What {@link spotlight} returns.
 *
 * @example
 * ```ts
 * const { text, instruction }: SpotlightedResult = spotlight(result, { mode: 'marker' });
 * ```
 */
export type SpotlightedResult = {
  /** The marked text: send it as the tool result. */
  text: string;
  /**
   * Tells the model how to treat marked text. Put it in the system prompt, not in the tool result. It is the same
   * for every call with the same `mode`, so once per conversation is enough.
   */
  instruction: string;
};
