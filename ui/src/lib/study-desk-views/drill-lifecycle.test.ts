// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { DRILL_FIXTURES, mountDrillView } from "./drill.ts";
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

it("resumes after final feedback, retaining a failed settlement without answering twice", async () => {
  const key = "pinkie-drill-progress-v1";
  const motion = { reduced: true, gsap: null };
  const reward = createRewardController({ getMotion: () => motion });
  const root = document.body.appendChild(document.createElement("div"));
  const request = vi.fn().mockResolvedValue({});
  const route = {
    source: "notes",
    scope: { ids: ["q1"] },
    session: { sessionId: "resume", items: [structuredClone(DRILL_FIXTURES.choice)] },
  };
  const mount = () => mountDrillView(root, { initialRoute: route, request, reward, motion });
  const saved = () => Object.values(JSON.parse(localStorage.getItem(key) ?? "{}"));
  let view = mount();
  try {
    await vi.waitFor(() => expect(root.querySelector(".pk-choice")).not.toBeNull());
    view.keydown(new KeyboardEvent("keydown", { key: "Process", code: "KeyB" }));
    expect(root.querySelectorAll(".pk-choice")[1]?.classList.contains("is-on")).toBe(true);
    root.querySelector<HTMLButtonElement>(".pk-drill-check")!.click();
    await vi.waitFor(() => expect(saved()[0]).toMatchObject({ index: 1 }));
    for (const fail of [true, false]) {
      view.unmount();
      root.replaceChildren();
      if (fail) {
        request.mockRejectedValueOnce(new Error("offline"));
      }
      view = mount();
      const resume = root.querySelector<HTMLButtonElement>(".pk-done-actions .pk-btn")!;
      resume.click();
      await vi.waitFor(() => expect(root.querySelector(".pk-done")).not.toBeNull());
      expect(saved()).toHaveLength(fail ? 1 : 0);
    }
    const methods = request.mock.calls.map(([method]) => method);
    expect(methods.filter((m) => m.endsWith(".answer"))).toHaveLength(1);
    expect(methods.filter((m) => m.endsWith(".finish"))).toHaveLength(2);
  } finally {
    view.unmount();
    reward.dispose();
    root.remove();
    localStorage.removeItem(key);
  }
});
