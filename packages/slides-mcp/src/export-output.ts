import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { canonicalRoots, within } from "./import-material.js";

export class ExportPathError extends Error {}

function checkedDestination(raw: string, roots: readonly string[]): string {
  if (raw.split(/[\\/]/).includes("..") || path.extname(raw).toLowerCase() !== ".pptx") {
    throw new ExportPathError("outputPath must end in .pptx and contain no '..' segments.");
  }
  const absolute = path.resolve(raw);
  const parent = canonicalRoots([path.dirname(absolute)])[0];
  const allowed = canonicalRoots(roots);
  if (!parent || !allowed.some((root) => parent === root || within(root, parent))) {
    throw new ExportPathError("outputPath must have an existing parent inside an allowed export root.");
  }
  const dest = path.join(parent, path.basename(absolute));
  const existing = fs.lstatSync(dest, { throwIfNoEntry: false });
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
    throw new ExportPathError("outputPath must be a regular file target and cannot be a symlink.");
  }
  return dest;
}

export function exportDestination(raw: unknown, roots: readonly string[]): string | undefined {
  if (typeof raw === "string") return checkedDestination(raw, roots);
  return undefined;
}

type Artifact = {
  readonly file: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly nativeCoverage: number;
};

export function exportedArtifact(projectRoot: string, payload: Record<string, unknown>): Artifact {
  const { artifactPath, artifactBytes, artifactSha256, report } = payload;
  if (typeof artifactPath !== "string" || typeof artifactBytes !== "number" || typeof artifactSha256 !== "string") {
    throw new Error("Canonical export did not return a PPTX receipt.");
  }
  const coverage =
    report && typeof report === "object" && "nativeCoverage" in report ? report.nativeCoverage : undefined;
  if (typeof coverage !== "number") throw new Error("Canonical export did not report native coverage.");
  const file = fs.realpathSync(path.resolve(projectRoot, artifactPath));
  if (!within(projectRoot, file) || path.extname(file).toLowerCase() !== ".pptx" || !fs.statSync(file).isFile()) {
    throw new Error("Canonical export artifact is outside its project or is not a PPTX.");
  }
  return { file, bytes: artifactBytes, sha256: artifactSha256, nativeCoverage: coverage };
}

function hashFile(file: string): string {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(256 * 1024);
    let count = fs.readSync(fd, chunk);
    while (count) {
      hash.update(chunk.subarray(0, count));
      count = fs.readSync(fd, chunk);
    }
    return hash.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}

export function publishExport(artifact: Artifact, dest: string, roots: readonly string[]): void {
  if (checkedDestination(dest, roots) !== dest)
    throw new ExportPathError("The output directory changed during export.");
  if (artifact.file === dest) return;
  const temp = path.join(path.dirname(dest), `.slidestudio-export-${randomUUID()}.tmp`);
  fs.copyFileSync(artifact.file, temp, fs.constants.COPYFILE_EXCL);
  try {
    if (fs.statSync(temp).size !== artifact.bytes || hashFile(temp) !== artifact.sha256) {
      throw new Error("The PPTX no longer matches the canonical export receipt.");
    }
    if (checkedDestination(dest, roots) !== dest)
      throw new ExportPathError("The output directory changed during export.");
    fs.renameSync(temp, dest);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
