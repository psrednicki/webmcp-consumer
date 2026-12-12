import { type OutputUnit, type SchemaDraft, Validator } from '@cfworker/json-schema';
import type { JsonObject, JsonValue, ToolDescriptor, WebMCPIssue } from '../core/types';
import { createValidateIssue, VALIDATE_ISSUES } from './issues';

const MAX_PROBLEMS = 10;
const MAX_PROBLEM_LENGTH = 300;

/** Keywords whose error only says that something below them failed, which is reported on its own. */
const WRAPPERS = new Set([
  '$ref',
  '$recursiveRef',
  'allOf',
  'if',
  'properties',
  'patternProperties',
  'additionalProperties',
  'unevaluatedProperties',
  'prefixItems',
  'items',
  'additionalItems',
  'unevaluatedItems',
]);

/** The draft a schema declares; 2020-12, the current one, when it declares none. */
function draftOf({ $schema }: JsonObject): SchemaDraft {
  if (typeof $schema !== 'string') return '2020-12';
  if ($schema.includes('draft-04')) return '4';
  if (/draft-0[67]/.test($schema)) return '7';
  return $schema.includes('2019-09') ? '2019-09' : '2020-12';
}

/** One line per problem, e.g. `- /size: 0 is less than 1.` A path is a JSON pointer; the root has none. */
function describe(errors: OutputUnit[]): string {
  const lines = errors
    .filter(({ keyword }) => !WRAPPERS.has(keyword))
    .map(({ keyword, instanceLocation, error }) => {
      const path = instanceLocation.slice(1);
      const line = `- ${path && `${path}: `}${keyword === 'false' ? 'This value is not allowed.' : error}`;
      return line.length > MAX_PROBLEM_LENGTH ? `${line.slice(0, MAX_PROBLEM_LENGTH)}…` : line;
    });
  const unique = [...new Set(lines)];
  const rest = unique.length - MAX_PROBLEMS;
  return [...unique.slice(0, MAX_PROBLEMS), ...(rest > 0 ? [`- and ${rest} more`] : [])].join('\n');
}

/** The input as the tool gets it: Chrome serializes it to JSON, and a missing input becomes `{}`. */
function serialize(input: unknown): { value: JsonValue } | { problem: string } {
  if (input === undefined) return { value: {} };
  if (typeof input !== 'object' || input === null) {
    return { problem: `The input must be a JSON object or array, not ${input === null ? 'null' : typeof input}.` };
  }
  try {
    return { value: JSON.parse(JSON.stringify(input)) };
  } catch {
    return { problem: 'The input cannot be serialized to JSON.' };
  }
}

/**
 * Checks input against the tool's `inputSchema`. Returns an `invalid-input` issue, or `null` when the input matches.
 * The browser does not do this check, so a tool may otherwise run with input it does not expect.
 *
 * `message` lists every problem with its path, ready to send back to a model. The path and the texts can quote the
 * page's schema, so treat them as untrusted, like the tool's description.
 *
 * `null` does not prove that the input is right. It is also the answer when there is nothing to check against: the
 * tool has no `inputSchema`, or the page's schema is broken (e.g. a `$ref` that leads nowhere).
 *
 * @example
 * ```ts
 * const issue = validateInput(tool, input);
 * if (issue) return issue.message; // the model can correct its call
 * const result = await webmcp.execute(tool.id, input).result;
 * ```
 */
export function validateInput(tool: ToolDescriptor, input?: JsonObject | JsonValue[]): WebMCPIssue | null {
  const serialized = serialize(input);
  if ('problem' in serialized) return createValidateIssue('invalid-input', serialized.problem);
  if (!tool.inputSchema) return null;
  let errors: OutputUnit[];
  try {
    // A copy: the validator adds properties to the schema, and descriptors are frozen.
    const schema = structuredClone(tool.inputSchema);
    errors = new Validator(schema, draftOf(schema), false).validate(serialized.value).errors;
  } catch {
    return null; // the page's schema is broken, which says nothing about the input
  }
  if (errors.length === 0) return null;
  return createValidateIssue('invalid-input', `${VALIDATE_ISSUES['invalid-input'].message}\n${describe(errors)}`);
}
