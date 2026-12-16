/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import "./metre-app.js";

afterEach(() => document.body.replaceChildren());

it.each([
  ["约定", "M".repeat(400)],
  ["ReleaseCandidate".repeat(6), "检查"],
])("allows unbroken project memory labels and text to wrap inside the live dialog (%#)", async (categoryName, text) => {
  const app = document.createElement("metre-app");
  const row = { id: "fixture", category: "general", categoryName: "约定", text: "短文", pinned: false, updatedAt: 1 };
  const memory = {
    sessionKey: "demo",
    items: [row],
    loading: false,
    supported: true,
    locked: false,
    error: null,
    busyIds: new Set<string>(),
  };
  app.model = {
    connection: "connected",
    sessions: [{ key: "demo", label: "示例" }],
    selectedKey: "demo",
    memoryEditor: memory,
  };
  document.body.append(app);
  await app.updateComplete;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true }));
  await app.updateComplete;
  const palette = app.shadowRoot!.querySelector("metre-command-palette")!;
  await palette.updateComplete;
  const entry = [...palette.shadowRoot!.querySelectorAll<HTMLElement>('[role="option"]')]
    .find((option) => option.textContent?.includes("项目记忆"));
  entry!.click();
  await app.updateComplete;

  const card = app.shadowRoot!.querySelector(".memory-overlay-card")!;
  const close = card.querySelector<HTMLButtonElement>('[aria-label="关闭项目记忆"]')!;
  const editor = card.querySelector("metre-memory-editor")!;
  close.focus();
  app.model = { ...app.model, memoryEditor: { ...memory, items: [{ ...row, categoryName, text }] } };
  await app.updateComplete;
  await editor.updateComplete;

  expect(editor.shadowRoot!.querySelector("b")?.textContent).toBe(categoryName);
  expect(editor.shadowRoot!.querySelector(".text")?.textContent).toBe(text);
  expect(app.shadowRoot!.activeElement).toBe(close);

  // Vitest stubs inline CSS, so check the source rule against the mounted editor.
  // Browser checks cover actual wrapping and scrolling across the shadow root.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(readFileSync(join(import.meta.dirname, "../styles/boot/843-memory-editor.css"), "utf8"));
  const rule = [...sheet.cssRules].find((candidate): candidate is CSSStyleRule =>
    candidate instanceof CSSStyleRule && editor.matches(candidate.selectorText),
  );
  expect(rule?.style.getPropertyValue("overflow-wrap")).toBe("anywhere");
});
