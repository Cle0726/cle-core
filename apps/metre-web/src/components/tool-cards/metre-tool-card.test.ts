/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import { MetreToolCard, MetreToolCardCopyEvent } from "./metre-tool-card.ts";

async function mountCard(payload: unknown): Promise<{ container: HTMLDivElement; el: MetreToolCard }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-tool-card id="ev-1" .payload=${payload}></metre-tool-card>`, container);
  const el = container.querySelector("metre-tool-card") as MetreToolCard;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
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
