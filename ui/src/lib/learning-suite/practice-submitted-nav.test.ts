// @vitest-environment jsdom
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { installLearningInline } from "./learning-inline-boot.ts";
import { installLearningPractice } from "./learning-practice-boot.ts";

const disposables: Array<{ dispose: () => void }> = [];
const calls: string[] = [];
afterEach(() => {
  for (const bridge of disposables.splice(0)) {
    bridge.dispose();
  }
  document.body.replaceChildren();
  delete document.documentElement.dataset.laolaoMode;
  expect(calls.splice(0).every((method) => method === "pinkie.learning.inline.get")).toBe(true);
});

function buttons(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLButtonElement>('nav[aria-label="模拟卷题号"] button')];
}

// Exercise the actual inline handoff and replaceChildren redraw with submitted fixtures only.
async function mount(count = 4, cards = 1) {
  document.documentElement.dataset.laolaoMode = "learning";
  const pane = document.createElement("openclaw-chat-pane");
  const outside = document.createElement("button");
  document.body.append(pane, outside);
  const events = new EventTarget();
  const questions = Array.from({ length: count }, (_, index) => ({
    id: "q" + (index + 1),
    question: "合成第 " + (index + 1) + " 题",
    points: 1,
    options: [],
  }));
  const hook = { after: () => {} };
  const target = {
    document,
    location: window.location,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    queueMicrotask: (fn: () => void) => queueMicrotask(fn),
    __pinkieChatViewport: {
      preserve(_pane: Element, draw: () => void) {
        draw();
        hook.after();
      },
    },
    __laolaoSidebar: {
      async gwRequest(method: string) {
        calls.push(method);
        if (method !== "pinkie.learning.inline.get") {
          throw new Error("Only synthetic submitted papers are available");
        }
        return {
          readOnly: true,
          visual: {
            kind: "mock_exam",
            definition: { questions, origin: "合成模拟卷" },
            state: {
              phase: "submitted",
              selected: "q1",
              answers: { q1: "甲", q2: "乙" },
              flags: { q2: true, q3: true },
              results: [{ id: "q2", answer: "乙", score: 1 }],
            },
            analysis: { pending: 0, earned: 1, total: count },
          },
        };
      },
    },
  };
  const practice = installLearningPractice(target);
  const inline = installLearningInline(target);
  assert(practice && inline);
  disposables.push(inline, practice);
  const slots = Array.from({ length: cards }, (_, index) => {
    const slot = document.createElement("div");
    pane.append(slot);
    inline.mount(
      { v: 1, kind: "mock_exam", id: "paper-" + index, sessionKey: "agent:learning:test" },
      slot,
    );
    return slot;
  });
  await vi.waitFor(() => expect(inline.stats().loaded).toBe(cards));
  return { slots, outside, hook };
}

describe("submitted mock-exam review", () => {
  it("names all answer and flag states without replacing the visible symbols", async () => {
    const { slots } = await mount();
    const tabs = buttons(slots[0]);
    expect(tabs.map((b) => b.textContent)).toEqual(["1 ✓", "2 ✓ ⚑", "3 ⚑", "4"]);
    expect(tabs.map((b) => b.getAttribute("aria-label"))).toEqual([
      "第 1 题，已作答",
      "第 2 题，已作答，已标记待检查",
      "第 3 题，未作答，已标记待检查",
      "第 4 题，未作答",
    ]);
    expect(tabs.every((b) => b.tabIndex === 0)).toBe(true);
  });

  it.each(["ltr", "rtl"])(
    "keeps the focused number on its own paper after %s redraw",
    async (dir) => {
      const {
        slots: [other, card],
      } = await mount(108, 2);
      card.dir = dir;
      for (const index of [1, 103, 103, 0]) {
        const old = buttons(card)[index];
        old.focus();
        old.click();
        const tabs = buttons(card);
        expect(old.isConnected).toBe(false);
        expect(tabs.filter((b) => b.getAttribute("aria-current") === "true")).toEqual([
          tabs[index],
        ]);
        expect(document.activeElement).toBe(tabs[index]);
        expect(tabs[index].tabIndex).toBe(0);
        expect(card.querySelector("h3")?.textContent).toContain("第 " + (index + 1) + " 题");
        expect(buttons(other)[0].getAttribute("aria-current")).toBe("true");
      }
      expect(calls).toHaveLength(2);
    },
  );

  it("never pulls focus from another control before or during redraw", async () => {
    const {
      slots: [card],
      outside,
      hook,
    } = await mount();
    outside.focus();
    buttons(card)[1].click();
    expect(document.activeElement).toBe(outside);
    hook.after = () => outside.focus();
    const old = buttons(card)[2];
    old.focus();
    old.click();
    expect(document.activeElement).toBe(outside);
    expect(buttons(card)[2].getAttribute("aria-current")).toBe("true");
  });

  it.each(["disabled", "hidden", "inert", "aria-hidden", "aria-disabled", "mode", "detached"])(
    "does not restore to a stale or unavailable target (%s)",
    async (reason) => {
      const {
        slots: [card],
        hook,
      } = await mount();
      const attempted = vi.fn();
      hook.after = () => {
        const replacement = buttons(card)[1];
        replacement.focus = attempted;
        if (reason === "mode") {
          document.documentElement.dataset.laolaoMode = "metre";
        } else if (reason === "detached") {
          card.remove();
        } else if (reason === "disabled") {
          replacement.disabled = true;
        } else {
          card.setAttribute(reason, "true");
        }
      };
      const old = buttons(card)[1];
      old.focus();
      old.click();
      expect(old.isConnected).toBe(false);
      expect(attempted).not.toHaveBeenCalled();
    },
  );
});
