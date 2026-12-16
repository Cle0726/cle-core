import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComposerChips, normalPrefs } from "./session-tools-chips.ts";
import { createSessionToolsKit, type SessionToolsTarget } from "./session-tools-kit.ts";

const host = window as unknown as SessionToolsTarget;
const SIDEBAR = "__laolaoSidebar";
const TOAST = "__laolaoToast";
type Rpc = (method: string, params: Record<string, unknown>) => Promise<unknown>;

const flush = async () => {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
};

function composer(sessionKey: string) {
  window.history.replaceState(null, "", `/chat?session=${sessionKey}`);
  const pane = document.createElement("openclaw-chat-pane") as HTMLElement & { state?: unknown };
  pane.state = { sessionKey };
  const controls = document.createElement("div");
  controls.className = "agent-chat__composer-controls";
  const combo = document.createElement("div");
  combo.className = "agent-chat__composer-combobox";
  const ta = document.createElement("textarea");
  combo.append(ta);
  const send = document.createElement("button");
  send.className = "chat-send-btn";
  pane.append(controls, combo, send);
  document.body.append(pane);
  return { controls, ta, send };
}

describe("C3 composer chips", () => {
  let prefs: Record<string, unknown>;
  let gwRequest: ReturnType<typeof vi.fn<Rpc>>;
  let toast: ReturnType<typeof vi.fn>;
  let dispose: (() => void) | null = null;

  beforeEach(() => {
    prefs = { ok: true, style: "concise" };
    gwRequest = vi.fn<Rpc>(async (method, params) => {
      if (method === "pinkie.session.prefs.get") {
        return { ...prefs };
      }
      if (method === "pinkie.session.prefs.set") {
        const { key: _key, ...patch } = params;
        prefs = { ...prefs, ...patch };
        return { ...prefs, web: prefs.web !== false };
      }
      return { ok: true };
    });
    toast = vi.fn();
    host[SIDEBAR] = { gwRequest };
    host[TOAST] = toast;
  });

  afterEach(() => {
    dispose?.();
    dispose = null;
    delete host[SIDEBAR];
    delete host[TOAST];
    document.documentElement.removeAttribute("data-laolao-mode");
    document.body.replaceChildren();
    window.history.replaceState(null, "", "/");
  });

  it("fills missing prefs: web is off only when explicitly false", () => {
    expect(normalPrefs({})).toEqual({ style: "default", web: true });
    expect(normalPrefs({ style: "casual", web: false })).toEqual({ style: "casual", web: false });
  });

  it("paints the style chip from the backend and changes it through the menu", async () => {
    const { controls } = composer("agent:main:main");
    const chips = createComposerChips(createSessionToolsKit(host));
    await chips.paintChips();
    const chip = controls.querySelector<HTMLButtonElement>(".pinkie-chip--style");
    expect(chip?.textContent).toBe("风格：简洁 ▾");
    expect(chip?.dataset.style).toBe("concise");
    expect(controls.querySelector(".pinkie-chip--mode")).toBeNull();

    chip?.click();
    const items = [...document.querySelectorAll<HTMLButtonElement>(".pinkie-style-menu__item")];
    expect(items.map((i) => i.textContent)).toEqual([
      "默认",
      "简洁",
      "详细讲解",
      "口语聊天",
      "正式书面",
      "自定义",
    ]);
    expect(items[1].getAttribute("aria-checked")).toBe("true");
    items[3].click();
    await flush();
    expect(gwRequest).toHaveBeenCalledWith(
      "pinkie.session.prefs.set",
      { key: "agent:main:main", style: "casual" },
      20_000,
    );
    expect(controls.querySelector(".pinkie-chip--style")?.textContent).toBe("风格：口语聊天 ▾");
    expect(document.querySelector(".pinkie-style-menu")).toBeNull();
  });

  it("does not pretend to know prefs it could not read", async () => {
    delete host[SIDEBAR];
    const { controls } = composer("agent:main:main");
    const chips = createComposerChips(createSessionToolsKit(host));
    dispose = chips.bind();
    await chips.paintChips();
    const chip = controls.querySelector<HTMLButtonElement>(".pinkie-chip--style");
    expect(chip?.textContent).toBe("风格：… ▾");
    expect(chip?.disabled).toBe(true);
    expect(chip?.dataset.pinkieTooltip).toBe("还没读到这个会话的设置，会自动重试");
    expect(controls.querySelector<HTMLElement>(".pinkie-composer-chips")?.dataset.unread).toBe(
      "true",
    );
  });

  it("adds the project 工作程度 chip and the thinking 取向 chip", async () => {
    prefs = { ok: true, style: "default", pace: "strict" };
    const project = composer("agent:project:x");
    const chips = createComposerChips(createSessionToolsKit(host));
    await chips.paintChips();
    const pace = project.controls.querySelector<HTMLElement>(":scope > .pinkie-chip--mode");
    expect(pace?.dataset.option).toBe("pace");
    expect(pace?.dataset.value).toBe("strict");
    expect(pace?.querySelector("span")?.textContent).toBe("程度：严谨");
    expect(pace?.querySelector("svg.pinkie-ic")).not.toBeNull();
    document.body.replaceChildren();

    prefs = { ok: true, style: "default" };
    const thinking = composer("agent:thinking:y");
    await chips.paintChips(true);
    const lens = thinking.controls.querySelector<HTMLElement>(":scope > .pinkie-chip--mode");
    expect(lens?.dataset.option).toBe("lens");
    expect(lens?.querySelector("span")?.textContent).toBe("想法取向");
  });

  it("shows Baton｜Virtuoso in Metre and holds a send while it saves", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    prefs = { ok: true, style: "default", dispatch: "dispatch" };
    const { controls, send } = composer("agent:metre:m");
    const gate: { release?: () => void } = {};
    const base = gwRequest.getMockImplementation()!;
    gwRequest.mockImplementation(async (method, params) => {
      if (method === "pinkie.session.prefs.set") {
        await new Promise<void>((resolve) => {
          gate.release = resolve;
        });
      }
      return base(method, params);
    });
    const chips = createComposerChips(createSessionToolsKit(host));
    dispose = chips.bind();
    await chips.paintChips();
    const segs = [...controls.querySelectorAll<HTMLButtonElement>(".pinkie-baton__seg")];
    expect(segs.map((s) => s.textContent)).toEqual(["Baton", "Virtuoso"]);
    expect(segs[0].getAttribute("aria-checked")).toBe("true");

    segs[1].click();
    await flush();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    send.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(toast).toHaveBeenCalledWith("正在保存 Baton / Virtuoso，保存后再发送。");

    gate.release?.();
    await flush();
    expect(toast).toHaveBeenCalledWith("Virtuoso");
    expect(chips.dispatchSavePending("agent:metre:m")).toBe(false);
    expect(controls.querySelector('.pinkie-baton__seg[aria-checked="true"]')?.textContent).toBe(
      "Virtuoso",
    );
  });
});
