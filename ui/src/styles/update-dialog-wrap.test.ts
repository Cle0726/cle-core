/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { installUpdateDialog } from "../pages/config/update-dialog-boot.ts";

const css = readFileSync(join(import.meta.dirname, "update-dialog.css"), "utf8");

// Exercise the real card, not a copied template. jsdom checks the cascade, not pixel layout.
it("lets release tokens wrap and reserves close-button space if the sticker is missing", () => {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  const root = document.documentElement;
  const previous = root.dataset.laolaoMode;
  root.dataset.laolaoMode = "chat";
  const unused = vi.fn();
  const boot = installUpdateDialog({
    document,
    pywebview: {
      api: { check_for_updates: unused, prepare_update: unused, apply_update: unused },
    },
  });
  try {
    const token = "0123456789abcdef".repeat(4);
    expect(
      boot?.bridge.showInstalled({
        version: "2027.1.2+" + token,
        summary: token,
        details: [token, token],
      }),
    ).toBe(true);
    const card = document.querySelector<HTMLElement>("#pinkie-update-v2")!;
    const part = (name: string) => card.querySelector<HTMLElement>(`.pinkie-upd__${name}`)!;
    part("more").click();
    expect(part("version").textContent).toContain(token);
    expect(part("notes").querySelector("li")?.textContent).toBe(token);
    expect.soft(getComputedStyle(part("headline")).overflowWrap).toBe("anywhere");
    expect.soft(getComputedStyle(part("notes")).overflowWrap).toBe("anywhere");
    part("mascot").querySelector("img")!.dispatchEvent(new Event("error"));
    expect(getComputedStyle(part("eyebrow")).paddingInlineEnd).toBe(
      getComputedStyle(part("close")).width,
    );
    expect(unused).not.toHaveBeenCalled();
  } finally {
    boot?.dispose();
    style.remove();
    if (previous === undefined) {
      delete root.dataset.laolaoMode;
    } else {
      root.dataset.laolaoMode = previous;
    }
  }
});
