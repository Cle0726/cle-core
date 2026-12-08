// Gmail watcher error tests cover address-in-use classification.
import { describe, expect, it } from "vitest";
import { isAddressInUseError } from "./gmail-watcher-errors.js";

describe("isAddressInUseError", () => {
  it("matches the human-readable message case-insensitively", () => {
    expect(isAddressInUseError("listen tcp: Address Already In Use")).toBe(true);
  });

  it("matches the EADDRINUSE code", () => {
    expect(isAddressInUseError("Error: listen EADDRINUSE: :::8788")).toBe(true);
    expect(isAddressInUseError("eaddrinuse")).toBe(true);
  });

  it("does not match unrelated errors", () => {
    expect(isAddressInUseError("connection refused")).toBe(false);
    expect(isAddressInUseError("")).toBe(false);
  });
});
