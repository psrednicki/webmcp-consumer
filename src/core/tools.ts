/**
 * Tool list state: maps native `Tool` objects to slots (frame + name) and definition versions, builds ids and
 * diffs consecutive reads. `getTools()` creates new objects on every call, so object identity says nothing
 * (spike S10); the frame object `source ?? window` is stable and keys the frame number.
 */
import type { WebMCP } from 'webmcp-types';
import { isForPageCode, readTool, toolFrame } from './compat';
import type { ToolDescriptor, ToolsChangeEvent } from './types';

type Entry = { descriptor: ToolDescriptor; native: WebMCP.Tool };

/**
 * Freezes a descriptor and its schemas. Clients receive the objects the registry resolves names with, so a client
 * that edits one (e.g. renames a tool for a model) must not change what `execute()` finds.
 */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** Tool list of one consumer instance. */
export class ToolRegistry {
  private readonly namespace = crypto.getRandomValues(new Uint32Array(4)).join('.');
  private readonly frames = new WeakMap<object, number>();
  private nextFrame = 1;
  /** Last known version and definition fingerprint per slot, kept after removal so versions never repeat. */
  private readonly versions = new Map<string, { version: number; fingerprint: string }>();
  /** Current entries by slot, in `getTools()` order. */
  private entries = new Map<string, Entry>();

  constructor(
    private readonly self: object,
    private readonly scope: 'all' | 'local',
  ) {
    this.frames.set(self, 0);
  }

  /** The current list. */
  get tools(): ToolDescriptor[] {
    return [...this.entries.values()].map((entry) => entry.descriptor);
  }

  private frameNumber(frame: object): number {
    let n = this.frames.get(frame);
    if (n === undefined) {
      n = this.nextFrame++;
      this.frames.set(frame, n);
    }
    return n;
  }

  /** Replaces the list with a fresh `getTools()` read and returns what changed. */
  update(natives: readonly WebMCP.Tool[]): ToolsChangeEvent {
    const next = new Map<string, Entry>();
    for (const native of natives) {
      const frame = toolFrame(native);
      // A tool whose document is no longer active cannot run (160 reports `source: null`).
      if (frame === null || isForPageCode(native)) continue;
      const local = frame === this.self;
      if (this.scope === 'local' && !local) continue;
      const definition = readTool(native);
      const slot = `${this.namespace}:${this.frameNumber(frame)}:${definition.name}`;
      if (next.has(slot)) continue; // names are unique per document; keep the first
      const fingerprint = JSON.stringify(definition);
      const known = this.versions.get(slot);
      const version = known === undefined ? 1 : known.fingerprint === fingerprint ? known.version : known.version + 1;
      this.versions.set(slot, { version, fingerprint });
      const descriptor = deepFreeze({ id: `${slot}:${version}`, ...definition, local });
      next.set(slot, { descriptor, native });
    }

    const added: ToolDescriptor[] = [];
    const removed: ToolDescriptor[] = [];
    const changed: ToolsChangeEvent['changed'] = [];
    for (const [slot, entry] of next) {
      const before = this.entries.get(slot);
      if (!before) added.push(entry.descriptor);
      else if (before.descriptor.id !== entry.descriptor.id)
        changed.push({ before: before.descriptor, after: entry.descriptor });
    }
    for (const [slot, entry] of this.entries) if (!next.has(slot)) removed.push(entry.descriptor);
    this.entries = next;
    return { tools: this.tools, added, removed, changed };
  }

  /** The current entry for an id, or `undefined` when the id is unknown or stale. */
  byId(id: string): Entry | undefined {
    const slot = id.slice(0, id.lastIndexOf(':'));
    const entry = this.entries.get(slot);
    return entry?.descriptor.id === id ? entry : undefined;
  }

  /** The entry for a name: the local tool, else the only match. Lists the candidates when ambiguous. */
  byName(name: string): Entry | { ambiguous: string[] } | undefined {
    const matches = [...this.entries.values()].filter((entry) => entry.descriptor.name === name);
    if (matches.length <= 1) return matches[0];
    return matches.find((entry) => entry.descriptor.local) ?? { ambiguous: matches.map((m) => m.descriptor.id) };
  }

  /** Forgets the current list (versions are kept). */
  clear(): void {
    this.entries = new Map();
  }
}
