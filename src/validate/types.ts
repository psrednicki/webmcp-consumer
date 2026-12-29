/** Public types of `/validate`. */
import type { WebMCPIssue } from '../core/types';

/**
 * What {@link checkInput} returns.
 *
 * - `valid`: no problem was found.
 * - `invalid`: `issue.message` lists the problems, ready to send back to a model.
 * - `unchecked`: there was nothing to check against. `cause` is the validator's error; it can quote the page's schema,
 *   so treat it as untrusted.
 *
 * @example
 * ```ts
 * const check: InputCheck = checkInput(tool, input);
 * if (check.status === 'unchecked' && check.reason === 'broken-schema') console.warn(check.cause.message);
 * ```
 */
export type InputCheck =
  | { status: 'valid' }
  | { status: 'invalid'; issue: WebMCPIssue }
  | { status: 'unchecked'; reason: 'no-schema' }
  | { status: 'unchecked'; reason: 'broken-schema'; cause: { name: string; message: string } };
