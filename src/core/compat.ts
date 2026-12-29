/**
 * Compat layer for Chrome ≥ 157: reads native `Tool` objects field by field and parses results.
 *
 * - 157 returns a plain object with absent fields missing (`undefined`) and the frame in `window`;
 *   a spread or `JSON.stringify` would leak or choke on `window`.
 * - 159 returns a `Tool` object with getters, `null` for absent fields and the frame in `window`.
 * - 160 renames `window` to `source`.
 * - 162 ignores the annotations a page gives to `document.modelContext.registerTool()`. Tools of its new API
 *   (`window.toolManager`) have annotations with other names and string values.
 */
import type { WebMCP } from 'webmcp-types';
import type { JsonObject, ToolDescriptor } from './types';

type UserAgentData = { brands?: { brand: string; version: string }[] };

/** Major version of a brand from `navigator.userAgentData`, if the browser reports it. */
export function brandMajor(name: string): number | undefined {
  const data = (globalThis.navigator as { userAgentData?: UserAgentData } | undefined)?.userAgentData;
  const brand = data?.brands?.find((b) => b.brand === name);
  const major = brand ? Number.parseInt(brand.version, 10) : Number.NaN;
  return Number.isFinite(major) ? major : undefined;
}

/** First Chrome that drops annotations given to `document.modelContext.registerTool()`. */
const DROPS_ANNOTATIONS = 162;

/** The native API of this document, if any. */
export function getModelContext(): WebMCP.ModelContext | undefined {
  return typeof document === 'undefined' ? undefined : (document.modelContext ?? undefined);
}

/** The frame that owns a tool: `source` (160+) or `window` (157–159). `null` when its document is gone. */
export function toolFrame(tool: WebMCP.Tool): object | null {
  return (tool.source ?? tool.window ?? null) as object | null;
}

/**
 * Whether the page registered the tool without `naturalLanguageProperties` (new API): no description, no schema, and
 * results that need not be JSON. Such tools are for page code, so the library does not list them (P51).
 */
export function isForPageCode(tool: WebMCP.Tool): boolean {
  return 'execute' in tool && tool.description === '' && tool.inputSchema == null;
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

/** Annotations as Chrome 162+ returns them for tools of `window.toolManager`; `webmcp-types` does not have them yet. */
type EnumAnnotations = { effectHint?: unknown; outputTrustHint?: unknown; audienceHint?: unknown };

/** The definition of a tool as plain JSON, without the id and frame-dependent fields. */
export type ToolDefinition = Omit<ToolDescriptor, 'id' | 'local'>;

/** Reads every field explicitly (never spread a native tool). */
export function readTool(tool: WebMCP.Tool): ToolDefinition {
  const annotations = (tool.annotations ?? undefined) as (WebMCP.ToolAnnotations & EnumAnnotations) | undefined;
  const definition: ToolDefinition = {
    name: String(tool.name),
    description: String(tool.description ?? ''),
    annotations: {
      readOnlyHint: annotations?.readOnlyHint === true || annotations?.effectHint === 'none',
      untrustedContentHint: annotations?.untrustedContentHint === true || annotations?.outputTrustHint === 'untrusted',
      consequentialHint: annotations?.consequentialHint === true || annotations?.effectHint === 'consequential',
      debugging: annotations?.debugging === true || annotations?.audienceHint === 'developer',
    } satisfies Record<keyof WebMCP.ToolAnnotations, boolean>,
    origin: String(tool.origin ?? ''),
  };
  // Before 162, no annotations means that the page gave none.
  if (!annotations && (brandMajor('Google Chrome') ?? brandMajor('Chromium') ?? 0) >= DROPS_ANNOTATIONS) {
    definition.annotationsUnknown = true;
  }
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
