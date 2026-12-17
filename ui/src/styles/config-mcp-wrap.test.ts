/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { html, render } from "lit";
import { expect, it, vi } from "vitest";
import { renderMcp } from "../pages/config/mcp.ts";

const css = readFileSync(join(import.meta.dirname, "config.css"), "utf8");

it.each([true, false])("wraps the MCP name but not its status (enabled: %s)", (enabled) => {
  const root = document.createElement("div");
  const name = "offlineexample".repeat(7);
  const view = renderMcp({
    configObject: { mcp: { servers: { [name]: { enabled } } } },
    configDirty: false,
    configSaving: false,
    configApplying: false,
    connected: false,
    onSaveConfig: vi.fn(),
    onApplyConfig: vi.fn(),
    onServerEnabledChange: vi.fn(),
    editor: html``,
  });
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  document.body.append(root);
  try {
    render(view, root);
    const title = root.querySelector(".mcp-server-row__title")!;
    const [label, status] = Array.from(title.children);
    expect(getComputedStyle(title).flexWrap).toBe("wrap");
    expect(label.textContent).toBe(name);
    expect(getComputedStyle(label).overflowWrap).toBe("anywhere");
    expect(getComputedStyle(label).whiteSpace).not.toBe("nowrap");
    expect(status.textContent?.trim()).toBe(enabled ? "Enabled" : "Disabled");
    expect(getComputedStyle(status).overflowWrap).not.toBe("anywhere");
  } finally {
    root.remove();
    style.remove();
  }
});
