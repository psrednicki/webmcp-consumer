import { expectTypeOf, test } from 'vitest';
import type * as core from '../../src/index';

test('core entry has no exports yet', () => {
  expectTypeOf<keyof typeof core>().toEqualTypeOf<never>();
});
