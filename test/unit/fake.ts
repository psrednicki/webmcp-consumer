// A controllable fake `document.modelContext` that reproduces the Tool shapes and errors of Chrome 157, 159 and 160
// as recorded by spikes S3, S6, S10, S11 and S13 (docs/05).

import { vi } from 'vitest';
import type { WebMCP } from 'webmcp-types';

export type Shape = 157 | 159 | 160;

export type FakeToolDef = {
  name: string;
  title?: string;
  description: string;
  inputSchema?: object;
  outputSchema?: object;
  annotations?: WebMCP.ToolAnnotations;
  execute?: (input: unknown, options: { signal: AbortSignal }) => unknown;
};

type Registration = FakeToolDef & { regId: number; frame: object; origin: string };

/** Returned by a tool's `execute` to make `executeTool` resolve with `null` (declarative submit that navigated). */
export const RESOLVE_NULL: unique symbol = Symbol('resolve-null');

const fillAnnotations = (a: WebMCP.ToolAnnotations): Required<WebMCP.ToolAnnotations> => ({
  readOnlyHint: a.readOnlyHint ?? false,
  untrustedContentHint: a.untrustedContentHint ?? false,
  consequentialHint: a.consequentialHint ?? false,
  debugging: a.debugging ?? false,
});

/** Chrome 159+: a `Tool` interface object with getters on the prototype. */
class Tool159 {
  #reg: Registration;
  constructor(reg: Registration) {
    this.#reg = reg;
  }
  get name() {
    return this.#reg.name;
  }
  get title() {
    return this.#reg.title ?? '';
  }
  get description() {
    return this.#reg.description;
  }
  get origin() {
    return this.#reg.origin;
  }
  get inputSchema() {
    return this.#reg.inputSchema ? structuredClone(this.#reg.inputSchema) : null;
  }
  get outputSchema() {
    return this.#reg.outputSchema ? structuredClone(this.#reg.outputSchema) : null;
  }
  get annotations() {
    return this.#reg.annotations ? fillAnnotations(this.#reg.annotations) : null;
  }
  get window() {
    return this.#reg.frame;
  }
}

/** Chrome 160: as 159, with `source` instead of `window`. */
class Tool160 extends Tool159 {
  #frame: object;
  constructor(reg: Registration) {
    super(reg);
    this.#frame = reg.frame;
  }
  override get window(): never {
    return undefined as never;
  }
  get source() {
    return this.#frame;
  }
}

export class FakeModelContext extends EventTarget {
  regs: Registration[] = [];
  getToolsCalls = 0;
  executeCalls = 0;
  getToolsError: unknown;
  private nextReg = 1;
  private readonly regOf = new WeakMap<object, number>();

  constructor(public shape: Shape = 160) {
    super();
  }

  register(def: FakeToolDef, options: { frame?: object; origin?: string; silent?: boolean } = {}): void {
    const frame = options.frame ?? window;
    this.regs = this.regs.filter((r) => !(r.name === def.name && r.frame === frame));
    this.regs.push({ ...def, regId: this.nextReg++, frame, origin: options.origin ?? location.origin });
    if (!options.silent) this.dispatchEvent(new Event('toolchange'));
  }

  unregister(name: string, options: { frame?: object; silent?: boolean } = {}): void {
    const frame = options.frame ?? window;
    this.regs = this.regs.filter((r) => !(r.name === name && r.frame === frame));
    if (!options.silent) this.dispatchEvent(new Event('toolchange'));
  }

  activate(type: 'toolactivated' | 'toolcancel', toolName: string): void {
    this.dispatchEvent(Object.assign(new Event(type), { toolName }));
  }

  private toTool(reg: Registration): WebMCP.Tool {
    let tool: object;
    if (this.shape === 157) {
      // Plain object with own enumerable keys; absent fields are missing; `window` makes JSON.stringify throw.
      const plain: Record<string, unknown> = {
        description: reg.description,
        name: reg.name,
        origin: reg.origin,
        title: reg.title ?? '',
        window: reg.frame,
      };
      if (reg.inputSchema) plain.inputSchema = structuredClone(reg.inputSchema);
      if (reg.outputSchema) plain.outputSchema = structuredClone(reg.outputSchema);
      if (reg.annotations) plain.annotations = fillAnnotations(reg.annotations);
      tool = plain;
    } else {
      tool = this.shape === 159 ? new Tool159(reg) : new Tool160(reg);
    }
    this.regOf.set(tool, reg.regId);
    return tool as WebMCP.Tool;
  }

  async getTools(_options: WebMCP.ModelContextGetToolOptions = {}): Promise<WebMCP.Tool[]> {
    this.getToolsCalls++;
    if (this.getToolsError !== undefined) throw this.getToolsError;
    return [...this.regs].sort((a, b) => a.name.localeCompare(b.name)).map((reg) => this.toTool(reg));
  }

  async executeTool(
    tool: WebMCP.Tool,
    input?: unknown,
    options: WebMCP.ModelContextExecuteToolOptions = {},
  ): Promise<string | null> {
    this.executeCalls++;
    const regId = this.regOf.get(tool as object);
    if (regId === undefined) throw new TypeError("parameter 1 is not of type 'Tool'.");
    if (input !== undefined && (typeof input !== 'object' || input === null)) {
      throw new TypeError("Failed to execute 'executeTool': parameter 2 is not of type 'object'.");
    }
    let reg = this.regs.find((r) => r.regId === regId);
    if (!reg && this.shape === 157) {
      // Chrome 157 runs the new registration of the same name (spike S10).
      const name = tool.name;
      reg = this.regs.find((r) => r.name === name);
    }
    if (!reg) {
      throw this.shape === 157
        ? new DOMException('The operation failed for an unknown transient reason.', 'UnknownError')
        : new DOMException('The requested tool was not found or is not accessible.', 'NotFoundError');
    }
    const { signal } = options;
    if (signal?.aborted) throw signal.reason;
    const target = reg;
    return new Promise((resolve, reject) => {
      // The page's tool sees a generic AbortError, not the caller's reason (spike S13).
      const page = new AbortController();
      signal?.addEventListener(
        'abort',
        () => {
          page.abort(new DOMException('signal is aborted without reason', 'AbortError'));
          reject(signal.reason);
        },
        { once: true },
      );
      const pageSignal = page.signal;
      Promise.resolve()
        .then(() => target.execute?.(input ?? {}, { signal: pageSignal }))
        .then(
          (value) => {
            if (value === RESOLVE_NULL) resolve(null);
            else resolve(typeof value === 'string' ? value : (JSON.stringify(value) ?? 'undefined'));
          },
          (error) => {
            // A DOMException thrown by the fake tool stands for a browser-side rejection (e.g. AbortError).
            if (error instanceof DOMException) reject(error);
            else if (this.shape === 157)
              reject(new DOMException('Tool was executed but the invocation failed.', 'UnknownError'));
            else reject(new DOMException('Tool execution failed.', 'OperationError'));
          },
        );
    });
  }
}

const INSTANCE_KEY = Symbol.for('webmcp-consumer.instance');

/** Installs a fake on `document.modelContext` in a secure context. */
export function installFake(shape: Shape = 160): FakeModelContext {
  const fake = new FakeModelContext(shape);
  Object.defineProperty(document, 'modelContext', { value: fake, configurable: true });
  vi.stubGlobal('isSecureContext', true);
  return fake;
}

/** Removes the fake, the shared instance marker and global stubs. */
export function uninstallFake(): void {
  vi.unstubAllGlobals();
  const shared = (globalThis as Record<symbol, { instance?: { destroy(): void } } | undefined>)[INSTANCE_KEY];
  shared?.instance?.destroy();
  delete (globalThis as Record<symbol, unknown>)[INSTANCE_KEY];
  Reflect.deleteProperty(document, 'modelContext');
}

/** Lets debounce windows, timers and promise chains run (with fake timers). */
export async function flush(ms = 150): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}
