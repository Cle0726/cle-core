// Anchor rule for the notification dropdown (K8-3 W12): it hangs just under
// the topbar bell, right-aligned to the bell, instead of a centred modal.

import { describe, expect, it } from "vitest";
import {
  NOTIFICATION_DROPDOWN_FALLBACK,
  NOTIFICATION_DROPDOWN_GAP,
  notificationDropdownAnchor,
} from "./live-overlays.ts";

describe("notificationDropdownAnchor", () => {
  it("places the dropdown under the bell with its right edge flush to the bell's", () => {
    expect(notificationDropdownAnchor({ bottom: 40, right: 1300 }, 1440)).toEqual({
      top: 40 + NOTIFICATION_DROPDOWN_GAP,
      right: 140,
    });
  });

  it("rounds fractional layout values and never goes negative", () => {
    expect(notificationDropdownAnchor({ bottom: 39.6, right: 1440.4 }, 1440)).toEqual({
      top: 46,
      right: 0,
    });
  });

  it("falls back when the bell cannot be measured", () => {
    expect(notificationDropdownAnchor(null, 1440)).toBe(NOTIFICATION_DROPDOWN_FALLBACK);
    expect(notificationDropdownAnchor({ bottom: Number.NaN, right: 10 }, 1440)).toBe(
      NOTIFICATION_DROPDOWN_FALLBACK,
    );
  });
});
