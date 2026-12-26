import { render } from "lit";
import { expect, it, vi } from "vitest";
import type { TimelineItem } from "../chat-timeline.ts";
import { createProcessCardController } from "../process-card-controller.ts";
import { renderTimelineGroup } from "./chat-timeline-render.ts";
import type { ProcessStatusPill } from "./process-status-pill.ts";

it("expires an idle completed process pill in the native timeline and never remounts an expired receipt", async () => {
  const session = "agent:main:expiry-fixture";
  const key = `pinkie:process:${session}:run:receipt`;
  const controller = createProcessCardController({
    getSessionKey: () => session,
    resolveCardKey: (id) => `pinkie:process:${session}:run:${id ?? "receipt"}`,
    isLegacyProcessCardActive: () => false,
    reducedMotion: () => true,
    storage: null,
  });
  const root = document.createElement("div");
  document.body.append(root);
  const card = (id: string, live: boolean) =>
    ({
      kind: "group",
      key: id,
      role: "assistant",
      messages: [],
      timestamp: 1,
      isProcessCard: true,
      processLive: live,
      processState: live ? "thinking" : "done",
      processRows: [],
      processRowCount: 1,
    }) as TimelineItem;
  let live = true;
  let selected = key;
  const draw = () =>
    render(
      renderTimelineGroup(
        card(selected, live),
        session,
        () => null,
        (id) => controller.getSnapshot(id),
      ),
      root,
    );
  const update = vi.fn(draw);
  const pill = () => root.querySelector(".pinkie-status-pill");
  const awaitRender = () =>
    root.querySelector<ProcessStatusPill>("laolao-process-status")!.updateComplete;
  const emit = (runId: string, stream: string, data: Record<string, unknown>) =>
    controller.handleGatewayEvent("agent", { sessionKey: session, runId, stream, data });
  try {
    controller.start();
    controller.subscribe(update);
    emit("receipt", "lifecycle", { phase: "start" });
    await awaitRender();
    expect(pill()?.getAttribute("data-state")).toBe("thinking");

    live = false;
    emit("receipt", "lifecycle", { phase: "end", stopReason: "stop" });
    await awaitRender();
    expect(pill()?.getAttribute("data-state")).toBe("done");
    const completedAt = controller.run.doneAt;
    update.mockClear();

    // No gateway events or typewriter frames are supplied here. The controller
    // must wake the live timeline once, then the pill preserves its 450ms exit.
    await expect.poll(() => pill(), { timeout: 5000 }).toBeNull();
    expect(update).toHaveBeenCalledTimes(1);
    expect(Date.now() - completedAt).toBeGreaterThanOrEqual(2800);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, Math.max(0, completedAt + 5001 - Date.now()));
    });

    // The same completed history is now older than the reported five-second
    // failure. Remounting its view with the original receipt may not revive it.
    render(null, root);
    draw();
    await awaitRender();
    expect(pill()).toBeNull();
    expect(document.querySelector(".pinkie-confetti")).toBeNull();

    selected = `pinkie:process:${session}:run:next`;
    live = true;
    emit("next", "lifecycle", { phase: "start" });
    await awaitRender();
    expect(pill()?.getAttribute("data-state")).toBe("thinking");
  } finally {
    controller.dispose();
    root.remove();
  }
}, 10000);
