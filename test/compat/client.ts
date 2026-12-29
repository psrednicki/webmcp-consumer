/**
 * A sample client compiled against the built `dist/*.d.ts` with every supported TypeScript version
 * (`pnpm test:compat`). It imports the package by name, so it goes through `exports` like a real consumer.
 * Compile-only: it is never run.
 */
import {
  type CreateWebMCPOptions,
  createWebMCP,
  type IssueCode,
  type ToolDescriptor,
  type ToolResult,
  type WebMCPConsumer,
  type WebMCPIssue,
} from 'webmcp-consumer';
import { type DiagnoseReport, diagnoseTab, explainChromeError } from 'webmcp-consumer/extension';
import { type Channel, createRemoteWebMCP, exposeWebMCP, type RemoteWebMCPConsumer } from 'webmcp-consumer/rpc';
import {
  needsConfirmation,
  type OpenAIToolDefinition,
  spotlight,
  type ToolDefinitions,
  toToolDefinitions,
  truncate,
} from 'webmcp-consumer/utils';
import { checkInput, type InputCheck, validateInput } from 'webmcp-consumer/validate';

const options: CreateWebMCPOptions = { scope: 'local', fromOrigins: ['https://widget.example'], debounceMs: 50 };

export async function core(timeoutMs?: number): Promise<number | undefined> {
  const webmcp: WebMCPConsumer = createWebMCP(options);
  await webmcp.ready;
  if (!webmcp.support.supported) {
    const code: IssueCode = webmcp.support.issue.code;
    console.warn(code, webmcp.support.issue.hint);
    return undefined;
  }
  const stop = webmcp.onToolsChange(({ tools, added, changed }) => {
    const names: string[] = [...tools, ...added, ...changed.map(({ after }) => after)].map((tool) => tool.name);
    console.log(names);
  });
  webmcp.onIssue((issue: WebMCPIssue) => console.warn(issue.cause?.name));
  const tool: ToolDescriptor | undefined = webmcp.tools[0];
  const title: string | undefined = webmcp.getNativeTool(tool?.id ?? '')?.title;
  console.log(title);

  const { result, cancel } = webmcp.execute<{ sum: number }>(
    'add',
    { a: 1, b: [2, null] },
    { timeoutMs, signal: undefined },
  );
  setTimeout(cancel, 500);
  // @ts-expect-error primitives are not tool input
  webmcp.execute('add', 'text');
  const outcome: ToolResult<{ sum: number }> = await result;
  stop();
  if (outcome.status === 'success') return outcome.data.sum;
  if (outcome.status === 'error') console.warn(outcome.error.code, outcome.error.retriable);
  return undefined;
}

export function rpc(webmcp: WebMCPConsumer, port: MessagePort): RemoteWebMCPConsumer {
  const channel: Channel = {
    send: (msg) => port.postMessage(msg),
    onMessage(cb) {
      const listener = (event: MessageEvent) => cb(event.data);
      port.addEventListener('message', listener);
      return () => port.removeEventListener('message', listener);
    },
  };
  exposeWebMCP(webmcp, channel);
  const remote = createRemoteWebMCP(channel, { channelTimeoutMs: 2_000 });
  // @ts-expect-error native tools never leave the page
  remote.getNativeTool;
  return remote;
}

export async function extension(tabId: number): Promise<string[]> {
  const report: DiagnoseReport = await diagnoseTab(tabId);
  return [...report.issues, explainChromeError(new Error('x'))].map((issue) => issue.hint);
}

export function validate(tool: ToolDescriptor): string | undefined {
  // @ts-expect-error primitives are not tool input
  validateInput(tool, 'text');
  const issue: WebMCPIssue | null = validateInput(tool, { query: 'shoes' });
  const check: InputCheck = checkInput(tool, { query: 'shoes' });
  if (check.status === 'unchecked' && check.reason === 'broken-schema') return check.cause.message;
  return issue?.message;
}

export async function utils(webmcp: WebMCPConsumer, name: string): Promise<string[]> {
  const { definitions, idByName }: ToolDefinitions<'anthropic'> = toToolDefinitions(webmcp.tools, 'anthropic');
  const required: string[] | undefined = definitions[0]?.input_schema.required;
  const functions: OpenAIToolDefinition[] = toToolDefinitions(webmcp.tools, 'openai').definitions;
  // @ts-expect-error unknown format
  toToolDefinitions(webmcp.tools, 'gemini');
  const id = idByName[name];
  const tool = webmcp.tools.find((candidate) => candidate.id === id);
  if (!id || !tool || needsConfirmation(tool, { allow: ({ origin }) => origin === location.origin })) return [];
  const result = await webmcp.execute(id).result;
  const { text, instruction } = spotlight(truncate(result, 4_000), { mode: 'marker' });
  return [text, instruction, ...(required ?? []), ...functions.map((fn) => fn.name)];
}
