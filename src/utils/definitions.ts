import type { JsonObject, JsonValue, ToolDescriptor } from '../core/types';
import type { ToolDefinitionByFormat, ToolDefinitionFormat, ToolDefinitions, ToolInputSchema } from './types';

/** What a format accepts, from its official docs (docs/04, `/utils`). */
type Rules = {
  /** Characters not allowed in a name. */
  illegal: RegExp;
  maxLength: number;
  /** The API rejects a request with one of {@link ROOT_KEYWORDS} at the root of a schema. */
  plainRoot: boolean;
};

const MCP_RULES: Rules = { illegal: /[^a-zA-Z0-9_.-]/g, maxLength: 128, plainRoot: false };

const RULES: Record<ToolDefinitionFormat, Rules> = {
  'json-schema': MCP_RULES, // no rules of its own; these are also the WebMCP ones
  mcp: MCP_RULES,
  anthropic: { illegal: /[^a-zA-Z0-9_-]/g, maxLength: 128, plainRoot: true },
  openai: { illegal: /[^a-zA-Z0-9_-]/g, maxLength: 64, plainRoot: true },
};

const ROOT_KEYWORDS = ['oneOf', 'anyOf', 'allOf', 'not', 'enum'];

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * One unique, allowed name per tool, in the order of `tools`. Tools whose name needs no change choose first, and
 * local ones before the rest, so a suffix goes to the tool that `execute(name)` would not pick.
 */
function modelNames(tools: readonly ToolDescriptor[], { illegal, maxLength }: Rules): string[] {
  const names = tools.map((tool) => tool.name.replace(illegal, '_').slice(0, maxLength) || 'tool');
  const rank = (i: number): number => (names[i] === tools[i]?.name ? 0 : 2) + (tools[i]?.local ? 0 : 1);
  const order = names.map((_, i) => i).sort((a, b) => rank(a) - rank(b));
  // No suffixed name may take a name another tool has without a suffix.
  const wanted = new Set(names);
  const used = new Set<string>();
  for (const i of order) {
    const base = names[i] as string;
    let name = base;
    for (let n = 2; used.has(name) || (name !== base && wanted.has(name)); n++) {
      const suffix = `_${n}`;
      name = base.slice(0, maxLength - suffix.length) + suffix;
    }
    used.add(name);
    names[i] = name;
  }
  return names;
}

/** A mutable copy of the page's schema with an object root, plus the root keywords that had to go. */
function inputSchema(tool: ToolDescriptor, plainRoot: boolean): { schema: ToolInputSchema; dropped: JsonObject } {
  const source: JsonObject = tool.inputSchema ? structuredClone(tool.inputSchema) : {};
  const { type = 'object', properties, required, ...rest } = source;
  // Models always send an object: nothing in a schema for another type applies to it.
  if (!(Array.isArray(type) ? type : [type]).includes('object')) {
    return { schema: { type: 'object', properties: {} }, dropped: {} };
  }
  const dropped: JsonObject = {};
  if (plainRoot) {
    for (const key of ROOT_KEYWORDS) {
      const value = rest[key];
      if (value === undefined) continue;
      dropped[key] = value;
      delete rest[key];
    }
  }
  const schema: ToolInputSchema = { ...rest, type: 'object', properties: isObject(properties) ? properties : {} };
  if (Array.isArray(required) && required.every((key) => typeof key === 'string')) schema.required = required;
  return { schema, dropped };
}

const BUILD: {
  [F in ToolDefinitionFormat]: (
    tool: ToolDescriptor,
    name: string,
    description: string,
    schema: ToolInputSchema,
  ) => ToolDefinitionByFormat[F];
} = {
  'json-schema': (_tool, name, description, schema) => ({ name, description, inputSchema: schema }),
  anthropic: (_tool, name, description, schema) => ({ name, description, input_schema: schema }),
  openai: (_tool, name, description, schema) => ({
    type: 'function',
    name,
    description,
    parameters: schema,
    strict: false,
  }),
  mcp: (tool, name, description, schema) => ({
    name,
    ...(tool.title === undefined ? {} : { title: tool.title }),
    description,
    inputSchema: schema,
    annotations: { readOnlyHint: tool.annotations.readOnlyHint },
  }),
};

/**
 * Turns the tool list into definitions for a model API, plus the way back from the name the model calls to the tool
 * id. Data only: pass `definitions` to the SDK or API you use.
 *
 * - **Names:** characters the format does not allow become `_`, long names are cut, and a repeated name (the same
 *   tool in several frames) gets a suffix: `search`, `search_2`. Run calls by `idByName[name]`, never by name.
 * - **Schemas:** a missing `inputSchema` becomes an empty object schema. For `anthropic` and `openai`, which reject a
 *   whole request over `oneOf`, `anyOf`, `allOf`, `not` or `enum` at the root of one schema, those keywords move to
 *   the description as text.
 *
 * To add a prefix, e.g. one per tab, change `name` in copies of the tools before this call and pass all tools at once.
 * A prefix added to the result can exceed the length limit, and cutting it again can make two names equal.
 *
 * Names depend on the whole list: use the `idByName` that came with the definitions the model saw.
 *
 * @example
 * ```ts
 * const { definitions, idByName } = toToolDefinitions(webmcp.tools, 'anthropic');
 * // ...send `definitions` as `tools`; the model answers with a call { name, input }
 * const id = idByName[call.name];
 * if (id !== undefined) result = await webmcp.execute(id, call.input).result;
 * ```
 */
export function toToolDefinitions<F extends ToolDefinitionFormat>(
  tools: readonly ToolDescriptor[],
  format: F,
): ToolDefinitions<F> {
  const rules = RULES[format];
  const names = modelNames(tools, rules);
  const idByName: Record<string, string> = Object.create(null);
  const definitions = tools.map((tool, i) => {
    const name = names[i] as string;
    idByName[name] = tool.id;
    const { schema, dropped } = inputSchema(tool, rules.plainRoot);
    let description = tool.description || (tool.title ?? '');
    if (Object.keys(dropped).length > 0) {
      description = `${description}\nThe input must also match this JSON Schema: ${JSON.stringify(dropped)}`.trim();
    }
    return BUILD[format](tool, name, description, schema);
  });
  return { definitions, idByName };
}
