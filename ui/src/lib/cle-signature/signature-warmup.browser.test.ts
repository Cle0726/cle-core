import { expect, it, vi } from "vitest";
import { startCleStage, type CleStageTarget } from "./cle-stage-boot.ts";
import { CLE_SIGNATURE_STROKES, computeDomCenterline } from "./signature-geometry.ts";

it("prepares exact native outlines and particles in interruptible idle slices off the page", () => {
  const queue: IdleRequestCallback[] = [];
  const target: CleStageTarget = {
    document,
    chrome: { webview: {} },
    requestIdleCallback: (cb: IdleRequestCallback) => queue.push(cb),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const host = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  document.body.append(host);
  const read = vi.spyOn(SVGPathElement.prototype, "getPointAtLength");
  const stage = startCleStage(target);
  try {
    const tick = (budget: number) => {
      let remaining = budget;
      queue.shift()?.({ timeRemaining: () => remaining--, didTimeout: false });
    };
    expect(queue).toHaveLength(1);
    tick(0);
    expect(read).not.toHaveBeenCalled();
    tick(4);
    expect(read.mock.calls.length).toBeGreaterThan(0);
    expect(read.mock.calls.length).toBeLessThan(20);
    // A first command that beats idle preparation must never see a partial stroke.
    const first = CLE_SIGNATURE_STROKES[0]!;
    if (first.dot) {
      throw new Error("expected an ink stroke");
    }
    const early = computeDomCenterline(first, host);
    expect(early.pts.at(-1)?.t).toBe(1);
    for (let n = 0; n < 1000 && queue.length; n++) {
      tick(100);
    }
    expect(queue).toHaveLength(0);
    expect(computeDomCenterline(first, host)).toBe(early);
    for (const stroke of CLE_SIGNATURE_STROKES) {
      if (stroke.dot) {
        continue;
      }
      for (const step of [0.8, 0.5]) {
        read.mockClear();
        const cached = computeDomCenterline(stroke, host, step);
        expect(read).not.toHaveBeenCalled();
        // Trailing whitespace bypasses the cache without changing the SVG path.
        const fresh = computeDomCenterline({ ...stroke, d: stroke.d + " " }, host, step);
        expect(read).toHaveBeenCalled();
        expect(cached).toEqual(fresh);
      }
    }
  } finally {
    read.mockRestore();
    host.remove();
    stage?.dispose();
  }
});
