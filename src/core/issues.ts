/**
 * Core issue table (hints for the codes the core raises), issue construction and the mapping of
 * `executeTool` rejections. `/rpc` and `/extension` keep their own tables (decision P16).
 */
import type { IssueCode, IssueSeverity, ToolResult, WebMCPIssue } from './types';

/** One entry of a hint table. */
export type IssueSpec = {
  severity: IssueSeverity;
  /** Default message, used when the caller gives none. */
  message: string;
  hint: string;
  /** Only for execution errors: may the same call succeed if repeated as is? */
  retriable?: boolean;
};

/** Where every code is documented. */
export const ISSUES_DOCS =
  'https://github.com/psrednicki/webmcp-consumer/blob/master/docs/06-errors-and-diagnostics.md';

const POLICY_HINT = 'The page or frame blocks WebMCP (`Permissions-Policy: tools`). Iframes need `allow="tools"`.';

/** A code the core raises. */
export type CoreIssueCode = Extract<
  IssueCode,
  | 'wrong-context'
  | 'insecure-context'
  | 'legacy-api'
  | 'browser-unsupported'
  | 'api-disabled'
  | 'permissions-policy'
  | 'invalid-option'
  | 'no-tools'
  | 'cross-origin-hidden'
  | 'multiple-instances'
  | 'not-found'
  | 'ambiguous-name'
  | 'invalid-input'
  | 'tool-failed'
  | 'timeout'
  | 'cancelled'
  | 'invalid-state'
  | 'opaque-origin'
  | 'unknown-error'
>;

/** Hints for every code the core raises. */
export const CORE_ISSUES: Readonly<Record<CoreIssueCode, IssueSpec>> = {
  'wrong-context': {
    severity: 'error',
    message: 'WebMCP is not available in this context.',
    hint: 'WebMCP only works in a page context. Run the library in a content script or use `/rpc`.',
  },
  'insecure-context': {
    severity: 'error',
    message: 'This page is not a secure context.',
    hint: 'WebMCP requires HTTPS or localhost.',
  },
  'legacy-api': {
    severity: 'error',
    message: 'Only `navigator.modelContext` is available.',
    hint:
      'Found `navigator.modelContext`: an old Chrome API or a page polyfill (e.g. MCP-B in the main world). ' +
      'This library uses only the native `document.modelContext` (Chrome ≥ 157) or `ToolSource` (Chrome ≥ 162).',
  },
  'browser-unsupported': {
    severity: 'error',
    message: 'This browser has no WebMCP API.',
    hint: 'Chrome ≥ 157 is required.',
  },
  'api-disabled': {
    severity: 'error',
    message: 'WebMCP is not enabled in this browser or on this page.',
    hint:
      'Enable `chrome://flags/#enable-webmcp-testing` (command line: `--enable-features=WebMCP`, ' +
      'or `WebMCPv2` for the new API of Chrome ≥ 162), ' +
      'or the page needs an origin-trial token. With a token, run content scripts at `document_end` or later.',
  },
  'permissions-policy': {
    severity: 'error',
    message: 'WebMCP is blocked by the permissions policy.',
    hint: POLICY_HINT,
  },
  'invalid-option': {
    severity: 'error',
    message: 'An option of `createWebMCP()` is invalid.',
    hint: 'Check the `createWebMCP()` options: `fromOrigins` must list https (or localhost) origins.',
  },
  'no-tools': {
    severity: 'info',
    message: 'The page exposes no tools.',
    hint: 'The page exposes no tools, or is still registering them.',
  },
  'cross-origin-hidden': {
    severity: 'info',
    message: 'The page has cross-origin iframes, and `fromOrigins` is empty.',
    hint:
      'Cross-origin tools need `fromOrigins` here and `exposedTo` on the page (`exposedToOrigins` with ' +
      '`window.toolManager`). Before Chrome 162 the iframe also needs `allow="tools"`.',
  },
  'multiple-instances': {
    severity: 'warning',
    message: '`createWebMCP()` was called more than once in this frame.',
    hint: 'The library was injected more than once. Reusing the existing instance; options of the second call were ignored:',
  },
  'not-found': {
    severity: 'error',
    message: 'The tool was not found.',
    hint: 'Refresh the list. The tool changed or belongs to another instance.',
  },
  'ambiguous-name': {
    severity: 'error',
    message: 'Several tools share this name.',
    hint: 'Several frames expose a tool with this name. Call it by id:',
  },
  'invalid-input': {
    severity: 'error',
    message: 'The input was rejected.',
    hint:
      "Pass a plain JSON object or array that matches the tool's `inputSchema`. For a form tool, `format` can be a " +
      'regular expression the value must match (e.g. `14:30` for a time field).',
  },
  'tool-failed': {
    severity: 'error',
    message: 'The tool failed.',
    hint:
      "The page's tool threw or returned a non-serializable result. Check the input against the tool's " +
      "`inputSchema`. Chrome logs the tool's own error in the page's console.",
  },
  timeout: {
    severity: 'error',
    message: 'The tool did not respond in time.',
    hint: 'The tool did not respond within `timeoutMs`. It may still have run; check before retrying.',
  },
  cancelled: {
    severity: 'error',
    message: 'The call was cancelled.',
    hint: 'The call was cancelled by the caller.',
  },
  'invalid-state': {
    severity: 'error',
    message: 'The document is not fully active.',
    hint: 'The document is not active (e.g. in the bfcache). Retry when the page is active again.',
    retriable: true,
  },
  'opaque-origin': {
    severity: 'error',
    message: 'The tool belongs to an opaque origin.',
    hint: 'Tools from an opaque origin (sandboxed iframe) cannot be executed.',
  },
  'unknown-error': {
    severity: 'error',
    message: 'Unexpected error from WebMCP.',
    hint: 'Unexpected error from WebMCP. See `cause` and report it with your Chrome version.',
  },
};

/** The original error as plain JSON. */
export function toCause(error: unknown): { name: string; message: string } {
  if (typeof error === 'object' && error !== null) {
    const { name, message } = error as { name?: unknown; message?: unknown };
    return { name: typeof name === 'string' ? name : 'Error', message: typeof message === 'string' ? message : '' };
  }
  return { name: typeof error, message: String(error) };
}

/** Builds an issue from the core table. `detail` is appended to the hint (e.g. candidate ids). */
export function createIssue(
  code: CoreIssueCode,
  extra: { message?: string; detail?: string; cause?: unknown } = {},
): WebMCPIssue {
  const spec: IssueSpec = CORE_ISSUES[code];
  const issue: WebMCPIssue = {
    code,
    severity: spec.severity,
    message: extra.message ?? spec.message,
    hint: extra.detail === undefined ? spec.hint : `${spec.hint} ${extra.detail}`,
    docs: ISSUES_DOCS,
  };
  if (extra.cause !== undefined) issue.cause = toCause(extra.cause);
  return issue;
}

/** An error result for `execute`. */
export function errorResult(
  code: CoreIssueCode,
  extra: { message?: string; detail?: string; cause?: unknown } = {},
  dispatched = false,
): Extract<ToolResult<never>, { status: 'error' }> {
  const spec: IssueSpec = CORE_ISSUES[code];
  return {
    status: 'error',
    error: {
      ...createIssue(code, extra),
      execution: dispatched ? 'unknown' : 'not-started',
      retriable: !dispatched && (spec.retriable ?? false),
    },
  };
}

/** Turns any issue (e.g. the unsupported `support` issue) into an execution error. */
export function issueResult(issue: WebMCPIssue): Extract<ToolResult<never>, { status: 'error' }> {
  return { status: 'error', error: { ...issue, execution: 'not-started', retriable: false } };
}

const NAME_TO_CODE: Record<string, CoreIssueCode> = {
  TypeError: 'invalid-input',
  // A form tool refused a value, before filling or submitting the form (Chrome 157: UnknownError, P33).
  DataError: 'invalid-input',
  OperationError: 'tool-failed',
  // Chrome 162+ with the new WebMCP API turned on.
  ToolExecutionError: 'tool-failed',
  // Chrome 157 reports a throwing tool, an unregistered tool and a navigation as UnknownError (P33).
  UnknownError: 'tool-failed',
  NotFoundError: 'not-found',
  NotAllowedError: 'permissions-policy',
  NotSupportedError: 'opaque-origin',
  InvalidStateError: 'invalid-state',
};

/**
 * Maps an `executeTool` rejection that the library did not cause (timeouts and cancellations are recognized by
 * their abort reasons before this is called). An `AbortError` means the tool's document navigated (P31).
 */
export function mapExecuteError(error: unknown): ToolResult<never> {
  const { name } = toCause(error);
  if (name === 'AbortError') return { status: 'navigated' };
  const code = NAME_TO_CODE[name] ?? 'unknown-error';
  return errorResult(code, { cause: error }, code === 'tool-failed' || code === 'unknown-error');
}

/** Maps a `getTools()` rejection to the issue that makes WebMCP unusable. */
export function mapGetToolsError(error: unknown): WebMCPIssue {
  const { name } = toCause(error);
  if (name === 'NotAllowedError') return createIssue('permissions-policy', { cause: error });
  if (name === 'SecurityError') {
    return createIssue('invalid-option', {
      message: 'The browser rejected an origin in `fromOrigins`.',
      cause: error,
    });
  }
  return createIssue('unknown-error', { cause: error });
}
