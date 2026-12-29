/**
 * Optional `/validate` entry: checks tool input against the tool's `inputSchema` before a call, which the browser does
 * not do. Needs the peer dependency `@cfworker/json-schema`, which works under the MV3 content security policy (Ajv
 * does not). No `chrome.*`; works in any context.
 *
 * @packageDocumentation
 */
export type { InputCheck } from './types';
export { checkInput, validateInput } from './validate';
