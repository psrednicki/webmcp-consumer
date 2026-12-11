/** Chrome match patterns (`<all_urls>`, `scheme://host/path`) and restricted URLs, without `chrome.*`. */

const SCHEMES_FOR_STAR = new Set(['http:', 'https:', 'ws:', 'wss:']);
const PATTERN = /^(\*|[a-z][a-z0-9+.-]*):\/\/([^/]*)(\/.*)$/;
const FILE_PATTERN = /^file:\/\/(\/.*)$/;

function globToRegExp(glob: string): RegExp {
  const source = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${source}$`);
}

/**
 * Whether `url` matches a Chrome match pattern. A pattern without a port matches any port; `*` as the scheme stands
 * for http, https, ws and wss; `*.host` also matches `host` itself. An invalid pattern matches nothing.
 */
export function matchesPattern(pattern: string, url: URL): boolean {
  if (pattern === '<all_urls>') return SCHEMES_FOR_STAR.has(url.protocol) || url.protocol === 'file:';
  const path = url.pathname + url.search;
  const file = FILE_PATTERN.exec(pattern);
  if (file) return url.protocol === 'file:' && globToRegExp(file[1] as string).test(path);
  const match = PATTERN.exec(pattern);
  if (!match) return false;
  const [, scheme, hostPattern = '', pathPattern = '/*'] = match;
  if (scheme === '*' ? !SCHEMES_FOR_STAR.has(url.protocol) : url.protocol !== `${scheme}:`) return false;
  const [host = '', port] = hostPattern.split(/:(?=[^:\]]*$)/);
  if (port !== undefined && port !== '*' && port !== url.port) return false;
  if (host !== '*') {
    if (host.startsWith('*.')) {
      const base = host.slice(2);
      if (url.hostname !== base && !url.hostname.endsWith(`.${base}`)) return false;
    } else if (url.hostname !== host) {
      return false;
    }
  }
  return globToRegExp(pathPattern).test(path);
}

/** Whether any of `patterns` matches `url`. */
export function matchesAny(patterns: readonly string[] | undefined, url: URL): boolean {
  return (patterns ?? []).some((pattern) => matchesPattern(pattern, url));
}

const RESTRICTED_SCHEMES = new Set([
  'chrome:',
  'chrome-untrusted:',
  'chrome-search:',
  'chrome-extension:',
  'chrome-error:',
  'devtools:',
  'edge:',
  'about:',
  'view-source:',
  'data:',
  'blob:',
  'javascript:',
]);

/** Hosts of the Chrome Web Store, which extensions cannot script. */
const STORE: { host: string; path: string }[] = [
  { host: 'chromewebstore.google.com', path: '/' },
  { host: 'chrome.google.com', path: '/webstore' },
];

/**
 * Why extensions cannot access `url`, or `undefined` when they can. `file:` is not restricted here (it depends on
 * the user's file access setting). PDFs are recognized by their path only, so a PDF served from another path is
 * not detected.
 */
export function restrictionOf(url: URL): string | undefined {
  if (RESTRICTED_SCHEMES.has(url.protocol)) return `\`${url.protocol}\` pages`;
  if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'file:') {
    return `\`${url.protocol}\` pages`;
  }
  if (STORE.some(({ host, path }) => url.hostname === host && url.pathname.startsWith(path))) {
    return 'the Chrome Web Store';
  }
  if (/\.pdf$/i.test(url.pathname)) return 'the PDF viewer';
  return undefined;
}

/** The pattern a manifest needs to cover the origin of `url`, e.g. `https://shop.example/*`. */
export function originPattern(url: URL): string {
  return url.protocol === 'file:' ? 'file:///*' : `${url.protocol}//${url.hostname}/*`;
}

/**
 * The pattern to ask `chrome.permissions.contains` about: the tab's origin including its port, because a granted
 * `http://localhost:4317/*` does not contain `http://localhost/*` (any port). Paths are ignored by Chrome.
 */
export function grantPattern(url: URL): string {
  return url.protocol === 'file:' ? 'file:///*' : `${url.protocol}//${url.host}/*`;
}
