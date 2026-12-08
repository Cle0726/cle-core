/* @vitest-environment jsdom */

// #805: native today view rebuilds the handbook structure itself (no legacy DOM decoration).
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDeskKit, createStudyDeskController } from "./index.ts";

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-pinkie-night");
  delete document.documentElement.dataset.laolaoMode;
  delete document.documentElement.dataset.themeMode;
});

function setup(opts: { withKit?: boolean } = {}) {
  const withKit = opts.withKit ?? true;
  document.documentElement.dataset.laolaoMode = "learning";
  const gwRequest = vi.fn(async (method: string) => {
    if (method === "pinkie.learning.desk.today") {
      return {
        date: "2026-12-08",
        focus: { title: "学 · 指针", payload: { k: "c", i: 3 } },
        drill: { streak: { current: 2, week: [true, true, false, false, false, false, false] } },
      };
    }
    return {};
  });
  const onStartDrill = vi.fn();
  const onSendDeskChat = vi.fn(async () => undefined);
  const kit = createDeskKit();
  const desk = createStudyDeskController({
    gwRequest,
    getSessionKey: () => "agent:learning:main",
    deskKit: withKit ? () => kit : undefined,
    onStartDrill,
    onSendDeskChat,
  });
  desk.reconcile();
  return { desk, gwRequest, onStartDrill, onSendDeskChat };
}

async function todayHost(): Promise<HTMLElement> {
  await vi.waitFor(() => {
    expect(document.querySelector(".h-left")).not.toBeNull();
  });
  return document.getElementById("pinkie-study-desk") as HTMLElement;
}

describe("native today view", () => {
  it("builds the handbook structure from scratch", async () => {
    const { desk } = setup();
    desk.go("today");
    const root = await todayHost();
    for (const sel of [".h-left", ".bubble", "form.ask", ".q-row", ".pk-streak", ".quiet"]) {
      expect(root.querySelector(sel), sel).not.toBeNull();
    }
    expect(root.querySelectorAll(".q-row").length).toBe(2);
    expect(root.querySelector(".h-left .greet")?.textContent).toBe("指针");
    desk.destroy();
  });

  it("does not depend on a pre-existing legacy today DOM", async () => {
    document.body.innerHTML = '<div class="h-left" id="legacy"></div>';
    const { desk } = setup();
    desk.go("today");
    await vi.waitFor(() => {
      expect(document.querySelectorAll("#pinkie-study-desk .h-left").length).toBe(1);
    });
    expect(document.querySelector("#pinkie-study-desk #legacy")).toBeNull();
    desk.destroy();
  });

  it("wires q-row clicks to drills and the ask form to chat", async () => {
    const { desk, onStartDrill, onSendDeskChat } = setup();
    desk.go("today");
    const root = await todayHost();
    const rows = [...root.querySelectorAll<HTMLElement>(".q-row")];
    rows.find((r) => r.textContent?.includes("背单词"))?.click();
    expect(onStartDrill).toHaveBeenCalledWith(expect.objectContaining({ source: "vocab" }));
    rows.find((r) => r.textContent?.includes("笔记回顾"))?.click();
    expect(onStartDrill).toHaveBeenCalledWith(expect.objectContaining({ source: "notes" }));
    const ask = root.querySelector<HTMLFormElement>("form.ask") as HTMLFormElement;
    (ask.querySelector("input") as HTMLInputElement).value = "你好";
    ask.dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() => expect(onSendDeskChat).toHaveBeenCalledWith("你好"));
    desk.destroy();
  });

  it("falls back to the simple view when deskKit is missing", async () => {
    const { desk } = setup({ withKit: false });
    desk.go("today");
    await vi.waitFor(() => {
      expect(document.querySelector("#pinkie-study-desk .greet")).not.toBeNull();
    });
    expect(document.querySelector("#pinkie-study-desk .h-left")).toBeNull();
    desk.destroy();
  });
});
