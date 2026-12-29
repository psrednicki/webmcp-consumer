/**
 * The adapter for the new WebMCP API (`ToolSource`, `Tool.execute()`), used when `document.modelContext` is missing.
 *
 * A `ToolSource` lists the tools of one window, starts empty and fires `change` when it has some. One without tools
 * never fires, so "no tools" and "not yet" look the same (spike S15).
 */
import type { WebMCP } from 'webmcp-types';
import type { NativeApi } from './native';

/** `webmcp-types` does not have the new API yet. */
type ToolSource = EventTarget & { readonly tools: readonly WebMCP.Tool[] };
type ToolSourceConstructor = new (
  source: Window,
  options?: { fromOrigins?: string[]; signal?: AbortSignal },
) => ToolSource;
type ExecutableTool = { execute(input?: object, options?: { signal?: AbortSignal }): Promise<unknown> };

type Entry = {
  source: ToolSource;
  controller: AbortController;
  /** Resolves when the source has its first tools, or most likely has none. */
  filled: Promise<void>;
};

/**
 * How long to wait for the first tools: this many timers of this many milliseconds, one after the other. After a
 * blocked main thread, one long timer fires before the waiting `change` event; a chain does not. No more than 4:
 * Chrome holds back longer chains in hidden pages for up to a minute.
 */
const FILL_STEPS = 4;
const FILL_STEP_MS = 25;

/** Frames inside other documents appear without any event, so look for them this often. */
const SCAN_MS = 1000;

/** The constructor of the new API, if the browser has all we need of it. */
export function getToolSource(): ToolSourceConstructor | undefined {
  const { ToolSource, Tool } = globalThis as unknown as {
    ToolSource?: ToolSourceConstructor;
    Tool?: { prototype?: object };
  };
  return typeof ToolSource === 'function' && 'execute' in (Tool?.prototype ?? {}) ? ToolSource : undefined;
}

/** This window and every frame below it. Frames in shadow roots are not reachable this way. */
function frameTree(root: Window, found: Window[] = []): Window[] {
  found.push(root);
  for (let i = 0; i < root.length; i++) {
    const child = root[i] as Window | undefined;
    if (child) frameTree(child, found);
  }
  return found;
}

const byName = (a: WebMCP.Tool, b: WebMCP.Tool): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export function toolSourceApi(
  Source: ToolSourceConstructor,
  scope: 'all' | 'local',
  fromOrigins: readonly string[],
): NativeApi {
  const entries = new Map<Window, Entry>();
  let notify: (() => void) | undefined;
  let scanTimer: ReturnType<typeof setInterval> | undefined;

  const observe = (target: Window): Entry => {
    const controller = new AbortController();
    const { signal } = controller;
    const source = new Source(target, { fromOrigins: [...fromOrigins], signal });
    const filled = new Promise<void>((resolve) => {
      source.addEventListener('change', () => resolve(), { once: true, signal });
      const step = (left: number): void => {
        if (left === 0 || signal.aborted) resolve();
        else setTimeout(step, FILL_STEP_MS, left - 1);
      };
      step(FILL_STEPS);
    });
    source.addEventListener('change', () => notify?.(), { signal });
    return { source, controller, filled };
  };

  /** Starts a source for every new frame and drops those of removed ones. */
  const scan = (): void => {
    const windows = new Set(scope === 'local' ? [window as Window] : frameTree(window));
    for (const [target, { source, controller }] of entries) {
      if (windows.has(target)) continue;
      controller.abort();
      entries.delete(target);
      if (source.tools.length > 0) notify?.();
    }
    for (const target of windows) {
      if (entries.has(target)) continue;
      try {
        entries.set(target, observe(target));
      } catch (error) {
        // The frame was removed meanwhile. Anything else, e.g. a bad `fromOrigins`, is for the caller.
        if ((error as { name?: unknown }).name !== 'InvalidStateError') throw error;
      }
    }
    if (notify && windows.size > 1) scanTimer ??= setInterval(rescan, SCAN_MS);
    else {
      clearInterval(scanTimer);
      scanTimer = undefined;
    }
  };

  const rescan = (): void => {
    try {
      scan();
    } catch {
      // `list()` reports it.
    }
  };

  return {
    async list() {
      scan();
      await Promise.all([...entries.values()].map(({ filled }) => filled));
      return [...entries.values()].flatMap(({ source }) => source.tools).sort(byName);
    },
    async run(tool, input, signal) {
      const value = await (tool as unknown as ExecutableTool).execute(input ?? {}, { signal });
      // The text `executeTool()` gives for the same value, so results do not depend on the API.
      return typeof value === 'string' ? value : (JSON.stringify(value) ?? 'null');
    },
    listen(onChange) {
      notify = onChange;
      // `load` does not bubble, but the capture phase sees the iframes of this document.
      if (scope === 'all') document.addEventListener('load', rescan, true);
      return () => {
        notify = undefined;
        document.removeEventListener('load', rescan, true);
        clearInterval(scanTimer);
        for (const { controller } of entries.values()) controller.abort();
        entries.clear();
      };
    },
  };
}
