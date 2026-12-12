/** What the extension side and the page side of `/tabs` agree on. Shared with the content script build. */
import type { Support, ToolDescriptor } from '../core/types';
import type { Channel } from '../rpc/types';

/** Name of the Ports that the page side serves. */
export const PORT_NAME = 'webmcp-consumer';

/** `Symbol.for()` key that says a script in this world already serves Ports. */
export const SERVING_KEY_NAME = 'webmcp-consumer.serving';

/** Sent by the ready-made content script with `chrome.runtime.sendMessage`. */
export type TabToolsMessage = {
  ns: 'webmcp-consumer';
  type: 'tab-tools';
  support: Support;
  tools: ToolDescriptor[];
};

/** Whether a runtime message is a {@link TabToolsMessage}. */
export function isTabToolsMessage(msg: unknown): msg is TabToolsMessage {
  if (typeof msg !== 'object' || msg === null) return false;
  const { ns, type, support, tools } = msg as Partial<Record<keyof TabToolsMessage, unknown>>;
  return ns === 'webmcp-consumer' && type === 'tab-tools' && typeof support === 'object' && Array.isArray(tools);
}

/** The `/rpc` channel over a `chrome.runtime.Port`. */
export function portChannel(port: chrome.runtime.Port): Channel {
  return {
    send: (msg) => port.postMessage(msg),
    onMessage(cb) {
      const listener = (msg: unknown): void => cb(msg);
      port.onMessage.addListener(listener);
      return () => port.onMessage.removeListener(listener);
    },
    onClose(cb) {
      const listener = (): void => {
        // Reading lastError keeps Chrome from logging it, e.g. when the page enters the back/forward cache.
        void chrome.runtime.lastError;
        cb();
      };
      port.onDisconnect.addListener(listener);
      return () => port.onDisconnect.removeListener(listener);
    },
  };
}
