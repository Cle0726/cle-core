import { describe, expect, it, vi } from "vitest";
import { FocusManager } from "../a11y/focus-manager.js";
import type { AttachmentFile } from "../state/attachment-state.js";
import type { ComposerQueueItem } from "../state/composer-queue-store.js";
import type { EngineDescriptor } from "../components/engine-menu/engine-menu-state.js";
import type { EngineMenuAnchor } from "../components/engine-menu/engine-menu-controller.js";
import { ComposerController } from "./composer-controller.js";

function fakeAnchorEl(): HTMLElement {
  return { focus: vi.fn() } as unknown as HTMLElement;
}

function anchor(key: string, el: HTMLElement | null): EngineMenuAnchor {
  return { key, resolve: () => el };
}

const ANTIGRAVITY: EngineDescriptor = {
  id: "antigravity",
  label: "Antigravity",
  kind: "external-adapter",
  available: true,
  models: [{ id: "ag-1", label: "AG-1" }],
};

const BUILTIN: EngineDescriptor = {
  id: "builtin",
  label: "内置引擎",
  kind: "built-in",
  available: true,
  models: [{ id: "m-1", label: "M1" }],
  runningSessionCount: 2,
};

const UNAVAILABLE: EngineDescriptor = {
  id: "offline",
  label: "离线引擎",
  kind: "built-in",
  available: false,
  models: [],
};

function makeController(engines: readonly EngineDescriptor[] = [BUILTIN, ANTIGRAVITY, UNAVAILABLE]) {
  return new ComposerController({ focusManager: new FocusManager(), engines });
}

describe("ComposerController", () => {
  describe("initial snapshot", () => {
    it("starts idle, with every sub-state at its documented default", () => {
      const controller = makeController();
      const snapshot = controller.snapshot();
      expect(snapshot.queueItems).toEqual([]);
      expect(snapshot.attachments.entries).toEqual([]);
      expect(snapshot.slashMenu.isOpen).toBe(false);
      expect(snapshot.quotedReply).toBeNull();
      expect(snapshot.engineMenu.selectedEngineId).toBeNull();
      expect(snapshot.engineMenuOpen).toBe(false);
      expect(snapshot.tempoTier).toBe("off");
      expect(snapshot.handsOffMode).toBe("baton");
      expect(snapshot.runState).toBe("idle");
      expect(snapshot.escArmedAt).toBeNull();
    });

    it("honors initialTempoTier and initialHandsOffMode overrides", () => {
      const controller = new ComposerController({
        focusManager: new FocusManager(),
        engines: [BUILTIN],
        initialTempoTier: "high",
        initialHandsOffMode: "virtuoso",
      });
      const snapshot = controller.snapshot();
      expect(snapshot.tempoTier).toBe("high");
      expect(snapshot.handsOffMode).toBe("virtuoso");
    });
  });

  describe("queue", () => {
    const items: ComposerQueueItem[] = [
      { id: "a", text: "first", sessionKey: "s1" },
      { id: "b", text: "second", sessionKey: "s1" },
      { id: "c", text: "other session", sessionKey: "s2" },
    ];

    it("snapshot().queueItems filters to the active session key", () => {
      const controller = makeController();
      controller.setQueueItems(items);
      controller.setActiveSessionKey("s1");
      expect(controller.snapshot().queueItems.map((i) => i.id)).toEqual(["a", "b"]);
    });

    it("reorderQueueItem moves an item and reports success", () => {
      const controller = makeController();
      controller.setQueueItems(items);
      controller.setActiveSessionKey(null);
      expect(controller.reorderQueueItem("b", "up")).toBe(true);
      expect(controller.snapshot().queueItems.map((i) => i.id)).toEqual(["b", "a", "c"]);
    });

    it("reorderQueueItem returns false and leaves state untouched on a boundary no-op", () => {
      const controller = makeController();
      controller.setQueueItems(items);
      expect(controller.reorderQueueItem("a", "up")).toBe(false);
      expect(controller.snapshot().queueItems.map((i) => i.id)).toEqual(["a", "b", "c"]);
    });

    it("removeQueueItem removes a present item and reports success", () => {
      const controller = makeController();
      controller.setQueueItems(items);
      expect(controller.removeQueueItem("b")).toBe(true);
      expect(controller.snapshot().queueItems.map((i) => i.id)).toEqual(["a", "c"]);
    });

    it("removeQueueItem returns false for an absent id", () => {
      const controller = makeController();
      controller.setQueueItems(items);
      expect(controller.removeQueueItem("missing")).toBe(false);
    });

    it("editQueueItem pops the item out and returns its draft text", () => {
      const controller = makeController();
      controller.setQueueItems(items);
      const draft = controller.editQueueItem("a");
      expect(draft).toBe("first");
      expect(controller.snapshot().queueItems.map((i) => i.id)).toEqual(["b", "c"]);
    });

    it("editQueueItem returns null for an absent id and leaves the queue untouched", () => {
      const controller = makeController();
      controller.setQueueItems(items);
      expect(controller.editQueueItem("missing")).toBeNull();
      expect(controller.snapshot().queueItems).toHaveLength(3);
    });

    it("drainQueue sends the active session's items in order and dequeues each on success", async () => {
      const controller = makeController();
      controller.setQueueItems(items);
      controller.setActiveSessionKey("s1");
      const sent: string[] = [];
      const count = await controller.drainQueue(async (item) => {
        sent.push(item.id);
      });
      expect(count).toBe(2);
      expect(sent).toEqual(["a", "b"]);
      expect(controller.snapshot().queueItems).toEqual([]);
      controller.setActiveSessionKey("s2");
      expect(controller.snapshot().queueItems.map((i) => i.id)).toEqual(["c"]);
    });

    it("drainQueue stops at the first rejection, marks it failed and keeps the rest", async () => {
      const controller = makeController();
      controller.setQueueItems(items);
      controller.setActiveSessionKey("s1");
      const send = vi
        .fn<(item: ComposerQueueItem) => Promise<unknown>>()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("disconnected"));
      expect(await controller.drainQueue(send)).toBe(1);
      expect(send).toHaveBeenCalledTimes(2);
      const left = controller.snapshot().queueItems;
      expect(left.map((i) => i.id)).toEqual(["b"]);
      expect(left[0]?.sendState).toBe("failed");
    });

    it("drainQueue skips steered items and is a no-op on an empty queue", async () => {
      const controller = makeController();
      const send = vi.fn(async () => undefined);
      expect(await controller.drainQueue(send)).toBe(0);
      controller.setQueueItems([{ id: "s", text: "x", kind: "steered" }]);
      expect(await controller.drainQueue(send)).toBe(0);
      expect(send).not.toHaveBeenCalled();
    });

    it("canSteerQueueItem is false for a steered item and false for an absent id", () => {
      const controller = makeController();
      controller.setQueueItems([
        { id: "a", text: "x", kind: "steered" },
        { id: "b", text: "y" },
      ]);
      expect(controller.canSteerQueueItem("a")).toBe(false);
      expect(controller.canSteerQueueItem("b")).toBe(true);
      expect(controller.canSteerQueueItem("missing")).toBe(false);
    });

    it("queueItemDisplay clips text and resolves the status tag", () => {
      const controller = makeController();
      const display = controller.queueItemDisplay({ id: "a", text: "a".repeat(10) }, 4);
      expect(display.text).toBe("aaaa…");
      expect(display.tag).toBe("");
    });
  });

  describe("attachments", () => {
    function file(name: string, size = 100): AttachmentFile {
      return { id: name, name, size };
    }

    it("addAttachments accepts a valid file and reflects it in the snapshot", () => {
      const controller = makeController();
      const result = controller.addAttachments([file("a.png")]);
      expect(result.accepted).toHaveLength(1);
      expect(result.rejected).toHaveLength(0);
      expect(controller.snapshot().attachments.entries).toHaveLength(1);
    });

    it("addAttachments rejects an oversized file without mutating the model", () => {
      const controller = makeController();
      const result = controller.addAttachments([file("big.png", 26 * 1024 * 1024)]);
      expect(result.accepted).toHaveLength(0);
      expect(result.rejected).toHaveLength(1);
      expect(controller.snapshot().attachments.entries).toHaveLength(0);
    });

    it("removeAttachment removes a present entry and reports success", () => {
      const controller = makeController();
      controller.addAttachments([file("a.png")]);
      expect(controller.removeAttachment("a.png")).toBe(true);
      expect(controller.snapshot().attachments.entries).toHaveLength(0);
    });

    it("removeAttachment returns false for an absent id", () => {
      const controller = makeController();
      expect(controller.removeAttachment("missing")).toBe(false);
    });

    it("clearAttachments empties the model", () => {
      const controller = makeController();
      controller.addAttachments([file("a.png"), file("b.png")]);
      controller.clearAttachments();
      expect(controller.snapshot().attachments.entries).toHaveLength(0);
    });
  });

  describe("slash menu", () => {
    const commands = [
      { id: "commit", label: "Git Commit" },
      { id: "branch", label: "Git Branch" },
    ];

    it("openSlashMenu opens with an empty query, closeSlashMenu resets to closed", () => {
      const controller = makeController();
      controller.openSlashMenu();
      expect(controller.snapshot().slashMenu.isOpen).toBe(true);
      controller.closeSlashMenu();
      expect(controller.snapshot().slashMenu.isOpen).toBe(false);
    });

    it("setSlashMenuQuery is a no-op while closed", () => {
      const controller = makeController();
      controller.setSlashMenuQuery("git");
      expect(controller.snapshot().slashMenu.query).toBe("");
    });

    it("filters commands by the current query and resolves the highlighted one", () => {
      const controller = makeController();
      controller.openSlashMenu();
      controller.setSlashMenuQuery("git commit");
      const visible = controller.filterSlashCommands(commands);
      expect(visible.map((c) => c.id)).toEqual(["commit"]);
      expect(controller.resolveHighlightedSlashCommand(visible)?.id).toBe("commit");
    });

    it("moveSlashMenuHighlight wraps around the visible list", () => {
      const controller = makeController();
      controller.openSlashMenu();
      controller.moveSlashMenuHighlight("previous", 2);
      expect(controller.snapshot().slashMenu.highlightedIndex).toBe(1);
    });
  });

  describe("quoted reply", () => {
    const message = { messageId: "m1", excerpt: "hello" };

    it("setQuotedReply attaches, hasQuotedReply reflects it, clearQuotedReply removes it", () => {
      const controller = makeController();
      expect(controller.hasQuotedReply()).toBe(false);
      controller.setQuotedReply(message);
      expect(controller.hasQuotedReply()).toBe(true);
      controller.clearQuotedReply();
      expect(controller.hasQuotedReply()).toBe(false);
    });

    it("consumeQuotedReplyForSubmit returns the quote and clears the pill", () => {
      const controller = makeController();
      controller.setQuotedReply(message);
      const quoted = controller.consumeQuotedReplyForSubmit();
      expect(quoted).toEqual(message);
      expect(controller.hasQuotedReply()).toBe(false);
    });

    it("consumeQuotedReplyForSubmit returns null when nothing is quoted", () => {
      const controller = makeController();
      expect(controller.consumeQuotedReplyForSubmit()).toBeNull();
    });
  });

  describe("engine menu", () => {
    it("selectEngine updates the engine snapshot and defaults the model", () => {
      const controller = makeController();
      controller.selectEngine("builtin");
      const snapshot = controller.snapshot();
      expect(snapshot.engineMenu.selectedEngineId).toBe("builtin");
      expect(snapshot.engineMenu.selectedModelId).toBe("m-1");
    });

    it("selectEngine is a no-op for an unavailable engine", () => {
      const controller = makeController();
      controller.selectEngine("offline");
      expect(controller.snapshot().engineMenu.selectedEngineId).toBeNull();
    });

    it("selectEngine clamps an unsupported hands-off mode down when switching into Antigravity", () => {
      const controller = makeController();
      controller.selectEngine("builtin");
      controller.setHandsOffMode("virtuoso");
      expect(controller.snapshot().handsOffMode).toBe("virtuoso");

      controller.selectEngine("antigravity");

      expect(controller.snapshot().handsOffMode).toBe("baton");
    });

    it("selectEngine leaves a still-supported hands-off mode untouched", () => {
      const controller = makeController();
      controller.selectEngine("builtin");
      controller.setHandsOffMode("baton");
      controller.selectEngine("antigravity");
      expect(controller.snapshot().handsOffMode).toBe("baton");
    });

    it("selectModel updates the selected model id", () => {
      const controller = makeController();
      controller.selectEngine("builtin");
      controller.selectModel("m-1");
      expect(controller.snapshot().engineMenu.selectedModelId).toBe("m-1");
    });

    it("describeSelectedEngineUnavailable and isSelectedEngineRunning reflect the selected engine", () => {
      const controller = makeController();
      expect(controller.describeSelectedEngineUnavailable()).toBeNull();
      expect(controller.isSelectedEngineRunning()).toBe(false);
      controller.selectEngine("builtin");
      expect(controller.describeSelectedEngineUnavailable()).toBeNull();
      expect(controller.isSelectedEngineRunning()).toBe(true);
    });

    it("openEngineMenu/closeEngineMenu drive the shared FocusManager and restore focus (#842)", () => {
      const focusManager = new FocusManager();
      const onEngineMenuClose = vi.fn();
      const controller = new ComposerController({
        focusManager,
        engines: [BUILTIN],
        onEngineMenuClose,
      });
      const el = fakeAnchorEl();
      controller.openEngineMenu(anchor("trigger-1", el));
      expect(controller.isEngineMenuOpen()).toBe(true);
      expect(controller.snapshot().engineMenuOpen).toBe(true);

      const closed = controller.closeEngineMenu();

      expect(closed).toBe(true);
      expect(controller.isEngineMenuOpen()).toBe(false);
      expect(onEngineMenuClose).toHaveBeenCalledTimes(1);
      expect(el.focus).toHaveBeenCalledTimes(1);
    });

    it("rebindEngineMenuAnchor keeps the menu open against a repainted anchor", () => {
      const controller = makeController();
      controller.openEngineMenu(anchor("trigger-1", fakeAnchorEl()));
      const repainted = fakeAnchorEl();
      controller.rebindEngineMenuAnchor(anchor("trigger-1", repainted));
      expect(controller.isEngineMenuOpen()).toBe(true);
      controller.closeEngineMenu();
      expect(repainted.focus).toHaveBeenCalledTimes(1);
    });
  });

  describe("tempo tier (#839)", () => {
    it("stepTempoTier moves one tier at a time and clamps at the edges", () => {
      const controller = new ComposerController({
        focusManager: new FocusManager(),
        engines: [],
        initialTempoTier: "off",
      });
      controller.stepTempoTier("next");
      expect(controller.snapshot().tempoTier).toBe("minimal");
      controller.stepTempoTier("prev");
      expect(controller.snapshot().tempoTier).toBe("off");
      controller.stepTempoTier("prev");
      expect(controller.snapshot().tempoTier).toBe("off");
    });

    it("jumpTempoTierToEdge jumps straight to the first/last tier", () => {
      const controller = makeController();
      controller.jumpTempoTierToEdge("end");
      expect(controller.snapshot().tempoTier).toBe("ultra");
      controller.jumpTempoTierToEdge("home");
      expect(controller.snapshot().tempoTier).toBe("off");
    });

    it("tempoValueText reads the current tier's aria-valuetext", () => {
      const controller = new ComposerController({
        focusManager: new FocusManager(),
        engines: [],
        initialTempoTier: "high",
      });
      expect(controller.tempoValueText()).toBe("Andante · 高思考");
    });
  });

  describe("hands-off mode and send controls", () => {
    it("setHandsOffMode clamps to what the selected engine supports", () => {
      const controller = makeController();
      controller.selectEngine("antigravity");
      controller.setHandsOffMode("virtuoso");
      expect(controller.snapshot().handsOffMode).toBe("baton");
    });

    it("setHandsOffMode is unrestricted when no engine is selected yet", () => {
      const controller = makeController();
      controller.setHandsOffMode("virtuoso");
      expect(controller.snapshot().handsOffMode).toBe("virtuoso");
    });

    it("supportedHandsOffModes reflects the selected engine's support, defaulting when none selected", () => {
      const controller = makeController();
      expect(controller.supportedHandsOffModes()).toEqual(["baton", "virtuoso"]);
      controller.selectEngine("antigravity");
      expect(controller.supportedHandsOffModes()).toEqual(["baton"]);
    });

    it("isSendableKeydown rejects IME composition and keyCode 229", () => {
      const controller = makeController();
      expect(controller.isSendableKeydown({ isComposing: false, keyCode: 13 })).toBe(true);
      expect(controller.isSendableKeydown({ isComposing: true, keyCode: 13 })).toBe(false);
      expect(controller.isSendableKeydown({ isComposing: false, keyCode: 229 })).toBe(false);
    });

    it("submitAction enqueues while running and sends while idle", () => {
      const controller = makeController();
      expect(controller.submitAction()).toEqual({ kind: "send" });
      controller.setRunState("running");
      expect(controller.submitAction()).toEqual({ kind: "enqueue" });
    });

    it("handleEsc stops immediately while running", () => {
      const controller = makeController();
      controller.setRunState("running");
      expect(controller.handleEsc(1_000)).toEqual({ kind: "stop" });
      expect(controller.snapshot().escArmedAt).toBeNull();
    });

    it("handleEsc arms then clears within the double-Esc window while idle", () => {
      const controller = makeController();
      const first = controller.handleEsc(1_000);
      expect(first).toEqual({ kind: "arm", armedAt: 1_000 });
      expect(controller.snapshot().escArmedAt).toBe(1_000);

      const second = controller.handleEsc(1_300);
      expect(second).toEqual({ kind: "clear" });
      expect(controller.snapshot().escArmedAt).toBeNull();
    });

    it("handleEsc re-arms instead of clearing once the window has elapsed", () => {
      const controller = makeController();
      controller.handleEsc(1_000);
      const late = controller.handleEsc(2_000);
      expect(late).toEqual({ kind: "arm", armedAt: 2_000 });
      expect(controller.snapshot().escArmedAt).toBe(2_000);
    });

    it("setRunState resets any armed double-Esc window", () => {
      const controller = makeController();
      controller.handleEsc(1_000);
      expect(controller.snapshot().escArmedAt).toBe(1_000);
      controller.setRunState("running");
      expect(controller.snapshot().escArmedAt).toBeNull();
      controller.setRunState("idle");
      expect(controller.snapshot().escArmedAt).toBeNull();
    });
  });
});
