// Local media access helpers validate workspace-local media path access.
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isInboundPathAllowed } from "@openclaw/media-core/inbound-path-policy";
import { assertNoWindowsNetworkPath } from "../infra/local-file-access.js";
import { isPathInside } from "../infra/path-guards.js";
import { getDefaultMediaLocalRoots } from "./local-roots.js";
import { resolveInboundMediaReference } from "./media-reference.js";

/** Machine-readable reasons local media path validation can fail. */
export type LocalMediaAccessErrorCode =
  | "path-not-allowed"
  | "invalid-root"
  | "invalid-file-url"
  | "network-path-not-allowed"
  | "unsafe-bypass"
  | "not-found"
  | "invalid-path"
  | "not-file";

/** Error raised when a local media path escapes the configured allowlist. */
export class LocalMediaAccessError extends Error {
  code: LocalMediaAccessErrorCode;

  constructor(code: LocalMediaAccessErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
    this.name = "LocalMediaAccessError";
  }
}

/** Returns the default root allowlist for local media reads. */
export function getDefaultLocalRoots(): readonly string[] {
  return getDefaultMediaLocalRoots();
}

/** Resolves an allowlist once for callers that validate several media paths. */
export async function resolveLocalMediaRoots(
  localRoots?: readonly string[],
): Promise<readonly string[]> {
  const roots = localRoots ?? getDefaultLocalRoots();
  return await Promise.all(
    roots.map(async (root) => {
      let resolvedRoot: string;
      try {
        resolvedRoot = await fs.realpath(root);
      } catch {
        resolvedRoot = path.resolve(root);
      }
      if (resolvedRoot === path.parse(resolvedRoot).root) {
        throw new LocalMediaAccessError(
          "invalid-root",
          `Invalid localRoots entry (refuses filesystem root): ${root}. Pass a narrower directory.`,
        );
      }
      return resolvedRoot;
    }),
  );
}

// C.le.: the control UI must be able to show files from the user's usual folders, the
// exact ~/.openclaw/workspace* directories, and project roots the user bound. The state
// dir itself (settings, credentials) and home / filesystem roots never become roots.
const STATIC_MEDIA_DIRS = ["Desktop", "Downloads", "Documents", ".workbuddy", "WorkBuddy"];
const WORKSPACE_DIR_RE = /^workspace(?:-[a-z0-9][a-z0-9._-]*)?$/i;

let staticMediaRootsCache: readonly string[] | undefined;
let projectRootsCache: { file: string; mtime: number; roots: readonly string[] } | undefined;

function resolveHome(): string {
  return os.homedir() || process.env.HOME || process.env.USERPROFILE || "";
}

function resolveWorkspaceMediaRoots(home: string): string[] {
  const stateDir = path.resolve(path.join(home, ".openclaw"));
  let entries: fsSync.Dirent[] = [];
  try {
    entries = fsSync.readdirSync(stateDir, { withFileTypes: true });
  } catch {}
  return entries.flatMap((entry) =>
    entry.isDirectory() && WORKSPACE_DIR_RE.test(entry.name)
      ? [path.resolve(stateDir, entry.name)]
      : [],
  );
}

function resolveStaticMediaRoots(): readonly string[] {
  if (staticMediaRootsCache) {
    return staticMediaRootsCache;
  }
  const home = resolveHome();
  const list: string[] = [];
  for (const dir of STATIC_MEDIA_DIRS) {
    const abs = path.resolve(path.join(home, dir));
    if (abs !== path.parse(abs).root) {
      list.push(abs);
    }
  }
  staticMediaRootsCache = [...new Set([...list, ...resolveWorkspaceMediaRoots(home)])];
  return staticMediaRootsCache;
}

// Bindings change while the gateway runs, so they are re-read whenever the file's mtime moves.
function resolveProjectMediaRoots(): readonly string[] {
  const home = resolveHome();
  const stateRoot =
    process.env.PINKIE_STATE_ROOT || path.join(home, "Library/Application Support/SuperPinkie");
  const file = path.join(stateRoot, "project-scope", "bindings.json");
  let mtime: number;
  try {
    mtime = fsSync.statSync(file).mtimeMs;
  } catch {
    return [];
  }
  if (projectRootsCache && projectRootsCache.file === file && projectRootsCache.mtime === mtime) {
    return projectRootsCache.roots;
  }
  let roots: string[] = [];
  try {
    const data = JSON.parse(fsSync.readFileSync(file, "utf8")) as Record<string, unknown> | null;
    roots = Object.values(data || {}).flatMap((entry) => {
      const rawRoot = (entry as { root?: unknown } | null)?.root;
      const root = typeof rawRoot === "string" ? path.resolve(rawRoot) : "";
      if (!root || root === path.parse(root).root || root === path.resolve(home)) {
        return [];
      }
      return [root];
    });
  } catch {}
  projectRootsCache = { file, mtime, roots: [...new Set(roots)] };
  return projectRootsCache.roots;
}

function isPathUnderExtraMediaRoots(mediaPath: string): boolean {
  if (!mediaPath) {
    return false;
  }
  const resolved = path.resolve(mediaPath);
  return [...resolveStaticMediaRoots(), ...resolveProjectMediaRoots()].some(
    (root) => resolved === root || resolved.startsWith(root + path.sep),
  );
}

/** Test-only: forget cached extra media roots so a new temp HOME takes effect. */
export function resetExtraMediaRootsCacheForTest(): void {
  staticMediaRootsCache = undefined;
  projectRootsCache = undefined;
}

/** Verifies that a local media path is managed inbound media or lives under allowed roots. */
export async function assertLocalMediaAllowed(
  mediaPath: string,
  localRoots: readonly string[] | "any" | undefined,
  options?: {
    inboundRoots?: readonly string[];
    resolvedRoots?: readonly string[];
    resolveRoots?: () => Promise<readonly string[]>;
  },
): Promise<void> {
  if (localRoots === "any") {
    return;
  }
  const inboundReference = await resolveInboundMediaReference(mediaPath).catch(() => null);
  if (inboundReference) {
    return;
  }
  if (isPathUnderExtraMediaRoots(mediaPath)) {
    return;
  }
  try {
    assertNoWindowsNetworkPath(mediaPath, "Local media path");
  } catch (err) {
    throw new LocalMediaAccessError("network-path-not-allowed", (err as Error).message, {
      cause: err,
    });
  }
  if (
    options?.inboundRoots?.length &&
    isInboundPathAllowed({ filePath: mediaPath, roots: options.inboundRoots })
  ) {
    return;
  }
  const roots = localRoots ?? getDefaultLocalRoots();
  let resolved: string;
  try {
    resolved = await fs.realpath(mediaPath);
  } catch {
    resolved = path.resolve(mediaPath);
  }

  if (localRoots === undefined) {
    // Unscoped default roots include workspace, but not sibling workspace-* agent sandboxes.
    const workspaceRoot = roots.find((root) => path.basename(root) === "workspace");
    if (workspaceRoot) {
      const stateDir = path.dirname(workspaceRoot);
      const rel = path.relative(stateDir, resolved);
      if (rel && isPathInside(stateDir, resolved)) {
        const firstSegment = rel.split(path.sep)[0] ?? "";
        if (firstSegment.startsWith("workspace-")) {
          throw new LocalMediaAccessError(
            "path-not-allowed",
            `Local media path is not under an allowed directory: ${mediaPath}`,
          );
        }
      }
    }
  }

  const resolvedRoots =
    options?.resolvedRoots ??
    (await options?.resolveRoots?.()) ??
    (await resolveLocalMediaRoots(roots));
  for (const [index, resolvedRoot] of resolvedRoots.entries()) {
    const root = roots[index] ?? resolvedRoot;
    if (resolvedRoot === path.parse(resolvedRoot).root) {
      throw new LocalMediaAccessError(
        "invalid-root",
        `Invalid localRoots entry (refuses filesystem root): ${root}. Pass a narrower directory.`,
      );
    }
    if (isPathInside(resolvedRoot, resolved)) {
      return;
    }
  }

  throw new LocalMediaAccessError(
    "path-not-allowed",
    `Local media path is not under an allowed directory: ${mediaPath}`,
  );
}
