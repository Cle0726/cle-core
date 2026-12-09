import { describe, expect, it } from "vitest";
import { MessageListController } from "./message-controller.ts";
import type { ScrollAnchorSnapshot } from "../components/assist/scroll-anchor.ts";

function envelope(sequence: number, kind = "assistant_message", payload: unknown = "hi") {
  return {
    seq: sequence,
    sequence,
    threadId: "t1",
    kind,
    at: sequence,
    payload,
  };
}

describe("MessageListController - timeline projection", () => {
  it("projects raw envelopes into sequence-ordered turn-items", () => {
    const controller = new MessageListController();
    const items = controller.setEvents([envelope(2), envelope(1)]);
    expect(items.map((item) => item.sequence)).toEqual([1, 2]);
    expect(controller.items).toBe(items);
  });

  it("starts pinned to bottom and stays pinned as new items arrive at the bottom", () => {
    const controller = new MessageListController();
    controller.setEvents([envelope(1)]);
    expect(controller.isPinnedToBottom).toBe(true);
    controller.setEvents([envelope(1), envelope(2)]);
    expect(controller.isPinnedToBottom).toBe(true);
  });

  it("stops auto-scrolling once the user scrolls up, even as new items arrive", () => {
    const controller = new MessageListController();
    controller.setEvents([envelope(1)]);
    controller.reportScroll({ scrollTop: 0, scrollHeight: 1000, clientHeight: 400 });
    expect(controller.isPinnedToBottom).toBe(false);
    controller.setEvents([envelope(1), envelope(2)]);
    expect(controller.isPinnedToBottom).toBe(false);
  });

  it("re-engages stick once back-to-bottom is reported", () => {
    const controller = new MessageListController();
    controller.setEvents([envelope(1)]);
    controller.reportScroll({ scrollTop: 0, scrollHeight: 1000, clientHeight: 400 });
    expect(controller.isPinnedToBottom).toBe(false);
    controller.reportBackToBottom();
    expect(controller.isPinnedToBottom).toBe(true);
  });
});

describe("MessageListController - scroll anchor", () => {
  it("reports stick within the 48px tolerance and lock beyond it", () => {
    const controller = new MessageListController();
    const nearBottom: ScrollAnchorSnapshot = { scrollTop: 952, scrollHeight: 1000, clientHeight: 40 };
    expect(controller.reportScroll(nearBottom)).toBe("stick");
    const farFromBottom: ScrollAnchorSnapshot = { scrollTop: 400, scrollHeight: 1000, clientHeight: 40 };
    expect(controller.reportScroll(farFromBottom)).toBe("lock");
  });

  it("honors a caller-supplied tolerance override", () => {
    const controller = new MessageListController({ bottomStickTolerancePx: 5 });
    const snapshot: ScrollAnchorSnapshot = { scrollTop: 940, scrollHeight: 1000, clientHeight: 40 };
    // distanceFromBottom = 1000 - 940 - 40 = 20px, beyond the 5px override.
    expect(controller.reportScroll(snapshot)).toBe("lock");
  });
});

describe("MessageListController - tool cards", () => {
  it("builds a freshly collapsed view for an id seen for the first time", () => {
    const controller = new MessageListController();
    const view = controller.getToolCardView("c1", { toolName: "bash", status: "running" });
    expect(view.expanded).toBe(false);
    expect(view.kind).toBe("command");
  });

  it("preserves the user's expand choice across a rebuilt view from a streaming update", () => {
    const controller = new MessageListController();
    controller.getToolCardView("c1", { toolName: "bash", status: "running" });
    expect(controller.toggleToolCardExpanded("c1")).toBe(true);
    expect(controller.isToolCardExpanded("c1")).toBe(true);

    // A later rebuild from updated payload would otherwise reset to collapsed
    // (buildToolCardView always returns expanded: false) -- the controller's
    // overlay must keep it expanded.
    const rebuilt = controller.getToolCardView("c1", { toolName: "bash", status: "done" });
    expect(rebuilt.expanded).toBe(true);
    expect(rebuilt.status).toBe("done");
  });

  it("toggles independently per card id", () => {
    const controller = new MessageListController();
    controller.toggleToolCardExpanded("a");
    expect(controller.isToolCardExpanded("a")).toBe(true);
    expect(controller.isToolCardExpanded("b")).toBe(false);
  });

  it("prunes expand state for ids no longer in the retained window", () => {
    const controller = new MessageListController();
    controller.toggleToolCardExpanded("a");
    controller.toggleToolCardExpanded("b");
    controller.pruneToolCards(new Set(["b"]));
    expect(controller.isToolCardExpanded("a")).toBe(false);
    expect(controller.isToolCardExpanded("b")).toBe(true);
  });
});

describe("MessageListController - code blocks", () => {
  it("defaults to showLineNumbers=true, wrapLines=false for an unseen id", () => {
    const controller = new MessageListController();
    expect(controller.getCodeBlockViewState("b1")).toEqual({ showLineNumbers: true, wrapLines: false });
  });

  it("toggles line numbers and wrap independently and remembers the result", () => {
    const controller = new MessageListController();
    controller.toggleCodeBlockLineNumbers("b1");
    const next = controller.toggleCodeBlockWrap("b1");
    expect(next).toEqual({ showLineNumbers: false, wrapLines: true });
    expect(controller.getCodeBlockViewState("b1")).toEqual(next);
  });

  it("folds overlong code by default and respects a remembered expansion choice", () => {
    const controller = new MessageListController();
    const lines = Array.from({ length: 60 }, (_, i) => `line ${i}`);
    const folded = controller.getCodeFold("b1", lines);
    expect(folded.isFolded).toBe(true);
    expect(folded.hiddenLineCount).toBe(40);

    controller.setCodeBlockExpanded("b1", true);
    const expanded = controller.getCodeFold("b1", lines);
    expect(expanded.isFolded).toBe(false);
    expect(expanded.visibleLines).toHaveLength(60);
  });

  it("lets an explicit expanded option override the remembered choice", () => {
    const controller = new MessageListController();
    const lines = Array.from({ length: 60 }, (_, i) => `line ${i}`);
    controller.setCodeBlockExpanded("b1", true);
    const stillFolded = controller.getCodeFold("b1", lines, { expanded: false });
    expect(stillFolded.isFolded).toBe(true);
  });

  it("prunes both view-state and fold-expansion maps together", () => {
    const controller = new MessageListController();
    controller.toggleCodeBlockLineNumbers("a");
    controller.setCodeBlockExpanded("a", true);
    controller.pruneCodeBlocks(new Set());
    expect(controller.getCodeBlockViewState("a")).toEqual({ showLineNumbers: true, wrapLines: false });
    expect(controller.isCodeBlockExpanded("a")).toBe(false);
  });
});

describe("MessageListController - turn versions", () => {
  const v1 = { id: "v1", text: "first", status: "complete" as const, isDraft: false, createdAt: 1 };
  const v2 = { id: "v2", text: "second", status: "complete" as const, isDraft: true, createdAt: 2 };

  it("returns undefined for a turn with no recorded version yet", () => {
    const controller = new MessageListController();
    expect(controller.getTurnVersionModel("turn1")).toBeUndefined();
  });

  it("startTurnVersions seeds the model once and is a no-op on a second call", () => {
    const controller = new MessageListController();
    const first = controller.startTurnVersions("turn1", v1);
    expect(first.versions).toHaveLength(1);
    const second = controller.startTurnVersions("turn1", v2);
    expect(second).toBe(first);
  });

  it("appendTurnVersion starts the model implicitly on the first call", () => {
    const controller = new MessageListController();
    const model = controller.appendTurnVersion("turn1", v1);
    expect(model.versions).toEqual([v1]);
    expect(model.currentIndex).toBe(0);
  });

  it("appends subsequent versions and switches the view to the newest one", () => {
    const controller = new MessageListController();
    controller.appendTurnVersion("turn1", v1);
    const model = controller.appendTurnVersion("turn1", v2);
    expect(model.versions.map((v) => v.id)).toEqual(["v1", "v2"]);
    expect(model.currentIndex).toBe(1);
  });

  it("steps previous/next and clamps at the ends", () => {
    const controller = new MessageListController();
    controller.appendTurnVersion("turn1", v1);
    controller.appendTurnVersion("turn1", v2);
    const back = controller.goToPreviousTurnVersion("turn1");
    expect(back?.currentIndex).toBe(0);
    const clamped = controller.goToPreviousTurnVersion("turn1");
    expect(clamped?.currentIndex).toBe(0);
    const forward = controller.goToNextTurnVersion("turn1");
    expect(forward?.currentIndex).toBe(1);
  });

  it("jumps directly to a version by id", () => {
    const controller = new MessageListController();
    controller.appendTurnVersion("turn1", v1);
    controller.appendTurnVersion("turn1", v2);
    const model = controller.goToTurnVersion("turn1", "v1");
    expect(model?.currentIndex).toBe(0);
  });

  it("adopts a complete version and can clear the adoption", () => {
    const controller = new MessageListController();
    controller.appendTurnVersion("turn1", v1);
    const adopted = controller.adoptTurnVersion("turn1", "v1");
    expect(adopted?.adoptedId).toBe("v1");
    const cleared = controller.clearTurnVersionAdoption("turn1");
    expect(cleared?.adoptedId).toBeNull();
  });

  it("removes a draft version and falls back the view index", () => {
    const controller = new MessageListController();
    controller.appendTurnVersion("turn1", v1);
    controller.appendTurnVersion("turn1", v2);
    const model = controller.removeDraftTurnVersion("turn1", "v2");
    expect(model?.versions.map((v) => v.id)).toEqual(["v1"]);
    expect(model?.currentIndex).toBe(0);
  });

  it("returns undefined from every step method for an unknown turn id", () => {
    const controller = new MessageListController();
    expect(controller.goToPreviousTurnVersion("missing")).toBeUndefined();
    expect(controller.goToNextTurnVersion("missing")).toBeUndefined();
    expect(controller.goToTurnVersion("missing", "v1")).toBeUndefined();
    expect(controller.adoptTurnVersion("missing", "v1")).toBeUndefined();
    expect(controller.clearTurnVersionAdoption("missing")).toBeUndefined();
    expect(controller.removeDraftTurnVersion("missing", "v1")).toBeUndefined();
  });

  it("prunes version models for turn ids no longer in the retained window", () => {
    const controller = new MessageListController();
    controller.appendTurnVersion("turn1", v1);
    controller.appendTurnVersion("turn2", v1);
    controller.pruneTurnVersions(new Set(["turn2"]));
    expect(controller.getTurnVersionModel("turn1")).toBeUndefined();
    expect(controller.getTurnVersionModel("turn2")).toBeDefined();
  });
});
