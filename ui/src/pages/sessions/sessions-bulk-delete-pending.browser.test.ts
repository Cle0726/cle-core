import { ContextProvider } from "@lit/context";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import type { SessionsRouteData } from "./sessions-page.ts";
import "./sessions-page.ts";

let host: HTMLDivElement | undefined;
afterEach(() => {
  host?.remove();
  vi.restoreAllMocks();
});

it.each([390, 820])(
  "doesn't submit duplicate session deletions while the first is pending at %dpx",
  async (width) => {
    await page.viewport(width, 900);
    const key = "agent:main:synthetic-delete-fixture";
    const first = Promise.withResolvers<{ deleted: string[]; errors: string[] }>();
    const deleteMany = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue({ deleted: [key], errors: [] });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const client = { request: vi.fn() } as unknown as GatewayBrowserClient;
    const snapshot = { client, connected: true };
    const subscribe = () => () => {};
    const context = {
      basePath: "",
      gateway: { snapshot, subscribe },
      sessions: { state: { result: null, loading: false }, subscribe, deleteMany },
      agents: { state: {} },
      agentIdentity: { get: () => null, ensure: async () => {}, subscribe },
      agentSelection: { state: {}, subscribe },
      runtimeConfig: { state: {}, subscribe },
      workboard: { state: { cards: [], capturingSessionKeys: new Set() }, subscribe },
    } as unknown as ApplicationContext;
    host = document.createElement("div");
    const provider = new ContextProvider(host, { context: applicationContext });
    provider.setValue(context);
    const sessions = document.createElement("openclaw-sessions-page") as HTMLElement & {
      routeData: SessionsRouteData;
    };
    sessions.routeData = {
      ...snapshot,
      result: {
        ts: 1,
        path: "synthetic",
        defaults: { modelProvider: null, model: null, contextTokens: null },
        count: 1,
        sessions: [{ key, kind: "direct", displayName: "Synthetic session", updatedAt: 1 }],
      },
      error: null,
      expandedSessionKey: null,
      showArchived: false,
    };
    host.append(sessions);
    document.body.append(host);

    const checkbox = page.getByRole("checkbox", { name: "Select session", exact: true });
    await checkbox.click();
    const remove = page.getByRole("button", { name: "Delete", exact: true });
    try {
      await remove.click();
      expect(deleteMany).toHaveBeenCalledOnce();
      const button = remove.element() as HTMLButtonElement;
      expect.soft(button.disabled).toBe(true);
      // Direct dispatch exercises the same handler guard even if a queued event arrives.
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(deleteMany).toHaveBeenCalledOnce();
      expect(confirm).toHaveBeenCalledOnce();

      first.resolve({ deleted: [], errors: ["Synthetic delete refused"] });
      await expect.element(page.getByText("Synthetic delete refused")).toBeVisible();
      await expect.element(remove).toBeEnabled();
      await remove.click();
      expect(deleteMany).toHaveBeenCalledTimes(2);
      await expect.element(checkbox).not.toBeInTheDocument();
    } finally {
      first.resolve({ deleted: [], errors: [] });
    }
  },
);
