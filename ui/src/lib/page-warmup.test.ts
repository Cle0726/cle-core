/* @vitest-environment jsdom */

// K6-17 page-warmup: TDD contract for the pure route filter from super-pinkie
// ui/injections/laolao-page-warmup.js (92 lines).
import { describe, expect, it } from "vitest";
import { routeFromWarmup } from "./page-warmup.ts";

const BASE = "https://app.example.com/settings";

describe("routeFromWarmup", () => {
  it("returns a same-origin static route href", () => {
    expect(routeFromWarmup("/usage", BASE)).toBe("https://app.example.com/usage");
    expect(routeFromWarmup("https://app.example.com/cron", BASE)).toBe(
      "https://app.example.com/cron",
    );
  });

  it("returns null for empty hrefs and cross-origin URLs", () => {
    expect(routeFromWarmup("", BASE)).toBeNull();
    expect(routeFromWarmup("https://other.example.com/x", BASE)).toBeNull();
  });

  it("returns null for the current page", () => {
    expect(routeFromWarmup("/settings", BASE)).toBeNull();
    expect(routeFromWarmup("https://app.example.com/settings", BASE)).toBeNull();
  });

  it("returns null for hash-only and internal asset routes", () => {
    expect(routeFromWarmup("#section", BASE)).toBeNull();
    expect(routeFromWarmup("/__openclaw__/assets/x", BASE)).toBeNull();
  });

  it("never warms chat/session routes that carry live transcript data", () => {
    expect(routeFromWarmup("/chat", BASE)).toBeNull();
    expect(routeFromWarmup("/chat?session=abc", BASE)).toBeNull();
    expect(routeFromWarmup("/usage?session=abc", BASE)).toBeNull();
  });

  it("returns null for malformed hrefs", () => {
    expect(routeFromWarmup("http://[", BASE)).toBeNull();
  });
});

describe("constrained connection gate", () => {
  it("refuses to warm on saveData or 2g connections", () => {
    expect(routeFromWarmup("/usage", BASE, { saveData: true })).toBeNull();
    expect(routeFromWarmup("/usage", BASE, { effectiveType: "2g" })).toBeNull();
    expect(routeFromWarmup("/usage", BASE, { effectiveType: "slow-2g" })).toBeNull();
  });

  it("warms normally on unconstrained connections", () => {
    expect(routeFromWarmup("/usage", BASE, { effectiveType: "4g" })).toBe(
      "https://app.example.com/usage",
    );
  });
});
