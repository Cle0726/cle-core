// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mountDrillView } from "./drill.ts";
import { createRewardController } from "./reward.ts";

it.each(["success", "failure", "active"])(
  "checks drill ownership after settings (%s)",
  async (mode) => {
    const root = document.body.appendChild(document.createElement("div"));
    const motion = { reduced: true, gsap: null };
    const reward = createRewardController({ getMotion: () => motion });
    const request = vi.fn().mockResolvedValue({ sessionId: "test", items: [] });
    if (mode === "success") {
      request.mockResolvedValueOnce({ size: 4 });
    } else {
      request.mockRejectedValueOnce(new Error("settings unavailable"));
    }
    const view = mountDrillView(root, { reward, motion, request });
    try {
      expect(request.mock.calls[0][0]).toBe("pinkie.learning.drill.settings.get");
      if (mode !== "active") {
        view.unmount();
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      if (mode === "active") {
        expect(request).toHaveBeenCalledWith(
          "pinkie.learning.drill.session",
          expect.objectContaining({ size: 10 }),
          expect.any(Number),
        );
      } else {
        expect(request).toHaveBeenCalledTimes(1);
      }
    } finally {
      if (mode === "active") {
        view.unmount();
      }
      reward.dispose();
      root.remove();
    }
  },
);
