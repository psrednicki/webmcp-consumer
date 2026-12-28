import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectSupport } from '../../src/core/support';
import { installFake, uninstallFake } from './fake';

const brands = (...list: [string, string][]) => ({
  brands: list.map(([brand, version]) => ({ brand, version })),
});

function stubNavigator(extra: Record<string, unknown>): void {
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), extra));
}

afterEach(uninstallFake);

function code(): string | undefined {
  const support = detectSupport();
  return support.supported ? undefined : support.issue.code;
}

describe('detectSupport', () => {
  it('is supported when document.modelContext exists', () => {
    installFake();
    expect(detectSupport()).toEqual({ supported: true });
  });

  it('wrong-context in an extension page', () => {
    installFake();
    vi.stubGlobal('location', { protocol: 'chrome-extension:', origin: 'chrome-extension://abc' });
    expect(code()).toBe('wrong-context');
  });

  it('wrong-context without a document', () => {
    vi.stubGlobal('document', undefined);
    expect(code()).toBe('wrong-context');
  });

  it('insecure-context on http', () => {
    installFake();
    vi.stubGlobal('isSecureContext', false);
    expect(code()).toBe('insecure-context');
  });

  it('legacy-api when only navigator.modelContext exists', () => {
    vi.stubGlobal('isSecureContext', true);
    stubNavigator({ modelContext: {} });
    expect(code()).toBe('legacy-api');
  });

  it('api-disabled on Google Chrome ≥ 157 without the API', () => {
    vi.stubGlobal('isSecureContext', true);
    stubNavigator({ userAgentData: brands(['Chromium', '159'], ['Google Chrome', '159']) });
    expect(code()).toBe('api-disabled');
  });

  it.each([
    ['no userAgentData', {}],
    ['Chrome 156', { userAgentData: brands(['Google Chrome', '156']) }],
    // Accepting the bare Chromium brand is proposal E, still open (docs/05).
    ['Chromium brand only', { userAgentData: brands(['Chromium', '159']) }],
  ])('browser-unsupported with %s', (_label, extra) => {
    vi.stubGlobal('isSecureContext', true);
    stubNavigator(extra);
    expect(code()).toBe('browser-unsupported');
  });

  it.each([
    ['Chromium 151', brands(['Chromium', '151'])],
    ['Chrome 156', brands(['Not)A;Brand', '8'], ['Chromium', '156'], ['Google Chrome', '156'])],
  ])('browser-unsupported on %s, although the API exists', (label, userAgentData) => {
    installFake();
    stubNavigator({ userAgentData });
    const support = detectSupport();
    expect(support).toMatchObject({
      supported: false,
      issue: { code: 'browser-unsupported', hint: 'Chrome ≥ 157 is required.' },
    });
    expect(!support.supported && support.issue.message).toContain(`Chrome ${label.split(' ')[1]} is too old`);
  });

  it.each([
    ['Chromium 157', { userAgentData: brands(['Chromium', '157']) }],
    ['Chrome 160', { userAgentData: brands(['Chromium', '160'], ['Google Chrome', '160']) }],
    ['no brands', { userAgentData: {} }],
    ['an unreadable version', { userAgentData: brands(['Chromium', 'x']) }],
  ])('is supported with the API on %s', (_label, extra) => {
    installFake();
    stubNavigator(extra);
    expect(detectSupport()).toEqual({ supported: true });
  });

  it('checks the API before the user agent', () => {
    installFake();
    stubNavigator({ userAgentData: brands(['Firefox', '1']) });
    expect(detectSupport().supported).toBe(true);
  });
});
