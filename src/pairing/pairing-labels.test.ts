// Tests pairing id label resolution with and without channel adapters.
import { beforeEach, describe, expect, it, vi } from "vitest";

const getPairingAdapter = vi.hoisted(() => vi.fn());

vi.mock("../channels/plugins/pairing.js", () => ({
  getPairingAdapter,
}));

import { resolvePairingIdLabel } from "./pairing-labels.js";

describe("resolvePairingIdLabel", () => {
  beforeEach(() => {
    getPairingAdapter.mockReset();
  });

  it("returns the adapter idLabel when provided", () => {
    getPairingAdapter.mockReturnValue({ idLabel: "telegramUserId" });
    expect(resolvePairingIdLabel("telegram" as never)).toBe("telegramUserId");
    expect(getPairingAdapter).toHaveBeenCalledWith("telegram");
  });

  it("falls back to userId when no adapter exists", () => {
    getPairingAdapter.mockReturnValue(null);
    expect(resolvePairingIdLabel("legacy" as never)).toBe("userId");
  });

  it("falls back to userId when the adapter has no idLabel", () => {
    getPairingAdapter.mockReturnValue({});
    expect(resolvePairingIdLabel("legacy" as never)).toBe("userId");
  });
});
