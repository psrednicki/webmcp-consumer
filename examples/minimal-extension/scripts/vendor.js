// Copies the library's browser files (ESM entries, their shared chunks and the IIFE) from the installed
// `webmcp-consumer` package into `extension/vendor/webmcp-consumer/`. An extension cannot load from node_modules,
// and this example uses no bundler. Run it again after updating the package.
import { cp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgDir = dirname(fileURLToPath(import.meta.resolve('webmcp-consumer/package.json')));
const from = join(pkgDir, 'dist');
const to = fileURLToPath(new URL('../extension/vendor/webmcp-consumer', import.meta.url));

await rm(to, { recursive: true, force: true });
await cp(from, to, {
  recursive: true,
  filter: (src) => !src.endsWith('.d.ts') && !src.endsWith('.map'),
});
console.log(`Copied webmcp-consumer into ${to}`);
