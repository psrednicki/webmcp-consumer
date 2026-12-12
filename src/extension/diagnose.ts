/**
 * `diagnoseTab()`: read-only checks of the extension's manifest, permissions and the library in a tab (docs/06).
 * It configures nothing, owns no messaging and never injects the library.
 */
import { INSTANCE_KEY_NAME, MARKER_VERSION } from '../core/marker';
import type { WebMCPIssue } from '../core/types';
import { createRpcIssue } from '../rpc/issues';
import { explainChromeError } from './explain';
import { createExtensionIssue } from './issues';
import { grantPattern, matchesAny, originPattern, restrictionOf } from './match';
import type { DiagnoseReport } from './types';

/** Minimum Chrome version with WebMCP. */
const MIN_CHROME = 157;

/** The manifest fields the checks read (typed loosely: `@types/chrome` describes MV2 and MV3 together). */
type Manifest = {
  permissions?: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
  content_scripts?: { matches?: string[]; exclude_matches?: string[] }[];
  minimum_chrome_version?: string;
};

type ProbeResult = { loaded: false } | { loaded: true; v: unknown; support: unknown };

/**
 * Runs in the tab (ISOLATED world, like content scripts): reads the library's global marker. Self-contained, because
 * `executeScript` serializes it.
 */
function probe(keyName: string): ProbeResult {
  const marker = (globalThis as Record<symbol, { v?: unknown; instance?: { support?: unknown } } | undefined>)[
    Symbol.for(keyName)
  ];
  if (marker === undefined) return { loaded: false };
  return { loaded: true, v: marker.v ?? null, support: marker.instance?.support ?? null };
}

/**
 * Runs in the page's MAIN world: does the page itself have the native API? A page polyfill does not count: its
 * functions are not native code. Self-contained, like {@link probe}.
 */
function pageHasWebMCP(): boolean {
  const getTools = (document as { modelContext?: { getTools?: unknown } }).modelContext?.getTools;
  return typeof getTools === 'function' && Function.prototype.toString.call(getTools).includes('[native code]');
}

function chromeMajor(): number {
  const data = (navigator as { userAgentData?: { brands?: { brand: string; version: string }[] } }).userAgentData;
  const brand = data?.brands?.find(({ brand }) => brand === 'Google Chrome' || brand === 'Chromium');
  const version = brand?.version ?? /Chrom(?:e|ium)\/(\d+)/.exec(navigator.userAgent)?.[1];
  const major = version === undefined ? Number.NaN : Number.parseInt(version, 10);
  return Number.isFinite(major) ? major : 0;
}

/** Checks of the manifest that do not depend on the tab's URL. */
function manifestBasics(manifest: Manifest, issues: WebMCPIssue[]): void {
  if (!(manifest.permissions ?? []).includes('scripting')) issues.push(createExtensionIssue('missing-permission'));
  const min = Number.parseInt(manifest.minimum_chrome_version ?? '', 10);
  if (!(min >= MIN_CHROME)) {
    issues.push(
      createExtensionIssue('min-chrome-version', {
        message:
          manifest.minimum_chrome_version === undefined
            ? 'The manifest has no `minimum_chrome_version`.'
            : `The manifest allows Chrome ${manifest.minimum_chrome_version}, which has no WebMCP.`,
      }),
    );
  }
}

function isSupport(value: unknown): value is { supported: boolean; issue?: WebMCPIssue } {
  return (
    typeof value === 'object' && value !== null && typeof (value as { supported?: unknown }).supported === 'boolean'
  );
}

/**
 * The library found no API: does the page have it? On an origin-trial page Chrome never adds `document.modelContext`
 * to the extension's world if a content script touched `document` before the token was read (e2e on public demos).
 */
async function hiddenByEarlyScript(tabId: number): Promise<boolean> {
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'MAIN',
      func: pageHasWebMCP,
    });
    return frame?.result === true;
  } catch {
    return false;
  }
}

/** The probe: is the library loaded in the tab, which marker version, and its `support`. */
async function probeTab(tabId: number, issues: WebMCPIssue[]): Promise<void> {
  let result: unknown;
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: probe,
      args: [INSTANCE_KEY_NAME],
    });
    result = frame?.result;
  } catch (error) {
    issues.push(explainChromeError(error));
    return;
  }
  const outcome = result as ProbeResult | undefined;
  if (outcome === undefined || !outcome.loaded) {
    issues.push(createExtensionIssue('library-not-loaded'));
    return;
  }
  if (outcome.v !== MARKER_VERSION) {
    issues.push(
      createRpcIssue(
        'protocol-mismatch',
        `The library in the tab has marker version ${JSON.stringify(outcome.v)}; this \`/extension\` expects ${MARKER_VERSION}.`,
      ),
    );
    return;
  }
  if (isSupport(outcome.support) && !outcome.support.supported && outcome.support.issue) {
    const { issue } = outcome.support;
    const missing = issue.code === 'api-disabled' || issue.code === 'browser-unsupported';
    issues.push(
      missing && (await hiddenByEarlyScript(tabId)) ? createExtensionIssue('content-script-too-early') : issue,
    );
  }
}

function report(issues: WebMCPIssue[], chromeVersion: number, url?: string): DiagnoseReport {
  const out: DiagnoseReport = { ok: !issues.some((issue) => issue.severity === 'error'), issues, chromeVersion };
  if (url !== undefined) out.url = url;
  return out;
}

/**
 * Diagnoses why the library may not work in a tab, from the extension's side (service worker, side panel, popup).
 * Read-only: it uses `chrome.tabs.get`, `chrome.runtime.getManifest`, `chrome.extension.isAllowedFileSchemeAccess`,
 * `chrome.permissions.contains` and probes with `chrome.scripting.executeScript({ func })` that only read the
 * library's global marker in the tab and, when the library found no WebMCP, whether the page itself has it. It never injects the library, changes permissions or sends messages.
 *
 * Checks run cheapest first: tab URL (`missing-host-permission` when the extension cannot read it), `restricted-url`,
 * an unloaded or frozen tab (`tab-discarded`, `tab-frozen`), `file-access-disabled`, the manifest (`missing-permission`, `missing-host-permission`,
 * `content-script-not-matching`, `min-chrome-version`), granted permissions (`host-permission-not-granted`), then the
 * probe (`library-not-loaded`, the core `support` issue, `content-script-too-early`, `protocol-mismatch`). The probe runs only when nothing
 * before it is an error, the extension has the `scripting` permission and a host permission (or `activeTab`) for
 * the tab. A host reached only by a content script gives a `missing-host-permission` warning: the content script
 * works, but the probe cannot run. A closed tab gives `tab-closed`.
 *
 * @param tabId - The `chrome.tabs.Tab.id` to check.
 * @returns A plain report; `ok` is `false` when any issue is an error. Never rejects for tab or permission problems.
 * @throws TypeError when called where `chrome.tabs` is missing (e.g. a content script).
 *
 * @example
 * ```ts
 * import { diagnoseTab } from 'webmcp-consumer/extension';
 *
 * chrome.action.onClicked.addListener(async (tab) => {
 *   const report = await diagnoseTab(tab.id!);
 *   if (!report.ok) console.warn(report.issues.map((issue) => `${issue.code}: ${issue.hint}`).join('\n'));
 * });
 * ```
 */
export async function diagnoseTab(tabId: number): Promise<DiagnoseReport> {
  if (typeof chrome === 'undefined' || chrome.tabs === undefined) {
    throw new TypeError('diagnoseTab() needs chrome.tabs: call it from the service worker, side panel or popup.');
  }
  const chromeVersion = chromeMajor();
  const issues: WebMCPIssue[] = [];

  // 1. Tab URL.
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch (error) {
    return report([explainChromeError(error)], chromeVersion);
  }
  const manifest = chrome.runtime.getManifest() as Manifest;
  const rawUrl = tab.url || tab.pendingUrl;
  if (!rawUrl) {
    issues.push(
      createExtensionIssue('missing-host-permission', {
        message: "Cannot read this tab's URL: the extension has no host permission for it.",
      }),
    );
    manifestBasics(manifest, issues);
    return report(issues, chromeVersion);
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return report(
      [createExtensionIssue('restricted-url', { message: `Unrecognized tab URL: ${rawUrl}` })],
      chromeVersion,
      rawUrl,
    );
  }

  // 2. Restricted URL.
  const restriction = restrictionOf(url);
  if (restriction !== undefined) {
    issues.push(createExtensionIssue('restricted-url', { message: `Extensions cannot access ${restriction}.` }));
    manifestBasics(manifest, issues);
    return report(issues, chromeVersion, rawUrl);
  }

  // 3. Is there a running page? In a discarded tab `executeScript` fails with a misleading permission error, and in a
  // frozen one it stays pending until the tab wakes up (spikes S15, S16): report both instead of probing.
  if (tab.discarded) issues.push(createExtensionIssue('tab-discarded'));
  else if (tab.frozen) issues.push(createExtensionIssue('tab-frozen'));

  // 4. file:// access.
  if (url.protocol === 'file:' && !(await chrome.extension.isAllowedFileSchemeAccess())) {
    issues.push(createExtensionIssue('file-access-disabled'));
  }

  // 5. Manifest.
  manifestBasics(manifest, issues);
  const scripts = manifest.content_scripts ?? [];
  // Content script hosts make `permissions.contains` true, but not `scripting.executeScript` (e2e): only
  // host_permissions, optional_host_permissions and activeTab count for the probe.
  const declaredHost = matchesAny(
    [...(manifest.host_permissions ?? []), ...(manifest.optional_host_permissions ?? [])],
    url,
  );
  const activeTab = (manifest.permissions ?? []).includes('activeTab');
  const scriptMatches = scripts.some(
    (script) => matchesAny(script.matches, url) && !matchesAny(script.exclude_matches, url),
  );
  const pattern = originPattern(url);
  const snippet = `Add to manifest: \`"host_permissions": ["${pattern}"]\`.`;
  let canProbe = true;
  if (!declaredHost && !activeTab) {
    canProbe = false;
    issues.push(
      scriptMatches
        ? createExtensionIssue('missing-host-permission', {
            severity: 'warning',
            message:
              'The content script runs on this page, but without a host permission `chrome.scripting.executeScript` ' +
              '(programmatic injection and the `diagnoseTab()` probe) cannot reach it, so the library was not checked.',
            detail: snippet,
          })
        : createExtensionIssue('missing-host-permission', { detail: snippet }),
    );
  }
  if (scripts.length > 0 && !scriptMatches) {
    issues.push(
      createExtensionIssue('content-script-not-matching', { detail: `Pattern for this tab: \`${pattern}\`.` }),
    );
  }

  // 6. Granted permissions. With `activeTab` only, the grant is not visible here; the probe tells.
  if (declaredHost && !(await chrome.permissions.contains({ origins: [grantPattern(url)] }))) {
    issues.push(
      createExtensionIssue(
        'host-permission-not-granted',
        activeTab
          ? {
              detail:
                'With `activeTab`, the user must invoke the extension on this tab first (action click, shortcut or context menu).',
            }
          : {},
      ),
    );
  }

  // 7. Probe.
  if (canProbe && chrome.scripting !== undefined && !issues.some((issue) => issue.severity === 'error')) {
    await probeTab(tabId, issues);
  }
  return report(issues, chromeVersion, rawUrl);
}
