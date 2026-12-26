import http from "node:http";
import https from "node:https";
import type { IncomingMessage, ServerResponse } from "node:http";

const DEFAULT_EDITOR_ORIGIN = "http://127.0.0.1:55200";
const UPSTREAM_TIMEOUT_MS = 30_000;

// Resolved lazily: plugin.ts assigns SLIDESTUDIO_EDITOR_URL from config at
// init time, which runs after this module is imported. A module-level const
// would pin whatever the env held at import time.
export function editorOrigin(): string {
  const configured = process.env.SLIDESTUDIO_EDITOR_URL?.trim() || DEFAULT_EDITOR_ORIGIN;
  const url = new URL(configured);
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  return `${url.protocol}//${url.hostname}:${port}`;
}

export function editorPort(): number {
  return Number(new URL(editorOrigin()).port || (new URL(editorOrigin()).protocol === "https:" ? 443 : 80));
}

const HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
]);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function parseAuthority(value: unknown, scheme: string): URL | null {
  if (typeof value !== "string") return null;
  const match = /^(\[[\da-f:.]+\]|[a-z\d._-]+)(?::(\d{1,5}))?$/i.exec(value);
  if (!match || Number(match[2]) === 0) return null;
  const url = URL.parse(`${scheme}://${value}`);
  // Normalize IPv6 and default ports, but do not turn abbreviated or numeric IPv4 aliases into loopback.
  if (!value.startsWith("[") && url?.hostname !== match[1]?.toLowerCase()) return null;
  return url;
}

function parseOrigin(value: unknown): URL | null {
  const parts = typeof value === "string" && /^(https?):\/\/(.+)$/i.exec(value);
  return parts ? parseAuthority(parts[2], parts[1]!) : null;
}

export function isLoopbackOrigin(value: unknown): boolean {
  const origin = parseOrigin(value);
  return origin !== null && LOOPBACK_HOSTS.has(origin.hostname);
}

export function isAllowedHost(
  hostHeader: unknown,
  allowedHostsEnv: string | undefined = process.env.SLIDESTUDIO_ALLOWED_HOSTS,
): boolean {
  if (typeof hostHeader !== "string") return false;
  const host = hostHeader.toLowerCase();
  const url = parseAuthority(host, "http");
  if (!url) return false;
  if (LOOPBACK_HOSTS.has(url.hostname)) return true;
  return (allowedHostsEnv ?? "").split(",").some((entry) => {
    const allowed = entry.trim().toLowerCase();
    return allowed === host || allowed === url.hostname;
  });
}

export function requestHostAllowed(req: IncomingMessage, allowedHostsEnv?: string): boolean {
  // Node normally discards duplicate Host fields from req.headers.
  return (req.headersDistinct?.host?.length ?? 1) === 1 && isAllowedHost(req.headers?.host, allowedHostsEnv);
}

export function fetchSiteAllowed(site: unknown): boolean {
  return (
    site === undefined ||
    (typeof site === "string" && ["same-origin", "same-site", "none"].includes(site.toLowerCase()))
  );
}

function productOriginAllowed(req: IncomingMessage, mutating: boolean): boolean {
  const { origin, referer, "sec-fetch-site": site } = req.headers;
  if (mutating && !fetchSiteAllowed(site)) return false;
  // The editor checks Origin even on GET for review lock status.
  // Ordinary navigations may have an external Referer, and CLI clients send neither header.
  if (origin === undefined && (!mutating || referer === undefined)) return true;
  const scheme = req.socket && "encrypted" in req.socket && req.socket.encrypted ? "https" : "http";
  const expected = URL.parse(`${scheme}://${req.headers.host}`);
  if (!expected) return false;
  if (origin !== undefined) return parseOrigin(origin)?.origin === expected.origin;
  return sameOriginReferer(req, expected);
}

function sameOriginReferer(req: IncomingMessage, expected: URL): boolean {
  const referer = req.headers.referer;
  if (
    typeof referer !== "string" ||
    !/^https?:\/\//i.test(referer) ||
    (req.headersDistinct?.referer?.length ?? 1) > 1
  ) {
    return false;
  }
  const source = URL.parse(referer);
  return !!source && !source.username && !source.password && source.origin === expected.origin;
}

export function rejectInvalidProductRequest(req: IncomingMessage, res: ServerResponse): boolean {
  const reject = (status: number, error: string) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify({ error }));
    return true;
  };
  if (!requestHostAllowed(req)) return reject(421, "host not allowed");
  const mutating = !SAFE_METHODS.has(req.method ?? "GET");
  if (!productOriginAllowed(req, mutating)) {
    return reject(403, mutating ? "cross-site mutation rejected" : "origin not allowed");
  }
  if (req.headers.upgrade !== undefined) return reject(400, "upgrade not supported");
  return false;
}

export function shouldProxyToEditor(pathname: string): boolean {
  if (pathname === "/api/generate" || pathname === "/api/generate-status") return false;
  if (pathname.startsWith("/api/pi/")) return false;
  if (pathname.startsWith("/slides")) return false;
  if (pathname.startsWith("/app/") || pathname === "/app") return true;
  if (pathname.startsWith("/api/")) return true;
  if (pathname.startsWith("/media/")) return true;
  if (pathname.startsWith("/runtime/")) return true;
  return false;
}

/** Product home. The Harness shell at `/` is not a page we keep. */
export const PRODUCT_HOME = "/app/hub.html";

function writeHomeRedirect(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(302, {
    location: PRODUCT_HOME,
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
  });
  res.end();
}

/**
 * `/` is the Harness shell. Send people to the create hub instead.
 * A launch `?token=` is still exchanged by DSH (it answers 303 back to `/`);
 * the next request, with the cookie and no token, is the one we redirect.
 */
export function redirectRootToProductHome(
  req: IncomingMessage,
  res: ServerResponse,
  authorizeIndex?: (req: IncomingMessage, res: ServerResponse) => boolean,
): void {
  if (rejectInvalidProductRequest(req, res)) return;
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD", "cache-control": "no-store" });
    res.end();
    return;
  }
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.searchParams.has("token")) {
    authorizeIndex?.(req, res);
    if (!res.headersSent) writeHomeRedirect(req, res);
    return;
  }
  writeHomeRedirect(req, res);
}

export function editorPath(pathname: string): string {
  if (pathname === "/app" || pathname === "/app/") return "/";
  if (pathname.startsWith("/app/")) return pathname.slice("/app".length);
  return pathname;
}

export function proxyToEditor(req: IncomingMessage, res: ServerResponse, origin?: string): void {
  if (rejectInvalidProductRequest(req, res)) return;
  const target = new URL(origin ?? editorOrigin());
  const incoming = new URL(req.url ?? "/", "http://127.0.0.1");
  const targetPath = `${editorPath(incoming.pathname)}${incoming.search}`;
  const headers: http.OutgoingHttpHeaders = {};
  for (const [key, value] of Object.entries(req.headers)) {
    const name = key.toLowerCase();
    if (HOP.has(name) || name === "forwarded" || name.startsWith("x-forwarded-")) continue;
    headers[key] = value;
  }
  // The product host and sidecar must travel as a pair. The upstream stays
  // pinned to loopback even when the configured origin names another host so
  // this never becomes an open proxy; the port follows the config.
  headers.host = target.host || `127.0.0.1:${target.port}`;
  // The sidecar compares Origin with its own Host; the browser hop was checked above.
  if (headers.origin) headers.origin = target.origin;
  const transport = target.protocol === "https:" ? https : http;
  const proxy = transport.request(
    {
      protocol: target.protocol,
      hostname: "127.0.0.1",
      port: target.port || (target.protocol === "https:" ? 443 : 80),
      path: targetPath,
      method: req.method,
      headers,
    },
    (upstream) => {
      const out: http.OutgoingHttpHeaders = {};
      for (const [key, value] of Object.entries(upstream.headers)) {
        if (HOP.has(key.toLowerCase())) continue;
        out[key] = value;
      }
      res.writeHead(upstream.statusCode ?? 502, out);
      upstream.pipe(res);
    },
  );
  // A hung upstream must not pin the client socket forever, and a client
  // disconnect must tear the upstream request down instead of leaking it.
  proxy.setTimeout(UPSTREAM_TIMEOUT_MS, () => {
    proxy.destroy(new Error("editor sidecar timeout"));
  });
  req.on("aborted", () => proxy.destroy());
  res.on("close", () => {
    if (!res.writableFinished) proxy.destroy();
  });
  proxy.on("error", () => {
    if (res.headersSent) {
      res.end();
      return;
    }
    const body = JSON.stringify({
      error: "editor sidecar unavailable",
      origin: target.origin,
    });
    res.writeHead(503, { "content-type": "application/json; charset=utf-8" });
    res.end(body);
  });
  req.pipe(proxy);
}
