/* K6-22a: Shared types & dependency-injection contracts for the Study Game Core Engine. */

export type RgbTuple = [number, number, number];
export type Vec2Tuple = [number, number];

export interface Point2D {
  x: number;
  y: number;
  rect?: DOMRect;
}

export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CineGeo {
  theta: number;
  h: number;
  c: Vec2Tuple;
}

/* ───────────────────────── Signature Motifs (sig.ts) ───────────────────────── */

export type SigMotifId =
  | "party"
  | "pen"
  | "blueprint"
  | "lattice"
  | "prism"
  | "lens"
  | "chart"
  | "orbit"
  | "dragon"
  | "carpet"
  | "rose"
  | "aegis"
  | "piping"
  | "ribbon"
  | "zodiac"
  | "scroll"
  | "spotlight"
  | "datamosh"
  | "smokeclone"
  | "lantern"
  | "firstsnow"
  | "aurora"
  | "mortarboard"
  | "goldseal";

export type SigKind = "ult" | "hit";

export type SigFormRef = string | { id?: string; sig?: string } | null | undefined;

export interface SigCineRef {
  t: number;
  dur: number;
  geo?: CineGeo;
}

export interface SigStartOptions {
  kind: SigKind;
  id: SigFormRef;
  x?: number;
  y?: number;
  crit?: boolean;
  palette?: readonly string[];
  dark: boolean;
  time: number;
  dur?: number;
  layer?: HTMLElement | null;
  cineGeo?: CineGeo;
}

export interface SigInstance {
  kind: SigKind;
  id: SigMotifId;
  t0: number;
  dur: number;
  x: number;
  y: number;
  crit: boolean;
  pal: [RgbTuple, RgbTuple, RgbTuple];
  dark: boolean;
  geo?: CineGeo;
  memo: Map<string, unknown>;
  r: (index: number) => number;
  tR?: number;
  span?: number;
}

export interface SigEnv {
  g: CanvasRenderingContext2D;
  W: number;
  H: number;
  cx: number;
  cy: number;
  x: number;
  y: number;
  crit: boolean;
  pal: [RgbTuple, RgbTuple, RgbTuple];
  dark: boolean;
  k: number;
  now: number;
  r: (index: number) => number;
  density: number;
  memo: <T>(key: string, factory: () => T) => T;
}

export interface SigMotif {
  ult: (env: SigEnv, progress: number) => void;
  hit: (env: SigEnv, progress: number) => void;
}

export interface SigStateSnapshot {
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
  dpr: number;
  list: SigInstance[];
  w: number;
  h: number;
}

export interface StudyGameSigOptions {
  document?: Document;
  window?: Window;
  getResolutionScale?: () => number;
  random?: () => number;
}

export interface StudyGameSigEngine {
  of: (form: SigFormRef) => SigMotifId | null;
  start: (options: SigStartOptions) => SigInstance | null;
  frame: (time: number, cine?: SigCineRef | null, density?: number) => boolean;
  stopUlt: () => void;
  clear: () => void;
  alive: () => boolean;
  destroy: () => void;
  getState: () => SigStateSnapshot;
  readonly ids: readonly SigMotifId[];
  readonly byForm: Readonly<Record<string, SigMotifId>>;
  readonly label: Readonly<Record<SigMotifId, string>>;
}

/* ───────────────────────── FX Engine (fx.ts) ───────────────────────── */

export type FxTierId = "cinematic" | "lush" | "standard" | "quiet";
export type FxCineMode = "full" | "short" | "off";
export type FxBookMode = "3d" | "flat";
export type FxFpsCap = 0 | 30 | 60;

export interface FxTierConfig {
  label: string;
  density: number;
  bloom: number;
  dof: boolean;
  shake: number;
  hitstop: boolean;
  cine: FxCineMode;
  biqi: boolean;
  book: FxBookMode;
  fps: FxFpsCap;
  res: number;
  volume: number;
}

export type FxFieldName =
  | "density"
  | "bloom"
  | "dof"
  | "shake"
  | "hitstop"
  | "cine"
  | "biqi"
  | "book"
  | "fps"
  | "res"
  | "volume";

export type FxCustomSettings = Partial<Pick<FxTierConfig, FxFieldName>>;

export interface FxSettings extends FxTierConfig {
  tier: FxTierId;
  custom: FxCustomSettings;
  reduced: boolean;
}

export interface FxTierEntry extends FxTierConfig {
  id: FxTierId;
}

export type FxPresetId =
  | "burst"
  | "slash"
  | "spell"
  | "curtain"
  | "ink"
  | "warp"
  | "rain"
  | "stamp"
  | "beam";

export type FxKindId =
  | "sparkle"
  | "stars"
  | "confetti"
  | "petals"
  | "hearts"
  | "ink"
  | "crystal"
  | "bubbles"
  | "snow"
  | "embers"
  | "notes"
  | "cards"
  | "smoke"
  | "gold"
  | "leaves"
  | "lightning"
  | "neon"
  | "bats"
  | "gears"
  | "feathers"
  | "coins"
  | "steam";

export type FxHitId =
  | "pop"
  | "shard"
  | "stamp"
  | "ink"
  | "star"
  | "bubble"
  | "petal"
  | "neon"
  | "rainbow"
  | "lens"
  | "coin"
  | "ping"
  | "flame"
  | "carpet"
  | "sparkle"
  | "slash"
  | "sprinkle"
  | "heart"
  | "constellation"
  | "brush"
  | "glow"
  | "glitch"
  | "shuriken"
  | "steam"
  | "flake"
  | "aurora";

export type FxPattern = "radial" | "fountain" | "rain" | "ring" | "spray" | "stream" | "point";

export type FxColorRef = number | "h" | "w" | string;
export type FxRange = number | [number, number];

export interface FxLayerSpec {
  e: number;
  n: number;
  sp: FxRange;
  life: FxRange;
  size: FxRange;
  g: number;
  drag: number;
  spin: FxRange;
  turb: Vec2Tuple;
  stretch: number;
  grow: number;
  aspect: FxRange;
  tumble: FxRange;
  c: FxColorRef[];
  int: number;
  delay: FxRange;
  normal?: boolean;
  randomAngle?: boolean;
  alignV?: boolean;
  pattern?: FxPattern;
  squash?: number;
}

export interface FxKindSpec {
  pal: string[];
  layers: FxLayerSpec[];
}

export type FxHitSpec = [FxKindId, FxLayerSpec[]];

export type FxTarget = Element | Point2D | null | undefined;

export interface FxFormMeta {
  id?: string;
  name?: string;
  palette?: string[];
  particle?: string;
  hit?: string;
  ult?: string;
  sig?: string;
  sound?: string;
}

export interface FxPlayOptions {
  scale?: number;
  count?: number;
  ignoreDensity?: boolean;
  pal?: string[] | RgbTuple[];
  palette?: string[];
  pattern?: FxPattern;
  to?: FxTarget;
  travel?: number;
  gravity?: number;
  lifeScale?: number;
  delay?: number;
  stagger?: number;
  power?: number;
  spread?: number;
  wind?: number;
  window?: number;
  radius?: number;
  angle?: number;
  rect?: { left: number; top: number; width: number; height: number } | null;
  size?: number;
}

export interface FxHitOptions extends FxPlayOptions {
  crit?: boolean;
  sound?: boolean;
  sfxName?: string;
  form?: string | FxFormMeta | null;
  shake?: number;
  hitstop?: number;
}

export interface FxCometOptions {
  travel?: number;
  count?: number;
  palette?: string[];
}

export interface FxSigilOptions {
  size?: number;
  duration?: number;
  palette?: string[];
  flat?: boolean;
}

export interface FxImpactOptions extends FxPlayOptions {
  scale?: number;
  palette?: string[];
}

export interface FxCinematicOptions {
  text?: string;
  sub?: string;
  kicker?: string;
  art?: string | null;
  palette?: string[];
  particle?: string;
  form?: string | FxFormMeta | null;
  duration?: number;
  focus?: Vec2Tuple;
  artScale?: number;
  seal?: string;
  preset?: FxPresetId;
}

export interface FxCinematicResult {
  played: boolean;
  skipped?: boolean;
  flat?: boolean;
  preset?: FxPresetId;
  reason?: string;
}

export type FxAwardLevel = "small" | "medium" | "big" | "cinematic";

export interface FxAward {
  id?: string;
  kind: string;
  amount?: number;
  reason?: string;
  fx?: FxAwardLevel | string;
  itemId?: string;
  ids?: string[];
}

export interface FxAwardOptions {
  from?: FxTarget;
  form?: string | FxFormMeta | null;
  palette?: string[];
  kicker?: string;
  art?: string | null;
  particle?: string;
  preset?: FxPresetId;
  timbre?: string;
  pitch?: number;
}

export interface FxSfxOptions {
  form?: string | FxFormMeta | null;
  timbre?: string;
  pitch?: number;
  pitch2?: number;
  crit?: boolean;
  n?: number;
  preset?: string;
  dur?: number;
  rarity?: string;
  rank?: string;
}

export interface FxStats {
  frames: number;
  rafActive: boolean;
  lastFrameAt: number;
  contexts: number;
  fallback: boolean;
  fallbackReason?: string;
  contextLost?: boolean;
  alive: boolean;
  cine: boolean;
  scene: string;
  time: number;
  webgl: boolean;
}

export interface FxFpsStats {
  median: number;
  p5: number;
  frames: number;
}

export interface FxSettingsUiHooks {
  row?: (
    wrap: HTMLElement,
    label: string,
    hint: string,
  ) => { item: HTMLElement; copy?: HTMLElement; control: HTMLElement };
  setPressed?: (node: HTMLButtonElement, on: boolean) => void;
}

export interface GsapLike {
  globalTimeline?: {
    pause: () => void;
    resume: () => void;
  };
}

export interface ThreeVector2Like {
  x: number;
  y: number;
  set: (x: number, y: number) => ThreeVector2Like;
}

export interface ThreeColorLike {
  r: number;
  g: number;
  b: number;
  convertLinearToSRGB: () => ThreeColorLike;
  copy: (other: ThreeColorLike) => ThreeColorLike;
}

export interface ThreeAttributeLike {
  array: Float32Array;
  itemSize: number;
  needsUpdate: boolean;
  setUsage?: (usage: unknown) => void;
  addUpdateRange: (start: number, count: number) => void;
}

export interface ThreeUniformLike {
  value: unknown;
}

export interface ThreeMaterialLike {
  uniforms: Record<string, ThreeUniformLike>;
  index0AttributeName?: string;
}

export interface ThreeMeshLike {
  frustumCulled: boolean;
  renderOrder: number;
  visible: boolean;
  material: ThreeMaterialLike;
}

export interface ThreeTextureLike {
  colorSpace: unknown;
  premultiplyAlpha: boolean;
  generateMipmaps: boolean;
  minFilter: unknown;
  magFilter: unknown;
  anisotropy: number;
  needsUpdate: boolean;
  userData: {
    aspect?: number;
    focus?: Vec2Tuple;
    fill?: number;
    opaque?: boolean;
  };
}

export interface ThreeRendererLike {
  setClearColor: (color: number, alpha: number) => void;
  autoClear: boolean;
  outputColorSpace: unknown;
  setPixelRatio: (dpr: number) => void;
  setSize: (w: number, h: number, updateStyle?: boolean) => void;
  setRenderTarget: (target: unknown) => void;
  clear: () => void;
  render: (scene: unknown, camera: unknown) => void;
  compile: (scene: unknown, camera: unknown) => void;
}

export interface ThreeSceneLike {
  add: (...objs: unknown[]) => void;
}

export interface ThreeComposerLike {
  setPixelRatio?: (dpr: number) => void;
  setSize: (w: number, h: number) => void;
  addPass: (pass: unknown) => void;
  render: () => void;
}

export interface ThreeRenderPassLike {
  clear: boolean;
  scene: unknown;
  camera: unknown;
}

export interface ThreeLike {
  InstancedBufferGeometry: new () => {
    setAttribute: (name: string, attr: unknown) => void;
    setIndex: (idx: number[]) => void;
    instanceCount: number;
  };
  BufferAttribute: new (array: Float32Array, itemSize: number) => unknown;
  InstancedBufferAttribute: new (array: Float32Array, itemSize: number) => ThreeAttributeLike;
  DynamicDrawUsage: unknown;
  ShaderMaterial: new (params: Record<string, unknown>) => ThreeMaterialLike;
  Vector2: new (x?: number, y?: number) => ThreeVector2Like;
  Color: new (value?: string | number) => ThreeColorLike;
  DoubleSide: unknown;
  CustomBlending: unknown;
  OneFactor: unknown;
  OneMinusSrcAlphaFactor: unknown;
  Mesh: new (geo: unknown, mat: unknown) => ThreeMeshLike;
  WebGLRenderer: new (params: Record<string, unknown>) => ThreeRendererLike;
  LinearSRGBColorSpace: unknown;
  NoColorSpace: unknown;
  LinearMipmapLinearFilter: unknown;
  LinearFilter: unknown;
  Scene: new () => ThreeSceneLike;
  OrthographicCamera: new (
    l: number,
    r: number,
    t: number,
    b: number,
    near: number,
    far: number,
  ) => unknown;
  PlaneGeometry: new (w: number, h: number) => unknown;
  Texture: new (source: CanvasImageSource) => ThreeTextureLike;
}

export interface ThreeAddonsLike {
  EffectComposer: new (renderer: ThreeRendererLike) => ThreeComposerLike;
  RenderPass: new (scene: unknown, camera: unknown) => ThreeRenderPassLike;
  UnrealBloomPass: new (
    res: ThreeVector2Like,
    strength: number,
    radius: number,
    threshold: number,
  ) => unknown;
  OutputPass: new () => unknown;
}

export interface FxSceneInstance {
  opaque?: boolean;
  render?: (renderer: ThreeRendererLike, ctx: { composer: ThreeComposerLike | null }) => void;
  update?: (dt: number, time: number) => void;
  animating?: () => boolean;
  resize?: (w: number, h: number) => void;
  dispose?: () => void;
}

export interface FxSceneFactoryContext {
  THREE: ThreeLike;
  addons: ThreeAddonsLike | null;
  engine: StudyGameFxEngine;
  host: HTMLElement;
  opts: Record<string, unknown>;
  settings: FxSettings;
}

export type FxSceneFactory = (
  ctx: FxSceneFactoryContext,
) => FxSceneInstance | Promise<FxSceneInstance>;

export interface FxSceneHandle {
  name: string;
  host: HTMLElement;
  instance: FxSceneInstance | null;
  close: () => void;
  invalidate: () => void;
}

export interface StudyGameFxOptions {
  baseUrl?: string;
  document?: Document;
  window?: Window;
  storage?: Storage;
  sig?: StudyGameSigEngine | null;
  getSig?: () => StudyGameSigEngine | null;
  gsap?: GsapLike | null;
  loadThree?: () => Promise<ThreeLike | null>;
  loadAddons?: () => Promise<ThreeAddonsLike | null>;
  defaultShakeTarget?: () => Element | null;
  autoApply?: boolean;
  audioGesture?: boolean;
}

export interface StudyGameFxEngine {
  burst: (kind: string, at?: FxTarget, opts?: FxPlayOptions) => Promise<number>;
  hit: (name?: string, at?: FxTarget, opts?: FxHitOptions) => Promise<number>;
  comet: (from: FxTarget, to: FxTarget, opts?: FxCometOptions) => Promise<number>;
  sigil: (at: FxTarget, opts?: FxSigilOptions) => Promise<number>;
  impact: (at: FxTarget, opts?: FxImpactOptions) => Promise<number>;
  hitstop: (ms?: number) => Promise<boolean>;
  shake: (power?: number, target?: Element | null) => Animation | null;
  cinematic: (preset: string, opts?: FxCinematicOptions) => Promise<FxCinematicResult>;
  scene: (
    name: string,
    opts?: Record<string, unknown> & { host?: HTMLElement },
  ) => Promise<FxSceneHandle | null>;
  registerScene: (name: string, factory: FxSceneFactory) => void;
  closeScene: () => void;
  setTier: (tier: FxTierId) => FxSettings;
  setCustom: (field: FxFieldName, value: unknown) => FxSettings;
  settings: () => FxSettings;
  playAward: (award: FxAward, opts?: FxAwardOptions) => Promise<boolean>;
  sfx: (name: string, opts?: FxSfxOptions) => boolean;
  setFormTimbre: (map: Record<string, string>) => void;
  buildSettings: (host: HTMLElement | null, hooks?: FxSettingsUiHooks) => boolean;
  readonly kinds: readonly FxKindId[];
  readonly hits: readonly FxHitId[];
  readonly presets: readonly FxPresetId[];
  readonly presetLabel: Readonly<Record<FxPresetId, string>>;
  readonly presetEn: Readonly<Record<FxPresetId, string>>;
  readonly presetTiming: Readonly<Record<FxPresetId, number>>;
  readonly tiers: readonly FxTierEntry[];
  ensure: () => Promise<boolean>;
  loadThree: () => Promise<ThreeLike | null>;
  loadAddons: () => Promise<ThreeAddonsLike | null>;
  layer: () => HTMLElement;
  readonly base: string;
  forceTier: (tier: FxTierId | "") => void;
  getRenderer: () => ThreeRendererLike | null;
  kick: () => void;
  setTimeScale: (scale?: number) => void;
  stats: () => FxStats;
  fps: (sinceMs?: number) => FxFpsStats;
  destroy: () => void;
}

/* ───────────────────────── Form Stage (form-stage.ts) ───────────────────────── */

export interface FormLook {
  kind: number;
  src: Vec2Tuple;
  c1: RgbTuple;
  c2: RgbTuple;
  focus: number;
}

export type FormStageMode = "stage" | "avatar" | "camp";
export type FormStageTone = "day" | "night";
export type FormStageStateName = "idle" | "cheer" | "hurt";

export interface FormLayoutSpec {
  char: [number, number, number, number];
  w: number;
  h: number;
}

export interface FormManifestSlot {
  file?: string;
  w?: number;
  h?: number;
  layout?: FormLayoutSpec;
}

export interface CampFormPlacement {
  height?: number;
  water?: boolean;
  x?: number;
  y?: number;
  cardX?: number;
  cardY?: number;
  footCardY?: number;
  anchorX?: number;
  anchorY?: number;
  waterAt?: number;
  hover?: number;
  bob?: number;
  shadow?: number;
}

export interface CampSlotShadow {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  alpha?: number;
  color?: RgbTuple;
}

export interface CampSlotGrade {
  mul?: RgbTuple;
  rim?: number;
  rimDir?: Vec2Tuple;
  rimColor?: RgbTuple;
}

export interface CampSlotConfig {
  stand?: Vec2Tuple;
  dim?: number;
  grade?: CampSlotGrade;
  shadow?: CampSlotShadow;
}

export interface CampPlaceSpec {
  footCard?: number;
  footCardY?: number;
  keepRight?: number;
  glow?: string[];
  glowDim?: number;
  day?: CampSlotConfig;
  night?: CampSlotConfig;
  forms?: Record<string, CampFormPlacement>;
}

export interface CampFrameResult {
  x: number;
  y: number;
  w: number;
  h: number;
  spec: CampFormPlacement & { height: number };
  stand: Vec2Tuple;
  anchor: Vec2Tuple;
}

export interface CampGradeResult {
  mul: RgbTuple;
  fire: number;
  fireDir: Vec2Tuple;
  fireC: RgbTuple;
}

export interface BuddyRigEye {
  box: [number, number, number, number];
  lid: RgbTuple;
}

export interface BuddyRigPrepared {
  img: HTMLImageElement;
  W: number;
  H: number;
  eyes?: BuddyRigEye[];
  head?: { x: number; y: number };
  weights: Float32Array;
  mask?: TexImageSource | null;
}

export interface BuddyRigLike {
  prepare?: (src: string) => Promise<BuddyRigPrepared>;
}

export interface FormStageGameBridge {
  art?: (slot: string) => string | null;
  portrait?: (id: string) => string;
  cache?: {
    manifest?: Record<string, FormManifestSlot> | null;
  };
}

export interface FormStageMountOptions {
  mode?: FormStageMode;
  still?: boolean;
  focus?: number;
  poke?: boolean;
  night?: boolean;
  place?: CampPlaceSpec | null;
  background?: string;
  scene?: { w: number; h: number };
  onFail?: () => void;
}

export interface FormStageController {
  ready: Promise<unknown>;
  state: (name: FormStageStateName) => void;
  transform: (nextId: string) => Promise<void>;
  play?: (fromId: string) => Promise<void>;
  destroy: () => void;
  readonly id?: string;
  readonly still?: boolean;
}

export interface StudyGameFormStageOptions {
  game?: FormStageGameBridge | null;
  getGame?: () => FormStageGameBridge | null;
  rig?: BuddyRigLike | null;
  getRig?: () => BuddyRigLike | null;
  document?: Document;
  window?: Window;
  onError?: (message: string) => void;
}

export interface StudyGameFormStageApi {
  has: (id: string) => boolean;
  mount: (host: HTMLElement, id: string, opts?: FormStageMountOptions) => FormStageController;
  tone: (id: string) => FormStageTone;
  look: (id: string) => FormLook;
  frameCamp: typeof frameCampSignature;
  campGrade: typeof campGradeSignature;
  readonly LOOK: Readonly<Record<string, FormLook>>;
}

declare function frameCampSignature(
  place: CampPlaceSpec,
  id: string,
  cw: number,
  ch: number,
  imgW: number,
  imgH: number,
): CampFrameResult;

declare function campGradeSignature(
  place: CampPlaceSpec,
  id: string,
  night: boolean,
): CampGradeResult;

/* ───────────────────────── HUD & Camp Client (hud.ts) ───────────────────────── */

export interface StudyGameForm {
  id: string;
  name: string;
  series?: string;
  rarity?: string;
  palette?: string[];
  particle?: string;
  hit?: string;
  ult?: string;
  sig?: string;
  sound?: string;
  bonus?: { text?: string };
}

export interface StudyGameFormLevel {
  lv: number;
  xp: number;
  prev?: number;
  next?: number;
}

export interface StudyGameWallet {
  stars: number;
  seals: number;
  shards: Record<string, number>;
}

export interface StudyGameReward {
  stars?: number;
  seals?: number;
  shards?: number;
}

export interface StudyGameQuest {
  id: string;
  title?: string;
  text?: string;
  done?: boolean;
  claimed?: boolean;
  progress?: number;
  target?: { count?: number };
  reward?: StudyGameReward | number;
}

export interface StudyGameBoss {
  exam?: string;
  name?: string;
  phase?: string;
  daysLeft?: number;
  gap?: number;
  safeLine?: number;
  passLine?: number;
  bestPredicted?: number;
  hpPercent?: number;
}

export interface StudyGameTargetItem {
  id: string;
  name: string;
  short?: string;
  date?: string | null;
  daysLeft?: number | null;
  phase: string;
  label: string;
  estimated?: boolean;
  playable?: boolean;
}

export interface StudyGameTargets {
  list: StudyGameTargetItem[];
  focus?: string;
  goal?: number;
  addable?: Array<{ id: string; name: string }>;
}

export interface StudyGameTodaySuggest {
  point: string;
  name?: string;
  groupName?: string;
  nodeId?: string;
  reason?: string;
  acc?: number | null;
}

export interface StudyGameTodayLoop {
  lessons?: number;
  realSets?: number;
  realCorrect?: number;
  words?: number;
  notes?: number;
  huntDue?: number;
  huntWins?: number;
  weekend?: boolean;
  examWeek?: boolean;
  suggest?: StudyGameTodaySuggest | null;
}

export interface StudyGameState {
  quiet?: boolean;
  season?: { name?: string; limitedSkus?: string[] };
  wallet: StudyGameWallet;
  form: {
    equipped: string;
    levels?: Record<string, StudyGameFormLevel>;
    v2note?: {
      converted?: Array<[string, string]>;
      refund?: { stars?: number; seals?: number };
    };
    v3note?: {
      returned?: string[];
    };
  };
  today?: {
    streak?: number;
    jar?: { sets?: number; goal?: number };
    quests?: StudyGameQuest[];
    chestReady?: boolean;
    loop?: StudyGameTodayLoop;
  };
  wishlist?: {
    name?: string;
    sku?: string;
    price?: { stars?: number };
    missing?: { stars?: number };
  } | null;
  boss?: StudyGameBoss;
  targets?: StudyGameTargets;
  monsters?: { due?: number };
}

export interface StudyGameWorldNode {
  id: string;
  name: string;
  kind?: string;
  state?: string;
  order: number;
  due?: number;
  deps?: string[];
  regionName?: string;
  regionOrder?: number;
}

export interface StudyGameWorld {
  status?: string;
  regions?: Array<{
    name: string;
    order: number;
    nodes?: StudyGameWorldNode[];
  }>;
}

export interface StudyGameFocusPayload {
  kind?: string;
  title?: string;
  payload?: Record<string, unknown> & { practiceInChat?: boolean };
}

export interface StudyGameDeskBridge {
  request?: (
    method: string,
    params?: Record<string, unknown>,
    timeout?: number,
  ) => Promise<unknown>;
  pane?: () => { view?: string; state?: { gameStack?: string[] } } | null;
  backName?: (target: string) => string | undefined;
  go?: (view: string, opts?: unknown) => void;
  refresh?: () => void;
  notice?: (message: string) => void;
  askBiqi?: (prompt: string) => Promise<unknown> | unknown;
  startSet?: (payload: Record<string, unknown>) => void;
  icon?: (name: string, opts?: { size?: string }) => Node | string;
  registerView?: (
    id: string,
    spec: {
      title: string;
      mount: (host: HTMLElement, ctx: StudyGameCampContext) => Promise<StudyGameCampHandle | void>;
    },
  ) => void;
  motion?: { reduced?: boolean };
}

export interface StudyGameLoadoutBridge {
  current?: (slot: string) => { css?: string; name?: string } | null;
  hit?: (
    target: Element,
    opts: { form?: StudyGameForm | null; crit?: boolean; size?: number },
  ) => unknown;
  burst?: (target: Element, opts: { form?: StudyGameForm | null; scale?: number }) => unknown;
}

export interface StudyGamePracticeBridge {
  startPoint: (point: string, opts?: { nodeId?: string; from?: Element }) => void;
}

export interface StudyGameLessonBridge {
  openFocus?: (focus: StudyGameFocusPayload) => void;
  open?: (loc: { k?: unknown; i?: unknown }) => void;
}

export interface StudyGameDrillBridge {
  start: (opts: { source?: unknown; scope?: unknown; returnTo: string; node: string }) => void;
}

export interface StudyGameHandbookBridge {
  withRefs?: (text: string, form: HTMLFormElement) => string;
}

export interface StudyGameCampContext {
  pane?: {
    builtin?: {
      mountToday?: (host: HTMLElement) => unknown;
    };
  };
  local?: () => {
    campTab?: string;
    today?: { focus?: StudyGameFocusPayload };
    focusAsk?: boolean;
  };
  go?: (view: string, opts?: unknown) => void;
  motion?: { reduced?: boolean };
}

export interface StudyGameCampHandle {
  unmount: () => void;
}

export interface StudyGameHudMountOptions {
  compact?: boolean;
}

export interface StudyGameHudHandle {
  bar: HTMLDivElement;
  paint: (state: StudyGameState | null, first?: boolean) => void;
  stop: () => void;
}

export interface StudyGameHudCache {
  state: StudyGameState | null;
  forms: StudyGameForm[] | null;
  manifest: Record<string, FormManifestSlot> | null;
  campPlace: CampPlaceSpec | null;
  at: number;
}

export interface StudyGameHudOptions {
  baseUrl?: string;
  artBaseUrl?: string;
  desk?: StudyGameDeskBridge | null;
  getDesk?: () => StudyGameDeskBridge | null;
  fx?: StudyGameFxEngine | null;
  getFx?: () => StudyGameFxEngine | null;
  sig?: StudyGameSigEngine | null;
  getSig?: () => StudyGameSigEngine | null;
  formStage?: StudyGameFormStageApi | null;
  getFormStage?: () => StudyGameFormStageApi | null;
  loadout?: StudyGameLoadoutBridge | null;
  practice?: StudyGamePracticeBridge | null;
  lesson?: StudyGameLessonBridge | null;
  drill?: StudyGameDrillBridge | null;
  handbook?: StudyGameHandbookBridge | null;
  resolveAsset?: (path: string) => string;
  beijingHour?: () => number;
  fetch?: typeof fetch;
  sessionStorage?: Storage;
  document?: Document;
  window?: Window;
  attachWindowListeners?: boolean;
}

export interface StudyGameClient {
  backTarget: () => string;
  backLabel: () => string;
  goBack: () => void;
  avatarArt: (id: string) => string | null;
  markSeen: (ids?: readonly string[]) => void;
  call: <T = unknown>(
    name: string,
    params?: Record<string, unknown>,
    timeout?: number,
  ) => Promise<T>;
  state: (maxAge?: number) => Promise<StudyGameState>;
  refresh: () => Promise<StudyGameState>;
  forms: (force?: boolean) => Promise<StudyGameForm[]>;
  formOf: (id: string | undefined | null) => StudyGameForm | null;
  equippedForm: () => StudyGameForm | null;
  manifest: () => Promise<Record<string, FormManifestSlot>>;
  campPlace: () => Promise<CampPlaceSpec | null>;
  art: (slot: string) => string | null;
  portrait: (id: string) => string;
  ultArt: (id: string) => string | null;
  iconArt: (id: string) => string;
  fxForm: (form: StudyGameForm | null | undefined) => FxFormMeta | null;
  ambient: (
    host: HTMLElement,
    form: StudyGameForm | null | undefined,
    opts?: { still?: boolean },
  ) => HTMLDivElement;
  bonusText: (text: string | undefined | null, cls?: string) => HTMLSpanElement;
  play: (awards: readonly FxAward[], opts?: { from?: FxTarget }) => Promise<void>;
  pending: () => Promise<void>;
  hud: (host: HTMLElement, opts?: StudyGameHudMountOptions) => StudyGameHudHandle;
  glyph: (kind: string) => HTMLSpanElement;
  open: (id: string, opts?: unknown) => void;
  startNode: (
    node: StudyGameWorldNode,
    mode: string,
    from?: HTMLButtonElement | null,
  ) => Promise<unknown>;
  toast: (text: string) => void;
  plain: (text: unknown) => string;
  on: (fn: (state: StudyGameState | null) => void) => () => void;
  readonly cache: StudyGameHudCache;
  rewardText: (reward: StudyGameReward | number | null | undefined) => string;
  fmt: (value: unknown) => string;
  mountCamp: (host: HTMLElement, ctx?: StudyGameCampContext) => Promise<StudyGameCampHandle | void>;
  register: () => boolean;
  destroy: () => void;
}

/* ───────────────────────── Battle Stage (stage.ts) ───────────────────────── */

export type BattleSceneId =
  | "training"
  | "vocab"
  | "grammar"
  | "reading"
  | "translation"
  | "writing"
  | "listening"
  | "boss"
  | "exam";

export type BattleIconName =
  | "x"
  | "check"
  | "cross"
  | "spark"
  | "chev"
  | "star"
  | "sound"
  | "heart"
  | "book"
  | "flag"
  | "bolt"
  | "shield"
  | "lens"
  | "twin"
  | "skull";

export type BattleRank = "S" | "A" | "B" | "C" | "D";

export interface BattleItemLike {
  qkind?: string;
  point?: string;
  no?: number;
  itemId?: string;
}

export interface BattleWave {
  index: number;
  from: number;
  size: number;
  scene: BattleSceneId;
  species: string;
  speciesName: string;
  name: string;
  level: number;
  elite: boolean;
}

export interface BattleEnemy {
  species?: string;
  name?: string;
  level?: number;
  elite?: boolean;
  hp?: number;
  left?: number;
}

export interface BattleHpState {
  max: number;
  left: number;
  failed?: boolean;
}

export interface BattleSkillState {
  kind: string;
  name?: string;
  charge: number;
  cost: number;
  ready: boolean;
  text?: string;
}

export interface BattleBuffsState {
  guard?: boolean;
  double?: boolean;
}

export type BattleProgressState = "right" | "wrong" | undefined;

export interface BattleStageCreateOptions {
  form?: StudyGameForm | null;
  scene?: BattleSceneId | string;
  compact?: boolean;
  total?: number;
}

export interface BattleStageStrikeOptions {
  crit?: boolean;
  damage?: number;
  kill?: boolean;
  keepHp?: boolean;
}

export interface BattleStageInstance {
  root: HTMLDivElement;
  top: HTMLDivElement;
  hero: HTMLImageElement;
  foe: HTMLDivElement;
  gain: HTMLDivElement;
  skillButton: HTMLButtonElement;
  setHearts: (hpState: BattleHpState | null, opts?: { instant?: boolean }) => void;
  setSkill: (sk: BattleSkillState | null, opts?: { onUse?: () => void }) => void;
  setBuffs: (buffs?: BattleBuffsState) => void;
  castSkill: (sk?: { name?: string } | null) => void;
  guarded: () => void;
  knockdown: () => void;
  rise: () => void;
  setScene: (id: string) => void;
  setEnemy: (next: BattleEnemy | null, opts?: { instant?: boolean }) => void;
  setEnemyHp: (left: number, opts?: { instant?: boolean }) => void;
  strike: (opts?: BattleStageStrikeOptions) => Promise<void>;
  counter: () => Promise<void>;
  defeat: () => void;
  flee: (count: number) => void;
  setCombo: (count: number) => void;
  setGauge: (frac: number, opts?: { full?: boolean }) => void;
  setProgress: (states: readonly BattleProgressState[], current: number) => void;
  setWaveMarks: (list: readonly BattleWave[]) => void;
  setTitle: (kicker: string, title: string) => void;
  addGain: (delta: number) => void;
  banner: (kick: string, text: string, ms?: number) => Promise<void>;
  intro: () => void;
  victory: (on?: boolean) => void;
  setPose: (pose: string, hold?: number) => void;
  refreshArt: () => void;
  readonly enemy: BattleEnemy | null;
  destroy: () => void;
}

export interface StudyGameStageOptions {
  game?: Pick<StudyGameClient, "art" | "portrait" | "fxForm"> | null;
  getGame?: () => Pick<StudyGameClient, "art" | "portrait" | "fxForm"> | null;
  fx?: StudyGameFxEngine | null;
  getFx?: () => StudyGameFxEngine | null;
  desk?: Pick<StudyGameDeskBridge, "motion"> | null;
  getDesk?: () => Pick<StudyGameDeskBridge, "motion"> | null;
  loadout?: StudyGameLoadoutBridge | null;
  storage?: Storage;
  document?: Document;
  window?: Window;
}

export interface StudyGameStageApi {
  create: (opts?: BattleStageCreateOptions) => BattleStageInstance;
  waves: (items: readonly BattleItemLike[]) => BattleWave[];
  sceneOf: (item: BattleItemLike | null | undefined) => BattleSceneId;
  speciesOf: (scene: string, seed?: number, elite?: boolean) => [string, string];
  readonly SCENES: Readonly<Record<BattleSceneId, string>>;
  optionButton: (key: string, text: string, opts?: { wide?: boolean }) => HTMLButtonElement;
  actionButton: (
    text: string,
    opts?: { kind?: "fire" | "next" | string; hint?: string },
  ) => HTMLButtonElement;
  ghostButton: (text: string) => HTMLButtonElement;
  closeButton: (label?: string) => HTMLButtonElement;
  rankBadge: (rank: string) => HTMLDivElement;
  icon: (name: BattleIconName | string, cls?: string) => SVGElement;
  sfx: (name: string, opts?: FxSfxOptions) => boolean;
  reduced: () => boolean;
}

/* ───────────────────────── Demo Harness (demo.ts) ───────────────────────── */

export interface StudyGameDemoPlayAllOptions {
  gap?: number;
  cineGap?: number;
}

export interface StudyGameDemoOptions {
  fx: StudyGameFxEngine;
  host?: HTMLElement;
  document?: Document;
  window?: Window;
  statsIntervalMs?: number;
  wait?: (ms: number) => Promise<void>;
}

export interface StudyGameDemoHandle {
  playAll: (opts?: StudyGameDemoPlayAllOptions) => Promise<string[]>;
  target: HTMLDivElement;
  center: () => Point2D;
  hud: HTMLDivElement;
  stage: HTMLDivElement;
  panel: HTMLElement;
  form: Required<Pick<FxFormMeta, "id" | "name" | "palette">>;
  paint: () => void;
  updateStats: () => void;
  destroy: () => void;
}
