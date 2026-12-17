/**
 * K6/K8-2 agents-bridge availability boot: wires `availability-client.ts` into
 * `window.Pinkie.agentsBridgeAvailability` with a lazy gateway transport reading
 * `window.__laolaoSidebar.gwRequest` at call time (zero network calls at boot).
 *
 * Non-destructive: respects any existing `window.Pinkie.agentsBridgeAvailability`
 * owner and stays inert when `Pinkie` is non-object or already owns the slot.
 */
import {
  AGENTS_BRIDGE_AVAILABILITY_METHODS,
  AvailabilityClientError,
  EXTERNAL_AGENT_PROVIDERS,
  EXTERNAL_SUBSCRIPTION_BADGE_ZH,
  createAgentsBridgeAvailabilityClient,
  describeProviderActionZh,
  formatProviderStatusZh,
  parseAvailabilityResponse,
  parseCatalogResponse,
  type AvailabilityClient,
  type AvailabilityClientOptions,
  type AvailabilityRpcTransport,
} from "./availability-client.ts";

export type AgentsBridgeAvailabilityTarget = Record<string, unknown>;

interface SidebarRpcLike {
  gwRequest?: (
    method: string,
    params: Readonly<Record<string, unknown>>,
    timeoutMs: number,
  ) => Promise<unknown>;
}

export interface AgentsBridgeAvailabilityApi {
  readonly METHODS: typeof AGENTS_BRIDGE_AVAILABILITY_METHODS;
  readonly PROVIDERS: typeof EXTERNAL_AGENT_PROVIDERS;
  readonly SUBSCRIPTION_BADGE_ZH: typeof EXTERNAL_SUBSCRIPTION_BADGE_ZH;
  readonly AvailabilityClientError: typeof AvailabilityClientError;
  readonly client: AvailabilityClient;
  readonly createClient: (options: AvailabilityClientOptions) => AvailabilityClient;
  readonly parseAvailabilityResponse: typeof parseAvailabilityResponse;
  readonly parseCatalogResponse: typeof parseCatalogResponse;
  readonly formatProviderStatusZh: typeof formatProviderStatusZh;
  readonly describeProviderActionZh: typeof describeProviderActionZh;
}

function asObject(value: unknown): Record<string, unknown> | null | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  return typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function createSidebarTransport(target: AgentsBridgeAvailabilityTarget): AvailabilityRpcTransport {
  return {
    request(method, params, timeoutMs) {
      const sidebar = Reflect.get(target, "__laolaoSidebar") as SidebarRpcLike | undefined;
      if (typeof sidebar?.gwRequest === "function") {
        return sidebar.gwRequest(method, params, timeoutMs);
      }
      return Promise.reject(new Error("Gateway sidebar RPC unavailable"));
    },
  };
}

/** Installs `Pinkie.agentsBridgeAvailability`. Returns null if already owned or invalid. */
export function installAgentsBridgeAvailability(
  target: AgentsBridgeAvailabilityTarget = globalThis as unknown as AgentsBridgeAvailabilityTarget,
): AgentsBridgeAvailabilityApi | null {
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null || pinkieIn?.agentsBridgeAvailability) {
    return null;
  }
  const client = createAgentsBridgeAvailabilityClient({
    rpc: createSidebarTransport(target),
  });
  const api: AgentsBridgeAvailabilityApi = Object.freeze({
    METHODS: AGENTS_BRIDGE_AVAILABILITY_METHODS,
    PROVIDERS: EXTERNAL_AGENT_PROVIDERS,
    SUBSCRIPTION_BADGE_ZH: EXTERNAL_SUBSCRIPTION_BADGE_ZH,
    AvailabilityClientError,
    client,
    createClient: createAgentsBridgeAvailabilityClient,
    parseAvailabilityResponse,
    parseCatalogResponse,
    formatProviderStatusZh,
    describeProviderActionZh,
  });
  const pinkie = pinkieIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  if (!Object.isExtensible(pinkie)) {
    return null;
  }
  pinkie.agentsBridgeAvailability = api;
  return api;
}
