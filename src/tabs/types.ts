/** Public types of `/tabs`. Everything that describes a tab is plain JSON, so it can go into `chrome.storage`. */
import type {
  CreateWebMCPOptions,
  ExecuteOptions,
  Support,
  ToolDescriptor,
  WebMCPConsumer,
  WebMCPIssue,
} from '../core/types';

/**
 * One exact page in a tab. With a `documentId`, a call runs only in that document: after a navigation it reports
 * `page-changed`, and nothing runs in the wrong page. Without one, it means "whatever page the tab shows".
 *
 * @example
 * ```ts
 * const { target } = await listTabTools(tabId);
 * await chrome.storage.session.set({ target }); // survives a stopped service worker
 * ```
 */
export type TabTarget = {
  tabId: number;
  documentId?: string | undefined;
  /** The world the library runs in. Default `'ISOLATED'`. Tool ids are valid only in the world that listed them. */
  world?: 'ISOLATED' | 'MAIN' | undefined;
};

/**
 * What to do with a tab that has no running page. An inactive tab is fine as it is and is never activated.
 *
 * @example
 * ```ts
 * // Every tab at once: skip the ones Chrome unloaded instead of loading them all.
 * await Promise.all(tabs.map((tab) => listTabTools(tab.id!, { load: false })));
 * ```
 */
export type PrepareTabOptions = {
  /** Load a tab that Chrome unloaded to save memory, still in the background. Default `true`. */
  load?: boolean | undefined;
  /**
   * Activate a tab that Chrome froze for a moment, then go back to the previous one. Default `false`, because the
   * user sees the tabs switch: without it a frozen tab reports `tab-frozen`.
   */
  wake?: boolean | undefined;
};

/**
 * Options of everything in `/tabs` that injects the library.
 *
 * @example
 * ```ts
 * const options: InjectOptions = { libraryFile: 'vendor/webmcp-consumer.iife.js' };
 * ```
 */
export type InjectOptions = PrepareTabOptions &
  Pick<CreateWebMCPOptions, 'scope' | 'fromOrigins'> & {
    /**
     * Path of the IIFE build inside your extension, from its root. Default `'webmcp-consumer.iife.js'`. Copy it from
     * `node_modules/webmcp-consumer/dist/`.
     */
    libraryFile?: string | undefined;
  };

/**
 * Options of {@link listTabTools}.
 *
 * @example
 * ```ts
 * // A page that has just opened may still be registering its tools.
 * await listTabTools(tabId, { waitForTool: 'read_cart', waitMs: 10_000 });
 * ```
 */
export type ListTabToolsOptions = InjectOptions & {
  /** Wait until the page has a tool with this name. */
  waitForTool?: string | undefined;
  /** How long to wait for `waitForTool`, in milliseconds. Default 5 000. */
  waitMs?: number | undefined;
  /**
   * The world to run in. Default `'ISOLATED'`. In `'MAIN'` the page can see and change the library and its results:
   * use it only when the page has WebMCP and your isolated world does not (`content-script-too-early`).
   */
  world?: 'ISOLATED' | 'MAIN' | undefined;
};

/**
 * Options of {@link executeTabTool}: those of `execute()` and those of injecting the library.
 *
 * @example
 * ```ts
 * executeTabTool(target, 'search', { query: 'shoes' }, { timeoutMs: 30_000, signal: controller.signal });
 * ```
 */
export type ExecuteTabToolOptions = InjectOptions & ExecuteOptions;

/**
 * The tools of one page, as plain JSON.
 *
 * @example
 * ```ts
 * const { target, support, tools }: TabTools = await listTabTools(tabId);
 * if (support.supported) await executeTabTool(target, tools[0].id).result;
 * ```
 */
export type TabTools = {
  /** The page that was listed. Pass it to {@link executeTabTool}. */
  target: TabTarget;
  /** Also says why the tab cannot be used at all (no permission, frozen, closed…). */
  support: Support;
  issues: WebMCPIssue[];
  tools: ToolDescriptor[];
};

/**
 * A consumer for a tab, whatever page it shows: the same API as `createRemoteWebMCP()`, kept up across reloads and
 * navigations. {@link connectTab} and {@link debugTab} both return one, so they are interchangeable.
 *
 * Tool ids belong to one page: an id from before a navigation gives `not-found`. Names work on every page.
 *
 * @example
 * ```ts
 * const session: TabSession = connectTab(tabId);
 * session.onToolsChange(({ tools }) => render(tools));
 * session.onPageChange(() => renderSupport(session.support));
 * ```
 */
export type TabSession = Omit<WebMCPConsumer, 'getNativeTool'> & {
  /** The tab. Changes when Chrome gives the tab a new id, e.g. after unloading it. */
  readonly tabId: number;
  /**
   * Called when the session has another page: `support`, `issues` and `tools` are new. Also when the tab went to a
   * page that cannot be used, and when it was closed. Returns an unsubscribe function.
   */
  onPageChange(listener: () => void): () => void;
};

/**
 * Options of {@link connectTab}.
 *
 * @example
 * ```ts
 * // The content script is in the manifest: no `scripting` permission needed.
 * connectTab(tabId, { inject: false });
 * ```
 */
export type ConnectTabOptions = InjectOptions & {
  /** `false`: do not inject, a content script already serves the page. Default `true`. */
  inject?: boolean | undefined;
};

/**
 * Options of {@link debugTab}.
 *
 * @example
 * ```ts
 * debugTab(tabId, { keepAwake: false });
 * ```
 */
export type DebugTabOptions = Omit<InjectOptions, 'wake'> & {
  /**
   * Makes the page believe it is visible and focused, so its timers and animation frames run at full speed in an
   * inactive tab, and a frozen tab wakes up without being activated. Default `true`.
   */
  keepAwake?: boolean | undefined;
};

/**
 * Options of {@link watchTab}.
 *
 * @example
 * ```ts
 * await watchTab(tabId, { contentFile: 'vendor/webmcp-consumer.content.js', wake: true });
 * ```
 */
export type WatchTabOptions = PrepareTabOptions & SiteOptions;

/**
 * Options of {@link enableSite} and {@link syncSites}.
 *
 * @example
 * ```ts
 * await syncSites({ contentFile: 'vendor/webmcp-consumer.content.js' });
 * ```
 */
export type SiteOptions = {
  /**
   * Path of the ready-made content script inside your extension, from its root. Default
   * `'webmcp-consumer.content.js'`. Copy it from `node_modules/webmcp-consumer/dist/`.
   */
  contentFile?: string | undefined;
};

/**
 * What a page with the ready-made content script reports, see {@link onTabTools}.
 *
 * @example
 * ```ts
 * onTabTools(({ target, tools }: TabToolsEvent) => {
 *   chrome.action.setBadgeText({ tabId: target.tabId, text: tools.length ? String(tools.length) : '' });
 * });
 * ```
 */
export type TabToolsEvent = {
  /** The page. Pass it to {@link executeTabTool}. */
  target: TabTarget;
  /** URL of the page. Empty when a watched tab went to a page your extension may not use. */
  url: string;
  /** Also says why a watched tab has no usable page, see {@link keepWatching}. */
  support: Support;
  tools: ToolDescriptor[];
};
