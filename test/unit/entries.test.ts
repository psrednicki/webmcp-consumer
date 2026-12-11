import { describe, expect, it } from 'vitest';

describe('package entries', () => {
  it('load without side effects', async () => {
    await expect(import('../../src/index')).resolves.toBeTypeOf('object');
    await expect(import('../../src/rpc/index')).resolves.toBeTypeOf('object');
  });
});
