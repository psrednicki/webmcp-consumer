/**
 * Synchronous support detection (docs/06, core catalog, in order). Feature detection comes first: the user agent
 * only picks the hint when the API is missing.
 */
import { getModelContext } from './compat';
import { createIssue } from './issues';
import type { Support } from './types';

/** Minimum supported Chrome major version. */
export const MIN_CHROME = 157;

type UserAgentData = { brands?: { brand: string; version: string }[] };

/** Major version of Google Chrome from `navigator.userAgentData`, if the browser reports it. */
function chromeMajor(): number | undefined {
  const data = (globalThis.navigator as { userAgentData?: UserAgentData } | undefined)?.userAgentData;
  const brand = data?.brands?.find((b) => b.brand === 'Google Chrome');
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
  if (getModelContext()) return { supported: true };
  if ((globalThis.navigator as { modelContext?: unknown } | undefined)?.modelContext != null) {
    return { supported: false, issue: createIssue('legacy-api') };
  }
  const major = chromeMajor();
  if (major !== undefined && major >= MIN_CHROME) {
    return { supported: false, issue: createIssue('api-disabled') };
  }
  return { supported: false, issue: createIssue('browser-unsupported') };
}
