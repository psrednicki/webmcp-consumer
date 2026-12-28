/**
 * Core entry: `createWebMCP()` and the public types.
 *
 * @packageDocumentation
 */

export type { NativeTool, WebMCPConsumer } from './core/consumer';
export { createWebMCP } from './core/create';
export type {
  ActivityEvent,
  CreateWebMCPOptions,
  ExecuteOptions,
  IssueCode,
  IssueSeverity,
  JsonObject,
  JsonValue,
  Support,
  ToolCall,
  ToolDescriptor,
  ToolResult,
  ToolsChangeEvent,
  WebMCPIssue,
} from './core/types';
