// K8-3/K8-2: strongly typed read-only transport client for the `agents.bridge.*`
// availability/catalog gateway RPCs (`agents.bridge.availability`,
// `agents.bridge.catalog`), following the same `ports` shape and sanitize-on-
// parse convention as `bridge-client.ts` / `thread-rpc-client.ts`.
//
// Zero credential exposure: every raw response is passed through a strict
// field whitelist before it ever reaches a caller. Only known-safe display
// fields (provider id, display name, status, a validated semver string,
// Chinese status/guidance text) are kept; anything else -- including a
// `binaryPath`, raw command output, or an unexpected field that could carry a
// token/key/env/secret -- is discarded by construction, never read. The
// in-memory cache stores only these already-sanitized snapshots, never the
// raw RPC payload.
//
// Zero DOM, zero globals, zero `any`, zero `ui/src/` dependency, zero brand
// wording: this module only talks to the injected `rpc` port and an optional
// injected `now()` clock.

import type { ExternalProviderName } from "./bridge-client.js";

/** Mirrors the backend's actual `ProviderAvailabilityStatus` enum (K8-2 §4). */
export type ProviderAvailabilityStatus = "ready" | "not_installed" | "not_logged_in" | "unknown";

/**
 * Per-provider capability flags mirroring the backend's
 * `ExternalProviderCapabilities` (K8-3 W4). `null` when the source (a
 * single-provider `agents.bridge.availability` probe) does not carry them --
 * only `agents.bridge.catalog` items do today.
 */
export interface ProviderCapabilitiesSnapshot {
  readonly supportsEffort: boolean;
  readonly supportsInterject: boolean;
  readonly supportsModelSelection: boolean;
  readonly supportsApproval: boolean;
}

/** Already-sanitized, display-ready snapshot for one external provider. */
export interface ProviderAvailabilitySnapshot {
  readonly provider: ExternalProviderName;
  readonly displayName: string;
  readonly status: ProviderAvailabilityStatus;
  readonly available: boolean;
  readonly version: string | null;
  readonly subscriptionBadgeZh: string;
  readonly statusLabelZh: string;
  readonly guidanceZh: string | null;
  readonly checkedAt: number;
  /** Real, backend-validated model ids for this provider; empty when it has none selectable. */
  readonly models: readonly string[];
  readonly capabilities: ProviderCapabilitiesSnapshot | null;
}

export interface ProviderAvailabilityRpc {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface ProviderAvailabilityClientPorts {
  readonly rpc: ProviderAvailabilityRpc;
  /** Injectable clock; defaults to `Date.now()`. Lets tests control TTL expiry deterministically. */
  now?: () => number;
}

export interface ProviderAvailabilityClientOptions {
  /** Cache time-to-live in milliseconds. Defaults to 30s; `0` disables caching. */
  readonly ttlMs?: number;
}

export interface ProviderAvailabilityRequestOptions {
  /** Bypasses both the per-provider cache and the catalog-reuse fallback, and skips in-flight sharing. */
  readonly forceRefresh?: boolean;
}

export class ProviderAvailabilityRequestError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "ProviderAvailabilityRequestError";
    this.code = code;
  }
}

const PROBEABLE_EXTERNAL_PROVIDERS = ["claude", "codex", "antigravity"] as const;

const DEFAULT_TTL_MS = 30_000;

const DEFAULT_SUBSCRIPTION_BADGE_ZH = "用你自己的订阅";

const PROVIDER_DISPLAY_NAMES: Record<ExternalProviderName, string> = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
};

const STATUS_LABELS_ZH: Record<ProviderAvailabilityStatus, string> = {
  ready: "可用",
  not_logged_in: "未登录",
  not_installed: "未安装",
  unknown: "不可用",
};

const FALLBACK_LOGIN_GUIDANCE_ZH: Record<ExternalProviderName, string> = {
  claude: "请在终端完成 Claude Code 官方登录，或在 Claude Code 客户端里登录。",
  codex: "请在终端运行 codex login 完成官方登录，或在 Codex 客户端里登录。",
  antigravity: "请在 Antigravity 客户端里完成官方登录。",
};

const FALLBACK_INSTALL_GUIDANCE_ZH: Record<ExternalProviderName, string> = {
  claude: "请先安装 Claude Code 命令行工具，确认 claude 命令可用后重试。",
  codex: "请先安装 Codex 命令行工具，确认 codex 命令可用后重试。",
  antigravity: "请先安装 Antigravity 官方客户端或命令行工具后重试。",
};

const UNKNOWN_METHOD_GUIDANCE_ZH = "当前网关暂不支持该外部引擎可用性查询，请升级网关后重试。";

/** Matched only to re-validate a version string already filtered by the backend; never echoes raw input. */
const STRICT_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z][0-9A-Za-z.-]{0,20})?$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isExternalProviderName(value: unknown): value is ExternalProviderName {
  return value === "claude" || value === "codex" || value === "antigravity";
}

function isProviderAvailabilityStatus(value: unknown): value is ProviderAvailabilityStatus {
  return value === "ready" || value === "not_installed" || value === "not_logged_in" || value === "unknown";
}

function toStatus(value: unknown): ProviderAvailabilityStatus {
  return isProviderAvailabilityStatus(value) ? value : "unknown";
}

function sanitizeVersion(value: unknown): string | null {
  return typeof value === "string" && STRICT_VERSION_PATTERN.test(value) ? value : null;
}

function sanitizeOptionalString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Matched only to re-validate a model id already filtered by the backend; never echoes an unexpected value. */
const SAFE_MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function sanitizeModels(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const models: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && SAFE_MODEL_ID_PATTERN.test(entry)) {
      models.push(entry);
    }
  }
  return models;
}

function sanitizeCapabilities(value: unknown): ProviderCapabilitiesSnapshot | null {
  if (!isPlainRecord(value)) {
    return null;
  }
  const { supportsEffort, supportsInterject, supportsModelSelection, supportsApproval } = value;
  if (
    typeof supportsEffort !== "boolean" ||
    typeof supportsInterject !== "boolean" ||
    typeof supportsModelSelection !== "boolean" ||
    typeof supportsApproval !== "boolean"
  ) {
    return null;
  }
  return { supportsEffort, supportsInterject, supportsModelSelection, supportsApproval };
}

/** Chinese status label for the four backend-aligned availability states. */
export function getProviderStatusLabelZh(status: ProviderAvailabilityStatus): string {
  return STATUS_LABELS_ZH[status];
}

/**
 * Pure formatting: prefers the backend-supplied Chinese guidance text when
 * present, otherwise falls back to a client-local login/install hint derived
 * purely from `provider` and `status`. Returns `null` for the `"ready"` state.
 */
export function formatProviderGuidanceZh(
  provider: ExternalProviderName,
  status: ProviderAvailabilityStatus,
  backendGuidanceZh: string | null,
): string | null {
  if (backendGuidanceZh) {
    return backendGuidanceZh;
  }
  switch (status) {
    case "not_logged_in":
      return FALLBACK_LOGIN_GUIDANCE_ZH[provider];
    case "not_installed":
      return FALLBACK_INSTALL_GUIDANCE_ZH[provider];
    case "unknown":
      return UNKNOWN_METHOD_GUIDANCE_ZH;
    case "ready":
      return null;
  }
}

function makeDegradedSnapshot(provider: ExternalProviderName, checkedAt: number): ProviderAvailabilitySnapshot {
  return {
    provider,
    displayName: PROVIDER_DISPLAY_NAMES[provider],
    status: "unknown",
    available: false,
    version: null,
    subscriptionBadgeZh: DEFAULT_SUBSCRIPTION_BADGE_ZH,
    statusLabelZh: getProviderStatusLabelZh("unknown"),
    guidanceZh: formatProviderGuidanceZh(provider, "unknown", null),
    checkedAt,
    models: [],
    capabilities: null,
  };
}

/**
 * Whitelist-parses one `agents.bridge.availability` report. Only known-safe
 * fields are read off `raw`; everything else (including any field that is
 * not part of this declared shape) is discarded without being inspected
 * further. Returns `null` when `provider` cannot be trusted.
 */
export function parseProviderAvailabilityReport(
  raw: unknown,
  now: number,
): ProviderAvailabilitySnapshot | null {
  if (!isPlainRecord(raw) || !isExternalProviderName(raw.provider)) {
    return null;
  }
  const provider = raw.provider;
  const status = toStatus(raw.status);
  const backendGuidanceZh =
    sanitizeOptionalString(raw.loginGuidanceZh) ?? sanitizeOptionalString(raw.installGuidanceZh);
  return {
    provider,
    displayName: sanitizeOptionalString(raw.displayName) ?? PROVIDER_DISPLAY_NAMES[provider],
    status,
    available: status === "ready",
    version: sanitizeVersion(raw.version),
    subscriptionBadgeZh: sanitizeOptionalString(raw.subscriptionBadgeZh) ?? DEFAULT_SUBSCRIPTION_BADGE_ZH,
    statusLabelZh: getProviderStatusLabelZh(status),
    guidanceZh: formatProviderGuidanceZh(provider, status, backendGuidanceZh),
    checkedAt: typeof raw.checkedAt === "number" && Number.isFinite(raw.checkedAt) ? raw.checkedAt : now,
    models: [],
    capabilities: null,
  };
}

/**
 * Whitelist-parses one `agents.bridge.catalog` item. A catalog item never
 * carries a version, so `version` is always `null` for this source.
 */
export function parseProviderCatalogItem(raw: unknown, now: number): ProviderAvailabilitySnapshot | null {
  if (!isPlainRecord(raw) || !isExternalProviderName(raw.provider)) {
    return null;
  }
  const provider = raw.provider;
  const status = toStatus(raw.status);
  const backendGuidanceZh = sanitizeOptionalString(raw.guidanceZh);
  return {
    provider,
    displayName: sanitizeOptionalString(raw.displayName) ?? PROVIDER_DISPLAY_NAMES[provider],
    status,
    available: typeof raw.available === "boolean" ? raw.available : status === "ready",
    version: null,
    subscriptionBadgeZh: sanitizeOptionalString(raw.subscriptionBadgeZh) ?? DEFAULT_SUBSCRIPTION_BADGE_ZH,
    statusLabelZh: getProviderStatusLabelZh(status),
    guidanceZh: formatProviderGuidanceZh(provider, status, backendGuidanceZh),
    checkedAt: now,
    models: sanitizeModels(raw.models),
    capabilities: sanitizeCapabilities(raw.capabilities),
  };
}

function messageFromError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (isPlainRecord(error) && typeof error.message === "string") {
    return error.message;
  }
  return typeof error === "string" ? error : "";
}

/** True for a legacy-gateway "this RPC does not exist" rejection, so callers can degrade instead of throwing. */
function isUnknownMethodError(error: unknown): boolean {
  const message = messageFromError(error).toLowerCase();
  if (!message) {
    return false;
  }
  return (
    message.includes("unknown method") ||
    message.includes("method not found") ||
    message.includes("not implemented") ||
    message.includes("unsupported method")
  );
}

function toRequestError(error: unknown): ProviderAvailabilityRequestError {
  if (error instanceof ProviderAvailabilityRequestError) {
    return error;
  }
  if (error instanceof Error) {
    return new ProviderAvailabilityRequestError(error.message);
  }
  return new ProviderAvailabilityRequestError(String(error));
}

function normalizeTtlMs(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : DEFAULT_TTL_MS;
}

interface CacheEntry {
  readonly snapshot: ProviderAvailabilitySnapshot;
  readonly fetchedAt: number;
}

interface CatalogCache {
  readonly snapshots: ReadonlyMap<ExternalProviderName, ProviderAvailabilitySnapshot>;
  readonly fetchedAt: number;
}

/**
 * Read-only client for `agents.bridge.availability` / `agents.bridge.catalog`.
 *
 * - `getProviderAvailability(provider)` prefers, in order: a fresh per-provider
 *   cache entry, then a fresh full-catalog cache entry for that provider,
 *   before issuing a new RPC -- so a recent `getCatalog()` call avoids a
 *   redundant local CLI probe for a provider already covered by it.
 * - Concurrent calls for the same provider (or concurrent `getCatalog()`
 *   calls) share a single in-flight request, so repeated clicks on an engine
 *   menu never fan out into multiple local CLI probes.
 * - `invalidate()` / `invalidate(provider)` force the next call to refetch.
 * - A legacy gateway that does not yet implement these RPCs (an "unknown
 *   method" rejection) degrades to a clear `"unknown"` snapshot per provider
 *   instead of throwing.
 */
export class ProviderAvailabilityClient {
  private readonly ttlMs: number;
  private catalogCache: CatalogCache | null = null;
  private readonly availabilityCache = new Map<ExternalProviderName, CacheEntry>();
  private inflightCatalog: Promise<readonly ProviderAvailabilitySnapshot[]> | null = null;
  private readonly inflightAvailability = new Map<
    ExternalProviderName,
    Promise<ProviderAvailabilitySnapshot>
  >();

  constructor(
    private readonly ports: ProviderAvailabilityClientPorts,
    options: ProviderAvailabilityClientOptions = {},
  ) {
    this.ttlMs = normalizeTtlMs(options.ttlMs);
  }

  private now(): number {
    try {
      const value = this.ports.now?.();
      return typeof value === "number" && Number.isFinite(value) ? value : Date.now();
    } catch {
      return Date.now();
    }
  }

  private isFresh(fetchedAt: number): boolean {
    return this.now() - fetchedAt < this.ttlMs;
  }

  async getProviderAvailability(
    provider: ExternalProviderName,
    options: ProviderAvailabilityRequestOptions = {},
  ): Promise<ProviderAvailabilitySnapshot> {
    if (!isExternalProviderName(provider)) {
      throw new RangeError("Unsupported external provider");
    }
    if (!options.forceRefresh) {
      const cached = this.availabilityCache.get(provider);
      if (cached && this.isFresh(cached.fetchedAt)) {
        return cached.snapshot;
      }
      if (this.catalogCache && this.isFresh(this.catalogCache.fetchedAt)) {
        const fromCatalog = this.catalogCache.snapshots.get(provider);
        if (fromCatalog) {
          return fromCatalog;
        }
      }
      const inflight = this.inflightAvailability.get(provider);
      if (inflight) {
        return inflight;
      }
    }
    const fetchedAt = this.now();
    const request = this.fetchProviderAvailability(provider, fetchedAt);
    this.inflightAvailability.set(provider, request);
    try {
      const snapshot = await request;
      if (this.inflightAvailability.get(provider) === request) {
        this.availabilityCache.set(provider, { snapshot, fetchedAt });
      }
      return snapshot;
    } finally {
      if (this.inflightAvailability.get(provider) === request) {
        this.inflightAvailability.delete(provider);
      }
    }
  }

  private async fetchProviderAvailability(
    provider: ExternalProviderName,
    now: number,
  ): Promise<ProviderAvailabilitySnapshot> {
    let raw: unknown;
    try {
      raw = await this.ports.rpc.request("agents.bridge.availability", { provider });
    } catch (error) {
      if (isUnknownMethodError(error)) {
        return makeDegradedSnapshot(provider, now);
      }
      throw toRequestError(error);
    }
    const reportRaw = isPlainRecord(raw)
      ? raw.provider ?? (Array.isArray(raw.providers) ? raw.providers[0] : undefined)
      : undefined;
    return parseProviderAvailabilityReport(reportRaw, now) ?? makeDegradedSnapshot(provider, now);
  }

  async getCatalog(
    options: ProviderAvailabilityRequestOptions = {},
  ): Promise<readonly ProviderAvailabilitySnapshot[]> {
    if (!options.forceRefresh) {
      if (this.catalogCache && this.isFresh(this.catalogCache.fetchedAt)) {
        return [...this.catalogCache.snapshots.values()];
      }
      if (this.inflightCatalog) {
        return this.inflightCatalog;
      }
    }
    const fetchedAt = this.now();
    const request = this.fetchCatalog(fetchedAt);
    this.inflightCatalog = request;
    try {
      const snapshots = await request;
      // A reconnect (or force-refresh) may have replaced this request while it was pending.
      if (this.inflightCatalog === request) {
        this.setCatalogCache(snapshots, fetchedAt);
      }
      return snapshots;
    } finally {
      if (this.inflightCatalog === request) {
        this.inflightCatalog = null;
      }
    }
  }

  private async fetchCatalog(now: number): Promise<readonly ProviderAvailabilitySnapshot[]> {
    let raw: unknown;
    try {
      raw = await this.ports.rpc.request("agents.bridge.catalog", {});
    } catch (error) {
      if (isUnknownMethodError(error)) {
        return PROBEABLE_EXTERNAL_PROVIDERS.map((provider) => makeDegradedSnapshot(provider, now));
      }
      throw toRequestError(error);
    }
    const items = isPlainRecord(raw) && Array.isArray(raw.items) ? raw.items : [];
    const snapshots: ProviderAvailabilitySnapshot[] = [];
    for (const item of items) {
      const snapshot = parseProviderCatalogItem(item, now);
      if (snapshot) {
        snapshots.push(snapshot);
      }
    }
    return snapshots;
  }

  private setCatalogCache(snapshots: readonly ProviderAvailabilitySnapshot[], fetchedAt: number): void {
    const map = new Map<ExternalProviderName, ProviderAvailabilitySnapshot>();
    for (const snapshot of snapshots) {
      map.set(snapshot.provider, snapshot);
    }
    this.catalogCache = { snapshots: map, fetchedAt };
  }

  /** Clears cached data so the next call refetches. Omit `provider` to clear everything. */
  invalidate(provider?: ExternalProviderName): void {
    // A pending catalog covers every provider, including any single provider just invalidated.
    this.inflightCatalog = null;
    if (provider === undefined) {
      this.catalogCache = null;
      this.inflightAvailability.clear();
      this.availabilityCache.clear();
      return;
    }
    this.inflightAvailability.delete(provider);
    this.availabilityCache.delete(provider);
    if (this.catalogCache && this.catalogCache.snapshots.has(provider)) {
      const map = new Map(this.catalogCache.snapshots);
      map.delete(provider);
      this.catalogCache = { snapshots: map, fetchedAt: this.catalogCache.fetchedAt };
    }
  }
}
