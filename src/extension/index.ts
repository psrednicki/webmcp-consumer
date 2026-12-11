/**
 * Optional `/extension` entry: read-only integration diagnostics for extension contexts (service worker, side panel,
 * popup). `diagnoseTab()` checks the manifest, permissions and the library in a tab; `explainChromeError()` turns a
 * `chrome.*` error into an issue with a hint. It configures nothing, owns no messaging and never injects the library.
 *
 * @packageDocumentation
 */
export { diagnoseTab } from './diagnose';
export { explainChromeError } from './explain';
export type { DiagnoseReport } from './types';
