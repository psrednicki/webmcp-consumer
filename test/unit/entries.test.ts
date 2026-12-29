import { describe, expect, it } from 'vitest';

describe('package entries', () => {
  it('load without side effects', async () => {
    await expect(import('../../src/index')).resolves.toBeTypeOf('object');
    await expect(import('../../src/rpc/index')).resolves.toBeTypeOf('object');
    await expect(import('../../src/utils/index')).resolves.toBeTypeOf('object');
    await expect(import('../../src/validate/index')).resolves.toBeTypeOf('object');
  });

  it('the IIFE holds the core and exposeWebMCP, not the remote side', async () => {
    const iife = await import('../../src/iife');
    expect(Object.keys(iife).sort()).toEqual(['createWebMCP', 'exposeWebMCP']);
  });

  it('/rpc exports exposeWebMCP and createRemoteWebMCP', async () => {
    const rpc = await import('../../src/rpc/index');
    expect(Object.keys(rpc).sort()).toEqual(['createRemoteWebMCP', 'exposeWebMCP']);
  });

  it('/utils exports its four functions', async () => {
    const utils = await import('../../src/utils/index');
    expect(Object.keys(utils).sort()).toEqual(['needsConfirmation', 'spotlight', 'toToolDefinitions', 'truncate']);
  });

  it('/validate exports checkInput and validateInput', async () => {
    const validate = await import('../../src/validate/index');
    expect(Object.keys(validate).sort()).toEqual(['checkInput', 'validateInput']);
  });
});
