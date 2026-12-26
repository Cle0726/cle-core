/// <reference types="vite/client" />
import { expect, it, vi } from "vitest";
import { ProcessStatusPill } from "../../pages/chat/components/process-status-pill.ts";
import css from "../boot/875-process-card.css?raw";

it("matches the original status pill and sticker motion, then disables it for reduced motion", () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    const style = doc.createElement("style");
    style.textContent = css;
    doc.head.append(style);
    doc.body.innerHTML = `
      <laolao-process-status>
        <div class="pinkie-status-pill" data-state="working">
          <span class="pinkie-status__face">
            <img class="is-out">
            <img class="is-current is-in">
          </span>
          <span class="pinkie-status__phrase is-shimmer">Working</span>
        </div>
      </laolao-process-status>`;
    const pill = doc.querySelector<HTMLElement>(".pinkie-status-pill")!;
    const incoming = doc.querySelector<HTMLElement>(".is-in")!;
    const outgoing = doc.querySelector<HTMLElement>(".is-out")!;
    const phrase = doc.querySelector<HTMLElement>(".is-shimmer")!;
    const rules = [...style.sheet!.cssRules].flatMap((rule) =>
      rule.type === CSSRule.MEDIA_RULE &&
      (rule as CSSMediaRule).conditionText.includes("prefers-reduced-motion")
        ? [...(rule as CSSMediaRule).cssRules].map((r) => r.cssText)
        : [],
    );
    expect(
      rules.some((r) => r.includes(".pinkie-status-pill") && r.includes("transition: none")),
    ).toBe(true);
    expect(win.getComputedStyle(pill).transitionProperty).toBe("opacity, transform");
    expect(win.getComputedStyle(pill).transitionDuration).toBe("0.45s, 0.45s");
    expect(win.getComputedStyle(incoming).transitionProperty).toBe("opacity, transform");
    expect(win.getComputedStyle(incoming).transitionDuration).toBe("0.28s, 0.38s");
    expect(win.getComputedStyle(outgoing).opacity).toBe("0");
    expect(win.getComputedStyle(outgoing).transform).toBe("matrix(0.8, 0, 0, 0.8, 0, 0)");

    doc.documentElement.dataset.pinkieReduceMotion = "";
    incoming.classList.remove("is-in");
    pill.classList.add("is-gone");
    expect(win.getComputedStyle(pill).opacity).toBe("0");
    for (const el of [pill, incoming, outgoing, phrase]) {
      expect(win.getComputedStyle(el).animationName).toBe("none");
      expect(win.getComputedStyle(el).transitionDuration).toBe("0s");
    }
    expect(win.getComputedStyle(incoming).opacity).toBe("1");
    expect(win.getComputedStyle(outgoing).opacity).toBe("0");
  } finally {
    frame.remove();
  }
});

it("runs the actual Lit pill with the same finite lifetime even with effects disabled", async () => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
  const previous = document.documentElement.getAttribute("data-pinkie-reduce-motion");
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
  const status = document.createElement("laolao-process-status") as ProcessStatusPill;
  document.body.append(status);
  try {
    status.dataset.pinkieStatus = "native-process-fixture";
    status.view = { state: "thinking", phrase: "正在思考", time: "4s" };
    await status.updateComplete;
    const first = status.querySelector<HTMLImageElement>("img.is-current")!;
    vi.advanceTimersToNextFrame();
    await status.updateComplete;
    expect(first.classList.contains("is-in")).toBe(false);
    expect(getComputedStyle(first).opacity).toBe("1");
    const height = status.getBoundingClientRect().height;
    expect(height).toBeGreaterThan(0);

    status.view = { state: "working", phrase: "正在行动", time: "5s" };
    await status.updateComplete;
    const next = status.querySelector<HTMLImageElement>("img.is-current")!;
    expect(status.querySelector("img.is-out")).toBe(first);
    expect(getComputedStyle(first).opacity).toBe("0");
    vi.advanceTimersByTime(379);
    await status.updateComplete;
    expect(first.isConnected).toBe(true);
    expect(getComputedStyle(next).opacity).toBe("1");
    vi.advanceTimersByTime(1);
    await status.updateComplete;
    expect(first.isConnected).toBe(false);

    status.view = null;
    await status.updateComplete;
    const gone = status.querySelector(".pinkie-status-pill.is-gone")!;
    expect(getComputedStyle(gone).opacity).toBe("0");
    expect(getComputedStyle(gone).transitionDuration).toBe("0s");
    vi.advanceTimersByTime(449);
    await status.updateComplete;
    expect(gone.isConnected).toBe(true);
    expect(status.getBoundingClientRect().height).toBe(height);
    vi.advanceTimersByTime(1);
    await status.updateComplete;
    expect(gone.isConnected).toBe(false);
    expect(status.getBoundingClientRect().height).toBe(0);
  } finally {
    status.remove();
    style.remove();
    if (previous === null) {
      document.documentElement.removeAttribute("data-pinkie-reduce-motion");
    } else {
      document.documentElement.setAttribute("data-pinkie-reduce-motion", previous);
    }
    vi.useRealTimers();
  }
});
