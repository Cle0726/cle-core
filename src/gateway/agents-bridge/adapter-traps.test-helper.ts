import { expect } from "vitest";
import {
  assertSessionRuntime,
  type AdapterEvent,
  type SessionRuntime,
} from "./provider-adapter.js";

// ---------------------------------------------------------------------------
// Reusable acceptance fixture protocol for P5-1..3. `makeRuntime()` creates a
// fresh isolated session and returns `{runtime, controls, dispose?}`. Controls
// translate test stimuli into provider-protocol input, not manufactured
// observations. `snapshot()` reads actual projected state; `events()` returns
// captured adapter events. The fixture creates the parent thread and uses
// threadId='parent', turnId='turn', childId='child'. Adapter start/interrupt
// calls must go through the real runtime under test. `finishParent()` simulates
// a provider terminal message, not the child finishing. `dispose()` releases
// resources.
// ---------------------------------------------------------------------------

export type AdapterTrapSnapshot = {
  turnStatus: string;
  children: Array<{ id: string; status: string }>;
  pendingApprovals: Array<{ id: string | number }>;
};

export type AdapterTrapControls = {
  beginBackground(): Promise<unknown>;
  completeBackground(): Promise<unknown>;
  beginChild(): Promise<unknown>;
  finishParent(): Promise<unknown>;
  openApproval(): Promise<unknown>;
  fail(error: unknown): Promise<unknown>;
  snapshot(): Promise<AdapterTrapSnapshot>;
  events(): Promise<AdapterEvent[]>;
};

export type AdapterTrapFixture = {
  runtime: SessionRuntime;
  controls: AdapterTrapControls;
  dispose?(): unknown;
};

export async function runAdapterTraps(
  makeRuntime: () => AdapterTrapFixture | Promise<AdapterTrapFixture>,
): Promise<void> {
  async function scenario(
    run: (runtime: SessionRuntime, controls: AdapterTrapControls) => Promise<void>,
  ) {
    const fixture = await makeRuntime();
    try {
      assertSessionRuntime(fixture.runtime);
      await run(fixture.runtime, fixture.controls);
    } finally {
      await fixture.dispose?.();
    }
  }
  const threadId = "parent";
  const turnId = "turn";
  const childId = "child";
  const start = (runtime: SessionRuntime) => runtime.startTurn({ threadId, turnId });
  const stop = (runtime: SessionRuntime) => runtime.interruptTurn({ threadId, turnId });
  const isRunning = (state: AdapterTrapSnapshot) =>
    ["running", "starting"].includes(state.turnStatus);

  await scenario(async (runtime, controls) => {
    await stop(runtime);
    // A pre-empted start may reject; it must not activate the turn either way.
    try {
      await start(runtime);
    } catch {
      // ignore
    }
    expect(isRunning(await controls.snapshot()), "pre-start stop left turn running").toBe(false);
    const events = await controls.events();
    expect(
      events.some((e) => e.kind === "provider_turn.updated" && e.status === "running"),
      "pre-start stop emitted a running turn",
    ).toBe(false);
  });
  await scenario(async (runtime, controls) => {
    await start(runtime);
    expect((await controls.snapshot()).turnStatus, "turn did not start").toBe("running");
    await controls.beginBackground();
    const before = (await controls.events()).length;
    await controls.completeBackground();
    const after = (await controls.events()).slice(before);
    expect(
      after.some(
        (e) =>
          e.kind === "background_work.updated" &&
          e.threadId === threadId &&
          e.status === "completed",
      ),
      "background completion did not notify parent",
    ).toBe(true);
  });
  await scenario(async (runtime, controls) => {
    await start(runtime);
    expect((await controls.snapshot()).turnStatus, "turn did not start").toBe("running");
    await controls.beginChild();
    expect(
      (await controls.snapshot()).children.some((c) => c.id === childId && c.status === "running"),
      "child must be running before parent ends",
    ).toBe(true);
    await controls.finishParent();
    const snapshot = await controls.snapshot();
    expect(snapshot.turnStatus, "parent must end before checking child").toBe("completed");
    expect(
      snapshot.children.some((c) => c.id === childId && c.status === "running"),
      "child lost when parent ended",
    ).toBe(true);
  });
  for (const ending of ["failure", "stop"] as const) {
    await scenario(async (runtime, controls) => {
      await start(runtime);
      expect((await controls.snapshot()).turnStatus, "turn did not start").toBe("running");
      await controls.openApproval();
      expect(
        (await controls.snapshot()).pendingApprovals.length,
        "approval was not opened",
      ).toBeGreaterThan(0);
      if (ending === "failure") {
        await controls.fail(new Error("provider failed"));
      } else {
        await stop(runtime);
      }
      const snapshot = await controls.snapshot();
      expect(snapshot.turnStatus, `${ending} did not end turn`).toBe(
        ending === "failure" ? "failed" : "interrupted",
      );
      expect(snapshot.pendingApprovals.length, `${ending} left a pending approval`).toBe(0);
    });
  }
  await scenario(async (runtime, controls) => {
    await start(runtime);
    const before = (await controls.events()).length;
    await controls.fail(new Error("429 rate limit"));
    const events = (await controls.events()).slice(before);
    expect(
      events.some(
        (e) =>
          e.kind === "turn.terminal" && e.status === "failed" && e.failure?.class === "usage_limit",
      ),
      "quota failure was not emitted as usage_limit",
    ).toBe(true);
  });
}
