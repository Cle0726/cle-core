// Gateway HTTP handler for the standalone Metre frontend at /metre/.
// Serves static assets from dist/metre-web with the same security headers and
// boundary-safe file reads as the legacy Control UI, without touching `/`.
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { matchRootFileOpenFailure, openRootFileSync } from "../infra/boundary-file-read.js";
import { defaultMetreWebEnabled, loadMetreWebConfig } from "../infra/metre-web-preference.js";
import { isWithinDir } from "../infra/path-safety.js";
import { resolveRuntimeServiceVersion } from "../version.js";
import { DEFAULT_ASSISTANT_IDENTITY, resolveAssistantIdentity } from "./assistant-identity.js";
import type { AuthRateLimiter } from "./auth-rate-limit.js";
import type { ResolvedGatewayAuth } from "./auth.js";
import { buildControlUiCspHeader } from "./control-ui-csp.js";
import { respondNotFound, respondPlainText } from "./control-ui-http-utils.js";
import { authorizeControlUiReadRequest, type ControlUiRootState } from "./control-ui.js";
import { classifyMetreWebRequest, normalizeMetreBasePath } from "./metre-web-routing.js";

const STATIC_ASSET_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".map",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".txt",
  ".webmanifest",
  ".woff2",
  ".woff",
  ".ttf",
  ".otf",
  ".wasm",
]);

export interface MetreWebRequestOptions {
  readonly basePath?: string;
  readonly config?: OpenClawConfig;
  readonly agentId?: string;
  readonly auth?: ResolvedGatewayAuth;
  readonly trustedProxies?: string[];
  readonly allowRealIpFallback?: boolean;
  readonly rateLimiter?: AuthRateLimiter;
  /** Root of the Control UI bundle; the metre bundle lives in a sibling dir. */
  readonly controlUiRoot?: ControlUiRootState;
  /** Test-only override for the state dir the Metre web preference is read from. */
  readonly metreWebStateDir?: string;
}

function contentTypeForExt(ext: string): string {
  switch (ext) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
    case ".mjs":
      return "application/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".json":
    case ".map":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".ico":
      return "image/x-icon";
    case ".txt":
      return "text/plain; charset=utf-8";
    case ".webmanifest":
      return "application/manifest+json; charset=utf-8";
    case ".woff2":
      return "font/woff2";
    case ".woff":
      return "font/woff";
    case ".ttf":
      return "font/ttf";
    case ".otf":
      return "font/otf";
    case ".wasm":
      return "application/wasm";
    default:
      return "application/octet-stream";
  }
}

function applySecurityHeaders(res: ServerResponse): void {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", buildControlUiCspHeader());
}

function isSafeRelativePath(relPath: string): boolean {
  if (!relPath || relPath.includes("\\") || relPath.includes("\0")) {
    return false;
  }
  const normalized = path.posix.normalize(relPath);
  if (path.posix.isAbsolute(normalized) || path.win32.isAbsolute(normalized)) {
    return false;
  }
  if (normalized === ".." || normalized.startsWith("../") || normalized.includes("\0")) {
    return false;
  }
  return true;
}

/** Locates dist/metre-web next to the resolved Control UI dist root. */
export function resolveMetreWebRoot(controlUiRoot: ControlUiRootState): string | null {
  if (controlUiRoot.kind === "missing" || controlUiRoot.kind === "invalid") {
    return null;
  }
  const root = path.resolve(controlUiRoot.path);
  return path.resolve(root, "..", "metre-web");
}

async function authorizeMetreRead(
  req: IncomingMessage,
  res: ServerResponse,
  opts: MetreWebRequestOptions,
): Promise<boolean> {
  return authorizeControlUiReadRequest(req, res, {
    auth: opts.auth,
    trustedProxies: opts.trustedProxies,
    allowRealIpFallback: opts.allowRealIpFallback,
    rateLimiter: opts.rateLimiter,
  });
}

async function sendConfig(
  req: IncomingMessage,
  res: ServerResponse,
  opts: MetreWebRequestOptions,
): Promise<void> {
  const identity = opts.config
    ? resolveAssistantIdentity({ cfg: opts.config, agentId: opts.agentId })
    : DEFAULT_ASSISTANT_IDENTITY;
  if (req.method === "HEAD") {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.end();
    return;
  }
  let metreWebEnabled = defaultMetreWebEnabled();
  try {
    metreWebEnabled = (await loadMetreWebConfig(opts.metreWebStateDir)).enabled;
  } catch {
    // Fail closed: an unreadable preference must never expose the frontend by accident;
    // metreWebEnabled already holds defaultMetreWebEnabled() from its declaration above.
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.end(
    JSON.stringify({
      basePath: `${normalizeMetreBasePath(opts.basePath)}/metre`,
      assistantName: identity.name,
      metreWebEnabled,
      serverVersion: resolveRuntimeServiceVersion(process.env),
    }),
  );
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("'", "&#39;");
}

function rewriteMetreIndexHtmlBasePath(html: string, normalizedBasePath: string): string {
  if (!normalizedBasePath) {
    return html;
  }
  const prefixed = `${escapeHtmlAttribute(normalizedBasePath)}/metre/`;
  return html
    .replaceAll('src="/metre/', `src="${prefixed}`)
    .replaceAll('href="/metre/', `href="${prefixed}`);
}

function openSafeFile(
  rootReal: string,
  filePath: string,
  rejectHardlinks: boolean,
): { path: string; fd: number } | null {
  const opened = openRootFileSync({
    absolutePath: filePath,
    rootPath: rootReal,
    rootRealPath: rootReal,
    boundaryLabel: "metre web root",
    skipLexicalRootCheck: true,
    rejectHardlinks,
  });
  if (!opened.ok) {
    return matchRootFileOpenFailure(opened, {
      io: (failure) => {
        throw failure.error;
      },
      fallback: () => null,
    });
  }
  return { path: opened.path, fd: opened.fd };
}

function serveFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  fd: number,
  basePath?: string,
): void {
  res.setHeader("Content-Type", contentTypeForExt(path.extname(filePath).toLowerCase()));
  res.setHeader("Cache-Control", "no-cache");
  if (req.method === "HEAD") {
    res.statusCode = 200;
    res.end();
    return;
  }
  const body = fs.readFileSync(fd);
  res.statusCode = 200;
  if (path.basename(filePath).toLowerCase() === "index.html") {
    const normalizedBasePath = normalizeMetreBasePath(basePath);
    if (normalizedBasePath) {
      res.end(rewriteMetreIndexHtmlBasePath(body.toString("utf8"), normalizedBasePath));
      return;
    }
  }
  res.end(body);
}

/** Returns true if this request belongs to /metre/ and has been fully handled. */
export async function handleMetreWebHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  opts: MetreWebRequestOptions,
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const route = classifyMetreWebRequest({
    basePath: opts.basePath,
    pathname: url.pathname,
    search: url.search,
    method: req.method,
  });
  if (route.kind === "not-metre-web") {
    return false;
  }
  applySecurityHeaders(res);
  if (route.kind === "redirect") {
    res.statusCode = 302;
    res.setHeader("Location", route.location);
    res.end();
    return true;
  }
  if (!(await authorizeMetreRead(req, res, opts))) {
    return true;
  }
  if (route.kind === "config") {
    await sendConfig(req, res, opts);
    return true;
  }

  const root = opts.controlUiRoot ? resolveMetreWebRoot(opts.controlUiRoot) : null;
  if (!root) {
    respondPlainText(res, 503, "Metre Web assets not available.");
    return true;
  }
  let rootReal: string;
  try {
    rootReal = fs.realpathSync(root);
  } catch {
    respondPlainText(res, 503, "Metre Web assets not available.");
    return true;
  }
  const rejectHardlinks = opts.controlUiRoot?.kind !== "bundled";

  let decodedRel: string;
  try {
    decodedRel = decodeURIComponent(route.relativePath);
  } catch {
    respondNotFound(res);
    return true;
  }
  const fileRel = decodedRel.endsWith("/") ? `${decodedRel}index.html` : decodedRel;
  if (!isSafeRelativePath(fileRel)) {
    respondNotFound(res);
    return true;
  }
  const filePath = path.resolve(root, fileRel);
  if (!isWithinDir(root, filePath)) {
    respondNotFound(res);
    return true;
  }
  const safeFile = openSafeFile(rootReal, filePath, rejectHardlinks);
  if (safeFile) {
    try {
      serveFile(req, res, safeFile.path, safeFile.fd, opts.basePath);
      return true;
    } finally {
      fs.closeSync(safeFile.fd);
    }
  }
  if (STATIC_ASSET_EXTENSIONS.has(path.extname(fileRel).toLowerCase())) {
    respondNotFound(res);
    return true;
  }
  const indexPath = path.join(root, "index.html");
  const safeIndex = openSafeFile(rootReal, indexPath, rejectHardlinks);
  if (safeIndex) {
    try {
      serveFile(req, res, safeIndex.path, safeIndex.fd, opts.basePath);
      return true;
    } finally {
      fs.closeSync(safeIndex.fd);
    }
  }
  respondNotFound(res);
  return true;
}
