import { render } from "lit";
import { describe, expect, it, vi } from "vitest";
import { renderRunStatusBar } from "./run-status-bar.ts";
import { describeRunStatus } from "./run-status-describe.ts";

describe("run status bar", () => {
  it("renders the described state and only calls an action on user input", () => {
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    const action = vi.fn();
    const root = document.createElement("div");
    render(renderRunStatusBar(view, action), root);
    expect(root.querySelector('[role="status"]')?.textContent).toContain("继续？");
    expect(action).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('[data-act="answer"]')?.click();
    expect(action).toHaveBeenCalledWith("answer");
  });

  it("does not render an invisible view", () => {
    const root = document.createElement("div");
    render(renderRunStatusBar(describeRunStatus({ now: 2000 }), vi.fn()), root);
    expect(root.querySelector(".pk-run")).toBeNull();
  });

  it("hides a sticker image instead of leaving a broken-image box when it fails to load", () => {
    const view = describeRunStatus({
      now: 2000,
      live: { active: true, state: "asking", ask: { text: "继续？" }, startedAt: 1000 },
    });
    const root = document.createElement("div");
    render(renderRunStatusBar(view, vi.fn()), root);
    const dotFace = root.querySelector<HTMLImageElement>(".pk-run__dot-face");
    const face = root.querySelector<HTMLImageElement>(".pk-run__face");
    expect(dotFace).not.toBeNull();
    expect(face).not.toBeNull();
    expect(dotFace?.style.display).not.toBe("none");
    expect(face?.style.display).not.toBe("none");
    dotFace?.dispatchEvent(new Event("error"));
    face?.dispatchEvent(new Event("error"));
    expect(dotFace?.style.display).toBe("none");
    expect(face?.style.display).toBe("none");
  });
});
