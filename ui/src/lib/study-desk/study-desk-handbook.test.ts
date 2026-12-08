import { afterEach, describe, expect, it, vi } from "vitest";
import { createDeskKit, createStudyDeskController } from "./index.ts";

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-pinkie-night");
  delete document.documentElement.dataset.laolaoMode;
  delete document.documentElement.dataset.themeMode;
});

function setup(withKit = true) {
  document.documentElement.dataset.laolaoMode = "learning";
  const gwRequest = vi.fn(async (method: string) => {
    if (method === "pinkie.learning.desk.today") {
      return {};
    }
    if (method === "pinkie.learning.desk.clippings") {
      return { clips: [] };
    }
    return {};
  });
  const kit = createDeskKit();
  const desk = createStudyDeskController({
    gwRequest,
    getSessionKey: () => "agent:learning:main",
    deskKit: withKit ? () => kit : undefined,
  });
  desk.reconcile();
  return { desk, gwRequest };
}

describe("study-desk handbook wiring", () => {
  it("registers month/clippings/entry and mounts them through go()", async () => {
    const { desk, gwRequest } = setup();
    desk.go("clippings");
    await vi.waitFor(() => {
      expect(gwRequest).toHaveBeenCalledWith(
        "pinkie.learning.desk.clippings.saved",
        expect.objectContaining({ sessionKey: expect.any(String) }),
        expect.anything(),
      );
    });
    desk.go("entry", { ref: "kp:demo" });
    expect(desk.pages().some((p) => p.view === "entry")).toBe(true);
    desk.destroy();
  });

  it("falls back to a connecting hint when deskKit is missing", () => {
    const { desk } = setup(false);
    desk.go("month");
    expect(document.getElementById("pinkie-study-desk")?.textContent).toContain("手账正在连接");
    desk.destroy();
  });
});
