/* @vitest-environment jsdom */
import { ContextProvider } from "@lit/context";
import type { LitElement } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import {
  applicationContext,
  type ApplicationContext,
  type ApplicationGatewaySnapshot,
} from "../../app/context.ts";
import type { UsageRouteData } from "./usage-page.ts";
import "./usage-page.ts";

type TestPage = LitElement & {
  routeData: UsageRouteData;
  usageResult: UsageRouteData["result"];
  usageLoading: boolean;
  usageError: string | null;
  loadUsage: () => Promise<void>;
};

const query: UsageRouteData["query"] = {
  startDate: "2026-11-30",
  endDate: "2026-12-01",
  scope: "family",
  timeZone: "local",
  agentId: null,
};
// Cast at the wire boundary: older gateways can omit a field the current type requires.
const responseWithoutSessions = Object.freeze({ updatedAt: 123 }) as UsageRouteData["result"];

let host: HTMLDivElement | undefined;

function mountUsage(options: {
  routeResult: UsageRouteData["result"];
  request?: (method: string, params?: unknown) => Promise<unknown>;
}): TestPage {
  const connected = Boolean(options.request);
  const client = options.request
    ? ({ request: options.request } as Pick<
        GatewayBrowserClient,
        "request"
      > as GatewayBrowserClient)
    : null;
  const snapshot = { client, connected } satisfies Pick<
    ApplicationGatewaySnapshot,
    "client" | "connected"
  >;
  const context = {
    gateway: { snapshot, subscribe: () => () => {} },
    agents: { state: {}, ensureList: async () => {}, subscribe: () => () => {} },
  } as unknown as ApplicationContext;
  host = document.createElement("div");
  const provider = new ContextProvider(host, { context: applicationContext });
  provider.setValue(context);
  const page = document.createElement("openclaw-usage-page") as TestPage;
  page.routeData = {
    ...snapshot,
    query,
    result: options.routeResult,
    costSummary: null,
    providerUsageSummary: null,
    error: null,
  };
  host.append(page);
  document.body.append(host);
  return page;
}

afterEach(() => {
  host?.remove();
  host = undefined;
});

async function expectEmptyUsage(page: TestPage): Promise<void> {
  await page.updateComplete; // A render-time TypeError rejects this, even without usageError.
  expect(page.usageResult).toEqual({ updatedAt: 123, sessions: [] });
  expect(page.usageLoading).toBe(false);
  expect(page.usageError).toBeNull();
  expect(page.querySelector(".callout.danger")).toBeNull();
  expect(page.querySelector(".usage-empty-state")).not.toBeNull();
}

describe("native UsagePage with a response missing sessions", () => {
  it("normalizes hydrated route data before rendering without a gateway refresh", async () => {
    const page = mountUsage({ routeResult: responseWithoutSessions });
    await expectEmptyUsage(page);
  });

  it("normalizes a fresh sessions.usage RPC response before rendering", async () => {
    const request = vi.fn(async (method: string) => {
      switch (method) {
        case "sessions.usage":
          return responseWithoutSessions;
        case "usage.cost":
        case "usage.status":
          return null;
        default:
          throw new Error(`Unexpected usage request: ${method}`);
      }
    });
    const page = mountUsage({ routeResult: null, request });
    await page.updateComplete;
    expect(request).not.toHaveBeenCalled();
    // Click the real refresh control, using a call-through spy only to await the request.
    const loadUsage = vi.spyOn(page, "loadUsage");
    page.querySelector<HTMLButtonElement>("button.btn--sm.primary")!.click();
    expect(loadUsage).toHaveBeenCalledOnce();
    await loadUsage.mock.results[0]?.value;
    expect(request).toHaveBeenCalledWith(
      "sessions.usage",
      expect.objectContaining({ startDate: query.startDate, endDate: query.endDate }),
    );
    await expectEmptyUsage(page);
  });
});
