/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createConnectorPanel } from "../../lib/connectors/connector-panel.ts";

const css = readFileSync(join(import.meta.dirname, "rich.css"), "utf8");

// Check the real list's style contract; jsdom does not measure line boxes.
it("allows an unbroken 64-character connector name to wrap without truncation", async () => {
  const name = "W".repeat(64);
  const request = vi.fn(async (method: string) => {
    if (method !== "pinkie.connectors.list") {
      throw new Error("Unexpected connector action");
    }
    return { servers: [{ name, enabled: true }] };
  });
  const style = document.createElement("style");
  style.textContent = css;
  const host = document.createElement("section");
  host.id = "laolao-user-settings";
  document.head.append(style);
  document.body.append(host);
  const panel = createConnectorPanel({ doc: document, request });
  try {
    panel.mount(host);
    const title = () => host.querySelector(".pk-conn__head strong");
    await expect.poll(() => title()?.textContent).toBe(name);
    const computed = getComputedStyle(title()!);
    expect(computed.overflowWrap).toBe("anywhere");
    expect(computed.whiteSpace).not.toBe("nowrap");
    expect(request).toHaveBeenCalledExactlyOnceWith("pinkie.connectors.list");
  } finally {
    panel.dispose();
    host.remove();
    style.remove();
  }
});
