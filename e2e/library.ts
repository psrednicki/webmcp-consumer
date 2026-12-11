import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Frame, Page } from '@playwright/test';

/** The IIFE build; e2e tests use the built library (`pnpm build` first). */
export const IIFE_PATH: string = resolve(import.meta.dirname, '..', 'dist', 'webmcp-consumer.iife.js');

/** Injects the IIFE (global `WebMCPConsumer`) into the page or frame, as a client would with `executeScript`. */
export async function injectLibrary(target: Page | Frame): Promise<void> {
  if (!existsSync(IIFE_PATH)) throw new Error(`${IIFE_PATH} is missing. Run \`pnpm build\` before \`pnpm test:e2e\`.`);
  await target.addScriptTag({ path: IIFE_PATH });
}
