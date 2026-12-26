/* 冷启动开屏动效：碧琪「准备冲刺」。
   开场：画面从朦胧暖光里对焦，镜头轻推。
   等待：每 1.5 秒一个小循环——扭屁股、后蹄扬土、假胡子抖两下；彩纸和气球在文字上面飘。
   离场：进度走满，碧琪朝镜头猛冲，冲到镜头前的一刻从她脸上炸开圆洞，露出 App。
   画面是两层：补好的背景板 + 抠出来的碧琪（素材由 scripts/mode-transition-assets 生成），
   WebGL 合成；粒子画在 2D 画布上；进度条在原来的胶囊上加高光、发光前端、字变白和完成动效。
   就绪判断和兜底交给调用方；这里只管画面。所有 document/window/canvas/motion 依赖都通过
   SplashFxEnv 注入，模块本身不读写任何外部单例，加载时不执行任何副作用。不支持 WebGL、
   偏好减少动态效果，或环境标记关闭时，`isSplashFxSupported`/`mountSplashFx` 返回 false/null，
   由调用方走静态开屏兜底。 */

// ---------- 类型：资源 ----------

export interface SplashFxAssetSet<T> {
  image: T;
  mask: T;
  plate: T;
  plateSoft: T;
  charSoft: T;
}

export type SplashFxAssetUrls = SplashFxAssetSet<string>;
export type SplashFxGlImages = SplashFxAssetSet<HTMLImageElement>;

// ---------- 类型：注入的运行环境（document/window/canvas/motion） ----------

export interface SplashFxWindowEnv {
  readonly devicePixelRatio: number;
  requestAnimationFrame(callback: (time: number) => void): number;
  cancelAnimationFrame(handle: number): void;
  addEventListener(type: "resize", listener: () => void): void;
  removeEventListener(type: "resize", listener: () => void): void;
  setTimeout(callback: () => void, delayMs: number): number;
  clearTimeout(handle: number): void;
  now(): number;
  getComputedStyle(element: Element, pseudoElement?: string | null): CSSStyleDeclaration;
}

export interface SplashFxDocumentEnv {
  readonly hidden: boolean;
  createElement<K extends keyof HTMLElementTagNameMap>(tagName: K): HTMLElementTagNameMap[K];
  createImageElement(): HTMLImageElement;
}

export interface SplashFxCanvasEnv {
  getWebGLContext(canvas: HTMLCanvasElement): WebGLRenderingContext | null;
  getContext2D(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null;
  isWebglAvailable(): boolean;
}

export interface SplashFxMotionEnv {
  prefersReducedMotion(): boolean;
  isDisabledByPreference(): boolean;
}

export interface SplashFxEnv {
  readonly window: SplashFxWindowEnv;
  readonly document: SplashFxDocumentEnv;
  readonly canvas: SplashFxCanvasEnv;
  readonly motion: SplashFxMotionEnv;
  /** 注入的素材地址解析函数；缺省时原样返回传入路径。 */
  readonly resolveAsset?: (path: string) => string;
}

// ---------- 时间线常量（毫秒） ----------

export const SPLASH_FX_TIMINGS = {
  FINISH: 380, // 就绪后进度走满
  EXIT_DELAY: 260, // 走满后停一下再冲
  CHARGE: 420, // 冲向镜头
  IMPACT: 330, // 冲到镜头前、冲破开屏的那一刻
  HOLE: 560, // 圆洞扩散
  OPENING: 1250, // 开场结束（已对焦、推镜完成）
  CYCLE: 1500, // 等待中的小循环
  IDLE_FROM: 900,
  LOAD_TIMEOUT: 2500,
} as const;

// 图片坐标（x 左到右、y 上到下，0–1）
export const ANCHOR: readonly [number, number] = [0.6, 0.92]; // 前蹄着地点：蓄力、扭动都绕这里
export const FACE: readonly [number, number] = [0.56, 0.6]; // 冲向镜头时的中心
export const MUST: readonly [number, number, number, number] = [0.566, 0.69, 0.062, 0.034]; // 假胡子中心和半宽高
export const DUST: readonly [number, number] = [0.83, 0.8]; // 后蹄扬尘
export const HAIR: readonly (readonly [number, number, number, number])[] = [
  [0.38, 0.24, 0.66, 0.56],
  [0.63, 0.2, 0.95, 0.6],
  [0.4, 0.5, 0.48, 0.7],
];

// ---------- 数学辅助 ----------

export function clamp(x: number, a = 0, b = 1): number {
  return Math.min(b, Math.max(a, x));
}

export function easeOutCubic(x: number): number {
  return 1 - (1 - x) ** 3;
}

export function easeInQuad(x: number): number {
  return x * x;
}

export function easeInCubic(x: number): number {
  return x * x * x;
}

export function smooth(x: number): number {
  return x * x * (3 - 2 * x);
}

export function lerp(a: number, b: number, x: number): number {
  return a + (b - a) * x;
}

// ---------- 素材地址 ----------

export function getSplashFxAssetUrls(resolveAsset?: (path: string) => string): SplashFxAssetUrls {
  const asset = (path: string): string => (resolveAsset ? resolveAsset(path) : path);
  return {
    // 和首帧 CSS 用的是同一个地址，共用已经下载好的图。
    image: "/laolao-splash.png",
    mask: asset("/laolao-splash-mask.png"),
    plate: asset("/laolao-splash-plate.webp"),
    plateSoft: asset("/laolao-splash-plate-soft.png"),
    charSoft: asset("/laolao-splash-char-soft.png"),
  };
}

// ---------- WebGL ----------

export const SPLASH_FX_VERTEX_SHADER =
  "attribute vec2 p; varying vec2 vUv; void main(){ vUv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }";

export const SPLASH_FX_FRAGMENT_SHADER = `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uImage, uPlate, uMask, uPlateSoft, uCharSoft;
  uniform vec2 uRes, uImg, uPan, uAnchor, uFace, uHopT, uHopS;
  uniform vec4 uMust, uHair[3];
  uniform vec3 uHole;
  uniform float uTime, uZoom, uCharge, uRot, uMustA, uMustS, uBlurBg, uBlurChar, uHaze, uWobble, uPx;
  vec2 cover(vec2 s) {
    float sa = uRes.x / uRes.y, ia = uImg.x / uImg.y;
    if (sa > ia) s.y = (s.y - .5) * (ia / sa) + .5; else s.x = (s.x - .5) * (sa / ia) + .5;
    return s;
  }
  float box(vec2 p, vec4 b) {
    vec2 q = vec2(p.x, 1. - p.y);
    return smoothstep(b.x - .03, b.x + .01, q.x) * (1. - smoothstep(b.z - .01, b.z + .03, q.x))
         * smoothstep(b.y - .03, b.y + .01, q.y) * (1. - smoothstep(b.w - .01, b.w + .03, q.y));
  }
  mat2 rot(float a) { return mat2(cos(a), -sin(a), sin(a), cos(a)); }
  void main() {
    float asp = uImg.x / uImg.y;
    vec2 p0 = cover(vUv);
    // 远处墙面几乎不动，地板越近动得越多，碧琪比地板还靠前。
    float depth = mix(.35, 1., 1. - smoothstep(.05, .55, p0.y));
    float zb = mix(1., uZoom, depth);
    vec2 pb = .5 + (p0 - .5) / zb + uPan * depth;
    float zc = 1. + (uZoom - 1.) * 1.22;
    vec2 pc0 = .5 + (p0 - .5) / zc + uPan * 1.22;
    // 冲向镜头：绕脸放大
    vec2 q = (pc0 - uFace) / uCharge;
    vec2 pcA = uFace + q;
    // 蓄力：绕前蹄缩放、扭动（按图片比例转，避免变形）
    q = pcA - uAnchor - uHopT;
    q.x *= asp; q = rot(uRot) * q; q.x /= asp;
    vec2 pc = uAnchor + q / uHopS;
    // 假胡子：只在胡子那一小块扭一扭、弹一弹
    vec2 md = (pc - uMust.xy) / uMust.zw;
    float mw = 1. - smoothstep(.55, 1.25, length(md));
    vec2 mq = pc - uMust.xy; mq.x *= asp;
    mq = rot(uMustA * mw) * mq; mq.y /= mix(1., uMustS, mw); mq.x /= asp;
    pc = uMust.xy + mq;

    // 鬃毛和尾巴的外圈轻轻飘动
    vec4 m = texture2D(uMask, pc);
    float hair = max(max(box(pc, uHair[0]), box(pc, uHair[1])), box(pc, uHair[2]));
    float band = clamp(m.r - m.g, 0., 1.) * hair * uWobble;
    vec2 wave = vec2(sin(pc.y * 46. + uTime * 2.3) + .5 * sin(pc.y * 91. - uTime * 3.1), cos(pc.x * 39. + uTime * 1.9)) * .0021 * band;
    vec2 pcd = pc + wave;
    float inside = step(0., pcd.x) * step(pcd.x, 1.) * step(0., pcd.y) * step(pcd.y, 1.);
    float a = smoothstep(.32, .68, texture2D(uMask, pcd).r) * inside;

    // 背景：挖空区用补好的背景板，其余直接用原图；清晰和柔焦之间过渡。
    float hole = texture2D(uMask, pb).b;
    vec3 sharpBg = mix(texture2D(uImage, pb).rgb, texture2D(uPlate, pb).rgb, hole);
    vec3 bg = mix(sharpBg, texture2D(uPlateSoft, pb).rgb, uBlurBg);
    vec4 sharp = vec4(texture2D(uImage, pcd).rgb * a, a);
    vec4 softC = texture2D(uCharSoft, pc) * inside;
    vec4 ch = mix(sharp, softC, uBlurChar);
    vec3 col = bg * (1. - ch.a) + ch.rgb;
    col = mix(col, vec3(1., .968, .98), uHaze * .42);

    // 冲破开屏：从碧琪脸的位置炸开圆洞，露出 App；洞口一圈亮边。
    float alpha = 1.;
    if (uHole.z > 0.) {
      vec2 dv = gl_FragCoord.xy - uHole.xy;
      float dist = length(dv), ang = atan(dv.y, dv.x);
      float edge = uHole.z * (1. + .05 * sin(ang * 7. + uTime * 6.) + .03 * sin(ang * 13. - uTime * 4.));
      float aa = 1.5 * uPx;
      alpha = smoothstep(edge - aa, edge + aa, dist);
      float rim = (1. - smoothstep(edge, edge + 26. * uPx, dist)) * alpha;
      col = mix(col, vec3(1., .86, .93), rim * .8);
    }
    gl_FragColor = vec4(col * alpha, alpha);
  }`;

export const SPLASH_FX_UNIFORM_NAMES = [
  "uRes",
  "uImg",
  "uPan",
  "uAnchor",
  "uFace",
  "uHopT",
  "uHopS",
  "uMust",
  "uHair",
  "uHole",
  "uTime",
  "uZoom",
  "uCharge",
  "uRot",
  "uMustA",
  "uMustS",
  "uBlurBg",
  "uBlurChar",
  "uHaze",
  "uWobble",
  "uPx",
] as const;

export interface SplashFxGlUniforms {
  uRes: WebGLUniformLocation | null;
  uImg: WebGLUniformLocation | null;
  uPan: WebGLUniformLocation | null;
  uAnchor: WebGLUniformLocation | null;
  uFace: WebGLUniformLocation | null;
  uHopT: WebGLUniformLocation | null;
  uHopS: WebGLUniformLocation | null;
  uMust: WebGLUniformLocation | null;
  uHair: WebGLUniformLocation | null;
  uHole: WebGLUniformLocation | null;
  uTime: WebGLUniformLocation | null;
  uZoom: WebGLUniformLocation | null;
  uCharge: WebGLUniformLocation | null;
  uRot: WebGLUniformLocation | null;
  uMustA: WebGLUniformLocation | null;
  uMustS: WebGLUniformLocation | null;
  uBlurBg: WebGLUniformLocation | null;
  uBlurChar: WebGLUniformLocation | null;
  uHaze: WebGLUniformLocation | null;
  uWobble: WebGLUniformLocation | null;
  uPx: WebGLUniformLocation | null;
}

export interface SplashFxGl {
  gl: WebGLRenderingContext;
  uniforms: SplashFxGlUniforms;
}

export function createSplashFxGl(
  env: SplashFxEnv,
  canvas: HTMLCanvasElement,
  images: SplashFxGlImages,
): SplashFxGl | null {
  const gl = env.canvas.getWebGLContext(canvas);
  if (!gl) {
    return null;
  }
  const compileShader = (type: number, source: string): WebGLShader => {
    const shader = gl.createShader(type);
    if (!shader) {
      throw new Error("shader");
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) || "shader");
    }
    return shader;
  };
  const program = gl.createProgram();
  if (!program) {
    throw new Error("program");
  }
  gl.attachShader(program, compileShader(gl.VERTEX_SHADER, SPLASH_FX_VERTEX_SHADER));
  gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, SPLASH_FX_FRAGMENT_SHADER));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || "link");
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const positionLoc = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(positionLoc);
  gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  const uniforms = Object.fromEntries(
    SPLASH_FX_UNIFORM_NAMES.map((name) => [name, gl.getUniformLocation(program, name)]),
  ) as unknown as SplashFxGlUniforms;
  const textureBindings: Array<[string, HTMLImageElement, boolean]> = [
    ["uImage", images.image, false],
    ["uPlate", images.plate, false],
    ["uMask", images.mask, false],
    ["uPlateSoft", images.plateSoft, false],
    ["uCharSoft", images.charSoft, true],
  ];
  textureBindings.forEach(([name, source, premultiply], unit) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
  });
  gl.uniform2f(uniforms.uImg, images.image.naturalWidth, images.image.naturalHeight);
  gl.uniform2f(uniforms.uAnchor, ANCHOR[0], 1 - ANCHOR[1]);
  gl.uniform2f(uniforms.uFace, FACE[0], 1 - FACE[1]);
  gl.uniform4f(uniforms.uMust, MUST[0], 1 - MUST[1], MUST[2], MUST[3]);
  gl.uniform4fv(uniforms.uHair, new Float32Array(HAIR.flat()));
  return { gl, uniforms };
}

// ---------- 粒子：按时间计算位置，同一时间永远画出同一帧 ----------

export interface SplashFxRainParticle {
  at: number;
  x: number;
  vy: number;
  sway: number;
  phase: number;
  freq: number;
  size: number;
  spin: number;
  rot: number;
  color: string;
}

export interface SplashFxBalloonParticle {
  at: number;
  x: number;
  size: number;
  vy: number;
  sway: number;
  phase: number;
  color: string;
}

export interface SplashFxDustParticle {
  ang: number;
  speed: number;
  size: number;
  lift: number;
}

export interface SplashFxPebbleParticle {
  ang: number;
  speed: number;
  size: number;
}

export interface SplashFxCannonParticle {
  ang: number;
  speed: number;
  size: number;
  spin: number;
  rot: number;
  color: string;
  life: number;
  ride: number;
}

export interface SplashFxStreakParticle {
  ang: number;
  r0: number;
  len: number;
  w: number;
}

export interface SplashFxDoneParticle {
  ang: number;
  speed: number;
  size: number;
  spin: number;
  rot: number;
  color: string;
  life: number;
}

export interface SplashFxParticles {
  rain: SplashFxRainParticle[];
  balloons: SplashFxBalloonParticle[];
  dust: SplashFxDustParticle[];
  pebbles: SplashFxPebbleParticle[];
  cannon: SplashFxCannonParticle[];
  streaks: SplashFxStreakParticle[];
  done: SplashFxDoneParticle[];
}

export function createSeededRng(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

export const SPLASH_FX_COLORS = [
  "#f06aa6",
  "#ffd166",
  "#8ecdf0",
  "#c9a7f5",
  "#ff9fc6",
  "#ffffff",
] as const;

export function createSplashFxParticles(): SplashFxParticles {
  const random = createSeededRng(11);
  const pick = <T>(list: readonly T[]): T => list[(random() * list.length) | 0];
  return {
    rain: Array.from({ length: 70 }, (_, i) => ({
      at: 200 + i * 95,
      x: random(),
      vy: 0.045 + random() * 0.05,
      sway: 14 + random() * 26,
      phase: random() * 6,
      freq: 0.0015 + random() * 0.0015,
      size: 5 + random() * 5,
      spin: (random() - 0.5) * 0.01,
      rot: random() * 6,
      color: pick(SPLASH_FX_COLORS),
    })),
    balloons: Array.from({ length: 4 }, (_, i) => ({
      at: 500 + i * 1500,
      x: 0.06 + i * 0.09 + random() * 0.04,
      size: 22 + random() * 12,
      vy: 0.05 + random() * 0.02,
      sway: 10 + random() * 12,
      phase: random() * 6,
      color: ["#f37cb0", "#ffd166", "#8ecdf0", "#c9a7f5"][i],
    })),
    dust: Array.from({ length: 14 }, () => ({
      ang: -Math.PI * (0.02 + random() * 0.4),
      speed: 0.06 + random() * 0.1,
      size: 12 + random() * 16,
      lift: random(),
    })),
    pebbles: Array.from({ length: 7 }, () => ({
      ang: -Math.PI * (0.1 + random() * 0.4),
      speed: 0.14 + random() * 0.12,
      size: 2 + random() * 2,
    })),
    cannon: Array.from({ length: 110 }, () => ({
      ang: random() * Math.PI * 2,
      speed: 0.08 + random() * 0.3,
      size: 8 + random() * 10,
      spin: (random() - 0.5) * 0.04,
      rot: random() * 6,
      color: pick(SPLASH_FX_COLORS),
      life: 520 + random() * 420,
      ride: 0.82 + random() * 0.2,
    })),
    streaks: Array.from({ length: 22 }, () => ({
      ang: random() * Math.PI * 2,
      r0: 0.25 + random() * 0.3,
      len: 40 + random() * 90,
      w: 1.5 + random() * 2.5,
    })),
    done: Array.from({ length: 24 }, () => ({
      ang: -Math.PI * (0.1 + random() * 0.8),
      speed: 0.18 + random() * 0.3,
      size: 4 + random() * 4,
      spin: (random() - 0.5) * 0.03,
      rot: random() * 6,
      color: pick(SPLASH_FX_COLORS),
      life: 650 + random() * 400,
    })),
  };
}

export function drawBalloon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  color: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = "rgba(160,90,130,.55)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, s * 1.15);
  ctx.bezierCurveTo(-s * 0.3, s * 1.6, s * 0.3, s * 2.1, 0, s * 2.75);
  ctx.stroke();
  const gradient = ctx.createRadialGradient(-s * 0.35, -s * 0.4, s * 0.1, 0, 0, s * 1.15);
  gradient.addColorStop(0, "#ffffff");
  gradient.addColorStop(0.25, color);
  gradient.addColorStop(1, color);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.ellipse(0, 0, s * 0.86, s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-s * 0.12, s * 0.98);
  ctx.lineTo(s * 0.12, s * 0.98);
  ctx.lineTo(0, s * 1.15);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawConfetti(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  rot: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(1, Math.cos(rot * 2.3));
  ctx.fillStyle = color;
  ctx.fillRect(-size / 2, -size * 0.3, size, size * 0.6);
  ctx.restore();
}

export function drawSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rr: number,
  rot: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = color;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4;
    const k = i % 2 ? rr * 0.35 : rr;
    ctx.lineTo(Math.cos(a) * k, Math.sin(a) * k);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawPuff(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rr: number,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, rr);
  gradient.addColorStop(0, "rgba(255,246,236,.95)");
  gradient.addColorStop(0.6, "rgba(250,226,214,.55)");
  gradient.addColorStop(1, "rgba(245,210,200,0)");
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, rr, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---------- 支持性判断 + 默认浏览器环境 ----------

export function isSplashFxSupported(env: SplashFxEnv): boolean {
  return (
    !env.motion.prefersReducedMotion() &&
    !env.motion.isDisabledByPreference() &&
    env.canvas.isWebglAvailable()
  );
}

// Boot creates a fresh environment for supported() and play(). Probe the GPU only
// once per document; motion and the user's FX preference must remain live.
const webglSupportByDocument = new WeakMap<Document, boolean>();

/**
 * 用真实的 window/document 拼出一份 SplashFxEnv。只负责拼装，调用它本身没有副作用；
 * 真正读写 DOM/存储是在返回的 env 的各个方法被调用时才发生。
 */
export function createBrowserSplashFxEnv(win: Window, doc: Document): SplashFxEnv {
  return {
    window: {
      get devicePixelRatio() {
        return win.devicePixelRatio || 1;
      },
      requestAnimationFrame: (callback) => win.requestAnimationFrame(callback),
      cancelAnimationFrame: (handle) => win.cancelAnimationFrame(handle),
      addEventListener: (type, listener) => win.addEventListener(type, listener),
      removeEventListener: (type, listener) => win.removeEventListener(type, listener),
      setTimeout: (callback, delayMs) => win.setTimeout(callback, delayMs),
      clearTimeout: (handle) => win.clearTimeout(handle),
      now: () => win.performance.now(),
      getComputedStyle: (element, pseudoElement) =>
        win.getComputedStyle(element, pseudoElement ?? null),
    },
    document: {
      get hidden() {
        return doc.hidden;
      },
      createElement: (tagName) => doc.createElement(tagName),
      createImageElement: () => new Image(),
    },
    canvas: {
      getWebGLContext: (canvas) =>
        canvas.getContext("webgl", {
          premultipliedAlpha: true,
          alpha: true,
          antialias: false,
          powerPreference: "high-performance",
        }) as WebGLRenderingContext | null,
      getContext2D: (canvas) => canvas.getContext("2d"),
      isWebglAvailable: () => {
        const cached = webglSupportByDocument.get(doc);
        if (cached !== undefined) {
          return cached;
        }
        let supported: boolean;
        try {
          const probe = doc.createElement("canvas");
          const gl = probe.getContext("webgl");
          supported = Boolean(gl);
          gl?.getExtension("WEBGL_lose_context")?.loseContext();
        } catch {
          supported = false;
        }
        webglSupportByDocument.set(doc, supported);
        return supported;
      },
    },
    motion: {
      prefersReducedMotion: () =>
        Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches),
      isDisabledByPreference: () => {
        try {
          return win.localStorage?.getItem?.("laolao:splash-fx") === "off";
        } catch {
          return false;
        }
      },
    },
  };
}

// ---------- 素材加载辅助 ----------

function loadImage(env: SplashFxEnv, src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = env.document.createImageElement();
    image.decoding = "async";
    image.addEventListener("load", () => {
      if (image.decode) {
        image.decode().then(
          () => resolve(image),
          () => resolve(image),
        );
      } else {
        resolve(image);
      }
    });
    image.addEventListener("error", () => reject(new Error(`load ${src}`)));
    image.src = src;
  });
}

function withTimeout<T>(env: SplashFxEnv, promise: Promise<T>, ms: number): Promise<T> {
  let timer = 0;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = env.window.setTimeout(() => reject(new Error("timeout")), ms);
    }),
  ]).finally(() => env.window.clearTimeout(timer));
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  env: SplashFxEnv,
  tag: K,
  className: string,
  attrs: Record<string, string> = {},
): HTMLElementTagNameMap[K] {
  const node = env.document.createElement(tag);
  node.className = className;
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, value);
  }
  return node;
}

// ---------- 一次开屏：mount / dispose 生命周期 ----------

interface SplashFxViewState {
  w: number;
  h: number;
  glScale: number;
  fxScale: number;
  left: number;
  top: number;
}

interface SplashFxFrameState {
  zoom: number;
  panX: number;
  blurChar: number;
  blurBg: number;
  haze: number;
  sy: number;
  sx: number;
  rot: number;
  mustA: number;
  mustS: number;
  c: number;
  idle: number;
  charge: number;
  chargeScale: number;
  ty: number;
  holeK: number;
}

export interface SplashFxMountOptions {
  /** 开屏宿主：#laolao-splash。 */
  host: HTMLElement;
  /** 冲破开屏的那一刻（App 开始入场）。 */
  onImpact?: () => void;
}

export interface SplashFxHandle {
  /** 素材加载与首帧就绪；加载失败会 reject（调用方据此回退到静态开屏）。 */
  readonly ready: Promise<void>;
  readonly active: boolean;
  /** 页面就绪：进度走满、碧琪冲出去、冲破开屏。返回的 Promise 在画面播完后结束。 */
  finish(): Promise<void>;
  /** 立即中止并还原 DOM，不触发 onImpact。 */
  dispose(): void;
}

export function mountSplashFx(
  env: SplashFxEnv,
  options: SplashFxMountOptions,
): SplashFxHandle | null {
  const { host, onImpact } = options;
  if (!host || !isSplashFxSupported(env)) {
    return null;
  }
  const shell = host.querySelector<HTMLElement>(".laolao-splash__progress-shell");
  const fill = host.querySelector<HTMLElement>(".laolao-splash__progress-fill");
  const message = host.querySelector<HTMLElement>(".laolao-splash__message");
  if (!shell || !fill || !message) {
    return null;
  }

  // 首帧的 CSS 画面自己会对焦（延迟 700ms、900ms 对清）。动效要等素材加载完才接手，
  // 这时 CSS 可能已经对焦到一半：从 CSS 当前的进度接着播，不能再从全糊重来（否则会「对焦两次」）。
  // 直接读 CSS 首帧此刻的模糊半径（屏幕上真实的样子），0 = 全糊、1 = 已对清。
  const cssFocus = (): number => {
    try {
      const filter = env.window.getComputedStyle(host, "::after").filter || "";
      const match = /blur\(([\d.]+)px\)/.exec(filter);
      if (match) {
        return clamp(1 - Number.parseFloat(match[1]) / 18);
      }
      return filter === "none" || !filter ? 1 : 0;
    } catch {
      return 0;
    }
  };
  // smooth(u) 的反函数（二分），用来把「已经对清了多少」换算成动效开场里的时间点
  const unsmooth = (y: number): number => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 20; i += 1) {
      const mid = (lo + hi) / 2;
      if (smooth(mid) < y) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return (lo + hi) / 2;
  };
  let offset = 0;

  const glCanvas = createEl(env, "canvas", "laolao-splash__gl", { "aria-hidden": "true" });
  const fxCanvas = createEl(env, "canvas", "laolao-splash__particles", { "aria-hidden": "true" });
  const gloss = createEl(env, "span", "laolao-splash__gloss", { "aria-hidden": "true" });
  const tip = createEl(env, "span", "laolao-splash__tip", { "aria-hidden": "true" });
  tip.append(createEl(env, "i", "laolao-splash__star"), createEl(env, "i", "laolao-splash__star"));
  const lit = createEl(env, "span", "laolao-splash__message laolao-splash__message--lit", {
    "aria-hidden": "true",
  });
  const flash = createEl(env, "span", "laolao-splash__flash", { "aria-hidden": "true" });
  const added: HTMLElement[] = [glCanvas, fxCanvas, gloss, tip, lit, flash];

  const parts = createSplashFxParticles();
  const view: SplashFxViewState = { w: 1, h: 1, glScale: 1, fxScale: 1, left: 0, top: 0 };
  let gl: WebGLRenderingContext | null = null;
  let uniforms: SplashFxGlUniforms | null = null;
  let fx: CanvasRenderingContext2D | null = null;
  let images: SplashFxGlImages | null = null;
  let raf = 0;
  let startAt = 0;
  let readyAt = Infinity;
  let exitAt = Infinity;
  let finishP = 0;
  let shownP = 0;
  let lastText: string | null = null;
  let active = false;
  let destroyed = false;
  let impacted = false;
  let leaving = false;
  let doneMarked = false;
  let fallbackTimer = 0;
  let resolveFinished: () => void = () => {};
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });

  const resize = (): void => {
    const rect = host.getBoundingClientRect();
    view.w = Math.max(1, rect.width);
    view.h = Math.max(1, rect.height);
    view.left = rect.left;
    view.top = rect.top;
    const dpr = env.window.devicePixelRatio || 1;
    // 素材只有 1672 像素宽，画布再大也不会更清楚；封顶省 GPU。
    view.glScale = Math.min(dpr, Math.max(1, 2000 / view.w), 2);
    view.fxScale = Math.min(dpr, 2);
    glCanvas.width = Math.round(view.w * view.glScale);
    glCanvas.height = Math.round(view.h * view.glScale);
    fxCanvas.width = Math.round(view.w * view.fxScale);
    fxCanvas.height = Math.round(view.h * view.fxScale);
    gl?.viewport(0, 0, glCanvas.width, glCanvas.height);
  };

  const progressTarget = (): number => {
    const value = Number(shell.getAttribute("aria-valuenow"));
    return Number.isFinite(value) ? clamp(value / 100) : shownP;
  };

  const state = (t: number): SplashFxFrameState => {
    const charge = clamp((t - exitAt) / SPLASH_FX_TIMINGS.CHARGE);
    // 开场：镜头从 1.06 推到 1，之后极慢地继续推近；冲刺时整个场景再往前冲一点。
    const zoom =
      lerp(1.06, 1, easeOutCubic(clamp(t / 1600))) +
      0.022 * smooth(clamp((t - 1600) / 7000)) +
      0.07 * easeInQuad(charge);
    const panX = lerp(0.018, 0, easeOutCubic(clamp(t / 1600))) + 0.004 * Math.sin(t / 2100);
    // 对焦：碧琪先清楚，背景晚一点；冲刺时背景失焦。
    const blurChar = Math.max(1 - smooth(clamp((t - 150) / 600)), 0.55 * easeInQuad(charge));
    const blurBg = Math.max(1 - smooth(clamp((t - 300) / 850)), 0.9 * easeOutCubic(charge));
    const haze = Math.max(1 - easeOutCubic(clamp(t / 900)), 0.25 * Math.sin(Math.PI * charge));
    // 等待中的小动作
    const idle = clamp((t - SPLASH_FX_TIMINGS.IDLE_FROM) / 300);
    const c = Math.max(0, t - SPLASH_FX_TIMINGS.IDLE_FROM) % SPLASH_FX_TIMINGS.CYCLE;
    const breath =
      0.5 -
      0.5 * Math.cos(((t - SPLASH_FX_TIMINGS.IDLE_FROM) / SPLASH_FX_TIMINGS.CYCLE) * Math.PI * 2);
    let sy = 1 - 0.014 * breath * idle;
    let sx = 1 + 0.007 * breath * idle;
    let rot = 0;
    // 扭屁股：420ms 里来回三下，越扭越小
    if (c < 420 && t < exitAt) {
      const u = c / 420;
      rot = 0.022 * Math.sin(u * Math.PI * 6) * (1 - u) * idle;
    }
    // 抖胡子：900–1220ms 快速抖两下
    let mustA = 0;
    let mustS = 1;
    if (c > 900 && c < 1220) {
      const u = (c - 900) / 320;
      mustA = 0.2 * Math.sin(u * Math.PI * 4) * (1 - u) * idle;
      mustS = 1 + 0.12 * Math.sin(u * Math.PI * 2) * (1 - u) * idle;
    }
    // 就绪后先压低蓄力，再冲
    if (t >= readyAt) {
      const windUp = smooth(clamp((t - readyAt) / SPLASH_FX_TIMINGS.FINISH)) * (1 - charge);
      sy *= 1 - 0.035 * windUp;
      sx *= 1 + 0.02 * windUp;
    }
    return {
      zoom,
      panX,
      blurChar,
      blurBg,
      haze,
      sy,
      sx,
      rot,
      mustA,
      mustS,
      c,
      idle,
      charge,
      chargeScale: 1 + 0.95 * easeInCubic(charge),
      ty: 0.03 * easeInQuad(charge),
      holeK: clamp((t - exitAt - SPLASH_FX_TIMINGS.IMPACT) / SPLASH_FX_TIMINGS.HOLE),
    };
  };

  // 图片上一点在开屏上的位置（角色层，含蓄力和冲刺）
  const toScreen = (ix: number, iy: number, s: SplashFxFrameState): { x: number; y: number } => {
    const ia = images!.image.naturalWidth / images!.image.naturalHeight;
    const qx0 = (ix - ANCHOR[0]) * s.sx * ia;
    const qy0 = (1 - iy - (1 - ANCHOR[1])) * s.sy;
    const cr = Math.cos(s.rot);
    const sr = Math.sin(s.rot);
    const qx = cr * qx0 - sr * qy0;
    const qy = sr * qx0 + cr * qy0;
    let u = ANCHOR[0] + qx / ia;
    let v = 1 - ANCHOR[1] + qy + s.ty;
    u = FACE[0] + (u - FACE[0]) * s.chargeScale;
    v = 1 - FACE[1] + (v - (1 - FACE[1])) * s.chargeScale;
    const zc = 1 + (s.zoom - 1) * 1.22;
    let x = 0.5 + (u - 0.5 - s.panX * 1.22) * zc;
    let y = 0.5 + (v - 0.5) * zc;
    const sa = view.w / view.h;
    if (sa > ia) {
      y = (y - 0.5) / (ia / sa) + 0.5;
    } else {
      x = (x - 0.5) / (sa / ia) + 0.5;
    }
    return { x: x * view.w, y: (1 - y) * view.h };
  };
  const farFrom = (p: { x: number; y: number }): number =>
    Math.max(
      Math.hypot(p.x, p.y),
      Math.hypot(view.w - p.x, p.y),
      Math.hypot(p.x, view.h - p.y),
      Math.hypot(view.w - p.x, view.h - p.y),
    );
  // 圆洞：先快后慢地推开，能看到洞口往外冲。
  const holeRadius = (k: number, far: number): number =>
    k > 0 ? 6 + (easeOutCubic(k) * 0.72 + k * 0.28) * far * 1.12 : 0;

  const render = (t: number): void => {
    const s = state(t);
    const d = view.glScale;
    gl!.uniform2f(uniforms!.uRes, glCanvas.width, glCanvas.height);
    gl!.uniform1f(uniforms!.uPx, d);
    gl!.uniform1f(uniforms!.uTime, t / 1000);
    gl!.uniform1f(uniforms!.uZoom, s.zoom);
    gl!.uniform2f(uniforms!.uPan, s.panX, 0);
    gl!.uniform2f(uniforms!.uHopT, 0, s.ty);
    gl!.uniform2f(uniforms!.uHopS, s.sx, s.sy);
    gl!.uniform1f(uniforms!.uRot, s.rot);
    gl!.uniform1f(uniforms!.uCharge, s.chargeScale);
    gl!.uniform1f(uniforms!.uMustA, s.mustA);
    gl!.uniform1f(uniforms!.uMustS, s.mustS);
    gl!.uniform1f(uniforms!.uBlurBg, s.blurBg);
    gl!.uniform1f(uniforms!.uBlurChar, s.blurChar);
    gl!.uniform1f(uniforms!.uHaze, s.haze);
    gl!.uniform1f(uniforms!.uWobble, clamp(t / 700));
    const face = toScreen(FACE[0], FACE[1] - 0.02, s);
    const rim = holeRadius(s.holeK, farFrom(face));
    gl!.uniform3f(uniforms!.uHole, face.x * d, (view.h - face.y) * d, rim * d);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);

    const ctx = fx!;
    ctx.setTransform(view.fxScale, 0, 0, view.fxScale, 0, 0);
    ctx.clearRect(0, 0, view.w, view.h);
    ctx.globalAlpha = 1 - clamp((t - exitAt - SPLASH_FX_TIMINGS.IMPACT - 200) / 300);
    // 彩纸慢慢落、气球慢慢升（画在文字上面）
    for (const p of parts.rain) {
      const dt = t - p.at;
      if (dt < 0) {
        continue;
      }
      const y = -20 + p.vy * dt;
      if (y > view.h + 20) {
        continue;
      }
      drawConfetti(
        ctx,
        p.x * view.w + Math.sin(p.phase + dt * p.freq) * p.sway,
        y,
        p.size,
        p.rot + p.spin * dt,
        p.color,
        0.85,
      );
    }
    for (const b of parts.balloons) {
      const dt = t - b.at;
      if (dt < 0) {
        continue;
      }
      const y = view.h + 60 - b.vy * dt;
      if (y < -120) {
        continue;
      }
      ctx.save();
      ctx.globalAlpha *= 0.9;
      drawBalloon(ctx, b.x * view.w + Math.sin(b.phase + dt / 800) * b.sway, y, b.size, b.color);
      ctx.restore();
    }
    if (s.idle > 0 && t < exitAt) {
      // 扭屁股时后蹄扬土
      if (s.c < 700) {
        const k = s.c / 700;
        const hoof = toScreen(DUST[0], DUST[1], s);
        const e = s.c;
        for (const p of parts.dust) {
          drawPuff(
            ctx,
            hoof.x + Math.cos(p.ang) * p.speed * e * 1.4,
            hoof.y + Math.sin(p.ang) * p.speed * e * 0.7 - p.lift * 14 * k,
            p.size * (0.7 + 1.1 * k),
            (1 - k) * 0.95,
          );
        }
        for (const p of parts.pebbles) {
          const x = hoof.x + Math.cos(p.ang) * p.speed * e;
          const y = hoof.y + Math.sin(p.ang) * p.speed * e + 0.0009 * e * e;
          ctx.save();
          ctx.globalAlpha *= 1 - k;
          ctx.fillStyle = "#d9a5b8";
          ctx.beginPath();
          ctx.arc(x, y, p.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      // 抖胡子时旁边冒两颗小星
      if (s.c > 880 && s.c < 1300) {
        const k = (s.c - 880) / 420;
        const a = toScreen(MUST[0] + 0.07, MUST[1] - 0.03, s);
        const b = toScreen(MUST[0] - 0.075, MUST[1] - 0.02, s);
        drawSparkle(
          ctx,
          a.x + 10 * k,
          a.y - 14 * k,
          7 * Math.sin(Math.PI * k),
          k * 3,
          "#fff4b8",
          1,
        );
        drawSparkle(
          ctx,
          b.x - 8 * k,
          b.y - 10 * k,
          5 * Math.sin(Math.PI * k),
          -k * 3,
          "#ffffff",
          1,
        );
      }
    }
    // 冲向镜头：从脸周围往外射的速度线
    if (t >= exitAt && s.charge < 1) {
      const k = s.charge;
      const f = toScreen(FACE[0], FACE[1], s);
      const bigR = Math.hypot(view.w, view.h);
      for (const p of parts.streaks) {
        const r0 = (p.r0 + k * 0.5) * bigR * 0.5;
        const r1 = r0 + p.len * (1 + k * 3);
        ctx.save();
        ctx.globalAlpha *= 0.75 * Math.sin(Math.PI * k);
        ctx.strokeStyle = "#fffaf2";
        ctx.lineWidth = p.w;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(f.x + Math.cos(p.ang) * r0, f.y + Math.sin(p.ang) * r0);
        ctx.lineTo(f.x + Math.cos(p.ang) * r1, f.y + Math.sin(p.ang) * r1);
        ctx.stroke();
        ctx.restore();
      }
    }
    // 冲破的一瞬间：彩纸骑在洞口边缘往外喷
    const burst = t - exitAt - SPLASH_FX_TIMINGS.IMPACT;
    if (burst > 0) {
      ctx.globalAlpha = 1;
      for (const p of parts.cannon) {
        if (burst > p.life) {
          continue;
        }
        const dd = rim * p.ride + p.speed * burst;
        drawConfetti(
          ctx,
          face.x + Math.cos(p.ang) * dd,
          face.y + Math.sin(p.ang) * dd + 0.0004 * burst * burst,
          p.size,
          p.rot + p.spin * burst,
          p.color,
          1 - clamp((burst - p.life * 0.6) / (p.life * 0.4)),
        );
      }
    }
    // 进度条走满：末端撒一把
    const doneAt = t - (readyAt + SPLASH_FX_TIMINGS.FINISH);
    if (doneAt > 0 && doneAt < 1100) {
      ctx.globalAlpha = 1;
      const barRect = shell.getBoundingClientRect();
      const x0 = barRect.right - view.left - 14;
      const y0 = barRect.top - view.top + barRect.height / 2;
      for (const p of parts.done) {
        if (doneAt > p.life) {
          continue;
        }
        drawConfetti(
          ctx,
          x0 + Math.cos(p.ang) * p.speed * doneAt,
          y0 + Math.sin(p.ang) * p.speed * doneAt + 0.0006 * doneAt * doneAt,
          p.size,
          p.rot + p.spin * doneAt,
          p.color,
          1 - clamp((doneAt - p.life * 0.6) / (p.life * 0.4)),
        );
      }
    }
  };

  // 进度条：填充按宽度走（最短一个圆头），白字层跟着裁切；台词换了就弹一下。
  const syncBar = (t: number): void => {
    shownP =
      t < readyAt
        ? progressTarget()
        : lerp(finishP, 1, easeOutCubic(clamp((t - readyAt) / SPLASH_FX_TIMINGS.FINISH)));
    const w = shell.clientWidth;
    const h = shell.clientHeight;
    const filled = h + (w - h) * shownP;
    fill.style.width = `${filled.toFixed(1)}px`;
    lit.style.clipPath = `inset(0 ${(w - filled).toFixed(1)}px 0 0)`;
    tip.style.translate = `${filled.toFixed(1)}px 0`;
    shell.style.setProperty("--laolao-splash-progress", shownP.toFixed(3));
    const text = message.textContent;
    if (text !== lastText) {
      lastText = text;
      lit.textContent = text;
      for (const node of [message, lit]) {
        node.classList.remove("is-swapping");
        void node.offsetWidth;
        node.classList.add("is-swapping");
      }
    }
    if (!doneMarked && t >= readyAt + SPLASH_FX_TIMINGS.FINISH * 0.6) {
      doneMarked = true;
      shell.classList.add("is-done");
    }
  };

  const restoreDom = (): void => {
    for (const node of added) {
      node.remove();
    }
    host.classList.remove("laolao-splash--fx", "is-fx-leaving");
    shell.classList.remove("is-done");
    fill.style.removeProperty("width");
    shell.style.removeProperty("--laolao-splash-progress");
    message.classList.remove("is-swapping");
  };

  const cleanup = ({ restore = false }: { restore?: boolean } = {}): void => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    active = false;
    env.window.cancelAnimationFrame(raf);
    env.window.clearTimeout(fallbackTimer);
    env.window.removeEventListener("resize", resize);
    const retiredGl = gl;
    gl = null;
    uniforms = null;
    fx = null;
    images = null;
    // 退回静态开屏时由调用方自己触发 App 入场；正常播完或兜底结束才在这里补上。
    if (restore) {
      restoreDom();
    } else {
      // A hidden splash cannot present a final frame. Detach both canvas
      // nodes before releasing the caller, without a synchronous GL clear.
      // Visible completion keeps the last rendered frame until host removal.
      if (env.document.hidden) {
        glCanvas.remove();
        fxCanvas.remove();
      }
      if (!impacted) {
        impacted = true;
        try {
          onImpact?.();
        } catch {
          // 外部回调出错不应中断清理流程。
        }
      }
    }
    resolveFinished();
    if (retiredGl) {
      // A driver can synchronously drain outstanding GPU work even when
      // requesting the extension. Finish/abort and their awaiting caller
      // must observe logical cleanup first. A separate one-shot task (not
      // a microtask, which could run before an await on a settled promise)
      // retires only the captured context and never resumes the animation.
      env.window.setTimeout(() => {
        try {
          retiredGl.getExtension("WEBGL_lose_context")?.loseContext();
        } catch {
          // 丢失上下文失败也无妨，画布即将被移除。
        }
      }, 0);
    }
  };

  const tick = (now: number): void => {
    if (destroyed) {
      return;
    }
    const t = now - startAt + offset;
    syncBar(t);
    render(t);
    if (!leaving && t >= exitAt) {
      leaving = true;
      host.classList.add("is-fx-leaving");
    }
    if (!impacted && t >= exitAt + SPLASH_FX_TIMINGS.IMPACT) {
      impacted = true;
      try {
        onImpact?.();
      } catch {
        // 外部回调出错不应中断动画循环。
      }
    }
    if (t >= exitAt + SPLASH_FX_TIMINGS.IMPACT + SPLASH_FX_TIMINGS.HOLE + 120) {
      cleanup();
      return;
    }
    raf = env.window.requestAnimationFrame(tick);
  };

  const readyResult: Promise<void> = (async () => {
    const urls = getSplashFxAssetUrls(env.resolveAsset);
    const entries = await withTimeout(
      env,
      Promise.all(
        (Object.entries(urls) as Array<[keyof SplashFxAssetUrls, string]>).map(
          async ([key, url]) => [key, await loadImage(env, url)] as const,
        ),
      ),
      SPLASH_FX_TIMINGS.LOAD_TIMEOUT,
    );
    if (destroyed) {
      throw new Error("aborted");
    }
    images = Object.fromEntries(entries) as unknown as SplashFxGlImages;
    host.prepend(glCanvas);
    host.append(fxCanvas);
    fill.append(gloss);
    shell.append(tip, lit, flash);
    resize();
    const created = createSplashFxGl(env, glCanvas, images);
    if (!created) {
      throw new Error("webgl");
    }
    gl = created.gl;
    uniforms = created.uniforms;
    fx = env.canvas.getContext2D(fxCanvas);
    env.window.addEventListener("resize", resize);
    // 对上 CSS 的对焦进度：CSS 走完 = 动效开场也走完；走到一半就从动效开场的对应位置接着走。
    // 背景的对焦（blurBg）和 CSS 首帧对齐：blurBg = 1 - smooth((t - 300) / 850)
    const focus = cssFocus();
    offset =
      focus >= 0.995 ? SPLASH_FX_TIMINGS.OPENING : focus > 0 ? 300 + 850 * unsmooth(focus) : 0;
    startAt = env.window.now();
    syncBar(offset);
    render(offset);
    // 第一帧画好后再隐藏 CSS 首帧，交接时不会闪。
    host.classList.add("laolao-splash--fx");
    active = true;
    raf = env.window.requestAnimationFrame(tick);
  })();
  readyResult.catch(() => cleanup({ restore: true }));

  return {
    ready: readyResult,
    get active() {
      return active && !destroyed;
    },
    finish(): Promise<void> {
      if (!active || destroyed) {
        return finished;
      }
      if (readyAt === Infinity) {
        const t = env.window.now() - startAt + offset;
        finishP = shownP;
        readyAt = t;
        exitAt = readyAt + SPLASH_FX_TIMINGS.FINISH + SPLASH_FX_TIMINGS.EXIT_DELAY;
        // 窗口被隐藏时动画时钟会停，不能让开屏一直挡着。
        if (env.document.hidden) {
          cleanup();
        } else {
          fallbackTimer = env.window.setTimeout(
            () => cleanup(),
            SPLASH_FX_TIMINGS.FINISH +
              SPLASH_FX_TIMINGS.EXIT_DELAY +
              SPLASH_FX_TIMINGS.IMPACT +
              SPLASH_FX_TIMINGS.HOLE +
              1500,
          );
        }
      }
      return finished;
    },
    dispose(): void {
      cleanup({ restore: true });
    },
  };
}
