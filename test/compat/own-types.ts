/**
 * A client with its own typing of `document.modelContext` (#29): importing any entry must not change it.
 * Compile-only, like `client.ts`.
 */
import { createWebMCP, type NativeTool } from 'webmcp-consumer';
import { diagnoseTab } from 'webmcp-consumer/extension';
import { createRemoteWebMCP } from 'webmcp-consumer/rpc';
import { truncate } from 'webmcp-consumer/utils';
import { validateInput } from 'webmcp-consumer/validate';

type OwnModelContext = { getTools(): Promise<{ name: string; inputSchema: string }[]> };

declare global {
  interface Document {
    modelContext?: OwnModelContext;
  }
}

export const own: OwnModelContext | undefined = document.modelContext;
export const native: NativeTool | undefined = createWebMCP().getNativeTool('id');
export const used: unknown[] = [diagnoseTab, createRemoteWebMCP, truncate, validateInput];
