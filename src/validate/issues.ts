/** `/validate` issue table. It shares the code `invalid-input` with the core, but has its own hint (decision P16). */
import { ISSUES_DOCS, type IssueSpec } from '../core/issues';
import type { IssueCode, WebMCPIssue } from '../core/types';

/** A code `/validate` raises. */
export type ValidateIssueCode = Extract<IssueCode, 'invalid-input'>;

/** Hints for every code `/validate` raises. */
export const VALIDATE_ISSUES: Readonly<Record<ValidateIssueCode, IssueSpec>> = {
  'invalid-input': {
    severity: 'error',
    message: "The input does not match the tool's `inputSchema`.",
    hint:
      'Fix the values listed in `message`, or send `message` back to the model so it can correct its call. ' +
      'The tool did not run.',
  },
};

/** Builds an issue from the `/validate` table. */
export function createValidateIssue(code: ValidateIssueCode, message?: string): WebMCPIssue {
  const spec = VALIDATE_ISSUES[code];
  return { code, severity: spec.severity, message: message ?? spec.message, hint: spec.hint, docs: ISSUES_DOCS };
}
