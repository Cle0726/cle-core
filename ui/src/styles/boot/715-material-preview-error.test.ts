/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "715-material-preview.css"), "utf8");

describe("material preview error text", () => {
  // Only the already-rendered body. No preview controller or resource is needed.
  it.each(["rail", "expanded", "detached"])("wraps a single long error token: %s", (mode) => {
    const style = document.createElement("style");
    style.textContent = css;
    const host = document.createElement("div");
    const panel = document.createElement("section");
    panel.className = "laolao-material-preview";
    if (mode === "detached") {
      panel.classList.add("is-detached");
    } else {
      host.className = "chat-workspace-rail";
      panel.classList.toggle("is-expanded", mode === "expanded");
    }
    const body = document.createElement("div");
    body.className = "laolao-material-preview__body";
    const message = document.createElement("p");
    message.className = "laolao-material-preview__error";
    message.textContent = "SyntheticPreviewFailure".repeat(6);
    body.append(message);
    panel.append(body);
    host.append(panel);
    document.head.append(style);
    document.body.append(host);
    try {
      const error = getComputedStyle(message);
      expect(error.maxWidth).toBe(mode === "detached" ? "320px" : "260px");
      expect(error.whiteSpace).not.toMatch(/^(nowrap|pre)$/);
      expect(error.overflowWrap).toBe("anywhere");
      expect(getComputedStyle(body).overflow).toBe("auto");

      // Loading and failure share the same box styles, but only errors need emergency breaks.
      message.className = "laolao-material-preview__loading";
      message.textContent = "正在展开图片…";
      expect(getComputedStyle(message).overflowWrap).toBe("normal");
    } finally {
      host.remove();
      style.remove();
    }
  });
});
