/**
 * Static server for `e2e/pages`, reachable as two origins on one port:
 * `http://localhost:PORT` (primary) and `http://127.0.0.1:PORT` (cross-origin). Both are secure contexts.
 *
 * `/example/…` serves the demo page of `examples/minimal-extension/demo`, `/on-demand/…` that of
 * `examples/on-demand-extension/demo`.
 *
 * Per-path headers:
 * - `blocked.html` → `Permissions-Policy: tools=()`
 * - `ot.html` → `<meta http-equiv="origin-trial">` filled from `WEBMCP_OT_TOKEN` (spike S1, P24)
 *
 * Run: `node e2e/server.ts` (Playwright starts it through `webServer`).
 */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';

const PORT: number = Number(process.env.E2E_PORT ?? 4317);
const root = resolve(import.meta.dirname, 'pages');
const examples = resolve(import.meta.dirname, '..', 'examples');
const demos: Record<string, string> = {
  '/example': join(examples, 'minimal-extension', 'demo'),
  '/on-demand': join(examples, 'on-demand-extension', 'demo'),
};

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const headersByPath: Record<string, Record<string, string>> = {
  '/blocked.html': { 'Permissions-Policy': 'tools=()' },
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/health') {
    res.end('ok');
    return;
  }
  const prefix = Object.keys(demos).find((demo) => url.pathname.startsWith(`${demo}/`)) ?? '';
  const base = demos[prefix] ?? root;
  const relative = url.pathname.slice(prefix.length);
  const path = normalize(join(base, relative.endsWith('/') ? `${relative}index.html` : relative));
  if (!path.startsWith(base)) {
    res.writeHead(403).end();
    return;
  }
  try {
    let body: string = await readFile(path, 'utf8');
    if (url.pathname === '/ot.html') {
      body = body.replace('%OT_TOKEN%', process.env.WEBMCP_OT_TOKEN ?? '');
    }
    res.writeHead(200, {
      'Content-Type': types[extname(path)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      ...headersByPath[url.pathname],
    });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});

// '::' with ipv6Only false accepts both ::1 and 127.0.0.1, so `localhost` resolves either way.
server.listen({ port: PORT, host: '::', ipv6Only: false }, () => {
  console.log(`e2e server on http://localhost:${PORT} and http://127.0.0.1:${PORT}`);
});
