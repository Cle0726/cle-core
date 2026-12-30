import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCleLine } from "../metre-engine/metre-engine-cle.ts";
import { createPinkieTuning } from "../tuning-config-boot.ts";
import { createCleStageSpaceFactory, startCleStage } from "./cle-stage-boot.ts";
import { FORM_OF, formOf } from "./forms.ts";
import { CleInk, TIME } from "./ink.ts";
import {
  ALPHA,
  PART,
  STRIDE,
  assign,
  buildParticles,
  buildSignature,
  buildTimeline,
  bump,
  centerline,
  clamp,
  fract,
  lerp,
  pen,
  pingPong3,
  polyline,
  smooth,
  viewX,
  viewY,
  worldX,
  worldY,
} from "./kit.ts";
import { CLE_MARK_SVG, CLE_MARK_SVG_DATA_URI } from "./mark-svg.ts";
import {
  CLE_SIGNATURE,
  CLE_SIGNATURE_STROKES,
  CLE_SIGNATURE_VIEW,
  buildSignatureOutline,
  computeDomCenterline,
  signatureStrokeWidth,
  skewSignaturePoint,
  type PathStrokeSpec,
} from "./signature-geometry.ts";
import {
  CLE_SPACE_PALETTES,
  CleSpace,
  createCleSpace,
  createCleSpaceFactory,
  detectNightMode,
  resolveClePixelRatio,
  type CleSpaceInstance,
  type ThreeNamespace,
} from "./space.ts";
import {
  CLE_STAGE_ARGS_KEY,
  CLE_STAGE_TOOL_KIND,
  CLE_STAGE_VERB,
  countPendingBackgroundImages,
  createCleStageController,
  formatDoneWord,
  formatDurationZh,
  formatToolArgText,
  kindOfLabel,
  kindOfToolCall,
  normToolName,
} from "./stage-controller.ts";
import { HOLD, RESULT, RUSH, createSteps, liveKind, type StepDisplay } from "./steps.ts";

const DT = 1 / 60;
const TEST_COUNT = 180;
const BASE_SIG = buildSignature(CLE_SIGNATURE);

function makeSeededRandom(initialSeed = 7): () => number {
  let seed = initialSeed;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

function makeInk(count = TEST_COUNT): CleInk {
  return new CleInk({
    SIG: CLE_SIGNATURE,
    sig: BASE_SIG,
    count,
    random: makeSeededRandom(7),
  });
}

function playInk(engine: CleInk, seconds: number): void {
  for (let t = 0; t < seconds - 1e-9; t += DT) {
    engine.step(DT);
  }
}

function settleInk(engine: CleInk, name: string): void {
  engine.set(name);
  playInk(engine, 2.2);
}

function createFakeStepsHarness() {
  let t = 0;
  let nextId = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  const shown: Array<StepDisplay & { at: number }> = [];
  const queue = createSteps<number>(
    (step) => {
      shown.push({ ...step, at: t });
    },
    {
      now: () => t,
      later: (fn, ms) => {
        nextId += 1;
        timers.set(nextId, { fn, at: t + ms });
        return nextId;
      },
      cancel: (id) => {
        timers.delete(id);
      },
    },
  );
  function wait(ms: number): void {
    const until = t + ms;
    for (;;) {
      const next = [...timers.entries()]
        .filter(([, entry]) => entry.at <= until)
        .toSorted((a, b) => a[1].at - b[1].at)[0];
      if (!next) {
        break;
      }
      timers.delete(next[0]);
      t = next[1].at;
      next[1].fn();
    }
    t = until;
  }
  return {
    queue,
    shown,
    wait,
    kinds: () => shown.map((step) => step.kind),
  };
}

function createMockThree(options: { throwOnRenderer?: boolean } = {}) {
  const disposeSpy = vi.fn<() => void>();
  const forceContextLossSpy = vi.fn<() => void>();
  const renderSpy = vi.fn<() => void>();
  const setPixelRatioSpy = vi.fn<(ratio: number) => void>();
  const setSizeSpy = vi.fn<(w: number, h: number, updateStyle?: boolean) => void>();
  const geometryDisposeSpy = vi.fn<() => void>();
  const materialDisposeSpy = vi.fn<() => void>();

  class MockVector2 {
    x: number;
    y: number;
    constructor(x = 0, y = 0) {
      this.x = x;
      this.y = y;
    }
    set(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
  }

  class MockVector3 {
    x: number;
    y: number;
    z: number;
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    project(): this {
      this.x = this.x / 10;
      this.y = this.y / 10;
      return this;
    }
  }

  class MockColor {
    value: string | number;
    constructor(value: string | number = "#000000") {
      this.value = value;
    }
    set(value: string | number): this {
      this.value = value;
      return this;
    }
  }

  class MockSphere {
    center: MockVector3;
    radius: number;
    constructor(center = new MockVector3(), radius = 0) {
      this.center = center;
      this.radius = radius;
    }
  }

  class MockBufferAttribute {
    needsUpdate = false;
    usage = 0;
    readonly array: Float32Array;
    readonly itemSize: number;
    constructor(array: Float32Array, itemSize: number) {
      this.array = array;
      this.itemSize = itemSize;
    }
    setUsage(usage: number): this {
      this.usage = usage;
      return this;
    }
  }

  class MockBufferGeometry {
    boundingSphere: MockSphere | null = null;
    readonly attributes = new Map<string, MockBufferAttribute>();
    setAttribute(name: string, attr: MockBufferAttribute): void {
      this.attributes.set(name, attr);
    }
    dispose(): void {
      geometryDisposeSpy();
    }
  }

  class MockPlaneGeometry {
    dispose(): void {
      geometryDisposeSpy();
    }
  }

  class MockShaderMaterial {
    blending = 1;
    needsUpdate = false;
    readonly uniforms: Record<string, { value: unknown }>;
    constructor(params: { uniforms: Record<string, { value: unknown }> }) {
      this.uniforms = params.uniforms;
    }
    dispose(): void {
      materialDisposeSpy();
    }
  }

  class MockPoints {
    readonly geometry: MockBufferGeometry;
    readonly material: MockShaderMaterial;
    frustumCulled = true;
    constructor(geometry: MockBufferGeometry, material: MockShaderMaterial) {
      this.geometry = geometry;
      this.material = material;
    }
  }

  class MockMesh {
    readonly geometry: MockPlaneGeometry;
    readonly material: MockShaderMaterial;
    position = {
      x: 0,
      y: 0,
      z: 0,
      set(x: number, y: number, z: number) {
        this.x = x;
        this.y = y;
        this.z = z;
      },
    };
    scale = {
      value: 1,
      setScalar(s: number) {
        this.value = s;
      },
    };
    constructor(geometry: MockPlaneGeometry, material: MockShaderMaterial) {
      this.geometry = geometry;
      this.material = material;
    }
  }

  class MockGroup {
    rotation = { x: 0, y: 0 };
    readonly children: unknown[] = [];
    add(obj: unknown): void {
      this.children.push(obj);
    }
  }

  class MockScene {
    readonly children: unknown[] = [];
    add(obj: unknown): void {
      this.children.push(obj);
    }
  }

  class MockPerspectiveCamera {
    fov: number;
    aspect: number;
    position = {
      x: 0,
      y: 0,
      z: 0,
      set(x: number, y: number, z: number) {
        this.x = x;
        this.y = y;
        this.z = z;
      },
    };
    constructor(fov = 28, aspect = 2) {
      this.fov = fov;
      this.aspect = aspect;
    }
    updateProjectionMatrix(): void {}
    updateMatrixWorld(): void {}
  }

  class MockWebGLRenderer {
    readonly domElement: HTMLCanvasElement;
    private width = 100;
    private height = 50;
    private pixelRatio = 1;
    constructor() {
      if (options.throwOnRenderer) {
        throw new Error("WebGL context creation failed");
      }
      this.domElement = document.createElement("canvas");
    }
    setPixelRatio(ratio: number): void {
      this.pixelRatio = ratio;
      setPixelRatioSpy(ratio);
    }
    setClearColor(): void {}
    setSize(w: number, h: number, updateStyle?: boolean): void {
      this.width = w;
      this.height = h;
      this.domElement.width = Math.floor(w * this.pixelRatio);
      this.domElement.height = Math.floor(h * this.pixelRatio);
      setSizeSpy(w, h, updateStyle);
    }
    getDrawingBufferSize(target: MockVector2): MockVector2 {
      return target.set(this.width, this.height);
    }
    render(): void {
      renderSpy();
    }
    dispose(): void {
      disposeSpy();
    }
    forceContextLoss(): void {
      forceContextLossSpy();
    }
  }

  const three: ThreeNamespace = {
    Vector2: MockVector2,
    Vector3: MockVector3,
    Color: MockColor,
    Sphere: MockSphere as unknown as ThreeNamespace["Sphere"],
    WebGLRenderer: MockWebGLRenderer,
    Scene: MockScene,
    PerspectiveCamera: MockPerspectiveCamera,
    Group: MockGroup,
    BufferGeometry: MockBufferGeometry as unknown as ThreeNamespace["BufferGeometry"],
    BufferAttribute: MockBufferAttribute,
    ShaderMaterial: MockShaderMaterial,
    Points: MockPoints as unknown as ThreeNamespace["Points"],
    PlaneGeometry: MockPlaneGeometry,
    Mesh: MockMesh as unknown as ThreeNamespace["Mesh"],
    DynamicDrawUsage: 35048,
    AdditiveBlending: 2,
    NormalBlending: 1,
    MathUtils: {
      degToRad: (deg: number) => (deg * Math.PI) / 180,
    },
  };

  return {
    three,
    spies: {
      disposeSpy,
      forceContextLossSpy,
      renderSpy,
      setPixelRatioSpy,
      setSizeSpy,
      geometryDisposeSpy,
      materialDisposeSpy,
    },
  };
}

function buildProcessCardDom(options: {
  live?: boolean;
  metaText?: string;
  toolRows?: Array<{
    callId?: string;
    label: string;
    names?: string;
  }>;
  withStopButton?: boolean;
}) {
  const thread = document.createElement("div");
  thread.className = "chat-thread-inner";

  const userGroup = document.createElement("div");
  userGroup.className = "chat-group user";
  thread.append(userGroup);

  const procGroup = document.createElement("div");
  procGroup.className = "chat-group chat-group--process";
  const details = document.createElement("details");
  details.className = "pinkie-process";
  if (options.live) {
    details.dataset.live = "1";
  }

  const summary = document.createElement("summary");
  summary.className = "pinkie-process__summary";
  const title = document.createElement("span");
  title.className = "pinkie-process__title";
  title.textContent = "思考过程";
  const meta = document.createElement("span");
  meta.className = "pinkie-process__meta";
  meta.textContent = options.metaText ?? "";
  summary.append(title, meta);

  const rows = document.createElement("div");
  rows.className = "pinkie-process__rows";
  for (const rowSpec of options.toolRows ?? []) {
    const toolGroup = document.createElement("div");
    toolGroup.className = "chat-group tool";
    if (rowSpec.callId) {
      toolGroup.dataset.messageId = `tool:toolResult:${rowSpec.callId}`;
    }
    const row = document.createElement("div");
    row.className = "chat-tool-msg-summary";
    const labelEl = document.createElement("span");
    labelEl.className = "chat-tool-msg-summary__label";
    labelEl.textContent = rowSpec.label;
    row.append(labelEl);
    if (rowSpec.names) {
      const namesEl = document.createElement("span");
      namesEl.className = "chat-tool-msg-summary__names";
      namesEl.textContent = rowSpec.names;
      row.append(namesEl);
    }
    toolGroup.append(row);
    rows.append(toolGroup);
  }

  details.append(summary, rows);
  procGroup.append(details);
  thread.append(procGroup);
  document.body.append(thread);

  let stopBtn: HTMLButtonElement | null = null;
  if (options.withStopButton) {
    stopBtn = document.createElement("button");
    stopBtn.type = "button";
    stopBtn.className = "chat-send-btn--stop";
    stopBtn.setAttribute("aria-label", "停止生成");
    document.body.append(stopBtn);
  }

  return { thread, userGroup, procGroup, details, summary, rows, stopBtn };
}

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-cle-live");
  document.documentElement.removeAttribute("data-pinkie-lite");
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-theme-mode");
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-laolao-splash-metre");
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("signature-geometry", () => {
  it("exports VIEW, strokes, and 12-degree baseline skew", () => {
    expect(CLE_SIGNATURE_VIEW).toStrictEqual({ w: 200, h: 96 });
    expect(CLE_SIGNATURE.view).toStrictEqual({ w: 200, h: 96 });
    expect(CLE_SIGNATURE_STROKES).toHaveLength(4);
    expect(CLE_SIGNATURE_STROKES.map((s) => s.id)).toStrictEqual(["C", "d1", "le", "d2"]);

    expect(skewSignaturePoint(50, 64)).toStrictEqual({ x: 50, y: 64 });
    const upper = skewSignaturePoint(50, 24);
    expect(upper.x).toBeGreaterThan(50);
    expect(upper.y).toBe(24);
    const lower = skewSignaturePoint(50, 84);
    expect(lower.x).toBeLessThan(50);
  });

  it("computes calligraphic stroke width with downstroke weight and tail taper", () => {
    const down = signatureStrokeWidth(5, 1, 0.3, false);
    const up = signatureStrokeWidth(5, -1, 0.3, false);
    expect(down).toBeGreaterThan(up * 3);

    const entry = signatureStrokeWidth(5, 1, 0, false);
    const mid = signatureStrokeWidth(5, 1, 0.2, false);
    expect(entry).toBeLessThan(mid);

    const leTail = signatureStrokeWidth(4.6, 0.2, 0.98, true);
    const shortTail = signatureStrokeWidth(4.6, 0.2, 0.7, false);
    const longTailAt70 = signatureStrokeWidth(4.6, 0.2, 0.7, true);
    expect(longTailAt70).toBeLessThan(shortTail);
    expect(leTail).toBeGreaterThanOrEqual(0.35);
  });

  it("computes centerline and outline cleanly in jsdom without leaking SVG children", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    document.body.append(svg);

    const cStroke = CLE_SIGNATURE_STROKES[0] as PathStrokeSpec;
    const cl = computeDomCenterline(cStroke, svg, 1);
    expect(cl.len).toBeGreaterThan(100);
    expect(cl.pts.length).toBeGreaterThanOrEqual(25);
    expect(cl.pts[0]?.t).toBe(0);
    expect(cl.pts.at(-1)?.t).toBe(1);
    for (const pt of cl.pts) {
      expect(Math.hypot(pt.nx, pt.ny)).toBeCloseTo(1, 5);
      expect(pt.w).toBeGreaterThanOrEqual(0.35);
    }

    const paths = buildSignatureOutline(svg);
    expect(paths).toHaveLength(4);
    for (const d of paths) {
      expect(d.startsWith("M")).toBe(true);
      expect(d.endsWith("Z")).toBe(true);
    }
    expect(svg.children).toHaveLength(0);
  });

  it("uses native SVGPathElement geometry when available on DOM path elements", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    document.body.append(svg);

    const origCreate = document.createElementNS.bind(document);
    const getTotalLength = vi.fn<() => number>(() => 40);
    const getPointAtLength = vi.fn<(s: number) => { x: number; y: number }>((s) => ({
      x: 10 + s,
      y: 20 + s * 0.5,
    }));
    vi.spyOn(document, "createElementNS").mockImplementation((ns: string | null, tag: string) => {
      const el = origCreate(ns, tag);
      if (tag === "path") {
        Object.assign(el, { getTotalLength, getPointAtLength });
      }
      return el;
    });

    const res = computeDomCenterline({ id: "C", d: "M10 20C20 25 30 30 50 40", w: 5 }, svg, 2);
    expect(getTotalLength).toHaveBeenCalledOnce();
    expect(getPointAtLength).toHaveBeenCalled();
    expect(res.len).toBe(40);
    expect(res.pts).toHaveLength(25);

    // The same stroke is not measured a second time.
    getPointAtLength.mockClear();
    const again = computeDomCenterline({ id: "C", d: "M10 20C20 25 30 30 50 40", w: 5 }, svg, 2);
    expect(again).toEqual(res);
    expect(getTotalLength).toHaveBeenCalledOnce();
    expect(getPointAtLength).not.toHaveBeenCalled();
  });
});

describe("mark-svg", () => {
  it("exports valid C.le. SVG markup and matching data URI", () => {
    expect(
      CLE_MARK_SVG.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 96">'),
    ).toBe(true);
    expect(CLE_MARK_SVG.endsWith("</svg>")).toBe(true);
    const pathMatches = CLE_MARK_SVG.match(/<path d="[^"]+"\/>/g) ?? [];
    expect(pathMatches).toHaveLength(4);
    expect(CLE_MARK_SVG_DATA_URI.startsWith("data:image/svg+xml,")).toBe(true);
    expect(decodeURIComponent(CLE_MARK_SVG_DATA_URI.slice("data:image/svg+xml,".length))).toBe(
      CLE_MARK_SVG,
    );
  });
});

describe("kit", () => {
  it("provides accurate math, coordinate transforms, polyline sampling, and permutations", () => {
    expect(clamp(-2)).toBe(0);
    expect(clamp(3)).toBe(1);
    expect(clamp(0.4)).toBe(0.4);
    expect(fract(2.75)).toBeCloseTo(0.75, 8);
    expect(lerp(10, 20, 0.25)).toBe(12.5);
    expect(smooth(0, 1, 0.5)).toBe(0.5);
    expect(bump(0, 1)).toBe(1);
    expect(bump(2, 1)).toBeLessThan(0.05);

    expect(pingPong3(0)).toBe(0);
    expect(pingPong3(1)).toBe(1);
    expect(pingPong3(2)).toBe(2);
    expect(pingPong3(3)).toBe(1);
    expect(pingPong3(4)).toBe(0);

    expect(viewX(worldX(134.5))).toBeCloseTo(134.5, 8);
    expect(viewY(worldY(37.25))).toBeCloseTo(37.25, 8);

    const line = polyline([0, 0, 10, 0, 10, 10]);
    expect(line.length).toBeCloseTo(20, 8);
    const pt: [number, number] = [0, 0];
    expect(line.at(0.25, pt)).toStrictEqual([5, 0]);
    expect(line.at(0.75, pt)).toStrictEqual([10, 5]);

    const cStroke = CLE_SIGNATURE_STROKES[0] as PathStrokeSpec;
    const cl = centerline(CLE_SIGNATURE, cStroke, 1);
    expect(cl.len).toBeGreaterThan(100);
    const brush = pen(CLE_SIGNATURE, cStroke.d, cStroke.w, false);
    expect(brush.length % 3).toBe(0);
    expect(brush.length / 3).toBeGreaterThan(24);

    const perm = Int32Array.from([0, 1, 2, 3]);
    assign(perm, [0, 1, 2, 3], (i) => [30, 10, 40, 20][i]);
    expect([...perm]).toStrictEqual([1, 3, 0, 2]);
  });

  it("builds signature segments, timelines, and deterministic particle buffers", () => {
    expect(BASE_SIG.segs).toHaveLength(4);
    expect(BASE_SIG.segs[0]?.o0).toBe(0);
    expect(BASE_SIG.segs.at(-1)?.o1).toBeCloseTo(1, 6);

    const loopTl = buildTimeline(BASE_SIG, 1, true);
    expect(Number.isFinite(loopTl.period)).toBe(true);
    expect(loopTl.steps.some((s) => s.kind === "fade")).toBe(true);

    const onceTl = buildTimeline(BASE_SIG, 2, false);
    expect(onceTl.period).toBe(Number.POSITIVE_INFINITY);
    expect(onceTl.steps.at(-1)?.kind).toBe("hold");

    const particles = buildParticles(BASE_SIG, 120, makeSeededRandom(11));
    const seenParts = new Set(particles.part);
    expect(seenParts.has(PART.C)).toBe(true);
    expect(seenParts.has(PART.DOT1)).toBe(true);
    expect(seenParts.has(PART.L)).toBe(true);
    expect(seenParts.has(PART.E)).toBe(true);
    expect(seenParts.has(PART.TAIL)).toBe(true);
    expect(seenParts.has(PART.DOT2)).toBe(true);
    expect(particles.text).toHaveLength(360);
    expect(particles.seed).toHaveLength(480);
  });
});

describe("forms, classic, and CleInk", () => {
  it("maps every CLE_STAGE_VERB kind to a valid form and falls back to tool for unknown kinds", () => {
    const kinds = Object.keys(CLE_STAGE_VERB);
    expect(kinds.length).toBeGreaterThanOrEqual(41);

    const engine = makeInk(60);
    const availableForms = new Set<string>(engine.names);
    for (const kind of kinds) {
      expect(Object.hasOwn(FORM_OF, kind)).toBe(true);
      expect(availableForms.has(formOf(kind))).toBe(true);
    }

    const mappedForms = new Set<string>(Object.values(FORM_OF));
    for (const formName of availableForms) {
      expect(mappedForms.has(formName)).toBe(true);
    }

    expect(formOf("something_new")).toBe("tool");
    expect(formOf("constructor")).toBe("tool");
  });

  it("renders every step form with finite, bounded coordinates and visible particles", () => {
    const stepForms = makeInk(60).names.filter((name) => name !== "idle" && name !== "done");
    const issues: string[] = [];

    for (const name of stepForms) {
      const engine = makeInk(120);
      settleInk(engine, name);
      for (let frame = 0; frame < 60 * 4; frame++) {
        engine.step(DT);
        let shown = 0;
        for (let i = 0; i < engine.count; i++) {
          const x = engine.position[i * 3];
          const y = engine.position[i * 3 + 1];
          const alpha = engine.look[i * 4 + 1];
          const check = x + y + alpha + engine.look[i * 4] + engine.look[i * 4 + 2];
          if (!Number.isFinite(check)) {
            issues.push(`${name}: non-finite at frame ${frame}`);
            break;
          }
          if (alpha <= 0.3) {
            continue;
          }
          shown += 1;
          if (
            name !== "write" &&
            name !== "edit" &&
            name !== "erase" &&
            (Math.abs(x) >= 5.65 || Math.abs(y) >= 2.75)
          ) {
            issues.push(`${name}: out of frame ${x.toFixed(2)},${y.toFixed(2)}`);
            break;
          }
        }
        if (name !== "write" && shown <= engine.count * 0.12) {
          issues.push(`${name}: almost blank at frame ${frame}`);
          break;
        }
      }
    }

    expect(issues).toStrictEqual([]);
  });

  it("transitions smoothly through C.le. on normal switches and directly on quick/result switches", () => {
    expect(TIME.back + TIME.rest + TIME.out).toBeLessThanOrEqual(1.25);

    const engine = makeInk();
    settleInk(engine, "search");
    engine.set("git");
    expect(engine.form).toBe("idle");
    expect(engine.goal).toBe("git");
    playInk(engine, TIME.back + TIME.rest + TIME.out + 0.05);
    expect(engine.form).toBe("git");
    expect(engine.moving).toBe(false);

    const quickCut = makeInk();
    settleInk(quickCut, "think");
    quickCut.set("memory");
    playInk(quickCut, 0.15);
    quickCut.set("memory", { quick: true });
    expect(quickCut.form).toBe("memory");

    const directQuick = makeInk();
    settleInk(directQuick, "read");
    directQuick.set("search", { quick: true });
    expect(directQuick.form).toBe("search");

    const failSwitch = makeInk();
    settleInk(failSwitch, "test");
    failSwitch.set("fail");
    expect(failSwitch.form).toBe("fail");

    const retarget = makeInk();
    settleInk(retarget, "think");
    retarget.set("exec");
    playInk(retarget, 0.2);
    retarget.set("web");
    expect(retarget.form).toBe("idle");
    expect(retarget.goal).toBe("web");
  });

  it("maintains continuity when interrupted mid-transition and settles rapid retargets", () => {
    const maxGaps: number[] = [];
    const pairs: Array<[string, string, string]> = [
      ["think", "search", "git"],
      ["exec", "web", "fail"],
      ["git", "plan", "done"],
    ];

    for (const [from, to, then] of pairs) {
      const steady = makeInk(120);
      const cut = makeInk(120);
      for (const eng of [steady, cut]) {
        settleInk(eng, from);
        eng.set(to, { quick: true });
        playInk(eng, 0.2);
      }
      cut.set(then, { quick: true });
      steady.step(DT);
      cut.step(DT);
      let worst = 0;
      for (let i = 0; i < cut.count; i++) {
        const o = i * STRIDE;
        if (cut.mixed[o + ALPHA] >= 0.1) {
          worst = Math.max(
            worst,
            Math.hypot(cut.mixed[o] - steady.mixed[o], cut.mixed[o + 1] - steady.mixed[o + 1]),
          );
        }
      }
      maxGaps.push(worst);
    }
    for (const gap of maxGaps) {
      expect(gap).toBeLessThan(6);
    }

    const rapid = makeInk();
    settleInk(rapid, "think");
    for (const name of ["read", "search", "exec", "git", "ok", "plan", "wait"]) {
      rapid.set(name);
      playInk(rapid, 0.15);
    }
    playInk(rapid, 1.3);
    expect(rapid.form).toBe("wait");
    expect(rapid.moving).toBe(false);
  });

  it("finishes done flourish back to idle vector signature and carries fail red smoothly", () => {
    const engine = makeInk();
    settleInk(engine, "git");
    engine.set("done");
    playInk(engine, 6.9);
    expect(engine.form).toBe("idle");
    expect(engine.fx.paper).toBe(1);
    expect(engine.fx.alpha).toBe(0);
    const snapshot = engine.position.slice();
    playInk(engine, 1);
    expect(engine.position).toStrictEqual(snapshot);

    const failEngine = makeInk();
    settleInk(failEngine, "fail");
    expect(failEngine.look[3]).toBeGreaterThan(0.99);
    failEngine.set("exec", { quick: true });
    failEngine.step(DT);
    expect(failEngine.look[3]).toBeGreaterThan(0.95);
    playInk(failEngine, 0.7);
    expect(failEngine.look[3]).toBe(0);
  });

  it("arrives on time with smooth per-frame motion across diverse form pairs", () => {
    const pairs: Array<[string, string]> = [
      ["think", "search"],
      ["search", "exec"],
      ["exec", "code"],
      ["code", "web"],
      ["web", "test"],
      ["test", "build"],
      ["build", "get"],
      ["get", "git"],
      ["git", "team"],
      ["team", "plan"],
      ["plan", "image"],
      ["image", "memory"],
      ["memory", "ask"],
      ["ask", "wait"],
      ["wait", "erase"],
      ["erase", "pointer"],
      ["pointer", "learn"],
      ["learn", "tool"],
      ["tool", "ok"],
      ["ok", "fail"],
      ["fail", "read"],
      ["read", "write"],
      ["write", "edit"],
      ["edit", "idle"],
      ["think", "done"],
    ];
    const problems: string[] = [];
    for (const [from, to] of pairs) {
      const engine = makeInk(100);
      settleInk(engine, from);
      let last = engine.mixed.slice();
      engine.set(to);
      let worst = 0;
      let arrived = Number.POSITIVE_INFINITY;
      for (let t = DT; t < 1.4; t += DT) {
        engine.step(DT);
        for (let i = 0, o = 0; i < engine.count; i++, o += STRIDE) {
          const seen = Math.min(last[o + ALPHA], engine.mixed[o + ALPHA]);
          worst = Math.max(
            worst,
            Math.hypot(engine.mixed[o] - last[o], engine.mixed[o + 1] - last[o + 1]) * seen,
          );
        }
        last = engine.mixed.slice();
        if (arrived === Number.POSITIVE_INFINITY && engine.form === to && !engine.moving) {
          arrived = t;
        }
      }
      if (worst > 27) {
        problems.push(`${from} -> ${to}: jumped ${worst.toFixed(1)}`);
      }
      if (arrived > 1.25) {
        problems.push(`${from} -> ${to}: arrived after ${arrived.toFixed(2)}s`);
      }
    }
    expect(problems).toStrictEqual([]);
  });
  it("keeps the injection's 3.14159 arcs (think sparks, write / done strokes) bit-for-bit", () => {
    // Golden positions from laolao-cle-classic.js itself (same seed, count and frame steps);
    // with Math.PI in place of the injection's literal these drift by up to 2.6e-4.
    const positionsAfter = (form: "think" | "write" | "done", seconds: number) => {
      const engine = makeInk();
      engine.set(form);
      playInk(engine, seconds);
      return engine.position;
    };
    const think = positionsAfter("think", 1.5);
    expect([think[95], think[157], think[537]]).toEqual([
      0.9811718463897705, 0.4748113453388214, 3.1594607830047607,
    ]);
    const write = positionsAfter("write", 2);
    expect([write[1], write[10], write[11]]).toEqual([
      2.1995811462402344, 2.163846969604492, -1.5832476615905762,
    ]);
    const done = positionsAfter("done", 3);
    expect([done[1], done[10], done[11]]).toEqual([
      2.197026014328003, 2.1460766792297363, -1.3642815351486206,
    ]);
  });
});

describe("steps", () => {
  it("classifies test commands and unknown tools via liveKind", () => {
    for (const command of [
      "npm test",
      "pnpm run test:unit",
      'cd "C:/my app" && node --test tests',
      "python -m pytest -q",
      "CI=1 npx vitest",
      "cargo test",
    ]) {
      expect(liveKind("exec", "exec", { command })).toBe("test");
    }
    for (const command of ["node a.js", "npm run testimonials", "echo npm test", "git status"]) {
      expect(liveKind("exec", "exec", { command })).toBe("exec");
    }
    expect(liveKind("exec", "some_new_tool", { x: 1 })).toBe("tool");
    expect(liveKind("exec", "bash", {})).toBe("exec");
    expect(liveKind("read", "some_reader", {})).toBe("read");
  });

  it("falls back from an empty command to cmd without inventing an execution for unknown tools", () => {
    expect(liveKind("exec", "exec", { command: "", cmd: "npm test" })).toBe("test");
    expect(liveKind("exec", "other_tool", { command: "", cmd: "npm test" })).toBe("test");
    expect(liveKind("exec", "other_tool", { command: false })).toBe("tool");
    expect(liveKind("exec", "other_tool", { command: 0 })).toBe("tool");
    expect(liveKind("exec", "other_tool", { command: "" })).toBe("tool");
    expect(liveKind("exec", "exec", { command: "npm run testimonials", cmd: "npm test" })).toBe(
      "exec",
    );
    expect(formatToolArgText("exec", { command: "", cmd: "npm test" })).toEqual({
      text: "npm test",
      mono: true,
    });
  });

  it("compacts bursts, deduplicates starts, preserves failures, and celebrates key kinds", () => {
    const burst = createFakeStepsHarness();
    for (let i = 0; i < 10; i++) {
      burst.queue.start({ id: `t${i}`, kind: i % 2 ? "read" : "write", text: String(i) });
      burst.queue.finish(`t${i}`, { ok: true });
    }
    burst.wait(6000);
    expect(burst.shown.at(-1)?.at).toBeLessThanOrEqual(3200);
    expect(burst.kinds().at(-1)).toBe("think");
    expect(burst.shown.at(-2)?.text).toBe("9");

    const failed = createFakeStepsHarness();
    failed.queue.start({ id: "a", kind: "exec" });
    failed.wait(200);
    failed.queue.start({ id: "b", kind: "read" });
    failed.queue.finish("a", { failed: true });
    expect(failed.kinds().at(-1)).toBe("fail");
    failed.wait(RESULT - 10);
    expect(failed.kinds().at(-1)).toBe("fail");
    failed.wait(20);
    expect(failed.kinds().at(-1)).toBe("read");

    const parallelFail = createFakeStepsHarness();
    parallelFail.queue.start({ id: "slow", kind: "exec" });
    parallelFail.queue.start({ id: "fast", kind: "read" });
    parallelFail.wait(RUSH + 50);
    expect(parallelFail.kinds().at(-1)).toBe("read");
    parallelFail.queue.finish("slow", { failed: true });
    parallelFail.queue.finish("fast", { ok: true });
    parallelFail.wait(HOLD);
    expect(parallelFail.kinds()).toContain("fail");

    const celebrateTest = createFakeStepsHarness();
    celebrateTest.queue.start({ id: "t1", kind: "test" });
    celebrateTest.wait(2000);
    celebrateTest.queue.finish("t1", { ok: true });
    celebrateTest.wait(RESULT + 100);
    expect(celebrateTest.kinds()).toContain("ok");

    const noCelebrateRead = createFakeStepsHarness();
    noCelebrateRead.queue.start({ id: "r1", kind: "read" });
    noCelebrateRead.wait(2000);
    noCelebrateRead.queue.finish("r1", { ok: true });
    noCelebrateRead.wait(RESULT + 100);
    expect(noCelebrateRead.kinds()).not.toContain("ok");
  });

  it("resumes running tool after approval, marks instant single tool quick, and supports refine", () => {
    const resume = createFakeStepsHarness();
    resume.queue.start({ id: "run", kind: "exec" });
    resume.wait(1500);
    resume.queue.start({ id: "approval", kind: "ask" });
    expect(resume.kinds().at(-1)).toBe("ask");
    resume.queue.finish("approval");
    resume.wait(HOLD + 10);
    expect(resume.kinds().at(-1)).toBe("exec");
    resume.queue.refine("run", "build");
    expect(resume.kinds().at(-1)).toBe("build");
    resume.queue.finish("run");
    resume.wait(HOLD + 10);
    expect(resume.kinds().at(-1)).toBe("think");

    const instant = createFakeStepsHarness();
    instant.queue.start({ id: "one", kind: "read" });
    instant.queue.start({ id: "one", kind: "read" });
    expect(instant.queue.waiting).toBe(0);
    expect(instant.shown.at(-1)?.quick).toBe(false);
    instant.wait(40);
    instant.queue.finish("one", { ok: true });
    expect(instant.shown.at(-1)?.quick).toBe(true);
  });
});

describe("space", () => {
  it("detects day/night mode from data-theme-mode and legacy data-pinkie-night", () => {
    expect(detectNightMode(document.documentElement)).toBe(false);
    document.documentElement.setAttribute("data-pinkie-night", "");
    expect(detectNightMode(document.documentElement)).toBe(true);
    document.documentElement.setAttribute("data-theme-mode", "light");
    expect(detectNightMode(document.documentElement)).toBe(false);
    document.documentElement.setAttribute("data-theme-mode", "dark");
    expect(detectNightMode(document.documentElement)).toBe(true);
  });

  it("falls back cleanly to null without Three.js or WebGL and retries failed loaders", async () => {
    const host = document.createElement("div");
    document.body.append(host);

    expect(() => new CleSpace(host)).toThrow("CleSpace requires a Three.js runtime");
    expect(await createCleSpace(host)).toBeNull();
    expect(await createCleSpace(host, { loadThree: () => null })).toBeNull();
    expect(
      await createCleSpace(host, {
        loadThree: async () => {
          throw new Error("network error");
        },
      }),
    ).toBeNull();

    const broken = createMockThree({ throwOnRenderer: true });
    expect(await createCleSpace(host, { three: broken.three })).toBeNull();

    let attempts = 0;
    const good = createMockThree();
    const factory = createCleSpaceFactory(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("temporary failure");
      }
      return good.three;
    });

    expect(await factory(host, { manual: true, count: 60 })).toBeNull();
    const created = await factory(host, { manual: true, count: 60 });
    expect(created).not.toBeNull();
    expect(attempts).toBe(2);
    created?.dispose();
  });

  it("uses one native CleSpace constructor for stage and engine even with a retained helper manifest", async () => {
    const runtime = createMockThree().three;
    const asset = vi.fn((assetPath: string) => assetPath + "?v=0123456789");
    const target = {
      document: { baseURI: "https://product.test/settings/general" } as Document,
      __pinkieAssetManifest: { "laolao-cle-space.js": "0123456789" },
      __pinkieAsset: asset,
    };
    const loadThree = vi.fn(async () => runtime);
    const prepare = vi.fn(async () => undefined);
    const stage = createCleStageSpaceFactory(target, { loadThree });
    const engine = createCleStageSpaceFactory(target, { loadThree, prepare });
    const stageGlyph = await stage(document.createElement("div"), { manual: true, count: 60 });
    const engineGlyph = await engine(document.createElement("div"), { manual: true, count: 60 });
    try {
      expect(asset).not.toHaveBeenCalled();
      expect(loadThree).toHaveBeenCalledTimes(2);
      expect(prepare).toHaveBeenCalledExactlyOnceWith();
      expect(stageGlyph?.constructor).toBe(CleSpace);
      expect(engineGlyph?.constructor).toBe(CleSpace);
      expect((stageGlyph as CleSpace).renderer).toBeInstanceOf(runtime.WebGLRenderer);
      expect((engineGlyph as CleSpace).renderer).toBeInstanceOf(runtime.WebGLRenderer);
      expect((engineGlyph as CleSpace).renderer).not.toBe((stageGlyph as CleSpace).renderer);
    } finally {
      stageGlyph?.dispose();
      engineGlyph?.dispose();
    }
  });

  it("uses native CleSpace and the shared renderer after the Product helper leaves the manifest", async () => {
    const runtime = createMockThree().three;
    const asset = vi.fn((assetPath: string) => assetPath);
    const target = { document, __pinkieAssetManifest: {}, __pinkieAsset: asset };
    const create = createCleStageSpaceFactory(target, { loadThree: () => runtime });
    const glyph = await create(document.createElement("div"), { manual: true, count: 60 });
    try {
      expect(asset).not.toHaveBeenCalled();
      expect(glyph?.constructor).toBe(CleSpace);
      expect((glyph as CleSpace).renderer).toBeInstanceOf(runtime.WebGLRenderer);
    } finally {
      glyph?.dispose();
    }
  });

  it("ignores even a redirected or off-origin obsolete helper; no arbitrary module is imported", async () => {
    const runtime = createMockThree().three;
    for (const mapped of ["/unrelated.js", "https://other.test/laolao-cle-space.js"]) {
      const asset = vi.fn(() => mapped);
      const create = createCleStageSpaceFactory(
        {
          document: { baseURI: "https://product.test/" } as Document,
          __pinkieAssetManifest: { "laolao-cle-space.js": "0123456789" },
          __pinkieAsset: asset,
        },
        { loadThree: () => runtime },
      );
      const glyph = await create(document.createElement("div"), { manual: true, count: 60 });
      try {
        expect(asset).not.toHaveBeenCalled();
        expect(glyph?.constructor).toBe(CleSpace);
      } finally {
        glyph?.dispose();
      }
    }
  });

  it("keeps explicit DPR overrides and safely falls back to tuning or the bare host cap", () => {
    const tuning = {
      ratio: 3,
      pixelRatio(cap: number) {
        expect(cap).toBe(2);
        return this.ratio;
      },
    };
    const target = { devicePixelRatio: 3, PinkieTuning: tuning };
    expect(resolveClePixelRatio(undefined, target)).toBe(3);
    expect(resolveClePixelRatio(1.5, target)).toBe(1.5);
    expect(resolveClePixelRatio((cap) => cap / 2, target)).toBe(1);
    for (const invalid of [
      0,
      -1,
      Number.NaN,
      Infinity,
      () => 0,
      () => Number.NaN,
      () => {
        throw new Error("bad override");
      },
    ]) {
      expect(resolveClePixelRatio(invalid, target)).toBe(3);
    }
    expect(resolveClePixelRatio(undefined, { devicePixelRatio: 3 })).toBe(2);
    expect(resolveClePixelRatio(undefined, { devicePixelRatio: Number.NaN })).toBe(1);
    for (const invalid of [0, -1, Number.NaN, Infinity]) {
      tuning.ratio = invalid;
      expect(resolveClePixelRatio(undefined, target)).toBe(2);
    }
    const malformed = {
      devicePixelRatio: 3,
      PinkieTuning: {
        pixelRatio() {
          throw new Error("bridge unavailable");
        },
      },
    };
    expect(resolveClePixelRatio(undefined, malformed)).toBe(2);
  });

  it.each([
    ["standard", 2],
    ["native", 3],
    ["low", 1],
  ] as const)("honors %s DPR3 on both stage and Metre renderers", async (mode, ratio) => {
    const { three, spies } = createMockThree();
    const target = {
      document,
      devicePixelRatio: 3,
      location: window.location,
      getComputedStyle: window.getComputedStyle.bind(window),
      requestAnimationFrame: window.requestAnimationFrame.bind(window),
      cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
    };
    const tuning = createPinkieTuning(target);
    Object.assign(target, { PinkieTuning: tuning });
    expect(tuning.set("render.pixelRatio", mode)).toBe(true);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
    buildProcessCardDom({ live: true, withStopButton: true });
    const stage = startCleStage(target, { loadThree: () => three });
    const createSpace = createCleStageSpaceFactory(target, { loadThree: () => three });
    let engineSpace: CleSpace | null = null;
    const line = createCleLine({
      doc: document,
      win: target as unknown as Window,
      createSpace: async (host, options) => (engineSpace = await createSpace(host, options)),
    });
    const host = document.createElement("div");
    host.innerHTML = '<span class="cle-glyph"></span>';
    document.body.append(host);
    const run = {
      status: "running",
      items: [{ id: "1", kind: "command", command: "npm test" }],
      changes: [],
    };
    try {
      await vi.waitFor(() => expect(stage?.space).not.toBeNull());
      line.paint(host, run);
      await vi.waitFor(() => {
        line.paint(host, run);
        expect(host.querySelector(".cle-glyph--live canvas")).not.toBeNull();
      });
      expect(spies.setPixelRatioSpy.mock.calls).toEqual([[ratio], [ratio]]);
      const glyphs = Array.from(document.querySelectorAll<HTMLElement>(".cle-glyph--live"));
      expect(glyphs).toHaveLength(2);
      // Simulate the host sizing notification in the mock renderer. Actual
      // Three's drawing buffer scales independently of logical CSS dimensions.
      for (const glyph of glyphs) {
        Object.defineProperty(glyph, "clientWidth", { configurable: true, value: 120 });
        Object.defineProperty(glyph, "clientHeight", { configurable: true, value: 64 });
      }
      if (!(stage?.space instanceof CleSpace)) {
        throw new Error("stage must own a native renderer");
      }
      stage.space.resize();
      (engineSpace as CleSpace | null)?.resize();
      expect(spies.setSizeSpy.mock.calls.slice(-2)).toEqual([
        [120, 64, false],
        [120, 64, false],
      ]);
      for (const glyph of glyphs) {
        expect(glyph.querySelector("canvas")?.width).toBe(120 * ratio);
        expect(glyph.querySelector("canvas")?.height).toBe(64 * ratio);
      }
    } finally {
      line.drop();
      stage?.dispose();
    }
  });

  it("initializes, updates, switches themes, resizes, and disposes cleanly with mock Three.js", () => {
    const host = document.createElement("div");
    Object.defineProperty(host, "clientWidth", { configurable: true, value: 92 });
    Object.defineProperty(host, "clientHeight", { configurable: true, value: 44 });
    document.body.append(host);

    const { three, spies } = createMockThree();
    const space = new CleSpace(host, {
      three,
      palette: "pinkie",
      count: 80,
      manual: true,
      pixelRatio: (max) => Math.min(max, 1.5),
      random: makeSeededRandom(5),
    });

    expect(host.style.position).toBe("relative");
    expect(spies.setPixelRatioSpy).toHaveBeenCalledWith(1.5);
    expect(spies.setSizeSpy).toHaveBeenCalledWith(92, 44, false);
    expect(space.svgInk.getAttribute("fill")).toBe(CLE_SPACE_PALETTES.pinkie.day.ink);
    expect(space.material.blending).toBe(three.NormalBlending);
    expect(space.svgMarkup).toContain('aria-label="C.le."');

    document.documentElement.setAttribute("data-theme-mode", "dark");
    space.applyTheme();
    expect(space.night).toBe(true);
    expect(space.svgInk.getAttribute("fill")).toBe(CLE_SPACE_PALETTES.pinkie.night.ink);
    expect(space.material.blending).toBe(three.AdditiveBlending);

    space.set("search", { quick: true });
    expect(space.state).toBe("search");
    space.update(0.1);
    expect(space.u.uAlpha.value).toBeGreaterThan(0);
    space.render();
    expect(spies.renderSpy).toHaveBeenCalledOnce();

    space.dispose();
    space.dispose(); // idempotent
    expect(space.disposed).toBe(true);
    expect(spies.disposeSpy).toHaveBeenCalledOnce();
    expect(spies.forceContextLossSpy).toHaveBeenCalledOnce();
    expect(spies.geometryDisposeSpy).toHaveBeenCalledTimes(2);
    expect(spies.materialDisposeSpy).toHaveBeenCalledTimes(2);
    expect(host.querySelector("canvas")).toBeNull();
    expect(host.querySelector("svg")).toBeNull();
  });
});

describe("stage-controller", () => {
  it("classifies tool calls, labels, args, done words, and pending background images", () => {
    expect(normToolName("Web-Search.v1")).toBe("web_search_v1");
    expect(CLE_STAGE_TOOL_KIND.pinkie_sessions).toBe("manage");
    expect(kindOfToolCall("learning_activity", { action: "present", kind: "single_choice" })).toBe(
      "quiz",
    );
    expect(
      kindOfToolCall("learning_activity", { action: "present", kind: "interactive_sim" }),
    ).toBe("lab");
    expect(kindOfToolCall("learning_activity", { action: "submit" })).toBe("grade");

    const refined = kindOfToolCall(
      "write",
      { path: "a.ts" },
      { created: true },
      (base, _name, _args, trace) => (base === "write" && trace?.created ? "create" : base),
    );
    expect(refined).toBe("create");

    expect(
      kindOfLabel("整理会话", {
        toolLabels: { pinkie_sessions: "整理会话" },
      }),
    ).toBe("manage");
    expect(kindOfLabel("网页搜索 · web_search")).toBe("search");
    expect(kindOfLabel("修改文件")).toBe("edit");

    expect(formatToolArgText("exec", { command: "ls -la\necho hi" })).toStrictEqual({
      text: "ls -la",
      mono: true,
    });
    expect(
      formatToolArgText("read", { file_path: "/Users/alice/src/app.ts", offset: 10, limit: 20 }),
    ).toStrictEqual({
      text: "~/src/app.ts:10–29",
      mono: true,
    });
    expect(
      formatToolArgText("plan_update", {
        items: [
          { status: "completed", text: "step 1" },
          { status: "in_progress", text: "step 2" },
        ],
      }),
    ).toStrictEqual({ text: "step 2", mono: false });
    expect(formatToolArgText("pinkie_session_start", { mode: "project" })).toStrictEqual({
      text: "项目模式",
      mono: false,
    });
    expect(
      formatToolArgText("pinkie_model_capability", {
        model: "claude",
        vision: true,
        reasoning: false,
        maxTokens: 0,
      }),
    ).toStrictEqual({
      text: "claude（开启看图、关闭思考、回复上限恢复默认）",
      mono: false,
    });
    expect(
      formatToolArgText("pinkie_sessions", { action: "rename", title: "新标题" }),
    ).toStrictEqual({
      text: "改会话名：新标题",
      mono: false,
    });
    expect(formatToolArgText("custom", { key: "***", title: "真实标题" })).toStrictEqual({
      text: "真实标题",
      mono: false,
    });

    expect(formatDurationZh(12_400)).toBe("12 秒");
    expect(formatDurationZh(125_000)).toBe("2 分 5 秒");
    expect(formatDoneWord("quiz", 2)).toBe("出了两道练习");
    expect(
      formatDoneWord("create", 1, "demo.ts", {
        done: (_k, what) => `创建了 ${what}`,
      }),
    ).toBe("创建了 demo.ts");

    const nowMs = 1_700_000_000_000;
    expect(
      countPendingBackgroundImages(
        [
          { role: "user", content: "画两张猫" },
          {
            role: "toolResult",
            content: "Background task started for image generation (id=1)",
            timestamp: nowMs - 5000,
          },
          {
            role: "toolResult",
            content: "Background task started for image generation (id=2)",
            timestamp: nowMs - 4000,
          },
          { role: "assistant", content: "MEDIA:/tmp/1.png" },
        ],
        nowMs,
      ),
    ).toBe(1);
    expect(
      countPendingBackgroundImages(
        [
          { role: "user", content: "旧任务" },
          {
            role: "toolResult",
            content: "Background task started for image generation",
            timestamp: nowMs - 11 * 60 * 1000,
          },
        ],
        nowMs,
      ),
    ).toBe(0);
  });

  it("manages live gateway events, tool trace refinement, row folding, quiet suspend/resume, and cleanup", () => {
    vi.useFakeTimers();
    const { details, userGroup } = buildProcessCardDom({
      live: true,
      withStopButton: true,
      toolRows: [
        { callId: "call-1", label: "写入文件", names: "src/a.ts" },
        { callId: "call-2", label: "读取文件", names: "src/b.ts" },
      ],
    });

    const mockSpaces: Array<{
      instance: CleSpaceInstance;
      setSpy: ReturnType<typeof vi.fn>;
      disposeSpy: ReturnType<typeof vi.fn>;
    }> = [];

    const spaceLoader = vi.fn<
      (
        host: HTMLElement,
        opts: { pixelRatio?: number | ((max: number) => number) },
      ) => CleSpaceInstance
    >((host) => {
      const setSpy = vi.fn<(kind: string) => void>();
      const disposeSpy = vi.fn<() => void>();
      const canvas = document.createElement("canvas");
      host.append(canvas);
      const instance: CleSpaceInstance = {
        state: "idle",
        svgMarkup: "<svg/>",
        set: setSpy,
        resize: vi.fn<() => void>(),
        applyTheme: vi.fn<() => void>(),
        update: vi.fn<() => void>(),
        render: vi.fn<() => void>(),
        loop: vi.fn<() => void>(),
        dispose: () => {
          disposeSpy();
          canvas.remove();
        },
      };
      mockSpaces.push({ instance, setSpy, disposeSpy });
      return instance;
    });

    const quietHooks: Array<{ id: string; suspend: () => void; resume?: () => void }> = [];
    const quietUnregisterSpy = vi.fn<() => void>();
    const memoryStore = new Map<string, string>();
    const storage = {
      getItem: (k: string) => memoryStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memoryStore.set(k, v);
      },
    };

    const controller = createCleStageController({
      storage,
      pixelRatio: 2,
      reducedMotion: false,
      webglSupported: () => true,
      pendingImagePollMs: 0,
      getSessionKey: () => "sess-1",
      toolLabels: { write: "写入文件", read: "读取文件" },
      toolKindRefine: {
        refine: (base, _name, _args, trace) =>
          base === "write" && trace?.created ? "create" : base,
        done: (kind, what) => `${kind}:${what}`,
      },
      quietController: {
        register: (id, hooks) => {
          quietHooks.push({ id, ...hooks });
          return quietUnregisterSpy;
        },
      },
      spaceLoader,
    });

    controller.start();
    expect(quietHooks).toHaveLength(1);
    expect(quietHooks[0]?.id).toBe("cle-space");
    expect(spaceLoader).toHaveBeenCalledOnce();
    expect(spaceLoader.mock.calls[0]?.[1]?.pixelRatio).toBe(2);
    expect(document.documentElement.hasAttribute("data-cle-live")).toBe(true);
    expect(userGroup.hasAttribute("data-cle-focus")).toBe(true);
    expect(details.querySelector(".cle-glyph--live")).not.toBeNull();

    // Gateway tool event updates status chip & persists args
    window.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", {
        detail: {
          event: "agent",
          payload: {
            sessionKey: "sess-1",
            stream: "lifecycle",
            data: { phase: "start" },
          },
        },
      }),
    );
    window.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", {
        detail: {
          event: "agent",
          payload: {
            sessionKey: "sess-1",
            stream: "tool",
            data: {
              phase: "start",
              toolCallId: "call-1",
              name: "write",
              args: { path: "/Users/dev/demo.ts" },
            },
          },
        },
      }),
    );
    vi.advanceTimersByTime(150);

    const statusEl = details.querySelector<HTMLElement>(".cle-status");
    expect(statusEl?.dataset.kind).toBe("write");
    expect(statusEl?.querySelector("b")?.textContent).toBe("正在写入");
    expect(statusEl?.querySelector("em")?.textContent).toBe("~/demo.ts");
    expect(mockSpaces[0]?.setSpy).toHaveBeenCalledWith("write", { quick: false });

    const verbText = statusEl?.querySelector("b")?.firstChild;
    expect(verbText?.nodeType).toBe(3);
    // Tool trace refines write -> create
    window.dispatchEvent(
      new CustomEvent("pinkie:tool-trace", {
        detail: { callId: "call-1", trace: { created: true } },
      }),
    );
    vi.advanceTimersByTime(150);
    expect(controller.args["call-1"]?.k).toBe("create");
    expect(statusEl?.dataset.kind).toBe("create");
    expect(statusEl?.querySelector("b")?.firstChild).toBe(verbText);
    expect(verbText?.textContent).not.toBe("正在写入");

    // Consecutive tool rows fold and toggle on click
    const runBtn = details.querySelector<HTMLButtonElement>(".cle-run");
    expect(runBtn).not.toBeNull();
    expect(runBtn?.getAttribute("aria-expanded")).toBe("false");
    runBtn?.click();
    expect(runBtn?.getAttribute("aria-expanded")).toBe("true");

    // Quiet suspend drops WebGL space and restores static glyph; resume re-claims it
    quietHooks[0]?.suspend();
    expect(controller.suspended).toBe(true);
    expect(controller.space).toBeNull();
    expect(mockSpaces[0]?.disposeSpy).toHaveBeenCalledOnce();
    expect(document.documentElement.hasAttribute("data-cle-live")).toBe(false);
    expect(details.querySelector(".cle-glyph--static")).not.toBeNull();

    quietHooks[0]?.resume?.();
    expect(controller.suspended).toBe(false);
    expect(spaceLoader).toHaveBeenCalledTimes(2);
    expect(document.documentElement.hasAttribute("data-cle-live")).toBe(true);

    // Persisted args debounce flush
    vi.advanceTimersByTime(600);
    expect(memoryStore.has(CLE_STAGE_ARGS_KEY)).toBe(true);

    // Dispose tears down everything cleanly
    controller.dispose();
    expect(controller.disposed).toBe(true);
    expect(quietUnregisterSpy).toHaveBeenCalledOnce();
    expect(mockSpaces[1]?.disposeSpy).toHaveBeenCalledOnce();
    expect(document.documentElement.hasAttribute("data-cle-live")).toBe(false);
    expect(userGroup.hasAttribute("data-cle-focus")).toBe(false);
  });

  it("lazily acquires one active Metre canvas despite quiet registration and drops it when the run ends", () => {
    vi.useFakeTimers();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { details, stopBtn } = buildProcessCardDom({ withStopButton: true });
    const dispose = vi.fn<() => void>();
    const spaceLoader = vi.fn((host: HTMLElement): CleSpaceInstance => {
      const canvas = document.createElement("canvas");
      host.append(canvas);
      return {
        state: "idle",
        svgMarkup: "<svg/>",
        set: vi.fn(),
        resize: vi.fn(),
        applyTheme: vi.fn(),
        update: vi.fn(),
        render: vi.fn(),
        loop: vi.fn(),
        dispose: () => {
          canvas.remove();
          dispose();
        },
      };
    });
    const controller = createCleStageController({
      reducedMotion: false,
      webglSupported: () => true,
      pendingImagePollMs: 0,
      doneHoldMs: 500,
      getSessionKey: () => "metre-quiet",
      quietController: {
        register: (_name, hooks) => {
          // The actual quiet scheduler immediately invokes suspend when already in Metre.
          hooks.suspend();
        },
      },
      spaceLoader,
    });
    try {
      controller.start();
      expect(spaceLoader).not.toHaveBeenCalled();
      details.dataset.live = "1";
      controller.handleGatewayEvent({
        event: "agent",
        payload: { sessionKey: "metre-quiet", stream: "lifecycle", data: { phase: "start" } },
      });
      vi.advanceTimersByTime(150);
      expect(controller.suspended).toBe(false);
      expect(spaceLoader).toHaveBeenCalledOnce();
      expect(details.querySelectorAll("canvas")).toHaveLength(1);
      expect(document.documentElement.hasAttribute("data-cle-live")).toBe(true);

      controller.handleGatewayEvent({
        event: "agent",
        payload: { sessionKey: "metre-quiet", stream: "lifecycle", data: { phase: "end" } },
      });
      details.removeAttribute("data-live");
      stopBtn?.remove();
      vi.advanceTimersByTime(1000);
      expect(dispose).toHaveBeenCalledOnce();
      expect(controller.space).toBeNull();
      expect(details.querySelectorAll("canvas")).toHaveLength(0);
      expect(details.querySelector(".cle-glyph--static")).not.toBeNull();
      expect(document.documentElement.hasAttribute("data-cle-live")).toBe(false);
    } finally {
      controller.dispose();
    }
  });

  it.each(["replace", "end"] as const)(
    "settles a deferred signature against the current active summary after %s",
    async (change) => {
      vi.useFakeTimers();
      const { details, stopBtn } = buildProcessCardDom({ live: true, withStopButton: true });
      const deferred = Promise.withResolvers<CleSpaceInstance>();
      const dispose = vi.fn();
      const stage = createCleStageController({
        reducedMotion: false,
        webglSupported: () => true,
        pendingImagePollMs: 0,
        getSessionKey: () => "deferred-stage",
        spaceLoader(host) {
          host.append(document.createElement("canvas"));
          return deferred.promise;
        },
      });
      try {
        stage.start();
        const current = details.cloneNode(true) as HTMLElement;
        if (change === "replace") {
          details.replaceWith(current);
        } else {
          details.removeAttribute("data-live");
          stopBtn?.remove();
        }
        stage.scan();
        if (change === "end") {
          vi.advanceTimersByTime(1500);
        }
        deferred.resolve({
          state: "idle",
          svgMarkup: "<svg/>",
          set: vi.fn(),
          resize: vi.fn(),
          applyTheme: vi.fn(),
          update: vi.fn(),
          render: vi.fn(),
          loop: vi.fn(),
          dispose,
        });
        await vi.advanceTimersByTimeAsync(0);
        if (change === "replace") {
          expect(
            current.querySelector(":scope > summary > .cle-glyph--live canvas"),
          ).not.toBeNull();
          expect(current.hasAttribute("data-cle-active")).toBe(true);
          expect(document.documentElement.hasAttribute("data-cle-live")).toBe(true);
          expect(dispose).not.toHaveBeenCalled();
        } else {
          expect(stage.space).toBeNull();
          expect(dispose).toHaveBeenCalledOnce();
          expect(document.querySelector(".cle-glyph--live")).toBeNull();
        }
      } finally {
        stage.dispose();
      }
    },
  );

  it("keeps the thinking animation under reducedMotion, without the dimming or global leaks", () => {
    const beforeGlobals = Object.keys(window).filter((k) => k.startsWith("__"));
    const { details } = buildProcessCardDom({ live: true, withStopButton: true });
    const dispose = vi.fn();
    const spaceLoader = vi.fn((host: HTMLElement) => {
      host.append(document.createElement("canvas"));
      return { set: vi.fn(), dispose } as unknown as CleSpaceInstance;
    });
    let reduce = true;
    const setReduce = (value: boolean) => {
      reduce = value;
      window.dispatchEvent(new CustomEvent("pinkie:motion-change", { detail: { reduce } }));
    };
    const spotlit = () => document.documentElement.hasAttribute("data-cle-live");

    const controller = createCleStageController({
      reducedMotion: () => reduce,
      webglSupported: () => true,
      pendingImagePollMs: 0,
      spaceLoader,
    });

    controller.start();
    expect(controller.canAnimate()).toBe(true);
    expect(details.querySelector(".cle-glyph--live canvas")).not.toBeNull();
    expect(spotlit()).toBe(false);

    // Switched while it is thinking: the same animation stays, only the dimming follows.
    setReduce(false);
    expect(spotlit()).toBe(true);
    setReduce(true);
    expect(spotlit()).toBe(false);
    expect(spaceLoader).toHaveBeenCalledOnce();
    expect(dispose).not.toHaveBeenCalled();
    expect(details.querySelector(".cle-glyph--live canvas")).not.toBeNull();

    controller.dispose();
    const afterGlobals = Object.keys(window).filter((k) => k.startsWith("__"));
    expect(afterGlobals).toStrictEqual(beforeGlobals);
  });

  it("handles async spaceLoader, disposal mid-load, approval events, finish adopt, session reset, and pending image hints", async () => {
    vi.useFakeTimers();
    const { details, procGroup, stopBtn } = buildProcessCardDom({
      live: true,
      withStopButton: true,
    });

    const loadSignatureSpy = vi.fn<() => Promise<void>>(async () => {});
    const spaceSetSpy = vi.fn<(kind: string) => void>();
    const spaceDisposeSpy = vi.fn<() => void>();
    let resolveLoader = null as ((value: CleSpaceInstance | null) => void) | null;

    const controller = createCleStageController({
      reducedMotion: false,
      webglSupported: () => true,
      pendingImagePollMs: 0,
      doneHoldMs: 500,
      getSessionKey: () => "s-async",
      getChatMessages: () => [
        { role: "user", content: "画图" },
        {
          role: "toolResult",
          content: "Background task started for image generation",
          timestamp: Date.now(),
        },
      ],
      quietController: {
        register: () => {},
        loadSignature: loadSignatureSpy,
      },
      spaceLoader: () =>
        new Promise<CleSpaceInstance | null>((resolve) => {
          resolveLoader = resolve;
        }),
    });

    controller.start();
    expect(loadSignatureSpy).toHaveBeenCalled();
    expect(resolveLoader).toBeNull(); // do not evaluate CleSpace before quiet loads its signature

    await vi.waitFor(() => expect(resolveLoader).not.toBeNull());
    resolveLoader?.({
      state: "idle",
      svgMarkup: "<svg/>",
      set: spaceSetSpy,
      resize: () => {},
      applyTheme: () => {},
      update: () => {},
      render: () => {},
      loop: () => {},
      dispose: spaceDisposeSpy,
    });
    await vi.waitFor(() => {
      expect(controller.space).not.toBeNull();
    });

    // Lifecycle start + approval requested & resolved
    controller.handleGatewayEvent({
      event: "agent",
      payload: { sessionKey: "s-async", stream: "lifecycle", data: { phase: "start" } },
    });
    controller.handleGatewayEvent({
      event: "exec.approval.requested",
      payload: { sessionKey: "s-async" },
    });
    vi.advanceTimersByTime(150);
    expect(details.querySelector<HTMLElement>(".cle-status")?.dataset.kind).toBe("ask");

    controller.handleGatewayEvent({
      event: "exec.approval.resolved",
      payload: { sessionKey: "s-async" },
    });
    vi.advanceTimersByTime(HOLD + 150);
    expect(details.querySelector<HTMLElement>(".cle-status")?.dataset.kind).toBe("think");

    // End run -> enters finishing flourish with done
    stopBtn?.remove();
    details.dataset.live = "0";
    controller.handleGatewayEvent({
      event: "agent",
      payload: { sessionKey: "s-async", stream: "lifecycle", data: { phase: "end" } },
    });
    vi.advanceTimersByTime(150);
    expect(spaceSetSpy).toHaveBeenCalledWith("done");

    // History re-render replaces card with twin -> adopt transfers live glyph
    const twin = document.createElement("details");
    twin.className = "pinkie-process";
    const twinSummary = document.createElement("summary");
    twinSummary.className = "pinkie-process__summary";
    const twinMeta = document.createElement("span");
    twinMeta.className = "pinkie-process__meta";
    twinMeta.textContent = "1 个步骤";
    twinSummary.append(twinMeta);
    twin.append(twinSummary);
    details.replaceWith(twin);
    controller.scan();
    expect(twin.querySelector(".cle-glyph--live")).not.toBeNull();

    // Hold finishes -> releases glyph and decorates latest card with pending background image hint
    vi.advanceTimersByTime(600);
    expect(document.documentElement.hasAttribute("data-cle-live")).toBe(false);
    expect(twin.querySelector<HTMLElement>(".cle-status")?.dataset.kind).toBe("image");
    expect(twin.querySelector(".cle-status em")?.textContent).toContain("已发起 1 张");

    // Session switch resets run state cleanly
    controller.handleSessionSelected();
    expect(controller.run.on).toBe(false);
    expect(controller.run.seen).toBe(false);
    controller.dispose();
    expect(spaceDisposeSpy).toHaveBeenCalledOnce();
    procGroup.remove();

    // Dispose while async loader is still in flight disposes the late-arriving space
    const { details: lateDetails } = buildProcessCardDom({ live: true, withStopButton: true });
    let resolveLate = null as ((value: CleSpaceInstance | null) => void) | null;
    const lateDisposeSpy = vi.fn<() => void>();
    const lateController = createCleStageController({
      reducedMotion: false,
      webglSupported: () => true,
      pendingImagePollMs: 0,
      spaceLoader: () =>
        new Promise<CleSpaceInstance | null>((resolve) => {
          resolveLate = resolve;
        }),
    });
    lateController.start();
    lateController.dispose();
    resolveLate?.({
      state: "idle",
      svgMarkup: "<svg/>",
      set: () => {},
      resize: () => {},
      applyTheme: () => {},
      update: () => {},
      render: () => {},
      loop: () => {},
      dispose: lateDisposeSpy,
    });
    await vi.waitFor(() => {
      expect(lateDisposeSpy).toHaveBeenCalledOnce();
    });
    expect(lateDetails.hasAttribute("data-cle-run")).toBe(false);
  });
});

describe("cle-stage.css invariants", () => {
  it("has zero light-dark(), zero !important, explicit light/dark theme modes, and balanced braces", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const cssPath = path.resolve(here, "../../styles/cle-stage.css");
    const css = readFileSync(cssPath, "utf8");

    expect(css.length).toBeGreaterThan(500);
    expect(css).not.toContain("light-dark(");
    expect(css.toLowerCase()).not.toContain("!important");
    expect(css).toContain(':root[data-theme-mode="light"]');
    expect(css).toContain(':root[data-theme-mode="dark"]');
    expect(css).toContain(".cle-glyph");
    expect(css).toContain(".cle-status");
    expect(css).toContain("@keyframes cle-sweep");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");

    // Strip comments and check brace balance & non-empty selectors
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    let depth = 0;
    let minDepth = 0;
    let blockCount = 0;
    for (const ch of stripped) {
      if (ch === "{") {
        depth += 1;
        blockCount += 1;
      } else if (ch === "}") {
        depth -= 1;
        minDepth = Math.min(minDepth, depth);
      }
    }
    expect(blockCount).toBeGreaterThan(20);
    expect(minDepth).toBe(0);
    expect(depth).toBe(0);

    // Ensure no empty selector before `{`
    const emptySelector = /(?:^|[{}])\s*\{/.test(stripped);
    expect(emptySelector).toBe(false);
  });
});
