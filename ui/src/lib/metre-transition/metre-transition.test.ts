import { describe, it, expect, vi } from "vitest";
import {
  LOGO,
  HEAD,
  SQUASH,
  COVER,
  OPEN,
  B,
  FIRST,
  HOLD,
  CLOSE,
  CUT,
  HOP,
  CLEAR,
  GONE,
  CUE,
  INTRO,
  palette,
  clamp,
  lerp,
  easeOut,
  easeInOut,
  backOut,
  createMetreTransition,
  type MetreDeps,
} from "./metre-transition.ts";

// ---- 假 deps 构造：最小可用的 window / document，供 createMetreTransition 注入 ----

function makeFakeElement(): any {
  const style: Record<string, string> = {};
  const attrs: Record<string, string> = {};
  const children: any[] = [];
  return {
    style,
    className: "",
    children,
    setAttribute(name: string, value: string) {
      attrs[name] = value;
    },
    getAttribute(name: string) {
      return attrs[name] ?? null;
    },
    hasAttribute(name: string) {
      return name in attrs;
    },
    append(...els: any[]) {
      children.push(...els);
    },
    remove() {
      /* no-op */
    },
  };
}

function makeFakeCanvas(hasContext = true): any {
  const el = makeFakeElement();
  const ctx = {
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    globalAlpha: 1,
    fillStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
  };
  el.width = 0;
  el.height = 0;
  el.getContext = hasContext ? () => ctx : undefined;
  return el;
}

function makeFakeDoc(opts: { reduceMotion?: boolean; canvasHasContext?: boolean } = {}): any {
  const bodyChildren: any[] = [];
  const docEl = makeFakeElement();
  if (opts.reduceMotion) {
    docEl.setAttribute("data-pinkie-reduce-motion", "");
  }
  return {
    documentElement: docEl,
    hidden: false,
    body: {
      append(...els: any[]) {
        bodyChildren.push(...els);
      },
    },
    createElement(tag: string) {
      if (tag === "canvas") {
        return makeFakeCanvas(opts.canvasHasContext ?? true);
      }
      return makeFakeElement();
    },
  };
}

function makeFakeWin(doc: any, opts: { reduceMotion?: boolean } = {}): any {
  let now = 0;
  const win: any = {
    innerWidth: 1024,
    innerHeight: 768,
    devicePixelRatio: 1,
    matchMedia: vi.fn(() => ({ matches: Boolean(opts.reduceMotion) })),
    performance: { now: () => now },
    requestAnimationFrame: (cb: (t: number) => void) => {
      now += 16;
      cb(now);
      return 0;
    },
    setTimeout: (cb: () => void, _ms?: number) => {
      cb();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    },
    CustomEvent: class FakeCustomEvent {
      type: string;
      detail: unknown;
      constructor(type: string, init?: { detail?: unknown }) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    dispatchEvent: vi.fn(),
  };
  return win;
}

function makeDeps(opts: { reduceMotion?: boolean; canvasHasContext?: boolean } = {}): MetreDeps {
  const doc = makeFakeDoc(opts);
  const win = makeFakeWin(doc, opts);
  return { win, doc };
}

describe("时间线常量", () => {
  it("COVER = 380", () => expect(COVER).toBe(380));
  it("OPEN = 420", () => expect(OPEN).toBe(420));
  it("B = 250", () => expect(B).toBe(250));
  it("FIRST = 450", () => expect(FIRST).toBe(450));
  it("HOLD = 1250", () => expect(HOLD).toBe(1250));
  it("CLOSE = 280", () => expect(CLOSE).toBe(280));
  it("CUT = 360", () => expect(CUT).toBe(360));
  it("HOP = 60", () => expect(HOP).toBe(60));
  it("CLEAR = 540", () => expect(CLEAR).toBe(540));
  it("GONE = 760", () => expect(GONE).toBe(760));
  it("CUE = 620", () => expect(CUE).toBe(620));
  it("INTRO = 100", () => expect(INTRO).toBe(100));
});

describe("图形常量", () => {
  it("LOGO 有 11 行，每行 13 字符，字符集只含 . # @", () => {
    expect(LOGO).toHaveLength(11);
    for (const row of LOGO) {
      expect(row).toHaveLength(13);
      expect([...row].every((ch) => ch === "." || ch === "#" || ch === "@")).toBe(true);
    }
  });

  it("HEAD 为 3 行 × 4 列", () => {
    expect(HEAD).toHaveLength(3);
    for (const row of HEAD) {
      expect(row).toHaveLength(4);
    }
  });

  it("SQUASH 为 2 行 × 6 列", () => {
    expect(SQUASH).toHaveLength(2);
    for (const row of SQUASH) {
      expect(row).toHaveLength(6);
    }
  });
});

describe("palette", () => {
  it("palette(true) 深色七个键逐值断言", () => {
    expect(palette(true)).toEqual({
      bg: "#151514",
      line: "#6E6B63",
      on: "#ECEAE4",
      dim: "#34332F",
      accent: "#93A5EE",
      lamp: "#E9C77A",
      warm: "255,214,140",
    });
  });

  it("palette(false) 浅色七个键逐值断言", () => {
    expect(palette(false)).toEqual({
      bg: "#F7F6F3",
      line: "#9C988F",
      on: "#1B1A18",
      dim: "#DDDAD3",
      accent: "#2F4BB0",
      lamp: "#D89A2C",
      warm: "232,168,60",
    });
  });
});

describe("纯函数", () => {
  it("clamp 边界", () => {
    expect(clamp(-1)).toBe(0);
    expect(clamp(2)).toBe(1);
    expect(clamp(0.5)).toBe(0.5);
    expect(clamp(5, 2, 8)).toBe(5);
    expect(clamp(-5, 2, 8)).toBe(2);
    expect(clamp(50, 2, 8)).toBe(8);
  });

  it("lerp 端点", () => {
    expect(lerp(10, 20, 0)).toBe(10);
    expect(lerp(10, 20, 1)).toBe(20);
    expect(lerp(10, 20, 0.5)).toBe(15);
  });

  it("easeOut(0)=0, easeOut(1)=1", () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
  });

  it("easeInOut(0.5)=0.5", () => {
    expect(easeInOut(0.5)).toBe(0.5);
  });

  it("backOut(1)=1", () => {
    expect(backOut(1)).toBe(1);
  });
});

describe("createMetreTransition", () => {
  it("返回的对象含 play/leave 且被冻结", () => {
    const t = createMetreTransition(makeDeps());
    expect(typeof t.play).toBe("function");
    expect(typeof t.leave).toBe("function");
    expect(Object.isFrozen(t)).toBe(true);
  });

  it("减少动态效果（data-pinkie-reduce-motion）时 play() 为 null", () => {
    const deps = makeDeps({ reduceMotion: true });
    const t = createMetreTransition(deps);
    expect(t.play()).toBeNull();
  });

  it("减少动态效果（data-pinkie-reduce-motion）时 leave() 为 null", () => {
    const deps = makeDeps({ reduceMotion: true });
    const t = createMetreTransition(deps);
    expect(t.leave()).toBeNull();
  });

  it("canvas 无 getContext 时 play() 为 null", () => {
    const deps = makeDeps({ canvasHasContext: false });
    const t = createMetreTransition(deps);
    expect(t.play()).toBeNull();
  });

  it("canvas 无 getContext 时 leave() 为 null", () => {
    const deps = makeDeps({ canvasHasContext: false });
    const t = createMetreTransition(deps);
    expect(t.leave()).toBeNull();
  });

  it("正常 deps 下 play() 返回含 overlay/ready/covered/waiting/finish/abort 的对象", () => {
    const deps = makeDeps();
    const t = createMetreTransition(deps);
    const p = t.play();
    expect(p).not.toBeNull();
    expect(p).toHaveProperty("overlay");
    expect(p).toHaveProperty("ready");
    expect(p).toHaveProperty("covered");
    expect(typeof p?.waiting).toBe("function");
    expect(typeof p?.finish).toBe("function");
    expect(typeof p?.abort).toBe("function");
    p?.abort();
  });

  it("正常 deps 下 leave() 返回含 overlay/covered/release/handoff 的对象", () => {
    const deps = makeDeps();
    const t = createMetreTransition(deps);
    const l = t.leave();
    expect(l).not.toBeNull();
    expect(l).toHaveProperty("overlay");
    expect(l).toHaveProperty("covered");
    expect(typeof l?.release).toBe("function");
    expect(l?.handoff).toHaveProperty("hold");
    expect(l?.handoff.intro).toBe(INTRO);
    l?.release();
  });

  it("keeps the legacy 390px count-in wordmark font, geometry, and covered timing", async () => {
    // The platform font rasterizer controls the number of antialiased glyph
    // pixels. Assert the exact legacy draw contract, not a platform font count.
    const deps = makeDeps();
    const callbacks: FrameRequestCallback[] = [];
    let now = 0;
    Object.assign(deps.win, {
      innerWidth: 390,
      innerHeight: 540,
      performance: { now: () => now },
      requestAnimationFrame: (callback: FrameRequestCallback) => callbacks.push(callback),
    });
    const entry = createMetreTransition(deps).play()!;
    const canvas = entry.overlay.children[0] as HTMLCanvasElement;
    const ctx = canvas.getContext("2d")!;
    const words: unknown[][] = [];
    vi.mocked(ctx.fillText).mockImplementation((word, x, y) => {
      words.push([word, x, y, ctx.font, ctx.textAlign, ctx.textBaseline, ctx.fillStyle]);
    });
    let coveredAt: number | undefined;
    const covered = entry.covered.then(() => {
      coveredAt = now;
    });
    try {
      for (let frame = 0; frame < 50; frame += 1) {
        if (coveredAt !== undefined) {
          break;
        }
        now += 10;
        for (const callback of callbacks.splice(0)) {
          callback(now);
        }
        for (let tick = 0; tick < 8; tick += 1) {
          await Promise.resolve();
        }
      }
      expect(coveredAt).toBe(400);
      await covered;
      expect(words.length).toBeGreaterThan(0);
      for (const word of words) {
        expect(word).toEqual([
          "METRE",
          104.5,
          312,
          '600 10px ui-monospace, "Cascadia Mono", Consolas, monospace',
          "center",
          "top",
          "#DDDAD3",
        ]);
      }
    } finally {
      entry.abort();
    }
  });

  it("leave('unrestricted') 的 handoff.intro 为 0", () => {
    const deps = makeDeps();
    const t = createMetreTransition(deps);
    const l = t.leave("unrestricted");
    expect(l?.handoff.intro).toBe(0);
    l?.release();
  });
});
