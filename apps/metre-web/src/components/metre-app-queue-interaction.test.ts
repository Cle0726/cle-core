/* @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { deepActiveElement } from "../a11y/index.js";
import { createBoundComposerWiring } from "../controllers/composer-live-wiring.js";
import { createMemoryStorage } from "../state/workspace-prefs-bridge.js";
import type { MetreComposerBar } from "./composer/metre-composer-bar.js";
import type { MetreQueueStrip } from "./composer/metre-queue-strip.js";
import { MetreApp } from "./metre-app.js";

const A = "agent:metre:a";
const B = "agent:metre:b";

function mountApp() {
  const app = new MetreApp();
  app.model = {
    sessions: [
      { key: A, label: "A" },
      { key: B, label: "B" },
    ],
    selectedKey: A,
    connection: "connected",
    streaming: true,
  };
  let seq = 0;
  const request = vi.fn(async () => ({ ok: true }));
  const { wiring, dispose } = createBoundComposerWiring(app, {
    rpc: { request },
    storage: createMemoryStorage(),
    refreshSessions: () => {},
    onChange: () => {
      app.model = { ...app.model, composerLive: wiring.getState() };
    },
    createId: () => String(++seq),
  });
  function select(sessionKey: string) {
    wiring.syncSessionState({ sessionKey, streaming: true, locked: false, connected: true });
    app.model = { ...app.model, selectedKey: sessionKey, composerLive: wiring.getState() };
  }
  select(A);
  document.body.append(app);
  return { app, wiring, select, request, dispose };
}

async function composerAndStrip(app: MetreApp) {
  await app.updateComplete;
  const bar = app.shadowRoot!.querySelector<MetreComposerBar>("metre-composer-bar")!;
  await bar.updateComplete;
  const strip = bar.shadowRoot!.querySelector<MetreQueueStrip>("metre-queue-strip")!;
  await strip.updateComplete;
  return { bar, strip };
}

function toggle(strip: MetreQueueStrip) {
  return strip.shadowRoot!.querySelector<HTMLButtonElement>(".toggle")!;
}

async function expandAndFocusFirstEdit(strip: MetreQueueStrip) {
  toggle(strip).click();
  await strip.updateComplete;
  const edit = strip.shadowRoot!.querySelector<HTMLButtonElement>(".row .edit")!;
  edit.focus();
  expect(deepActiveElement(document)).toBe(edit);
  return edit;
}

function jumpFromRow(edit: HTMLButtonElement, digit: string) {
  const keydown = new KeyboardEvent("keydown", {
    key: digit,
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  edit.dispatchEvent(keydown);
  expect(keydown.defaultPrevented).toBe(true);
}

describe("MetreApp queue interactions", () => {
  it("focuses only a successful row edit and keeps its attachments and quote without sending", async () => {
    const { app, wiring, request, dispose } = mountApp();
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      await wiring.submit({ sessionKey: A, text: "还在排队" });
      wiring.addFiles([{ id: "file-1", name: "queue.txt", size: 5, mimeType: "text/plain" }]);
      wiring.setQuotedReply({ messageId: "reply-1", excerpt: "要恢复的引用" });
      const target = await wiring.submit({ sessionKey: A, text: "回来继续改" });
      expect(target.kind).toBe("queued");

      outside.focus();
      app.setComposerDraft("被动写入");
      const { bar, strip } = await composerAndStrip(app);
      const input = bar.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")!;
      expect(input.value).toBe("被动写入");
      expect(document.activeElement).toBe(outside);

      toggle(strip).click();
      await strip.updateComplete;
      const row = Array.from(strip.shadowRoot!.querySelectorAll<HTMLElement>(".row")).find(
        (item) => item.dataset.id === target.queueItemId,
      );
      const edit = row!.querySelector<HTMLButtonElement>(".edit")!;
      edit.focus();
      expect(deepActiveElement(document)).toBe(edit);
      edit.click();

      await vi.waitFor(() => {
        expect(bar.shadowRoot!.activeElement).toBe(input);
        expect(input.value).toBe("回来继续改");
        expect(input.selectionStart).toBe(input.value.length);
      });
      expect(wiring.getState().queuedItems.map((item) => item.text)).toEqual(["还在排队"]);
      expect(bar.attachments.entries.map((entry) => entry.displayName)).toEqual(["queue.txt"]);
      expect(bar.quotedReply).toMatchObject({ messageId: "reply-1", excerpt: "要恢复的引用" });
      expect(request).not.toHaveBeenCalled();
    } finally {
      dispose();
      app.remove();
      outside.remove();
    }
  });

  it("restores a draft without stealing preexisting focus from an unrelated shadow input", async () => {
    const { app, wiring, request, dispose } = mountApp();
    const overlay = document.createElement("div");
    const overlayInput = document.createElement("input");
    overlay.attachShadow({ mode: "open" }).append(overlayInput);
    document.body.append(overlay);
    try {
      const direct = await wiring.submit({ sessionKey: A, text: "直接恢复的草稿" });
      const click = await wiring.submit({ sessionKey: A, text: "未聚焦按钮恢复的草稿" });
      await wiring.submit({ sessionKey: A, text: "仍在队尾" });
      overlayInput.focus();
      expect(deepActiveElement(document)).toBe(overlayInput);

      expect(wiring.editQueuedItem(direct.queueItemId!)).toBe("直接恢复的草稿");
      const { bar, strip } = await composerAndStrip(app);
      const composerInput = bar.shadowRoot!.querySelector("textarea")!;
      expect(composerInput.value).toBe("直接恢复的草稿");
      expect(deepActiveElement(document)).toBe(overlayInput);

      toggle(strip).click();
      await strip.updateComplete;
      const row = Array.from(strip.shadowRoot!.querySelectorAll<HTMLElement>(".row")).find(
        (item) => item.dataset.id === click.queueItemId,
      );
      row!.querySelector<HTMLButtonElement>(".edit")!.click();
      await composerAndStrip(app);
      expect(composerInput.value).toBe("未聚焦按钮恢复的草稿");
      expect(deepActiveElement(document)).toBe(overlayInput);
      expect(wiring.getState().queuedItems.map((item) => item.text)).toEqual(["仍在队尾"]);
      expect(request).not.toHaveBeenCalled();
    } finally {
      dispose();
      app.remove();
      overlay.remove();
    }
  });

  it("does not steal focus after an edit when the user moves to another composer control", async () => {
    const { app, wiring, request, dispose } = mountApp();
    try {
      await wiring.submit({ sessionKey: A, text: "要编辑" });
      await wiring.submit({ sessionKey: A, text: "保留待发" });
      const { bar, strip } = await composerAndStrip(app);
      const edit = await expandAndFocusFirstEdit(strip);
      const attachmentButton = bar.shadowRoot!.querySelector<HTMLButtonElement>(".attach")!;
      edit.click();
      attachmentButton.focus();
      await composerAndStrip(app);

      expect(bar.shadowRoot!.querySelector("textarea")?.value).toBe("要编辑");
      expect(deepActiveElement(document)).toBe(attachmentButton);
      expect(request).not.toHaveBeenCalled();
    } finally {
      dispose();
      app.remove();
    }
  });

  it("suppresses delayed edit focus across a coalesced A to B to A switch", async () => {
    const { app, wiring, select, request, dispose } = mountApp();
    try {
      await wiring.submit({ sessionKey: A, text: "同一个会话的旧编辑" });
      await wiring.submit({ sessionKey: A, text: "留在 A" });
      await wiring.submit({ sessionKey: B, text: "留在 B", streaming: true });
      const { strip } = await composerAndStrip(app);
      const edit = await expandAndFocusFirstEdit(strip);
      edit.click();
      select(B);
      select(A);
      const { bar, strip: back } = await composerAndStrip(app);

      expect(toggle(back).getAttribute("aria-expanded")).toBe("false");
      expect(deepActiveElement(document)).not.toBe(bar.shadowRoot!.querySelector("textarea"));
      expect(back.shadowRoot!.querySelector(".peek")?.textContent).toContain("留在 A");
      expect(request).not.toHaveBeenCalled();
    } finally {
      dispose();
      app.remove();
    }
  });

  it("restores the toggle only when keyboard switching leaves a removed row's focus unowned", async () => {
    const { app, wiring, select, request, dispose } = mountApp();
    app.addEventListener("metre-session-jump", (event) => {
      select((event as CustomEvent<{ key: string }>).detail.key);
    });
    const other = document.createElement("button");
    document.body.append(other);
    try {
      await wiring.submit({ sessionKey: A, text: "A 的待发" });
      await wiring.submit({ sessionKey: B, text: "B 的待发", streaming: true });
      const { strip } = await composerAndStrip(app);
      const aEdit = await expandAndFocusFirstEdit(strip);
      jumpFromRow(aEdit, "2");
      const { strip: b } = await composerAndStrip(app);

      expect(app.model.selectedKey).toBe(B);
      expect(aEdit.isConnected).toBe(false);
      expect(toggle(b).getAttribute("aria-expanded")).toBe("false");
      expect(deepActiveElement(document)).toBe(toggle(b));

      const bEdit = await expandAndFocusFirstEdit(b);
      jumpFromRow(bEdit, "1");
      other.focus();
      const { strip: a } = await composerAndStrip(app);
      expect(app.model.selectedKey).toBe(A);
      expect(bEdit.isConnected).toBe(false);
      expect(toggle(a).getAttribute("aria-expanded")).toBe("false");
      expect(deepActiveElement(document)).toBe(other);
      expect(request).not.toHaveBeenCalled();
    } finally {
      dispose();
      app.remove();
      other.remove();
    }
  });

  it("collapses on A to B and back with both queues busy, but not on updates within A", async () => {
    const { app, wiring, select, request, dispose } = mountApp();
    try {
      await wiring.submit({ sessionKey: A, text: "A 的待发" });
      await wiring.submit({ sessionKey: B, text: "B 的待发", streaming: true });
      const { strip: first } = await composerAndStrip(app);
      toggle(first).click();
      await first.updateComplete;
      expect(toggle(first).getAttribute("aria-expanded")).toBe("true");

      await wiring.submit({ sessionKey: A, text: "A 的第二条" });
      const { strip: stillA } = await composerAndStrip(app);
      expect(toggle(stillA).getAttribute("aria-expanded")).toBe("true");
      expect(stillA.shadowRoot!.querySelectorAll(".row")).toHaveLength(2);

      select(B);
      const { strip: b } = await composerAndStrip(app);
      expect(toggle(b).getAttribute("aria-expanded")).toBe("false");
      expect(b.shadowRoot!.querySelector(".peek")?.textContent).toContain("B 的待发");
      toggle(b).click();
      await b.updateComplete;
      expect(toggle(b).getAttribute("aria-expanded")).toBe("true");

      select(A);
      const { strip: a } = await composerAndStrip(app);
      expect(toggle(a).getAttribute("aria-expanded")).toBe("false");
      expect(a.shadowRoot!.querySelector(".count")?.textContent).toContain("2");
      expect(a.shadowRoot!.querySelector(".peek")?.textContent).toContain("A 的待发");
      expect(request).not.toHaveBeenCalled();
    } finally {
      dispose();
      app.remove();
    }
  });
});
