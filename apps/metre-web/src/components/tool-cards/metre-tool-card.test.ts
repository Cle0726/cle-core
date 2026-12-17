/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MetreToolCard, MetreToolCardCopyEvent } from "./metre-tool-card.ts";

async function mountCard(payload: unknown): Promise<{ container: HTMLDivElement; el: MetreToolCard }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-tool-card id="ev-1" .payload=${payload}></metre-tool-card>`, container);
  const el = container.querySelector("metre-tool-card") as MetreToolCard;
  await el.updateComplete;
  return { container, el };
}

// Always use a synthetic clipboard; these tests never touch a host clipboard.
const writeText = vi.fn<(text: string) => Promise<void>>();
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});

afterEach(() => {
  if (originalClipboard) {
    Object.defineProperty(navigator, "clipboard", originalClipboard);
  } else {
    Reflect.deleteProperty(navigator, "clipboard");
  }
  document.body.innerHTML = "";
});

describe("metre-tool-card", () => {
  it("renders collapsed by default, never auto-expanding", async () => {
    const { el } = await mountCard({ toolName: "bash", status: "running", stdout: "hello" });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(el.shadowRoot!.querySelector(".body")).toBeNull();
  });

  it("shows the kind label, title and status mark in the header", async () => {
    const { el } = await mountCard({ toolName: "bash", status: "running" });
    expect(el.shadowRoot!.querySelector(".kind")!.textContent).toBe("命令");
    expect(el.shadowRoot!.querySelector(".title")!.textContent).toBe("bash");
    expect(el.shadowRoot!.querySelector(".status")!.textContent).toBe("运行中");
  });

  it.each([
    ["tool_call_update", "completed", "已完成"],
    ["tool_call_update", "failed", "失败"],
    ["tool_call", "completed", "已完成"],
    ["tool_call_update", "in_progress", "运行中"],
    ["tool_call", "pending", "运行中"],
  ])("shows ACP %s/%s without exposing other nested fields", async (sessionUpdate, status, label) => {
    // The bridge retains the ACP update in item, not in the outer status field.
    const { el } = await mountCard({
      provider: "antigravity",
      turnId: "turn-one",
      item: {
        sessionUpdate,
        toolCallId: "job-one",
        kind: "execute",
        status,
        title: "nested-only title",
        rawInput: { command: "nested-only command" },
        rawOutput: "nested-only output",
      },
    });
    const root = el.shadowRoot!;
    expect(root.querySelector(".status")!.textContent).toBe(label);
    expect(root.querySelector(".title")!.textContent).toBe("工具调用");
    root.querySelector<HTMLButtonElement>(".header")!.click();
    await el.updateComplete;
    expect(root.querySelector(".body pre")).toBeNull();
    expect(root.textContent).not.toContain("nested-only");
  });

  it("keeps outer status precedence and ignores unrelated or malformed nested states", async () => {
    const item = { sessionUpdate: "tool_call_update", toolCallId: "job-one", status: "completed" };
    const outer = { provider: "antigravity", item };
    const controls = [
      [{ ...outer, status: "running" }, "运行中"],
      [{ ...outer, state: "rejected" }, "被拒"],
      [{ ...outer, status: "future-status" }, "运行中"],
      [{ ...outer, provider: "codex" }, "运行中"],
      [{ ...outer, item: { ...item, sessionUpdate: "other" } }, "运行中"],
      [{ ...outer, item: { ...item, toolCallId: "" } }, "运行中"],
      [{ ...outer, item: { ...item, status: "success" } }, "运行中"],
    ] as const;
    for (const [payload, label] of controls) {
      const { el } = await mountCard(payload);
      expect(el.shadowRoot!.querySelector(".status")!.textContent).toBe(label);
    }
  });

  it("expands on header click and sets aria-expanded true", async () => {
    const { el } = await mountCard({ toolName: "bash", status: "completed", stdout: "line1\nline2" });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    header.click();
    await el.updateComplete;
    expect(header.getAttribute("aria-expanded")).toBe("true");
    const body = el.shadowRoot!.querySelector(".body");
    expect(body).not.toBeNull();
    expect(body!.querySelector("pre")!.textContent).toBe("line1\nline2");
  });

  it("collapses again on a second header click", async () => {
    const { el } = await mountCard({ toolName: "bash", status: "completed", stdout: "x" });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    header.click();
    await el.updateComplete;
    header.click();
    await el.updateComplete;
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(el.shadowRoot!.querySelector(".body")).toBeNull();
  });

  it("shows a no-output note when the body is empty", async () => {
    const { el } = await mountCard({ toolName: "bash", status: "completed" });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    header.click();
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".body pre")).toBeNull();
    expect(el.shadowRoot!.querySelector(".truncated-note")!.textContent).toContain("无输出");
  });

  it("shows a truncation note when output was clamped", async () => {
    const stdout = Array.from({ length: 600 }, (_, i) => `l${i}`).join("\n");
    const { el } = await mountCard({ toolName: "bash", status: "completed", stdout });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    header.click();
    await el.updateComplete;
    const note = Array.from(el.shadowRoot!.querySelectorAll(".truncated-note")).find((n) =>
      n.textContent?.includes("截断"),
    );
    expect(note).toBeDefined();
  });

  it("only links the summary to mounted details below it", async () => {
    const { el } = await mountCard({
      toolName: "read",
      status: "completed",
      stdout: "synthetic tool result",
    });
    const root = el.shadowRoot!;
    const header = root.querySelector<HTMLButtonElement>(".header")!;
    expect(header.getAttribute("aria-controls")).toBeNull();
    expect(root.querySelector(".body")).toBeNull();

    header.click();
    await el.updateComplete;
    const body = header.nextElementSibling;
    expect(body?.classList.contains("body")).toBe(true);
    expect(body?.getAttribute("aria-labelledby")).toBe(header.id);
    expect(body?.querySelector("pre")?.textContent).toBe("synthetic tool result");
    const controls = header.getAttribute("aria-controls");
    expect(controls).toBe(body?.id);
    expect(root.getElementById(controls!)).toBe(body);

    header.click();
    await el.updateComplete;
    expect(header.getAttribute("aria-controls")).toBeNull();
    expect(root.getElementById(controls!)).toBeNull();
  });

  it("dispatches a copy event with redacted text when copy is used", async () => {
    const { el } = await mountCard({
      toolName: "bash",
      status: "completed",
      stdout: "ghp_fakefillervaluefakefillervalue0123",
    });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    header.click();
    await el.updateComplete;
    let captured: string | null = null;
    el.addEventListener(MetreToolCardCopyEvent.type, (event) => {
      captured = (event as MetreToolCardCopyEvent).text;
    });
    const copyButton = el.shadowRoot!.querySelector(".copy") as HTMLButtonElement;
    copyButton.click();
    expect(captured).toBe("[已脱敏]");
  });

  async function openOutput(payload: unknown) {
    const { el } = await mountCard(payload);
    const root = el.shadowRoot!;
    const header = root.querySelector<HTMLButtonElement>(".header")!;
    header.click();
    await el.updateComplete;
    return { el, root, header, copy: root.querySelector<HTMLButtonElement>(".copy")! };
  }

  it("copies only redacted, visible output once, and only on explicit copy", async () => {
    const lines = ["api_key=FAKESAMPLE", ...Array.from({ length: 499 }, () => "ok"), "hidden tail"];
    const { el, root, header, copy } = await openOutput({ stdout: lines.join("\n"), stderr: "unselected" });
    expect(writeText).not.toHaveBeenCalled();
    expect(root.querySelector("pre")!.textContent).toContain("api_key=FAKESAMPLE");
    const eventTexts: string[] = [];
    el.addEventListener(MetreToolCardCopyEvent.type, (event) => eventTexts.push((event as MetreToolCardCopyEvent).text));
    copy.click();
    const expected = ["[已脱敏]", ...Array.from({ length: 499 }, () => "ok")].join("\n");
    expect(eventTexts).toEqual([expected]);
    expect(writeText.mock.calls).toEqual([[expected]]);
    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe("已复制"));
    header.click();
    await el.updateComplete;
    header.click();
    await el.updateComplete;
    expect(root.querySelector('[role="status"]')?.textContent).toBe("");
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it("allows an embedding host to handle a copy without a second write", async () => {
    const { el, root, copy } = await openOutput({ stdout: "synthetic" });
    let observed = false;
    el.addEventListener(MetreToolCardCopyEvent.type, (event) => {
      event.preventDefault();
      observed = event.defaultPrevented;
    });
    copy.click();
    await el.updateComplete;
    expect(observed).toBe(true);
    expect(writeText).not.toHaveBeenCalled();
    expect(root.querySelector('[role="status"]')?.textContent).toBe("");
  });

  it.each(["unavailable", "denied"])("reports %s clipboard without fallback", async (mode) => {
    if (mode === "unavailable") {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    } else {
      writeText.mockRejectedValueOnce(new Error("synthetic denial"));
    }
    const { root, copy } = await openOutput({ stdout: "synthetic" });
    copy.click();
    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe("复制失败"));
    expect(writeText).toHaveBeenCalledTimes(mode === "denied" ? 1 : 0);
  });

  it.each([true, false])("drops copy feedback across remount (already settled: %s)", async (settled) => {
    let finish!: () => void;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const { el, root, copy } = await openOutput({ stdout: "first" });
    const status = () => root.querySelector('[role="status"]')?.textContent;
    copy.click();
    if (settled) {
      finish();
      await vi.waitFor(() => expect(status()).toBe("已复制"));
    }
    el.remove();
    document.body.append(el);
    if (!settled) {
      finish();
      await Promise.resolve();
    }
    await el.updateComplete;
    expect(status()).toBe("");
    root.querySelector<HTMLButtonElement>(".copy")!.click();
    await vi.waitFor(() => expect(status()).toBe("已复制"));
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it("ignores late completion after output replacement", async () => {
    let finish!: () => void;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const { el, root, copy } = await openOutput({ stdout: "first" });
    copy.click();
    expect(writeText.mock.calls).toEqual([["first"]]);
    el.payload = { stdout: "second" };
    await el.updateComplete;
    finish();
    await Promise.resolve();
    await el.updateComplete;
    expect(root.querySelector("pre")?.textContent).toBe("second");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("");
    expect(writeText.mock.calls).toEqual([["first"]]);
  });

  it("omits the copy button when there is no output", async () => {
    const { el } = await mountCard({ toolName: "bash", status: "completed" });
    const header = el.shadowRoot!.querySelector(".header") as HTMLButtonElement;
    header.click();
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".copy")).toBeNull();
  });

  it("never throws when mounted with a malformed payload", async () => {
    await expect(mountCard(null)).resolves.toBeDefined();
    await expect(mountCard(undefined)).resolves.toBeDefined();
    await expect(mountCard(42)).resolves.toBeDefined();
  });

  it("reflects a failed status with the failed label", async () => {
    const { el } = await mountCard({ toolName: "bash", status: "failed" });
    expect(el.shadowRoot!.querySelector(".status")!.textContent).toBe("失败");
  });

  it("reflects a rejected status with the rejected label", async () => {
    const { el } = await mountCard({ toolName: "bash", status: "rejected" });
    expect(el.shadowRoot!.querySelector(".status")!.textContent).toBe("被拒");
  });
});
