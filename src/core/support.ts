/**
 * Synchronous support detection (docs/06, core catalog, in order). Feature detection comes first: the user agent
 * only rules out a version known to be too old, and picks the hint when the API is missing.
 */
import { getModelContext } from './compat';
import { createIssue } from './issues';
import type { Support } from './types';

/** Minimum supported Chrome major version. */
const MIN_CHROME = 157;

type UserAgentData = { brands?: { brand: string; version: string }[] };

/** Major version of a brand from `navigator.userAgentData`, if the browser reports it. */
function brandMajor(name: string): number | undefined {
  const data = (globalThis.navigator as { userAgentData?: UserAgentData } | undefined)?.userAgentData;
  const brand = data?.brands?.find((b) => b.brand === name);
  const major = brand ? Number.parseInt(brand.version, 10) : Number.NaN;
  return Number.isFinite(major) ? major : undefined;
}

/** Runs the synchronous checks. `permissions-policy` and `invalid-option` come later, from `getTools()`. */
export function detectSupport(): Support {
  if (typeof document === 'undefined' || globalThis.location?.protocol === 'chrome-extension:') {
    return { supported: false, issue: createIssue('wrong-context') };
  }
  if (globalThis.isSecureContext === false) {
    return { supported: false, issue: createIssue('insecure-context') };
  }
  const chrome = brandMajor('Google Chrome');
  if (getModelContext()) {
    // Older versions have the API in a shape we cannot call. An unknown version gets the benefit of the doubt.
    const major = chrome ?? brandMajor('Chromium');
    if (major === undefined || major >= MIN_CHROME) return { supported: true };
    const message = `The WebMCP API of Chrome ${major} is too old for this library.`;
    return { supported: false, issue: createIssue('browser-unsupported', { message }) };
  }
  if ((globalThis.navigator as { modelContext?: unknown } | undefined)?.modelContext != null) {
    return { supported: false, issue: createIssue('legacy-api') };
  }
  if (chrome !== undefined && chrome >= MIN_CHROME) {
    return { supported: false, issue: createIssue('api-disabled') };
  }
  return { supported: false, issue: createIssue('browser-unsupported') };
}
