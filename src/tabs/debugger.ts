/**
 * Debugger session: the library in an isolated world that the DevTools protocol creates, and `/rpc` over
 * `Runtime.evaluate` and a binding. It uses only the stable `Runtime` and `Page` domains, not the experimental
 * `WebMCP` one: through `chrome.debugger` that one loses `null` properties of the input, and it misses iframe tools
 * registered before it was enabled (spike S21).
 */
import type { WebMCPIssue } from '../core/types';
import { createExtensionIssue } from '../extension/issues';
import { createRpcIssue } from '../rpc/issues';
import { message } from '../rpc/protocol';
import type { RpcMessage } from '../rpc/types';
import { followTab, type Transport } from './follow';
import { consumerOptions, LIBRARY_FILE, loadTab, missingPermission, prepareTab, TabProblem } from './tab';
import type { DebugTabOptions, TabSession } from './types';

const PROTOCOL_VERSION = '1.3';

/** Names of our two globals in the isolated world: page → extension, and extension → page. */
const SEND = 'webmcpConsumerSend';
const RECEIVE = 'webmcpConsumerReceive';

type Params = Record<string, unknown>;
type Evaluated = { result?: { value?: unknown }; exceptionDetails?: { text?: string } };
type Listener = (method: string, params: Params) => void;

/** Tabs whose last session is still letting go. A new one waits for it, or Chrome would call the tab busy. */
const releases = new Map<number, Promise<void>>();

/** Reads the library from the extension, to evaluate it in the page. */
async function readLibrary(file: string): Promise<string> {
  const response = await fetch(chrome.runtime.getURL(file)).catch(() => undefined);
  if (response?.ok) return response.text();
  const message = `The extension has no file "${file}".`;
  throw new TabProblem(createExtensionIssue('library-file-missing', { message }));
}

/**
 * Connects to a tab with `chrome.debugger`. Returns the same {@link TabSession} as {@link connectTab}, with the same
 * tools, results and issues.
 *
 * Pick it when the other approaches cannot do the job:
 * - tools that need a visible page: timers and animation frames run at full speed in an inactive tab (`keepAwake`);
 * - frozen tabs that must not be activated: a session wakes them up in the background;
 * - an extension that has the `debugger` permission anyway. It needs no `scripting` and no host permission.
 *
 * The price, so do not start with it:
 * - the `debugger` permission cannot be optional and shows strong warnings at install ("read and change all your data
 *   on all websites");
 * - a bar says that your extension started debugging the browser, for as long as a session is open. The user can close
 *   it, which ends the session with `channel-closed`;
 * - a tab takes one such session (`debugger-busy`).
 *
 * Always `destroy()` the session when you are done, so that the bar goes away.
 *
 * @example
 * ```ts
 * import { debugTab } from 'webmcp-consumer/tabs';
 *
 * const session = debugTab(tabId);
 * try {
 *   const result = await session.execute('render_chart').result;
 *   if (result.status === 'error') console.warn(result.error.hint);
 * } finally {
 *   session.destroy();
 * }
 * ```
 */
export function debugTab(tabId: number, options: DebugTabOptions = {}): TabSession {
  return followTab(tabId, {}, (end) => createDebuggerTransport(options, end));
}

function createDebuggerTransport(options: DebugTabOptions, end: (issue: WebMCPIssue) => void): Transport {
  /** The tab we are attached to, and the attempt to attach. Pages come and go, the debugger stays. */
  let tabId: number | undefined;
  let attached: Promise<void> | undefined;
  let disposed = false;
  /** Ends the connection to the current page. */
  let gone: (() => void) | undefined;
  const listeners = new Set<Listener>();

  const send = async <R>(method: string, params: Params = {}): Promise<R> =>
    (await chrome.debugger.sendCommand({ tabId: tabId as number }, method, params)) as R;

  const onEvent = (source: { tabId?: number | undefined }, method: string, params?: object): void => {
    if (source.tabId === tabId) for (const listener of [...listeners]) listener(method, (params ?? {}) as Params);
  };
  const onDetach = (source: { tabId?: number | undefined }, reason: string): void => {
    if (source.tabId !== tabId) return;
    const lost = attached;
    attached = undefined;
    if (!lost) return;
    // Chrome also says this when the tab goes to a page that it protects, or unloads. `followTab()` takes it from here.
    if (reason === 'target_closed') {
      gone?.();
      return;
    }
    end({
      ...createRpcIssue('channel-closed', `Chrome ended the debugging session (${reason}).`),
      hint:
        'Usually the user closed the bar that says your extension is debugging the browser. Ask them before you ' +
        'connect again. A tool that was running may have finished.',
    });
  };
  const detach = (id: number): Promise<void> => chrome.debugger.detach({ tabId: id }).catch(() => undefined);
  const attach = (id: number): Promise<void> => {
    if (attached && tabId === id) return attached;
    tabId = id;
    const attempt = (async () => {
      await releases.get(id);
      if (disposed) throw new Error('The session was destroyed.');
      await chrome.debugger.attach({ tabId: id }, PROTOCOL_VERSION);
      try {
        await send('Page.enable');
        if (options.keepAwake !== false) await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      } catch (error) {
        await detach(id);
        throw error;
      }
    })();
    attached = attempt;
    attempt.catch(() => {
      if (attached === attempt) attached = undefined;
    });
    return attempt;
  };

  /** Waits until the page's HTML is read: an earlier script can hide WebMCP on pages with an origin-trial token. */
  const domReady = async (): Promise<void> => {
    let listener!: Listener;
    const parsed = new Promise<void>((resolve) => {
      listener = (method) => {
        if (method === 'Page.domContentEventFired') resolve();
      };
    });
    listeners.add(listener);
    try {
      const { result } = await send<Evaluated>('Runtime.evaluate', { expression: 'document.readyState' });
      if (result?.value === 'loading') await parsed;
    } finally {
      listeners.delete(listener);
    }
  };

  if (chrome.debugger !== undefined) {
    chrome.debugger.onEvent.addListener(onEvent);
    chrome.debugger.onDetach.addListener(onDetach);
  }

  return {
    async connect(id, _wake, onGone) {
      if (chrome.debugger === undefined) throw missingPermission('debugger');
      // A frozen tab answers nothing, unless `keepAwake` wakes it up below.
      if (options.keepAwake === false) await prepareTab(id, { load: options.load });
      else await loadTab(id, options.load);
      const library = await readLibrary(options.libraryFile ?? LIBRARY_FILE);
      await attach(id);
      await domReady();

      // A new world each time: an earlier session, or the back/forward cache, may have left one in this page.
      const worldName = `webmcp-consumer ${crypto.randomUUID()}`;
      const { frameTree } = await send<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree');
      const { executionContextId: contextId } = await send<{ executionContextId: number }>('Page.createIsolatedWorld', {
        frameId: frameTree.frame.id,
        worldName,
      });
      let onMessage: ((msg: unknown) => void) | undefined;
      let onClose: (() => void) | undefined;
      const running = new Set<number>();
      const listener: Listener = (method, params) => {
        if (method === 'Runtime.bindingCalled' && params.name === SEND && params.executionContextId === contextId) {
          const msg = JSON.parse(String(params.payload)) as RpcMessage;
          if (msg.type === 'result' || msg.type === 'result-failed') running.delete(msg.callId);
          onMessage?.(msg);
        } else if (method === 'Page.frameNavigated' && !(params.frame as { parentId?: string }).parentId) {
          gone?.();
        }
      };
      const close = (): void => {
        listeners.delete(listener);
        if (gone === pageGone) gone = undefined;
      };
      const pageGone = (): void => {
        close();
        onGone();
        // Chrome drops what the page sends while it unloads, so its own `navigated` results never arrive.
        for (const callId of running) {
          onMessage?.(message({ type: 'result', callId, result: { status: 'navigated' } }));
        }
        onClose?.();
      };
      const evaluate = async (expression: string): Promise<void> => {
        const { exceptionDetails } = await send<Evaluated>('Runtime.evaluate', { expression, contextId });
        if (exceptionDetails) throw new Error(exceptionDetails.text ?? 'The library did not start.');
      };
      listeners.add(listener);
      gone = pageGone;
      try {
        await send('Runtime.addBinding', { name: SEND, executionContextName: worldName });
        await evaluate(library);
        // JSON text in both directions: `sendCommand` drops object properties that are `null`.
        await evaluate(`WebMCPConsumer.exposeWebMCP(
          WebMCPConsumer.createWebMCP(${JSON.stringify(consumerOptions(options))}),
          {
            send: (msg) => ${SEND}(JSON.stringify(msg)),
            onMessage(cb) {
              globalThis.${RECEIVE} = cb;
              return () => {};
            },
          },
        );`);
      } catch (error) {
        close();
        throw error;
      }
      return {
        channel: {
          // Fails when the page is gone, and `Page.frameNavigated` says so.
          send(msg) {
            const ours = msg as RpcMessage;
            if (ours.type === 'execute') running.add(ours.callId);
            void evaluate(`${RECEIVE}(${JSON.stringify(msg)})`).catch(() => undefined);
          },
          onMessage(cb) {
            onMessage = cb;
            return () => {
              onMessage = undefined;
            };
          },
          onClose(cb) {
            onClose = cb;
            return () => {
              onClose = undefined;
            };
          },
        },
        close,
      };
    },
    dispose() {
      disposed = true;
      if (chrome.debugger === undefined) return;
      chrome.debugger.onEvent.removeListener(onEvent);
      chrome.debugger.onDetach.removeListener(onDetach);
      if (!attached || tabId === undefined) return;
      const id = tabId;
      // Destroyed while attaching: detach as soon as Chrome is done. If it refused us, the session is not ours.
      const release = attached
        .then(
          () => detach(id),
          () => undefined,
        )
        .then(() => {
          if (releases.get(id) === release) releases.delete(id);
        });
      releases.set(id, release);
      attached = undefined;
    },
  };
}
