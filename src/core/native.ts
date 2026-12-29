/**
 * The browser API behind the consumer. The rest of the core only knows this interface, not which API is in use.
 */
import type { WebMCP } from 'webmcp-types';
import { getModelContext } from './compat';
import { getToolSource, toolSourceApi } from './tool-source';
import type { ActivityEvent } from './types';

/** What the consumer needs from the browser. */
export type NativeApi = {
  /** The tools of all frames, also of cross-origin frames in `fromOrigins`. Rejects like `getTools()`. */
  list(): Promise<readonly WebMCP.Tool[]>;
  /** Runs a tool. Resolves to the result as text, or to `null` when a form's submit navigated. */
  run(tool: WebMCP.Tool, input: object | undefined, signal: AbortSignal): Promise<string | null>;
  /** Starts listening. Returns a function that stops it. Only `document.modelContext` reports activity. */
  listen(onChange: () => void, onActivity: (event: ActivityEvent) => void): () => void;
};

/** Chrome 157 and newer: `document.modelContext`. */
function modelContextApi(modelContext: WebMCP.ModelContext, fromOrigins: readonly string[]): NativeApi {
  return {
    list: async () => modelContext.getTools(fromOrigins.length > 0 ? { fromOrigins: [...fromOrigins] } : {}),
    run: async (tool, input, signal) => modelContext.executeTool(tool, input, { signal }),
    listen(onChange, onActivity) {
      const onActivated = (event: Event): void =>
        onActivity({ type: 'activated', toolName: String((event as ToolActivatedEvent).toolName) });
      const onCancelled = (event: Event): void =>
        onActivity({ type: 'cancelled', toolName: String((event as ToolCancelEvent).toolName) });
      // addEventListener only: assigning `ontoolchange` would replace the page's or another consumer's handler.
      modelContext.addEventListener('toolchange', onChange);
      modelContext.addEventListener('toolactivated', onActivated);
      modelContext.addEventListener('toolcancel', onCancelled);
      return () => {
        modelContext.removeEventListener('toolchange', onChange);
        modelContext.removeEventListener('toolactivated', onActivated);
        modelContext.removeEventListener('toolcancel', onCancelled);
      };
    },
  };
}

/**
 * The API of this document, if any. With both, `document.modelContext` wins: it also lists the tools of the new API,
 * and only it sees frames in shadow roots, forms that navigate and activity (P49).
 */
export function createNativeApi(scope: 'all' | 'local', fromOrigins: readonly string[]): NativeApi | undefined {
  const modelContext = getModelContext();
  if (modelContext) return modelContextApi(modelContext, fromOrigins);
  const ToolSource = getToolSource();
  return ToolSource && toolSourceApi(ToolSource, scope, fromOrigins);
}
