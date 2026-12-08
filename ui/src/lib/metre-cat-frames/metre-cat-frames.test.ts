import { describe, expect, it } from "vitest";
import {
  ACTS,
  HEAD,
  OUTLINE,
  PALETTE,
  SIZE,
  STATES,
  draw,
  type CanvasLike,
  type CatFrame,
} from "./metre-cat-frames.ts";

const VALID_CHARS = new Set([".", "K", "R", "E", "H", "S", "G"]);

function assertValidFrame(frame: CatFrame): void {
  expect(frame).toHaveLength(SIZE);
  for (const row of frame) {
    expect(row).toHaveLength(SIZE);
    for (const ch of row) {
      expect(VALID_CHARS.has(ch)).toBe(true);
    }
  }
}

interface FakeCtxCall {
  style: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function createFakeCtx(): { ctx: CanvasLike; calls: FakeCtxCall[] } {
  const calls: FakeCtxCall[] = [];
  const ctx: CanvasLike = {
    fillStyle: "",
    fillRect(x: number, y: number, w: number, h: number): void {
      calls.push({ style: ctx.fillStyle as string, x, y, w, h });
    },
  };
  return { ctx, calls };
}

describe("metre-cat-frames constants", () => {
  it("SIZE is 16", () => {
    expect(SIZE).toBe(16);
  });

  it("PALETTE has the exact source hex values", () => {
    expect(PALETTE).toEqual({
      K: "#0E0E10",
      R: "#363948",
      E: "#2F9BFF",
      H: "#9AD4FF",
      S: "#1F3FA8",
      G: "#8A8A88",
    });
  });

  it("OUTLINE is the source outline color", () => {
    expect(OUTLINE).toBe("#3A3A3C");
  });

  it("STATES has exactly the 16 source state keys", () => {
    expect(Object.keys(STATES).toSorted()).toEqual(
      [
        "idle",
        "think",
        "read",
        "write",
        "create",
        "exec",
        "search",
        "image",
        "dispatch",
        "waiting",
        "review",
        "ask",
        "done",
        "error",
        "stopped",
        "sleep",
      ].toSorted(),
    );
  });

  it("ACTS has exactly the 4 source act keys", () => {
    expect(Object.keys(ACTS).toSorted()).toEqual(["nod", "groom", "swish", "perk"].toSorted());
  });

  it("HEAD is the top 9 rows, columns 1..13 of the sit pose", () => {
    expect(HEAD).toHaveLength(9);
    for (const row of HEAD) {
      expect(row).toHaveLength(13);
    }
  });
});

describe("STATES frame shapes", () => {
  for (const [name, def] of Object.entries(STATES)) {
    it(`state '${name}' has valid 16x16 frames`, () => {
      expect(def.frames.length).toBeGreaterThan(0);
      for (const frame of def.frames) {
        assertValidFrame(frame);
      }
    });
  }

  it("each state has a label and a positive fps", () => {
    for (const def of Object.values(STATES)) {
      expect(typeof def.label).toBe("string");
      expect(def.label.length).toBeGreaterThan(0);
      expect(def.fps).toBeGreaterThan(0);
    }
  });
});

describe("ACTS frame shapes", () => {
  for (const [name, def] of Object.entries(ACTS)) {
    it(`act '${name}' has valid 16x16 frames`, () => {
      expect(def.frames.length).toBeGreaterThan(0);
      for (const frame of def.frames) {
        assertValidFrame(frame);
      }
    });
  }

  it("perk act has 8 frames (ear-perk sequence)", () => {
    expect(ACTS.perk.frames).toHaveLength(8);
  });

  it("nod act has 5 frames", () => {
    expect(ACTS.nod.frames).toHaveLength(5);
  });
});

describe("put() effects: ear cold-light (R) and closed-eye (S) positions", () => {
  it("idle frame 0 (sit pose) has ear cold-light R at row 3, cols 5 and 9", () => {
    const row = STATES.idle.frames[0][3];
    expect(row[5]).toBe("R");
    expect(row[9]).toBe("R");
    expect(row).toBe("....KRK.KRK.....");
  });

  it("idle frame 1 (closed eyes) replaces eye chars with S at row 6", () => {
    const row = STATES.idle.frames[1][6];
    expect(row).toBe("...KSSKKKSSK....");
  });
});

describe("slide() effects on the search state", () => {
  it("search frame 0 (slide left) shifts row 3's R/K pattern left by one", () => {
    expect(STATES.search.frames[0][3]).toBe("...KRK.KRK......");
  });

  it("search frame 2 (slide right) shifts row 3's R/K pattern right by one", () => {
    expect(STATES.search.frames[2][3]).toBe(".....KRK.KRK....");
  });
});

describe("flip() effect on the dispatch state (right-facing cat)", () => {
  it("dispatch frame 0 mirrors row 3 of the sit pose horizontally", () => {
    expect(STATES.dispatch.frames[0][3]).toBe(".....KRK.KRK....");
  });
});

describe("draw()", () => {
  it("at scale=1, draws one fillRect per non-'.' cell with the right fill color", () => {
    const { ctx, calls } = createFakeCtx();
    const frame = STATES.idle.frames[0];
    draw(ctx, frame, 1);
    let expectedCount = 0;
    for (const row of frame) {
      for (const ch of row) {
        if (ch !== ".") {
          expectedCount += 1;
        }
      }
    }
    expect(calls).toHaveLength(expectedCount);
    for (const call of calls) {
      expect(Object.values(PALETTE)).toContain(call.style);
      expect(call.w).toBe(1);
      expect(call.h).toBe(1);
    }
  });

  it("'.' cells are not drawn in light mode (no outline)", () => {
    const { ctx, calls } = createFakeCtx();
    draw(ctx, STATES.idle.frames[0], 1, { dark: false });
    for (const call of calls) {
      expect(call.style).not.toBe(OUTLINE);
    }
  });

  it("in dark mode, body-adjacent '.' cells get the OUTLINE fill", () => {
    const { ctx, calls } = createFakeCtx();
    draw(ctx, STATES.idle.frames[0], 1, { dark: true });
    const outlineCalls = calls.filter((c) => c.style === OUTLINE);
    expect(outlineCalls.length).toBeGreaterThan(0);
  });

  it("'.' cells with no adjacent body are never drawn, even in dark mode", () => {
    const frame: CatFrame = [
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "....K...........",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
    ];
    const { ctx, calls } = createFakeCtx();
    draw(ctx, frame, 1, { dark: true });
    // one fillRect for the K itself, plus up to 4 outline cells adjacent to it;
    // the far corner (0,0) has no adjacent body and must not appear.
    const farCorner = calls.find((c) => c.x === 0 && c.y === 0);
    expect(farCorner).toBeUndefined();
  });

  it("scales coordinates proportionally", () => {
    const frame: CatFrame = [
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "....K...........",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
    ];
    const { ctx, calls } = createFakeCtx();
    draw(ctx, frame, 3);
    const bodyCall = calls.find((c) => c.style === PALETTE.K);
    expect(bodyCall).toBeDefined();
    expect(bodyCall?.x).toBe(4 * 3);
    expect(bodyCall?.y).toBe(7 * 3);
    expect(bodyCall?.w).toBe(3);
    expect(bodyCall?.h).toBe(3);
  });

  it("applies the x/y offset options", () => {
    const frame: CatFrame = ["K...............", "................"];
    const { ctx, calls } = createFakeCtx();
    draw(ctx, frame, 2, { x: 10, y: 20 });
    expect(calls[0]).toMatchObject({ x: 10, y: 20, w: 2, h: 2 });
  });

  it("does not throw on an unknown character and still issues a fillRect", () => {
    const frame: CatFrame = ["X..............."];
    const { ctx, calls } = createFakeCtx();
    expect(() => draw(ctx, frame, 1)).not.toThrow();
    expect(calls).toHaveLength(1);
    expect(calls[0].style).toBeUndefined();
  });
});
