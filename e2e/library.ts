import { existsSync } from 'node:fs';
import { cp, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Frame, Page } from '@playwright/test';

/** The IIFE build; e2e tests use the built library (`pnpm build` first). */
export const IIFE_PATH: string = resolve(import.meta.dirname, '..', 'dist', 'webmcp-consumer.iife.js');

/** Injects the IIFE (global `WebMCPConsumer`) into the page or frame, as a client would with `executeScript`. */
export async function injectLibrary(target: Page | Frame): Promise<void> {
  if (!existsSync(IIFE_PATH)) throw new Error(`${IIFE_PATH} is missing. Run \`pnpm build\` before \`pnpm test:e2e\`.`);
  await target.addScriptTag({ path: IIFE_PATH });
}

/**
 * Copies the core test extension (`e2e/extension`), the IIFE and the ESM build (`dist/`, for the service worker's
 * `/rpc` remote) into a fresh temporary folder and returns its path, so a content script (ISOLATED world) runs the
 * built library.
 */
export async function prepareCoreExtension(): Promise<string> {
  if (!existsSync(IIFE_PATH)) throw new Error(`${IIFE_PATH} is missing. Run \`pnpm build\` before \`pnpm test:e2e\`.`);
  const dir = await mkdtemp(join(tmpdir(), 'webmcp-consumer-ext-'));
  await cp(resolve(import.meta.dirname, 'extension'), dir, { recursive: true });
  await cp(IIFE_PATH, join(dir, 'webmcp-consumer.iife.js'));
  await cp(dirname(IIFE_PATH), join(dir, 'dist'), { recursive: true });
  return dir;
}
