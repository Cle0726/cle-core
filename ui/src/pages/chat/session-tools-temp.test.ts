import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionToolsKit, isTemp, type SessionToolsTarget } from "./session-tools-kit.ts";
import { createTempSessions } from "./session-tools-temp.ts";

const host = window as unknown as SessionToolsTarget;
const TEMP = "agent:main:dashboard:temp-0f2c4a1e-1111-4222-8333-444455556666";
const SIDEBAR = "__laolaoSidebar";
const TOAST = "__laolaoToast";
const LIST = "PinkieSessionList";

const goTo = (key: string) => window.history.replaceState(null, "", `/chat?session=${key}`);
const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe("session tools kit", () => {
  afterEach(() => {
    delete host[SIDEBAR];
    delete host[TOAST];
  });

  it("recognises temp keys", () => {
    expect(isTemp(TEMP)).toBe(true);
    expect(isTemp("agent:main:main")).toBe(false);
  });

  it("rejects requests while the sidebar gateway is missing, then uses it once present", async () => {
    const kit = createSessionToolsKit(host);
    await expect(kit.request("x")).rejects.toThrow("网关未连接");
    const gwRequest = vi.fn(async () => ({ ok: false, error: "不行" }));
    host[SIDEBAR] = { gwRequest };
    await expect(kit.rpcOk("x", { a: 1 })).rejects.toThrow("不行");
    expect(gwRequest).toHaveBeenCalledWith("x", { a: 1 }, 20_000);
  });

  it("toasts through __laolaoToast, else the sidebar toast", () => {
    const kit = createSessionToolsKit(host);
    const sidebarToast = vi.fn();
    host[SIDEBAR] = { toast: sidebarToast };
    kit.toast("a");
    expect(sidebarToast).toHaveBeenCalledWith("a");
    const own = vi.fn();
    host[TOAST] = own;
    kit.toast("b");
    expect(own).toHaveBeenCalledWith("b");
  });
});

describe("H1 temp sessions", () => {
  let dispose: (() => void) | null = null;
  let gwRequest: ReturnType<typeof vi.fn>;
  let navigateSession: ReturnType<typeof vi.fn>;
  let invalidate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    goTo("agent:main:main");
    gwRequest = vi.fn(async (method: string) => {
      if (method === "pinkie.session.temp.create") {
        return { ok: true, key: TEMP };
      }
      if (method === "pinkie.session.temp.list") {
        return { ok: true, keys: [] };
      }
      return { ok: true };
    });
    navigateSession = vi.fn();
    invalidate = vi.fn();
    host[SIDEBAR] = { gwRequest, navigateSession, mode: "chat" };
    host[LIST] = { invalidate };
  });

  afterEach(() => {
    dispose?.();
    dispose = null;
    delete host[SIDEBAR];
    delete host[LIST];
    document.documentElement.removeAttribute("data-pinkie-temp");
    document.body.replaceChildren();
    goTo("agent:main:main");
  });

  it("starts a temp session in the current mode and opens it", async () => {
    const temp = createTempSessions(createSessionToolsKit(host), () => {});
    await expect(temp.startTemp()).resolves.toBe(TEMP);
    expect(gwRequest).toHaveBeenCalledWith("pinkie.session.temp.create", { mode: "main" }, 25_000);
    expect(navigateSession).toHaveBeenCalledWith(TEMP);
    expect(invalidate).toHaveBeenCalled();
  });

  it("puts the 临时 entry right after 新会话", () => {
    const list = document.createElement("div");
    const newSession = document.createElement("a");
    newSession.className = "sidebar-new-session";
    list.append(newSession, document.createElement("span"));
    document.body.append(list);
    const temp = createTempSessions(createSessionToolsKit(host), () => {});
    temp.ensureTempEntry();
    temp.ensureTempEntry();
    const ghosts = list.querySelectorAll(".pinkie-temp-entry");
    expect(ghosts).toHaveLength(1);
    expect(newSession.nextElementSibling).toBe(ghosts[0]);
    expect(ghosts[0].textContent).toBe("临时");
  });

  it("shows the banner over a temp thread and marks the root", () => {
    const page = document.createElement("openclaw-chat-page");
    const wrap = document.createElement("div");
    const thread = document.createElement("div");
    thread.className = "chat-thread";
    wrap.append(thread);
    page.append(wrap);
    document.body.append(page);
    goTo(TEMP);
    const temp = createTempSessions(createSessionToolsKit(host), () => {});
    temp.ensureTempBanner();
    expect(thread.previousElementSibling?.className).toBe("pinkie-temp-banner");
    expect(document.documentElement.getAttribute("data-pinkie-temp")).toBe("1");
    goTo("agent:main:main");
    temp.ensureTempBanner();
    expect(document.querySelector(".pinkie-temp-banner")).toBeNull();
    expect(document.documentElement.hasAttribute("data-pinkie-temp")).toBe(false);
  });

  it("leaves a temp session once the URL moves on, and restores history on dispose", async () => {
    goTo(TEMP);
    const changed = vi.fn();
    const temp = createTempSessions(createSessionToolsKit(host), changed);
    const pushState = window.history.pushState;
    dispose = temp.bind();
    expect(window.history.pushState).not.toBe(pushState);
    window.history.pushState(null, "", "/chat?session=agent:main:main");
    await flush();
    expect(gwRequest).toHaveBeenCalledWith("pinkie.session.temp.leave", { key: TEMP }, 30_000);
    expect(changed).toHaveBeenCalled();
    dispose();
    dispose = null;
    expect(window.history.pushState).toBe(pushState);
  });

  it("sweeps temps a previous run left behind, but not the open one", async () => {
    const other = TEMP.replace("0f2c4a1e", "9a9a9a9a");
    gwRequest.mockImplementation(async (method: string) =>
      method === "pinkie.session.temp.list"
        ? { ok: true, keys: [other, "agent:main:main"] }
        : { ok: true },
    );
    const temp = createTempSessions(createSessionToolsKit(host), () => {});
    await temp.cleanLeftovers();
    await flush();
    expect(gwRequest).toHaveBeenCalledWith("pinkie.session.temp.leave", { key: other }, 30_000);
    expect(gwRequest).not.toHaveBeenCalledWith(
      "pinkie.session.temp.leave",
      { key: "agent:main:main" },
      30_000,
    );
  });
});
