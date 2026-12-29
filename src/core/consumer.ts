/**
 * The consumer in the page: the shared API plus the escape hatch to native `Tool` objects.
 */
import type { ConsumerBase } from './types';

/**
 * A native `Tool` of the browser, as {@link WebMCPConsumer.getNativeTool} returns it. It has the shape of
 * `WebMCP.Tool` from `webmcp-types`, and each is assignable to the other. Chrome 157 omits absent fields instead of
 * setting them to `null`.
 *
 * @example
 * ```ts
 * // `document.modelContext` is typed by `webmcp-types`, if your project loads it.
 * const native: NativeTool | undefined = webmcp.getNativeTool(id);
 * if (native?.execute) await native.execute({ query: 'shoes' });
 * else if (native) await document.modelContext?.executeTool(native, { query: 'shoes' });
 * ```
 */
export type NativeTool = {
  readonly name: string;
  /** `''` when the page gave none. */
  readonly title: string;
  readonly description: string;
  readonly inputSchema: object | null;
  readonly outputSchema: object | null;
  /** Window of the document that registered the tool. Since Chrome 160. */
  readonly source: WindowProxy | null;
  /** The same before Chrome 160. */
  readonly window?: Window;
  readonly origin: string;
  readonly annotations: {
    readOnlyHint?: boolean;
    untrustedContentHint?: boolean;
    consequentialHint?: boolean;
    debugging?: boolean;
  } | null;
  /** Runs the tool. Only with the new API of Chrome 162+ (`ToolSource`). */
  execute?(input?: object, options?: { signal?: AbortSignal }): Promise<unknown>;
};

/**
 * The consumer instance returned by {@link createWebMCP}. One shared instance per frame.
 *
 * @example
 * ```ts
 * const webmcp = createWebMCP();
 * await webmcp.ready;
 * const result = await webmcp.execute('search', { query: 'shoes' }).result;
 * ```
 */
export interface WebMCPConsumer extends ConsumerBase {
  /** Escape hatch: the newest native `Tool` object for a current id. It never leaves the page. */
  getNativeTool(id: string): NativeTool | undefined;
}
