// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { installMetreQueue, startMetreQueue, type MetreQueueTarget } from "./metre-queue-boot.ts";

describe("K6 metre-queue boot", () => {
  it("stays inert when legacy PinkieMetreQueue is already installed", () => {
    const legacy = Object.freeze({ render: vi.fn(), act: vi.fn() });
    const target: MetreQueueTarget = {
      document,
      PinkieMetreQueue: legacy,
    };
    expect(startMetreQueue(target)).toBeNull();
    expect(target.PinkieMetreQueue).toBe(legacy);
  });

  it("installs and freezes PinkieMetreQueue when absent, and defers until DOMContentLoaded when interactive", () => {
    const fakeDoc = document.implementation.createHTMLDocument("queue-test");
    Object.defineProperty(fakeDoc, "readyState", { value: "interactive", configurable: true });
    const target: MetreQueueTarget = {
      document: fakeDoc,
      addEventListener: vi.fn(),
    };

    installMetreQueue(target);
    expect(target.PinkieMetreQueue).toBeUndefined();

    fakeDoc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(target.PinkieMetreQueue).toBeDefined();
    expect(Object.isFrozen(target.PinkieMetreQueue)).toBe(true);
    expect(typeof target.PinkieMetreQueue?.render).toBe("function");
    expect(typeof target.PinkieMetreQueue?.act).toBe("function");
  });
});
