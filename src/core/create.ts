/**
 * `createWebMCP()`: one shared consumer instance per frame (global marker), which reads the tool list, tracks
 * changes, reports issues and executes tools.
 */
import { getModelContext } from './compat';
import type { WebMCPConsumer } from './consumer';
import { type ExecuteContext, executeTool, type InflightCall, MAX_DELAY_MS } from './execute';
import { createIssue, mapGetToolsError } from './issues';
import { emit, stateEvents, subscribe } from './listeners';
import { INSTANCE_KEY_NAME, MARKER_VERSION } from './marker';
import { detectSupport } from './support';
import { ToolRegistry } from './tools';
import type { ActivityEvent, CreateWebMCPOptions, Support, ToolsChangeEvent, WebMCPIssue } from './types';

/** Global marker of the shared instance (also read by the `/extension` probe). */
const INSTANCE_KEY: unique symbol = Symbol.for(INSTANCE_KEY_NAME) as never;

/** Default debounce of `toolchange` bursts. */
const DEFAULT_DEBOUNCE_MS = 100;

/** A burst of `toolchange` events is read at the latest after this many debounce windows. */
const MAX_WAIT_FACTOR = 10;

type Shared = {
  /** Marker version, read by the `/extension` probe. */
  v: typeof MARKER_VERSION;
  instance: WebMCPConsumer;
  options: CreateWebMCPOptions;
  reportDuplicate(ignored: string[]): void;
};

type GlobalWithMarker = { [INSTANCE_KEY]?: Shared };

const LOG_PREFIX = '[webmcp-consumer]';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Names the option that is invalid, if any. */
function invalidOption(options: CreateWebMCPOptions): string | undefined {
  const { scope, fromOrigins, debounceMs } = options;
  if (scope !== undefined && scope !== 'all' && scope !== 'local') return '`scope` must be "all" or "local".';
  if (fromOrigins !== undefined && !(Array.isArray(fromOrigins) && fromOrigins.every((o) => typeof o === 'string'))) {
    return '`fromOrigins` must be an array of origin strings.';
  }
  if (debounceMs !== undefined && !(typeof debounceMs === 'number' && debounceMs >= 0 && Number.isFinite(debounceMs))) {
    return '`debounceMs` must be a finite number ≥ 0.';
  }
  return undefined;
}

/** Whether the document has iframes on another http(s) origin. */
function hasCrossOriginFrames(): boolean {
  for (const iframe of document.querySelectorAll('iframe')) {
    const src = iframe.getAttribute('src');
    if (!src) continue;
    try {
      const url = new URL(src, document.baseURI);
      if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== location.origin) return true;
    } catch {
      // not a URL: ignore
    }
  }
  return false;
}

function createInstance(options: CreateWebMCPOptions, onDestroy: () => void, blocked?: WebMCPIssue): Shared {
  const scope = options.scope ?? 'all';
  const fromOrigins = options.fromOrigins ?? [];
  const debounceMs = Math.min(options.debounceMs ?? DEFAULT_DEBOUNCE_MS, MAX_DELAY_MS);
  const debug = options.debug === true;

  const issues: WebMCPIssue[] = [];
  const logged = new Set<string>();
  const toolListeners = new Set<(event: ToolsChangeEvent) => void>();
  const issueListeners = new Set<(issue: WebMCPIssue) => void>();
  const activityListeners = new Set<(event: ActivityEvent) => void>();
  const inflight = new Set<InflightCall>();

  const addIssue = (issue: WebMCPIssue): void => {
    // The hint is part of the key: `multiple-instances` names different ignored options in it.
    const key = `${issue.code}\n${issue.message}\n${issue.hint}`;
    if (issues.some((i) => `${i.code}\n${i.message}\n${i.hint}` === key)) return;
    issues.push(issue);
    if (debug && !logged.has(key)) {
      logged.add(key);
      console.warn(
        `${LOG_PREFIX} ${issue.code}: ${issue.message}\n${issue.hint}${issue.docs ? `\n${issue.docs}` : ''}`,
      );
    }
    emit(issueListeners, issue);
  };
  const removeIssue = (code: WebMCPIssue['code']): void => {
    for (let i = issues.length - 1; i >= 0; i--) if (issues[i]?.code === code) issues.splice(i, 1);
  };

  const optionProblem = invalidOption(options);
  let support: Support = blocked
    ? { supported: false, issue: blocked }
    : optionProblem
      ? { supported: false, issue: createIssue('invalid-option', { message: optionProblem }) }
      : detectSupport();
  const modelContext = support.supported ? getModelContext() : undefined;
  const self = typeof window === 'undefined' ? globalThis : window;
  const registry = new ToolRegistry(self, scope === 'local' ? 'local' : 'all');

  let destroyed = false;
  let isReady = false;
  const state = stateEvents(() => [support, issues, registry.tools.map((t) => t.id)]);
  let pending = false;
  let burstStart = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reads: Promise<void> = Promise.resolve();

  const updateInfoIssues = (): void => {
    if (!support.supported || destroyed) return;
    // After a failed read the list is unknown, not empty.
    const listUnknown = issues.some((i) => i.code === 'unknown-error');
    if (registry.tools.length === 0 && !listUnknown) addIssue(createIssue('no-tools'));
    else removeIssue('no-tools');
    if (scope === 'all' && fromOrigins.length === 0 && hasCrossOriginFrames())
      addIssue(createIssue('cross-origin-hidden'));
    else removeIssue('cross-origin-hidden');
  };

  const readOnce = async (): Promise<void> => {
    if (destroyed || !modelContext || !support.supported) return;
    let natives: Awaited<ReturnType<typeof modelContext.getTools>>;
    try {
      natives = await modelContext.getTools(fromOrigins.length > 0 ? { fromOrigins: [...fromOrigins] } : {});
    } catch (error) {
      if (destroyed) return;
      const issue = mapGetToolsError(error);
      if (issue.code !== 'unknown-error') support = { supported: false, issue };
      addIssue(issue);
      if (isReady) state.notify();
      return;
    }
    if (destroyed) return;
    // A read that works again clears an earlier transient failure.
    removeIssue('unknown-error');
    const change = registry.update(natives);
    if (!isReady) return;
    updateInfoIssues();
    if (change.added.length + change.removed.length + change.changed.length > 0) emit(toolListeners, change);
    state.notify();
  };

  const refresh = (): Promise<void> => {
    pending = false;
    clearTimeout(timer);
    reads = reads.then(readOnce, readOnce);
    return reads;
  };
  const sync = (): Promise<void> => (pending ? refresh() : reads);

  // Trailing debounce with a max wait, so a page that keeps (un)registering tools cannot postpone the read forever.
  const onToolChange = (): void => {
    const now = Date.now();
    if (!pending) burstStart = now;
    pending = true;
    clearTimeout(timer);
    const wait = Math.min(debounceMs, Math.max(0, burstStart + debounceMs * MAX_WAIT_FACTOR - now));
    timer = setTimeout(() => void refresh(), wait);
  };
  const onActivated = (event: Event): void =>
    emit(activityListeners, { type: 'activated', toolName: String((event as ToolActivatedEvent).toolName) });
  const onCancelled = (event: Event): void =>
    emit(activityListeners, { type: 'cancelled', toolName: String((event as ToolCancelEvent).toolName) });
  // This document is going away: settle calls in flight so `/rpc` can deliver them first (spike S12), and abort
  // them, so a tool does not finish unobserved if the page comes back from the bfcache.
  const onPageHide = (): void => {
    for (const call of [...inflight]) call.leave();
  };

  if (!support.supported) addIssue(support.issue);
  if (modelContext) {
    // addEventListener only: assigning `ontoolchange` would replace the page's or another consumer's handler.
    modelContext.addEventListener('toolchange', onToolChange);
    modelContext.addEventListener('toolactivated', onActivated);
    modelContext.addEventListener('toolcancel', onCancelled);
    globalThis.addEventListener?.('pagehide', onPageHide);
  }

  const ready: Promise<void> = modelContext
    ? (async () => {
        await refresh();
        await delay(debounceMs);
        await sync();
        isReady = true;
        updateInfoIssues();
      })().catch(() => {
        isReady = true;
      })
    : Promise.resolve().then(() => {
        isReady = true;
      });

  void ready.then(state.notify);

  const ctx: ExecuteContext = {
    modelContext,
    ready,
    registry,
    inflight,
    support: () => support,
    isDestroyed: () => destroyed,
    sync,
    refresh: () => refresh().catch(() => undefined),
  };

  const instance: WebMCPConsumer = {
    get support() {
      return support;
    },
    get issues() {
      return [...issues];
    },
    ready,
    get tools() {
      return registry.tools;
    },
    onStateChange: state.onStateChange,
    onToolsChange: (listener) => subscribe(toolListeners, listener),
    onIssue: (listener) => subscribe(issueListeners, listener),
    onActivity: (listener) => subscribe(activityListeners, listener),
    execute: (idOrName, input, executeOptions) => executeTool(ctx, idOrName, input, executeOptions),
    getNativeTool: (id) => registry.byId(id)?.native,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(timer);
      if (modelContext) {
        modelContext.removeEventListener('toolchange', onToolChange);
        modelContext.removeEventListener('toolactivated', onActivated);
        modelContext.removeEventListener('toolcancel', onCancelled);
        globalThis.removeEventListener?.('pagehide', onPageHide);
      }
      for (const call of [...inflight]) call.cancel('The instance was destroyed.');
      toolListeners.clear();
      issueListeners.clear();
      activityListeners.clear();
      registry.clear();
      support = { supported: false, issue: createIssue('cancelled', { message: 'The instance was destroyed.' }) };
      issues.splice(0, issues.length, support.issue);
      onDestroy();
      state.notify();
      state.clear();
    },
  };

  return {
    v: MARKER_VERSION,
    instance,
    options,
    reportDuplicate: (ignored) => {
      addIssue(
        createIssue('multiple-instances', {
          detail: ignored.length > 0 ? ignored.map((name) => `\`${name}\``).join(', ') : 'none',
        }),
      );
      if (isReady) state.notify();
    },
  };
}

/** Option names of `next` whose values differ from the options the shared instance was created with. */
function ignoredOptions(first: CreateWebMCPOptions, next: CreateWebMCPOptions): string[] {
  return (Object.keys(next) as (keyof CreateWebMCPOptions)[]).filter(
    (key) => next[key] !== undefined && JSON.stringify(next[key]) !== JSON.stringify(first[key]),
  );
}

/**
 * Creates the consumer for this frame. A compatible instance is reused with a `multiple-instances` warning
 * listing ignored options. An incompatible marker returns an unsupported consumer with a `multiple-instances`
 * error. Reload the page with one library version before executing tools.
 *
 * @example
 * ```ts
 * import { createWebMCP } from 'webmcp-consumer';
 *
 * const webmcp = createWebMCP();
 * if (!webmcp.support.supported) console.warn(webmcp.support.issue.hint);
 * await webmcp.ready;
 * console.log(webmcp.tools.map((tool) => tool.name));
 * const result = await webmcp.execute('search', { query: 'shoes' }, { timeoutMs: 30_000 }).result;
 * ```
 */
export function createWebMCP(options: CreateWebMCPOptions = {}): WebMCPConsumer {
  const global = globalThis as GlobalWithMarker;
  const existing = global[INSTANCE_KEY];
  if (existing) {
    if (existing.v !== MARKER_VERSION) {
      return createInstance(options, () => {}, {
        ...createIssue('multiple-instances'),
        severity: 'error',
        message: 'Incompatible consumer in this frame.',
        hint: 'Reload the page and inject one library version.',
      }).instance;
    }
    existing.reportDuplicate(ignoredOptions(existing.options, options));
    return existing.instance;
  }
  const shared: Shared = createInstance(options, () => {
    if (global[INSTANCE_KEY] === shared) delete global[INSTANCE_KEY];
  });
  global[INSTANCE_KEY] = shared;
  return shared.instance;
}
