// Globals that the e2e pages (pages/tools.js) define, for code inside page.evaluate().
export {};

type SpikeLogEntry = { t: number; event: string; data?: unknown };

declare global {
  interface Window {
    spike: {
      ready: boolean;
      log: SpikeLogEntry[];
      record(event: string, data?: unknown): void;
      register(def: WebMCP.ModelContextTool, options?: WebMCP.ModelContextRegisterToolOptions): Promise<void>;
      unregister(name: string): void;
      describe(tool: WebMCP.Tool): Record<string, unknown> & { frame: string; source: string; window: string };
    };
    otherOrigin?: string;
    hasWaitForToolsUntil?: boolean;
    otReady?: boolean;
    /** The library's IIFE global, after `injectLibrary()`. */
    WebMCPConsumer: typeof import('../src/index');
    /** The instance a test created in the page. */
    webmcp: import('../src/index').WebMCPConsumer;
  }
}
