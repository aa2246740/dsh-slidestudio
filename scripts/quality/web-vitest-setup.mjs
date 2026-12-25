import { existsSync } from "node:fs";
import Module from "node:module";
import path from "node:path";
import process from "node:process";

const candidates = [
  path.resolve(process.cwd(), "node_modules/react/index.js"),
  path.resolve(process.cwd(), "apps/web/node_modules/react/index.js"),
];
const webReactEntry = candidates.find((candidate) => candidate.includes("apps/web") && existsSync(candidate));

if (webReactEntry) {
  const mod =
    /** @type {{ _resolveFilename: (request: string, parent: unknown, isMain: boolean, options: unknown) => string }} */ (
      /** @type {unknown} */ (Module)
    );
  const origResolve = mod._resolveFilename;
  mod._resolveFilename = function resolveWithWebReact(request, parent, isMain, options) {
    if (request === "react") return webReactEntry;
    return origResolve.call(this, request, parent, isMain, options);
  };
}
