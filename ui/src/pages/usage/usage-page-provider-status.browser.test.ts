import { ContextProvider } from "@lit/context";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import type { ProviderUsageSummary } from "./data-types.ts";
import type { UsageRouteData } from "./usage-page.ts";
import "./usage-page.ts";

let host: HTMLDivElement | undefined;
afterEach(() => {
  host?.remove();
});

function providerStatus(displayName: string): ProviderUsageSummary {
  return {
    updatedAt: 0,
    providers: [{ provider: "openrouter", displayName, windows: [] }],
  };
}

it.each([390, 820])(
  "keeps the usage page responsive during a slow provider refresh at %dpx",
  async (width) => {
    await page.viewport(width, 900);
    const first = Promise.withResolvers<ProviderUsageSummary>();
    const second = Promise.withResolvers<ProviderUsageSummary>();
    const status = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const result = { updatedAt: 123, sessions: [] } as unknown as UsageRouteData["result"];
    const request = vi.fn(async (method: string) => {
      if (method === "sessions.usage") {
        return result;
      }
      if (method === "usage.cost") {
        return null;
      }
      if (method === "usage.status") {
        return status();
      }
      throw new Error(`Unexpected usage request: ${method}`);
    });
    const client = { request } as unknown as GatewayBrowserClient;
    const snapshot = { client, connected: true };
    const context = {
      gateway: { snapshot, subscribe: () => () => {} },
      agents: { state: {}, ensureList: async () => {}, subscribe: () => () => {} },
    } as unknown as ApplicationContext;

    host = document.createElement("div");
    const provider = new ContextProvider(host, { context: applicationContext });
    provider.setValue(context);
    const usage = document.createElement("openclaw-usage-page") as HTMLElement & {
      routeData: UsageRouteData;
    };
    usage.routeData = {
      ...snapshot,
      query: {
        startDate: "2026-12-01",
        endDate: "2026-12-20",
        scope: "family",
        timeZone: "local",
        agentId: null,
      },
      result,
      costSummary: null,
      providerUsageSummary: null,
      error: null,
    };
    host.append(usage);
    document.body.append(host);

    const refresh = page.getByRole("button", { name: "Refresh", exact: true }).first();
    try {
      await refresh.click();
      expect(status).toHaveBeenCalledTimes(1);
      await expect.element(refresh).toBeEnabled();
      await refresh.click();
      expect(status).toHaveBeenCalledTimes(2);
      second.resolve(providerStatus("Current provider snapshot"));
      await expect.element(page.getByText("Current provider snapshot")).toBeVisible();
      first.resolve(providerStatus("Obsolete provider snapshot"));
      // Give the old provider promise and Lit's next update a browser turn.
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
      await expect.element(page.getByText("Obsolete provider snapshot")).not.toBeInTheDocument();
      await expect.element(page.getByText("Current provider snapshot")).toBeVisible();
    } finally {
      first.resolve(providerStatus("Cleanup provider"));
      second.resolve(providerStatus("Cleanup provider"));
    }
  },
);
