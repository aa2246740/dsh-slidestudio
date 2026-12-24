import fs from "node:fs";
import path from "node:path";
import type { SlidesHostRuntime } from "./routes.js";

/** The kernel trusts only the principal re-stamped by the serving host. Never impersonate the owner. */
export function projectAccess(root: string, principal: string): "missing" | "denied" | "allowed" {
  const agent = path.join(root, "_agent");
  const file = path.join(agent, "owner.json");
  try {
    if (!fs.lstatSync(root).isDirectory()) return "denied";
    const dir = fs.lstatSync(agent, { throwIfNoEntry: false });
    if (!dir) return "missing";
    if (!dir.isDirectory()) return "denied";
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return "missing";
    if (!stat.isFile() || !principal) return "denied";
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
    const fd = fs.openSync(file, flags);
    let raw: string;
    try {
      if (!fs.fstatSync(fd).isFile()) return "denied";
      raw = fs.readFileSync(fd, "utf8");
    } finally {
      fs.closeSync(fd);
    }
    const { owner, collaborators = [] } = JSON.parse(raw) as {
      owner?: unknown;
      collaborators?: unknown;
    };
    if (
      typeof owner !== "string" ||
      !owner.trim() ||
      owner.trim() !== owner ||
      !Array.isArray(collaborators) ||
      !collaborators.every((id) => typeof id === "string" && id.trim() === id && id.length > 0)
    ) {
      return "denied";
    }
    return principal === owner || collaborators.includes(principal) ? "allowed" : "denied";
  } catch {
    return "denied";
  }
}

export function sessionForbidden(runtime: SlidesHostRuntime, sessionId: string, principal: string): boolean {
  const binding = runtime.store.bindingFor(sessionId);
  if (!binding) return false;
  const root = runtime.store.resolveRoot(binding);
  if (binding.attached && runtime.store.existingRoot(root) !== root) return true;
  const access = projectAccess(root, principal);
  // Legacy pre-isolation sessions without owner files remain usable. Attached ones always need an ACL.
  return access === "denied" || (access === "missing" && binding.attached === true);
}
