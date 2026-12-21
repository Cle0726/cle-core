import { ContextProvider } from "@lit/context";
import { afterEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import type { UsageRouteData } from "./usage-page.ts";
import "./usage-page.ts";

let host: HTMLDivElement | undefined;
afterEach(() => {
  host?.remove();
});

it.each([390, 820])(
  "lets a keyboard user select a usage session before its Copy control at %dpx",
  async (width) => {
    await page.viewport(width, 900);
    const snapshot = { client: null, connected: false };
    const context = {
      gateway: { snapshot, subscribe: () => () => {} },
      agents: { state: {}, subscribe: () => () => {} },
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
      result: {
        updatedAt: 1,
        sessions: [{ key: "agent:main:sample", label: "Sample review", updatedAt: 1 }],
      } as UsageRouteData["result"],
      costSummary: null,
      providerUsageSummary: null,
      error: null,
    };
    host.append(usage);
    document.body.append(host);

    const copy = page.getByRole("button", { name: "Copy", exact: true });
    await expect.element(copy).toBeVisible();
    (copy.element() as HTMLElement).focus();
    await userEvent.tab({ shift: true });

    const select = page.getByRole("button", { name: "Sample review", exact: true });
    await expect.element(select, { timeout: 1000 }).toHaveFocus();
    await expect.element(select).toHaveAttribute("aria-pressed", "false");
    for (const detail of [{ isComposing: true }, { repeat: true }, { keyCode: 229 }]) {
      select.element().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ...detail }));
    }
    await expect.element(select).toHaveAttribute("aria-pressed", "false");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("button", { name: "Close session details" })).toBeVisible();
    await expect.element(select).toHaveAttribute("aria-pressed", "true");
    await expect.element(select).toHaveFocus();
    await userEvent.keyboard(" ");
    await expect
      .element(page.getByRole("button", { name: "Close session details" }))
      .not.toBeInTheDocument();
    await expect.element(select).toHaveAttribute("aria-pressed", "false");
    await userEvent.tab();
    await expect.element(copy).toHaveFocus();
  },
);
