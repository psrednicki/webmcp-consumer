import type { ToolDescriptor } from '../core/types';
import type { ConfirmationPolicy } from './types';

/**
 * Whether to ask the user before running a tool. Without a policy: yes, unless the tool has `readOnlyHint`.
 * A tool with `consequentialHint` always needs a confirmation, whatever else it or the policy says. So does one with
 * `annotationsUnknown`: it may be consequential, but the browser does not say.
 *
 * Annotations are hints from the page, not guarantees: a page can call a tool read-only when it is not.
 *
 * @example
 * ```ts
 * const allowedOrigins = new Set<string>(); // filled by your "always allow on this site" button
 * const policy = { allow: (tool) => allowedOrigins.has(tool.origin) };
 * if (needsConfirmation(tool, policy) && !(await askUser(tool, input))) return;
 * ```
 */
export function needsConfirmation(tool: ToolDescriptor, policy: ConfirmationPolicy = {}): boolean {
  if (tool.annotations.consequentialHint || tool.annotationsUnknown) return true;
  if (tool.annotations.readOnlyHint) return false;
  return policy.allow?.(tool) !== true;
}
