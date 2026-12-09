// Setup promotion key tests cover single-account promotion key sets and entry collection.
import { describe, expect, it } from "vitest";
import { PAIRING_APPROVED_MESSAGE } from "./pairing-message.js";
import {
  collectSingleAccountPromotionEntries,
  isCommonSingleAccountPromotionKey,
  isSetupSingleAccountPromotionKey,
} from "./setup-promotion-keys.js";

describe("isCommonSingleAccountPromotionKey", () => {
  it("accepts common keys", () => {
    for (const key of ["name", "dmPolicy", "allowFrom", "groupPolicy", "defaultTo", "url"]) {
      expect(isCommonSingleAccountPromotionKey(key)).toBe(true);
    }
  });

  it("rejects setup-only and unknown keys", () => {
    expect(isCommonSingleAccountPromotionKey("streaming")).toBe(false);
    expect(isCommonSingleAccountPromotionKey("nope")).toBe(false);
    expect(isCommonSingleAccountPromotionKey("accounts")).toBe(false);
  });
});

describe("isSetupSingleAccountPromotionKey", () => {
  it("accepts common keys and setup-only keys", () => {
    for (const key of ["name", "dmPolicy", "streaming", "mediaMaxMb", "groups", "actions"]) {
      expect(isSetupSingleAccountPromotionKey(key)).toBe(true);
    }
  });

  it("rejects unknown and structural keys", () => {
    expect(isSetupSingleAccountPromotionKey("nope")).toBe(false);
    expect(isSetupSingleAccountPromotionKey("accounts")).toBe(false);
    expect(isSetupSingleAccountPromotionKey("enabled")).toBe(false);
  });
});

describe("collectSingleAccountPromotionEntries", () => {
  it("returns no entries for an empty channel", () => {
    expect(collectSingleAccountPromotionEntries({})).toEqual({
      entries: [],
      hasNamedAccounts: false,
    });
  });

  it("skips accounts, defaultAccount, enabled and undefined values", () => {
    const result = collectSingleAccountPromotionEntries({
      enabled: true,
      defaultAccount: "main",
      accounts: {},
      name: "x",
      dmPolicy: "open",
      groupPolicy: undefined,
    });
    expect(result.entries).toEqual(["name", "dmPolicy"]);
    expect(result.hasNamedAccounts).toBe(false);
  });

  it("detects named accounts", () => {
    expect(collectSingleAccountPromotionEntries({ accounts: { work: {} } }).hasNamedAccounts).toBe(
      true,
    );
  });

  it("ignores empty-string account ids", () => {
    expect(collectSingleAccountPromotionEntries({ accounts: { "": {} } }).hasNamedAccounts).toBe(
      false,
    );
  });
});

describe("PAIRING_APPROVED_MESSAGE", () => {
  it("is a non-empty approval message", () => {
    expect(PAIRING_APPROVED_MESSAGE).toContain("access approved");
  });
});
