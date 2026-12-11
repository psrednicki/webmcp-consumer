import type { WebMCPIssue } from '../core/types';

/**
 * The result of {@link diagnoseTab}: plain JSON, safe to send over `chrome.runtime` messaging.
 *
 * @example
 * ```ts
 * import { diagnoseTab, type DiagnoseReport } from 'webmcp-consumer/extension';
 *
 * const report: DiagnoseReport = await diagnoseTab(tabId);
 * if (!report.ok) for (const issue of report.issues) console.warn(issue.code, issue.hint);
 * ```
 */
export type DiagnoseReport = {
  /** `true` when no issue has severity `error` (warnings and info do not make a report fail). */
  ok: boolean;
  /** Every problem found, cheapest check first. */
  issues: WebMCPIssue[];
  /** The tab's URL, when the extension may read it. */
  url?: string;
  /** Major version of the Chromium browser running the extension, `0` when it cannot be read. */
  chromeVersion: number;
};
