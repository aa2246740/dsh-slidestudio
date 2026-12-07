import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const LOOPBACK = "127.0.0.1";
const HEALTH_TIMEOUT_MS = 45_000;
const STOP_GRACE_MS = 500;
const STDERR_BYTES = 8192;

export type EditorOrigin = (signal?: AbortSignal) => Promise<string>;

export type SidecarOptions = {
  readonly repoRoot: string;
  readonly dataRoot: string;
  readonly spawnEditor?: (entry: string, env: NodeJS.ProcessEnv) => ChildProcess;
  readonly checkHealth?: (origin: string, dataRoot: string, signal: AbortSignal) => Promise<boolean>;
  readonly healthTimeoutMs?: number;
};

function freePort(): Promise<number> {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, LOOPBACK, () => {
      const address = server.address();
      server.close((error) => {
        if (error) reject(error);
        else if (address && typeof address !== "string") resolve(address.port);
        else reject(new Error("Could not allocate an editor port"));
      });
    });
  });
}

function spawnEditor(entry: string, env: NodeJS.ProcessEnv): ChildProcess {
  return spawn(process.execPath, [entry], { env, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
}

export async function checkEditorHealth(origin: string, dataRoot: string, signal: AbortSignal): Promise<boolean> {
  const response = await fetch(`${origin}/api/health`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(1_000)]),
    redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    return false;
  }
  const health: unknown = await response.json();
  return (
    !!health &&
    typeof health === "object" &&
    "ok" in health &&
    health.ok === true &&
    "dataRoot" in health &&
    health.dataRoot === dataRoot
  );
}

type RunningChild = {
  readonly child: ChildProcess;
  readonly closed: Promise<void>;
  readonly diagnostics: () => string;
  exited: boolean;
  stopping?: Promise<void>;
};

function track(child: ChildProcess): RunningChild {
  let stderr = Buffer.alloc(0);
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = Buffer.concat([stderr, chunk.subarray(-STDERR_BYTES)]).subarray(-STDERR_BYTES);
  });
  const running: RunningChild = {
    child,
    diagnostics: () => stderr.toString("utf8").trim(),
    exited: false,
    closed: new Promise((resolve) => {
      child.once("close", resolve);
    }),
  };
  child.once("exit", () => (running.exited = true));
  child.on("error", (error) => {
    stderr = Buffer.from(error.message).subarray(-STDERR_BYTES);
    if (child.pid === undefined) running.exited = true;
  });
  return running;
}

function terminate(running: RunningChild): Promise<void> {
  running.stopping ??= (async () => {
    if (!running.exited) {
      running.child.kill("SIGTERM");
      await Promise.race([running.closed, delay(STOP_GRACE_MS, undefined, { ref: false })]);
      if (!running.exited) running.child.kill("SIGKILL");
    }
    await running.closed;
  })();
  return running.stopping;
}

export class EditorSidecar {
  private readonly lifetime = new AbortController();
  private running?: RunningChild;
  private pending?: Promise<string>;
  private stopping?: Promise<void>;
  private readyOrigin?: string;

  constructor(private readonly options: SidecarOptions) {}

  get origin(): string | undefined {
    return this.running?.exited === false ? this.readyOrigin : undefined;
  }

  ensureRunning(): Promise<string> {
    if (this.lifetime.signal.aborted) return Promise.reject(new Error("Editor sidecar is closed"));
    if (this.origin) return Promise.resolve(this.origin);
    this.pending ??= this.start().finally(() => {
      delete this.pending;
    });
    return this.pending;
  }

  private async start(): Promise<string> {
    const port = await freePort();
    this.lifetime.signal.throwIfAborted();
    const origin = `http://${LOOPBACK}:${port}`;
    delete this.readyOrigin;
    const entry = path.join(this.options.repoRoot, "apps", "native-web", "src", "server.mjs");
    const child = (this.options.spawnEditor ?? spawnEditor)(entry, {
      ...process.env,
      PORT: String(port),
      SLIDESTUDIO_DATA_DIR: this.options.dataRoot,
      SLIDESTUDIO_RETENTION_DAYS: "0",
      // 外部 MCP 宿主（ChatGPT、Antigravity、Claude Code 等）自带对话栏，编辑器默认直出画布。
      SLIDESTUDIO_DEFAULT_WORKSPACE_CLOSED: "1",
    });
    const running = track(child);
    this.running = running;
    try {
      await this.waitUntilHealthy(origin, running);
      this.readyOrigin = origin;
      return origin;
    } catch (error) {
      await terminate(running);
      const stderr = running.diagnostics();
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Editor failed to start: ${stderr || reason}`, { cause: error });
    }
  }

  private async waitUntilHealthy(origin: string, running: RunningChild): Promise<void> {
    const probe = this.options.checkHealth ?? checkEditorHealth;
    const signal = AbortSignal.any([
      this.lifetime.signal,
      AbortSignal.timeout(this.options.healthTimeoutMs ?? HEALTH_TIMEOUT_MS),
    ]);
    const exited = running.closed.then(() => false);
    while (!running.exited) {
      signal.throwIfAborted();
      const healthy = await Promise.race([
        probe(origin, this.options.dataRoot, signal).catch(() => false),
        exited,
        delay(1_000, false, { signal, ref: false }),
      ]);
      signal.throwIfAborted();
      if (healthy && !running.exited) return;
      await delay(75, undefined, { signal });
    }
    throw new Error("Editor exited before /api/health was ready");
  }

  close(): Promise<void> {
    this.stopping ??= this.stop();
    return this.stopping;
  }

  private async stop(): Promise<void> {
    this.lifetime.abort();
    const running = this.running;
    if (running) await terminate(running);
    await this.pending?.catch(() => undefined);
  }
}
