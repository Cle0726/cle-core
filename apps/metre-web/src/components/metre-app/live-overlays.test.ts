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

  it("keeps the measured 390px tray fully visible without changing its open height", () => {
    // Exact hosted baseline 48893429820: bell right 353.140625, outer tray width 362.
    const anchor = notificationDropdownAnchor({ bottom: 37.5, right: 353.140625 }, 390);
    expect(anchor).toEqual({ top: 44, right: 16 });
    expect(390 - 362 - anchor.right).toBe(12);
  });

  it("preserves the exact 820px control alignment when it already fits", () => {
    const anchor = notificationDropdownAnchor({ bottom: 37.5, right: 692.765625 }, 820);
    expect(anchor).toEqual({ top: 44, right: 127 });
    expect(820 - 362 - anchor.right).toBe(331);
  });

  it.each([
    { width: 260, bellRight: 20, outerWidth: 238, left: 11, right: 249 },
    { width: 390, bellRight: 480, outerWidth: 362, left: 28, right: 390 },
  ])("contains the bordered tray even with a displaced bell at $width px", (fixture) => {
    const anchor = notificationDropdownAnchor({ bottom: 40, right: fixture.bellRight }, fixture.width);
    const right = fixture.width - anchor.right;
    const left = right - fixture.outerWidth;
    expect({ left, right }).toEqual({ left: fixture.left, right: fixture.right });
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(fixture.width);
  });

  it("preserves a bounded fallback edge even on a narrow viewport", () => {
    expect(notificationDropdownAnchor(null, 260)).toEqual({ top: 52, right: 11 });
  });

  it("falls back when the bell cannot be measured", () => {
    expect(notificationDropdownAnchor(null, 1440)).toBe(NOTIFICATION_DROPDOWN_FALLBACK);
    expect(notificationDropdownAnchor({ bottom: Number.NaN, right: 10 }, 1440)).toBe(
      NOTIFICATION_DROPDOWN_FALLBACK,
    );
  });
});
