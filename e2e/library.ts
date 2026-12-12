import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Frame, Page } from '@playwright/test';

/** The IIFE build; e2e tests use the built library (`pnpm build` first). */
const IIFE_PATH: string = resolve(import.meta.dirname, '..', 'dist', 'webmcp-consumer.iife.js');

/** Injects the IIFE (global `WebMCPConsumer`) into the page or frame, as a client would with `executeScript`. */
export async function injectLibrary(target: Page | Frame): Promise<void> {
  if (!existsSync(IIFE_PATH)) throw new Error(`${IIFE_PATH} is missing. Run \`pnpm build\` before \`pnpm test:e2e\`.`);
  await target.addScriptTag({ path: IIFE_PATH });
}

/** Applies `patch` to the manifest of the extension in `dir`. */
async function rewriteManifest(
  dir: string,
  patch: (manifest: Record<string, unknown>) => Record<string, unknown>,
): Promise<void> {
  const path = join(dir, 'manifest.json');
  const manifest = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  await writeFile(path, JSON.stringify(patch(manifest), null, 2));
}

/**
 * Copies the core test extension (`e2e/extension`), the IIFE and the ESM build (`dist/`, for the service worker's
 * `/rpc` remote) into a fresh temporary folder and returns its path, so a content script (ISOLATED world) runs the
 * built library. `patchManifest` may change the copied manifest (e.g. drop a permission).
 */
export async function prepareCoreExtension(
  patchManifest?: (manifest: Record<string, unknown>) => Record<string, unknown>,
): Promise<string> {
  if (!existsSync(IIFE_PATH)) throw new Error(`${IIFE_PATH} is missing. Run \`pnpm build\` before \`pnpm test:e2e\`.`);
  const dir = await mkdtemp(join(tmpdir(), 'webmcp-consumer-ext-'));
  await cp(resolve(import.meta.dirname, 'extension'), dir, { recursive: true });
  await cp(IIFE_PATH, join(dir, 'webmcp-consumer.iife.js'));
  await cp(dirname(IIFE_PATH), join(dir, 'dist'), { recursive: true });
  if (patchManifest) await rewriteManifest(dir, patchManifest);
  return dir;
}

/**
 * Copies `examples/<example>/extension` into a fresh temporary folder with the built library in
 * `vendor/webmcp-consumer/` (what the example's `pnpm vendor` does) and returns its path. `patchManifest` may change
 * the copied manifest.
 */
export async function prepareExampleExtension(
  example = 'minimal-extension',
  patchManifest?: (manifest: Record<string, unknown>) => Record<string, unknown>,
): Promise<string> {
  if (!existsSync(IIFE_PATH)) throw new Error(`${IIFE_PATH} is missing. Run \`pnpm build\` before \`pnpm test:e2e\`.`);
  const dir = await mkdtemp(join(tmpdir(), 'webmcp-consumer-example-'));
  const source = resolve(import.meta.dirname, '..', 'examples', example, 'extension');
  await cp(source, dir, { recursive: true, filter: (src) => !src.startsWith(join(source, 'vendor')) });
  await cp(dirname(IIFE_PATH), join(dir, 'vendor', 'webmcp-consumer'), {
    recursive: true,
    filter: (src) => !src.endsWith('.d.ts') && !src.endsWith('.map'),
  });
  if (patchManifest) await rewriteManifest(dir, patchManifest);
  return dir;
}
