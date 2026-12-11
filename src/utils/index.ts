/**
 * Optional `/utils` entry: pure helpers for a model loop. Tool definitions for the common model APIs, a confirmation
 * rule, and truncation and spotlighting of results. No SDKs, no `chrome.*`, no dependencies; works in any context.
 *
 * @packageDocumentation
 */
export { needsConfirmation } from './confirm';
export { toToolDefinitions } from './definitions';
export { spotlight, truncate } from './result';
export type {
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
} from './types';
