import { homedir } from "node:os";
import path from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";

const USAGE = `Usage: slidestudio <command> [options]

  mcp [--full] [--data-root <dir>] [--transport stdio|http] [--port <n>]
      [--host <h>] [--editor-url <url>] [--no-auto-editor] [--no-cwd]
      [--no-images] [--allow-import-root <dir>] [--export-root <dir>]
      [--client-label <label>]
  serve [--port <n>] [--data-root <dir>] [--open]
  new <title> [--data-root <dir>] [--json]
  themes [--data-root <dir>] [--json]
  status [--data-root <dir>] [--json]
  assets [status|install] [--data-root <dir>] [--from <local-tar.gz>]
      [--url <https://...>] [--sha256 <hex>] [--version <ver>] [--json]
  export <projectPathOrId> --out <file.pptx> [--data-root <dir>] [--no-embed-fonts] [--json]
  setup-browser
  doctor [--json]

Default data root: ~/.slidestudio
`;

export { USAGE };

export class CliUsageError extends Error {}

const dataOption = { "data-root": { type: "string" } } satisfies ParseArgsConfig["options"];
const jsonOption = { json: { type: "boolean", default: false } } satisfies ParseArgsConfig["options"];
const mcpOptions = {
  ...dataOption,
  full: { type: "boolean", default: false },
  transport: { type: "string" },
  port: { type: "string" },
  host: { type: "string" },
  "editor-url": { type: "string" },
  "no-auto-editor": { type: "boolean", default: false },
  "no-cwd": { type: "boolean", default: false },
  "no-images": { type: "boolean", default: false },
  "allow-import-root": { type: "string", multiple: true, default: [] },
  "export-root": { type: "string" },
  "client-label": { type: "string" },
} satisfies ParseArgsConfig["options"];

export type McpArgs = ReturnType<typeof parseMcp>;
export type CliCommand = ReturnType<typeof parseCliArgs>;

function dataRoot(value?: string): string {
  return value === undefined ? path.join(homedir(), ".slidestudio") : path.resolve(required(value, "--data-root"));
}

function required(value: string | undefined, label: string): string {
  if (!value?.trim()) throw new CliUsageError(`${label} requires a non-empty value`);
  return value;
}

function onePositional(values: string[], label: string): string {
  if (values.length !== 1) throw new CliUsageError(`expected one ${label}`);
  return required(values[0], label);
}

function portNumber(value: string, minimum: number): number {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < minimum || port > 65535) {
    throw new CliUsageError(`--port must be an integer from ${minimum} to 65535`);
  }
  return port;
}

function parseMcp(args: string[]) {
  const { values } = parseArgs({ args, options: mcpOptions });
  const transport = values.transport;
  if (transport !== undefined && transport !== "stdio" && transport !== "http") {
    throw new CliUsageError("--transport must be stdio or http");
  }
  return {
    dataRoot: dataRoot(values["data-root"]),
    full: values.full,
    transport,
    port: values.port === undefined ? undefined : portNumber(values.port, 0),
    host: values.host,
    editorUrl: values["editor-url"],
    noAutoEditor: values["no-auto-editor"],
    noCwd: values["no-cwd"],
    noImages: values["no-images"],
    allowImportRoots: values["allow-import-root"].map((root) => path.resolve(required(root, "--allow-import-root"))),
    exportRoot:
      values["export-root"] === undefined ? undefined : path.resolve(required(values["export-root"], "--export-root")),
    clientLabel: values["client-label"],
  };
}

export function buildMcpArgs(options: McpArgs): string[] {
  const args = ["--data-root", options.dataRoot, "--mode", options.full ? "full" : "macro"];
  if (!options.noAutoEditor && options.editorUrl === undefined) args.push("--auto-editor");
  if (!options.noCwd) args.push("--allow-cwd");
  if (options.noImages) args.push("--no-images");
  const forwarded = {
    transport: options.transport,
    port: options.port,
    host: options.host,
    "editor-url": options.editorUrl,
    "export-root": options.exportRoot,
    "client-label": options.clientLabel,
  };
  for (const [name, value] of Object.entries(forwarded)) {
    if (value !== undefined) args.push(`--${name}`, String(value));
  }
  for (const root of options.allowImportRoots) args.push("--allow-import-root", root);
  return args;
}

function parseServe(args: string[]) {
  const { values } = parseArgs({
    args,
    options: { ...dataOption, port: { type: "string" }, open: { type: "boolean", default: false } },
  });
  const port = portNumber(values.port ?? process.env.SLIDES_EDITOR_PORT ?? "55200", 1);
  return { port, dataRoot: dataRoot(values["data-root"]), open: values.open };
}

function parseExport(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      ...dataOption,
      ...jsonOption,
      out: { type: "string" },
      "no-embed-fonts": { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  const out = path.resolve(required(values.out, "--out"));
  if (path.extname(out).toLowerCase() !== ".pptx") throw new CliUsageError("--out must end in .pptx");
  return {
    project: onePositional(positionals, "project path or ID"),
    out,
    dataRoot: dataRoot(values["data-root"]),
    embedFonts: !values["no-embed-fonts"],
    json: values.json,
  };
}

function parseAssets(args: string[]) {
  const { positionals, values } = parseArgs({
    args,
    options: {
      ...dataOption,
      ...jsonOption,
      from: { type: "string" },
      url: { type: "string" },
      sha256: { type: "string" },
      version: { type: "string" },
    },
    allowPositionals: true,
  });
  const [action = "status"] = positionals;
  if (positionals.length > 1 || (action !== "status" && action !== "install")) {
    throw new CliUsageError("assets expects status or install");
  }
  const { from, url, sha256, version, json } = values;
  if (from !== undefined && url !== undefined) throw new CliUsageError("choose either --from or --url");
  if (action === "status" && [from, url, sha256, version].some((value) => value !== undefined)) {
    throw new CliUsageError("--from, --url, --sha256 and --version require assets install");
  }
  for (const [flag, value] of Object.entries({ from, url, sha256, version })) {
    if (value !== undefined) required(value, `--${flag}`);
  }
  return { action, from, url, sha256, version, json, dataRoot: dataRoot(values["data-root"]) };
}

export type AssetArgs = ReturnType<typeof parseAssets>;

export function parseCliArgs(argv: readonly string[]) {
  const [command, ...args] = argv;
  if (command === undefined || command === "--help" || command === "-h")
    return { kind: "help", stderr: false } as const;
  if (command === "--version" || command === "-v") return { kind: "version" } as const;
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    return { kind: "help", stderr: command === "mcp" } as const;
  }
  switch (command) {
    case "mcp":
      return { kind: command, options: parseMcp(args) };
    case "serve":
      return { kind: command, options: parseServe(args) };
    case "new": {
      const { values, positionals } = parseArgs({
        args,
        options: { ...dataOption, ...jsonOption },
        allowPositionals: true,
      });
      return {
        kind: command,
        title: onePositional(positionals, "title"),
        dataRoot: dataRoot(values["data-root"]),
        json: values.json,
      };
    }
    case "doctor":
      return { kind: command, json: parseArgs({ args, options: jsonOption }).values.json };
    case "themes":
    case "status": {
      const { values } = parseArgs({ args, options: { ...dataOption, ...jsonOption } });
      return { kind: command, dataRoot: dataRoot(values["data-root"]), json: values.json };
    }
    case "export":
      return { kind: command, options: parseExport(args) };
    case "assets":
      return { kind: command, options: parseAssets(args) };
    case "setup-browser":
      parseArgs({ args });
      return { kind: command };
    default:
      throw new CliUsageError(`unknown command ${command}`);
  }
}
