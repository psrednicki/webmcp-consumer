// A fake of the new API (`ToolSource`, `Tool.execute()`) as Chrome 162.0.8246.0 behaves in spike S15 (docs/09).

import { vi } from 'vitest';

type Def = {
  name: string;
  description?: string;
  inputSchema?: object | null;
  annotations?: object;
  execute?: (input: unknown, options: { signal: AbortSignal }) => unknown;
};
type Registration = Def & { id: number };

/** Stands for a browsing context. `length` and `[i]` are what the library may read of a cross-origin window. */
export type FakeFrame = { length: number; [index: number]: FakeFrame };

export class FakeBrowser {
  readonly tools: Map<object, Registration[]> = new Map();
  readonly sources: FakeSource[] = [];
  /** Milliseconds until a new source gets its first tools. */
  fillMs = 1;
  private nextId = 1;

  readonly removed: Set<object> = new Set<object>();

  register(def: Def, frame: object = window): void {
    const others = (this.tools.get(frame) ?? []).filter((t) => t.name !== def.name);
    this.tools.set(frame, [...others, { ...def, id: this.nextId++ }]);
    this.changed(frame);
  }

  unregister(name: string, frame: object = window): void {
    this.tools.set(
      frame,
      (this.tools.get(frame) ?? []).filter((t) => t.name !== name),
    );
    this.changed(frame);
  }

  /** The frame's document navigates: its tools go away, the window stays. */
  navigate(frame: object): void {
    this.tools.set(frame, []);
    this.changed(frame);
  }

  isLive(frame: object, id: number): boolean {
    return (this.tools.get(frame) ?? []).some((t) => t.id === id);
  }

  private changed(frame: object): void {
    for (const source of this.sources) if (source.source === frame) source.update();
  }
}

let browser: FakeBrowser;

class FakeTool {
  readonly title = '';
  readonly outputSchema = null;
  readonly origin: string = location.origin;
  #def: Registration;
  #frame: object;
  constructor(def: Registration, frame: object) {
    this.#def = def;
    this.#frame = frame;
  }
  get name(): string {
    return this.#def.name;
  }
  get description(): string {
    return this.#def.description ?? '';
  }
  get inputSchema(): object | null {
    return this.#def.inputSchema ?? null;
  }
  get annotations(): object | null {
    return this.#def.annotations ?? null;
  }
  get source(): object | null {
    return browser.removed.has(this.#frame) ? null : this.#frame;
  }
  async execute(input: unknown = {}, { signal }: { signal?: AbortSignal } = {}): Promise<unknown> {
    if (this.source === null) throw new DOMException('Target frame is not accessible.', 'InvalidStateError');
    if (!browser.isLive(this.#frame, this.#def.id)) throw new DOMException('not found', 'NotFoundError');
    const page = new AbortController();
    return new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => {
        page.abort();
        reject(signal.reason);
      });
      Promise.resolve()
        .then(() => this.#def.execute?.(input, { signal: page.signal }))
        // The new API parses the JSON of the result, and has `null` for a value without JSON.
        .then((value) => resolve(JSON.parse(JSON.stringify(value) ?? 'null')), reject);
    });
  }
}

class FakeSource extends EventTarget {
  tools: readonly FakeTool[] = Object.freeze([]);
  private ids = '';
  private filled = false;
  readonly fromOrigins: string[];
  readonly signal: AbortSignal | undefined;

  constructor(
    readonly source: object,
    { fromOrigins = [], signal }: { fromOrigins?: string[]; signal?: AbortSignal } = {},
  ) {
    super();
    if (browser.removed.has(source)) throw new DOMException('no browsing context', 'InvalidStateError');
    if (fromOrigins.some((o) => o.startsWith('http://'))) throw new DOMException('not secure', 'SecurityError');
    this.fromOrigins = fromOrigins;
    this.signal = signal;
    browser.sources.push(this);
    setTimeout(() => {
      this.filled = true;
      this.update();
    }, browser.fillMs);
  }

  update(): void {
    if (!this.filled || this.signal?.aborted) return;
    const defs = [...(browser.tools.get(this.source) ?? [])].sort((a, b) => (a.name < b.name ? -1 : 1));
    const ids = defs.map((d) => d.id).join();
    if (ids === this.ids) return;
    this.ids = ids;
    this.tools = Object.freeze(defs.map((d) => new FakeTool(d, this.source)));
    this.dispatchEvent(new Event('change'));
  }
}

/** Installs the new API alone, in a secure context. */
export function installToolSource(): FakeBrowser {
  browser = new FakeBrowser();
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('ToolSource', FakeSource);
  vi.stubGlobal('Tool', FakeTool);
  return browser;
}
