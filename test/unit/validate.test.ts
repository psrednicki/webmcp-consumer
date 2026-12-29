import { describe, expect, it } from 'vitest';
import docs06 from '../../docs/06-errors-and-diagnostics.md?raw';
import { ISSUES_DOCS } from '../../src/core/issues';
import type { JsonObject, ToolDescriptor } from '../../src/index';
import { checkInput, validateInput } from '../../src/validate/index';
import { VALIDATE_ISSUES } from '../../src/validate/issues';

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** A descriptor as the core returns it: frozen. */
function tool(inputSchema?: JsonObject): ToolDescriptor {
  return deepFreeze({
    id: '0:search:1',
    name: 'search',
    description: 'Search the shop.',
    ...(inputSchema && { inputSchema }),
    annotations: { readOnlyHint: true, untrustedContentHint: false, consequentialHint: false, debugging: false },
    origin: 'https://shop.example',
    local: true,
  });
}

const SEARCH = tool({
  type: 'object',
  properties: {
    query: { type: 'string', minLength: 1 },
    size: { type: 'integer', minimum: 1 },
    tags: { type: 'array', items: { enum: ['new', 'sale'] } },
  },
  required: ['query'],
  additionalProperties: false,
});

/** The problem lines of the issue's message. */
function problems(target: ToolDescriptor, input?: unknown): string[] {
  const [, ...lines] = validateInput(target, input as JsonObject)?.message.split('\n') ?? [];
  return lines;
}

describe('checkInput', () => {
  it('valid: the input matches', () => {
    expect(checkInput(SEARCH, { query: 'shoes' })).toEqual({ status: 'valid' });
  });

  it('invalid: carries the issue of validateInput', () => {
    for (const input of [{ query: 1 }, {}, 'text']) {
      const issue = validateInput(SEARCH, input as JsonObject);
      expect(issue).not.toBeNull();
      expect(checkInput(SEARCH, input as JsonObject)).toEqual({ status: 'invalid', issue });
    }
  });

  it('unchecked: the tool has no schema', () => {
    expect(checkInput(tool(), { anything: true })).toEqual({ status: 'unchecked', reason: 'no-schema' });
    expect(checkInput(tool(), 'text' as unknown as JsonObject).status).toBe('invalid');
  });

  it.each<[string, JsonObject, string]>([
    ['an unresolved $ref', { $ref: '#/$defs/missing' }, '#/$defs/missing'],
    ['an endless $ref', { $ref: '#' }, ''],
    ['an invalid pattern', { properties: { x: { pattern: '([' } } }, '(['],
  ])('unchecked: the schema has %s', (_name, schema, text) => {
    const check = checkInput(tool(schema), { x: 'a' });
    expect(check).toEqual({
      status: 'unchecked',
      reason: 'broken-schema',
      cause: { name: expect.any(String), message: expect.stringContaining(text) },
    });
    expect(JSON.parse(JSON.stringify(check))).toEqual(check);
  });

  it('depends on whether the input reaches the broken part', () => {
    const broken = tool({ required: ['id'], properties: { x: { $ref: '#/$defs/missing' } } });
    expect(checkInput(broken, {}).status).toBe('invalid');
    expect(checkInput(broken, { x: 1 }).status).toBe('unchecked');
    expect(checkInput(broken, { id: 'a' }).status).toBe('valid');
  });

  it('keeps the cause short', () => {
    const check = checkInput(tool({ $ref: `#/${'x'.repeat(5_000)}` }), {});
    expect(check).toMatchObject({ reason: 'broken-schema' });
    if ('cause' in check) expect(check.cause.message.length).toBeLessThanOrEqual(301);
  });
});

describe('validateInput', () => {
  it('returns null for input that matches', () => {
    expect(validateInput(SEARCH, { query: 'shoes', size: 42, tags: ['sale'] })).toBeNull();
  });

  it('returns an invalid-input issue with a hint', () => {
    const issue = validateInput(SEARCH, { query: 1 });
    expect(issue).toEqual({
      code: 'invalid-input',
      severity: 'error',
      message:
        "The input does not match the tool's `inputSchema`.\n" +
        '- /query: Instance type "number" is invalid. Expected "string".',
      hint:
        'Fix the values listed in `message`, or send `message` back to the model so it can correct its call. ' +
        'The tool did not run.',
      docs: ISSUES_DOCS,
    });
    expect(JSON.parse(JSON.stringify(issue))).toEqual(issue);
    expect(docs06).toContain(VALIDATE_ISSUES['invalid-input'].hint);
  });

  it('lists every problem once, with its path', () => {
    expect(problems(SEARCH, { size: 0, tags: ['new', 'old'], color: 'red' })).toEqual([
      '- Instance does not have required property "query".',
      '- /size: 0 is less than 1.',
      '- /tags/1: Instance does not match any of ["new","sale"].',
      '- /color: This value is not allowed.',
    ]);
  });

  it('treats a missing input as an empty object, like the browser', () => {
    expect(validateInput(tool({ type: 'object' }))).toBeNull();
    expect(problems(SEARCH)).toEqual(['- Instance does not have required property "query".']);
  });

  it('checks the JSON the tool gets, not the original object', () => {
    expect(validateInput(SEARCH, { query: 'shoes', size: undefined } as unknown as JsonObject)).toBeNull();
    const date = tool({ properties: { at: { type: 'string' } } });
    expect(validateInput(date, { at: new Date(0) } as unknown as JsonObject)).toBeNull();
  });

  it.each([
    ['text', 'The input must be a JSON object or array, not string.'],
    [null, 'The input must be a JSON object or array, not null.'],
    [{ big: 1n }, 'The input cannot be serialized to JSON.'],
  ])('refuses %s, with or without a schema', (input, message) => {
    for (const target of [SEARCH, tool()]) {
      expect(validateInput(target, input as unknown as JsonObject)).toMatchObject({ code: 'invalid-input', message });
    }
  });

  it('accepts anything when the tool has no schema', () => {
    expect(validateInput(tool(), { anything: true })).toBeNull();
    expect(validateInput(tool(), [1])).toBeNull();
  });

  it.each<[string, JsonObject]>([
    ['an unresolved $ref', { $ref: '#/nowhere' }],
    ['an endless $ref', { $ref: '#' }],
    ['an invalid pattern', { properties: { query: { pattern: '(' } } }],
  ])('lets the input through when the schema is broken: %s', (_name, schema) => {
    expect(validateInput(tool(schema), { query: 1, text: 'x' })).toBeNull();
    expect(validateInput(tool(schema), { query: 'x' })).toBeNull();
  });

  it('follows $ref and reports the failing value only', () => {
    const schema = { properties: { size: { $ref: '#/$defs/size' } }, $defs: { size: { maximum: 50 } } };
    expect(problems(tool(schema), { size: 60 })).toEqual(['- /size: 60 is greater than 50.']);
  });

  it('reads the draft from $schema, 2020-12 by default', () => {
    // Siblings of $ref count only since 2019-09.
    const schema = { properties: { a: { $ref: '#/definitions/any', type: 'string' } }, definitions: { any: {} } };
    for (const $schema of ['http://json-schema.org/draft-07/schema#', 'http://json-schema.org/draft-04/schema#']) {
      expect(validateInput(tool({ ...schema, $schema }), { a: 1 })).toBeNull();
    }
    expect(problems(tool(schema), { a: 1 })).toHaveLength(1);
    const $schema = 'https://json-schema.org/draft/2019-09/schema';
    expect(problems(tool({ ...schema, $schema }), { a: 1 })).toHaveLength(1);
  });

  it('ignores a format it does not know, such as the regular expressions of form tools', () => {
    expect(validateInput(tool({ properties: { at: { format: '^\\d\\d:\\d\\d$' } } }), { at: 'noon' })).toBeNull();
  });

  it('keeps the message short', () => {
    const many = Array.from({ length: 25 }, (_, i) => i);
    const lines = problems(tool({ items: { type: 'string' } }), many);
    expect(lines).toHaveLength(11);
    expect(lines.at(-1)).toBe('- and 15 more');
    const long = problems(tool({ properties: { a: { enum: ['x'.repeat(5_000)] } } }), { a: 'y' });
    expect(long[0]?.length).toBeLessThanOrEqual(301);
  });
});
