/* @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { paintLegacyRunNotifyRows } from "./run-notify-legacy-rows.ts";

afterEach(() => document.body.replaceChildren());

describe("native run-notify with an injected session list", () => {
  it("restores marks after a legacy repaint, without changing Lit-owned rows", () => {
    document.body.innerHTML = `
      <section class="sidebar-sessions">
        <div class="sidebar-recent-session" data-session-key="k" data-pinkie-run="unread"></div>
        <div id="laolao-session-manager">
          <div class="sidebar-recent-session" data-session-key="k"></div>
          <div class="sidebar-recent-session" data-session-key="old" data-pinkie-run="attention"></div>
        </div>
      </section>`;
    const host = document.querySelector("#laolao-session-manager")!;
    const marks = { k: "running" as const };
    const beats = new Set(["k"]);
    paintLegacyRunNotifyRows(document, marks, beats);
    expect(host.querySelector('[data-session-key="k"]')?.getAttribute("data-pinkie-run")).toBe(
      "running",
    );
    expect(host.querySelector('[data-session-key="k"]')?.getAttribute("data-pinkie-beat")).toBe(
      "1",
    );
    expect(host.querySelector('[data-session-key="old"]')?.hasAttribute("data-pinkie-run")).toBe(
      false,
    );
    expect(document.querySelector(".sidebar-recent-session")?.getAttribute("data-pinkie-run")).toBe(
      "unread",
    );
    host.innerHTML = '<div class="sidebar-recent-session" data-session-key="k"></div>';
    paintLegacyRunNotifyRows(document, marks, beats);
    expect(host.firstElementChild?.getAttribute("data-pinkie-run")).toBe("running");
    paintLegacyRunNotifyRows(document, {}, new Set());
    expect(host.firstElementChild?.hasAttribute("data-pinkie-run")).toBe(false);
    expect(host.firstElementChild?.hasAttribute("data-pinkie-beat")).toBe(false);
  });
});
