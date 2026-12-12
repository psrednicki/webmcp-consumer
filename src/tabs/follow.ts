/**
 * A session that follows a tab: one `/rpc` connection per page, and a new one whenever the tab gets a new page. How a
 * page is reached is up to the {@link Transport}, so every session behaves the same.
 */
import { errorResult, issueResult } from '../core/issues';
import type {
  ExecuteOptions,
  JsonObject,
  JsonValue,
  ToolCall,
  ToolDescriptor,
  ToolsChangeEvent,
  WebMCPIssue,
} from '../core/types';
import { createExtensionIssue } from '../extension/issues';
import { createRemoteWebMCP } from '../rpc/remote';
import type { Channel, RemoteWebMCPConsumer } from '../rpc/types';
import { deferCall, settled } from './call';
import { SessionState } from './state';
import { prepareTab, toIssue } from './tab';
import type { PrepareTabOptions, TabSession } from './types';

/** A way to reach the page of a tab. */
export type Transport = {
  /**
   * Puts the library into the page that the tab shows and opens a channel to it. Calls `onGone` when that page or the
   * channel is gone, before the channel reports it. Rejects when the page cannot be reached.
   */
  connect(tabId: number, wake: boolean, onGone: () => void): Promise<{ channel: Channel; close(): void }>;
  /** The session is over. */
  dispose(): void;
};

/** One connection to one page. */
type Connection = { prefix: string; remote: RemoteWebMCPConsumer; closed: boolean; close(): void };

/** Ids repeat from page to page, so the session marks each with its connection. */
const withPrefix =
  (prefix: string) =>
  (tool: ToolDescriptor): ToolDescriptor => ({ ...tool, id: prefix + tool.id });

/** Creates the session. `createTransport` gets a function that ends it for good. */
export function followTab(
  tabId: number,
  { wake: wakeTab = false }: PrepareTabOptions,
  createTransport: (end: (issue: WebMCPIssue) => void) => Transport,
): TabSession {
  const state = new SessionState();
  let currentTab = tabId;
  let connection: Connection | undefined;
  let attempt = 0;
  let opening = false;
  /** The issue that ended the session: the tab is closed, or `destroy()`. */
  let ended: WebMCPIssue | undefined;
  /** While there is no page: resolves when the next attempt to connect is over, whatever its outcome. */
  let outcome: { promise: Promise<void>; resolve(): void } | undefined;
  const nextOutcome = (): Promise<void> => {
    if (!outcome) {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => {
        resolve = r;
      });
      outcome = { promise, resolve };
    }
    return outcome.promise;
  };
  const resolveOutcome = (): void => {
    outcome?.resolve();
    outcome = undefined;
  };

  const connect = async (wake: boolean, prefix: string): Promise<Connection> => {
    const next: Connection = { prefix, closed: false, remote: undefined as never, close: () => undefined };
    const { channel, close } = await transport.connect(currentTab, wake, () => {
      next.closed = true;
      if (connection === next) lostPage();
    });
    next.remote = createRemoteWebMCP(channel);
    next.close = () => {
      next.closed = true;
      next.remote.destroy();
      close();
    };
    await next.remote.ready;
    return next;
  };

  const open = async (wake = false): Promise<void> => {
    if (ended) return;
    const mine = ++attempt;
    opening = true;
    let next: Connection | undefined;
    let issue: WebMCPIssue | undefined;
    try {
      next = await connect(wake, `${mine}/`);
      if (next.closed) issue = next.remote.support.supported ? undefined : next.remote.support.issue;
    } catch (error) {
      issue = toIssue(error);
    }
    if (mine === attempt && (!next || next.closed)) {
      // The page went away while we were connecting to it. The next one is on its way, so this is not a problem yet.
      const tab = await chrome.tabs.get(currentTab).catch(() => undefined);
      if (mine === attempt && tab?.status === 'loading') {
        opening = false;
        return;
      }
    }
    if (mine !== attempt) {
      next?.close();
      return;
    }
    opening = false;
    if (next && !next.closed) use(next);
    else fail(issue ?? createExtensionIssue('page-changed'));
    state.markReady();
    resolveOutcome();
  };

  const use = (next: Connection): void => {
    const { remote, prefix } = next;
    const mark = withPrefix(prefix);
    connection = next;
    state.setPage(remote.support, remote.issues);
    state.setTools(remote.tools.map(mark));
    remote.onToolsChange(({ tools }: ToolsChangeEvent) => {
      if (connection !== next) return;
      state.issues = remote.issues;
      state.setTools(tools.map(mark));
    });
    remote.onIssue((issue) => {
      if (connection !== next) return;
      state.support = remote.support;
      state.issues = remote.issues;
      state.emitIssue(issue);
    });
    remote.onActivity((event) => {
      if (connection === next) state.emitActivity(event);
    });
  };

  const fail = (issue: WebMCPIssue): void => {
    state.setPage({ supported: false, issue }, [issue]);
    state.setTools([]);
    state.emitIssue(issue);
  };

  /** The page is gone. Usually another one is loading, and `onUpdated` says when it is there. */
  const lostPage = (): void => {
    connection = undefined;
    state.issues = [];
    state.setTools([]);
    // The next page may be there already, e.g. when it came from the back/forward cache.
    chrome.tabs.get(currentTab).then(
      (tab) => {
        if (!connection && !opening && tab.status === 'complete' && !tab.frozen && !tab.discarded) void open();
      },
      () => undefined,
    );
  };

  const onUpdated = (id: number, change: { status?: string; frozen?: boolean }): void => {
    // `complete` also follows `history.pushState`, which keeps the page and its Port: leave a live connection alone.
    if (id === currentTab && !connection && (change.status === 'complete' || change.frozen === false)) void open();
  };
  const onReplaced = (added: number, removed: number): void => {
    if (removed === currentTab) currentTab = added;
  };
  const onRemoved = (id: number): void => {
    if (id !== currentTab) return;
    endWith(createExtensionIssue('tab-closed'));
  };
  const endWith = (issue: WebMCPIssue): void => {
    if (ended) return;
    stop(issue);
    fail(issue);
  };
  const stop = (issue: WebMCPIssue): void => {
    ended = issue;
    attempt++;
    chrome.tabs.onUpdated.removeListener(onUpdated);
    chrome.tabs.onReplaced.removeListener(onReplaced);
    chrome.tabs.onRemoved.removeListener(onRemoved);
    const last = connection;
    connection = undefined;
    last?.close();
    transport.dispose();
    state.markReady();
    resolveOutcome();
  };
  const transport = createTransport(endWith);
  chrome.tabs.onUpdated.addListener(onUpdated);
  chrome.tabs.onReplaced.addListener(onReplaced);
  chrome.tabs.onRemoved.addListener(onRemoved);
  void open(wakeTab);

  const start = <T>(idOrName: string, input: JsonObject | JsonValue[] | undefined, timeoutMs: number): ToolCall<T> => {
    if (ended) return settled<T>(issueResult(ended));
    if (!connection) {
      return settled<T>(
        issueResult(state.support.supported ? createExtensionIssue('page-changed') : state.support.issue),
      );
    }
    const { prefix, remote } = connection;
    // Tool names cannot contain ':', ids always do.
    if (!idOrName.includes(':')) return remote.execute<T>(idOrName, input, { timeoutMs });
    if (idOrName.startsWith(prefix)) return remote.execute<T>(idOrName.slice(prefix.length), input, { timeoutMs });
    return settled<T>(errorResult('not-found', { message: `The tool "${idOrName}" belongs to a page that is gone.` }));
  };

  return state.session({
    tabId: () => currentTab,
    execute: <T>(
      idOrName: string,
      input?: JsonObject | JsonValue[],
      executeOptions: ExecuteOptions = {},
    ): ToolCall<T> => {
      let problem: WebMCPIssue | undefined;
      let ready = Promise.resolve();
      if (connection) {
        // A frozen page would keep the call in its queue and run the tool whenever the user opens the tab.
        ready = prepareTab(currentTab, { load: false, wake: wakeTab }).catch((error) => {
          problem = toIssue(error);
        });
      } else if (!ended) {
        ready = nextOutcome();
        // The last attempt failed, or the page went away for good (unloaded, frozen): try again now.
        if (!opening) void open(wakeTab);
      }
      return deferCall<T>(
        ready,
        (timeoutMs) => (problem ? settled<T>(issueResult(problem)) : start<T>(idOrName, input, timeoutMs)),
        executeOptions,
      );
    },
    destroy() {
      if (ended) return;
      stop({ ...errorResult('cancelled', { message: 'The session was destroyed.' }).error });
      state.clearListeners();
      state.tools = [];
    },
  });
}
