/* K6-22a: Study Game Form Stage WebGL Renderer (migrated from laolao-game-form-stage.js).
 * Real-time WebGL1 backdrop + deformable character mesh + per-form atmospheric shaders + transform dissolve.
 * Supports stage / avatar / camp modes with graceful static fallback when WebGL or assets are unavailable.
 * Zero module-load side effects, zero ambient global writes, zero DOM mutation watchers.
 */

import type {
  BuddyRigEye,
  BuddyRigLike,
  CampFrameResult,
  CampGradeResult,
  CampPlaceSpec,
  FormLayoutSpec,
  FormLook,
  FormStageController,
  FormStageGameBridge,
  FormStageMode,
  FormStageMountOptions,
  FormStageStateName,
  FormStageTone,
  RectBox,
  RgbTuple,
  StudyGameFormStageApi,
  StudyGameFormStageOptions,
  Vec2Tuple,
} from "./types.ts";

export const FORM_GRID_X = 36;
export const FORM_GRID_Y = 22;

function clamp(x: number, a = 0, b = 1): number {
  return Math.min(b, Math.max(a, x));
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

export const FORM_LOOK: Readonly<Record<string, FormLook>> = {
  daily: { kind: 0, src: [0.86, 0.08], c1: [1, 0.82, 0.9], c2: [1, 0.93, 0.78], focus: 0.64 },
  unrestricted: { kind: 0, src: [0.86, 0.1], c1: [1, 0.78, 0.92], c2: [0.78, 0.9, 1], focus: 0.64 },
  alicorn: { kind: 1, src: [0.095, 0.45], c1: [1, 0.84, 0.62], c2: [1, 0.9, 0.96], focus: 0.56 },
  crystal: { kind: 2, src: [0.3, 0], c1: [0.86, 0.72, 1], c2: [0.7, 0.95, 1], focus: 0.6 },
  seapony: { kind: 3, src: [0.32, -0.05], c1: [0.72, 1, 0.96], c2: [1, 0.86, 0.9], focus: 0.52 },
  kirin: { kind: 4, src: [0.7, 0.1], c1: [1, 0.62, 0.32], c2: [1, 0.86, 0.7], focus: 0.6 },
  batpony: { kind: 5, src: [0.175, 0.125], c1: [0.82, 0.86, 1], c2: [1, 0.86, 0.64], focus: 0.58 },
  serious: { kind: 6, src: [0.17, 0.33], c1: [1, 0.78, 0.52], c2: [0.62, 0.76, 1], focus: 0.62 },
  breezie: { kind: 0, src: [0.5, 0.18], c1: [0.78, 0.95, 0.72], c2: [1, 0.72, 0.86], focus: 0.58 },
  changeling: {
    kind: 2,
    src: [0.5, 0.12],
    c1: [0.35, 0.9, 0.78],
    c2: [1, 0.62, 0.82],
    focus: 0.58,
  },
  lidong: { kind: 0, src: [0.72, 0.16], c1: [1, 0.78, 0.62], c2: [0.72, 0.86, 1], focus: 0.6 },
  detective: { kind: 6, src: [0.22, 0.28], c1: [1, 0.84, 0.58], c2: [0.62, 0.7, 0.86], focus: 0.6 },
  pirate: { kind: 1, src: [0.12, 0.4], c1: [1, 0.78, 0.5], c2: [0.6, 0.9, 0.92], focus: 0.58 },
  astronaut: { kind: 5, src: [0.2, 0.2], c1: [0.72, 0.84, 1], c2: [1, 0.8, 0.9], focus: 0.58 },
  knight: { kind: 1, src: [0.09, 0.38], c1: [1, 0.82, 0.7], c2: [0.8, 0.78, 1], focus: 0.58 },
  "magical-girl": {
    kind: 5,
    src: [0.3, 0.18],
    c1: [1, 0.78, 0.95],
    c2: [0.8, 0.78, 1],
    focus: 0.58,
  },
  zhuangyuan: { kind: 1, src: [0.08, 0.45], c1: [1, 0.8, 0.6], c2: [1, 0.86, 0.86], focus: 0.58 },
  cyber: { kind: 6, src: [0.25, 0.3], c1: [1, 0.5, 0.8], c2: [0.45, 0.95, 1], focus: 0.6 },
  ninja: { kind: 5, src: [0.25, 0.16], c1: [0.8, 0.86, 1], c2: [1, 0.6, 0.8], focus: 0.58 },
  chef: { kind: 0, src: [0.2, 0.1], c1: [1, 0.9, 0.8], c2: [1, 0.8, 0.86], focus: 0.62 },
  idol: { kind: 2, src: [0.5, 0.05], c1: [1, 0.7, 0.9], c2: [0.85, 0.8, 1], focus: 0.6 },
  astrologer: { kind: 5, src: [0.4, 0.08], c1: [0.8, 0.74, 1], c2: [1, 0.86, 0.6], focus: 0.58 },
  xiaoxue: { kind: 0, src: [0.3, 0.12], c1: [0.86, 0.93, 1], c2: [1, 0.8, 0.78], focus: 0.6 },
  graduate: { kind: 1, src: [0.1, 0.42], c1: [1, 0.84, 0.62], c2: [1, 0.82, 0.9], focus: 0.58 },
};

export const FORM_DARK_TONES: ReadonlySet<string> = new Set([
  "crystal",
  "batpony",
  "serious",
  "kirin",
  "astronaut",
  "magical-girl",
  "cyber",
  "ninja",
  "idol",
  "astrologer",
]);

export function getFormLook(id: string): FormLook {
  return FORM_LOOK[id] ?? FORM_LOOK.daily!;
}

export function getFormTone(id: string): FormStageTone {
  return FORM_DARK_TONES.has(id) ? "night" : "day";
}

export const FORM_STAGE_VS_QUAD = `attribute vec2 aP; varying vec2 vUV; uniform vec4 uRect; void main(){ vUV = aP; gl_Position = vec4(uRect.x + aP.x * uRect.z, uRect.y - aP.y * uRect.w, 0., 1.); }`;

export const FORM_STAGE_FS_PLATE = `
precision highp float;
varying vec2 vUV;
uniform sampler2D uA, uAs, uB, uBs;
uniform float uMixP, uT, uKind, uKindB, uFront, uFocus, uFlash, uLift, uAspect, uFeather, uDim, uAmb, uClip;
uniform vec2 uSrc, uSrcB;
uniform vec3 uC1, uC2, uC1B, uC2B;
float h1(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h1(i), h1(i + vec2(1, 0)), f.x), mix(h1(i + vec2(0, 1)), h1(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * n2(p); p *= 2.03; a *= .5; } return s; }
float motes(vec2 uv, float cells, float size, vec2 drift, float tw){
  vec2 p = uv * vec2(cells * uAspect, cells) + drift * uT;
  vec2 i = floor(p), f = fract(p) - .5;
  float r = h1(i);
  if (r > .55) return 0.;
  vec2 o = vec2(h1(i + 7.1), h1(i + 3.3)) - .5;
  o += .18 * vec2(sin(uT * .4 + r * 30.), cos(uT * .33 + r * 17.));
  float d = length(f - o * .6);
  float s = size * (.55 + .9 * h1(i + 1.7));
  float blink = mix(1., .5 + .5 * sin(uT * (1. + 2. * r) + r * 40.), tw);
  return smoothstep(s, s * .25, d) * blink * (.4 + .6 * h1(i + 9.2));
}
float shafts(vec2 uv, vec2 src, float k){
  vec2 d = uv - src; d.x *= uAspect;
  float a = atan(d.y, d.x), r = length(d);
  float ray = pow(n2(vec2(a * k, uT * .06)), 3.) + .6 * pow(n2(vec2(a * k * 2.3 + 4., uT * .045)), 4.);
  return ray * smoothstep(1.6, .05, r) * smoothstep(0., .08, r);
}
float caustic(vec2 uv){
  vec2 p = uv * vec2(9. * uAspect, 9.);
  float c = 0.;
  for (int i = 0; i < 3; i++) { float fi = float(i); p += vec2(sin(p.y * .9 + uT * (.5 + fi * .2)), cos(p.x * .8 - uT * (.45 + fi * .15))) * .7; c += .5 / (1. + 12. * abs(sin(p.x + p.y * .6))); }
  return c;
}
float glints(vec2 uv){
  vec2 p = uv * vec2(26. * uAspect, 26.);
  vec2 i = floor(p), f = fract(p) - .5;
  float r = h1(i);
  if (r > .16) return 0.;
  float life = pow(max(0., sin(uT * (.7 + r * 2.) + r * 60.)), 18.);
  vec2 o = (vec2(h1(i + 2.), h1(i + 5.)) - .5) * .6; f -= o;
  float star = max(smoothstep(.06, 0., abs(f.x)) * smoothstep(.45, 0., abs(f.y)), smoothstep(.06, 0., abs(f.y)) * smoothstep(.45, 0., abs(f.x)));
  return (star * .8 + smoothstep(.12, 0., length(f))) * life;
}
float rain(vec2 uv){
  vec2 p = vec2(uv.x * 140. * uAspect, uv.y * 3. + uT * 1.6);
  float col = floor(p.x), sp = .7 + h1(vec2(col, 1.)) * .9;
  float y = fract(uv.y * 2.2 + uT * sp + h1(vec2(col, 2.)));
  return smoothstep(.15, 0., abs(fract(p.x) - .5)) * smoothstep(0., .02, y) * smoothstep(.16, .02, y) * step(.55, h1(vec2(col, 3.)));
}
vec3 ambient(vec2 uv, float kind, vec2 src, vec3 c1, vec3 c2, float front){
  vec3 add = vec3(0.);
  float k = floor(kind + .5);
  if (front > .5) {
    float m = motes(uv + vec2(0., uT * .004), 3.2, .22, vec2(.05, -.06), .4);
    vec3 c = mix(c1, c2, h1(floor(uv * 3.2)));
    if (k == 3.) { m = motes(uv, 3.6, .2, vec2(.0, .22), .2); c = vec3(.86, 1., 1.); }
    if (k == 4.) { m = motes(uv, 4.5, .12, vec2(.03, .2), .8); c = c1; }
    if (k == 6.) { m *= .45; }
    return c * m * .22;
  }
  if (k == 0.) {
    add += mix(c1, c2, uv.x) * motes(uv, 9., .16, vec2(.02, -.035), .5) * .28;
    add += c2 * shafts(uv, src, 7.) * .05;
  } else if (k == 1.) {
    add += c1 * shafts(uv, src, 9.) * .24;
    add += c1 * motes(uv, 22., .1, vec2(.015, -.05), .7) * .5 * smoothstep(1., .2, length(uv - src));
    add += c2 * motes(uv, 11., .12, vec2(.01, -.025), .3) * .18;
    add += c1 * .1 * smoothstep(.5, 0., length((uv - src) * vec2(uAspect, 1.))) * (.85 + .15 * sin(uT * .7));
  } else if (k == 2.) {
    add += mix(c1, c2, .5 + .5 * sin(uv.x * 9. + uT * .6)) * glints(uv) * .9;
    float sweep = smoothstep(.12, 0., abs(fract((uv.x * uAspect + uv.y) * .35 - uT * .045) - .5));
    add += c2 * sweep * .07;
    add += c1 * shafts(uv, src, 8.) * .12;
    add += c1 * motes(uv, 14., .1, vec2(.01, -.02), .8) * .22;
  } else if (k == 3.) {
    float cz = caustic(uv) * smoothstep(.15, .7, uv.y);
    add += c1 * cz * .16;
    add += c1 * shafts(uv, src, 11.) * .28 * smoothstep(1., .1, uv.y);
    float b = motes(uv, 12., .14, vec2(.0, .3), 0.);
    add += vec3(.85, 1., 1.) * b * .3;
  } else if (k == 4.) {
    float mist = fbm(vec2(uv.x * 3. * uAspect - uT * .04, uv.y * 5.)) * smoothstep(.25, .6, uv.y) * smoothstep(1., .65, uv.y);
    add += c2 * mist * .12;
    add += c1 * motes(uv, 18., .08, vec2(.04, .12), 1.) * .7;
    add += c1 * .16 * smoothstep(.35, 0., length((uv - src) * vec2(uAspect, 1.))) * (.8 + .2 * n2(vec2(uT * 3., 0.)));
  } else if (k == 5.) {
    float halo = smoothstep(.32, .05, length((uv - src) * vec2(uAspect, 1.)));
    add += c1 * halo * (.14 + .04 * sin(uT * .5));
    float mist = fbm(vec2(uv.x * 2.2 * uAspect - uT * .03, uv.y * 4. + 2.)) * smoothstep(.35, .75, uv.y);
    add += c1 * mist * .08;
    add += vec3(1.) * glints(uv * .7 + 3.) * .5 * smoothstep(.55, .0, uv.y);
    add += c2 * motes(uv, 16., .07, vec2(.02, -.03), 1.) * .3;
  } else {
    float win = smoothstep(.6, .66, uv.x) * smoothstep(.75, .6, uv.y);
    add += c2 * rain(uv) * win * .3;
    add += c1 * .2 * smoothstep(.3, 0., length((uv - src) * vec2(uAspect, 1.))) * (.9 + .1 * n2(vec2(uT * 2.5, 1.)));
    add += c1 * motes(uv, 20., .07, vec2(.01, -.01), .6) * .35 * smoothstep(.45, .0, length((uv - src) * vec2(uAspect * .6, 1.)));
  }
  return add;
}
void main(){
  vec2 uv = vUV;
  if (uFront > .5) {
    vec3 a = ambient(uv, uKind, uSrc, uC1, uC2, 1.), b = ambient(uv, uKindB, uSrcB, uC1B, uC2B, 1.);
    vec3 c = mix(a, b, uMixP);
    if (uClip > .5) { vec2 q = (uv - .5) * vec2(uAspect, 1.); c *= smoothstep(.78, .16, length(q)) * 1.8; }
    gl_FragColor = vec4(c, 0.);
    return;
  }
  vec3 A = mix(texture2D(uA, uv).rgb, texture2D(uAs, uv).rgb, uFocus);
  vec3 B = mix(texture2D(uB, uv).rgb, texture2D(uBs, uv).rgb, uFocus);
  A += ambient(uv, uKind, uSrc, uC1, uC2, 0.) * uAmb;
  B += ambient(uv, uKindB, uSrcB, uC1B, uC2B, 0.) * uAmb;
  vec3 col = mix(A, B, uMixP);
  float rise = smoothstep(1., .55, uv.y) * uLift;
  col += mix(uC1, uC1B, uMixP) * rise * .35;
  col += vec3(1.) * uFlash;
  float v = smoothstep(1.25, .35, length((uv - .5) * vec2(1.1, 1.3)));
  col *= mix(.8, 1., v) * uDim;
  float al = 1.;
  if (uFeather > .5) al = smoothstep(0., .07, uv.x) * smoothstep(1., .93, uv.x) * smoothstep(0., .05, uv.y) * smoothstep(1., .95, uv.y);
  gl_FragColor = vec4(col * al, al);
}`;

export const FORM_STAGE_VS_CHAR = `
attribute vec2 aUV; attribute vec3 aW;
uniform vec2 uImg; uniform vec4 uRect;
uniform vec2 uPivot; uniform float uTheta; uniform vec2 uHead; uniform float uBreath;
uniform vec2 uTail; uniform vec2 uHair; uniform float uT; uniform vec2 uSquash; uniform float uLift; uniform float uShake;
varying vec2 vUV;
void main() {
  vec3 w = aW;
  vec2 p = aUV * uImg;
  float ground = smoothstep(uImg.y, uImg.y * .82, p.y);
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
  p.x += uShake * ground;
  p.x = uImg.x * .5 + (p.x - uImg.x * .5) * uSquash.x;
  p.y = uImg.y - (uImg.y - p.y) * uSquash.y - uLift;
  vUV = aUV;
  gl_Position = vec4(uRect.x + p.x / uImg.x * uRect.z, uRect.y - p.y / uImg.y * uRect.w, 0., 1.);
}`;

export const FORM_STAGE_FS_CHAR = `
precision mediump float;
uniform sampler2D uTex; uniform sampler2D uMask;
uniform float uBlink, uHasMask, uAlpha, uRim, uDissolve, uWarm, uCool, uT;
uniform vec4 uEyeA; uniform vec4 uEyeB; uniform vec3 uLidA; uniform vec3 uLidB;
uniform vec3 uRimC; uniform vec2 uTexel;
uniform vec3 uMul; uniform float uFire; uniform vec2 uFireDir; uniform vec3 uFireC;
uniform float uWater, uWaterY; uniform vec2 uRes;
varying vec2 vUV;
const vec3 LASH = vec3(.23, .10, .16);
float h1(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h1(i), h1(i + vec2(1, 0)), f.x), mix(h1(i + vec2(0, 1)), h1(i + vec2(1, 1)), f.x), f.y); }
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
  vec4 c = texture2D(uTex, vUV);
  if (uHasMask > .5) { vec4 m = texture2D(uMask, vUV); c = lid(lid(c, m.r, uEyeA, uLidA), m.g, uEyeB, uLidB); }
  float an = 0.;
  an += texture2D(uTex, vUV + vec2(uTexel.x * 4., 0.)).a; an += texture2D(uTex, vUV - vec2(uTexel.x * 4., 0.)).a;
  an += texture2D(uTex, vUV + vec2(0., uTexel.y * 4.)).a; an += texture2D(uTex, vUV - vec2(0., uTexel.y * 4.)).a;
  float edge = clamp(c.a - an * .25, 0., 1.) * 2.2;
  vec3 rgb = c.rgb;
  float lum = dot(rgb, vec3(.299, .587, .114));
  rgb = mix(rgb, vec3(lum) * vec3(.82, .9, 1.15), uCool * .55);
  rgb += vec3(1., .78, .55) * uWarm * .18 * c.a;
  rgb += uRimC * edge * uRim * c.a;
  float a = c.a;
  if (uDissolve > 0.) {
    float n = (n2(vUV * 7.) * .6 + n2(vUV * 21. + 3.) * .4) * .45 + (1. - vUV.y) * .55;
    float th = uDissolve * 1.2 - .1;
    float burn = smoothstep(th + .12, th, n) * smoothstep(th - .03, th + .01, n);
    rgb += (uRimC * 1.6 + .25) * burn * 1.8 * c.a;
    a *= smoothstep(th - .015, th + .02, n);
    rgb *= smoothstep(th - .015, th + .02, n);
  }
  rgb *= uMul;
  if (uFire > .001) {
    float toward = texture2D(uTex, vUV + uFireDir * uTexel * 7.).a;
    rgb += uFireC * clamp(c.a - toward, 0., 1.) * uFire * c.a;
  }
  if (uWater > .5) {
    float yTop = uRes.y - gl_FragCoord.y;
    float dist = (yTop - uWaterY) / max(36., uRes.y * .09);
    float keep = 1. - smoothstep(-.15, 1., dist);
    float line = exp(-(yTop - uWaterY) * (yTop - uWaterY) / 90.);
    rgb += vec3(.72, .9, 1.) * line * .22 * c.a;
    a *= keep; rgb *= keep;
  }
  gl_FragColor = vec4(rgb, a) * uAlpha;
}`;

export const FORM_STAGE_FS_SOFT = `
precision mediump float;
varying vec2 vUV;
uniform vec4 uColor;
uniform float uKind;
void main() {
  vec2 p = vUV * 2. - 1.;
  float d = length(p);
  float a = uKind < .5 ? smoothstep(1., .12, d) : smoothstep(.14, 0., abs(d - .72));
  a *= uColor.a;
  gl_FragColor = vec4(uColor.rgb * a, a);
}`;

export function frameCamp(
  place: CampPlaceSpec,
  id: string,
  cw: number,
  ch: number,
  imgW: number,
  imgH: number,
): CampFrameResult {
  const spec = { height: 0.56, ...place.forms?.default, ...place.forms?.[id] };
  const stand: Vec2Tuple = place.day?.stand || [0.6, 0.8];
  const anchor: Vec2Tuple = spec.water ? [spec.x ?? stand[0], spec.y ?? stand[1]] : stand;
  const k = cw / Math.max(1, ch) / (imgW / imgH);
  const cardX = spec.cardX ?? place.footCard ?? 0.66;
  const cardY = spec.cardY ?? spec.footCardY ?? place.footCardY ?? 0.76;
  const caps = [1];
  if (cardX > 0.02) {
    caps.push(anchor[0] / (cardX * k));
  }
  if (cardX < 0.98) {
    caps.push((1 - anchor[0]) / (k * (1 - cardX)));
  }
  if (cardY > 0.02) {
    caps.push(anchor[1] / cardY);
  }
  if (cardY < 0.98) {
    caps.push((1 - anchor[1]) / (1 - cardY));
  }
  const validCaps = caps.filter((v) => v > 0.2);
  let vh = Math.max(0.45, validCaps.length ? Math.min(...validCaps) : 1);
  let vw = vh * k;
  if (vw > 1) {
    vw = 1;
    vh = vw / k;
  }
  if (vh > 1) {
    vh = 1;
    vw = Math.min(1, vh * k);
  }
  let x = anchor[0] - cardX * vw;
  let y = anchor[1] - cardY * vh;
  const hi = (span: number) => Math.max(0, 1 - span);
  const keepRight = place.keepRight ?? 0.9;
  if (!spec.water && x + vw < keepRight) {
    const nx = keepRight - vw;
    if ((anchor[0] - nx) / vw >= cardX - 0.03) {
      x = nx;
    }
  }
  x = clamp(x, 0, hi(vw));
  y = clamp(y, 0, hi(vh));
  return { x, y, w: vw, h: vh, spec, stand, anchor };
}

export function campGrade(place: CampPlaceSpec, id: string, night: boolean): CampGradeResult {
  const slot = night ? place.night : place.day;
  const g = slot?.grade || {};
  let mul: RgbTuple = g.mul ? [g.mul[0], g.mul[1], g.mul[2]] : [1, 1, 1];
  if (night && (place.glow || []).includes(id)) {
    const s = (place.glowDim || 0.88) / (place.night?.dim || 0.78);
    mul = [mul[0] * s, mul[1] * s, mul[2] * s];
  }
  return {
    mul,
    fire: g.rim || 0,
    fireDir: g.rimDir || [0.6, 0.7],
    fireC: g.rimColor || [1, 0.52, 0.18],
  };
}

export function footAnchor(img: HTMLImageElement, doc: Document): { x: number; y: number } {
  const w = 72;
  const h = 72;
  const c = doc.createElement("canvas");
  c.width = w;
  c.height = h;
  const x = c.getContext("2d", { willReadFrequently: true });
  if (!x) {
    return { x: 0.5, y: 0.95 };
  }
  x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  let maxY = 0;
  for (let y = 0; y < h; y += 1) {
    for (let i = 0; i < w; i += 1) {
      if ((d[(y * w + i) * 4 + 3] ?? 0) > 40) {
        maxY = y;
      }
    }
  }
  let sx = 0;
  let n = 0;
  for (let y = Math.max(0, maxY - 5); y <= maxY; y += 1) {
    for (let i = 0; i < w; i += 1) {
      if ((d[(y * w + i) * 4 + 3] ?? 0) > 80) {
        sx += i;
        n += 1;
      }
    }
  }
  return { x: n ? sx / n / w : 0.5, y: (maxY + 0.5) / h };
}

interface PreparedSpriteData {
  img: HTMLImageElement;
  W: number;
  H: number;
  eyes: BuddyRigEye[];
  head: { x: number; y: number };
  weights: Float32Array;
  mask: TexImageSource | null;
  foot?: { x: number; y: number };
}

interface SpriteEntry {
  d: PreparedSpriteData;
  tex: WebGLTexture | null;
  mask: WebGLTexture | null;
  w: WebGLBuffer | null;
}

interface LoadedForm {
  id: string;
  look: FormLook;
  layout: FormLayoutSpec;
  char: SpriteEntry;
  plateImg?: HTMLImageElement;
  plate: WebGLTexture | null;
  plateSoft: WebGLTexture | null;
  cheer?: Promise<SpriteEntry | null>;
  hurt?: Promise<SpriteEntry | null>;
}

interface PlateRect {
  x: number;
  y: number;
  W: number;
  H: number;
  cover?: boolean;
}

interface ProgramLocations {
  uniforms: Record<string, WebGLUniformLocation | null>;
  aP: number;
  aUV: number;
  aW: number;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.crossOrigin = "anonymous";
    img.addEventListener("load", () => resolve(img));
    img.addEventListener("error", () => reject(new Error(`failed to load image: ${src}`)));
    img.src = src;
  });
}

async function prepareSprite(src: string, rig: BuddyRigLike | null): Promise<PreparedSpriteData> {
  if (rig?.prepare) {
    try {
      const d = await rig.prepare(src);
      const w = new Float32Array(d.weights);
      const hx = d.head?.x ?? 0.35;
      const side = hx > 0.5 ? -1 : 1;
      for (let gy = 0; gy <= FORM_GRID_Y; gy += 1) {
        for (let gx = 0; gx <= FORM_GRID_X; gx += 1) {
          const u = gx / FORM_GRID_X;
          const v = gy / FORM_GRID_Y;
          const o = (gy * (FORM_GRID_X + 1) + gx) * 3;
          const far = side > 0 ? u - hx : hx - u;
          w[o + 1] = clamp((far - 0.3) / 0.45) ** 1.5 * smoothstep(0.15, 0.45, v);
        }
      }
      return {
        img: d.img,
        W: d.W,
        H: d.H,
        eyes: d.eyes || [],
        head: d.head || { x: 0.35, y: 0.3 },
        weights: w,
        mask: d.mask ?? null,
      };
    } catch {
      // Fall back to flat Gaussian weights if rig preparation fails.
    }
  }
  const img = await loadImage(src);
  const W = img.naturalWidth || 1;
  const H = img.naturalHeight || 1;
  const w = new Float32Array((FORM_GRID_X + 1) * (FORM_GRID_Y + 1) * 3);
  for (let gy = 0; gy <= FORM_GRID_Y; gy += 1) {
    for (let gx = 0; gx <= FORM_GRID_X; gx += 1) {
      const o = (gy * (FORM_GRID_X + 1) + gx) * 3;
      w[o] = Math.exp(
        -(((gx / FORM_GRID_X - 0.35) / 0.26) ** 2 + ((gy / FORM_GRID_Y - 0.3) / 0.6) ** 2) * 1.4,
      );
    }
  }
  return { img, W, H, eyes: [], head: { x: 0.35, y: 0.3 }, weights: w, mask: null };
}

class FormStageRenderer {
  readonly host: HTMLElement;
  readonly id: string;
  readonly opts: FormStageMountOptions;
  readonly mode: FormStageMode;
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGLRenderingContext;
  readonly doc: Document;
  readonly winRef: Window;
  readonly getGame: () => FormStageGameBridge | null;
  readonly getRig: () => BuddyRigLike | null;
  readonly pPlate: WebGLProgram;
  readonly pChar: WebGLProgram;
  readonly lp: ProgramLocations;
  readonly lc: ProgramLocations;
  readonly pSoft?: WebGLProgram;
  readonly ls?: ProgramLocations;
  readonly dummy: WebGLTexture | null = null;
  readonly bg?: HTMLDivElement;
  readonly quad: WebGLBuffer | null;
  uvBuf: WebGLBuffer | null = null;
  idxBuf: WebGLBuffer | null = null;
  count = 0;
  readonly forms = new Map<string, Promise<LoadedForm>>();
  readonly textures = new Map<string, Promise<SpriteEntry>>();
  readonly s = {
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
    shake: 0,
    shakeT: 0,
    warm: 0,
    cool: 0,
    rim: 0,
  };
  readonly pointer = { x: 0, y: 0, tx: 0, ty: 0, at: 0 };
  pose: SpriteEntry | null = null;
  poseFrom = 0;
  poseUntil = 0;
  tr: {
    from: LoadedForm;
    to: LoadedForm;
    at: number;
    dur: number;
    resolve: () => void;
  } | null = null;
  t = 0;
  last = 0;
  raf = 0;
  visible = true;
  dead = false;
  cw = 2;
  ch = 2;
  nextBlink = performance.now() + 1400;
  blinkAt = 0;
  still: boolean;
  cur?: LoadedForm;
  ready: Promise<FormStageRenderer>;
  ro?: ResizeObserver;
  io?: IntersectionObserver;
  onMove: (e: PointerEvent) => void;
  onPoke: () => void;
  onVis: () => void;

  constructor(
    host: HTMLElement,
    id: string,
    opts: FormStageMountOptions,
    deps: {
      doc: Document;
      winRef: Window;
      getGame: () => FormStageGameBridge | null;
      getRig: () => BuddyRigLike | null;
    },
  ) {
    this.host = host;
    this.id = id;
    this.opts = opts;
    this.doc = deps.doc;
    this.winRef = deps.winRef;
    this.getGame = deps.getGame;
    this.getRig = deps.getRig;
    this.mode = opts.mode === "avatar" ? "avatar" : opts.mode === "camp" ? "camp" : "stage";
    this.canvas = this.doc.createElement("canvas");
    this.canvas.className = `pkfs pkfs--${this.mode}`;
    this.canvas.setAttribute("aria-hidden", "true");
    Object.assign(this.canvas.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      display: "block",
      zIndex: this.mode === "camp" ? "1" : "0",
    });
    const gl = this.canvas.getContext("webgl", {
      premultipliedAlpha: true,
      alpha: true,
      antialias: true,
    });
    if (!gl) {
      throw new Error("no webgl");
    }
    this.gl = gl;
    this.pPlate = this.program(FORM_STAGE_VS_QUAD, FORM_STAGE_FS_PLATE);
    this.pChar = this.program(FORM_STAGE_VS_CHAR, FORM_STAGE_FS_CHAR);
    this.lp = this.locs(this.pPlate);
    this.lc = this.locs(this.pChar);
    if (this.mode === "camp") {
      this.pSoft = this.program(FORM_STAGE_VS_QUAD, FORM_STAGE_FS_SOFT);
      this.ls = this.locs(this.pSoft);
      const px = this.doc.createElement("canvas");
      px.width = 2;
      px.height = 2;
      this.dummy = this.tex(px);
      if (opts.background) {
        this.bg = this.doc.createElement("div");
        this.bg.className = "pkfs-campbg";
        Object.assign(this.bg.style, {
          position: "absolute",
          inset: "0",
          zIndex: "0",
          backgroundRepeat: "no-repeat",
          backgroundImage: `url("${opts.background}")`,
        });
        host.append(this.bg);
      }
    }
    this.quad = this.buf(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]));
    this.grid();
    const reduced =
      typeof this.winRef.matchMedia === "function"
        ? this.winRef.matchMedia("(prefers-reduced-motion: reduce)").matches
        : false;
    this.still = Boolean(opts.still) || reduced;
    host.classList.add("pkfs-host");
    host.append(this.canvas);
    this.onMove = (e) => {
      const r = this.host.getBoundingClientRect();
      if (!r.width) {
        return;
      }
      this.pointer.tx = clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1.4, 1.4);
      this.pointer.ty = clamp(((e.clientY - r.top) / r.height) * 2 - 1, -1.4, 1.4);
      this.pointer.at = performance.now();
      this.kick();
    };
    this.onPoke = () => {
      this.s.vsq += 2.6;
      this.s.tailKick = 1;
      this.kick();
    };
    this.winRef.addEventListener("pointermove", this.onMove, { passive: true });
    this.canvas.addEventListener("pointerdown", this.onPoke);
    this.canvas.style.pointerEvents = opts.poke === false ? "none" : "auto";
    this.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.fail();
    });
    if (typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver(() => {
        this.resize();
        this.kick();
      });
      this.ro.observe(host);
      this.ro.observe(this.canvas);
    }
    if (typeof IntersectionObserver !== "undefined") {
      this.io = new IntersectionObserver(([en]) => {
        if (en) {
          this.visible = en.isIntersecting;
          this.kick();
        }
      });
      this.io.observe(host);
    }
    this.onVis = () => this.kick();
    this.doc.addEventListener("visibilitychange", this.onVis);
    this.resize();
    this.ready = this.load(id).then((f) => {
      this.cur = f;
      this.kick();
      return this;
    });
  }

  program(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) {
        throw new Error("shader alloc failed");
      }
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(s) || "shader compile failed");
      }
      return s;
    };
    const p = gl.createProgram();
    if (!p) {
      throw new Error("program alloc failed");
    }
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(p) || "program link failed");
    }
    return p;
  }

  locs(p: WebGLProgram): ProgramLocations {
    const gl = this.gl;
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    const n = Number(gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)) || 0;
    for (let i = 0; i < n; i += 1) {
      const u = gl.getActiveUniform(p, i);
      if (u) {
        uniforms[u.name] = gl.getUniformLocation(p, u.name);
      }
    }
    return {
      uniforms,
      aP: gl.getAttribLocation(p, "aP"),
      aUV: gl.getAttribLocation(p, "aUV"),
      aW: gl.getAttribLocation(p, "aW"),
    };
  }

  buf(data: ArrayBufferView, type?: number): WebGLBuffer | null {
    const gl = this.gl;
    const b = gl.createBuffer();
    const target = type || gl.ARRAY_BUFFER;
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return b;
  }

  grid(): void {
    const uv: number[] = [];
    const idx: number[] = [];
    for (let y = 0; y <= FORM_GRID_Y; y += 1) {
      for (let x = 0; x <= FORM_GRID_X; x += 1) {
        uv.push(x / FORM_GRID_X, y / FORM_GRID_Y);
      }
    }
    for (let y = 0; y < FORM_GRID_Y; y += 1) {
      for (let x = 0; x < FORM_GRID_X; x += 1) {
        const i = y * (FORM_GRID_X + 1) + x;
        idx.push(i, i + 1, i + FORM_GRID_X + 1, i + 1, i + FORM_GRID_X + 2, i + FORM_GRID_X + 1);
      }
    }
    this.uvBuf = this.buf(new Float32Array(uv));
    this.idxBuf = this.buf(new Uint16Array(idx), this.gl.ELEMENT_ARRAY_BUFFER);
    this.count = idx.length;
  }

  tex(source: TexImageSource): WebGLTexture | null {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  soft(img: HTMLImageElement): HTMLCanvasElement {
    const c = this.doc.createElement("canvas");
    c.width = Math.max(8, img.naturalWidth >> 3);
    c.height = Math.max(8, img.naturalHeight >> 3);
    const x = c.getContext("2d");
    if (x) {
      x.filter = "blur(2px)";
      x.drawImage(img, 0, 0, c.width, c.height);
    }
    return c;
  }

  async sprite(src: string): Promise<SpriteEntry> {
    const existing = this.textures.get(src);
    if (existing) {
      return existing;
    }
    const job = prepareSprite(src, this.getRig()).then((d) => {
      const gl = this.gl;
      const it: SpriteEntry = {
        d,
        tex: this.tex(d.img),
        mask: d.mask ? this.tex(d.mask) : null,
        w: this.buf(d.weights),
      };
      gl.bindTexture(gl.TEXTURE_2D, it.tex);
      return it;
    });
    this.textures.set(src, job);
    return job;
  }

  async load(id: string): Promise<LoadedForm> {
    const existing = this.forms.get(id);
    if (existing) {
      return existing;
    }
    const job = (async () => {
      const g = this.getGame();
      const slot = (s: string) => g?.art?.(`form/${id}/${s}`) ?? null;
      const meta = g?.cache?.manifest?.[`form/${id}/plate`] || {};
      const layout: FormLayoutSpec = meta.layout || {
        char: [0.4, 0.1, 0.5, 0.8],
        w: 1536,
        h: 1024,
      };
      const charSrc = slot("portrait");
      if (!charSrc) {
        throw new Error("no art");
      }
      const charSprite = await this.sprite(charSrc);
      const loaded: LoadedForm = {
        id,
        look: getFormLook(id),
        layout,
        char: charSprite,
        plate: this.dummy,
        plateSoft: this.dummy,
      };
      if (this.mode === "stage") {
        const plateUrl = slot("plate");
        if (!plateUrl) {
          throw new Error("no plate art");
        }
        const plate = await loadImage(plateUrl);
        loaded.plateImg = plate;
        loaded.plate = this.tex(plate);
        loaded.plateSoft = this.tex(this.soft(plate));
      } else if (this.mode === "avatar") {
        for (const poseName of ["cheer", "hurt"] as const) {
          const u = slot(poseName);
          if (u) {
            loaded[poseName] = this.sprite(u).catch(() => null);
          }
        }
      }
      return loaded;
    })();
    this.forms.set(id, job);
    job.catch(() => this.forms.delete(id));
    return job;
  }

  resize(): void {
    const cr = this.canvas.getBoundingClientRect();
    const r = cr.width ? cr : this.host.getBoundingClientRect();
    const dpr = Math.min(2, this.winRef.devicePixelRatio || 1);
    const w = Math.max(2, Math.round(r.width * dpr));
    const h = Math.max(2, Math.round(r.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.cw = w;
    this.ch = h;
  }

  kick(): void {
    if (!this.raf && !this.dead) {
      this.raf = this.winRef.requestAnimationFrame((t) => this.frame(t));
    }
  }

  layout(f: LoadedForm, zoom: number): PlateRect & { cover: boolean } {
    const pw = f.plateImg ? f.plateImg.naturalWidth : f.layout.w;
    const ph = f.plateImg ? f.plateImg.naturalHeight : f.layout.h;
    const c = f.layout.char;
    const cover = Math.max(this.cw / pw, this.ch / ph);
    const fitChar = (this.ch * 0.9) / (c[3] * ph);
    const s = Math.min(cover, fitChar) * zoom;
    const W = pw * s;
    const H = ph * s;
    const cx = (c[0] + c[2] / 2) * W;
    const focus = this.opts.focus ?? f.look.focus;
    let x = this.cw * focus - cx;
    if (W >= this.cw) {
      x = clamp(x, this.cw - W, 0);
    }
    const top = c[1] * H;
    const bottom = (c[1] + c[3]) * H;
    let y = this.ch * 0.5 - (top + bottom) / 2 + this.ch * 0.02;
    if (H >= this.ch) {
      y = clamp(y, this.ch - H, 0);
    }
    return { x, y, W, H, cover: s >= cover * zoom - 1e-6 };
  }

  state(name: FormStageStateName): void {
    const s = this.s;
    const now = performance.now();
    if (name === "cheer") {
      s.vsq -= 3.2;
      s.vLift += 620;
      s.warm = 1;
      s.rim = Math.max(s.rim, 0.7);
      s.tailKick = 1.4;
    } else if (name === "hurt") {
      s.vsq += 3.4;
      s.cool = 1;
      s.shakeT = now;
    }
    if (this.mode === "avatar" && (name === "cheer" || name === "hurt")) {
      const posePromise = this.cur?.[name];
      void Promise.resolve(posePromise).then((it) => {
        if (!it) {
          return;
        }
        this.pose = it;
        this.poseFrom = performance.now();
        this.poseUntil = this.poseFrom + 1500;
        this.kick();
      });
    }
    this.kick();
  }

  async play(fromId: string): Promise<void> {
    const to = this.cur || (await this.ready.then(() => this.cur));
    if (!to || fromId === to.id) {
      return;
    }
    let from: LoadedForm;
    try {
      from = await this.load(fromId);
    } catch {
      return;
    }
    this.cur = from;
    await this.transform(to.id);
  }

  async transform(id: string): Promise<void> {
    if (id === this.cur?.id) {
      return;
    }
    let next: LoadedForm;
    try {
      next = await this.load(id);
    } catch {
      return;
    }
    if (this.still || this.mode !== "stage" || !this.cur) {
      this.cur = next;
      this.kick();
      return;
    }
    const from = this.cur;
    await new Promise<void>((resolve) => {
      this.tr = { from, to: next, at: performance.now(), dur: 2000, resolve };
      this.kick();
    });
    this.cur = next;
  }

  step(dt: number, now: number): void {
    const s = this.s;
    const p = this.pointer;
    const idle = now - p.at > 2600;
    const gx = idle ? Math.sin(now / 2300) * 0.25 : p.tx;
    const gy = idle ? Math.cos(now / 3100) * 0.15 : p.ty;
    p.x += (gx - p.x) * Math.min(1, dt * 3);
    p.y += (gy - p.y) * Math.min(1, dt * 3);
    const spring = (
      k: "hx" | "hy" | "theta" | "sq",
      v: "vhx" | "vhy" | "vTheta" | "vsq",
      target: number,
      stiff: number,
      damp: number,
    ) => {
      const a = (target - s[k]) * stiff - s[v] * damp;
      s[v] += a * dt;
      s[k] += s[v] * dt;
    };
    const f = this.cur?.char?.d;
    const facing = f ? (f.head.x > 0.5 ? 1 : -1) : -1;
    spring("hx", "vhx", p.x * 7 * (this.mode === "avatar" ? 0.6 : 1), 60, 11);
    spring("hy", "vhy", p.y * 3.5, 60, 11);
    spring("theta", "vTheta", p.y * 0.035 * facing, 50, 10);
    spring("sq", "vsq", 0, 140, 9);
    s.vLift -= 2600 * dt;
    s.lift += s.vLift * dt;
    if (s.lift <= 0) {
      if (s.vLift < -200) {
        s.vsq += 1.6;
      }
      s.lift = 0;
      s.vLift = 0;
    }
    s.hair += dt;
    s.tailPh += dt * (1.1 + s.tailKick * 4);
    s.tailKick = Math.max(0, s.tailKick - dt * 1.2);
    s.warm = Math.max(0, s.warm - dt * 1.4);
    s.cool = Math.max(0, s.cool - dt * 1.2);
    s.rim = Math.max(this.tr ? s.rim : 0, s.rim - dt * 1.1);
    s.shake =
      s.shakeT && now - s.shakeT < 420
        ? Math.sin((now - s.shakeT) * 0.06) * 7 * (1 - (now - s.shakeT) / 420)
        : 0;
    if (now >= this.nextBlink && !this.blinkAt) {
      this.blinkAt = now;
    }
    if (this.blinkAt) {
      const k = (now - this.blinkAt) / 170;
      s.blink = k < 1 ? Math.sin(k * Math.PI) : 0;
      if (k >= 1) {
        this.blinkAt = 0;
        this.nextBlink = now + 2200 + Math.random() * 3600;
      }
    }
  }

  frame(now: number): void {
    this.raf = 0;
    if (this.dead || !this.host.isConnected) {
      if (!this.host.isConnected) {
        this.destroy();
      }
      return;
    }
    if (this.doc.hidden || !this.visible) {
      return;
    }
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0.016);
    this.last = now;
    this.t += dt;
    if (!this.still) {
      this.step(dt, now);
    }
    if (this.cur) {
      this.draw(now);
    }
    if (!this.still || this.tr) {
      this.raf = this.winRef.requestAnimationFrame((t) => this.frame(t));
    }
  }

  drawChar(
    it: SpriteEntry | null | undefined,
    rect: RectBox,
    alpha: number,
    extra: {
      rim?: number;
      dissolve?: number;
      rimC?: RgbTuple;
      mul?: RgbTuple;
      fire?: number;
      fireDir?: Vec2Tuple;
      fireC?: RgbTuple;
      water?: number;
      waterY?: number;
    } = {},
  ): void {
    if (!it || alpha <= 0 || !this.cur) {
      return;
    }
    const gl = this.gl;
    const L = this.lc.uniforms;
    const s = this.s;
    const d = it.d;
    gl.useProgram(this.pChar);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
    gl.enableVertexAttribArray(this.lc.aUV);
    gl.vertexAttribPointer(this.lc.aUV, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, it.w);
    gl.enableVertexAttribArray(this.lc.aW);
    gl.vertexAttribPointer(this.lc.aW, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    const k = rect.w / d.W;
    gl.uniform2f(L.uImg ?? null, d.W, d.H);
    gl.uniform4f(
      L.uRect ?? null,
      -1 + (2 * rect.x) / this.cw,
      1 - (2 * rect.y) / this.ch,
      (2 * rect.w) / this.cw,
      (2 * rect.h) / this.ch,
    );
    gl.uniform2f(L.uPivot ?? null, d.head.x * d.W, Math.min(0.92, d.head.y + 0.34) * d.H);
    gl.uniform1f(L.uTheta ?? null, s.theta);
    gl.uniform2f(L.uHead ?? null, (s.hx / k) * 0.5, (s.hy / k) * 0.5);
    gl.uniform1f(L.uBreath ?? null, (Math.sin(this.t * Math.PI * 2 * 0.27) * 0.5 + 0.5) * 0.016);
    const tail = (6 / k) * 0.5 + ((s.tailKick * 7) / k) * 0.5;
    gl.uniform2f(L.uTail ?? null, Math.sin(s.tailPh) * tail, Math.cos(s.tailPh * 0.9) * tail * 0.5);
    gl.uniform2f(L.uHair ?? null, (s.warm * 1.4) / k, 1.3 / k);
    gl.uniform1f(L.uT ?? null, this.t);
    gl.uniform2f(L.uSquash ?? null, 1 - s.sq * 0.05, 1 + s.sq * 0.07);
    gl.uniform1f(L.uLift ?? null, (s.lift * 0.12) / k);
    gl.uniform1f(L.uShake ?? null, (s.shake / k) * 0.6);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, it.tex);
    gl.uniform1i(L.uTex ?? null, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, it.mask || it.tex);
    gl.uniform1i(L.uMask ?? null, 1);
    gl.uniform1f(L.uHasMask ?? null, it.mask ? 1 : 0);
    const eye = (i: number): BuddyRigEye => d.eyes[i] || { box: [0, 0, 0, 0], lid: [1, 1, 1] };
    gl.uniform4fv(L.uEyeA ?? null, eye(0).box);
    gl.uniform4fv(L.uEyeB ?? null, eye(1).box);
    gl.uniform3fv(L.uLidA ?? null, eye(0).lid);
    gl.uniform3fv(L.uLidB ?? null, eye(1).lid);
    gl.uniform1f(L.uBlink ?? null, s.blink);
    gl.uniform1f(L.uAlpha ?? null, alpha);
    gl.uniform1f(L.uRim ?? null, extra.rim ?? s.rim);
    gl.uniform1f(L.uDissolve ?? null, extra.dissolve || 0);
    gl.uniform1f(L.uWarm ?? null, s.warm);
    gl.uniform1f(L.uCool ?? null, s.cool);
    gl.uniform3fv(L.uRimC ?? null, extra.rimC || this.cur.look.c1);
    gl.uniform2f(L.uTexel ?? null, 1 / d.W, 1 / d.H);
    const mul = extra.mul || [1, 1, 1];
    gl.uniform3f(L.uMul ?? null, mul[0], mul[1], mul[2]);
    gl.uniform1f(L.uFire ?? null, extra.fire || 0);
    const fd = extra.fireDir || [0, 0];
    const fc = extra.fireC || [1, 0.5, 0.16];
    gl.uniform2f(L.uFireDir ?? null, fd[0], fd[1]);
    gl.uniform3f(L.uFireC ?? null, fc[0], fc[1], fc[2]);
    gl.uniform1f(L.uWater ?? null, extra.water || 0);
    gl.uniform1f(L.uWaterY ?? null, extra.waterY || 0);
    gl.uniform2f(L.uRes ?? null, this.cw, this.ch);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0);
  }

  drawPlate(
    a: LoadedForm,
    b: LoadedForm,
    mix: number,
    extra: {
      rect: PlateRect;
      front?: boolean;
      focus?: number;
      flash?: number;
      lift?: number;
      feather?: boolean;
      dim?: number;
      amb?: number;
      clip?: boolean;
    },
  ): void {
    const gl = this.gl;
    const L = this.lp.uniforms;
    gl.useProgram(this.pPlate);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(this.lp.aP);
    gl.vertexAttribPointer(this.lp.aP, 2, gl.FLOAT, false, 0, 0);
    const r = extra.rect;
    gl.uniform4f(
      L.uRect ?? null,
      -1 + (2 * r.x) / this.cw,
      1 - (2 * r.y) / this.ch,
      (2 * r.W) / this.cw,
      (2 * r.H) / this.ch,
    );
    const bind = (u: number, t: WebGLTexture | null, loc: WebGLUniformLocation | null) => {
      gl.activeTexture(gl.TEXTURE0 + u);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(loc, u);
    };
    bind(0, a.plate, L.uA ?? null);
    bind(1, a.plateSoft, L.uAs ?? null);
    bind(2, b.plate, L.uB ?? null);
    bind(3, b.plateSoft, L.uBs ?? null);
    gl.uniform1f(L.uMixP ?? null, mix);
    gl.uniform1f(L.uT ?? null, this.t);
    gl.uniform1f(L.uFront ?? null, extra.front ? 1 : 0);
    gl.uniform1f(L.uFocus ?? null, extra.focus ?? 0.38);
    gl.uniform1f(L.uFlash ?? null, extra.flash || 0);
    gl.uniform1f(L.uLift ?? null, extra.lift || 0);
    gl.uniform1f(L.uFeather ?? null, extra.feather ? 1 : 0);
    gl.uniform1f(L.uDim ?? null, extra.dim ?? 1);
    gl.uniform1f(L.uAmb ?? null, extra.amb ?? 1);
    gl.uniform1f(L.uClip ?? null, extra.clip ? 1 : 0);
    gl.uniform1f(L.uAspect ?? null, r.W / r.H);
    gl.uniform1f(L.uKind ?? null, a.look.kind);
    gl.uniform2fv(L.uSrc ?? null, a.look.src);
    gl.uniform3fv(L.uC1 ?? null, a.look.c1);
    gl.uniform3fv(L.uC2 ?? null, a.look.c2);
    gl.uniform1f(L.uKindB ?? null, b.look.kind);
    gl.uniform2fv(L.uSrcB ?? null, b.look.src);
    gl.uniform3fv(L.uC1B ?? null, b.look.c1);
    gl.uniform3fv(L.uC2B ?? null, b.look.c2);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  charRect(f: LoadedForm, plate: PlateRect): RectBox {
    const c = f.layout.char;
    return {
      x: plate.x + c[0] * plate.W,
      y: plate.y + c[1] * plate.H,
      w: c[2] * plate.W,
      h: c[3] * plate.H,
    };
  }

  draw(now: number): void {
    const gl = this.gl;
    gl.viewport(0, 0, this.cw, this.ch);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (this.mode === "avatar") {
      this.drawAvatar(now);
      return;
    }
    if (this.mode === "camp") {
      this.drawCamp();
      return;
    }
    if (!this.cur) {
      return;
    }
    const tr = this.tr;
    let k = 0;
    if (tr) {
      k = clamp((now - tr.at) / tr.dur);
      if (k >= 1) {
        this.tr = null;
        this.cur = tr.to;
        tr.resolve();
      }
    }
    const from = tr ? tr.from : this.cur;
    const to = tr ? tr.to : this.cur;
    const push = tr ? 1 + 0.035 * Math.sin(Math.PI * k) : 1;
    const p = this.pointer;
    const drift = Math.sin(this.t * 0.21) * 0.5;
    const base = this.layout(to, 1.06 * push);
    const plateR = { ...base, x: base.x - p.x * 9 - drift * 4, y: base.y - p.y * 6 };
    const mix = tr ? smoothstep(0.35, 0.62, k) : 0;
    const flash = tr ? Math.exp(-(((k - 0.47) / 0.05) ** 2)) * 0.32 : 0;
    const lift = tr ? Math.sin(Math.PI * clamp(k / 0.9)) : 0;
    if (!base.cover) {
      const sc = Math.max(this.cw / base.W, this.ch / base.H) * 1.08;
      const BW = base.W * sc;
      const BH = base.H * sc;
      this.drawPlate(from, to, mix, {
        rect: { x: (this.cw - BW) / 2 - p.x * 5, y: (this.ch - BH) / 2, W: BW, H: BH },
        focus: 1,
        dim: 0.62,
        amb: 0,
      });
    }
    this.drawPlate(from, to, mix, { rect: plateR, flash, lift, feather: !base.cover });
    const fg = { ...base, x: base.x - p.x * 18 - drift * 7, y: base.y - p.y * 10 };
    if (tr) {
      const out = smoothstep(0.12, 0.5, k);
      const inn = 1 - smoothstep(0.45, 0.9, k);
      this.s.rim = Math.max(this.s.rim, Math.sin(Math.PI * clamp(k * 1.1)));
      const fb = this.layout(from, 1.06 * push);
      if (k < 0.55) {
        this.drawChar(
          from.char,
          this.charRect(from, { ...fb, x: fb.x - p.x * 18 - drift * 7, y: fb.y - p.y * 10 }),
          1,
          { dissolve: out, rimC: to.look.c1 },
        );
      }
      if (k > 0.42) {
        this.drawChar(to.char, this.charRect(to, fg), 1, { dissolve: inn, rimC: to.look.c1 });
      }
    } else {
      this.drawChar(this.cur.char, this.charRect(this.cur, fg), 1);
    }
    gl.blendFunc(gl.ONE, gl.ONE);
    const front = { ...base, x: base.x - p.x * 30 - drift * 12, y: base.y - p.y * 16 };
    this.drawPlate(from, to, mix, { rect: front, front: true });
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  drawAvatar(now: number): void {
    if (!this.cur) {
      return;
    }
    const it = this.cur.char;
    const d = it.d;
    const pad = 0.06;
    const top = 0.14;
    const fit = (dd: PreparedSpriteData): RectBox => {
      const sc = Math.min((this.cw * (1 - pad * 2)) / dd.W, (this.ch * (1 - top - 0.02)) / dd.H);
      const w = dd.W * sc;
      const h = dd.H * sc;
      return {
        x: (this.cw - w) / 2 - this.pointer.x * 3,
        y: this.ch - h - this.ch * 0.02,
        w,
        h,
      };
    };
    let pm = 0;
    if (this.pose) {
      const a = (now - this.poseFrom) / 180;
      const b = (this.poseUntil - now) / 260;
      pm = clamp(Math.min(a, b));
      if (now > this.poseUntil) {
        this.pose = null;
        pm = 0;
      }
    }
    if (pm < 1) {
      this.drawChar(it, fit(d), 1 - pm);
    }
    if (pm > 0 && this.pose) {
      this.drawChar(this.pose, fit(this.pose.d), pm);
    }
  }

  applyBg(winFrame: CampFrameResult): void {
    const b = this.bg;
    if (!b) {
      return;
    }
    const w = Math.max(winFrame.w, 0.001);
    const h = Math.max(winFrame.h, 0.001);
    b.style.backgroundSize = `${(100 / w).toFixed(3)}% ${(100 / h).toFixed(3)}%`;
    const px = w >= 0.999 ? 0 : (winFrame.x / (1 - w)) * 100;
    const py = h >= 0.999 ? 0 : (winFrame.y / (1 - h)) * 100;
    b.style.backgroundPosition = `${px.toFixed(2)}% ${py.toFixed(2)}%`;
  }

  drawBlob(r: RectBox, kind: number, color: [number, number, number, number]): void {
    if (!this.pSoft || !this.ls) {
      return;
    }
    const gl = this.gl;
    const L = this.ls.uniforms;
    gl.useProgram(this.pSoft);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(this.ls.aP);
    gl.vertexAttribPointer(this.ls.aP, 2, gl.FLOAT, false, 0, 0);
    gl.uniform4f(
      L.uRect ?? null,
      -1 + (2 * r.x) / this.cw,
      1 - (2 * r.y) / this.ch,
      (2 * r.w) / this.cw,
      (2 * r.h) / this.ch,
    );
    gl.uniform4f(L.uColor ?? null, color[0], color[1], color[2], color[3]);
    gl.uniform1f(L.uKind ?? null, kind);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  drawCamp(): void {
    const place = this.opts.place;
    const scene = this.opts.scene || { w: 1536, h: 1024 };
    if (!place || !this.cur?.char) {
      return;
    }
    const winFrame = frameCamp(place, this.cur.id, this.cw, this.ch, scene.w, scene.h);
    this.applyBg(winFrame);
    const d = this.cur.char.d;
    if (!d.foot) {
      d.foot = footAnchor(d.img, this.doc);
    }
    const spec = winFrame.spec;
    const sceneH = this.ch / Math.max(winFrame.h, 0.001);
    const ch = (spec.height / Math.max(winFrame.h, 0.001)) * this.ch;
    const cw = ch * (d.W / d.H);
    const grade = campGrade(place, this.cur.id, Boolean(this.opts.night));
    const slot = (this.opts.night ? place.night : place.day) || {};
    const sh = slot.shadow || {
      dx: 0,
      dy: 0,
      sx: 0.6,
      sy: 0.14,
      alpha: 0.25,
      color: [0, 0, 0] as RgbTuple,
    };
    let rect: RectBox;
    let waterY = 0;
    if (spec.water) {
      const cx = (((spec.x ?? winFrame.stand[0]) - winFrame.x) / winFrame.w) * this.cw;
      const cy = (((spec.y ?? winFrame.stand[1]) - winFrame.y) / winFrame.h) * this.ch;
      rect = {
        x: cx - cw * (spec.anchorX ?? 0.58),
        y: cy - ch * (spec.anchorY ?? 0.42),
        w: cw,
        h: ch,
      };
      waterY = rect.y + ch * (spec.waterAt ?? 0.5);
    } else {
      const hover = (spec.hover || 0) * sceneH;
      const bob = spec.bob && !this.still ? Math.sin(this.t * 1.7) * spec.bob * sceneH : 0;
      const fx = ((winFrame.stand[0] - winFrame.x) / winFrame.w) * this.cw;
      const footY = ((winFrame.stand[1] - winFrame.y) / winFrame.h) * this.ch;
      rect = {
        x: fx - cw * d.foot.x,
        y: footY - ch * d.foot.y - hover - bob + ch * 0.01,
        w: cw,
        h: ch,
      };
      const groundY = footY + sh.dy * sceneH;
      const sw = cw * sh.sx;
      const she = Math.max(6, cw * sh.sy);
      const shadow: RectBox = {
        x: fx + sh.dx * sceneH - sw / 2,
        y: groundY - she / 2,
        w: sw,
        h: she,
      };
      const col = sh.color || [0, 0, 0];
      this.drawBlob(shadow, 0, [col[0], col[1], col[2], (sh.alpha || 0.25) * (spec.shadow ?? 1)]);
    }
    const extra: Parameters<FormStageRenderer["drawChar"]>[3] = {
      mul: grade.mul,
      fire: grade.fire,
      fireDir: grade.fireDir,
      fireC: grade.fireC,
    };
    if (spec.water) {
      extra.water = 1;
      extra.waterY = waterY;
    }
    this.drawChar(this.cur.char, rect, 1, extra);
    if (spec.water) {
      const cx = rect.x + rect.w / 2;
      for (let i = 0; i < 3; i += 1) {
        const p = (this.t * 0.18 + i / 3) % 1;
        const rw = rect.w * (0.45 + p * 0.85);
        const rh = rw * 0.22;
        this.drawBlob({ x: cx - rw / 2, y: waterY - rh * 0.35, w: rw, h: rh }, 1, [
          0.7,
          0.9,
          1,
          0.2 * (1 - p),
        ]);
      }
    }
    const gl = this.gl;
    gl.blendFunc(gl.ONE, gl.ONE);
    const aura: PlateRect = {
      x: rect.x - rect.w * 0.12,
      y: rect.y - rect.h * 0.06,
      W: rect.w * 1.24,
      H: rect.h * 1.12,
    };
    this.drawPlate(this.cur, this.cur, 0, { rect: aura, front: true, clip: true, amb: 1 });
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  fail(): void {
    this.dead = true;
    this.opts.onFail?.();
  }

  destroy(): void {
    this.dead = true;
    this.winRef.cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.winRef.removeEventListener("pointermove", this.onMove);
    this.doc.removeEventListener("visibilitychange", this.onVis);
    this.ro?.disconnect();
    this.io?.disconnect();
    this.bg?.remove();
    this.canvas.remove();
    this.host.classList.remove("pkfs-host");
    if (this.tr) {
      this.tr.resolve();
      this.tr = null;
    }
  }
}

export function createStudyGameFormStage(
  options: StudyGameFormStageOptions = {},
): StudyGameFormStageApi {
  const doc = options.document ?? (typeof document !== "undefined" ? document : undefined);
  const winRef = options.window ?? (typeof window !== "undefined" ? window : undefined);
  const getGame = () => options.getGame?.() ?? options.game ?? null;
  const getRig = () => options.getRig?.() ?? options.rig ?? null;

  function has(id: string): boolean {
    const m = getGame()?.cache?.manifest || {};
    return Boolean(m[`form/${id}/plate`] && m[`form/${id}/portrait`]);
  }

  function fallback(
    host: HTMLElement,
    id: string,
    mode: FormStageMode,
    opts: FormStageMountOptions = {},
  ): FormStageController {
    const g = getGame();
    host.classList.add("pkfs-host");
    if (!doc) {
      return {
        ready: Promise.resolve(),
        state: () => undefined,
        transform: async () => undefined,
        destroy: () => host.classList.remove("pkfs-host"),
        still: true,
      };
    }
    if (mode === "camp" && opts.background) {
      const bg = doc.createElement("div");
      Object.assign(bg.style, {
        position: "absolute",
        inset: "0",
        background: `url("${opts.background}") center/cover no-repeat`,
      });
      const img = doc.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.className = "pkfs-still pkfs-still--camp";
      img.src = g?.portrait?.(id) || "";
      host.append(bg, img);
      return {
        ready: Promise.resolve(),
        state: () => undefined,
        transform: async () => undefined,
        destroy: () => {
          bg.remove();
          img.remove();
          host.classList.remove("pkfs-host");
        },
        id,
        still: true,
      };
    }
    const img = doc.createElement("img");
    img.alt = "";
    img.decoding = "async";
    img.className = `pkfs-still pkfs-still--${mode}`;
    img.src = (mode === "stage" ? g?.art?.(`form/${id}/ult`) : null) || g?.portrait?.(id) || "";
    host.append(img);
    let currentId = id;
    return {
      ready: Promise.resolve(),
      state: () => undefined,
      transform: async (nid: string) => {
        currentId = nid;
        img.src =
          (mode === "stage" ? g?.art?.(`form/${nid}/ult`) : null) || g?.portrait?.(nid) || img.src;
      },
      destroy: () => {
        img.remove();
        host.classList.remove("pkfs-host");
      },
      get id() {
        return currentId;
      },
      still: true,
    };
  }

  function mount(
    host: HTMLElement,
    id: string,
    opts: FormStageMountOptions = {},
  ): FormStageController {
    const mode: FormStageMode =
      opts.mode === "avatar" ? "avatar" : opts.mode === "camp" ? "camp" : "stage";
    if (
      !doc ||
      !winRef ||
      !has(id) ||
      doc.documentElement.matches("[data-pinkie-lite], [data-pinkie-lite-mode]")
    ) {
      return fallback(host, id, mode, opts);
    }
    let st: FormStageRenderer;
    try {
      st = new FormStageRenderer(host, id, opts, { doc, winRef, getGame, getRig });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      options.onError?.(`stage ${msg}`);
      return fallback(host, id, mode, opts);
    }
    let fb: FormStageController | null = null;
    const ctl: FormStageController = {
      ready: st.ready.catch(() => {
        st.destroy();
        fb = fallback(host, id, mode, opts);
      }),
      state: (n) => (fb || st).state(n),
      transform: (nid) => (fb || st).transform(nid),
      play: (fromId) => (fb ? Promise.resolve() : st.play(fromId)),
      destroy: () => (fb || st).destroy(),
      get id() {
        return fb?.id || st.cur?.id || id;
      },
      get still() {
        return fb ? true : st.still;
      },
    };
    return ctl;
  }

  return {
    has,
    mount,
    tone: getFormTone,
    look: getFormLook,
    frameCamp,
    campGrade,
    LOOK: FORM_LOOK,
  };
}
