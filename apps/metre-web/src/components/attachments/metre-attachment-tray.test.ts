/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-attachment-tray.ts";
import type { AttachmentRemovedEventDetail, MetreAttachmentTray } from "./metre-attachment-tray.ts";
import {
  ATTACHMENT_KIND_LABEL,
  type AttachmentEntry,
  type AttachmentFile,
  type AttachmentModel,
} from "../../state/attachment-state.ts";

function file(overrides: Partial<AttachmentFile> = {}): AttachmentFile {
  return { id: "f1", name: "photo.png", size: 1024, ...overrides };
}

function entry(overrides: Partial<AttachmentEntry> = {}): AttachmentEntry {
  const resolvedFile = overrides.file ?? file();
  return {
    file: resolvedFile,
    kind: "image",
    displayName: resolvedFile.name,
    ...overrides,
  };
}

async function mountTray(
  model: AttachmentModel,
): Promise<{ container: HTMLDivElement; el: MetreAttachmentTray }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-attachment-tray .model=${model}></metre-attachment-tray>`, container);
  const el = container.querySelector("metre-attachment-tray") as MetreAttachmentTray;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-attachment-tray", () => {
  it("renders no tray element at all when the model has no entries (empty state)", async () => {
    const { el } = await mountTray({ entries: [] });
    expect(el.shadowRoot!.querySelector(".tray")).toBeNull();
  });

  it("renders one chip per entry with the entry's kind label and display name, in entry order", async () => {
    const model: AttachmentModel = {
      entries: [
        entry({ file: file({ id: "a", name: "a.png" }), kind: "image", displayName: "a.png" }),
        entry({ file: file({ id: "b", name: "b.ts" }), kind: "code", displayName: "b.ts" }),
        entry({ file: file({ id: "c", name: "c.pdf" }), kind: "document", displayName: "c.pdf" }),
        entry({ file: file({ id: "d", name: "d.bin" }), kind: "unknown", displayName: "d.bin" }),
      ],
    };
    const { el } = await mountTray(model);

    expect(el.shadowRoot!.querySelectorAll(".chip").length).toBe(4);
    const kinds = [...el.shadowRoot!.querySelectorAll(".kind")].map((node) => node.textContent);
    expect(kinds).toEqual([
      ATTACHMENT_KIND_LABEL.image,
      ATTACHMENT_KIND_LABEL.code,
      ATTACHMENT_KIND_LABEL.document,
      ATTACHMENT_KIND_LABEL.unknown,
    ]);
    const names = [...el.shadowRoot!.querySelectorAll(".name")].map((node) => node.textContent);
    expect(names).toEqual(["a.png", "b.ts", "c.pdf", "d.bin"]);
  });

  it("exposes list/listitem roles and a Chinese aria-label on the tray for screen readers", async () => {
    const { el } = await mountTray({ entries: [entry()] });
    const list = el.shadowRoot!.querySelector(".tray")!;
    expect(list.getAttribute("role")).toBe("list");
    expect(list.getAttribute("aria-label")).toBe("附件");
    expect(el.shadowRoot!.querySelector(".chip")!.getAttribute("role")).toBe("listitem");
  });

  it("sets the name's title and the remove button's aria-label from the entry's display name", async () => {
    const { el } = await mountTray({ entries: [entry({ displayName: "我的文件.docx" })] });
    const nameSpan = el.shadowRoot!.querySelector(".name")!;
    expect(nameSpan.getAttribute("title")).toBe("我的文件.docx");
    const removeButton = el.shadowRoot!.querySelector(".remove")!;
    expect(removeButton.getAttribute("aria-label")).toBe("移除附件 我的文件.docx");
  });

  it("keeps an already focused remove action bound to its file when an earlier chip disappears", async () => {
    const entries = ["a", "b", "c"].map((id) => entry({ file: file({ id, name: id + ".png" }) }));
    const { el } = await mountTray({ entries });
    const root = el.shadowRoot!;
    const focused = root.querySelectorAll<HTMLButtonElement>(".remove")[1]!;
    focused.focus();
    expect(root.activeElement).toBe(focused);
    const removed = vi.fn();
    el.addEventListener("attachment-removed", (event) => {
      removed((event as CustomEvent<AttachmentRemovedEventDetail>).detail.id);
    });
    // The owner publishes a new snapshot; the keyboard user hasn't moved from b.
    el.model = { entries: ["b", "c"].map((id) => entry({ file: file({ id, name: id + ".png" }) })) };
    await el.updateComplete;
    expect(removed).not.toHaveBeenCalled();
    expect(root.activeElement).toBe(focused);
    (root.activeElement as HTMLButtonElement).click();
    expect(removed.mock.calls).toEqual([["b"]]);
    expect(focused.getAttribute("aria-label")).toBe("移除附件 b.png");
  });

  it("moves to a surviving neighbor only when the removed chip owned focus", async () => {
    const entries = ["a", "b", "c"].map((id) => entry({ file: file({ id, name: id + ".png" }) }));
    const { container, el } = await mountTray({ entries });
    const root = el.shadowRoot!;
    root.querySelectorAll<HTMLButtonElement>(".remove")[1]!.focus();
    el.model = { entries: [entries[0]!, entries[2]!] };
    await el.updateComplete;
    expect(root.activeElement?.getAttribute("aria-label")).toBe("移除附件 c.png");
    el.model = { entries: [entries[0]!] };
    await el.updateComplete;
    expect(root.activeElement?.getAttribute("aria-label")).toBe("移除附件 a.png");
    const outside = document.createElement("button");
    container.append(outside);
    outside.focus();
    el.model = { entries: [entries[2]!] };
    await el.updateComplete;
    expect(document.activeElement).toBe(outside);
  });

  it("dispatches attachment-removed with exactly the clicked entry's file id, not any other entry's", async () => {
    const model: AttachmentModel = {
      entries: [
        entry({ file: file({ id: "first", name: "first.png" }), displayName: "first.png" }),
        entry({ file: file({ id: "second", name: "second.png" }), displayName: "second.png" }),
      ],
    };
    const { el } = await mountTray(model);
    const handler = vi.fn();
    el.addEventListener("attachment-removed", (event) =>
      handler((event as CustomEvent<AttachmentRemovedEventDetail>).detail),
    );

    const buttons = el.shadowRoot!.querySelectorAll(".remove");
    (buttons[1] as HTMLButtonElement).click();

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ id: "second" });
  });

  it("renders a crafted display name as literal escaped text, never as markup", async () => {
    const dangerous = "<b>evil</b>&amp;";
    const { el } = await mountTray({ entries: [entry({ displayName: dangerous })] });
    const nameSpan = el.shadowRoot!.querySelector(".name")!;
    expect(nameSpan.textContent).toBe(dangerous);
    expect(nameSpan.querySelector("b")).toBeNull();
  });

  it("switches between empty and populated as the model is replaced (no stale chips left behind)", async () => {
    const { container } = await mountTray({ entries: [] });
    expect(
      (container.querySelector("metre-attachment-tray") as MetreAttachmentTray).shadowRoot!.querySelector(".tray"),
    ).toBeNull();

    render(
      html`<metre-attachment-tray .model=${{ entries: [entry()] } as AttachmentModel}></metre-attachment-tray>`,
      container,
    );
    const populated = container.querySelector("metre-attachment-tray") as MetreAttachmentTray;
    await populated.updateComplete;
    expect(populated.shadowRoot!.querySelector(".tray")).not.toBeNull();
    expect(populated.shadowRoot!.querySelectorAll(".chip").length).toBe(1);

    render(
      html`<metre-attachment-tray .model=${{ entries: [] } as AttachmentModel}></metre-attachment-tray>`,
      container,
    );
    const emptiedAgain = container.querySelector("metre-attachment-tray") as MetreAttachmentTray;
    await emptiedAgain.updateComplete;
    expect(emptiedAgain.shadowRoot!.querySelector(".tray")).toBeNull();
  });
});
