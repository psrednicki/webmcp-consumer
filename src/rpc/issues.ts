/**
 * `/rpc` issue table (hints for the codes the channel layer raises). Kept out of the core so the core bundle
 * carries only core hints (decision P16).
 */
import { ISSUES_DOCS, type IssueSpec } from '../core/issues';
import type { IssueCode, ToolResult, WebMCPIssue } from '../core/types';

/** A code `/rpc` raises. */
export type RpcIssueCode = Extract<
  IssueCode,
  'no-receiver' | 'channel-timeout' | 'channel-closed' | 'protocol-mismatch' | 'result-not-sent'
>;

/** Hints for every code `/rpc` raises. */
export const RPC_ISSUES: Readonly<Record<RpcIssueCode, IssueSpec>> = {
  'no-receiver': {
    severity: 'error',
    message: 'Nothing answered on the other side of the channel.',
    hint:
      '`exposeWebMCP()` is not running on the other side. Usually: no content script in this tab (tab opened ' +
      'before the extension was installed, `matches` does not cover the URL, `run_at` too late).',
    retriable: false,
  },
  'channel-timeout': {
    severity: 'error',
    message: 'The other side did not answer in time.',
    hint: 'The channel is not responding. Check whether the port was closed (navigation, service worker suspended).',
    retriable: true,
  },
  'channel-closed': {
    severity: 'error',
    message: 'The channel closed.',
    hint:
      'The other side went away (navigation, tab closed, extension reloaded). The tool may have run; refresh the ' +
      'list before retrying.',
    retriable: false,
  },
  'protocol-mismatch': {
    severity: 'error',
    message: 'The two sides of the channel speak different protocol versions.',
    hint: 'Different library versions in the content script and the panel. Rebuild the extension.',
    retriable: false,
  },
  'result-not-sent': {
    severity: 'error',
    message: 'The execution result could not be sent over the channel.',
    hint:
      'The result is probably too large: Chrome limits an extension message to 64 MiB. The tool may have run, so check ' +
      'before retrying. Ask it for less data, or use the result in the content script.',
    retriable: false,
  },
};

/** Builds an issue from the `/rpc` table. */
export function createRpcIssue(code: RpcIssueCode, message?: string): WebMCPIssue {
  const spec = RPC_ISSUES[code];
  return { code, severity: spec.severity, message: message ?? spec.message, hint: spec.hint, docs: ISSUES_DOCS };
}

/** Turns an issue that ended the channel into the result of a call that cannot complete. */
export function resultOf(issue: WebMCPIssue, dispatched = false): ToolResult<never> {
  const spec = (RPC_ISSUES as Partial<Record<IssueCode, IssueSpec>>)[issue.code];
  return {
    status: 'error',
    error: {
      ...issue,
      execution: dispatched ? 'unknown' : 'not-started',
      retriable: !dispatched && (spec?.retriable ?? false),
    },
  };
}
