#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { buildMcpArgs, parseCliArgs, USAGE } from "./args.js";

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  let command;
  try {
    command = parseCliArgs(argv);
  } catch (error) {
    process.stderr.write(`slidestudio: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    return 2;
  }
  return runCommand(command);
}

async function runCommand(command: ReturnType<typeof parseCliArgs>): Promise<number> {
  if (command.kind === "help") {
    (command.stderr ? process.stderr : process.stdout).write(USAGE);
    return 0;
  }
  if (command.kind === "version") {
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    process.stdout.write(`${version}\n`);
    return 0;
  }

  switch (command.kind) {
    case "mcp":
    case "serve":
    case "setup-browser": {
      const { runMcp, runServe, setupBrowser } = await import("./services.js");
      if (command.kind === "mcp") return runMcp(buildMcpArgs(command.options), command.options.dataRoot);
      if (command.kind === "serve") return runServe(command.options);
      return setupBrowser();
    }
    case "new":
    case "export": {
      const { exportDeck, newDeck } = await import("./decks.js");
      if (command.kind === "new") await newDeck(command);
      else await exportDeck(command.options);
      return 0;
    }
    case "themes":
    case "status":
    case "doctor": {
      const { doctor, status, themes } = await import("./inventory.js");
      if (command.kind === "themes") await themes(command.dataRoot, command.json);
      else if (command.kind === "status") await status(command.dataRoot, command.json);
      else await doctor(command.dataRoot, command.json);
      return 0;
    }
    case "assets": {
      const { runAssets } = await import("./assets.js");
      await runAssets(command.options);
      return 0;
    }
  }
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  try {
    process.exitCode = await main();
  } catch (error) {
    process.stderr.write(`slidestudio: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
