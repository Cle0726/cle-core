/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-export-dialog.ts";
import { countRedactionHits, type ExportConfirmDetail } from "./metre-export-dialog.ts";
import type { MetreExportDialog } from "./metre-export-dialog.ts";
import { historyMessageToTurnItem } from "../../state/thread-history.js";
import type { ThreadTurnItem } from "../../state/thread-store.js";

function makeItems(overrides: Partial<Record<string, unknown>> = {}): readonly ThreadTurnItem[] {
  return [
    {
      type: "event",
      id: "evt-1",
      kind: "message",
      envelope: {
        seq: 1,
        threadId: "t-1",
        kind: "message",
        at: 100,
        payload: { role: "user", text: "hello there", ...overrides },
      },
    } as unknown as ThreadTurnItem,
  ];
}

async function mountDialog(
  props: Partial<Pick<MetreExportDialog, "open" | "sessionTitle" | "threadId" | "items">> = {},
): Promise<{ container: HTMLDivElement; el: MetreExportDialog }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-export-dialog
      .open=${props.open ?? true}
      .sessionTitle=${props.sessionTitle ?? "测试会话"}
      .threadId=${props.threadId ?? "agent:main:main"}
      .items=${props.items ?? makeItems()}
    ></metre-export-dialog>`,
    container,
  );
  const el = container.querySelector("metre-export-dialog") as MetreExportDialog;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("countRedactionHits", () => {
  it("counts a short masked token", () => {
    expect(countRedactionHits('token="***"')).toBe(1);
  });

  it("counts a long masked token's affix pair", () => {
    expect(countRedactionHits("token: sk-a...z789")).toBe(1);
  });

  it("counts a redacted PEM block marker", () => {
    expect(countRedactionHits("-----BEGIN KEY-----\n...redacted...\n-----END KEY-----")).toBe(1);
  });

  it("returns zero for plain prose with no masking markers", () => {
    expect(countRedactionHits("just an ordinary sentence, nothing secret here")).toBe(0);
  });

  it("sums multiple distinct markers in the same content", () => {
    expect(countRedactionHits("a=*** b=sk-a...z789 c=***")).toBe(3);
  });
});

describe("export confirmation ownership", () => {
  it("blocks confirmation during a thread switch and after dismissal", async () => {
    const { el } = await mountDialog({ threadId: "before" });
    const confirm = vi.fn();
    el.addEventListener("metre-export-confirm", confirm);
    const button = () => el.renderRoot.querySelector<HTMLButtonElement>(".export-btn--primary")!;
    el.threadId = "after";
    el.sessionTitle = "新会话";
    button().click();
    expect(confirm).not.toHaveBeenCalled();
    await el.updateComplete;
    button().click();
    expect(confirm).toHaveBeenCalledTimes(1);
    el.open = false;
    button().click();
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

describe("MetreExportDialog", () => {
  it("renders nothing when closed", async () => {
    const { el } = await mountDialog({ open: false });
    expect(el.renderRoot.querySelector("dialog")).toBeNull();
  });

  it("renders the dialog with required accessibility attributes when open", async () => {
    const { el } = await mountDialog({ open: true });
    const dialog = el.renderRoot.querySelector("dialog");
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute("role")).toBe("dialog");
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(dialog?.getAttribute("aria-label")).toBe("导出会话");
  });

  it("defaults to markdown format and shows the .md filename", async () => {
    const { el } = await mountDialog({ sessionTitle: "My Session" });
    const select = el.renderRoot.querySelector<HTMLSelectElement>("select.format-select");
    expect(select?.value).toBe("markdown");
    const filename = el.renderRoot.querySelector(".filename-preview")?.textContent?.trim();
    expect(filename).toBe("My Session.md");
  });

  it("switches to json format and updates the filename preview", async () => {
    const { el } = await mountDialog({ sessionTitle: "My Session" });
    const select = el.renderRoot.querySelector<HTMLSelectElement>("select.format-select");
    expect(select).not.toBeNull();
    select!.value = "json";
    select!.dispatchEvent(new Event("change"));
    await el.updateComplete;
    const filename = el.renderRoot.querySelector(".filename-preview")?.textContent?.trim();
    expect(filename).toBe("My Session.json");
  });

  it("sanitizes an unsafe session title into a safe filename", async () => {
    const { el } = await mountDialog({ sessionTitle: 'weird/name:*?"<>|title' });
    const filename = el.renderRoot.querySelector(".filename-preview")?.textContent?.trim();
    expect(filename).not.toMatch(/[\\/:*?"<>|]/);
    expect(filename?.endsWith(".md")).toBe(true);
  });

  it("renders the redaction checkbox checked and disabled by default (cannot be turned off)", async () => {
    const { el } = await mountDialog();
    const checkbox = el.renderRoot.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(checkbox?.checked).toBe(true);
    expect(checkbox?.disabled).toBe(true);
  });

  it("redacts a sensitive string out of the exported content before it ever reaches the dialog", async () => {
    const items = makeItems({ text: "api_key=AIzaSyA1234567890ABCDEFGHIJKLMNOPQRSTU" });
    const { el } = await mountDialog({ items });
    const hint = el.renderRoot.querySelector(".redaction-hint")?.textContent ?? "";
    expect(hint).not.toContain("AIzaSyA1234567890ABCDEFGHIJKLMNOPQRSTU");
    expect(hint).toMatch(/\d+/);
  });

  it("shows no redaction hint when the content has nothing sensitive", async () => {
    const items = makeItems({ text: "nothing sensitive in here" });
    const { el } = await mountDialog({ items });
    const hint = el.renderRoot.querySelector(".redaction-hint")?.textContent?.trim();
    expect(hint).toBe("未发现需脱敏内容");
  });

  it.each(["\n", "\r\n"])("preserves %j inside fenced code and separates the exported messages", async (eol) => {
    const fence = "```";
    const body = ["", "", fence + "python", 's = """LEFT', "", "", 'RIGHT"""', fence].join(eol);
    const next = ["", "keep two spaces  ", "next line"].join(eol);
    const items = [body, next].map((text, i) => historyMessageToTurnItem("fixture", {
      messageId: "m" + i, idempotencyKey: null, runId: null, role: i === 0 ? "assistant" : "user",
      text: text + eol + eol, timestamp: null, raw: {},
    }, i));
    const { el } = await mountDialog({ sessionTitle: "Spacing", threadId: "fixture", items });
    const exports: ExportConfirmDetail[] = [];
    el.addEventListener("metre-export-confirm", (event) => {
      event.stopImmediatePropagation(); // capture the handoff; never download a file
      exports.push((event as CustomEvent<ExportConfirmDetail>).detail);
    }, true);
    const confirm = [...el.renderRoot.querySelectorAll("button")].find(b => b.textContent?.trim() === "导出")!;
    confirm.click();
    const select = el.renderRoot.querySelector("select")!;
    select.value = "json";
    select.dispatchEvent(new Event("change"));
    await el.updateComplete;
    confirm.click();
    expect(exports[1]?.filename).toBe("Spacing.json");
    expect(JSON.parse(exports[1]!.content).items).toEqual(items);
    expect(exports[0]).toEqual({
      format: "markdown", redacted: true, filename: "Spacing.md",
      content: "# Spacing\n\n**assistant**：" + body + "\n\n**user**：" + next + "\n",
    });
  });


  it("dispatches metre-export-confirm with format, filename and redacted content", async () => {
    const items = makeItems({ text: "api_key=AIzaSyA1234567890ABCDEFGHIJKLMNOPQRSTU" });
    const { el } = await mountDialog({ sessionTitle: "My Session", items });
    const handler = vi.fn();
    el.addEventListener("metre-export-confirm", (event) => {
      handler((event as CustomEvent<ExportConfirmDetail>).detail);
    });
    const exportButton = Array.from(el.renderRoot.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "导出",
    );
    expect(exportButton).toBeDefined();
    exportButton!.click();
    expect(handler).toHaveBeenCalledTimes(1);
    const detail = handler.mock.calls[0]![0] as ExportConfirmDetail;
    expect(detail.format).toBe("markdown");
    expect(detail.redacted).toBe(true);
    expect(detail.filename).toBe("My Session.md");
    expect(detail.content).not.toContain("AIzaSyA1234567890ABCDEFGHIJKLMNOPQRSTU");
  });

  it("dispatches metre-export-close on Escape without dispatching a confirm event", async () => {
    const { el } = await mountDialog();
    const closeHandler = vi.fn();
    const confirmHandler = vi.fn();
    el.addEventListener("metre-export-close", closeHandler);
    el.addEventListener("metre-export-confirm", confirmHandler);
    const dialog = el.renderRoot.querySelector("dialog");
    dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(closeHandler).toHaveBeenCalledTimes(1);
    expect(confirmHandler).not.toHaveBeenCalled();
  });

  it("dispatches metre-export-close when the cancel button is clicked", async () => {
    const { el } = await mountDialog();
    const closeHandler = vi.fn();
    el.addEventListener("metre-export-close", closeHandler);
    const cancelButton = Array.from(el.renderRoot.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "取消",
    );
    expect(cancelButton).toBeDefined();
    cancelButton!.click();
    expect(closeHandler).toHaveBeenCalledTimes(1);
  });
});

it("consumes Escape once without closing an outer overlay", async () => {
  const { container, el } = await mountDialog();
  const close = vi.fn();
  const outer = vi.fn();
  el.addEventListener("metre-export-close", close);
  container.addEventListener("keydown", outer);
  const key = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true, composed: true });
  el.renderRoot.querySelector("select")!.dispatchEvent(key);
  expect(close).toHaveBeenCalledTimes(1);
  expect(key.defaultPrevented).toBe(true);
  expect(outer).not.toHaveBeenCalled();
});

it("leaves an already handled Escape to the inner control", async () => {
  const { el } = await mountDialog();
  const close = vi.fn();
  el.addEventListener("metre-export-close", close);
  const key = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true });
  key.preventDefault();
  el.renderRoot.querySelector("select")!.dispatchEvent(key);
  expect(close).not.toHaveBeenCalled();
});

it.each(["abcd1234ef==", "~abc1234defg"])("reports masked non-word token edges in the export preview (%s)", async (sample) => {
  const { el } = await mountDialog({ items: makeItems({ text: "Authorization: Bearer " + sample }) });
  expect(el.renderRoot.querySelector(".redaction-hint")?.textContent?.trim()).toBe("已脱敏 1 处潜在敏感内容");
});
