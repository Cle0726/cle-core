/**
 * K6-20 buddy-rig: WebGL deformable mesh rig, pixel-based eye/hair/tail analysis,
 * spring physics, pose/blink/breathing/expression state machine, and GPU context
 * lifecycle migrated from `laolao-buddy-rig.js`.
 *
 * Design invariants:
 * - Zero module-load side effects, zero global namespace pollution, zero DOM observers.
 * - Full DI for pixelRatio, rest-mode state, reduced-motion, clock, rAF, and image cache.
 * - `setImage()` swallows image-load rejections safely (L93 fix).
 * - `destroy()` releases rAF, ResizeObserver, event listeners, canvas, and WebGL context.
 */

export const BUDDY_RIG_GRID_X = 36;
export const BUDDY_RIG_GRID_Y = 22;

export const BUDDY_RIG_PAD = Object.freeze({
  l: 0.08,
  r: 0.08,
  t: 0.24,
  b: 0.02,
});

export type BuddyRigMood = "rest" | "typing" | "working" | "happy" | "sleepy";

export type BuddyRigImpulse = "key" | "perk" | "boop" | "hop" | "pulse" | "wake" | "scroll";

export type BuddyRigMoodConfig = {
  readonly breath: readonly [number, number];
  readonly tail: readonly [number, number];
  readonly wobble: number;
  readonly blink: boolean;
  readonly nod?: readonly [number, number];
};

export const BUDDY_RIG_MOODS: Readonly<Record<BuddyRigMood, BuddyRigMoodConfig>> = Object.freeze({
  rest: Object.freeze({
    breath: [0.25, 0.022] as const,
    tail: [1, 6] as const,
    wobble: 1,
    blink: true,
  }),
  typing: Object.freeze({
    breath: [0.3, 0.022] as const,
    tail: [1.5, 6.5] as const,
    wobble: 1.2,
    blink: true,
  }),
  working: Object.freeze({
    breath: [0.32, 0.024] as const,
    tail: [2.4, 8] as const,
    wobble: 1.4,
    blink: true,
    nod: [1.1, 3.2] as const,
  }),
  happy: Object.freeze({
    breath: [0.4, 0.026] as const,
    tail: [6.5, 10] as const,
    wobble: 2,
    blink: false,
  }),
  sleepy: Object.freeze({
    breath: [0.13, 0.04] as const,
    tail: [0.35, 2.5] as const,
    wobble: 0.5,
    blink: false,
  }),
});

export type BuddyRigEyeInfo = {
  readonly box: readonly [number, number, number, number];
  readonly cx: number;
  readonly cy: number;
  readonly lid: readonly [number, number, number];
};

export type BuddyRigAnalysis = {
  readonly width: number;
  readonly height: number;
  readonly eyes: readonly BuddyRigEyeInfo[];
  readonly head: { readonly x: number; readonly y: number };
  readonly weights: Float32Array;
  readonly mask: ImageData;
};

export type BuddyRigPreparedImage = BuddyRigAnalysis & {
  readonly img: TexImageSource;
};

export type BuddyRigPoseState = {
  theta: number;
  vTheta: number;
  hx: number;
  vhx: number;
  hy: number;
  vhy: number;
  sq: number;
  vsq: number;
  lift: number;
  vLift: number;
  hair: number;
  tailPh: number;
  tailKick: number;
  blink: number;
};

export type BuddyRigTarget = {
  theta: number;
  hx: number;
  hy: number;
};

export interface BuddyRigImageCacheOptions {
  readonly document?: Document;
  readonly window?: Window;
  readonly loadImage?: (src: string) => Promise<HTMLImageElement>;
  readonly analyse?: (img: HTMLImageElement) => BuddyRigAnalysis;
  readonly warmDelayMs?: number;
}

export interface BuddyRigImageCache {
  prepare(src: string): Promise<BuddyRigPreparedImage>;
  warm(srcs: readonly string[]): void;
  clear(): void;
  destroy(): void;
}

export interface BuddyRigOptions {
  readonly document?: Document;
  readonly window?: Window;
  readonly getPixelRatio?: (cap: number) => number;
  readonly isResting?: () => boolean;
  readonly isReducedMotion?: () => boolean;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly requestAnimationFrame?: (cb: FrameRequestCallback) => number;
  readonly cancelAnimationFrame?: (id: number) => void;
  readonly prepareImage?: (src: string) => Promise<BuddyRigPreparedImage>;
  readonly getWebGLContext?: (canvas: HTMLCanvasElement) => WebGLRenderingContext | null;
  readonly onReady?: () => void;
  readonly onDead?: () => void;
}

export interface BuddyRigHandle {
  readonly canvas: HTMLCanvasElement;
  onReady?: () => void;
  onDead?: () => void;
  setImage(src: string): Promise<boolean>;
  setMood(mood: BuddyRigMood): void;
  impulse(kind: BuddyRigImpulse, amount?: number): void;
  attend(x: number | null, y?: number | null, ms?: number): void;
  look(x: number | null, y?: number | null): void;
  aim(x: number | null, y?: number | null, gain?: number, near?: boolean): void;
  resize(): void;
  kick(): void;
  pause(on: boolean): void;
  getMood(): BuddyRigMood;
  getPoseState(): Readonly<BuddyRigPoseState>;
  getTarget(): Readonly<BuddyRigTarget>;
  isPaused(): boolean;
  isDead(): boolean;
  isRunning(): boolean;
  destroy(): void;
}

export const BUDDY_RIG_VERTEX_SHADER = `
attribute vec2 aUV; attribute vec3 aW0; attribute vec3 aW1;
uniform vec2 uImg; uniform vec4 uRect; uniform float uMixW;
uniform vec2 uPivot; uniform float uTheta; uniform vec2 uHead; uniform float uBreath;
uniform vec2 uTail; uniform vec2 uHair; uniform float uT; uniform vec2 uSquash; uniform float uLift;
varying vec2 vUV;
void main() {
  vec3 w = mix(aW0, aW1, uMixW);
  vec2 p = aUV * uImg;
  float ground = smoothstep(uImg.y, uImg.y * .84, p.y);
  float body = (uImg.y - p.y) / uImg.y;
  p.y -= uBreath * body * uImg.y * (.55 + .45 * w.x);
  float a = uTheta * w.x * ground;
  vec2 d = p - uPivot;
  p = uPivot + mat2(cos(a), sin(a), -sin(a), cos(a)) * d;
  p += uHead * w.x * ground;
  p += uTail * w.y * ground * vec2(1., .6);
  float ph = aUV.x * 9. + aUV.y * 7.;
  p += vec2(sin(uT * 17. + ph), cos(uT * 15. + ph * 1.3)) * uHair.x * w.z * ground;
  p += vec2(sin(uT * 1.7 + ph), cos(uT * 1.3 + ph)) * uHair.y * w.z * ground;
  p.x = uImg.x * .5 + (p.x - uImg.x * .5) * uSquash.x;
  p.y = uImg.y - (uImg.y - p.y) * uSquash.y - uLift;
  vUV = aUV;
  gl_Position = vec4(uRect.x + p.x / uImg.x * uRect.z, uRect.y - p.y / uImg.y * uRect.w, 0., 1.);
}`;

export const BUDDY_RIG_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D uTex0; uniform sampler2D uTex1; uniform sampler2D uMask0; uniform sampler2D uMask1;
uniform float uMix; uniform float uBlink;
uniform vec4 uEyeA0; uniform vec4 uEyeB0; uniform vec3 uLidA0; uniform vec3 uLidB0;
uniform vec4 uEyeA1; uniform vec4 uEyeB1; uniform vec3 uLidA1; uniform vec3 uLidB1;
varying vec2 vUV;
const vec3 LASH = vec3(.23, .10, .16);
vec4 lid(vec4 c, float m, vec4 box, vec3 skin) {
  if (m < .01 || uBlink < .01 || box.z <= box.x) return c;
  vec2 l = (vUV - box.xy) / (box.zw - box.xy);
  float cx = l.x * 2. - 1.;
  float edge = uBlink * 1.12 - .06 * (1. - cx * cx);
  float shut = uBlink > .82 ? 1. : smoothstep(edge + .05, edge - .03, l.y);
  vec3 col = mix(c.rgb, skin * c.a, shut * m);
  float lineY = uBlink > .82 ? .58 + .2 * (1. - cx * cx) : edge;
  float line = (1. - smoothstep(.045, .1, abs(l.y - lineY))) * smoothstep(1., .72, abs(cx)) * smoothstep(.25, .6, uBlink);
  col = mix(col, LASH * c.a, line * m);
  return vec4(col, c.a);
}
void main() {
  vec4 a = texture2D(uTex0, vUV), b = texture2D(uTex1, vUV);
  vec4 ma = texture2D(uMask0, vUV), mb = texture2D(uMask1, vUV);
  a = lid(lid(a, ma.r, uEyeA0, uLidA0), ma.g, uEyeB0, uLidB0);
  b = lid(lid(b, mb.r, uEyeA1, uLidA1), mb.g, uEyeB1, uLidB1);
  gl_FragColor = mix(a, b, uMix);
}`;

const UNIFORM_NAMES = Object.freeze([
  "uImg",
  "uRect",
  "uMixW",
  "uPivot",
  "uTheta",
  "uHead",
  "uBreath",
  "uTail",
  "uHair",
  "uT",
  "uSquash",
  "uLift",
  "uTex0",
  "uTex1",
  "uMask0",
  "uMask1",
  "uMix",
  "uBlink",
  "uEyeA0",
  "uEyeB0",
  "uLidA0",
  "uLidB0",
  "uEyeA1",
  "uEyeB1",
  "uLidA1",
  "uLidB1",
] as const);

type UniformName = (typeof UNIFORM_NAMES)[number];

type RigGpuItem = {
  readonly data: BuddyRigPreparedImage;
  readonly tex: WebGLTexture | null;
  readonly mask: WebGLTexture | null;
  readonly weightsBuffer: WebGLBuffer | null;
};

type GlancePoint = {
  readonly x: number;
  readonly y: number;
  readonly until: number;
};

type IrisBlob = {
  readonly n: number;
  readonly cx: number;
  readonly cy: number;
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
};

function createMaskImageData(data: Uint8ClampedArray, width: number, height: number): ImageData {
  if (typeof ImageData === "function") {
    const buffer = new Uint8ClampedArray(data);
    return new ImageData(buffer, width, height);
  }
  return { data, width, height, colorSpace: "srgb" } as ImageData;
}

/**
 * Pure pixel-level analyzer: locates blue iris blobs (requiring dark pupils),
 * flood-fills eye masks & eyelid skin colors, and computes per-vertex deformation
 * weights (head, tail, hair) across the 36×22 grid.
 */
export function analyseBuddyImagePixels(
  px: Uint8ClampedArray,
  width: number,
  height: number,
): BuddyRigAnalysis {
  const at = (x: number, y: number): number => (y * width + x) * 4;
  const lum = (i: number): number => 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;
  const isIris = (i: number): boolean =>
    px[i + 3]! > 200 &&
    px[i + 2]! > 140 &&
    px[i + 2]! - px[i]! > 45 &&
    px[i + 1]! > 95 &&
    px[i + 1]! - px[i]! > 15;
  const isDark = (i: number): boolean => px[i + 3]! > 200 && lum(i) < 70;
  const isWhite = (i: number): boolean =>
    px[i + 3]! > 200 && px[i]! > 225 && px[i + 1]! > 225 && px[i + 2]! > 225;
  const isHair = (i: number): boolean => {
    if (px[i + 3]! < 160) {
      return false;
    }
    const r = px[i]!;
    const g = px[i + 1]!;
    const b = px[i + 2]!;
    return r > 170 && g < 120 && b > 90 && r - g > 100;
  };

  // 1. 虹膜：蓝色连通块，里面要有黑瞳孔（屁股上的气球标记没有）
  const seen = new Uint8Array(width * height);
  const blobs: IrisBlob[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const k = y * width + x;
      if (seen[k] || !isIris(k * 4)) {
        continue;
      }
      const stack: number[] = [k];
      seen[k] = 1;
      let n = 0;
      let sx = 0;
      let sy = 0;
      let x0 = x;
      let x1 = x;
      let y0 = y;
      let y1 = y;
      while (stack.length > 0) {
        const q = stack.pop()!;
        const qx = q % width;
        const qy = (q / width) | 0;
        n += 1;
        sx += qx;
        sy += qy;
        if (qx < x0) {
          x0 = qx;
        }
        if (qx > x1) {
          x1 = qx;
        }
        if (qy < y0) {
          y0 = qy;
        }
        if (qy > y1) {
          y1 = qy;
        }
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = qx + dx;
          const ny = qy + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
            continue;
          }
          const nk = ny * width + nx;
          if (!seen[nk] && isIris(nk * 4)) {
            seen[nk] = 1;
            stack.push(nk);
          }
        }
      }
      if (n < 25) {
        continue;
      }
      let dark = 0;
      for (let yy = y0; yy <= y1; yy += 1) {
        for (let xx = x0; xx <= x1; xx += 1) {
          if (isDark(at(xx, yy))) {
            dark += 1;
          }
        }
      }
      if (dark < 4) {
        continue;
      }
      blobs.push({ n, cx: sx / n, cy: sy / n, x0, x1, y0, y1 });
    }
  }
  blobs.sort((a, b) => b.n - a.n);

  // 两只眼：高度接近、大小接近；只找到一只“眼”多半是蓝色发饰，宁可不眨眼
  let eyesBlobs: IrisBlob[] = [];
  for (let i = 0; i < blobs.length && eyesBlobs.length === 0; i += 1) {
    for (let j = i + 1; j < blobs.length; j += 1) {
      const a = blobs[i]!;
      const b = blobs[j]!;
      if (
        Math.abs(a.cy - b.cy) < height * 0.09 &&
        Math.abs(a.cx - b.cx) > width * 0.03 &&
        Math.abs(a.cx - b.cx) < width * 0.22 &&
        Math.min(a.n, b.n) / Math.max(a.n, b.n) > 0.3
      ) {
        eyesBlobs = [a, b];
        break;
      }
    }
  }

  // 2. 每只眼的范围：从虹膜往外长，吃进眼白、瞳孔、眼眶黑线，限定在半径内
  const mask = new Uint8ClampedArray(width * height * 4);
  for (let k = 3; k < mask.length; k += 4) {
    mask[k] = 255;
  }
  const eyes: BuddyRigEyeInfo[] = [];
  const sat = (i: number): number =>
    Math.max(px[i]!, px[i + 1]!, px[i + 2]!) - Math.min(px[i]!, px[i + 1]!, px[i + 2]!);
  const okEyePixel = (i: number): boolean =>
    isIris(i) || isDark(i) || isWhite(i) || (px[i + 3]! > 200 && lum(i) > 215 && sat(i) < 28);

  eyesBlobs.slice(0, 2).forEach((b, idx) => {
    const r = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.5;
    const radius = r * 1.75;
    const inEye = new Uint8Array(width * height);
    const stack: number[] = [];
    for (let y = b.y0; y <= b.y1; y += 1) {
      for (let x = b.x0; x <= b.x1; x += 1) {
        const k = y * width + x;
        if (Math.hypot(x - b.cx, y - b.cy) <= r * 1.05 && px[k * 4 + 3]! > 120) {
          inEye[k] = 1;
          stack.push(k);
        }
      }
    }
    while (stack.length > 0) {
      const q = stack.pop()!;
      const qx = q % width;
      const qy = (q / width) | 0;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = qx + dx;
        const ny = qy + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
          continue;
        }
        const nk = ny * width + nx;
        if (inEye[nk]) {
          continue;
        }
        const dist = Math.hypot((nx - b.cx) * 0.9, ny - b.cy);
        if (
          dist > radius * 1.25 ||
          (dist > radius * 1.1 && !(isDark(nk * 4) && ny < b.cy)) ||
          (dist > radius && !isWhite(nk * 4) && !isDark(nk * 4))
        ) {
          continue;
        }
        if (okEyePixel(nk * 4)) {
          inEye[nk] = 1;
          stack.push(nk);
        }
      }
    }

    let x0 = width;
    let x1 = 0;
    let y0 = height;
    let y1 = 0;
    const reach = radius * 1.25 + 3;
    const sy0 = Math.max(2, Math.floor(b.cy - reach));
    const sy1 = Math.min(height - 3, Math.ceil(b.cy + reach));
    const sx0 = Math.max(2, Math.floor(b.cx - reach / 0.9));
    const sx1 = Math.min(width - 3, Math.ceil(b.cx + reach / 0.9));
    for (let y = sy0; y <= sy1; y += 1) {
      for (let x = sx0; x <= sx1; x += 1) {
        const k = y * width + x;
        let hit = inEye[k] === 1;
        if (!hit) {
          for (let dy = -2; dy <= 2 && !hit; dy += 1) {
            for (let dx = -2; dx <= 2 && !hit; dx += 1) {
              hit = dx * dx + dy * dy <= 5 && inEye[k + dy * width + dx] === 1;
            }
          }
        }
        if (!hit) {
          continue;
        }
        mask[k * 4 + idx] = 255;
        if (x < x0) {
          x0 = x;
        }
        if (x > x1) {
          x1 = x;
        }
        if (y < y0) {
          y0 = y;
        }
        if (y > y1) {
          y1 = y;
        }
      }
    }

    const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
    for (let y = Math.max(0, y0 - 6); y <= Math.min(height - 1, y1 + 4); y += 1) {
      for (let x = Math.max(0, x0 - 5); x <= Math.min(width - 1, x1 + 5); x += 1) {
        const k = y * width + x;
        const i = k * 4;
        if (mask[i + idx] || px[i + 3]! < 240 || lum(i) < 150 || isWhite(i) || isHair(i)) {
          continue;
        }
        const key = ((px[i]! >> 3) << 10) | ((px[i + 1]! >> 3) << 5) | (px[i + 2]! >> 3);
        const entry = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
        entry.n += 1;
        entry.r += px[i]!;
        entry.g += px[i + 1]!;
        entry.b += px[i + 2]!;
        buckets.set(key, entry);
      }
    }
    let best: { n: number; r: number; g: number; b: number } | null = null;
    for (const entry of buckets.values()) {
      if (!best || entry.n > best.n) {
        best = entry;
      }
    }
    const lidColor: readonly [number, number, number] = best
      ? [best.r / best.n / 255, best.g / best.n / 255, best.b / best.n / 255]
      : [0.98, 0.76, 0.87];
    eyes.push({
      box: [x0 / width, y0 / height, (x1 + 1) / width, (y1 + 1) / height],
      cx: b.cx / width,
      cy: b.cy / height,
      lid: lidColor,
    });
  });

  // 3. 每个网格顶点的权重：头（以眼睛为中心）、尾巴（最右边那团）、头发（深粉像素，模糊后）
  const hair = new Float32Array(width * height);
  for (let k = 0; k < width * height; k += 1) {
    hair[k] = isHair(k * 4) ? 1 : 0;
  }
  let right = 0;
  for (let x = width - 1; x >= 0 && !right; x -= 1) {
    for (let y = 0; y < height; y += 1) {
      if (px[at(x, y) + 3]! > 100) {
        right = x;
        break;
      }
    }
  }
  const head =
    eyes.length > 0
      ? {
          x: eyes.reduce((sum, e) => sum + e.cx, 0) / eyes.length,
          y: eyes.reduce((sum, e) => sum + e.cy, 0) / eyes.length,
        }
      : { x: 0.33, y: 0.5 };

  const weights = new Float32Array((BUDDY_RIG_GRID_X + 1) * (BUDDY_RIG_GRID_Y + 1) * 3);
  const rad = 7;
  for (let gy = 0; gy <= BUDDY_RIG_GRID_Y; gy += 1) {
    for (let gx = 0; gx <= BUDDY_RIG_GRID_X; gx += 1) {
      const u = gx / BUDDY_RIG_GRID_X;
      const v = gy / BUDDY_RIG_GRID_Y;
      const o = (gy * (BUDDY_RIG_GRID_X + 1) + gx) * 3;
      const dx = (u - head.x) / 0.26;
      const dy = (v - head.y) / 0.62;
      weights[o] = Math.exp(-(dx * dx + dy * dy) * 1.4);
      const tailStart = Math.max(0.55, right / width - 0.3);
      weights[o + 1] =
        Math.min(1, Math.max(0, (u - tailStart) / (right / width - tailStart + 1e-3))) ** 1.6;
      const sx = Math.round(u * (width - 1));
      const sy = Math.round(v * (height - 1));
      let s = 0;
      let c = 0;
      for (let yy = Math.max(0, sy - rad); yy <= Math.min(height - 1, sy + rad); yy += 2) {
        for (let xx = Math.max(0, sx - rad); xx <= Math.min(width - 1, sx + rad); xx += 2) {
          s += hair[yy * width + xx]!;
          c += 1;
        }
      }
      weights[o + 2] = c > 0 ? s / c : 0;
    }
  }

  return {
    width,
    height,
    eyes,
    head,
    weights,
    mask: createMaskImageData(mask, width, height),
  };
}

export function analyseBuddyImage(
  img: HTMLImageElement,
  doc: Document = document,
): BuddyRigAnalysis {
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  const cv = doc.createElement("canvas");
  cv.width = width;
  cv.height = height;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  if (!cx) {
    throw new Error("2d canvas context unavailable");
  }
  cx.drawImage(img, 0, 0);
  const px = cx.getImageData(0, 0, width, height).data;
  cv.width = 0;
  cv.height = 0;
  return analyseBuddyImagePixels(px, width, height);
}

export function defaultLoadBuddyImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.addEventListener("load", () => resolve(img), { once: true });
    img.addEventListener("error", () => reject(new Error(`Failed to load buddy image: ${src}`)), {
      once: true,
    });
    img.src = src;
  });
}

export function createBuddyRigImageCache(
  options: BuddyRigImageCacheOptions = {},
): BuddyRigImageCache {
  const win = options.window ?? window;
  const doc = options.document ?? win.document;
  const loadImage = options.loadImage ?? defaultLoadBuddyImage;
  const analyse = options.analyse ?? ((img: HTMLImageElement) => analyseBuddyImage(img, doc));
  const warmDelayMs = options.warmDelayMs ?? 350;

  const cache = new Map<string, Promise<BuddyRigPreparedImage>>();
  const warmQueue: string[] = [];
  let warming = false;
  let warmTimer: ReturnType<typeof win.setTimeout> | null = null;
  let destroyed = false;
  let visBound = false;

  const prepare = (src: string): Promise<BuddyRigPreparedImage> => {
    const existing = cache.get(src);
    if (existing) {
      return existing;
    }
    if (cache.size >= 6) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) {
        cache.delete(oldest);
      }
    }
    let promise: Promise<BuddyRigPreparedImage>;
    try {
      promise = loadImage(src).then((img) => ({ img, ...analyse(img) }));
    } catch (error) {
      promise = Promise.reject(error);
    }
    cache.set(src, promise);
    return promise;
  };

  const warmNext = (): void => {
    if (destroyed) {
      warming = false;
      return;
    }
    const src = warmQueue.shift();
    if (!src) {
      warming = false;
      return;
    }
    warming = true;
    warmTimer = win.setTimeout(() => {
      warmTimer = null;
      if (destroyed) {
        warming = false;
        return;
      }
      if (doc.hidden) {
        warmQueue.unshift(src);
        warming = false;
        return;
      }
      void prepare(src)
        .catch(() => {})
        .finally(() => {
          warmNext();
        });
    }, warmDelayMs);
  };

  const onVisibilityChange = (): void => {
    if (!destroyed && !doc.hidden && warmQueue.length > 0 && !warming) {
      warmNext();
    }
  };

  const warm = (srcs: readonly string[]): void => {
    if (destroyed) {
      return;
    }
    const isWindowsWebView =
      doc.documentElement.dataset.pinkiePlatform === "windows" ||
      typeof (win as unknown as { chrome?: { webview?: unknown } }).chrome?.webview !== "undefined";
    if (isWindowsWebView) {
      return;
    }
    if (!visBound) {
      visBound = true;
      doc.addEventListener("visibilitychange", onVisibilityChange);
    }
    for (const src of srcs) {
      if (!cache.has(src) && !warmQueue.includes(src)) {
        warmQueue.push(src);
      }
    }
    if (!warming) {
      warmNext();
    }
  };

  const clear = (): void => {
    cache.clear();
    warmQueue.length = 0;
  };

  const destroy = (): void => {
    destroyed = true;
    warming = false;
    if (warmTimer !== null) {
      win.clearTimeout(warmTimer);
      warmTimer = null;
    }
    if (visBound) {
      visBound = false;
      doc.removeEventListener("visibilitychange", onVisibilityChange);
    }
    clear();
  };

  return { prepare, warm, clear, destroy };
}

function springStep(
  x: number,
  v: number,
  target: number,
  k: number,
  damp: number,
  dt: number,
): [number, number] {
  const a = -k * (x - target) - damp * v;
  const nextV = v + a * dt;
  return [x + nextV * dt, nextV];
}

export class BuddyRig implements BuddyRigHandle {
  public readonly figure: HTMLElement;
  public readonly canvas: HTMLCanvasElement;
  public onReady?: () => void;
  public onDead?: () => void;

  private readonly doc: Document;
  private readonly win: Window;
  private readonly getPixelRatio: (cap: number) => number;
  private readonly isResting: () => boolean;
  private readonly nowFn: () => number;
  private readonly randomFn: () => number;
  private readonly rafFn: (cb: FrameRequestCallback) => number;
  private readonly cancelRafFn: (id: number) => void;
  private readonly setTimeoutFn: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutFn: (id: ReturnType<typeof setTimeout>) => void;
  private readonly prepareImageFn: (src: string) => Promise<BuddyRigPreparedImage>;
  private readonly ownedCache: BuddyRigImageCache | null;

  private gl: WebGLRenderingContext | null;
  private readonly prog: WebGLProgram;
  private readonly loc: Record<UniformName, WebGLUniformLocation | null>;
  private readonly aUV: number;
  private readonly aW0: number;
  private readonly aW1: number;
  private uvBuf: WebGLBuffer | null = null;
  private idxBuf: WebGLBuffer | null = null;
  private count = 0;

  private readonly items = new Map<string, RigGpuItem>();
  private front: RigGpuItem | null = null;
  private back: RigGpuItem | null = null;
  private mixFrom = 0;
  private mood: BuddyRigMood = "rest";
  private t = 0;
  private last = 0;
  private lastDraw = 0;
  private raf = 0;
  private frameTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private frameActive = false;
  private ticket = 0;
  private dead = false;
  private paused = false;
  private shown = false;

  private readonly s: BuddyRigPoseState = {
    theta: 0,
    vTheta: 0,
    hx: 0,
    vhx: 0,
    hy: 0,
    vhy: 0,
    sq: 0,
    vsq: 0,
    lift: 0,
    vLift: 0,
    hair: 0,
    tailPh: 0,
    tailKick: 0,
    blink: 0,
  };
  private readonly target: BuddyRigTarget = { theta: 0, hx: 0, hy: 0 };

  private pointerAt = 0;
  private attention: GlancePoint | null = null;
  private glance: GlancePoint[] | null = null;
  private gazeAt = 0;
  private nextFidget: number;
  private nextBlink: number;
  private blinkAt = 0;
  private doubleBlink = false;
  private forceDouble = false;

  private readonly ro: ResizeObserver | null;
  private readonly onContextLost: (event: Event) => void;
  private readonly onVis: () => void;

  constructor(figure: HTMLElement, options: BuddyRigOptions = {}) {
    this.figure = figure;
    this.win = options.window ?? window;
    this.doc = options.document ?? this.win.document;
    this.getPixelRatio =
      options.getPixelRatio ?? ((cap: number) => Math.min(cap, this.win.devicePixelRatio || 1));
    this.isResting = options.isResting ?? (() => false);
    this.nowFn = options.now ?? (() => performance.now());
    this.randomFn = options.random ?? Math.random;
    this.rafFn = options.requestAnimationFrame ?? ((cb) => this.win.requestAnimationFrame(cb));
    this.cancelRafFn = options.cancelAnimationFrame ?? ((id) => this.win.cancelAnimationFrame(id));
    this.setTimeoutFn = (cb, ms) => (this.win.setTimeout ?? setTimeout)(cb, ms);
    this.clearTimeoutFn = (id) => (this.win.clearTimeout ?? clearTimeout)(id);
    this.onReady = options.onReady;
    this.onDead = options.onDead;

    if (options.prepareImage) {
      this.ownedCache = null;
      this.prepareImageFn = options.prepareImage;
    } else {
      this.ownedCache = createBuddyRigImageCache({ document: this.doc, window: this.win });
      this.prepareImageFn = (src) => this.ownedCache!.prepare(src);
    }

    this.canvas = this.doc.createElement("canvas");
    this.canvas.className = "pinkie-buddy__rig";
    this.canvas.setAttribute("aria-hidden", "true");
    Object.assign(this.canvas.style, {
      left: `${-BUDDY_RIG_PAD.l * 100}%`,
      width: `${(1 + BUDDY_RIG_PAD.l + BUDDY_RIG_PAD.r) * 100}%`,
      top: `${-BUDDY_RIG_PAD.t * 100}%`,
      height: `${(1 + BUDDY_RIG_PAD.t + BUDDY_RIG_PAD.b) * 100}%`,
    });

    const gl = options.getWebGLContext
      ? options.getWebGLContext(this.canvas)
      : this.canvas.getContext("webgl", {
          premultipliedAlpha: true,
          alpha: true,
          antialias: true,
          powerPreference: "low-power",
        });
    if (!gl) {
      this.ownedCache?.destroy();
      throw new Error("no webgl");
    }
    this.gl = gl;
    this.prog = this.createProgram(BUDDY_RIG_VERTEX_SHADER, BUDDY_RIG_FRAGMENT_SHADER);
    const locations = {} as Record<UniformName, WebGLUniformLocation | null>;
    for (const name of UNIFORM_NAMES) {
      locations[name] = gl.getUniformLocation(this.prog, name);
    }
    this.loc = locations;
    this.aUV = gl.getAttribLocation(this.prog, "aUV");
    this.aW0 = gl.getAttribLocation(this.prog, "aW0");
    this.aW1 = gl.getAttribLocation(this.prog, "aW1");
    this.buildGrid();

    const startNow = this.nowFn();
    this.nextFidget = startNow + 9000 + this.randomFn() * 8000;
    this.nextBlink = startNow + 1800;

    this.onContextLost = (event: Event) => {
      event.preventDefault();
      this.dead = true;
      this.stopScheduled();
      this.onDead?.();
    };
    this.canvas.addEventListener("webglcontextlost", this.onContextLost);

    figure.append(this.canvas);
    this.resize();
    if (typeof ResizeObserver === "function") {
      this.ro = new ResizeObserver(() => {
        this.resize();
      });
      this.ro.observe(figure);
    } else {
      this.ro = null;
    }

    this.onVis = () => {
      if (!this.doc.hidden && !this.isResting()) {
        this.kick();
      } else {
        this.stopScheduled();
      }
    };
    this.doc.addEventListener("visibilitychange", this.onVis);
    this.win.addEventListener("pinkie:rest-change", this.onVis);
  }

  private createProgram(vs: string, fs: string): WebGLProgram {
    const gl = this.gl!;
    const compile = (type: number, src: string): WebGLShader => {
      const shader = gl.createShader(type);
      if (!shader) {
        throw new Error("failed to create shader");
      }
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader) || "shader compile error");
      }
      return shader;
    };
    const program = gl.createProgram();
    if (!program) {
      throw new Error("failed to create program");
    }
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || "program link error");
    }
    return program;
  }

  private buildGrid(): void {
    const gl = this.gl!;
    const uv: number[] = [];
    const idx: number[] = [];
    for (let y = 0; y <= BUDDY_RIG_GRID_Y; y += 1) {
      for (let x = 0; x <= BUDDY_RIG_GRID_X; x += 1) {
        uv.push(x / BUDDY_RIG_GRID_X, y / BUDDY_RIG_GRID_Y);
      }
    }
    for (let y = 0; y < BUDDY_RIG_GRID_Y; y += 1) {
      for (let x = 0; x < BUDDY_RIG_GRID_X; x += 1) {
        const i = y * (BUDDY_RIG_GRID_X + 1) + x;
        idx.push(
          i,
          i + 1,
          i + BUDDY_RIG_GRID_X + 1,
          i + 1,
          i + BUDDY_RIG_GRID_X + 2,
          i + BUDDY_RIG_GRID_X + 1,
        );
      }
    }
    this.uvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW);
    this.idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    this.count = idx.length;
  }

  private createTexture(source: TexImageSource): WebGLTexture | null {
    const gl = this.gl!;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  public async setImage(src: string): Promise<boolean> {
    this.ticket += 1;
    const ticket = this.ticket;
    // 图没加载出来：留着当前这张，不在控制台冒未处理的 reject（L93 fix）
    let data: BuddyRigPreparedImage;
    try {
      data = await this.prepareImageFn(src);
    } catch {
      return false;
    }
    if (!data || ticket !== this.ticket || this.dead || !this.gl) {
      return false;
    }
    let item = this.items.get(src);
    if (!item) {
      const gl = this.gl;
      const weightsBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, weightsBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, data.weights, gl.STATIC_DRAW);
      item = {
        data,
        tex: this.createTexture(data.img),
        mask: this.createTexture(data.mask),
        weightsBuffer,
      };
      this.items.set(src, item);
    }
    if (this.front === item) {
      // The latest selection returned to the displayed image. Do not let a
      // prior crossfade finish and overwrite that newer choice.
      if (this.back) {
        this.back = null;
        this.kick();
      }
      return true;
    }
    if (!this.front) {
      this.front = item;
    } else {
      this.back = item;
      this.mixFrom = this.nowFn();
    }
    this.kick();
    return true;
  }

  public setMood(mood: BuddyRigMood): void {
    if (!Object.hasOwn(BUDDY_RIG_MOODS, mood)) {
      return;
    }
    this.mood = mood;
    if (mood === "sleepy") {
      this.target.theta = 0;
      this.target.hx = 0;
      this.target.hy = 0;
    }
    this.kick();
  }

  public impulse(kind: BuddyRigImpulse, amount = 0): void {
    const s = this.s;
    switch (kind) {
      case "key": {
        s.vhy += 55;
        s.hair = Math.min(3.5, s.hair + 0.9);
        break;
      }
      case "perk": {
        s.vhy -= 90;
        s.vsq += 1.4;
        s.hair = Math.min(4, s.hair + 2);
        break;
      }
      case "boop": {
        s.vsq -= 3;
        s.hair = Math.min(5, s.hair + 4);
        s.vTheta += (this.randomFn() < 0.5 ? -1 : 1) * 1.6;
        break;
      }
      case "hop": {
        if (s.lift < 0.5) {
          s.vLift = 220;
          s.vsq += 2.2;
          s.hair = Math.min(5, s.hair + 3);
        }
        break;
      }
      case "pulse": {
        s.vhy += 30;
        s.hair = Math.min(2.5, s.hair + 0.5);
        break;
      }
      case "wake": {
        s.vhy -= 110;
        s.vsq += 1.8;
        s.hair = Math.min(5, s.hair + 3.5);
        s.vTheta += (this.randomFn() < 0.5 ? -1 : 1) * 1.2;
        s.tailKick = 1;
        break;
      }
      case "scroll": {
        const a = Math.max(-1, Math.min(1, amount / 160));
        s.vhy += a * 38;
        s.vTheta += a * 0.35;
        s.hair = Math.min(4, s.hair + Math.abs(a) * 1.4);
        break;
      }
    }
    this.kick();
  }

  public fidget(now: number): void {
    const s = this.s;
    const kinds = ["tail", "shake", "glance", "blink", "hop"] as const;
    const kind = kinds[Math.floor(this.randomFn() * kinds.length)] ?? "tail";
    switch (kind) {
      case "tail": {
        s.tailKick = 1;
        break;
      }
      case "shake": {
        s.hair = Math.min(5, s.hair + 3.5);
        s.vTheta += (this.randomFn() < 0.5 ? -1 : 1) * 1.3;
        break;
      }
      case "glance": {
        const r = this.figure.getBoundingClientRect();
        const side = this.randomFn() < 0.5 ? -1 : 1;
        this.glance = [
          { x: r.left + r.width * 0.3 + side * 380, y: r.top - 120, until: now + 750 },
          { x: r.left + r.width * 0.3 - side * 300, y: r.top - 60, until: now + 1500 },
        ];
        break;
      }
      case "blink": {
        this.nextBlink = now;
        this.forceDouble = true;
        break;
      }
      case "hop": {
        if (s.lift < 0.5) {
          s.vLift = 130;
          s.hair = Math.min(4, s.hair + 1.5);
        }
        break;
      }
    }
  }

  public attend(x: number | null, y: number | null = null, ms = 0): void {
    this.attention =
      x === null || y === null ? null : { x, y, until: ms ? this.nowFn() + ms : Infinity };
    this.kick();
  }

  public look(x: number | null, y: number | null = null): void {
    if (x === null || y === null || !this.front) {
      this.pointerAt = 0;
      return;
    }
    const r = this.figure.getBoundingClientRect();
    const headX = r.left + r.width * this.front.data.head.x;
    const headY = r.top + r.height * this.front.data.head.y;
    if (Math.hypot(x - headX, y - headY) > 420) {
      return;
    }
    this.pointerAt = this.nowFn();
    this.aim(x, y);
  }

  public aim(x: number | null, y: number | null = null, gain = 1, near = true): void {
    if (x === null || y === null || !this.front) {
      this.target.theta = 0;
      this.target.hx = 0;
      this.target.hy = 0;
      this.kick();
      return;
    }
    const r = this.figure.getBoundingClientRect();
    const hx = r.left + r.width * this.front.data.head.x;
    const hy = r.top + r.height * this.front.data.head.y;
    const dx = x - hx;
    const dy = y - hy;
    const dist = Math.hypot(dx, dy);
    const k = !near ? 1 : dist > 420 ? 0 : 1 - (dist / 420) * 0.5;
    const nx = Math.max(-1, Math.min(1, dx / 260));
    const ny = Math.max(-1, Math.min(1, dy / 260));
    this.target.theta = nx * 0.13 * k * gain;
    this.target.hx = nx * 5 * k * gain;
    this.target.hy = ny * 3 * k * gain;
    this.kick();
  }

  public resize(): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = this.getPixelRatio(2);
    const w = Math.max(1, Math.round(r.width * dpr));
    const h = Math.max(1, Math.round(r.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.kick();
    }
  }

  private stopScheduled(): void {
    if (this.raf) {
      this.cancelRafFn(this.raf);
      this.raf = 0;
    }
    if (this.frameTimer) {
      this.clearTimeoutFn(this.frameTimer);
      this.frameTimer = 0;
    }
  }

  private canAnimate(): boolean {
    return (
      !this.dead &&
      !this.paused &&
      !this.doc.hidden &&
      !this.isResting() &&
      Boolean(this.front) &&
      Boolean(this.gl)
    );
  }

  public kick(): void {
    if (this.frameActive || this.dead || this.paused || this.doc.hidden || this.isResting()) {
      return;
    }
    const hadTimer = this.frameTimer !== 0;
    if (this.frameTimer) {
      this.clearTimeoutFn(this.frameTimer);
      this.frameTimer = 0;
    }
    if (!this.raf) {
      if (!hadTimer) {
        this.last = 0;
      }
      this.raf = this.rafFn((timestamp) => {
        this.frame(timestamp);
      });
    }
  }

  public pause(on: boolean): void {
    this.paused = Boolean(on);
    if (this.paused) {
      this.stopScheduled();
      return;
    }
    this.kick();
  }

  public frame(now: number): void {
    this.raf = 0;
    if (!this.canAnimate()) {
      return;
    }
    // aim(), impulse() and onReady can call kick() while this frame is drawing.
    // Only the outer frame schedules its successor via setTimeout -> single rAF
    // so high-refresh displays (e.g. 239 Hz) never spin empty rAF callbacks.
    this.frameActive = true;
    let active = false;
    try {
      active = this.drawFrame(now);
    } finally {
      this.frameActive = false;
    }
    if (!this.raf && !this.frameTimer && this.canAnimate()) {
      const interval = active ? 1000 / 60 : 50;
      const wait = Math.max(1, Math.round(interval - Math.max(0, this.nowFn() - now)));
      this.frameTimer = this.setTimeoutFn(() => {
        this.frameTimer = 0;
        if (!this.raf && this.canAnimate()) {
          this.raf = this.rafFn((timestamp) => {
            this.frame(timestamp);
          });
        }
      }, wait);
    }
  }

  private drawFrame(now: number): boolean {
    if (!this.front) {
      return false;
    }

    const dt = this.last ? Math.min(0.05, Math.max(0, (now - this.last) / 1000)) : 1 / 60;
    this.last = now;
    this.t += dt;
    const s = this.s;
    const m = BUDDY_RIG_MOODS[this.mood];
    const lively =
      Math.abs(s.vTheta) +
        Math.abs(s.vhy) +
        Math.abs(s.vhx) +
        Math.abs(s.vsq) * 20 +
        Math.abs(s.vLift) +
        s.hair * 10 +
        s.tailKick * 10 >
        0.6 ||
      Boolean(this.back) ||
      s.lift > 0.01 ||
      s.blink > 0;

    const idleLook = now - this.pointerAt > 2200;
    if (idleLook && this.mood !== "sleepy" && now - this.gazeAt > 150) {
      this.gazeAt = now;
      while (this.glance && this.glance.length > 0 && this.glance[0]!.until < now) {
        this.glance.shift();
      }
      if (this.glance && this.glance.length === 0) {
        this.glance = null;
      }
      if (this.attention && this.attention.until < now) {
        this.attention = null;
      }
      const gazeTarget = this.glance?.[0] ?? this.attention;
      if (gazeTarget) {
        this.aim(gazeTarget.x, gazeTarget.y, this.glance ? 0.9 : 0.7, false);
      } else {
        this.target.theta = 0;
        this.target.hx = 0;
        this.target.hy = 0;
      }
    }

    if (now >= this.nextFidget) {
      this.nextFidget = now + 12_000 + this.randomFn() * 18_000;
      if ((this.mood === "rest" || this.mood === "typing") && idleLook && s.lift < 0.5) {
        this.fidget(now);
      }
    }

    s.tailKick *= Math.exp(-2.2 * dt);
    const nodY = m.nod ? Math.sin(this.t * Math.PI * 2 * m.nod[0]) * m.nod[1] : 0;
    [s.theta, s.vTheta] = springStep(s.theta, s.vTheta, this.target.theta, 70, 9, dt);
    [s.hx, s.vhx] = springStep(s.hx, s.vhx, this.target.hx, 70, 10, dt);
    [s.hy, s.vhy] = springStep(s.hy, s.vhy, this.target.hy + nodY, 160, 13, dt);
    [s.sq, s.vsq] = springStep(s.sq, s.vsq, 0, 220, 12, dt);

    if (s.lift > 0 || s.vLift > 0) {
      s.vLift -= 900 * dt;
      s.lift += s.vLift * dt;
      if (s.lift <= 0) {
        s.lift = 0;
        if (s.vLift < -60) {
          s.vsq -= Math.min(2.6, -s.vLift / 90);
          s.hair = Math.min(5, s.hair + 2.5);
        }
        s.vLift = 0;
      }
    }
    s.hair *= Math.exp(-3.2 * dt);
    s.tailPh += dt * (m.tail[0] + s.tailKick * 9);

    // 眨眼：闭 70ms，停 40ms，睁 110ms；偶尔连眨两下
    const canBlink = this.front.data.eyes.length > 1 && m.blink && !this.back;
    if (canBlink && now >= this.nextBlink && !this.blinkAt) {
      this.blinkAt = now;
      this.doubleBlink = this.forceDouble || this.randomFn() < 0.18;
      this.forceDouble = false;
    }
    if (this.blinkAt) {
      const elapsed = now - this.blinkAt;
      if (elapsed < 70) {
        s.blink = elapsed / 70;
      } else if (elapsed < 110) {
        s.blink = 1;
      } else if (elapsed < 220) {
        s.blink = 1 - (elapsed - 110) / 110;
      } else {
        s.blink = 0;
      }
      if (elapsed >= 220) {
        this.blinkAt = 0;
        if (this.doubleBlink) {
          this.doubleBlink = false;
          this.nextBlink = now + 120;
        } else {
          this.nextBlink = now + 2400 + this.randomFn() * 3800;
        }
      }
    } else {
      s.blink = 0;
    }
    if (!canBlink) {
      s.blink = 0;
    }

    // 换表情淡入淡出（260ms）
    let mix = 0;
    if (this.back) {
      mix = Math.min(1, Math.max(0, (now - this.mixFrom) / 260));
      if (mix >= 1) {
        this.front = this.back;
        this.back = null;
        mix = 0;
      }
    }

    this.draw(mix, m);
    this.lastDraw = now;
    return lively || mix > 0 || this.mood === "working" || this.mood === "happy";
  }

  private draw(mix: number, m: BuddyRigMoodConfig): void {
    const gl = this.gl;
    const front = this.front;
    if (!gl || !front) {
      return;
    }
    const loc = this.loc;
    const s = this.s;
    const back = this.back ?? front;
    const { width, height } = front.data;

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.prog);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
    gl.enableVertexAttribArray(this.aUV);
    gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, front.weightsBuffer);
    gl.enableVertexAttribArray(this.aW0);
    gl.vertexAttribPointer(this.aW0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, back.weightsBuffer);
    gl.enableVertexAttribArray(this.aW1);
    gl.vertexAttribPointer(this.aW1, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);

    const tw = 1 + BUDDY_RIG_PAD.l + BUDDY_RIG_PAD.r;
    const th = 1 + BUDDY_RIG_PAD.t + BUDDY_RIG_PAD.b;
    gl.uniform2f(loc.uImg, width, height);
    gl.uniform4f(
      loc.uRect,
      -1 + (2 * BUDDY_RIG_PAD.l) / tw,
      1 - (2 * BUDDY_RIG_PAD.t) / th,
      2 / tw,
      2 / th,
    );
    gl.uniform1f(loc.uMixW, mix);

    const head = front.data.head;
    gl.uniform2f(loc.uPivot, head.x * width, Math.min(0.92, head.y + 0.34) * height);
    gl.uniform1f(loc.uTheta, s.theta);
    gl.uniform2f(loc.uHead, s.hx, s.hy);
    gl.uniform1f(
      loc.uBreath,
      (Math.sin(this.t * Math.PI * 2 * m.breath[0]) * 0.5 + 0.5) * m.breath[1],
    );
    const tail = m.tail[1] + s.tailKick * 7;
    gl.uniform2f(loc.uTail, Math.sin(s.tailPh) * tail, Math.cos(s.tailPh * 0.9) * tail * 0.5);
    gl.uniform2f(loc.uHair, s.hair, m.wobble);
    gl.uniform1f(loc.uT, this.t);
    gl.uniform2f(loc.uSquash, 1 - s.sq * 0.5, 1 + s.sq);
    gl.uniform1f(loc.uLift, s.lift);

    const bindTex = (
      unit: number,
      tex: WebGLTexture | null,
      uniform: WebGLUniformLocation | null,
    ) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(uniform, unit);
    };
    bindTex(0, front.tex, loc.uTex0);
    bindTex(1, back.tex, loc.uTex1);
    bindTex(2, front.mask, loc.uMask0);
    bindTex(3, back.mask, loc.uMask1);
    gl.uniform1f(loc.uMix, mix);
    gl.uniform1f(loc.uBlink, s.blink);

    const fallbackEye = { box: [0, 0, 0, 0] as const, lid: [1, 1, 1] as const };
    const putEyes = (
      item: RigGpuItem,
      a: WebGLUniformLocation | null,
      b: WebGLUniformLocation | null,
      la: WebGLUniformLocation | null,
      lb: WebGLUniformLocation | null,
    ) => {
      const e0 = item.data.eyes[0] ?? fallbackEye;
      const e1 = item.data.eyes[1] ?? fallbackEye;
      gl.uniform4fv(a, e0.box);
      gl.uniform4fv(b, e1.box);
      gl.uniform3fv(la, e0.lid);
      gl.uniform3fv(lb, e1.lid);
    };
    putEyes(front, loc.uEyeA0, loc.uEyeB0, loc.uLidA0, loc.uLidB0);
    putEyes(back, loc.uEyeA1, loc.uEyeB1, loc.uLidA1, loc.uLidB1);

    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0);
    if (!this.shown) {
      this.shown = true;
      this.onReady?.();
    }
  }

  public getMood(): BuddyRigMood {
    return this.mood;
  }

  public getPoseState(): Readonly<BuddyRigPoseState> {
    return { ...this.s };
  }

  public getTarget(): Readonly<BuddyRigTarget> {
    return { ...this.target };
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public isDead(): boolean {
    return this.dead;
  }

  public isRunning(): boolean {
    return this.raf !== 0 || this.frameTimer !== 0;
  }

  public destroy(): void {
    this.stopScheduled();
    this.dead = true;
    this.ro?.disconnect();
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.doc.removeEventListener("visibilitychange", this.onVis);
    this.win.removeEventListener("pinkie:rest-change", this.onVis);
    try {
      this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      // Ignore context-loss extension errors on synthetic/detached contexts.
    }
    this.gl = null;
    this.items.clear();
    this.front = null;
    this.back = null;
    this.ownedCache?.destroy();
    this.canvas.remove();
  }
}

export function attachBuddyRig(
  figure: HTMLElement,
  options: BuddyRigOptions = {},
): BuddyRig | null {
  const win = options.window ?? window;
  const reduced =
    options.isReducedMotion ??
    (() => Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches));
  if (reduced()) {
    return null;
  }
  try {
    return new BuddyRig(figure, options);
  } catch {
    return null;
  }
}
