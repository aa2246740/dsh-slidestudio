import fs from "node:fs";
import path from "node:path";

export type MediaSourceOptions = {
  /** Allow inline `data:image/...` URIs. Defaults to `true`. */
  allowDataUrl?: boolean;
  /** Require the resolved local file to exist on disk. Defaults to `true`. */
  requireExists?: boolean;
};

export type MediaSourceResult =
  | { ok: true; kind: "data"; data: string }
  | { ok: true; kind: "file"; path: string; exists: boolean }
  | { ok: false; reason: "unsafe" | "missing"; message: string };

const DATA_IMAGE_HEADER = /^data:(image\/[a-z0-9.+-]+)(?:;[a-z0-9.+-]+=[a-z0-9.+-]+)*(;base64)?,/i;
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

// pptxgenjs only accepts base64 image data. Keep SVG in the image channel, never a path or inline markup.
function inlineImage(src: string): string | undefined {
  if (typeof src !== "string" || src.includes("\0")) return undefined;
  const header = DATA_IMAGE_HEADER.exec(src);
  if (!header) return undefined;
  let body = src.slice(header[0].length);
  if (!body) return undefined;
  if (header[2]) {
    body = body.replace(/\s/g, "");
    if (!/^[a-z0-9+/]+={0,2}$/i.test(body)) return undefined;
  } else {
    try {
      body = Buffer.from(decodeURIComponent(body)).toString("base64");
    } catch {
      return undefined;
    }
  }
  return `data:${header[1]!.toLowerCase()};base64,${body}`;
}

/** Checks the inline image transport, not the decoded file format or SVG contents. */
export function isSafeImageDataUrl(src: string): boolean {
  return inlineImage(src) !== undefined;
}

function isEnoent(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && "code" in err && (err as { code?: unknown }).code === "ENOENT");
}

function isSymlinkPath(target: string): boolean {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
}

function isStrictlyInside(parent: string, child: string): boolean {
  const prefix = parent.endsWith(path.sep) ? parent : parent + path.sep;
  return child.startsWith(prefix);
}

function isInsideOrEqual(parent: string, child: string): boolean {
  return child === parent || isStrictlyInside(parent, child);
}

function unsafe(message: string): MediaSourceResult {
  return { ok: false, reason: "unsafe", message };
}

function validateDataUrl(trimmed: string, allowDataUrl: boolean): MediaSourceResult {
  if (!allowDataUrl) {
    return unsafe("data URL is not allowed for local media");
  }
  const data = inlineImage(trimmed);
  return data ? { ok: true, kind: "data", data } : unsafe("unsupported image data URL");
}

function invalidSegment(segment: string): boolean {
  // Inspect nested escapes only for path syntax. PPTD stores literal filenames, not URL components.
  const inspected = segment.replace(/%(?:25)*(2e|2f|5c|00|3a)/gi, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
  return (
    !inspected ||
    inspected === "." ||
    inspected === ".." ||
    /[\\/\0]/.test(inspected) ||
    SCHEME_RE.test(inspected.trimStart())
  );
}

function extractRelativeMediaPath(src: string): { ok: true; rel: string } | MediaSourceResult {
  const rel = src.startsWith("media/") ? src.slice("media/".length) : src;
  if (rel.trimStart().startsWith("/") || path.isAbsolute(rel) || rel.split("/").some(invalidSegment)) {
    return unsafe("remote or invalid media path");
  }
  return { ok: true, rel };
}

function checkMissingAncestors(
  mediaRoot: string,
  realMediaRoot: string,
  candidate: string,
  trimmed: string,
): MediaSourceResult | null {
  if (isSymlinkPath(candidate)) {
    return unsafe(`media path is a broken symlink: ${trimmed}`);
  }
  let ancestor = path.dirname(candidate);
  while (isStrictlyInside(mediaRoot, ancestor)) {
    try {
      const realAncestor = fs.realpathSync(ancestor);
      if (!isInsideOrEqual(realMediaRoot, realAncestor)) {
        return unsafe(`media path traverses symlink outside project media directory: ${trimmed}`);
      }
      return null;
    } catch (ancErr) {
      if (!isEnoent(ancErr)) {
        return unsafe(`unable to resolve media ancestor: ${trimmed}`);
      }
      if (isSymlinkPath(ancestor)) {
        return unsafe(`media ancestor is a broken symlink: ${trimmed}`);
      }
      ancestor = path.dirname(ancestor);
    }
  }
  return null;
}

function resolveCanonicalTarget(
  mediaRoot: string,
  realMediaRoot: string,
  candidate: string,
  trimmed: string,
  requireExists: boolean,
): MediaSourceResult {
  let realTarget: string;
  try {
    realTarget = fs.realpathSync(candidate);
  } catch (err) {
    if (!isEnoent(err)) {
      return unsafe(`unable to resolve media file: ${trimmed}`);
    }
    const ancestorFailure = checkMissingAncestors(mediaRoot, realMediaRoot, candidate, trimmed);
    if (ancestorFailure) return ancestorFailure;
    if (requireExists) {
      return { ok: false, reason: "missing", message: `media file not found: ${trimmed}` };
    }
    return { ok: true, kind: "file", path: candidate, exists: false };
  }

  if (!isStrictlyInside(realMediaRoot, realTarget)) {
    return unsafe(`media path escapes project media directory: ${trimmed}`);
  }
  try {
    if (!fs.statSync(realTarget).isFile()) {
      return unsafe(`media path is not a regular file: ${trimmed}`);
    }
  } catch {
    return unsafe(`unable to inspect media file: ${trimmed}`);
  }
  return { ok: true, kind: "file", path: realTarget, exists: true };
}

/**
 * Validate and resolve an image/background `src` against `<projectRoot>/media`.
 *
 * - Permits `data:image/...` URIs when `allowDataUrl !== false`.
 * - Rejects `http:`, `https:`, `file:`, and all other URL schemes.
 * - Rejects null bytes, backslashes, absolute paths, and `..` segments.
 * - Strips at most one leading `media/` prefix, resolves under `<projectRoot>/media`,
 *   and verifies with `fs.realpathSync` that canonical paths never escape `media/`.
 * - Handles missing `media/` directories gracefully without throwing unhandled `ENOENT`.
 */
export function resolveMediaSource(
  projectRoot: string,
  src: unknown,
  opts: MediaSourceOptions = {},
): MediaSourceResult {
  const allowDataUrl = opts.allowDataUrl !== false;
  const requireExists = opts.requireExists !== false;

  if (typeof src !== "string") return unsafe("media src must be a string");
  if (src.includes("\0")) return unsafe("media src contains null byte");
  const trimmed = src.trim();
  if (!trimmed) return unsafe("media src must not be empty");
  if (/^data:/i.test(trimmed)) return validateDataUrl(trimmed, allowDataUrl);

  const relative = extractRelativeMediaPath(src);
  if (!("rel" in relative)) return relative;

  const mediaRoot = path.resolve(projectRoot, "media");
  const candidate = path.resolve(mediaRoot, relative.rel);
  if (!isStrictlyInside(mediaRoot, candidate)) {
    return unsafe(`media path escapes project media directory: ${trimmed}`);
  }

  let realMediaRoot: string;
  try {
    // The project path may have aliases (e.g. /var on macOS), but media itself must be a real directory.
    if (!fs.lstatSync(mediaRoot).isDirectory()) return unsafe("invalid project media directory");
    realMediaRoot = fs.realpathSync(mediaRoot);
  } catch (err) {
    if (!isEnoent(err)) return unsafe(`unable to resolve media directory: ${trimmed}`);
    return requireExists
      ? { ok: false, reason: "missing", message: `media directory not found for: ${trimmed}` }
      : { ok: true, kind: "file", path: candidate, exists: false };
  }

  return resolveCanonicalTarget(mediaRoot, realMediaRoot, candidate, trimmed, requireExists);
}

/** Validate `src` and throw a descriptive Error if it is rejected or missing (when required). */
export function assertValidMediaSource(
  projectRoot: string,
  src: unknown,
  opts: MediaSourceOptions = {},
): Extract<MediaSourceResult, { ok: true }> {
  const result = resolveMediaSource(projectRoot, src, opts);
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result;
}
