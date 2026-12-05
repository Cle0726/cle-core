// Route classifier for the standalone Metre frontend.
// The /metre/ namespace is intentionally outside the root-mounted Control UI
// SPA fallback so the two frontends can never claim each other's paths.
import { isReadHttpMethod } from "./control-ui-http-utils.js";

const METRE_PREFIX = "/metre";
const METRE_CONFIG_PATH = `${METRE_PREFIX}/control-ui-config.json`;

export type MetreWebRoute =
  | { readonly kind: "not-metre-web" }
  | { readonly kind: "redirect"; readonly location: string }
  | { readonly kind: "config" }
  | { readonly kind: "serve"; readonly relativePath: string };

/** Normalizes basePath to a prefix without trailing slash. */
export function normalizeMetreBasePath(basePath: string | undefined): string {
  if (!basePath) {
    return "";
  }
  const trimmed = basePath.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return "";
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export function classifyMetreWebRequest(params: {
  readonly basePath: string | undefined;
  readonly pathname: string;
  readonly search: string;
  readonly method: string | undefined;
}): MetreWebRoute {
  const prefix = `${normalizeMetreBasePath(params.basePath)}${METRE_PREFIX}`;
  const { pathname } = params;
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) {
    return { kind: "not-metre-web" };
  }
  if (!isReadHttpMethod(params.method)) {
    return { kind: "not-metre-web" };
  }
  if (pathname === prefix) {
    return { kind: "redirect", location: `${prefix}/${params.search}` };
  }
  if (pathname === `${prefix}${METRE_CONFIG_PATH.slice(METRE_PREFIX.length)}`) {
    return { kind: "config" };
  }
  const raw = pathname.slice(prefix.length + 1);
  const relative = raw === "" ? "index.html" : raw;
  return { kind: "serve", relativePath: relative };
}

/** True when the path belongs to the /metre/ namespace, regardless of method. */
export function isMetreWebPath(basePath: string | undefined, pathname: string): boolean {
  const prefix = `${normalizeMetreBasePath(basePath)}${METRE_PREFIX}`;
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}
