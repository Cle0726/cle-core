// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { installGameWorld } from "../../pages/chat/game-world-boot.ts";
import { bindGameHost, nativeGameHost } from "./game-host.ts";
import { createStudyDeskController } from "./study-desk.ts";

it("registers native game views without a legacy global and releases late mounts", async () => {
  document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
  const target = { document };
  const desk = createStudyDeskController({
    gwRequest: vi.fn().mockResolvedValue({}),
    getSessionKey: () => "agent:learning:main",
    motion: { reduced: true },
  });
  const release = bindGameHost(target, desk, document);
  const game = installGameWorld(target);
  const host = nativeGameHost(target)!;
  try {
    expect(game?.registered()).toBe(true);
    expect(target).not.toHaveProperty("__pinkieStudyDesk");
    desk.reconcile();
    expect(host.pane()?.state).toBe(desk.local?.());
    const mounted = Promise.withResolvers<{ unmount: () => void }>();
    const mount = vi.fn(() => mounted.promise);
    host.registerView("gamepractice", { title: "刷题", mount });
    host.go("gamepractice");
    expect(mount).toHaveBeenCalledOnce();
    expect(host.pane()?.view).toBe("gamepractice");
    host.go("today");
    const unmount = vi.fn();
    mounted.resolve({ unmount });
    await mounted.promise;
    expect(unmount).toHaveBeenCalledOnce();
  } finally {
    release();
    game?.dispose();
    desk.destroy();
    document.documentElement.removeAttribute("data-pinkie-desk-preview");
  }
  expect(nativeGameHost(target)).toBeUndefined();
});
