import { describe, expect, it, vi } from "vitest";
import { createSettingsUserReady } from "./settings-user-ready.ts";

describe("settings user shell readiness", () => {
  it("refreshes each still-mounted page once, without taking over the legacy flag", () => {
    const ready = createSettingsUserReady();
    const doc = document.implementation.createHTMLDocument();
    Object.defineProperty(doc, "readyState", { value: "interactive" });
    const active = vi.fn();
    const detached = vi.fn();
    ready.observe(active);
    ready.observe(detached)();
    ready.install(doc);
    ready.install(doc);
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(active).toHaveBeenCalledTimes(1);
    expect(detached).not.toHaveBeenCalled();
    const late = vi.fn();
    ready.observe(late);
    expect(late).not.toHaveBeenCalled();
  });
});
