/* @vitest-environment jsdom */
import { ContextProvider } from "@lit/context";
import type { LitElement } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import { SIDEBAR_PUBLISH_KEY } from "../../lib/sidebar-publish/sidebar-publish.ts";
import "./skills-page.ts";

const target = window as unknown as Record<string, unknown>;
const original = Object.getOwnPropertyDescriptor(window, SIDEBAR_PUBLISH_KEY);
const subscribe = () => () => {};
const url = "https://github.com/synthetic/demo";
const preview = { token: "fixture", files: [{ path: "SKILL.md" }], skills: [{ name: "demo" }] };

afterEach(() => {
  document.body.replaceChildren();
  if (original) {
    Object.defineProperty(window, SIDEBAR_PUBLISH_KEY, original);
  } else {
    delete target[SIDEBAR_PUBLISH_KEY];
  }
});

async function mount(client?: { request: ReturnType<typeof vi.fn> }) {
  const host = document.createElement("div");
  const provider = new ContextProvider(host, { context: applicationContext });
  provider.setValue({
    basePath: "",
    gateway: { snapshot: { connected: Boolean(client), client: client ?? null }, subscribe },
    agents: { state: { agentsList: null, agentsLoading: false, agentsError: null }, subscribe },
  } as unknown as ApplicationContext);
  const page = document.createElement("openclaw-skills-page") as LitElement & {
    routeData: {
      connected: boolean;
      selectedAgentId: null;
      agentsList: null;
      report: null;
      error: string;
    };
  };
  page.routeData = {
    connected: false,
    selectedAgentId: null,
    agentsList: null,
    report: null,
    error: "fixture",
  };
  host.append(page);
  document.body.append(host);
  await page.updateComplete;
  const card = page.querySelector<LitElement>("pk-skill-install-card")!;
  await card.updateComplete;
  const input = card.querySelector<HTMLInputElement>(".pk-skill-install__url")!;
  input.value = url;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await card.updateComplete;
  return { page, card };
}

describe("skills page install transport", () => {
  it.each(["legacy", "native"])(
    "previews through the current %s sidebar request contract when page route data is disconnected",
    async (owner) => {
      const stale = vi.fn();
      target[SIDEBAR_PUBLISH_KEY] = { gwRequest: stale };
      const { card } = await mount();
      const gwRequest = vi.fn().mockResolvedValueOnce(preview).mockResolvedValue({ ok: true });
      const sidebar = { owner, gwRequest };
      target[SIDEBAR_PUBLISH_KEY] = sidebar;
      card.querySelector<HTMLButtonElement>(".pk-skill-install__preview")!.click();
      await vi.waitFor(() =>
        expect(card.querySelectorAll(".pk-skill-install__pick")).toHaveLength(1),
      );
      expect(stale).not.toHaveBeenCalled();
      expect(gwRequest).toHaveBeenCalledExactlyOnceWith(
        "pinkie.skills.installPreview",
        { url },
        120_000,
      );
      expect(gwRequest.mock.contexts[0]).toBe(sidebar);
      expect(card.querySelector<HTMLButtonElement>(".pk-skill-install__confirm")!.hidden).toBe(
        false,
      );

      card.querySelector<HTMLButtonElement>(".pk-skill-install__cancel")!.click();
      await vi.waitFor(() =>
        expect(card.querySelectorAll(".pk-skill-install__pick")).toHaveLength(0),
      );
      expect(gwRequest.mock.calls).toEqual([
        ["pinkie.skills.installPreview", { url }, 120_000],
        ["pinkie.skills.installCancel", { token: "fixture" }, 120_000],
      ]);
    },
  );

  it("uses the live connected gateway if there is no sidebar request owner", async () => {
    delete target[SIDEBAR_PUBLISH_KEY];
    const request = vi.fn().mockResolvedValueOnce(preview).mockResolvedValue({ ok: true });
    const { card } = await mount({ request });
    card.querySelector<HTMLButtonElement>(".pk-skill-install__preview")!.click();
    await vi.waitFor(() =>
      expect(card.querySelectorAll(".pk-skill-install__pick")).toHaveLength(1),
    );
    expect(request).toHaveBeenCalledExactlyOnceWith("pinkie.skills.installPreview", { url });
  });

  it("never retries a rejected sidebar request through the direct client", async () => {
    const gwRequest = vi.fn().mockRejectedValue(new Error("fixture rejected"));
    target[SIDEBAR_PUBLISH_KEY] = { gwRequest };
    const request = vi.fn();
    const { card } = await mount({ request });
    card.querySelector<HTMLButtonElement>(".pk-skill-install__preview")!.click();
    await vi.waitFor(() =>
      expect(card.querySelector(".pk-skill-install__status")?.textContent).toContain(
        "fixture rejected",
      ),
    );
    expect(gwRequest).toHaveBeenCalledExactlyOnceWith(
      "pinkie.skills.installPreview",
      { url },
      120_000,
    );
    expect(request).not.toHaveBeenCalled();
    expect(card.querySelector<HTMLButtonElement>(".pk-skill-install__confirm")!.hidden).toBe(true);
  });

  it("keeps a genuine disconnection blocked when neither request owner exists", async () => {
    delete target[SIDEBAR_PUBLISH_KEY];
    const { card } = await mount();
    card.querySelector<HTMLButtonElement>(".pk-skill-install__preview")!.click();
    await vi.waitFor(() =>
      expect(card.querySelector(".pk-skill-install__status")?.textContent).toContain(
        "还没连上碧琪",
      ),
    );
    expect(card.querySelector<HTMLButtonElement>(".pk-skill-install__confirm")!.hidden).toBe(true);
  });
});
