/**
 * Ready-made content script (its own build, `dist/webmcp-consumer.content.js`): runs the library in the page, serves
 * `connectTab()`, and reports the tool list to `onTabTools()`. For `content_scripts` in the manifest and for
 * `enableSite()`. Injecting it again changes nothing.
 */
import { createWebMCP } from '../core/create';
import { INSTANCE_KEY_NAME } from '../core/marker';
import type { WebMCPConsumer } from '../core/types';
import { exposeWebMCP } from '../rpc/expose';
import { PORT_NAME, portChannel, SERVING_KEY_NAME, type TabToolsMessage } from './protocol';

const REPORTING_KEY = Symbol.for('webmcp-consumer.reporting');

const page = globalThis as unknown as Record<symbol, unknown>;

if (!page[REPORTING_KEY]) {
  page[REPORTING_KEY] = true;
  // Another approach may have been here first: use its instance, and serve only once.
  const shared = page[Symbol.for(INSTANCE_KEY_NAME)] as { instance: WebMCPConsumer } | undefined;
  const webmcp = shared ? shared.instance : createWebMCP();
  const serving = Symbol.for(SERVING_KEY_NAME);
  if (!page[serving]) {
    page[serving] = true;
    chrome.runtime.onConnect.addListener((port) => {
      if (port.name === PORT_NAME) exposeWebMCP(webmcp, portChannel(port));
    });
  }
  const report = (): void => {
    const { support, tools } = webmcp;
    const msg: TabToolsMessage = { ns: 'webmcp-consumer', type: 'tab-tools', support, tools };
    try {
      // Rejects when nobody listens, and throws when the extension was reloaded: neither matters here.
      chrome.runtime.sendMessage(msg).catch(() => undefined);
    } catch {}
  };
  void webmcp.ready.then(report);
  webmcp.onToolsChange(report);
}
