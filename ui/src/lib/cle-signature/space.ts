/* cle-space:v5 —— 「C.le.」签名 × 连笔粒子（渲染）
 *
 * 待机是一枚矢量签名（尖头笔的粗细对比 + 花式下划线）。开始工作时签名溶解为粒子，粒子按笔顺变成
 * 每一步的形状，步骤之间都是同一根墨线在变；工作结束由羽毛笔重新「落款」，再收拢回矢量签名。
 *
 * 通过依赖注入传入 Three.js 运行时（options.three / loadThree），无硬编码全局依赖或裸模块导入。
 */

import { formOf, type CleFormName } from "./forms.ts";
import { CleInk, type CleInkSetOptions } from "./ink.ts";
import { buildSignature, worldX, worldY, type BuiltSignature } from "./kit.ts";
import { CLE_SIGNATURE, type CleSignatureGeometry } from "./signature-geometry.ts";

// Only live, visible signatures run this clock. Cap high-refresh displays
// without losing a whole vsync to a fractional timestamp (16.6 vs 16.67).
export const CLE_SPACE_FRAME_INTERVAL = 1 / 60;

export type CleSpacePaletteName = "cle" | "pinkie";

export interface CleSpacePaletteTokens {
  readonly a: string;
  readonly b: string;
  readonly glow: string;
  readonly ink: string;
  readonly blend: "add" | "normal";
}

export interface CleSpacePalettePair {
  readonly night: CleSpacePaletteTokens;
  readonly day: CleSpacePaletteTokens;
}

export const CLE_SPACE_PALETTES: Readonly<Record<CleSpacePaletteName, CleSpacePalettePair>> =
  Object.freeze({
    cle: Object.freeze({
      night: Object.freeze({
        a: "#e4ebff",
        b: "#8aa8ff",
        glow: "#62b4ff",
        ink: "#e9eeff",
        blend: "add" as const,
      }),
      day: Object.freeze({
        a: "#2c2945",
        b: "#15131f",
        glow: "#2f7bff",
        ink: "#1a1826",
        blend: "normal" as const,
      }),
    }),
    pinkie: Object.freeze({
      night: Object.freeze({
        a: "#ffd8e8",
        b: "#ff7ab3",
        glow: "#ffa3cb",
        ink: "#ffd3e6",
        blend: "add" as const,
      }),
      day: Object.freeze({
        a: "#ef68a3",
        b: "#b4459a",
        glow: "#ff4f9a",
        ink: "#b4459a",
        blend: "normal" as const,
      }),
    }),
  });

/* ───────────────────────── 着色器 ───────────────────────── */
export const CLE_SPACE_VERT = /* glsl */ `
uniform float uSize, uScale, uFocus, uAlpha;
attribute vec4 aInk;                 // 发光、透明度、点大小、红
varying float vAlpha, vGlow, vRed;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  float depth = -mv.z;
  float blur = abs(depth - uFocus) * .32;
  vGlow = aInk.x; vRed = aInk.w;
  gl_PointSize = uSize * aInk.z * uScale / depth * (1. + blur) * (1. + vGlow * .45);
  vAlpha = uAlpha * aInk.y / (1. + blur * 2.2);
  gl_Position = projectionMatrix * mv;
}
`;

export const CLE_SPACE_FRAG = /* glsl */ `
uniform vec3 uA, uB, uGlow, uRed;
varying float vAlpha, vGlow, vRed;
void main(){
  vec2 c = gl_PointCoord - .5;
  float d = length(c);
  if (d > .5 || vAlpha < .004) discard;
  float soft = smoothstep(.5, .05, d);
  vec3 col = mix(uB, uA, smoothstep(.5, .0, d));
  col = mix(col, uGlow, clamp(vGlow, 0., 1.));
  col = mix(col, uRed, vRed);
  gl_FragColor = vec4(col, soft * vAlpha * (1. + vGlow * .5));
}
`;

export const CLE_SPACE_RING_FRAG = /* glsl */ `
uniform vec3 uColor; uniform float uOpacity;
varying vec2 vUv;
void main(){
  float d = length(vUv - .5) * 2.;
  float ring = smoothstep(.06, .0, abs(d - .86)) + smoothstep(.22, .0, abs(d - .8)) * .35;
  gl_FragColor = vec4(uColor, ring * uOpacity);
}
`;

export const CLE_SPACE_RING_VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;

/* ───────────────────────── Three.js 最小结构接口 ───────────────────────── */
export interface ThreeVector2Like {
  x: number;
  y: number;
  set: (x: number, y: number) => ThreeVector2Like;
}

export interface ThreeVector3Like {
  x: number;
  y: number;
  z: number;
  project: (camera: ThreeCameraLike) => ThreeVector3Like;
}

export interface ThreeColorLike {
  set: (value: string | number) => ThreeColorLike;
}

export interface ThreeSphereLike {
  center: ThreeVector3Like;
  radius: number;
}

export interface ThreeBufferAttributeLike {
  needsUpdate: boolean;
  setUsage: (usage: number) => ThreeBufferAttributeLike;
}

export interface ThreeBufferGeometryLike {
  boundingSphere: ThreeSphereLike | null;
  setAttribute: (name: string, attribute: ThreeBufferAttributeLike) => unknown;
  dispose: () => void;
}

export interface ThreePlaneGeometryLike {
  dispose: () => void;
}

export interface ThreeShaderMaterialLike {
  blending: number;
  needsUpdate: boolean;
  dispose: () => void;
}

export interface ThreeObject3DLike {
  add?: (object: ThreeObject3DLike) => unknown;
}

export interface ThreePointsLike extends ThreeObject3DLike {
  geometry: ThreeBufferGeometryLike;
  frustumCulled: boolean;
}

export interface ThreeMeshLike extends ThreeObject3DLike {
  geometry: ThreePlaneGeometryLike;
  material: ThreeShaderMaterialLike;
  position: { set: (x: number, y: number, z: number) => unknown };
  scale: { setScalar: (s: number) => unknown };
}

export interface ThreeGroupLike extends ThreeObject3DLike {
  rotation: { x: number; y: number };
  add: (object: ThreeObject3DLike) => unknown;
}

export interface ThreeSceneLike extends ThreeObject3DLike {
  add: (object: ThreeObject3DLike) => unknown;
}

export interface ThreeCameraLike {
  fov: number;
  aspect: number;
  position: { set: (x: number, y: number, z: number) => unknown };
  updateProjectionMatrix: () => void;
  updateMatrixWorld: () => void;
}

export interface ThreeWebGLRendererLike {
  readonly domElement: HTMLCanvasElement;
  setPixelRatio: (ratio: number) => void;
  setClearColor: (color: number, alpha?: number) => void;
  setSize: (width: number, height: number, updateStyle?: boolean) => void;
  getDrawingBufferSize: (target: ThreeVector2Like) => ThreeVector2Like;
  render: (scene: ThreeSceneLike, camera: ThreeCameraLike) => void;
  dispose: () => void;
  forceContextLoss?: () => void;
}

export interface ThreeNamespace {
  Vector2: new (x?: number, y?: number) => ThreeVector2Like;
  Vector3: new (x?: number, y?: number, z?: number) => ThreeVector3Like;
  Color: new (value?: string | number) => ThreeColorLike;
  Sphere: new (center?: ThreeVector3Like, radius?: number) => ThreeSphereLike;
  WebGLRenderer: new (params?: {
    alpha?: boolean;
    antialias?: boolean;
    powerPreference?: string;
    preserveDrawingBuffer?: boolean;
  }) => ThreeWebGLRendererLike;
  Scene: new () => ThreeSceneLike;
  PerspectiveCamera: new (
    fov?: number,
    aspect?: number,
    near?: number,
    far?: number,
  ) => ThreeCameraLike;
  Group: new () => ThreeGroupLike;
  BufferGeometry: new () => ThreeBufferGeometryLike;
  BufferAttribute: new (array: Float32Array, itemSize: number) => ThreeBufferAttributeLike;
  ShaderMaterial: new (params: {
    uniforms: Record<string, { value: unknown }>;
    vertexShader: string;
    fragmentShader: string;
    transparent?: boolean;
    depthWrite?: boolean;
  }) => ThreeShaderMaterialLike;
  Points: new (
    geometry: ThreeBufferGeometryLike,
    material: ThreeShaderMaterialLike,
  ) => ThreePointsLike;
  PlaneGeometry: new (width?: number, height?: number) => ThreePlaneGeometryLike;
  Mesh: new (geometry: ThreePlaneGeometryLike, material: ThreeShaderMaterialLike) => ThreeMeshLike;
  DynamicDrawUsage: number;
  AdditiveBlending: number;
  NormalBlending: number;
  MathUtils: {
    degToRad: (degrees: number) => number;
  };
}

export type ThreeLoader = () => Promise<ThreeNamespace | null> | ThreeNamespace | null;

export interface CleSpaceSvgRect {
  x: number;
  y: number;
  w: number;
  h: number;
  cw: number;
  ch: number;
}

export interface CleSpaceOptions {
  three?: ThreeNamespace | null;
  signature?: CleSignatureGeometry;
  palette?: CleSpacePaletteName;
  count?: number;
  size?: number;
  fitW?: number;
  fitH?: number;
  night?: boolean | null;
  isNight?: () => boolean;
  interactive?: boolean;
  manual?: boolean;
  preserve?: boolean;
  random?: () => number;
  pixelRatio?: number | ((maxRatio: number) => number);
  doc?: Document;
  win?: Window;
}

export type CleSpaceFactoryOptions = Omit<CleSpaceOptions, "three">;

export interface CreateCleSpaceOptions extends CleSpaceOptions {
  loadThree?: ThreeLoader;
}

export interface CleSpaceInstance {
  state: CleFormName;
  readonly svgMarkup: string;
  set: (kind: string, how?: CleInkSetOptions) => void;
  resize: () => void;
  applyTheme: () => void;
  update: (dt: number) => void;
  render: () => void;
  loop: () => void;
  dispose: () => void;
}

interface CleSpaceUniforms {
  uSize: { value: number };
  uScale: { value: number };
  uFocus: { value: number };
  uAlpha: { value: number };
  uA: { value: ThreeColorLike };
  uB: { value: ThreeColorLike };
  uGlow: { value: ThreeColorLike };
  uRed: { value: ThreeColorLike };
  [key: string]: { value: unknown };
}

interface CleRingUniforms {
  uColor: { value: ThreeColorLike };
  uOpacity: { value: number };
  [key: string]: { value: unknown };
}

export function detectNightMode(root?: Element | null): boolean {
  const target = root ?? (typeof document !== "undefined" ? document.documentElement : null);
  if (!target) {
    return false;
  }
  const themeMode = target.getAttribute("data-theme-mode");
  if (themeMode === "dark") {
    return true;
  }
  if (themeMode === "light") {
    return false;
  }
  return target.hasAttribute("data-pinkie-night");
}

/** One renderer resolution policy for the stage and Metre engine. Explicit
 * caller overrides retain priority; otherwise mirror the Product tuning
 * bridge (native can exceed the standard cap, and low draws at 1x). */
export function resolveClePixelRatio(
  option: number | ((maxRatio: number) => number) | undefined,
  target: { devicePixelRatio?: number },
  maxRatio = 2,
): number {
  const valid = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > 0;
  try {
    const explicit = typeof option === "function" ? option(maxRatio) : option;
    if (valid(explicit)) {
      return explicit;
    }
  } catch {
    // A broken caller override must not prevent the signature from rendering.
  }
  try {
    const tuning = Reflect.get(target, "PinkieTuning") as
      | { pixelRatio?: (cap: number) => number }
      | null
      | undefined;
    const tuned = tuning?.pixelRatio?.(maxRatio);
    if (valid(tuned)) {
      return tuned;
    }
  } catch {
    // The bridge may be absent, malformed or temporarily unavailable.
  }
  const device = target.devicePixelRatio;
  return Math.min(maxRatio, valid(device) ? device : 1);
}

/* ───────────────────────── 主类 ───────────────────────── */
export class CleSpace implements CleSpaceInstance {
  readonly host: HTMLElement;
  readonly opt: Required<Pick<CleSpaceOptions, "palette" | "count" | "interactive" | "manual">> &
    CleSpaceOptions;
  readonly three: ThreeNamespace;
  readonly signature: CleSignatureGeometry;
  readonly doc: Document;
  readonly win: Window;
  readonly pointer: ThreeVector2Like;
  readonly renderer: ThreeWebGLRendererLike;
  readonly scene: ThreeSceneLike;
  readonly camera: ThreeCameraLike;
  readonly rig: ThreeGroupLike;

  state: CleFormName = "idle";
  clock = 0;
  sig!: BuiltSignature & { outline: string[] };
  ink!: CleInk;
  position!: ThreeBufferAttributeLike;
  look!: ThreeBufferAttributeLike;
  u!: CleSpaceUniforms;
  material!: ThreeShaderMaterialLike;
  points!: ThreePointsLike;
  ringU!: CleRingUniforms;
  ring!: ThreeMeshLike;
  svg!: SVGSVGElement;
  svgInk!: SVGGElement;
  svgRect: CleSpaceSvgRect = { x: 0, y: 0, w: 0, h: 0, cw: 0, ch: 0 };
  night = false;
  visible = true;
  disposed = false;
  raf = 0;

  private readonly isNightFn: () => boolean;
  private sized: ResizeObserver | null = null;
  private seen: IntersectionObserver | null = null;
  private readonly wake: () => void;
  private readonly onPointerMove: ((event: PointerEvent) => void) | null = null;
  private readonly onPointerLeave: (() => void) | null = null;
  private lastSvgOpacity = "";

  constructor(host: HTMLElement, options: CleSpaceOptions = {}) {
    if (!options.three) {
      throw new Error("CleSpace requires a Three.js runtime via options.three");
    }
    this.three = options.three;
    this.signature = options.signature ?? CLE_SIGNATURE;
    this.doc = options.doc ?? host.ownerDocument;
    this.win = options.win ?? this.doc.defaultView ?? window;
    this.host = host;
    this.opt = {
      palette: "cle",
      count: 3400,
      night: null,
      interactive: true,
      manual: false,
      ...options,
    };
    this.isNightFn = options.isNight ?? (() => detectNightMode(this.doc.documentElement));
    this.pointer = new this.three.Vector2();

    if (this.win.getComputedStyle(host).position === "static") {
      host.style.position = "relative";
    }

    const r = new this.three.WebGLRenderer({
      alpha: true,
      antialias: false,
      powerPreference: "low-power",
      preserveDrawingBuffer: Boolean(this.opt.preserve),
    });
    this.renderer = r;
    r.setPixelRatio(resolveClePixelRatio(this.opt.pixelRatio, this.win));
    r.setClearColor(0x000000, 0);
    host.append(r.domElement);
    r.domElement.style.cssText = "position:absolute;inset:0;display:block;width:100%;height:100%";

    this.scene = new this.three.Scene();
    this.camera = new this.three.PerspectiveCamera(28, 2, 0.1, 100);
    this.rig = new this.three.Group();
    this.scene.add(this.rig);

    this.buildSignature();
    this.buildParticles();
    this.buildRing();
    this.buildSVG();
    this.applyTheme();
    this.resize();

    const observerWin = this.win as Window & {
      ResizeObserver?: new (cb: ResizeObserverCallback) => ResizeObserver;
      IntersectionObserver?: new (cb: IntersectionObserverCallback) => IntersectionObserver;
    };
    if (typeof observerWin.ResizeObserver === "function") {
      const sized = new observerWin.ResizeObserver((entries: ResizeObserverEntry[]) => {
        const box = entries?.[0]?.contentRect;
        this.resize(
          box && box.width > 0 && box.height > 0
            ? { width: box.width, height: box.height }
            : undefined,
        );
      });
      this.sized = sized;
      sized.observe(host);
    }
    if (this.opt.interactive) {
      this.onPointerMove = (e: PointerEvent) => {
        const b = host.getBoundingClientRect();
        if (b.width > 0 && b.height > 0) {
          this.pointer.set(
            (e.clientX - b.left) / b.width - 0.5,
            (e.clientY - b.top) / b.height - 0.5,
          );
        }
      };
      this.onPointerLeave = () => {
        this.pointer.set(0, 0);
      };
      host.addEventListener("pointermove", this.onPointerMove);
      host.addEventListener("pointerleave", this.onPointerLeave);
    }
    if (typeof observerWin.IntersectionObserver === "function") {
      const seen = new observerWin.IntersectionObserver((entries: IntersectionObserverEntry[]) => {
        const latest = entries[entries.length - 1];
        if (latest) {
          this.visible = latest.isIntersecting;
          this.loop();
        }
      });
      this.seen = seen;
      seen.observe(host);
    }
    this.wake = () => this.loop();
    this.doc.addEventListener("visibilitychange", this.wake);
    if (!this.opt.manual) {
      this.loop();
    }
  }

  private toWorld(x: number, y: number): ThreeVector3Like {
    return new this.three.Vector3(worldX(x), worldY(y), 0);
  }

  // 粒子和矢量轮廓共用浏览器量出来的同一份中心线，交接才逐像素重合
  buildSignature(): void {
    const svg = this.doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.style.cssText = "position:absolute;width:0;height:0;visibility:hidden";
    this.doc.body.append(svg);
    const built = buildSignature(this.signature, (s) => this.signature.centerline(s, svg, 0.5));
    const outlinePaths = this.signature.outline(svg);
    svg.remove();
    this.sig = { ...built, outline: outlinePaths };
  }

  buildParticles(): void {
    const ink = new CleInk({
      SIG: this.signature,
      sig: this.sig,
      count: this.opt.count,
      random: this.opt.random,
    });
    this.ink = ink;
    const g = new this.three.BufferGeometry();
    this.position = new this.three.BufferAttribute(ink.position, 3).setUsage(
      this.three.DynamicDrawUsage,
    );
    this.look = new this.three.BufferAttribute(ink.look, 4).setUsage(this.three.DynamicDrawUsage);
    g.setAttribute("position", this.position);
    g.setAttribute("aInk", this.look);
    g.boundingSphere = new this.three.Sphere(new this.three.Vector3(), 9);

    this.u = {
      uSize: { value: this.opt.size ?? 0.066 },
      uScale: { value: 600 },
      uFocus: { value: 13 },
      uAlpha: { value: 0 },
      uA: { value: new this.three.Color() },
      uB: { value: new this.three.Color() },
      uGlow: { value: new this.three.Color() },
      uRed: { value: new this.three.Color("#e5484d") },
    };
    this.material = new this.three.ShaderMaterial({
      uniforms: this.u,
      vertexShader: CLE_SPACE_VERT,
      fragmentShader: CLE_SPACE_FRAG,
      transparent: true,
      depthWrite: false,
    });
    this.points = new this.three.Points(g, this.material);
    this.points.frustumCulled = false;
    this.rig.add(this.points);
  }

  buildRing(): void {
    this.ringU = { uColor: { value: new this.three.Color() }, uOpacity: { value: 0 } };
    this.ring = new this.three.Mesh(
      new this.three.PlaneGeometry(1, 1),
      new this.three.ShaderMaterial({
        uniforms: this.ringU,
        vertexShader: CLE_SPACE_RING_VERT,
        fragmentShader: CLE_SPACE_RING_FRAG,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.ring.position.set(this.ink.ringAt.x, this.ink.ringAt.y, 0);
    this.ring.scale.setScalar(0.01);
    this.rig.add(this.ring);
  }

  buildSVG(): void {
    const ns = "http://www.w3.org/2000/svg";
    const s = this.doc.createElementNS(ns, "svg");
    this.svg = s;
    s.setAttribute("viewBox", `0 0 ${this.signature.view.w} ${this.signature.view.h}`);
    s.setAttribute("aria-label", "C.le.");
    s.style.cssText = "position:absolute;pointer-events:none;overflow:visible";
    const g = this.doc.createElementNS(ns, "g");
    this.svgInk = g;
    for (const d of this.sig.outline) {
      const p = this.doc.createElementNS(ns, "path");
      p.setAttribute("d", d);
      g.append(p);
    }
    s.append(g);
    this.host.append(s);
  }

  applyTheme(): void {
    const night = this.opt.night ?? this.isNightFn();
    const paletteGroup = CLE_SPACE_PALETTES[this.opt.palette] ?? CLE_SPACE_PALETTES.cle;
    const pal = paletteGroup[night ? "night" : "day"];
    this.u.uA.value.set(pal.a);
    this.u.uB.value.set(pal.b);
    this.u.uGlow.value.set(pal.glow);
    this.ringU.uColor.value.set(pal.glow);
    this.svgInk.setAttribute("fill", pal.ink);
    this.material.blending =
      pal.blend === "add" ? this.three.AdditiveBlending : this.three.NormalBlending;
    this.material.needsUpdate = true;
    this.night = night;
  }

  resize(observed?: { width: number; height: number }): void {
    if (this.disposed) {
      return;
    }
    const w = observed ? Math.round(observed.width) : this.host.clientWidth;
    const h = observed ? Math.round(observed.height) : this.host.clientHeight;
    if (!w || !h) {
      return; // 正被重绘摘下来：保留原来的尺寸，接回去时不闪
    }
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // 构图：签名 + 举起的羽毛笔都要入画
    const fitW = this.opt.fitW ?? 11.6;
    const fitH = this.opt.fitH ?? 8.6;
    const tan = Math.tan(this.three.MathUtils.degToRad(this.camera.fov / 2));
    const dist = Math.max(fitH / 2 / tan, fitW / 2 / tan / this.camera.aspect);
    this.camera.position.set(0, 0, dist);
    this.u.uFocus.value = dist;
    this.camera.updateProjectionMatrix();
    this.u.uScale.value =
      this.renderer.getDrawingBufferSize(new this.three.Vector2()).y / (2 * tan);
    this.placeSVG(w, h);
    if (!this.opt.manual) {
      this.render();
    }
  }

  // 让矢量签名与 z=0 平面上的粒子签名逐像素重合（交接时镜头已回正）
  placeSVG(width?: number, height?: number): void {
    const w = width ?? this.host.clientWidth;
    const h = height ?? this.host.clientHeight;
    this.camera.updateMatrixWorld(); // 投影前必须刷新，否则用的是单位矩阵
    const a = this.toWorld(0, 0).project(this.camera);
    const b = this.toWorld(this.signature.view.w, this.signature.view.h).project(this.camera);
    const x0 = ((a.x + 1) / 2) * w;
    const y0 = ((1 - a.y) / 2) * h;
    const x1 = ((b.x + 1) / 2) * w;
    const y1 = ((1 - b.y) / 2) * h;
    Object.assign(this.svg.style, {
      left: `${x0}px`,
      top: `${y0}px`,
      width: `${x1 - x0}px`,
      height: `${y1 - y0}px`,
    });
    this.svgRect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, cw: w, ch: h };
  }

  /** kind：状态行的步骤类别（think / search / git …），或 done / idle。 */
  set(kind: string, how?: CleInkSetOptions): void {
    const form = formOf(kind);
    if (this.ink.set(form, how)) {
      this.state = form;
    }
    if (!this.disposed && !this.opt.manual && (form !== "idle" || this.ink.fx.alpha > 0)) {
      this.loop();
    }
  }

  update(dt: number): void {
    this.clock += dt;
    const ink = this.ink;
    const fx = ink.fx;
    const t = this.clock;
    ink.step(dt);
    this.position.needsUpdate = true;
    this.look.needsUpdate = true;
    this.u.uAlpha.value = fx.alpha;
    const nextOpacity = String(fx.paper);
    if (this.lastSvgOpacity !== nextOpacity) {
      this.lastSvgOpacity = nextOpacity;
      this.svg.style.opacity = nextOpacity;
    }
    this.ringU.uOpacity.value = fx.ringAlpha;
    this.ring.scale.setScalar(fx.ring);
    // 落款播完，引擎自己回到待机
    if (!ink.next && ink.form === "idle") {
      this.state = "idle";
    }
    // 工作中：镜头环绕 + 视差；回到签名：镜头回正（矢量交接需要正视）
    const calm = ink.goal === "idle" || (ink.goal === "done" && (fx.paper > 0 || fx.ringAlpha > 0));
    const ry = calm ? 0 : Math.sin(t * 0.35) * 0.22 + this.pointer.x * 0.5;
    const rx = calm ? 0 : Math.sin(t * 0.27) * 0.07 + this.pointer.y * 0.3;
    const k = Math.min(1, dt * (calm ? 6 : 3));
    this.rig.rotation.y += (ry - this.rig.rotation.y) * k;
    this.rig.rotation.x += (rx - this.rig.rotation.x) * k;
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  loop(): void {
    if (this.raf || this.disposed || this.opt.manual || !this.visible || this.doc.hidden) {
      return;
    }
    let last = performance.now();
    const period = CLE_SPACE_FRAME_INTERVAL * 1000;
    let next = last + period;
    let drawn = false;
    const tick = (now: number) => {
      this.raf = 0;
      if (this.disposed || !this.visible || this.doc.hidden) {
        return;
      }
      if (now + 0.25 >= next) {
        const dt = (now - last) / 1000;
        // Carry the fractional part on 90/144 Hz panels, but never replay
        // missed frames or schedule a burst after a main-thread stall.
        next = now - next >= period ? now + period : next + period;
        last = now;
        const night = this.isNightFn();
        if (this.opt.night == null && night !== this.night) {
          this.applyTheme();
        }
        this.update(Math.min(1 / 20, dt));
        // 静止的签名不必每帧渲染：粒子淡完再补一帧空画面就停，也不再空转 rAF
        const busy = this.ink.fx.alpha > 0 || this.ink.goal !== "idle" || Boolean(this.ink.next);
        if (busy || drawn) {
          this.render();
        }
        drawn = busy;
        if (!busy) {
          return;
        }
      }
      this.raf = this.win.requestAnimationFrame(tick);
    };
    this.raf = this.win.requestAnimationFrame(tick);
  }

  get svgMarkup(): string {
    return this.svg.outerHTML;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.win.cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.sized?.disconnect();
    this.sized = null;
    this.seen?.disconnect();
    this.seen = null;
    this.doc.removeEventListener("visibilitychange", this.wake);
    if (this.onPointerMove) {
      this.host.removeEventListener("pointermove", this.onPointerMove);
    }
    if (this.onPointerLeave) {
      this.host.removeEventListener("pointerleave", this.onPointerLeave);
    }
    this.renderer.dispose();
    try {
      this.renderer.forceContextLoss?.(); // 上下文当场还给显卡，不等垃圾回收
    } catch {
      // Ignore context-loss errors in software/mock WebGL environments.
    }
    this.points.geometry.dispose();
    this.material.dispose();
    this.ring.geometry.dispose();
    this.ring.material.dispose();
    this.renderer.domElement.remove();
    this.svg.remove();
  }
}

/**
 * Safe async factory for CleSpace: loads Three.js via `options.three` or `options.loadThree`,
 * returning `null` if Three.js or WebGL initialization is unavailable.
 */
export async function createCleSpace(
  host: HTMLElement,
  options: CreateCleSpaceOptions = {},
): Promise<CleSpace | null> {
  const { loadThree, three: providedThree, ...spaceOptions } = options;
  let three = providedThree ?? null;
  if (!three && loadThree) {
    try {
      three = (await loadThree()) ?? null;
    } catch {
      return null;
    }
  }
  if (!three) {
    return null;
  }
  try {
    return new CleSpace(host, { ...spaceOptions, three });
  } catch {
    return null;
  }
}

/**
 * Builds a cached space loader for `createCleStageController({ spaceLoader })` from a Three.js loader.
 * Failed loads clear the cache so subsequent attempts can retry.
 */
export function createCleSpaceFactory(
  loadThree?: ThreeLoader,
): (host: HTMLElement, options?: CleSpaceFactoryOptions) => Promise<CleSpace | null> {
  let cached: Promise<ThreeNamespace | null> | null = null;
  const resolveThree = (): Promise<ThreeNamespace | null> => {
    if (!loadThree) {
      return Promise.resolve(null);
    }
    if (!cached) {
      cached = Promise.resolve()
        .then(() => loadThree())
        .then((mod) => {
          if (!mod) {
            cached = null;
            return null;
          }
          return mod;
        })
        .catch(() => {
          cached = null;
          return null;
        });
    }
    return cached;
  };

  return async (host: HTMLElement, options: CleSpaceFactoryOptions = {}) => {
    const three = await resolveThree();
    if (!three) {
      return null;
    }
    try {
      return new CleSpace(host, { ...options, three });
    } catch {
      return null;
    }
  };
}
