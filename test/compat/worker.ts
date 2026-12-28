/**
 * A service worker, compiled without the DOM types: the subpaths that run there must not need them.
 * Compile-only, like `client.ts`.
 */
import { type DiagnoseReport, diagnoseTab } from 'webmcp-consumer/extension';
import { type Channel, createRemoteWebMCP, type RemoteWebMCPConsumer } from 'webmcp-consumer/rpc';
import { truncate } from 'webmcp-consumer/utils';
import { validateInput } from 'webmcp-consumer/validate';

export async function run(channel: Channel): Promise<string | undefined> {
  const remote: RemoteWebMCPConsumer = createRemoteWebMCP(channel);
  await remote.ready;
  const tool = remote.tools[0];
  if (!tool || validateInput(tool, {})) return undefined;
  return truncate(await remote.execute(tool.id, {}).result);
}

export const diagnose: (tabId: number) => Promise<DiagnoseReport> = diagnoseTab;
