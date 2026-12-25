import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isAllowedHost, proxyToEditor, redirectRootToProductHome } from "./product-proxy.js";
import { handleProductRequest, type SlidesHostRuntime } from "./routes.js";

type ProxiedRequest = {
  method: string | undefined;
  path: string | undefined;
  host: string | undefined;
  origin: string | undefined;
};

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a loopback TCP listener");
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function sendRequest(
  frontOrigin: string,
  method: string,
  requestPath: string,
  headers: Record<string, string>,
): Promise<{
  statusCode: number | undefined;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    const outgoing = request(`${frontOrigin}${requestPath}`, { method, headers }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => resolve({ statusCode: response.statusCode, headers: response.headers, body }));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

describe("product proxy loopback Host and Origin validation", () => {
  it("allows loopback hosts and explicit SLIDESTUDIO_ALLOWED_HOSTS entries only", () => {
    assert.equal(isAllowedHost("127.0.0.1", ""), true);
    assert.equal(isAllowedHost("127.0.0.1:13080", ""), true);
    assert.equal(isAllowedHost("localhost", ""), true);
    assert.equal(isAllowedHost("localhost:13080", ""), true);
    assert.equal(isAllowedHost("[::1]", ""), true);
    assert.equal(isAllowedHost("[::1]:13080", ""), true);
    assert.equal(isAllowedHost("", ""), false);
    assert.equal(isAllowedHost(undefined, ""), false);
    assert.equal(isAllowedHost("rebind.example:13080", ""), false);
    assert.equal(isAllowedHost("127.0.0.1.rebind.example:13080", ""), false);
    assert.equal(isAllowedHost("dev.internal:13080", "dev.internal"), true);
    assert.equal(isAllowedHost("other.internal:13080", "dev.internal"), false);
  });

  it("rejects missing or non-loopback Host headers on redirectRootToProductHome", () => {
    for (const headers of [{}, { host: "rebind.example:13080" }] as Record<string, string>[]) {
      const sent = {
        status: 0,
        headers: {} as Record<string, string | string[] | undefined>,
        body: "",
        headersSent: false,
      };
      const req = { method: "GET", url: "/?token=launch", headers } as IncomingMessage;
      const res = {
        get headersSent() {
          return sent.headersSent;
        },
        writeHead(status: number, outHeaders?: Record<string, string | string[] | undefined>) {
          sent.status = status;
          sent.headers = outHeaders ?? {};
          sent.headersSent = true;
        },
        end(body?: string) {
          sent.body = body ?? "";
        },
      };
      let authorized = false;
      redirectRootToProductHome(req, res as unknown as ServerResponse, () => {
        authorized = true;
        return true;
      });
      assert.equal(authorized, false);
      assert.equal(sent.status, 421);
      assert.equal(sent.headers["cache-control"], "no-store");
      assert.equal(sent.body, JSON.stringify({ error: "host not allowed" }));
    }
  });

  it("rejects DNS-rebound GET and POST requests in proxyToEditor before contacting upstream", async () => {
    const requests: ProxiedRequest[] = [];
    const upstream = createServer((req, res) => {
      requests.push({
        method: req.method,
        path: req.url,
        host: req.headers.host,
        origin: req.headers.origin,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    const upstreamOrigin = await listen(upstream);
    const front = createServer((req, res) => proxyToEditor(req, res, upstreamOrigin));
    try {
      const frontOrigin = await listen(front);
      const port = new URL(frontOrigin).port;
      const rebindHost = `rebind.example:${port}`;
      const rebindOrigin = `http://${rebindHost}`;

      const getResponse = await sendRequest(frontOrigin, "GET", "/app/api/health", {
        host: rebindHost,
        origin: rebindOrigin,
        "sec-fetch-site": "same-origin",
      });
      assert.equal(getResponse.statusCode, 421);
      assert.equal(getResponse.headers["cache-control"], "no-store");
      assert.equal(getResponse.body, JSON.stringify({ error: "host not allowed" }));

      const postResponse = await sendRequest(frontOrigin, "POST", "/app/api/open", {
        host: rebindHost,
        origin: rebindOrigin,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
      });
      assert.equal(postResponse.statusCode, 421);
      assert.equal(postResponse.headers["cache-control"], "no-store");
      assert.equal(postResponse.body, JSON.stringify({ error: "host not allowed" }));

      const badOriginPost = await sendRequest(frontOrigin, "POST", "/app/api/open", {
        host: `127.0.0.1:${port}`,
        origin: rebindOrigin,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
      });
      assert.equal(badOriginPost.statusCode, 403);
      assert.equal(badOriginPost.headers["cache-control"], "no-store");
      assert.equal(badOriginPost.body, JSON.stringify({ error: "cross-site mutation rejected" }));
      assert.equal(requests.length, 0);
    } finally {
      await close(front);
      await close(upstream);
    }
  });

  it("enforces loopback Host validation at handleProductRequest entry and preserves loopback proxying", async () => {
    const requests: ProxiedRequest[] = [];
    const upstream = createServer((req, res) => {
      requests.push({
        method: req.method,
        path: req.url,
        host: req.headers.host,
        origin: req.headers.origin,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    const upstreamOrigin = await listen(upstream);
    const previousEditorUrl = process.env.SLIDESTUDIO_EDITOR_URL;
    process.env.SLIDESTUDIO_EDITOR_URL = upstreamOrigin;
    const runtime = { workspaceRoot: process.cwd() } as unknown as SlidesHostRuntime;
    const front = createServer((req, res) => {
      if (!handleProductRequest(runtime, req, res) && !res.headersSent) {
        res.writeHead(404);
        res.end("not found");
      }
    });
    try {
      const frontOrigin = await listen(front);
      const port = new URL(frontOrigin).port;
      const rebindHost = `rebind.example:${port}`;
      const rebindOrigin = `http://${rebindHost}`;

      const badGet = await sendRequest(frontOrigin, "GET", "/app/api/health", {
        host: rebindHost,
        origin: rebindOrigin,
        "sec-fetch-site": "same-origin",
      });
      assert.equal(badGet.statusCode, 421);
      assert.equal(badGet.headers["cache-control"], "no-store");

      const badPost = await sendRequest(frontOrigin, "POST", "/app/api/open", {
        host: rebindHost,
        origin: rebindOrigin,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
      });
      assert.equal(badPost.statusCode, 421);
      assert.equal(badPost.headers["cache-control"], "no-store");
      assert.equal(requests.length, 0);

      for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]) {
        const okGet = await sendRequest(frontOrigin, "GET", "/app/hub.html", { host });
        assert.equal(okGet.statusCode, 200);
        const okPost = await sendRequest(frontOrigin, "POST", "/app/api/open", {
          host,
          origin: `http://${host}`,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        });
        assert.equal(okPost.statusCode, 200);
      }
      assert.equal(requests.length, 6);
    } finally {
      if (previousEditorUrl === undefined) delete process.env.SLIDESTUDIO_EDITOR_URL;
      else process.env.SLIDESTUDIO_EDITOR_URL = previousEditorUrl;
      await close(front);
      await close(upstream);
    }
  });
});
