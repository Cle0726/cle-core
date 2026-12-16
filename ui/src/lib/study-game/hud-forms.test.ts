import { expect, it, vi } from "vitest";
import { createStudyGameHud } from "./hud.ts";

it("keeps the refreshed forms when an older list arrives last", async () => {
  let finish!: (result: unknown) => void;
  const first = new Promise((resolve) => {
    finish = resolve;
  });
  const latest = [{ id: "new" }];
  const request = vi.fn().mockReturnValueOnce(first).mockResolvedValue({ forms: latest });
  const hud = createStudyGameHud({ desk: { request } });
  try {
    const pending = hud.forms();
    expect(await hud.forms(true)).toEqual(latest);
    finish({ forms: [{ id: "old" }] });
    await pending;
    expect(hud.formOf("new")).toEqual(latest[0]);
    expect(await hud.forms()).toEqual(latest);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    hud.destroy();
  }
});

it("still caches a successful read when the newer refresh fails", async () => {
  let finish!: (result: unknown) => void;
  const first = new Promise((resolve) => {
    finish = resolve;
  });
  const request = vi.fn().mockReturnValueOnce(first).mockRejectedValueOnce(new Error("offline"));
  const hud = createStudyGameHud({ desk: { request } });
  try {
    const pending = hud.forms();
    await expect(hud.forms(true)).rejects.toThrow("offline");
    finish({ forms: [{ id: "available" }] });
    await pending;
    expect(await hud.forms()).toEqual([{ id: "available" }]);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    hud.destroy();
  }
});
