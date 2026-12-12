import { expectTypeOf, test } from 'vitest';
import type { JsonObject, JsonValue, ToolDescriptor, WebMCPIssue } from '../../src/index';
import * as validate from '../../src/validate/index';

test('validateInput takes the input of execute() and returns an issue or null', () => {
  expectTypeOf(validate.validateInput).parameters.toEqualTypeOf<
    [tool: ToolDescriptor, input?: JsonObject | JsonValue[] | undefined]
  >();
  expectTypeOf(validate.validateInput).returns.toEqualTypeOf<WebMCPIssue | null>();
  expectTypeOf<keyof typeof validate>().toEqualTypeOf<'validateInput'>();
});
