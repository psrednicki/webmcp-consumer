// Run after pnpm build with node scripts/validation-cost.ts. Keep expensive fixtures off the main thread.

import { strict as assert } from 'node:assert';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import type { JsonObject } from '../src/index.ts';

if (isMainThread) {
  const worker = new Worker(new URL(import.meta.url));
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      deadline = setTimeout(() => reject(new Error('Worker startup timed out')), 10000);
      worker.on('error', reject);
      worker.on('message', ({ depth, ms, returnedNull }) => {
        clearTimeout(deadline);
        if (depth !== undefined) {
          if (!returnedNull) return reject(new Error('Unexpected validation failure'));
          console.log({ depth, ms });
        }
        if (depth === 24) return resolve();
        const next = depth === undefined ? 0 : depth + 4;
        deadline = setTimeout(() => {
          console.log({ depth: next, stopped: true });
          if (next === 0) reject(new Error('Baseline timed out'));
          else resolve();
        }, 500);
        worker.postMessage(next);
      });
    });
  } finally {
    clearTimeout(deadline);
    await worker.terminate();
  }
} else {
  assert(parentPort);
  const port = parentPort;
  // Typecheck from source before the build, then exercise the packaged implementation.
  const url = new URL('../dist/validate/index.js', import.meta.url).href;
  const { validateInput }: typeof import('../src/validate/index.ts') = await import(url);
  port.on('message', (depth: number) => {
    const defs: JsonObject = { n0: { type: 'object' } };
    for (let i = 1; i <= depth; i++) {
      const ref = { $ref: `#/$defs/n${i - 1}` };
      defs[`n${i}`] = { allOf: [ref, ref] };
    }
    const inputSchema = { $defs: defs, $ref: `#/$defs/n${depth}` };
    const start = performance.now();
    const result = validateInput(
      {
        inputSchema,
        id: 'fixture',
        name: 'fixture',
        description: '',
        origin: 'https://example.org',
        local: true,
        annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true, debugging: false },
      },
      {},
    );
    port.postMessage({ depth, ms: performance.now() - start, returnedNull: result === null });
  });
  port.postMessage({});
}
