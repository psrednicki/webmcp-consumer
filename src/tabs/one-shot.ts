/**
 * One-shot: list and execute with nothing but `chrome.scripting.executeScript`. No content script, no messaging, no
 * connection to keep open.
 */
import { errorResult, issueResult } from '../core/issues';
import { INSTANCE_KEY_NAME } from '../core/marker';
import type {
  JsonObject,
  JsonValue,
  Support,
  ToolCall,
  ToolDescriptor,
  ToolResult,
  WebMCPConsumer,
  WebMCPIssue,
} from '../core/types';
import { createExtensionIssue } from '../extension/issues';
import { invalidInput } from '../rpc/remote';
import { deferCall } from './call';
import { consumerOptions, inject, runIn, toIssue } from './tab';
import type { ExecuteTabToolOptions, InjectOptions, ListTabToolsOptions, TabTarget, TabTools } from './types';

/** Extra time for the page to report its own timeout before we stop waiting for it. */
const GRACE_MS = 2_000;

/** Default `waitMs`. */
const WAIT_MS = 5_000;

type PageOptions = Pick<InjectOptions, 'scope' | 'fromOrigins'>;
type PageTools = { support: Support; issues: WebMCPIssue[]; tools: ToolDescriptor[] };

/** The globals of the page side, typed only as far as the functions below use them. */
type PageGlobal = {
  WebMCPConsumer: { createWebMCP(options: PageOptions): WebMCPConsumer };
  [key: symbol]: unknown;
};
type Marker = { instance: WebMCPConsumer; options: Record<string, unknown> } | undefined;

type ListArgs = { marker: string; options: PageOptions; waitForTool?: string | undefined; waitMs: number };
type ExecuteArgs = {
  marker: string;
  options: PageOptions;
  callId: string;
  idOrName: string;
  input?: JsonObject | JsonValue[] | undefined;
  /** Absent: no limit. */
  timeoutMs?: number;
  /** The caller gives up at this time. */
  startBy?: number;
};
type CancelArgs = { marker: string; callId: string };

// ---- The next three functions run in the page. Chrome sends their source: no imports, no closures, no throwing.
// They take and return JSON text, see `runIn()`. ----

async function listInPage(json: string): Promise<string> {
  const args = JSON.parse(json) as ListArgs;
  const page = globalThis as unknown as PageGlobal;
  const shared = page[Symbol.for(args.marker)] as Marker;
  // Call `createWebMCP()` again only with other options: it then says in an issue which ones it ignored.
  const same =
    shared &&
    Object.entries(args.options).every(
      ([name, value]) => JSON.stringify(shared.options[name]) === JSON.stringify(value),
    );
  const webmcp = same ? shared.instance : page.WebMCPConsumer.createWebMCP(args.options);
  await webmcp.ready;
  const found = (): boolean => webmcp.tools.some((tool) => tool.name === args.waitForTool);
  if (args.waitForTool !== undefined && webmcp.support.supported && !found()) {
    await new Promise<void>((resolve) => {
      const done = (): void => {
        off();
        clearTimeout(timer);
        resolve();
      };
      const off = webmcp.onToolsChange(() => {
        if (found()) done();
      });
      const timer = setTimeout(done, args.waitMs);
    });
  }
  return JSON.stringify({ support: webmcp.support, issues: webmcp.issues, tools: webmcp.tools });
}

async function executeInPage(json: string): Promise<string> {
  const args = JSON.parse(json) as ExecuteArgs;
  // The tab froze or hung before this ran, and the caller has given up: do not run the tool behind their back.
  if (args.startBy !== undefined && Date.now() > args.startBy) return 'null';
  const page = globalThis as unknown as PageGlobal;
  const shared = page[Symbol.for(args.marker)] as Marker;
  const webmcp = shared ? shared.instance : page.WebMCPConsumer.createWebMCP(args.options);
  const key = Symbol.for(`${args.marker}.calls`);
  page[key] ??= new Map<string, ToolCall>();
  const calls = page[key] as Map<string, ToolCall>;
  const call = webmcp.execute(args.idOrName, args.input, {
    timeoutMs: args.timeoutMs ?? Number.POSITIVE_INFINITY,
  });
  calls.set(args.callId, call);
  const result = await call.result;
  calls.delete(args.callId);
  return JSON.stringify(result);
}

function cancelInPage(json: string): string {
  const args = JSON.parse(json) as CancelArgs;
  const calls = (globalThis as unknown as PageGlobal)[Symbol.for(`${args.marker}.calls`)];
  (calls as Map<string, ToolCall> | undefined)?.get(args.callId)?.cancel();
  return 'null';
}

// ---- Extension side ----

/**
 * Lists the tools of a tab, active or not. Injects the library first, so it works in any tab your extension may
 * access, also one that was open before the install. Never rejects: whatever is wrong comes back in `support`.
 *
 * Pick it when you need the list or a single call: an agent's tool loop, a context menu item, an alarm, many tabs at
 * once. It holds nothing open, so it suits a service worker. You get no updates: list again when you need the current
 * tools, or use {@link connectTab}.
 *
 * Needs the `scripting` permission, access to the page (`activeTab` or a host permission) and the IIFE build in your
 * extension (`libraryFile`).
 *
 * @example
 * ```ts
 * import { executeTabTool, listTabTools } from 'webmcp-consumer/tabs';
 *
 * const { target, support, tools } = await listTabTools(tabId);
 * if (!support.supported) console.warn(support.issue.hint);
 * else console.log(tools.map((tool) => tool.name));
 * const result = await executeTabTool(target, 'search', { query: 'shoes' }).result;
 * ```
 */
export async function listTabTools(tabId: number, options: ListTabToolsOptions = {}): Promise<TabTools> {
  const { world, waitForTool, waitMs = WAIT_MS } = options;
  let target: TabTarget = world === 'MAIN' ? { tabId, world } : { tabId };
  let issue: WebMCPIssue;
  try {
    target = await inject(target, options);
    const args: ListArgs = { marker: INSTANCE_KEY_NAME, options: consumerOptions(options), waitForTool, waitMs };
    const page = await runIn<ListArgs, PageTools>(target, listInPage, args);
    if (page) return { target, ...page };
    issue = createExtensionIssue('page-changed', { message: 'The page navigated while its tools were being read.' });
  } catch (error) {
    issue = toIssue(error);
  }
  return { target, support: { supported: false, issue }, issues: [issue], tools: [] };
}

/**
 * Executes a tool in a tab, active or not. The result never rejects, as in `execute()`.
 *
 * With the `target` of {@link listTabTools}, the call runs only in the page that was listed: after a navigation it
 * reports `page-changed` and nothing runs. With just a tab id, it runs in whatever page the tab shows now, so use a
 * tool name then: ids of another page may mean another tool.
 *
 * The timeout also holds when the tab hangs or freezes, and a call that could not start in time never starts later.
 *
 * @example
 * ```ts
 * const call = executeTabTool(target, tool.id, { query: 'shoes' }, { timeoutMs: 30_000 });
 * stopButton.onclick = () => call.cancel();
 * const result = await call.result;
 * if (result.status === 'navigated') console.log('The tool opened another page. List again.');
 * ```
 */
export function executeTabTool<T = unknown>(
  target: TabTarget | number,
  idOrName: string,
  input?: JsonObject | JsonValue[],
  options: ExecuteTabToolOptions = {},
): ToolCall<T> {
  let page: TabTarget | undefined;
  let problem: WebMCPIssue | undefined;
  const injected = inject(typeof target === 'number' ? { tabId: target } : target, options).then(
    (exact) => {
      page = exact;
    },
    (error) => {
      problem = toIssue(error);
    },
  );
  return deferCall<T>(
    injected,
    (timeoutMs) => {
      const callId = crypto.randomUUID();
      const finite = Number.isFinite(timeoutMs);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let resolveResult!: (result: ToolResult<T>) => void;
      const result = new Promise<ToolResult<T>>((resolve) => {
        resolveResult = resolve;
      });
      const settle = (outcome: ToolResult): void => {
        clearTimeout(timer);
        resolveResult(outcome as ToolResult<T>);
      };
      const stopInPage = (): void => {
        if (page)
          void runIn<CancelArgs, null>(page, cancelInPage, { marker: INSTANCE_KEY_NAME, callId }).catch(
            () => undefined,
          );
      };
      if (!page) {
        settle(issueResult(problem ?? createExtensionIssue('page-changed')));
        return { result, cancel: stopInPage };
      }
      const badInput = invalidInput(input);
      if (badInput !== undefined) {
        settle(errorResult('invalid-input', { message: badInput }));
        return { result, cancel: stopInPage };
      }
      if (finite) {
        timer = setTimeout(() => {
          settle(
            errorResult('timeout', {
              message: 'The tab did not answer in time.',
              detail: 'Chrome may have frozen the tab meanwhile.',
            }),
          );
          stopInPage();
        }, timeoutMs + GRACE_MS);
      }
      runIn<ExecuteArgs, ToolResult>(page, executeInPage, {
        marker: INSTANCE_KEY_NAME,
        options: consumerOptions(options),
        callId,
        idOrName,
        input,
        ...(finite && { timeoutMs, startBy: Date.now() + timeoutMs }),
      }).then(
        (outcome) => settle(outcome ?? { status: 'navigated' }),
        (error) => settle(issueResult(toIssue(error))),
      );
      return {
        result,
        cancel() {
          settle(errorResult('cancelled'));
          stopInPage();
        },
      };
    },
    options,
  );
}
