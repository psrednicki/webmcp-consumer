/** Live session: the library in the page, and `/rpc` over a `chrome.runtime.Port`. */
import { INSTANCE_KEY_NAME } from '../core/marker';
import type { WebMCPConsumer } from '../core/types';
import type { Channel, RemoteWebMCPConsumer } from '../rpc/types';
import { followTab } from './follow';
import { PORT_NAME, portChannel, SERVING_KEY_NAME } from './protocol';
import { consumerOptions, inject, loadTab, runIn } from './tab';
import type { ConnectTabOptions, InjectOptions, TabSession } from './types';

type PageOptions = Pick<InjectOptions, 'scope' | 'fromOrigins'>;
type ServeArgs = { marker: string; serving: string; portName: string; options: PageOptions };

/** Runs in the page, after the library: serves it on every Port of ours. Self-contained, and must not throw. */
function serveInPage(json: string): string {
  const args = JSON.parse(json) as ServeArgs;
  const page = globalThis as unknown as {
    WebMCPConsumer: {
      createWebMCP(options: PageOptions): WebMCPConsumer;
      exposeWebMCP(webmcp: RemoteWebMCPConsumer, channel: Channel): () => void;
    };
    [key: symbol]: unknown;
  };
  // The world keeps its globals between injections: serve only once.
  const serving = Symbol.for(args.serving);
  if (page[serving]) return 'null';
  page[serving] = true;
  const shared = page[Symbol.for(args.marker)] as
    | { instance: WebMCPConsumer; options: Record<string, unknown> }
    | undefined;
  const same =
    shared &&
    Object.entries(args.options).every(
      ([name, value]) => JSON.stringify(shared.options[name]) === JSON.stringify(value),
    );
  const webmcp = same ? shared.instance : page.WebMCPConsumer.createWebMCP(args.options);
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== args.portName) return;
    page.WebMCPConsumer.exposeWebMCP(webmcp, {
      send: (msg) => port.postMessage(msg),
      onMessage(cb) {
        const listener = (msg: unknown): void => cb(msg);
        port.onMessage.addListener(listener);
        return () => port.onMessage.removeListener(listener);
      },
      onClose(cb) {
        const listener = (): void => {
          void chrome.runtime.lastError;
          cb();
        };
        port.onDisconnect.addListener(listener);
        return () => port.onDisconnect.removeListener(listener);
      },
    });
  });
  return 'null';
}

/**
 * Connects to a tab, active or not, and stays connected to whatever page it shows. Injects the library, then keeps a
 * `chrome.runtime.Port` open, so the list updates by itself. After a reload, a navigation or a return from the
 * back/forward cache it connects again and calls `onPageChange`. Never throws or rejects: see `support`.
 *
 * Pick it for a UI that stays open, such as a side panel, or for a long agent run in one tab. Call it from a page of
 * your extension that stays open: an idle service worker stops after 30 seconds and closes its Ports. There, use
 * {@link listTabTools} and {@link executeTabTool}.
 *
 * Needs the same as {@link listTabTools}. With `inject: false` it needs neither `scripting` nor access to the page,
 * only the ready-made content script (`webmcp-consumer.content.js`) on it.
 *
 * A call made while the page loads waits for the next page. Call `destroy()` when you no longer need the session.
 *
 * @example
 * ```ts
 * import { connectTab } from 'webmcp-consumer/tabs';
 *
 * const session = connectTab(tabId);
 * await session.ready;
 * render(session.tools);
 * session.onToolsChange(({ tools }) => render(tools));
 * session.onPageChange(() => {
 *   if (!session.support.supported) showHint(session.support.issue.hint);
 * });
 * ```
 */
export function connectTab(tabId: number, options: ConnectTabOptions = {}): TabSession {
  return followTab(tabId, options, () => ({
    async connect(id, wake, onGone) {
      let documentId: string | undefined;
      if (options.inject === false) {
        await loadTab(id, options.load);
      } else {
        const target = await inject({ tabId: id }, { ...options, wake });
        documentId = target.documentId;
        await runIn<ServeArgs, null>(target, serveInPage, {
          marker: INSTANCE_KEY_NAME,
          serving: SERVING_KEY_NAME,
          portName: PORT_NAME,
          options: consumerOptions(options),
        });
      }
      const port = chrome.tabs.connect(id, {
        name: PORT_NAME,
        ...(documentId === undefined ? { frameId: 0 } : { documentId }),
      });
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        onGone();
      });
      return { channel: portChannel(port), close: () => port.disconnect() };
    },
    dispose: () => undefined,
  }));
}
