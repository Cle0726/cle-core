import { render } from "lit";
import { expect, it } from "vitest";
import { cdp } from "vitest/browser";
import { renderAgentFiles } from "./panels-status-files.ts";

it("keeps the file preview open when a drag starts in the panel and ends on its backdrop", async () => {
  const host = document.createElement("main");
  document.body.append(host);
  try {
    render(
      renderAgentFiles({
        agentId: "synthetic",
        agentFilesList: {
          agentId: "synthetic",
          workspace: "/fixture",
          files: [{ name: "NOTE.md", path: "/fixture/NOTE.md", missing: false, size: 24 }],
        },
        agentFilesLoading: false,
        agentFilesError: null,
        agentFileActive: "NOTE.md",
        agentFileContents: { "NOTE.md": "# Synthetic preview" },
        agentFileDrafts: {},
        agentFileSaving: false,
        onLoadFiles: () => {},
        onSelectFile: () => {},
        onFileDraftChange: () => {},
        onFileReset: () => {},
        onFileSave: () => {
          throw new Error("This test must not save a file");
        },
      }),
      host,
    );
    const dialog = host.querySelector<HTMLDialogElement>(".md-preview-dialog");
    const panel = host.querySelector<HTMLElement>(".md-preview-dialog__panel");
    const trigger = host.querySelector<HTMLButtonElement>(".agent-file-actions button");
    if (!dialog || !panel || !trigger) {
      throw new Error("The real preview did not render");
    }
    dialog.style.cssText = "width:320px;padding:0;margin:auto;";
    panel.style.minHeight = "180px";
    trigger.click();
    expect(dialog.open).toBe(true);
    const iframe = window.frameElement?.getBoundingClientRect();
    const frameX = iframe?.left ?? 0;
    const frameY = iframe?.top ?? 0;
    const rect = panel.getBoundingClientRect();
    const inside = {
      x: frameX + rect.left + rect.width / 2,
      y: frameY + rect.top + rect.height / 2,
    };
    const outside = { x: frameX + Math.max(2, rect.left - 24), y: frameY + rect.top + 30 };
    const session = cdp();
    const tracker: Element[] = [];
    dialog.addEventListener("pointerdown", (event) => {
      if (event.target instanceof Element) {
        tracker.push(event.target);
      }
    });
    const drag = async (from: typeof inside, to: typeof inside) => {
      await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...from });
      await session.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        button: "left",
        buttons: 1,
        clickCount: 1,
        ...from,
      });
      await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", buttons: 1, ...to });
      await session.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        button: "left",
        clickCount: 1,
        ...to,
      });
    };
    await drag(inside, outside);
    expect(tracker[0] && panel.contains(tracker[0])).toBe(true);
    const afterDragOut = dialog.open;
    if (!dialog.open) {
      trigger.click();
    }
    await drag(outside, inside);
    expect(tracker.at(-1)).toBe(dialog);
    const afterDragIn = dialog.open;
    if (!dialog.open) {
      trigger.click();
    }
    await drag(outside, outside);
    expect(tracker.at(-1)).toBe(dialog);
    expect(dialog.open).toBe(false);
    expect([afterDragOut, afterDragIn]).toEqual([true, true]);
  } finally {
    render(null, host);
    host.remove();
  }
});
