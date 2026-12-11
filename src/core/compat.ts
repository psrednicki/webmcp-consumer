/**
 * Compat layer for Chrome ≥ 157: reads native `Tool` objects field by field and parses results.
 *
 * - 157 returns a plain object with absent fields missing (`undefined`) and the frame in `window`;
 *   a spread or `JSON.stringify` would leak or choke on `window`.
 * - 159 returns a `Tool` object with getters, `null` for absent fields and the frame in `window`.
 * - 160 renames `window` to `source`.
 */
import type { WebMCP } from 'webmcp-types';
import type { JsonObject, ToolDescriptor } from './types';

/** The native API of this document, if any. */
export function getModelContext(): WebMCP.ModelContext | undefined {
  return typeof document === 'undefined' ? undefined : (document.modelContext ?? undefined);
}

/** The frame that owns a tool: `source` (160+) or `window` (157–159). `null` when its document is gone. */
export function toolFrame(tool: WebMCP.Tool): object | null {
  return (tool.source ?? tool.window ?? null) as object | null;
}

/** A deep plain-JSON copy of a parsed schema, or `undefined` when absent or not a JSON object. */
function toJsonObject(value: unknown): JsonObject | undefined {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  try {
    return JSON.parse(JSON.stringify(value)) as JsonObject;
  } catch {
    return undefined;
  }
}

/** The definition of a tool as plain JSON, without the id and frame-dependent fields. */
export type ToolDefinition = Omit<ToolDescriptor, 'id' | 'local'>;

/** Reads every field explicitly (never spread a native tool). */
export function readTool(tool: WebMCP.Tool): ToolDefinition {
  const annotations = tool.annotations ?? undefined;
  const definition: ToolDefinition = {
    name: String(tool.name),
    description: String(tool.description ?? ''),
    annotations: {
      readOnlyHint: annotations?.readOnlyHint === true,
      untrustedContentHint: annotations?.untrustedContentHint === true,
      consequentialHint: annotations?.consequentialHint === true,
      debugging: annotations?.debugging === true,
    } satisfies Record<keyof WebMCP.ToolAnnotations, boolean>,
    origin: String(tool.origin ?? ''),
  };
  // An absent title is '' on every version: omit it.
  if (typeof tool.title === 'string' && tool.title !== '') definition.title = tool.title;
  const inputSchema = toJsonObject(tool.inputSchema);
  if (inputSchema) definition.inputSchema = inputSchema;
  const outputSchema = toJsonObject(tool.outputSchema);
  if (outputSchema) definition.outputSchema = outputSchema;
  return definition;
}

/**
 * Parses the string `executeTool` resolved to. A string returned by the tool comes back verbatim and anything else
 * is `JSON.stringify`-ed (spike S6), so `data` falls back to the raw string when it is not JSON.
 */
export function parseResult(raw: string): { data: unknown; raw: string } {
  try {
    return { data: JSON.parse(raw), raw };
  } catch {
    return { data: raw, raw };
  }
}
