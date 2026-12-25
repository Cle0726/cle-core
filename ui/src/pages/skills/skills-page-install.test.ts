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
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-laolao-mode");
  if (original) {
    Object.defineProperty(window, SIDEBAR_PUBLISH_KEY, original);
  } else {
    delete target[SIDEBAR_PUBLISH_KEY];
  }
});

async function mount(
  client?: { request: ReturnType<typeof vi.fn> },
  beforeFirstRender?: (page: HTMLElement) => void,
) {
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
  beforeFirstRender?.(page);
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

describe("skills page host compatibility", () => {
  it("localizes host-rendered status tabs after a rerender without changing counts or user data", async () => {
    vi.stubGlobal("Pinkie", {});
    document.documentElement.dataset.laolaoMode = "project";
    const { page } = await mount();
    const tabs = document.createElement("div");
    tabs.className = "agent-tabs";
    const button = document.createElement("button");
    const count = document.createElement("span");
    count.textContent = "4";
    button.append("All", count);
    tabs.append(button);
    const skillName = document.createElement("strong");
    skillName.textContent = "All";
    page.append(tabs, skillName);
    await vi.waitFor(() => expect(button.textContent).toBe("全部4"));
    expect(button.lastElementChild).toBe(count);
    button.firstChild!.nodeValue = "Ready";
    await vi.waitFor(() => expect(button.textContent).toBe("可用4"));
    expect(skillName.textContent).toBe("All");

    page.remove();
    button.textContent = "Disabled";
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(button.textContent).toBe("Disabled");
  });

  it("localizes host-rendered ClawHub accessible names on insert and rerender only on the skills page", async () => {
    vi.stubGlobal("Pinkie", {});
    document.documentElement.dataset.laolaoMode = "project";
    const { page } = await mount();
    const toolbar = document.createElement("div");
    const catalog = document.createElement("button");
    catalog.setAttribute("aria-label", "ClawHub");
    catalog.textContent = "My ClawHub skill";
    toolbar.append(catalog);
    const outside = catalog.cloneNode(true) as HTMLElement;
    page.after(outside);
    page.append(toolbar);

    await vi.waitFor(() => expect(catalog.getAttribute("aria-label")).toBe("技能库"));
    expect(catalog.textContent).toBe("My ClawHub skill");
    expect(outside.getAttribute("aria-label")).toBe("ClawHub");

    catalog.setAttribute("aria-label", "My ClawHub skill");
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(catalog.getAttribute("aria-label")).toBe("My ClawHub skill");
    catalog.setAttribute("aria-label", "ClawHub");
    await vi.waitFor(() => expect(catalog.getAttribute("aria-label")).toBe("技能库"));

    page.remove();
    catalog.setAttribute("aria-label", "ClawHub");
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(catalog.getAttribute("aria-label")).toBe("ClawHub");
  });

  it("mounts a working isolated card through Pinkie.skillInstall without duplicating the route card", async () => {
    const ns: { skillInstall?: { mount(target: HTMLElement): void } } = {};
    vi.stubGlobal("Pinkie", ns);
    document.documentElement.dataset.laolaoMode = "project";
    const { page } = await mount();
    const gwRequest = vi.fn().mockResolvedValueOnce(preview).mockResolvedValue({ ok: true });
    target[SIDEBAR_PUBLISH_KEY] = { gwRequest };
    expect(ns.skillInstall?.mount).toBeTypeOf("function");
    ns.skillInstall!.mount(page);
    const host = document.createElement("div");
    page.before(host);
    ns.skillInstall!.mount(host);
    ns.skillInstall!.mount(host);
    await vi.waitFor(() => expect(host.querySelectorAll(".pk-skill-install")).toHaveLength(1));
    const input = host.querySelector<HTMLInputElement>(".pk-skill-install__url")!;
    input.value = url;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    host.querySelector<HTMLButtonElement>(".pk-skill-install__preview")!.click();
    await vi.waitFor(() =>
      expect(host.querySelectorAll(".pk-skill-install__pick")).toHaveLength(1),
    );
    expect(gwRequest).toHaveBeenCalledExactlyOnceWith(
      "pinkie.skills.installPreview",
      { url },
      120_000,
    );
    expect(page.querySelectorAll(".pk-skill-install")).toHaveLength(1);
    host.remove();
    await vi.waitFor(() =>
      expect(gwRequest).toHaveBeenCalledWith(
        "pinkie.skills.installCancel",
        { token: "fixture" },
        120_000,
      ),
    );
  });

  it("does not append a duplicate if a host calls mount before the first Lit render", async () => {
    const ns: { skillInstall?: { mount(target: HTMLElement): unknown } } = {};
    vi.stubGlobal("Pinkie", ns);
    document.documentElement.dataset.laolaoMode = "project";
    const { page } = await mount(undefined, (route) => ns.skillInstall!.mount(route));
    expect(page.querySelectorAll("pk-skill-install-card")).toHaveLength(1);
    expect(page.querySelectorAll(".pk-skill-install")).toHaveLength(1);
  });

  it("leaves an existing installer and its rerender handling alone", async () => {
    const installer = { mount: vi.fn() };
    const ns = { skillInstall: installer };
    vi.stubGlobal("Pinkie", ns);
    document.documentElement.dataset.laolaoMode = "project";
    const { page } = await mount();
    const tabs = document.createElement("div");
    tabs.className = "agent-tabs";
    const button = document.createElement("button");
    button.textContent = "Ready";
    tabs.append(button);
    page.append(tabs);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(ns.skillInstall).toBe(installer);
    expect(button.textContent).toBe("Ready");
  });
});
