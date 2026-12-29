import { expectTypeOf, test } from 'vitest';
import type { JsonObject, JsonValue, ToolDescriptor, WebMCPIssue } from '../../src/index';
import * as validate from '../../src/validate/index';

test('validateInput takes the input of execute() and returns an issue or null', () => {
  expectTypeOf(validate.validateInput).parameters.toEqualTypeOf<
    [tool: ToolDescriptor, input?: JsonObject | JsonValue[] | undefined]
  >();
  expectTypeOf(validate.validateInput).returns.toEqualTypeOf<WebMCPIssue | null>();
  expectTypeOf<keyof typeof validate>().toEqualTypeOf<'checkInput' | 'validateInput'>();
});

test('checkInput takes the same input and returns an InputCheck', () => {
  expectTypeOf(validate.checkInput).parameters.toEqualTypeOf<Parameters<typeof validate.validateInput>>();
  expectTypeOf(validate.checkInput).returns.toEqualTypeOf<validate.InputCheck>();
});

test('InputCheck narrows by status and reason', () => {
  const check = {} as validate.InputCheck;
  if (check.status === 'invalid') expectTypeOf(check.issue).toEqualTypeOf<WebMCPIssue>();
  if (check.status !== 'unchecked') return;
  expectTypeOf(check.reason).toEqualTypeOf<'no-schema' | 'broken-schema'>();
  if (check.reason === 'broken-schema') expectTypeOf(check.cause).toEqualTypeOf<{ name: string; message: string }>();
});
