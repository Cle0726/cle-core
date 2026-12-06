/**
 * K8-2 read-only UI client for the external-engine gateway queries.
 *
 * The module is intentionally environment-free: all I/O is injected through
 * `AvailabilityRpcTransport`, and every returned value is rebuilt from a
 * strict field allow-list. No browser objects, no built-in modules, no
 * ambient state, and no sensitive fields are part of the public surface.
 */

export interface AvailabilityRpcTransport {
  request(
    method: string,
    params: Readonly<Record<string, unknown>>,
    timeoutMs: number,
  ): Promise<unknown>;
}

export type ExternalAgentProvider = "claude" | "codex" | "antigravity";

export type ExternalAgentStatus = "ready" | "not_installed" | "not_logged_in" | "unknown";

export interface AvailabilityClientOptions {
  readonly rpc: AvailabilityRpcTransport;
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
  readonly now?: () => number;
}

export interface AvailabilityRequestOptions {
  readonly provider?: ExternalAgentProvider;
  readonly timeoutMs?: number;
  readonly forceRefresh?: boolean;
}

export interface ExternalProviderAvailabilityView {
  readonly provider: ExternalAgentProvider;
  readonly displayName: string;
  readonly binaryName: string;
  readonly installed: boolean;
  readonly loggedIn: boolean | null;
  readonly status: ExternalAgentStatus;
  readonly version: string | null;
  readonly subscriptionBadgeZh: string;
  readonly loginGuidanceZh: string | null;
  readonly installGuidanceZh: string | null;
  readonly checkedAt: number;
}

export interface ExternalProviderCatalogItemView {
  readonly id: string;
  readonly provider: ExternalAgentProvider;
  readonly displayName: string;
  readonly available: boolean;
  readonly status: ExternalAgentStatus;
  readonly subscriptionBadgeZh: string;
  readonly guidanceZh: string | null;
}

export interface AvailabilityResponseView {
  readonly providers: readonly ExternalProviderAvailabilityView[];
  readonly provider?: ExternalProviderAvailabilityView;
}

export interface CatalogResponseView {
  readonly items: readonly ExternalProviderCatalogItemView[];
}

export interface ProviderActionView {
  readonly statusLabelZh: string;
  readonly badgeZh: string;
  readonly hintZh: string | null;
  readonly selectable: boolean;
}

export type AvailabilityFailureReason = "unsupported" | "invalid_payload" | "error";

export const AGENTS_BRIDGE_AVAILABILITY_METHODS = Object.freeze({
  availability: "agents.bridge.availability",
  catalog: "agents.bridge.catalog",
} as const);

export const EXTERNAL_AGENT_PROVIDERS = Object.freeze(["claude", "codex", "antigravity"] as const);

export const EXTERNAL_SUBSCRIPTION_BADGE_ZH = "用你自己的订阅" as const;

const EXTERNAL_AGENT_STATUSES = Object.freeze([
  "ready",
  "not_installed",
  "not_logged_in",
  "unknown",
] as const);

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_CACHE_TTL_MS = 30_000;

const STATUS_LABELS_ZH: Readonly<Record<ExternalAgentStatus, string>> = Object.freeze({
  ready: "已就绪",
  not_installed: "未安装",
  not_logged_in: "未登录",
  unknown: "状态未知",
});

const FAILURE_MESSAGES_ZH: Readonly<Record<AvailabilityFailureReason, string>> = Object.freeze({
  unsupported: "当前内核版本暂不支持外部引擎探测接口",
  invalid_payload: "外部引擎状态数据格式异常，请稍后重试",
  error: "暂时无法检查外部引擎状态，请稍后重试",
});

const INSTALL_HINT_ZH = "请先安装对应的本机命令行工具，然后重新检查状态。";
const LOGIN_HINT_ZH = "请先使用你自己的订阅登录对应的本机引擎，然后重新检查状态。";

const UNSUPPORTED_PATTERNS: readonly string[] = Object.freeze([
  "unknown method",
  "method not found",
  "not found",
  "not implemented",
  "unsupported",
  "method_not_found",
  "methodnotfound",
  "method unavailable",
]);

export class AvailabilityClientError extends Error {
  readonly reason: AvailabilityFailureReason;
  readonly messageZh: string;

  constructor(reason: AvailabilityFailureReason, messageZh: string) {
    super(messageZh);
    this.name = "AvailabilityClientError";
    this.reason = reason;
    this.messageZh = messageZh;
  }
}

function failure(reason: AvailabilityFailureReason): AvailabilityClientError {
  return new AvailabilityClientError(reason, FAILURE_MESSAGES_ZH[reason]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProvider(value: unknown): value is ExternalAgentProvider {
  return (
    typeof value === "string" && (EXTERNAL_AGENT_PROVIDERS as readonly string[]).includes(value)
  );
}

function isStatus(value: unknown): value is ExternalAgentStatus {
  return (
    typeof value === "string" && (EXTERNAL_AGENT_STATUSES as readonly string[]).includes(value)
  );
}

function readNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function readNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readBadge(value: unknown): string {
  return readNonEmptyString(value) ?? EXTERNAL_SUBSCRIPTION_BADGE_ZH;
}

function readFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseAvailabilityView(value: unknown): ExternalProviderAvailabilityView | null {
  if (!isRecord(value)) {
    return null;
  }
  if (!isProvider(value.provider) || !isStatus(value.status)) {
    return null;
  }
  if (typeof value.displayName !== "string" || typeof value.binaryName !== "string") {
    return null;
  }
  if (typeof value.installed !== "boolean") {
    return null;
  }
  if (value.loggedIn !== null && typeof value.loggedIn !== "boolean") {
    return null;
  }
  const checkedAt = readFiniteNumber(value.checkedAt);
  if (checkedAt === null) {
    return null;
  }
  return Object.freeze({
    provider: value.provider,
    displayName: value.displayName,
    binaryName: value.binaryName,
    installed: value.installed,
    loggedIn: value.loggedIn,
    status: value.status,
    version: readNullableString(value.version),
    subscriptionBadgeZh: readBadge(value.subscriptionBadgeZh),
    loginGuidanceZh: readNullableString(value.loginGuidanceZh),
    installGuidanceZh: readNullableString(value.installGuidanceZh),
    checkedAt,
  });
}

function parseCatalogView(value: unknown): ExternalProviderCatalogItemView | null {
  if (!isRecord(value)) {
    return null;
  }
  if (!isProvider(value.provider) || !isStatus(value.status)) {
    return null;
  }
  if (typeof value.id !== "string" || typeof value.displayName !== "string") {
    return null;
  }
  if (typeof value.available !== "boolean") {
    return null;
  }
  return Object.freeze({
    id: value.id,
    provider: value.provider,
    displayName: value.displayName,
    available: value.available,
    status: value.status,
    subscriptionBadgeZh: readBadge(value.subscriptionBadgeZh),
    guidanceZh: readNullableString(value.guidanceZh),
  });
}

export function parseAvailabilityResponse(raw: unknown): AvailabilityResponseView | null {
  if (!isRecord(raw) || !Array.isArray(raw.providers)) {
    return null;
  }
  const providers: ExternalProviderAvailabilityView[] = [];
  for (const entry of raw.providers) {
    const parsed = parseAvailabilityView(entry);
    if (parsed) {
      providers.push(parsed);
    }
  }
  const topProvider = parseAvailabilityView(raw.provider);
  const view: AvailabilityResponseView = topProvider
    ? { provider: topProvider, providers: Object.freeze(providers) }
    : { providers: Object.freeze(providers) };
  return Object.freeze(view);
}

export function parseCatalogResponse(raw: unknown): CatalogResponseView | null {
  if (!isRecord(raw) || !Array.isArray(raw.items)) {
    return null;
  }
  const items: ExternalProviderCatalogItemView[] = [];
  for (const entry of raw.items) {
    const parsed = parseCatalogView(entry);
    if (parsed) {
      items.push(parsed);
    }
  }
  return Object.freeze({ items: Object.freeze(items) });
}

export function formatProviderStatusZh(status: ExternalAgentStatus): string {
  return STATUS_LABELS_ZH[status] ?? STATUS_LABELS_ZH.unknown;
}

export function describeProviderActionZh(
  item: ExternalProviderAvailabilityView | ExternalProviderCatalogItemView,
): ProviderActionView {
  const genericGuidance = "guidanceZh" in item ? readNonEmptyString(item.guidanceZh) : null;
  let hintZh: string | null = null;
  if (item.status === "not_installed") {
    const installGuidance =
      "installGuidanceZh" in item ? readNonEmptyString(item.installGuidanceZh) : null;
    hintZh = installGuidance ?? genericGuidance ?? INSTALL_HINT_ZH;
  } else if (item.status === "not_logged_in") {
    const loginGuidance =
      "loginGuidanceZh" in item ? readNonEmptyString(item.loginGuidanceZh) : null;
    hintZh = loginGuidance ?? genericGuidance ?? LOGIN_HINT_ZH;
  } else if (item.status === "unknown") {
    hintZh = genericGuidance;
  }
  return Object.freeze({
    statusLabelZh: formatProviderStatusZh(item.status),
    badgeZh: readNonEmptyString(item.subscriptionBadgeZh) ?? EXTERNAL_SUBSCRIPTION_BADGE_ZH,
    hintZh,
    selectable: item.status === "ready",
  });
}

function collectErrorText(value: unknown, depth: number, sink: string[]): void {
  if (depth > 2 || value === null || value === undefined) {
    return;
  }
  if (typeof value === "string") {
    sink.push(value);
    return;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    return;
  }
  const record = value as Record<string, unknown>;
  for (const key of ["message", "name", "code", "error", "reason"]) {
    const part = record[key];
    if (typeof part === "string") {
      sink.push(part);
    } else if (typeof part === "object" && part !== null && !Array.isArray(part)) {
      collectErrorText(part, depth + 1, sink);
    }
  }
}

function isUnsupportedError(error: unknown): boolean {
  const parts: string[] = [];
  collectErrorText(error, 0, parts);
  const haystack = parts.join(" ").toLowerCase();
  return UNSUPPORTED_PATTERNS.some((pattern) => haystack.includes(pattern));
}

function toFailure(error: unknown): AvailabilityClientError {
  if (error instanceof AvailabilityClientError) {
    return error;
  }
  return failure(isUnsupportedError(error) ? "unsupported" : "error");
}

async function requestPayload(
  rpc: AvailabilityRpcTransport,
  method: string,
  params: Readonly<Record<string, unknown>>,
  timeoutMs: number,
): Promise<unknown> {
  try {
    return await rpc.request(method, params, timeoutMs);
  } catch (error) {
    throw toFailure(error);
  }
}

function buildParams(
  options: AvailabilityRequestOptions | undefined,
): Readonly<Record<string, unknown>> {
  const params: Record<string, unknown> = {};
  if (options?.provider !== undefined) {
    params.provider = options.provider;
  }
  if (options?.timeoutMs !== undefined) {
    params.timeoutMs = options.timeoutMs;
  }
  return params;
}

function availabilityForProvider(
  response: AvailabilityResponseView,
  provider: ExternalAgentProvider,
): AvailabilityResponseView {
  const matched =
    response.provider?.provider === provider
      ? response.provider
      : response.providers.find((candidate) => candidate.provider === provider);
  const providers: readonly ExternalProviderAvailabilityView[] = Object.freeze(
    matched ? [matched] : [],
  );
  return matched ? Object.freeze({ provider: matched, providers }) : Object.freeze({ providers });
}

function catalogForProvider(
  response: CatalogResponseView,
  provider: ExternalAgentProvider,
): CatalogResponseView {
  const items: readonly ExternalProviderCatalogItemView[] = Object.freeze(
    response.items.filter((item) => item.provider === provider),
  );
  return Object.freeze({ items });
}

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAt: number;
}

export interface AvailabilityClient {
  getAvailability(options?: AvailabilityRequestOptions): Promise<AvailabilityResponseView>;
  getCatalog(options?: AvailabilityRequestOptions): Promise<CatalogResponseView>;
  invalidate(): void;
}

export function createAgentsBridgeAvailabilityClient(
  options: AvailabilityClientOptions,
): AvailabilityClient {
  const rpc = options.rpc;
  const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const now = options.now ?? (() => Date.now());

  const availabilityCache = new Map<string, CacheEntry<AvailabilityResponseView>>();
  const catalogCache = new Map<string, CacheEntry<CatalogResponseView>>();
  const availabilityInflight = new Map<string, Promise<AvailabilityResponseView>>();
  const catalogInflight = new Map<string, Promise<CatalogResponseView>>();

  function getFresh<T>(
    cache: Map<string, CacheEntry<T>>,
    key: string,
    current: number,
  ): T | undefined {
    const entry = cache.get(key);
    if (!entry) {
      return undefined;
    }
    if (entry.expiresAt > current) {
      return entry.value;
    }
    cache.delete(key);
    return undefined;
  }

  function store<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T): void {
    if (cacheTtlMs <= 0) {
      return;
    }
    cache.set(key, { value, expiresAt: now() + cacheTtlMs });
  }

  function resolveTimeout(requestOptions: AvailabilityRequestOptions | undefined): number {
    return requestOptions?.timeoutMs ?? defaultTimeoutMs;
  }

  async function getAvailability(
    requestOptions: AvailabilityRequestOptions | undefined = {},
  ): Promise<AvailabilityResponseView> {
    const provider = requestOptions.provider;
    const key = provider ?? "all";
    const current = now();

    if (!requestOptions.forceRefresh) {
      const direct = getFresh(availabilityCache, key, current);
      if (direct) {
        return direct;
      }
      if (provider !== undefined) {
        const all = getFresh(availabilityCache, "all", current);
        if (all) {
          const view = availabilityForProvider(all, provider);
          store(availabilityCache, key, view);
          return view;
        }
      }
    }

    const pending = availabilityInflight.get(key);
    if (pending) {
      return await pending;
    }

    const requestPromise = (async () => {
      try {
        const raw = await requestPayload(
          rpc,
          AGENTS_BRIDGE_AVAILABILITY_METHODS.availability,
          buildParams(requestOptions),
          resolveTimeout(requestOptions),
        );
        const parsed = parseAvailabilityResponse(raw);
        if (!parsed) {
          throw failure("invalid_payload");
        }
        const view = provider === undefined ? parsed : availabilityForProvider(parsed, provider);
        store(availabilityCache, key, view);
        return view;
      } catch (error) {
        availabilityCache.delete(key);
        throw toFailure(error);
      }
    })();
    availabilityInflight.set(key, requestPromise);

    try {
      return await requestPromise;
    } finally {
      if (availabilityInflight.get(key) === requestPromise) {
        availabilityInflight.delete(key);
      }
    }
  }

  async function getCatalog(
    requestOptions: AvailabilityRequestOptions | undefined = {},
  ): Promise<CatalogResponseView> {
    const provider = requestOptions.provider;
    const key = provider ?? "all";
    const current = now();

    if (!requestOptions.forceRefresh) {
      const direct = getFresh(catalogCache, key, current);
      if (direct) {
        return direct;
      }
      if (provider !== undefined) {
        const all = getFresh(catalogCache, "all", current);
        if (all) {
          const view = catalogForProvider(all, provider);
          store(catalogCache, key, view);
          return view;
        }
      }
    }

    const pending = catalogInflight.get(key);
    if (pending) {
      return await pending;
    }

    const requestPromise = (async () => {
      try {
        const raw = await requestPayload(
          rpc,
          AGENTS_BRIDGE_AVAILABILITY_METHODS.catalog,
          buildParams(requestOptions),
          resolveTimeout(requestOptions),
        );
        const parsed = parseCatalogResponse(raw);
        if (!parsed) {
          throw failure("invalid_payload");
        }
        const view = provider === undefined ? parsed : catalogForProvider(parsed, provider);
        store(catalogCache, key, view);
        return view;
      } catch (error) {
        catalogCache.delete(key);
        throw toFailure(error);
      }
    })();
    catalogInflight.set(key, requestPromise);

    try {
      return await requestPromise;
    } finally {
      if (catalogInflight.get(key) === requestPromise) {
        catalogInflight.delete(key);
      }
    }
  }

  function invalidate(): void {
    availabilityCache.clear();
    catalogCache.clear();
  }

  return Object.freeze({ getAvailability, getCatalog, invalidate });
}
