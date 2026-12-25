// Control UI module for the mode-switch transition's shared WebGL stage,
// migrated from the legacy laolao-mode-transition-fx.js injection: the
// two-layer (background plate + character) parallax shader with its five
// reveal shapes, stage creation, per-mode texture staging, and per-play
// binding. Pure timing/motion configuration lives in ./mode-transition-fx.ts;
// the canvas painters and DOM/overlay lifecycle are not part of this module.
import {
  TRANSITION_MODES,
  assetUrls,
  type TransitionMode,
  type TransitionModeId,
} from "./mode-transition-fx.ts";

// ---------- WebGL：背景板 + 角色两层，按深度做视差，带对焦和五种揭幕 ----------

const VERT = `attribute vec2 p; varying vec2 vUv; void main(){ vUv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
const FRAG = `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uImage, uPlate, uMask, uPlateSoft, uCharSoft;
    uniform vec2 uRes, uImg, uPan, uAnchor, uHopT, uHopS;
    uniform float uTime, uZoom, uFade, uWobble, uBlurBg, uBlurChar, uHaze, uRot, uClipY, uCharDepth, uRevealType, uRimFade, uPx;
    uniform vec3 uReveal, uHazeColor, uRimColor;
    uniform vec4 uRevealB, uShadow, uHair[3];
    vec2 cover(vec2 s) {
      float sa = uRes.x / uRes.y, ia = uImg.x / uImg.y;
      if (sa > ia) s.y = (s.y - .5) * (ia / sa) + .5; else s.x = (s.x - .5) * (sa / ia) + .5;
      return s;
    }
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    // 五角星的有向距离（Inigo Quilez）
    float sdStar5(vec2 p, float r, float rf) {
      const vec2 k1 = vec2(.809016994375, -.587785252292);
      const vec2 k2 = vec2(-.809016994375, -.587785252292);
      p.x = abs(p.x);
      p -= 2. * max(dot(k1, p), 0.) * k1;
      p -= 2. * max(dot(k2, p), 0.) * k2;
      p.x = abs(p.x);
      p.y -= r;
      vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0., 1.);
      float h = clamp(dot(p, ba) / dot(ba, ba), 0., r);
      return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
    }
    float box(vec2 p, vec4 b) {  // 图片坐标里的一个软边矩形（y 从上到下）
      vec2 q = vec2(p.x, 1. - p.y);
      return smoothstep(b.x - .03, b.x + .01, q.x) * (1. - smoothstep(b.z - .01, b.z + .03, q.x))
           * smoothstep(b.y - .03, b.y + .01, q.y) * (1. - smoothstep(b.w - .01, b.w + .03, q.y));
    }
    void main() {
      vec2 p0 = cover(vUv);
      // 远处墙面几乎不动，地板越近动得越多，碧琪比地板还靠前。
      float depth = mix(.35, 1., 1. - smoothstep(.05, .55, p0.y));
      float zb = mix(1., uZoom, depth);
      vec2 pb = .5 + (p0 - .5) / zb + uPan * depth;
      float zc = 1. + (uZoom - 1.) * uCharDepth;
      vec2 pc0 = .5 + (p0 - .5) / zc + uPan * uCharDepth;
      // 角色动作：绕锚点缩放、转动、平移（按图片比例转，避免变形）。
      float asp = uImg.x / uImg.y;
      vec2 q = pc0 - uAnchor - uHopT;
      q.x *= asp;
      q = mat2(cos(uRot), -sin(uRot), sin(uRot), cos(uRot)) * q;
      q.x /= asp;
      vec2 pc = uAnchor + q / uHopS;

      // 鬃毛和尾巴的外圈轻轻飘动；脸、蹄子不动。
      vec4 m = texture2D(uMask, pc);
      float hair = max(max(box(pc, uHair[0]), box(pc, uHair[1])), box(pc, uHair[2]));
      float band = clamp(m.r - m.g, 0., 1.) * hair * uWobble;
      vec2 wave = vec2(sin(pc.y * 46. + uTime * 2.3) + .5 * sin(pc.y * 91. - uTime * 3.1),
                       cos(pc.x * 39. + uTime * 1.9)) * .0021 * band;
      vec2 pcd = pc + wave;
      float inside = step(0., pcd.x) * step(pcd.x, 1.) * step(0., pcd.y) * step(pcd.y, 1.);
      // 抽屉之类挡在角色前面的东西：这条线以下不画角色。
      float clipK = uClipY > 0. ? smoothstep(uClipY - .002, uClipY + .002, pc0.y) : 1.;
      float a = smoothstep(.32, .68, texture2D(uMask, pcd).r) * inside * clipK;

      // 背景：挖空区用补好的背景板，其余直接用原图；清晰版和柔焦版之间过渡。
      float hole = texture2D(uMask, pb).b;
      vec3 sharpBg = mix(texture2D(uImage, pb).rgb, texture2D(uPlate, pb).rgb, hole);
      vec3 bg = mix(sharpBg, texture2D(uPlateSoft, pb).rgb, uBlurBg);
      if (uShadow.z > 0.) {
        float lift = clamp(uHopT.y / .012, 0., 1.);
        vec2 fs = (pb - uShadow.xy) / vec2(uShadow.z - .02 * lift, uShadow.w);
        float shadow = (1. - smoothstep(.35, 1., length(fs))) * mix(.16, .11, lift) * uRevealB.w;
        bg *= 1. - shadow * vec3(.55, .9, .72);
      }

      // 角色：预乘颜色，清晰版和柔焦版之间过渡。
      vec4 sharp = vec4(texture2D(uImage, pcd).rgb * a, a);
      vec4 softC = texture2D(uCharSoft, pc) * inside * clipK;
      vec4 ch = mix(sharp, softC, uBlurChar);
      vec3 col = bg * (1. - ch.a) + ch.rgb;
      // 失焦时带一点发亮的雾感，像从光里浮出来。
      col = mix(col, uHazeColor, uHaze * .42);

      // 揭幕：五种形状，各自带一圈亮边。距离按 CSS 像素算（uPx = 每 CSS 像素的画布像素）。
      vec2 frag = gl_FragCoord.xy, dv = frag - uReveal.xy;
      float alpha = 0., rim = 0.;
      vec4 over = vec4(0.);
      float aa = 1.5 * uPx;
      if (uRevealType < .5) {            // 气球爆开：边缘有点不规则
        float dist = length(dv), ang = atan(dv.y, dv.x);
        float edge = uReveal.z * (1. + .035 * sin(ang * 9. + uTime * 5.) + .02 * sin(ang * 4. - uTime * 3.));
        alpha = 1. - smoothstep(edge - aa, edge + aa, dist);
        rim = smoothstep(edge - 34. * uPx, edge - 2. * uPx, dist) * alpha;
      } else if (uRevealType < 1.5) {    // 蓝图方块：一格一格翻出来，格线随后淡去
        float cell = uRevealB.x;
        vec2 id = floor(frag / cell), c = (id + .5) * cell;
        float delay = length(c - uReveal.xy) / uRevealB.y * .72 + hash(id) * .28;
        float k = clamp((uReveal.z - delay) / .22, 0., 1.);
        float e = 1. - pow(1. - k, 3.);
        float hs = cell * .5 * e + .5, rr = 7. * uPx * (1. - k);
        vec2 bq = abs(frag - c) - vec2(hs) + rr;
        float d = length(max(bq, 0.)) + min(max(bq.x, bq.y), 0.) - rr;
        alpha = (1. - smoothstep(-1., 1., d)) * step(.001, k);
        rim = (1. - k) * alpha;
        vec2 g = abs(fract(frag / cell) - .5);
        float line = 1. - smoothstep(.5 * uPx, 1.6 * uPx, (.5 - max(g.x, g.y)) * cell);
        over = vec4(.35, .67, .65, 1.) * line * uRevealB.z * alpha;
      } else if (uRevealType < 2.5) {    // 想法云朵：一圈圆鼓鼓的边
        float dist = length(dv), ang = atan(dv.y, dv.x);
        float edge = uReveal.z * (.9 + .16 * sqrt(abs(sin(ang * 3. + uTime * .5))));
        alpha = 1. - smoothstep(edge - aa, edge + aa, dist);
        rim = smoothstep(edge - 40. * uPx, edge - 2. * uPx, dist) * alpha;
      } else if (uRevealType < 3.5) {    // 星星：从笔画出的星星里展开
        float r = uRevealB.x;
        vec2 sp = mat2(cos(r), sin(r), -sin(r), cos(r)) * dv;
        float d = sdStar5(sp, uReveal.z, .52) - uReveal.z * .05;
        alpha = 1. - smoothstep(-aa, aa, d);
        rim = smoothstep(-36. * uPx, -2. * uPx, d) * alpha;
      } else {                           // 彩虹斜切：边上拖着三色彩带
        float d = dot(dv, uRevealB.xy) - uReveal.z;
        alpha = 1. - smoothstep(-aa, aa, d);
        rim = smoothstep(-44. * uPx, -2. * uPx, d) * alpha;
        float bw = uRevealB.z, u = d / bw;
        vec3 rb = mix(vec3(.94, .34, .56), vec3(.99, .80, .36), smoothstep(.31, .35, u));
        rb = mix(rb, vec3(.39, .75, .92), smoothstep(.64, .68, u));
        float ba = smoothstep(-aa, aa, d) * (1. - smoothstep(bw - aa, bw + aa, d));
        over = vec4(rb, 1.) * ba;
      }
      col = mix(col, uRimColor, rim * uRimFade * .55);
      alpha *= uFade;
      vec4 outc = vec4(col * alpha, alpha);
      over *= uFade;
      gl_FragColor = over + outc * (1. - over.a);
    }`;

const UNIFORMS = [
  "uRes",
  "uImg",
  "uPan",
  "uAnchor",
  "uHopT",
  "uHopS",
  "uTime",
  "uZoom",
  "uFade",
  "uWobble",
  "uBlurBg",
  "uBlurChar",
  "uHaze",
  "uRot",
  "uClipY",
  "uCharDepth",
  "uRevealType",
  "uRimFade",
  "uPx",
  "uReveal",
  "uHazeColor",
  "uRimColor",
  "uRevealB",
  "uShadow",
  "uHair",
] as const;

type UniformName = (typeof UNIFORMS)[number];
type TextureKey = keyof ReturnType<typeof assetUrls>;

// 贴图槽位顺序和着色器里的采样器一一对应；charSoft 是预乘过的角色柔焦层。
const TEXTURES: readonly (readonly [key: TextureKey, sampler: string, premultiply: boolean])[] = [
  ["image", "uImage", false],
  ["plate", "uPlate", false],
  ["mask", "uMask", false],
  ["plateSoft", "uPlateSoft", false],
  ["charSoft", "uCharSoft", true],
];
/** Texture unit used for background uploads, so staging never disturbs the textures a playing transition has bound. */
const UPLOAD_UNIT = 7;
/** Pause before each non-urgent texture upload, yielding the main thread between GPU uploads. */
const BACKGROUND_UPLOAD_GAP_MS = 16;
/** Off-image hair box: an unused `uHair` slot never matches any texel. */
const HAIR_OFF = [2, 2, 2, 2] as const;

export interface TransitionWebGLStage {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  u: Record<string, WebGLUniformLocation | null>;
  cache: Map<TransitionModeId, Record<string, WebGLTexture>>;
  loading: Map<TransitionModeId, Promise<Record<string, WebGLTexture>>>;
  lost: boolean;
  dispose: () => void;
}

const webglChecked = new WeakMap<Document, boolean>();
/** Source image size of each staged texture set (feeds `uImg`). */
const textureSizes = new WeakMap<Record<string, WebGLTexture>, { w: number; h: number }>();
/** Mutable priority of each in-flight staging, so a later urgent request can stop it yielding. */
const uploadPriority = new WeakMap<Promise<Record<string, WebGLTexture>>, { urgent: boolean }>();

function sleep(win: Window, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    win.setTimeout(resolve, ms);
  });
}

function loseContext(gl: WebGLRenderingContext): void {
  gl.getExtension("WEBGL_lose_context")?.loseContext();
}

// ---------- 素材 ----------

/** Whether a WebGL context can be created in `doc` (probed once per document, then cached). */
export function webglAvailable(doc: Document): boolean {
  const cached = webglChecked.get(doc);
  if (cached !== undefined) {
    return cached;
  }
  let ok = false;
  try {
    const probe = doc.createElement("canvas");
    const gl = probe.getContext("webgl");
    ok = Boolean(gl);
    if (gl) {
      loseContext(gl);
    }
  } catch {
    // The probe threw (e.g. WebGL blocked by policy): leave `ok` false.
  }
  webglChecked.set(doc, ok);
  return ok;
}

/** Loads and (best-effort) decodes an image; resolves even if `decode()` fails once the image has loaded. */
export function loadImage(doc: Document, src: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = doc.createElement("img");
    image.decoding = "async";
    const onLoad = (): void => {
      image.removeEventListener("error", onError);
      void image.decode().then(
        () => {
          resolve(image);
        },
        () => {
          resolve(image);
        },
      );
    };
    const onError = (): void => {
      image.removeEventListener("load", onLoad);
      reject(new Error(`load ${src}`));
    };
    image.addEventListener("load", onLoad, { once: true });
    image.addEventListener("error", onError, { once: true });
    image.src = src;
  });
}

/** Rejects with `Error("timeout")` if `promise` has not settled within `ms`; the timer is always cleared. */
export function withTimeout<T>(promise: Promise<T>, ms: number, win: Window): Promise<T> {
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = win.setTimeout(() => {
      reject(new Error("timeout"));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    win.clearTimeout(timer);
  });
}

// ---------- 共用舞台 ----------

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) {
    return null;
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

function linkProgram(gl: WebGLRenderingContext): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG);
  const program = gl.createProgram();
  if (!vs || !fs || !program) {
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  // Shaders are owned by the program once linked; flag them for deletion either way.
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

/**
 * Creates the shared transition stage: a 2x2 offscreen canvas with the
 * parallax/reveal program linked, the full-screen triangle bound, and sampler
 * units assigned. Returns `null` when WebGL or the program is unavailable.
 * One blank draw is issued up front so the pipeline cost is paid before the
 * first real transition.
 */
export function createTransitionStage(doc: Document): TransitionWebGLStage | null {
  const canvas = doc.createElement("canvas");
  canvas.className = "laolao-mode-transition__gl";
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = 2;
  canvas.height = 2;
  const gl = canvas.getContext("webgl", {
    premultipliedAlpha: true,
    alpha: true,
    antialias: false,
    powerPreference: "high-performance",
  });
  if (!gl) {
    return null;
  }
  const program = linkProgram(gl);
  if (!program) {
    loseContext(gl);
    return null;
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const u: Record<string, WebGLUniformLocation | null> = Object.fromEntries(
    UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
  );
  TEXTURES.forEach(([, sampler], unit) => {
    gl.uniform1i(gl.getUniformLocation(program, sampler), unit);
  });
  gl.drawArrays(gl.TRIANGLES, 0, 3);

  const stage: TransitionWebGLStage = {
    canvas,
    gl,
    u,
    cache: new Map(),
    loading: new Map(),
    lost: false,
    dispose: () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      if (!stage.lost) {
        for (const textures of stage.cache.values()) {
          for (const texture of Object.values(textures)) {
            gl.deleteTexture(texture);
          }
        }
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
      }
      stage.lost = true;
      stage.cache.clear();
      stage.loading.clear();
      loseContext(gl);
      canvas.remove();
    },
  };

  // A lost context invalidates every texture; in-flight staging sees `lost` and rejects.
  function onLost(): void {
    stage.lost = true;
    stage.cache.clear();
  }
  canvas.addEventListener("webglcontextlost", onLost);
  return stage;
}

async function uploadModeTextures(
  stage: TransitionWebGLStage,
  doc: Document,
  id: TransitionModeId,
  assetPrefix: (p: string) => string,
  priority: { urgent: boolean },
): Promise<Record<string, WebGLTexture>> {
  const urls = assetUrls(id, assetPrefix);
  const images = await Promise.all(TEXTURES.map(([key]) => loadImage(doc, urls[key])));
  const { gl } = stage;
  const win = doc.defaultView;
  const textures: Record<string, WebGLTexture> = {};
  try {
    for (const [index, [key, , premultiply]] of TEXTURES.entries()) {
      if (!priority.urgent && win) {
        await sleep(win, BACKGROUND_UPLOAD_GAP_MS);
      }
      if (stage.lost) {
        throw new Error("webgl lost");
      }
      const image = images[index];
      const texture = gl.createTexture();
      if (!image || !texture) {
        throw new Error(`stage ${id}/${key}`);
      }
      textures[key] = texture;
      gl.activeTexture(gl.TEXTURE0 + UPLOAD_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
  } catch (error) {
    if (!stage.lost) {
      for (const texture of Object.values(textures)) {
        gl.deleteTexture(texture);
      }
    }
    throw error;
  }
  const first = images[0];
  textureSizes.set(textures, { w: first?.naturalWidth ?? 1, h: first?.naturalHeight ?? 1 });
  return textures;
}

/**
 * Stages one mode's five textures on `stage`: decodes the images, then uploads
 * them one at a time (yielding between uploads unless `urgent`), keeping only
 * the GPU textures. Concurrent calls share one in-flight load; an `urgent`
 * call (the user already clicked) upgrades it to stop yielding. Resolved sets
 * are cached on the stage; failures are dropped so a later call retries.
 */
export function stageTransitionMode(
  stage: TransitionWebGLStage,
  doc: Document,
  id: TransitionModeId,
  assetPrefix: (p: string) => string,
  urgent = false,
): Promise<Record<string, WebGLTexture>> {
  const cached = stage.cache.get(id);
  if (cached) {
    return Promise.resolve(cached);
  }
  const pending = stage.loading.get(id);
  if (pending) {
    const priority = uploadPriority.get(pending);
    if (urgent && priority) {
      priority.urgent = true;
    }
    return pending;
  }
  if (stage.lost) {
    return Promise.reject(new Error("webgl lost"));
  }
  if (!Object.hasOwn(TRANSITION_MODES, id)) {
    return Promise.reject(new Error(`unknown transition mode ${id}`));
  }
  const priority = { urgent };
  const load = uploadModeTextures(stage, doc, id, assetPrefix, priority);
  uploadPriority.set(load, priority);
  stage.loading.set(id, load);
  void load.then(
    (textures) => {
      if (stage.loading.get(id) === load) {
        stage.loading.delete(id);
      }
      if (!stage.lost) {
        stage.cache.set(id, textures);
      }
    },
    () => {
      if (stage.loading.get(id) === load) {
        stage.loading.delete(id);
      }
    },
  );
  return load;
}

/** Per play: binds the mode's textures to their sampler units and writes the mode's own uniforms. */
export function bindTransitionMode(
  stage: TransitionWebGLStage,
  textures: Record<string, WebGLTexture>,
  mode: TransitionMode,
): { w: number; h: number } {
  const { gl, u } = stage;
  const loc = (name: UniformName): WebGLUniformLocation | null => u[name] ?? null;
  TEXTURES.forEach(([key], unit) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, textures[key] ?? null);
  });
  const size = textureSizes.get(textures) ?? { w: 1, h: 1 };
  gl.uniform2f(loc("uImg"), size.w, size.h);
  gl.uniform2f(loc("uAnchor"), mode.anchor[0], 1 - mode.anchor[1]);
  gl.uniform1f(loc("uClipY"), mode.clipY ? 1 - mode.clipY : 0);
  gl.uniform1f(loc("uCharDepth"), mode.charDepth);
  gl.uniform1f(loc("uRevealType"), mode.revealType);
  gl.uniform3f(loc("uHazeColor"), mode.haze[0], mode.haze[1], mode.haze[2]);
  gl.uniform3f(loc("uRimColor"), mode.rim[0], mode.rim[1], mode.rim[2]);
  const sh = mode.shadow;
  gl.uniform4f(loc("uShadow"), sh ? sh[0] : 0, sh ? 1 - sh[1] : 0, sh ? sh[2] : 0, sh ? sh[3] : 0);
  const hair = new Float32Array(12);
  for (let i = 0; i < 3; i++) {
    hair.set(mode.hair[i] ?? HAIR_OFF, i * 4);
  }
  gl.uniform4fv(loc("uHair"), hair);
  return size;
}
