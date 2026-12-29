// Page-side (provider) helpers for the e2e pages. Test pages register tools; the library never does.
// Exposes `window.spike` so tests can drive registrations and read the page log from the main world.

const mc = document.modelContext;
const manager = window.toolManager;
const controllers = new Map();
const log = [];

/** @param {string} event @param {unknown} [data] */
export function record(event, data) {
  log.push({ t: Math.round(performance.now()), event, data });
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(id);
      reject(signal.reason);
    });
  });

/** The same tool for `window.toolManager`, used when `document.modelContext` is missing. It requires both schemas. */
function toManagerTool({ name, execute, annotations: old, ...about }, { exposedTo, signal }) {
  const annotations = old && {
    effectHint: old.consequentialHint ? 'consequential' : old.readOnlyHint ? 'none' : 'unknown',
    outputTrustHint: old.untrustedContentHint ? 'untrusted' : 'unknown',
    audienceHint: old.debugging ? 'developer' : 'unknown',
  };
  const schemas = { inputSchema: { type: 'object' }, outputSchema: {} };
  const naturalLanguageProperties = { ...schemas, ...about, ...(annotations && { annotations }) };
  return { name, execute, signal, naturalLanguageProperties, ...(exposedTo && { exposedToOrigins: exposedTo }) };
}

/**
 * Registers a tool and keeps its AbortController so it can be unregistered.
 * @param {WebMCP.ModelContextTool} def
 * @param {WebMCP.ModelContextRegisterToolOptions} [options]
 */
export async function register(def, options = {}) {
  const controller = new AbortController();
  controllers.set(def.name, controller);
  try {
    const all = { ...options, signal: controller.signal };
    if (mc || !manager) await mc.registerTool(def, all);
    else await manager.registerTool(toManagerTool(def, all));
    record('registered', def.name);
  } catch (error) {
    record('register-failed', { name: def.name, error: `${error?.name}: ${error?.message}` });
    throw error;
  }
}

/** @param {string} name */
export function unregister(name) {
  controllers.get(name)?.abort();
  controllers.delete(name);
  record('unregistered', name);
}

/** Values a tool can return, for spike S6. */
function weirdResult(kind) {
  switch (kind) {
    case 'undefined':
      return undefined;
    case 'null':
      return null;
    case 'string':
      return 'plain string';
    case 'json-string':
      return '{"a":1}';
    case 'number':
      return 42;
    case 'boolean':
      return true;
    case 'array':
      return [1, 'two', { three: 3 }];
    case 'object':
      return { a: 1, nested: { b: [true, null] } };
    case 'date':
      return new Date(0);
    case 'map':
      return new Map([['a', 1]]);
    case 'function':
      return () => 1;
    case 'object-with-function':
      return { a: 1, f: () => 1 };
    case 'bigint':
      return 10n;
    case 'symbol':
      return Symbol('s');
    case 'cyclic': {
      const o = { a: 1 };
      o.self = o;
      return o;
    }
    case 'nan':
      return Number.NaN;
    case 'error':
      return new Error('returned, not thrown');
    case 'big-1mb':
      return { data: 'x'.repeat(1024 * 1024) };
    case 'big-16mb':
      return { data: 'x'.repeat(16 * 1024 * 1024) };
    case 'big-64mb':
      return { data: 'x'.repeat(64 * 1024 * 1024) };
    case 'rejected':
      return Promise.reject(new TypeError('rejected promise from tool'));
    default:
      throw new Error(`unknown kind ${kind}`);
  }
}

/**
 * Registers the standard tool set (various annotations, a throwing, a slow and a navigating tool).
 * @param {{ prefix?: string, exposedTo?: string[] }} [options]
 */
export async function registerStandardTools({ prefix = '', exposedTo } = {}) {
  const opts = exposedTo ? { exposedTo } : {};
  await Promise.all([
    register(
      {
        name: `${prefix}echo`,
        title: 'Echo',
        description: 'Returns its input.',
        inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
        annotations: { readOnlyHint: true },
        execute: (input) => ({ echo: input, frame: location.href }),
      },
      opts,
    ),
    register(
      {
        name: `${prefix}add`,
        title: 'Add numbers',
        description: 'Adds a and b.',
        inputSchema: {
          type: 'object',
          properties: { a: { type: 'number' }, b: { type: 'number' } },
          required: ['a', 'b'],
        },
        outputSchema: { type: 'object', properties: { sum: { type: 'number' } } },
        annotations: { consequentialHint: true, untrustedContentHint: true },
        execute: ({ a, b }) => ({ sum: a + b }),
      },
      opts,
    ),
    register({ name: `${prefix}bare`, description: 'No title, no schema, no annotations.', execute: () => 'ok' }, opts),
    register(
      {
        name: `${prefix}debug_dump`,
        description: 'Debugging tool.',
        annotations: { debugging: true },
        execute: () => ({ log }),
      },
      opts,
    ),
    register(
      {
        name: `${prefix}throws`,
        description: 'Always throws.',
        execute: () => {
          throw new Error('boom from tool');
        },
      },
      opts,
    ),
    register(
      {
        name: `${prefix}slow`,
        description: 'Waits `ms` (default 120 s) and honours the abort signal.',
        inputSchema: { type: 'object', properties: { ms: { type: 'number' } } },
        execute: async ({ ms = 120_000 }, { signal }) => {
          record('slow-start', ms);
          signal.addEventListener('abort', () =>
            record('slow-abort', { reason: String(signal.reason), name: signal.reason?.name }),
          );
          await sleep(ms, signal);
          return { waited: ms };
        },
      },
      opts,
    ),
    register(
      {
        name: `${prefix}navigate`,
        description: 'Navigates: mode cross | hash | push | newtab | reload.',
        inputSchema: {
          type: 'object',
          properties: { mode: { type: 'string' }, returnAfterMs: { type: 'number' } },
        },
        execute: async ({ mode = 'cross', returnAfterMs = 3000 }) => {
          record('navigate', mode);
          if (mode === 'cross') location.href = new URL('landing.html', location.href).href;
          else if (mode === 'hash') location.hash = `#nav-${Date.now()}`;
          else if (mode === 'push') history.pushState({}, '', `?pushed=${Date.now()}`);
          else if (mode === 'newtab') window.open(new URL('landing.html', location.href).href, '_blank');
          else if (mode === 'reload') location.reload();
          await sleep(returnAfterMs);
          return { mode, stillHere: location.href };
        },
      },
      opts,
    ),
    register(
      {
        name: `${prefix}result_of`,
        description: 'Returns an unusual value for spike S6.',
        inputSchema: { type: 'object', properties: { kind: { type: 'string' } }, required: ['kind'] },
        execute: ({ kind }) => weirdResult(kind),
      },
      opts,
    ),
  ]);
}

if (mc) {
  for (const type of ['toolchange', 'toolactivated', 'toolcancel']) {
    mc.addEventListener(type, (e) => record(`event:${type}`, e.toolName));
  }
}
addEventListener('pagehide', (e) => record('pagehide', { persisted: e.persisted }));

/** Describes a native Tool field by field (JSON.stringify(tool) yields {}), for spikes S5, S10, S11. */
export function describe(tool) {
  const kind = (v) => (v === null ? 'null' : v === undefined ? 'undefined' : typeof v);
  const fields = {};
  for (const key of ['name', 'title', 'description', 'origin', 'inputSchema', 'outputSchema', 'annotations']) {
    const value = tool[key];
    fields[key] = { kind: kind(value), value: value ?? null };
  }
  const frameOf = (w) => {
    if (w == null) return kind(w);
    if (w === window) return 'self';
    for (let i = 0; i < window.frames.length; i++) if (window.frames[i] === w) return `frame[${i}]`;
    if (w === window.top) return 'top';
    return 'other';
  };
  const ownKeys = Object.getOwnPropertyNames(tool);
  const protoKeys = Object.getOwnPropertyNames(Object.getPrototypeOf(tool)).filter((k) => k !== 'constructor');
  return {
    fields,
    hasSource: 'source' in tool,
    hasWindow: 'window' in tool,
    frame: frameOf(tool.source ?? tool.window),
    source: 'source' in tool ? frameOf(tool.source) : 'absent',
    window: 'window' in tool ? frameOf(tool.window) : 'absent',
    className: Object.prototype.toString.call(tool),
    constructorName: tool.constructor?.name,
    ownKeys,
    protoKeys,
  };
}

window.spike = { register, unregister, registerStandardTools, record, describe, log, ready: false };
