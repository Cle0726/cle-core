import { afterEach, describe, expect, it } from "vitest";
import { installCrewSummaryBoot } from "./crew-summary-boot.ts";

describe("crew-summary-boot", () => {
  afterEach(() => {
    delete (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie;
  });

  it("publishes a frozen window.Pinkie.crewSummary API that summarizes chat and Metre families", () => {
    const api = installCrewSummaryBoot();
    expect(api).not.toBeNull();
    expect(Object.isFrozen(api)).toBe(true);
    expect((window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie?.crewSummary).toBe(
      api,
    );

    const chat = api!.summarizeCrew([
      { key: "k1", status: "done" },
      { key: "k2", status: "waiting" },
      { key: "k3", status: "running" },
    ]);
    expect(chat.busy).toBe(2);
    expect(chat.waiting).toBe(1);
    expect(chat.total).toBe(3);
    expect(chat.rows.map((row) => row.key)).toEqual(["k2", "k3", "k1"]);
    expect(chat.label).toContain("1/3");

    const metre = api!.summarizeCrew(
      [
        { key: "m1", status: "running" },
        { key: "m2", status: "done" },
      ],
      true,
    );
    expect(metre.label).toBe("2 个声部 · 1 个已交回");
  });

  it("stays inert when window.Pinkie.crewSummary is already owned", () => {
    const existing = Object.freeze({ custom: true });
    (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie = {
      crewSummary: existing,
    };
    expect(installCrewSummaryBoot()).toBeNull();
    expect((window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie?.crewSummary).toBe(
      existing,
    );
  });

  it("returns null when no window is supplied", () => {
    expect(installCrewSummaryBoot(null)).toBeNull();
  });
});
