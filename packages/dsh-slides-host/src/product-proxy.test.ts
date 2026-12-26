import { describe, it, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import { isAllowedHost, proxyToEditor, shouldProxyToEditor } from "./product-proxy.js";
import { handleProductRequest, type SlidesHostRuntime } from "./routes.js";

async function listen(t: TestContext, server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a loopback TCP listener");
  return `http://127.0.0.1:${address.port}`;
}

function sendRequest(
  frontOrigin: string,
  method: string,
  requestPath: string,
  headers: Record<string, string> | string[],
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

function setEnv(t: TestContext, key: string, value: string) {
  const previous = process.env[key];
  process.env[key] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
}

async function proxyServers(t: TestContext, entry: "direct" | "product" = "direct") {
  const requests: IncomingMessage[] = [];
  const upstream = createServer((req, res) => {
    requests.push(req);
    res.writeHead(202, { "content-type": "text/plain" });
    res.end("upstream response");
  });
  const upstreamOrigin = await listen(t, upstream);
  setEnv(t, "SLIDESTUDIO_ALLOWED_HOSTS", " , Dev.Example:8080 , , * , *.example, ");
  setEnv(t, "SLIDESTUDIO_EDITOR_URL", upstreamOrigin);
  const runtime = { workspaceRoot: process.cwd() } as unknown as SlidesHostRuntime;
  const front = createServer((req, res) => {
    if (entry === "direct") return proxyToEditor(req, res, upstreamOrigin);
    if (!handleProductRequest(runtime, req, res) && !res.headersSent) {
      res.writeHead(404);
      res.end("not found");
    }
  });
  const frontOrigin = await listen(t, front);
  return { frontOrigin, upstreamOrigin, requests, host: new URL(frontOrigin).host };
}

describe("product proxy", () => {
  it("does not proxy generate or Pi routes to the editor sidecar", () => {
    assert.equal(shouldProxyToEditor("/api/generate"), false);
    assert.equal(shouldProxyToEditor("/api/pi/auth"), false);
    assert.equal(shouldProxyToEditor("/app/hub.html"), true);
    assert.equal(shouldProxyToEditor("/app/api/export"), true);
    assert.equal(shouldProxyToEditor("/api/export"), true);
  });

  it("accepts canonical loopback names, bracketed IPv6 and valid optional ports", () => {
    for (const host of ["127.0.0.1", "localhost", "LOCALHOST", "[::1]", "[0:0:0:0:0:0:0:1]"]) {
      for (const suffix of ["", ":13080", ":65535"])
        assert.equal(isAllowedHost(host + suffix, ""), true, host + suffix);
    }
  });

  it("rejects malformed, empty, multi-valued and non-loopback hosts", () => {
    for (const host of [
      undefined,
      "",
      " ",
      ["localhost"],
      ["localhost", "localhost"],
      "localhost.",
      "localhost,localhost",
      "localhost localhost",
      "127.0.0.1.rebind.example:13080",
      "127.1",
      "0.0.0.0",
      "::1",
      "[::1",
      "::1]",
      "[::2]",
      "[::1]:",
      "127.0.0.1:abc",
      "127.0.0.1:99999",
      "localhost:0",
    ]) {
      assert.equal(isAllowedHost(host, ""), false, JSON.stringify(host));
    }
  });

  it("matches exact case-insensitive allowlist entries without expanding wildcards or port scope", () => {
    const allowed = " ,, Dev.Internal , APP.internal:8080 , *, *.internal ,";
    for (const host of ["DEV.INTERNAL", "dev.internal:13080", "App.Internal:8080"]) {
      assert.equal(isAllowedHost(host, allowed), true, host);
    }
    for (const host of ["app.internal", "app.internal:80", "dev.internal:65536", "other.internal", "*", "*.internal"]) {
      assert.equal(isAllowedHost(host, allowed), false, host);
    }
  });

  for (const entry of ["direct", "product"] as const) {
    it(`rejects disallowed Hosts before forwarding any method via ${entry}`, async (t) => {
      const { frontOrigin, requests } = await proxyServers(t, entry);
      for (const method of ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]) {
        const response = await sendRequest(frontOrigin, method, "/app/api/open", {
          host: "rebind.example:13080",
          origin: "http://rebind.example:13080",
          "sec-fetch-site": "same-origin",
          "x-forwarded-host": "localhost",
          forwarded: "host=localhost",
        });
        assert.equal(response.statusCode, 421, method);
        assert.equal(response.headers["cache-control"], "no-store");
        if (method !== "HEAD") assert.equal(response.body, JSON.stringify({ error: "host not allowed" }));
      }
      assert.equal(requests.length, 0);
    });

    it(`rejects duplicate Host fields even when Node exposes only the first via ${entry}`, async (t) => {
      const { frontOrigin, requests } = await proxyServers(t, entry);
      const response = await sendRequest(frontOrigin, "GET", "/app/api/health", [
        "Host",
        "localhost",
        "Host",
        "rebind.example",
      ]);
      assert.equal(response.statusCode, 421);
      assert.equal(requests.length, 0);
    });

    it(`rejects bad Origins before rewriting or forwarding via ${entry}`, async (t) => {
      const { frontOrigin, requests, host } = await proxyServers(t, entry);
      for (const method of ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]) {
        const response = await sendRequest(frontOrigin, method, "/app/api/reviews/ai-lock/status", {
          host,
          origin: "http://rebind.example",
          "sec-fetch-site": "same-origin",
        });
        assert.equal(response.statusCode, 403, method);
        assert.equal(response.headers["cache-control"], "no-store");
      }
      assert.equal(requests.length, 0);
    });
  }

  it("validates the product entry even on retired routes that never call the proxy", async (t) => {
    const { frontOrigin, requests, host } = await proxyServers(t, "product");
    for (const path of ["/api/generate", "/api/pi/auth"]) {
      assert.equal((await sendRequest(frontOrigin, "POST", path, { host: "rebind.example" })).statusCode, 421);
      assert.equal((await sendRequest(frontOrigin, "POST", path, { host, origin: "null" })).statusCode, 403);
      assert.equal((await sendRequest(frontOrigin, "POST", path, { host })).statusCode, 410);
    }
    assert.equal(requests.length, 0);
  });

  it("rejects mutations from a different Origin without contacting the editor", async (t) => {
    const { frontOrigin, requests, host } = await proxyServers(t);
    const port = Number(new URL(frontOrigin).port);
    const otherPort = port === 65535 ? port - 1 : port + 1;
    for (const origin of [
      `http://127.0.0.1:${otherPort}`,
      `http://localhost:${port}`,
      "null",
      "",
      `https://${host}`,
      `ftp://${host}`,
      `http://user@${host}`,
      `${frontOrigin}/`,
      `${frontOrigin}/path`,
      `${frontOrigin}?q`,
      `${frontOrigin}#fragment`,
      `${frontOrigin}, ${frontOrigin}`,
    ]) {
      const response = await sendRequest(frontOrigin, "POST", "/app/api/open", {
        host,
        origin,
        "sec-fetch-site": "same-origin",
        "x-forwarded-proto": "https",
      });
      assert.equal(response.statusCode, 403, origin);
      assert.equal(response.body, JSON.stringify({ error: "cross-site mutation rejected" }));
    }
    assert.equal(requests.length, 0);
  });

  it("rejects cross-site fetch mutations without contacting the editor", async (t) => {
    const { frontOrigin, requests, host } = await proxyServers(t);
    for (const site of ["cross-site", "unexpected"]) {
      const response = await sendRequest(frontOrigin, "POST", "/app/api/open", {
        host,
        origin: frontOrigin,
        "sec-fetch-site": site,
      });
      assert.equal(response.statusCode, 403);
      assert.equal(response.body, JSON.stringify({ error: "cross-site mutation rejected" }));
    }
    assert.equal(requests.length, 0);
  });

  it("checks Referer on writes without Origin and keeps non-browser callers working", async (t) => {
    const { frontOrigin, requests, host } = await proxyServers(t);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const response = await sendRequest(frontOrigin, method, "/app/api/open", {
        host,
        referer: "http://other.example/page",
      });
      assert.equal(response.statusCode, 403, method);
    }
    assert.equal(requests.length, 0);
    for (const headers of [{ host }, { host, referer: `${frontOrigin}/app/?view=1` }] as Record<string, string>[]) {
      assert.equal((await sendRequest(frontOrigin, "POST", "/app/api/open", headers)).statusCode, 202);
    }
  });

  it("rewrites same-origin mutations to the editor origin and preserves the upstream response", async (t) => {
    const { frontOrigin, upstreamOrigin, requests, host } = await proxyServers(t, "product");
    for (const [authority, origin] of [
      [host, frontOrigin],
      ["LOCALHOST:13080", "http://localhost:13080"],
      ["127.0.0.1:80", "http://127.0.0.1"],
      ["localhost", "http://localhost:80"],
      ["[::1]", "http://[::1]"],
      ["[0:0:0:0:0:0:0:1]:13080", "http://[::1]:13080"],
      ["dev.example:8080", "http://DEV.example:8080"],
    ] as const) {
      const response = await sendRequest(frontOrigin, "POST", "/app/api/open", {
        host: authority,
        origin,
        "sec-fetch-site": "same-origin",
      });
      assert.equal(response.statusCode, 202, authority);
      assert.equal(response.body, "upstream response");
      const received = requests.at(-1)!;
      assert.equal(received.method, "POST");
      assert.equal(received.url, "/api/open");
      assert.equal(received.headers.host, new URL(upstreamOrigin).host);
      assert.equal(received.headers.origin, upstreamOrigin);
    }
  });

  it("ignores forwarded authorities and strips them before the upstream hop", async (t) => {
    const { frontOrigin, requests, host } = await proxyServers(t);
    for (const site of ["same-origin", "same-site", "none"]) {
      const response = await sendRequest(frontOrigin, "PATCH", "/app/api/open", {
        host,
        origin: frontOrigin,
        "sec-fetch-site": site,
        "x-forwarded-host": "other.example",
        forwarded: "host=other.example;proto=https",
        "x-forwarded-proto": "https",
      });
      assert.equal(response.statusCode, 202);
      const received = requests.at(-1)!;
      assert.equal(received.headers["x-forwarded-host"], undefined);
      assert.equal(received.headers.forwarded, undefined);
      assert.equal(received.headers["x-forwarded-proto"], undefined);
    }
  });

  it("preserves ordinary navigation but never forwards an upgrade", async (t) => {
    const { frontOrigin, host, requests } = await proxyServers(t, "product");
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      const response = await sendRequest(frontOrigin, method, "/app/hub.html", {
        host,
        referer: "https://other.example/",
      });
      assert.equal(response.statusCode, 202);
    }
    const response = await sendRequest(frontOrigin, "GET", "/app/hub.html", {
      host,
      upgrade: "websocket",
      connection: "Upgrade",
    });
    assert.equal(response.statusCode, 400);
    assert.equal(requests.length, 3);
  });
});
