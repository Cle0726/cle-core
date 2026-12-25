// Control UI port of the legacy laolao-mode-transition-fx.js 2D canvas
// particle layer: the shape primitives (`drawBalloon` ... `drawDoneBit`) and
// the per-mode `FX.*` painters, driven by the seeded field from
// `makeParticles`. The ctx is in CSS pixels. Scene points the legacy
// `toScreen` share the exact image-space projection used by the WebGL
// character and background layers.
import {
  clamp,
  easeInOutCubic,
  easeInQuad,
  easeOutBack,
  easeOutCubic,
  lerp,
  smooth,
  makeParticles,
  TRANSITION_MODES,
  type TransitionMode,
  type TransitionModeId,
  type TransitionMotionState,
} from "./mode-transition-fx.ts";

export type TransitionParticleList = ReturnType<typeof makeParticles>;

export interface TransitionParticleFrame {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  t: number;
  hopT: number;
  readyAt: number | null;
  anchor: readonly [number, number];
  particles: TransitionParticleList;
  imageSize: { w: number; h: number };
  motion: TransitionMotionState & { zoom: number; panX: number };
  doneOrigin: Point | null;
}

type ChatParticles = Extract<TransitionParticleList, { balloons: unknown }>;
type ProjectParticles = Extract<TransitionParticleList, { boing: unknown }>;
type ThinkingParticles = Extract<TransitionParticleList, { chain: unknown }>;
type LearningParticles = Extract<TransitionParticleList, { noteStars: unknown }>;
type UnrestrictedParticles = Extract<TransitionParticleList, { streamers: unknown }>;
type DoneBurstParticle = TransitionParticleList["doneBurst"][number];

interface RainParticle {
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

interface Point {
  x: number;
  y: number;
}

interface ParticleProjection {
  w: number;
  h: number;
  imageSize: TransitionParticleFrame["imageSize"];
  motion: TransitionParticleFrame["motion"];
  mode: TransitionMode;
}

interface Scene extends ParticleProjection {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  t: number;
  pop: number;
  reveal: number;
  hop: number;
  readyAt: number | null;
  anchor: readonly [number, number];
  doneOrigin: Point | null;
}

const TAU = Math.PI * 2;

// ---------- shapes ----------

function drawBalloon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  color: string,
  stringLen = 1.6,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = "rgba(160,90,130,.55)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, s * 1.15);
  ctx.bezierCurveTo(
    -s * 0.3,
    s * 1.6,
    s * 0.3,
    s * (1.2 + stringLen * 0.6),
    0,
    s * (1.15 + stringLen),
  );
  ctx.stroke();
  const g = ctx.createRadialGradient(-s * 0.35, -s * 0.4, s * 0.1, 0, 0, s * 1.15);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.25, color);
  g.addColorStop(1, color);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(0, 0, s * 0.86, s, 0, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-s * 0.12, s * 0.98);
  ctx.lineTo(s * 0.12, s * 0.98);
  ctx.lineTo(0, s * 1.15);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawConfetti(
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

function drawSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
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
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rr = i % 2 === 1 ? r * 0.35 : r;
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Vertex `j` of a five-point star of outer radius `r`, point up, in local coordinates. */
function starVertex(r: number, inner: number, j: number): [number, number] {
  const a = -Math.PI / 2 + (j * Math.PI) / 5;
  const rr = j % 2 === 1 ? r * inner : r;
  return [Math.cos(a) * rr, Math.sin(a) * rr];
}

function starPath(ctx: CanvasRenderingContext2D, r: number, inner = 0.48): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const [x, y] = starVertex(r, inner, i);
    ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawStar5(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rot: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = color;
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.lineWidth = r * 0.25;
  starPath(ctx, r);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawBubble(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  alpha: number,
  stroke = "rgba(168,120,214,.95)",
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.shadowColor = "rgba(150,100,200,.28)";
  ctx.shadowBlur = r * 0.5;
  ctx.shadowOffsetY = r * 0.08;
  ctx.fillStyle = "rgba(255,255,255,.9)";
  ctx.strokeStyle = stroke;
  ctx.lineWidth = Math.max(2.2, r * 0.1);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.stroke();
  ctx.fillStyle = "rgba(214,190,240,.9)";
  ctx.beginPath();
  ctx.ellipse(x - r * 0.36, y - r * 0.38, r * 0.2, r * 0.13, -0.6, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  alpha: number,
  color: string,
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,.9)";
  ctx.beginPath();
  ctx.arc(x - r * 0.4, y - r * 0.4, r * 0.16, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawPaper(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rot: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(Math.cos(rot * 1.7), 1);
  ctx.fillStyle = color;
  ctx.strokeStyle = "rgba(120,80,110,.18)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(-w / 2, -h / 2, w, h, 2.5);
  } else {
    ctx.rect(-w / 2, -h / 2, w, h);
  }
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = "rgba(120,90,130,.28)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 3; i++) {
    const yy = -h / 2 + h * (0.3 + i * 0.2);
    ctx.beginPath();
    ctx.moveTo(-w * 0.3, yy);
    ctx.lineTo(w * (i === 2 ? 0.1 : 0.3), yy);
    ctx.stroke();
  }
  ctx.restore();
}

function drawCheck(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  rot: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.strokeStyle = color;
  ctx.lineWidth = s * 0.28;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(-s * 0.5, 0);
  ctx.lineTo(-s * 0.12, s * 0.38);
  ctx.lineTo(s * 0.55, -s * 0.4);
  ctx.stroke();
  ctx.restore();
}

function drawStreak(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.lineCap = "round";
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(1, color);
  ctx.strokeStyle = g;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.restore();
}

// ---------- "loaded" burst off the progress bar ----------

type DoneKind = "confetti" | "check" | "bubble" | "star" | "streak";

/** What each mode scatters from the progress bar's end once loading completes. */
const DONE_KIND: Record<TransitionModeId, DoneKind> = {
  chat: "confetti",
  project: "check",
  thinking: "bubble",
  learning: "star",
  unrestricted: "streak",
};

const DONE_GRAVITY = 0.0006;

function drawDoneBit(
  ctx: CanvasRenderingContext2D,
  kind: DoneKind,
  x: number,
  y: number,
  p: DoneBurstParticle,
  dt: number,
  alpha: number,
): void {
  const rot = p.rot + p.spin * dt;
  if (kind === "confetti") {
    drawConfetti(ctx, x, y, p.size, rot, p.color, alpha);
  } else if (kind === "check") {
    if (p.alt) {
      drawCheck(ctx, x, y, p.size * 1.5, rot * 0.3, "#59aaa5", alpha);
    } else {
      drawConfetti(ctx, x, y, p.size, rot, p.color, alpha);
    }
  } else if (kind === "bubble") {
    if (p.alt) {
      drawRing(ctx, x, y, p.size * 0.9, alpha, "rgba(185,139,214,.9)");
    } else {
      drawSparkle(ctx, x, y, p.size * 0.8, rot, p.color, alpha);
    }
  } else if (kind === "star") {
    drawStar5(ctx, x, y, p.size * 0.7, rot, p.color, alpha);
  } else if (p.alt) {
    drawStar5(ctx, x, y, p.size * 0.6, rot, p.color, alpha);
  } else {
    drawStreak(ctx, x - Math.cos(p.ang) * 18, y - Math.sin(p.ang) * 18, x, y, 3, p.color, alpha);
  }
}

function paintDoneBurst(scene: Scene, kind: DoneKind, burst: readonly DoneBurstParticle[]): void {
  if (scene.readyAt === null || !scene.doneOrigin) {
    return;
  }
  const dt = scene.t - scene.readyAt;
  if (dt <= 0) {
    return;
  }
  const origin = scene.doneOrigin;
  for (const p of burst) {
    if (dt > p.life) {
      continue;
    }
    const x = origin.x + Math.cos(p.ang) * p.speed * dt;
    const y = origin.y + Math.sin(p.ang) * p.speed * dt + DONE_GRAVITY * dt * dt;
    drawDoneBit(scene.ctx, kind, x, y, p, dt, 1 - clamp((dt - p.life * 0.6) / (p.life * 0.4)));
  }
}

// ---------- scene helpers ----------

// Inverse of the shader's source sampling coordinates: apply character
// motion or depth-dependent background parallax, then the cover crop.
export function projectTransitionPoint(
  scene: ParticleProjection,
  ix: number,
  iy: number,
  layer: "char" | "plate" = "char",
): Point {
  const { mode, motion, imageSize, w, h } = scene;
  const ia = imageSize.w / imageSize.h;
  let u = ix;
  let v = 1 - iy;
  let x: number;
  let y: number;
  if (layer === "char") {
    const qx = (u - mode.anchor[0]) * motion.sx * ia;
    const qy = (v - (1 - mode.anchor[1])) * motion.sy;
    const c = Math.cos(motion.rot);
    const sn = Math.sin(motion.rot);
    u = mode.anchor[0] + (c * qx - sn * qy) / ia;
    v = 1 - mode.anchor[1] + (sn * qx + c * qy) + motion.ty;
    const zc = 1 + (motion.zoom - 1) * mode.charDepth;
    x = 0.5 + (u - 0.5 - motion.panX * mode.charDepth) * zc;
    y = 0.5 + (v - 0.5) * zc;
  } else {
    const depth = lerp(0.35, 1, 1 - smooth(clamp((v - 0.05) / 0.5)));
    const zb = lerp(1, motion.zoom, depth);
    x = 0.5 + (u - 0.5 - motion.panX * depth) * zb;
    y = 0.5 + (v - 0.5) * zb;
  }
  const sa = w / h;
  if (sa > ia) {
    y = (y - 0.5) / (ia / sa) + 0.5;
  } else {
    x = (x - 0.5) / (sa / ia) + 0.5;
  }
  return { x: x * w, y: (1 - y) * h };
}

const toScreen = projectTransitionPoint;

/**
 * Drops each rain particle from above the viewport once `pop + p.at` has
 * passed, swaying sideways as it falls.
 */
function fallRain<P extends RainParticle>(
  scene: Scene,
  rain: readonly P[],
  draw: (x: number, y: number, p: P, dt: number) => void,
): void {
  const { t, w, h, pop } = scene;
  for (const p of rain) {
    const start = pop + p.at;
    const dt = t - start;
    if (dt < 0) {
      continue;
    }
    const y = -20 + p.vy * dt;
    if (y > h + 20) {
      continue;
    }
    draw(p.x * w + Math.sin(p.phase + dt * p.freq) * p.sway, y, p, dt);
  }
}

// ---------- per-mode painters ----------

const STAR_TILT = -0.25; // the drawn star leans slightly

function paintChat(scene: Scene, parts: ChatParticles): void {
  const { ctx, w, h, t, pop, hop } = scene;
  const popAt = { x: w * 0.3, y: h * 0.42 };
  // Before the reveal: the balloon inflates, then pops.
  if (t < pop) {
    const k = easeOutBack(clamp(t / (pop - 40)), 2.4);
    const wob = 1 + 0.05 * Math.sin(t / 22);
    drawBalloon(ctx, popAt.x, popAt.y - 10, 34 * k * wob, "#f06aa6", 0.9);
  } else if (t < pop + 260) {
    const k = (t - pop) / 260;
    ctx.save();
    ctx.strokeStyle = `rgba(240,106,166,${1 - k})`;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      const r0 = 30 + 60 * k;
      const r1 = r0 + 24 * (1 - k);
      ctx.beginPath();
      ctx.moveTo(popAt.x + Math.cos(a) * r0, popAt.y + Math.sin(a) * r0);
      ctx.lineTo(popAt.x + Math.cos(a) * r1, popAt.y + Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.restore();
  }
  for (const p of parts.burst) {
    const dt = t - pop;
    if (dt < 0 || dt > p.life) {
      continue;
    }
    const travel = p.speed * dt * (1 - dt / 4000);
    const x = popAt.x + Math.cos(p.ang) * travel;
    const y = popAt.y + Math.sin(p.ang) * travel + 0.00045 * dt * dt;
    drawConfetti(
      ctx,
      x,
      y,
      p.size,
      p.rot + p.spin * dt,
      p.color,
      1 - clamp((dt - p.life * 0.6) / (p.life * 0.4)),
    );
  }
  fallRain(scene, parts.rain, (x, y, p, dt) =>
    drawConfetti(ctx, x, y, p.size, p.rot + p.spin * dt, p.color, 0.9),
  );
  for (const b of parts.balloons) {
    const dt = t - pop - b.at;
    if (dt < 0) {
      continue;
    }
    const y = h + 60 - b.vy * dt;
    if (y < -120) {
      continue;
    }
    const x = b.x * w + Math.sin(b.phase + dt / 700) * b.sway;
    ctx.save();
    ctx.globalAlpha *= 0.9;
    drawBalloon(ctx, x, y, b.size, b.color);
    ctx.restore();
  }
  // Little sparkles at her feet on landing.
  const land = t - (hop + 520);
  if (land > 0 && land < 700) {
    const foot = toScreen(scene, scene.anchor[0], scene.anchor[1]);
    for (const sp of parts.sparkles) {
      const k = clamp((land - sp.delay) / 500);
      if (k <= 0 || k >= 1) {
        continue;
      }
      const e = easeOutCubic(k);
      drawSparkle(
        ctx,
        foot.x + Math.cos(sp.ang) * sp.dist * e,
        foot.y - 8 + Math.sin(sp.ang) * sp.dist * 0.5 * e,
        sp.size * (1 - k * 0.5),
        k * 2,
        "#fff4b8",
        1 - k,
      );
    }
  }
}

function paintProject(scene: Scene, parts: ProjectParticles): void {
  const { ctx, w, h, t, pop, hop } = scene;
  // Before the reveal: blueprint grid lines draw in from the left and bottom
  // (aligned with the reveal tiles' grid).
  const gridOut = 1 - clamp((t - pop - 200) / 500);
  if (gridOut > 0) {
    ctx.save();
    ctx.strokeStyle = "rgba(89,170,165,.5)";
    ctx.lineWidth = 1;
    ctx.globalAlpha *= gridOut;
    const cols = Math.ceil(w / 64);
    const rows = Math.ceil(h / 64);
    for (let i = 1; i <= cols; i++) {
      const k = easeOutCubic(clamp((t - ((i * 37) % 11) * 11) / (pop + 40)));
      if (k <= 0) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(i * 64, h);
      ctx.lineTo(i * 64, h * (1 - k));
      ctx.stroke();
    }
    for (let j = 1; j <= rows; j++) {
      const k = easeOutCubic(clamp((t - ((j * 29) % 7) * 15) / (pop + 40)));
      if (k <= 0) {
        continue;
      }
      const y = h - j * 64;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w * k, y);
      ctx.stroke();
    }
    ctx.restore();
  }
  fallRain(scene, parts.rain, (x, y, p, dt) =>
    drawConfetti(ctx, x, y, p.size, p.rot + p.spin * dt, p.color, 0.85),
  );
  // As she pops up, the drawer's files fly out with her.
  const out = t - hop - 60;
  const drawer = toScreen(scene, 0.78, 0.7, "plate");
  for (const p of parts.papers) {
    const dt = out - p.delay;
    if (dt < 0 || dt > p.life) {
      continue;
    }
    const x = drawer.x + p.vx * dt;
    const y = drawer.y + p.vy * dt + 0.0011 * dt * dt;
    drawPaper(
      ctx,
      x,
      y,
      p.w,
      p.w * 1.25,
      p.rot + p.spin * dt,
      p.color,
      1 - clamp((dt - p.life * 0.7) / (p.life * 0.3)),
    );
  }
  // The instant she settles: a few "boing" lines over her head.
  const land = t - hop - 300;
  if (land > 0 && land < 420) {
    const k = land / 420;
    const head = toScreen(scene, 0.76, 0.11);
    ctx.save();
    ctx.globalAlpha *= 1 - k;
    ctx.strokeStyle = "#59aaa5";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    for (const b of parts.boing) {
      const r0 = 26 + 30 * easeOutCubic(k);
      const r1 = r0 + 16 * (1 - k);
      ctx.beginPath();
      ctx.moveTo(head.x + Math.cos(b.ang) * r0, head.y + Math.sin(b.ang) * r0);
      ctx.lineTo(head.x + Math.cos(b.ang) * r1, head.y + Math.sin(b.ang) * r1);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function paintThinking(scene: Scene, parts: ThinkingParticles): void {
  const { ctx, w, h, t, pop, hop } = scene;
  // Before the reveal: three thought bubbles rise; the last swells into the cloud.
  const cloud = { x: w * 0.41, y: h * 0.33 };
  for (const [i, [fx, fy, r]] of parts.chain.entries()) {
    const k = clamp((t - i * 120) / 220);
    if (k <= 0) {
      continue;
    }
    const x = i === 2 ? cloud.x : w * fx;
    const y = i === 2 ? cloud.y : h * fy;
    const fadeOut = 1 - clamp((t - pop - 60 * (2 - i)) / 260);
    if (fadeOut <= 0) {
      continue;
    }
    const grow = i === 2 ? 1 + easeInQuad(clamp((t - pop + 120) / 120)) * 0.45 : 1;
    drawBubble(ctx, x, y, r * easeOutBack(k, 2.6) * grow, fadeOut);
  }
  // Slowly rising bubble rings.
  for (const b of parts.rings) {
    const dt = t - pop - b.at;
    if (dt < 0) {
      continue;
    }
    const y = h + 30 - b.vy * dt;
    if (y < -40) {
      continue;
    }
    drawRing(
      ctx,
      b.x * w + Math.sin(b.phase + dt / 800) * b.sway,
      y,
      b.r,
      0.75 * clamp(dt / 300),
      "rgba(185,139,214,.75)",
    );
  }
  // The stars over her head in the picture twinkle.
  const tw = clamp((t - pop - 300) / 400);
  if (tw > 0) {
    for (const [ix, iy, ph] of parts.twinkles) {
      const p = toScreen(scene, ix, iy, "plate");
      const k = 0.5 + 0.5 * Math.sin(t / 260 + ph);
      drawSparkle(ctx, p.x, p.y, 6 + 6 * k, t / 900 + ph, "#fffbe0", tw * (0.35 + 0.65 * k));
    }
  }
  // "Ding": sparks converge on her head, then it lights up.
  const idea = toScreen(scene, 0.645, 0.1);
  const sinceHop = t - hop;
  if (sinceHop > -260 && sinceHop < 0) {
    const k = easeInQuad(clamp((sinceHop + 260) / 260));
    for (const p of parts.converge) {
      drawSparkle(
        ctx,
        idea.x + Math.cos(p.ang) * p.dist * (1 - k),
        idea.y + Math.sin(p.ang) * p.dist * (1 - k),
        p.size,
        p.ang + k * 3,
        "#fff4b8",
        0.4 + 0.6 * k,
      );
    }
  }
  if (sinceHop >= 0 && sinceHop < 700) {
    const k = sinceHop / 700;
    ctx.save();
    ctx.globalAlpha *= 1 - k;
    const g = ctx.createRadialGradient(idea.x, idea.y, 0, idea.x, idea.y, 70);
    g.addColorStop(0, "rgba(255,250,214,.95)");
    g.addColorStop(1, "rgba(255,250,214,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(idea.x, idea.y, 70 * (0.6 + 0.4 * easeOutCubic(k)), 0, TAU);
    ctx.fill();
    ctx.restore();
    drawSparkle(
      ctx,
      idea.x,
      idea.y,
      26 * easeOutBack(clamp(sinceHop / 260), 2.2) * (1 - k * 0.4),
      k * 1.2,
      "#ffffff",
      1 - easeInQuad(k),
    );
    drawRing(ctx, idea.x, idea.y, 18 + 60 * easeOutCubic(k), (1 - k) * 0.8, "rgba(255,214,120,.9)");
    for (const p of parts.idea) {
      drawSparkle(
        ctx,
        idea.x + Math.cos(p.ang) * p.speed * sinceHop,
        idea.y + Math.sin(p.ang) * p.speed * sinceHop,
        p.size * (1 - k),
        p.ang + k * 4,
        p.color,
        1 - k,
      );
    }
  }
}

function paintLearning(scene: Scene, parts: LearningParticles): void {
  const { ctx, w, h, t, pop, hop } = scene;
  // Before the reveal: a glowing pen tip draws the star, which then unfolds.
  const origin = { x: w * 0.43, y: h * 0.37 };
  if (t < pop + 120) {
    const k = easeInOutCubic(clamp(t / (pop - 40)));
    const radius = 56;
    const inner = 0.52;
    ctx.save();
    ctx.translate(origin.x, origin.y);
    ctx.rotate(STAR_TILT);
    ctx.globalAlpha *= 1 - clamp((t - pop) / 120);
    ctx.strokeStyle = "#f4c66d";
    ctx.lineWidth = 4;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    starPath(ctx, radius, inner);
    const len =
      10 *
      Math.hypot(
        radius - radius * inner * Math.cos(Math.PI / 5),
        radius * inner * Math.sin(Math.PI / 5),
      );
    ctx.setLineDash([len * k, len]);
    ctx.stroke();
    ctx.setLineDash([]);
    if (k >= 1) {
      ctx.fillStyle = "rgba(255,236,170,.75)";
      ctx.fill();
    }
    ctx.restore();
    if (k < 1) {
      // The pen tip walks along the star's edge.
      const seg = k * 10;
      const i = Math.floor(seg);
      const f = seg - i;
      const [ax, ay] = starVertex(radius, inner, i);
      const [bx, by] = starVertex(radius, inner, i + 1);
      const c = Math.cos(STAR_TILT);
      const sn = Math.sin(STAR_TILT);
      const px = lerp(ax, bx, f);
      const py = lerp(ay, by, f);
      drawSparkle(
        ctx,
        origin.x + c * px - sn * py,
        origin.y + sn * px + c * py,
        9,
        t / 60,
        "#fffbe0",
        1,
      );
    }
  }
  fallRain(scene, parts.rain, (x, y, p, dt) =>
    drawStar5(ctx, x, y, p.size * 0.6, p.rot + p.spin * dt, p.color, 0.85),
  );
  // Drifting pages.
  for (const p of parts.papers) {
    const dt = t - pop - p.at;
    if (dt < 0) {
      continue;
    }
    const x = w + 30 - p.vx * dt;
    if (x < -40) {
      continue;
    }
    const y = p.y * h + Math.sin(p.phase + dt / 600) * p.sway;
    drawPaper(
      ctx,
      x,
      y,
      p.w,
      p.w * 1.3,
      p.rot + p.spin * dt + Math.sin(dt / 500) * 0.4,
      "rgba(255,255,255,.92)",
      0.8,
    );
  }
  // The raised hoof: an "aha" spark at the tip, and little stars hop off the notebook's star.
  const sinceHop = t - hop;
  if (sinceHop > 0 && sinceHop < 700) {
    const k = sinceHop / 700;
    const hoof = toScreen(scene, 0.52, 0.31);
    ctx.save();
    ctx.globalAlpha *= 1 - k;
    const g = ctx.createRadialGradient(hoof.x, hoof.y, 0, hoof.x, hoof.y, 90);
    g.addColorStop(0, "rgba(255,240,170,.9)");
    g.addColorStop(1, "rgba(255,240,170,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(hoof.x, hoof.y, 90 * (0.5 + 0.5 * easeOutCubic(k)), 0, TAU);
    ctx.fill();
    ctx.restore();
    drawRing(ctx, hoof.x, hoof.y, 20 + 70 * easeOutCubic(k), (1 - k) * 0.9, "rgba(244,190,90,.95)");
    for (const p of parts.aha) {
      drawSparkle(
        ctx,
        hoof.x + Math.cos(p.ang) * p.speed * sinceHop,
        hoof.y + Math.sin(p.ang) * p.speed * sinceHop,
        p.size * (1 - k * 0.6),
        p.ang + k * 4,
        "#fff1a8",
        1 - easeInQuad(k),
      );
    }
    const note = toScreen(scene, 0.813, 0.82);
    for (const p of parts.noteStars) {
      const x = note.x + Math.cos(p.ang) * p.speed * sinceHop;
      const y = note.y + Math.sin(p.ang) * p.speed * sinceHop + 0.0005 * sinceHop * sinceHop;
      drawStar5(
        ctx,
        x,
        y,
        p.size * (1 - k * 0.5),
        p.rot + p.spin * sinceHop,
        p.color,
        1 - easeInQuad(k),
      );
    }
  }
}

const METEOR_COLORS = ["#63bfe9", "#f3ca63", "#ef568f"] as const;

function paintUnrestricted(scene: Scene, parts: UnrestrictedParticles): void {
  const { ctx, w, h, t, pop, hop, reveal } = scene;
  // Before the reveal: a rainbow meteor streaks across.
  if (t < pop + 160) {
    const k = easeInOutCubic(clamp(t / pop));
    const y = h * 0.46;
    const head = -60 + (w + 120) * k;
    const fade = 1 - clamp((t - pop) / 160);
    for (const [i, c] of METEOR_COLORS.entries()) {
      const ly = y + (i - 1) * 9;
      drawStreak(ctx, head - 260, ly, head, ly, 8, c, 0.95 * fade);
    }
    drawSparkle(ctx, head + 6, y, 14, t / 40, "#ffffff", fade);
  }
  // Speed lines during the diagonal wipe.
  const sl = t - pop;
  if (sl > 0 && sl < reveal + 300) {
    for (const p of parts.speed) {
      const dt = sl - p.delay;
      if (dt < 0) {
        continue;
      }
      const x = -p.len + p.v * dt;
      const y = p.y * h;
      if (x > w + 20) {
        continue;
      }
      drawStreak(
        ctx,
        x,
        y,
        x + p.len,
        y,
        p.w,
        "rgba(255,255,255,.95)",
        0.8 * (1 - clamp((sl - reveal) / 300)),
      );
    }
  }
  // Curly streamers and star confetti.
  for (const p of parts.streamers) {
    const dt = t - pop - p.at;
    if (dt < 0) {
      continue;
    }
    const y = -30 + p.vy * dt;
    if (y > h + 40) {
      continue;
    }
    const x = p.x * w + Math.sin(p.phase + dt / 500) * 16;
    ctx.save();
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.globalAlpha *= 0.9;
    ctx.beginPath();
    for (let i = 0; i <= 12; i++) {
      const u = i / 12;
      ctx.lineTo(x + Math.sin(u * 9 + dt / 140 + p.phase) * 6, y - u * p.len);
    }
    ctx.stroke();
    ctx.restore();
  }
  fallRain(scene, parts.rain, (x, y, p, dt) => {
    if (p.size > 6) {
      drawStar5(ctx, x, y, p.size * 0.55, p.rot + p.spin * dt, p.color, 0.9);
    } else {
      drawConfetti(ctx, x, y, p.size, p.rot + p.spin * dt, p.color, 0.9);
    }
  });
  // Each stomp kicks up a small ring of sparks at her feet.
  const sinceHop = t - hop;
  if (sinceHop > 0) {
    const beat = Math.floor(sinceHop / 400);
    const local = sinceHop - beat * 400;
    if (beat < 4 && local < 360) {
      const foot = toScreen(scene, scene.anchor[0], scene.anchor[1]);
      const k = local / 360;
      const amp = lerp(1, 0.5, beat / 3);
      for (const p of parts.splash) {
        drawSparkle(
          ctx,
          foot.x + Math.cos(p.ang) * p.speed * local * 1.6 * amp,
          foot.y - 6 + Math.sin(p.ang) * p.speed * local * amp + 0.0007 * local * local,
          p.size,
          k * 3,
          p.color,
          1 - k,
        );
      }
    }
  }
}

// ---------- particle-group guards ----------

function isChat(parts: TransitionParticleList): parts is ChatParticles {
  return "balloons" in parts;
}

function isProject(parts: TransitionParticleList): parts is ProjectParticles {
  return "boing" in parts;
}

function isThinking(parts: TransitionParticleList): parts is ThinkingParticles {
  return "chain" in parts;
}

function isLearning(parts: TransitionParticleList): parts is LearningParticles {
  return "noteStars" in parts;
}

function isUnrestricted(parts: TransitionParticleList): parts is UnrestrictedParticles {
  return "streamers" in parts;
}

/**
 * Paints one frame of mode `id`'s 2D particle layer (the legacy `FX[id]`
 * painter), plus the "loaded" burst once `readyAt` is set. `particles` must
 * come from `makeParticles(id)`; a field generated for another mode paints
 * only the done burst.
 */
export function paintTransitionParticles(
  id: TransitionModeId,
  frame: TransitionParticleFrame,
): void {
  const mode = TRANSITION_MODES[id];
  const scene: Scene = {
    ctx: frame.ctx,
    w: frame.w,
    h: frame.h,
    t: frame.t,
    pop: mode.pop,
    reveal: mode.reveal,
    hop: frame.hopT,
    readyAt: frame.readyAt,
    anchor: frame.anchor,
    imageSize: frame.imageSize,
    motion: frame.motion,
    doneOrigin: frame.doneOrigin,
    mode,
  };
  const parts = frame.particles;
  if (id === "chat" && isChat(parts)) {
    paintChat(scene, parts);
  } else if (id === "project" && isProject(parts)) {
    paintProject(scene, parts);
  } else if (id === "thinking" && isThinking(parts)) {
    paintThinking(scene, parts);
  } else if (id === "learning" && isLearning(parts)) {
    paintLearning(scene, parts);
  } else if (id === "unrestricted" && isUnrestricted(parts)) {
    paintUnrestricted(scene, parts);
  }
  paintDoneBurst(scene, DONE_KIND[id], parts.doneBurst);
}
