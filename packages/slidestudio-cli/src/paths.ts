import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const checkoutMarker = "apps/native-web/src/server.mjs";

export function repoRoot(): string {
  const configured = process.env.OPEN_SLIDESTUDIO_ROOT?.trim();
  if (configured) {
    const root = path.resolve(configured);
    if (existsSync(path.join(root, checkoutMarker))) return root;
    throw new Error(`OPEN_SLIDESTUDIO_ROOT does not point to a SlideStudio checkout: ${root}`);
  }

  let dir = fileURLToPath(new URL("..", import.meta.url));
  while (!existsSync(path.join(dir, checkoutMarker))) {
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error("SlideStudio checkout not found. Set OPEN_SLIDESTUDIO_ROOT to its path.");
    dir = parent;
  }
  return dir;
}

export function projectsDir(dataRoot: string): string {
  return path.join(dataRoot, "output", "dsh-slices");
}

export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
