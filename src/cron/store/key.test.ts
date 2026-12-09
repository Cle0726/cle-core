// Cron store key tests cover canonical SQLite partition keys.
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cronStoreKey } from "./key.js";

describe("cronStoreKey", () => {
  it("resolves relative paths against the cwd", () => {
    expect(cronStoreKey("jobs.json")).toBe(path.resolve("jobs.json"));
  });

  it("normalizes dot segments and trailing separators", () => {
    const abs = path.resolve("state", "cron", "jobs.json");
    expect(cronStoreKey(path.join("state", "x", "..", "cron", ".", "jobs.json"))).toBe(abs);
    expect(cronStoreKey(abs)).toBe(abs);
  });
});
