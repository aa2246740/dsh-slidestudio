import crypto from "node:crypto";
import path from "node:path";

/**
 * Server-authoritative, monotonic commit clock per project. Every editor reply that carries a model is stamped
 * with `(serverEpoch, commitSeq)`, so a browser orders replies by the real disk commit order instead of the order
 * its own requests left or returned in. The epoch changes on every process start (a restarted server begins a new
 * sequence); within one epoch `commitSeq` only grows, even when a restore writes back an older content hash.
 */
export const SERVER_EPOCH = crypto.randomUUID();

/** @type {Map<string, { seq: number, lastRevision: string }>} */
const clocks = new Map();

/** @param {string} root */
function clockFor(root) {
  const key = path.resolve(root);
  let clock = clocks.get(key);
  if (!clock) {
    clock = { seq: 0, lastRevision: "" };
    clocks.set(key, clock);
  }
  return clock;
}

/** @param {{ seq: number }} clock @returns {{ serverEpoch: string, commitSeq: number }} */
function stamp(clock) {
  return { serverEpoch: SERVER_EPOCH, commitSeq: clock.seq };
}

/**
 * Record one disk commit made by this server (an editor persist, a restore). Always a new sequence number.
 * @param {string} root @param {string | null | undefined} revision the disk revision after the commit
 */
export function advanceProjectCommitSeq(root, revision) {
  const clock = clockFor(root);
  clock.seq += 1;
  clock.lastRevision = String(revision || "");
  return stamp(clock);
}

/**
 * Stamp a read or open of the project at `revision`. A revision this server did not commit itself (another
 * process, such as the DSH Host, wrote the disk) counts as a new commit; an unchanged revision keeps the sequence.
 * @param {string} root @param {string | null | undefined} revision the disk revision the reply's model was read at
 */
export function syncProjectCommitSeq(root, revision) {
  const clock = clockFor(root);
  const current = String(revision || "");
  if (current && current !== clock.lastRevision) {
    clock.seq += 1;
    clock.lastRevision = current;
  }
  return stamp(clock);
}

/**
 * The reply fields for a model read at `revision`: the revision itself and its commit stamp.
 * @param {string} root @param {string | null | undefined} revision
 */
export function projectCommitStamp(root, revision) {
  return { revision, ...syncProjectCommitSeq(root, revision) };
}
