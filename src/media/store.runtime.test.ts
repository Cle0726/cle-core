// Media store runtime tests cover fs-safe error narrowing.
import { describe, expect, it } from "vitest";
import { FsSafeError } from "../infra/fs-safe.js";
import { isFsSafeError, readLocalFileSafely } from "./store.runtime.js";

describe("isFsSafeError", () => {
  it("rejects ordinary errors and non-errors", () => {
    expect(isFsSafeError(new Error("x"))).toBe(false);
    expect(isFsSafeError(null)).toBe(false);
    expect(isFsSafeError({ code: "not-found", message: "x" })).toBe(false);
  });

  it("accepts FsSafeError instances", () => {
    const err = Object.create(FsSafeError.prototype) as Error;
    expect(isFsSafeError(err)).toBe(true);
  });
});

describe("readLocalFileSafely", () => {
  it("is exposed as a function", () => {
    expect(typeof readLocalFileSafely).toBe("function");
  });
});
