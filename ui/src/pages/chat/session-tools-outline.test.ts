import { afterEach, describe, expect, it } from "vitest";
import { createSessionToolsKit, type SessionToolsTarget } from "./session-tools-kit.ts";
import { createSessionOutline, outlineTimeLabel } from "./session-tools-outline.ts";

const host = window as unknown as SessionToolsTarget;

function setup(questions: number, extra: Array<{ role: string; content: string }> = []) {
  window.history.replaceState(null, "", "/chat?session=agent:main:main");
  const topbar = document.createElement("div");
  topbar.className = "topnav-shell__actions";
  const menu = document.createElement("button");
  menu.className = "pinkie-chat-session-menu";
  topbar.append(menu);
  const pane = document.createElement("openclaw-chat-pane") as HTMLElement & {
    state?: unknown;
  };
  const inner = document.createElement("div");
  inner.className = "chat-thread-inner";
  const messages: Array<{ role: string; content: string; timestamp?: number }> = [...extra];
  for (let i = 0; i < questions; i++) {
    messages.push({ role: "user", content: `第${i + 1}个问题`, timestamp: Date.now() });
    messages.push({ role: "assistant", content: "答" });
    const group = document.createElement("div");
    group.className = "chat-group user";
    group.dataset.n = String(i + 1);
    group.scrollIntoView = () => {};
    inner.append(group);
  }
  pane.state = { chatMessages: messages };
  pane.append(inner);
  document.body.append(topbar, pane);
  return { topbar, menu, inner };
}

describe("H3 outline", () => {
  afterEach(() => {
    document.body.replaceChildren();
    window.history.replaceState(null, "", "/");
  });

  it("ignores internal user messages", () => {
    setup(2, [
      { role: "user", content: "【子会话简报】内部" },
      { role: "user", content: "HEARTBEAT_OK" },
    ]);
    const outline = createSessionOutline(createSessionToolsKit(host));
    expect(outline.userEntries().map((m) => m.content)).toEqual(["第1个问题", "第2个问题"]);
  });

  it("shows the 目录 button only from 6 questions, before the session menu", () => {
    const few = setup(5);
    const outline = createSessionOutline(createSessionToolsKit(host));
    outline.ensureOutlineButton();
    expect(few.topbar.querySelector(".pinkie-outline-btn")).toBeNull();
    document.body.replaceChildren();

    const many = setup(6);
    outline.ensureOutlineButton();
    outline.ensureOutlineButton();
    const buttons = many.topbar.querySelectorAll(".pinkie-outline-btn");
    expect(buttons).toHaveLength(1);
    expect(buttons[0].nextElementSibling).toBe(many.menu);
    expect(buttons[0].textContent).toBe("目录");
  });

  it("lists the questions and jumps to the picked one", () => {
    const { topbar, inner } = setup(7);
    const outline = createSessionOutline(createSessionToolsKit(host));
    outline.ensureOutlineButton();
    topbar.querySelector<HTMLButtonElement>(".pinkie-outline-btn")?.click();
    const panel = document.querySelector(".pinkie-outline");
    expect(panel?.querySelector(".pinkie-outline__head")?.textContent).toBe("目录 · 7 条提问");
    const rows = panel?.querySelectorAll<HTMLButtonElement>(".pinkie-outline__item") ?? [];
    expect(rows).toHaveLength(7);
    expect(rows[2].querySelector(".pinkie-outline__text")?.textContent).toBe("第3个问题");
    rows[2].click();
    expect(document.querySelector(".pinkie-outline")).toBeNull();
    expect(inner.querySelector('[data-n="3"]')?.classList.contains("pinkie-outline-flash")).toBe(
      true,
    );
  });

  it("closes the panel on Escape", () => {
    const { topbar } = setup(6);
    const outline = createSessionOutline(createSessionToolsKit(host));
    outline.openOutline(topbar);
    expect(document.querySelector(".pinkie-outline")).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector(".pinkie-outline")).toBeNull();
  });

  it("labels today by time and earlier days by date", () => {
    const now = new Date(2026, 11, 8, 13, 0);
    expect(outlineTimeLabel(new Date(2026, 11, 8, 9, 5).getTime(), now)).toBe("09:05");
    expect(outlineTimeLabel(new Date(2026, 10, 30, 21, 7).getTime(), now)).toBe("11月30日 21:07");
    expect(outlineTimeLabel(undefined, now)).toBe("");
  });
});
