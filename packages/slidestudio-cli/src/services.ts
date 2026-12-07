import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { constants } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { assetDir, warnMissingAssets } from "./assets.js";
import { repoRoot } from "./paths.js";

function waitForChild(child: ChildProcess): Promise<number> {
  const forward = (signal: "SIGTERM" | "SIGINT") => child.kill(signal);
  process.on("SIGTERM", forward);
  process.on("SIGINT", forward);
  return new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve(code ?? (signal ? 128 + constants.signals[signal] : 1)));
  }).finally(() => {
    process.off("SIGTERM", forward);
    process.off("SIGINT", forward);
  });
}

export function runMcp(args: string[], dataRoot: string): Promise<number> {
  const root = repoRoot();
  const entry = path.join(root, "packages", "slides-mcp", "dist", "cli.js");
  if (!existsSync(entry)) throw new Error(`MCP server missing at ${entry}. Run npm run build:native in ${root}.`);
  warnMissingAssets(root, dataRoot);

  // 保留宿主 cwd，供 slides-mcp 的 --allow-cwd 使用。
  return waitForChild(
    spawn(process.execPath, [entry, ...args], {
      env: { ...process.env, OPEN_SLIDESTUDIO_ROOT: root, SLIDESTUDIO_ASSETS_DIR: assetDir(dataRoot) },
      stdio: "inherit",
    }),
  );
}

async function openBrowser(url: string): Promise<void> {
  const commands: Partial<Record<NodeJS.Platform, [string, string[]]>> = {
    darwin: ["open", [url]],
    win32: ["rundll32.exe", ["url.dll,FileProtocolHandler", url]],
  };
  const [command, args] = commands[process.platform] ?? ["xdg-open", [url]];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore" });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code}`));
    });
  });
}

export async function runServe(options: { port: number; dataRoot: string; open: boolean }): Promise<number> {
  const root = repoRoot();
  warnMissingAssets(root, options.dataRoot);
  await mkdir(options.dataRoot, { recursive: true });
  const port = String(options.port);
  const child = spawn(process.execPath, [path.join(root, "apps", "native-web", "src", "server.mjs")], {
    cwd: root,
    env: {
      ...process.env,
      OPEN_SLIDESTUDIO_ROOT: root,
      PORT: port,
      SLIDES_EDITOR_PORT: port,
      SLIDESTUDIO_DATA_DIR: options.dataRoot,
      SLIDESTUDIO_ASSETS_DIR: assetDir(options.dataRoot),
      SLIDESTUDIO_DEFAULT_WORKSPACE_CLOSED: process.env.SLIDESTUDIO_DEFAULT_WORKSPACE_CLOSED ?? "1",
    },
    stdio: ["inherit", "pipe", "inherit"],
  });
  child.stdout.pipe(process.stdout, { end: false });
  if (options.open) {
    const url = `http://127.0.0.1:${port}/`;
    const output = createInterface({ input: child.stdout });
    output.on("line", (line) => {
      if (line.trim() !== `DSH SlideStudio  ${url}`) return;
      output.close();
      void openBrowser(url).catch((error: unknown) => {
        process.stderr.write(`slidestudio: could not open editor: ${String(error)}\n`);
      });
    });
  }
  return waitForChild(child);
}

export function setupBrowser(): Promise<number> {
  const root = repoRoot();
  return waitForChild(
    spawn(process.execPath, [path.join(root, "scripts", "setup-browser-runtime.mjs"), "--install"], {
      cwd: root,
      stdio: "inherit",
    }),
  );
}
