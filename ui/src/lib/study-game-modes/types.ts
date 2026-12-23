// Shared domain models and dependency-injection contracts for Study Game Modes (K6-22b).
// Zero global window bindings and zero module-load side effects.

export type StudyGameRequestFn = <T = unknown>(
  method: string,
  params?: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<T>;

export type StudyGamePalette = readonly [string, string, string] | readonly string[];

export interface StudyGameFormBonus {
  kind?: string;
  value?: number | string;
  text?: string;
}

export interface StudyGameFormSkill {
  kind: string;
  name: string;
  text: string;
  ready?: boolean;
  cooldown?: number;
  maxCooldown?: number;
}

export interface StudyGameFormLevel {
  lv: number;
  xp: number;
  next?: number;
}

export interface StudyGameFormAwaken {
  text?: string;
  progress?: number;
  count?: number;
  shards?: number;
  ready?: boolean;
}

export interface StudyGameForm {
  id: string;
  name: string;
  rarity: string;
  palette?: StudyGamePalette;
  hit?: string;
  particle?: string;
  ult?: string;
  bonus?: StudyGameFormBonus;
  skill?: StudyGameFormSkill;
  look?: string;
  retired?: boolean;
  owned?: boolean;
  equipped?: boolean;
  series?: string;
  season?: string;
  form?: string;
  level?: StudyGameFormLevel;
  awaken?: StudyGameFormAwaken;
  awakened?: boolean;
  howToGet?: string;
}

export interface StudyGameAward {
  id?: string;
  kind: string;
  amount?: number;
  source?: {
    type?: string;
  };
  [key: string]: unknown;
}

export interface StudyGameWallet {
  stars?: number;
  seals?: number;
  shards?: Record<string, number>;
}

export interface StudyGameItemsState {
  owned?: string[];
  equipped?: Record<string, string | null | undefined>;
}

export interface StudyGameState {
  form?: {
    equipped?: string;
  };
  wallet?: StudyGameWallet;
  items?: StudyGameItemsState;
  season?: {
    name?: string;
    until?: string;
    limitedSkus?: string[];
  };
  quiet?: boolean;
  wishlist?: {
    sku?: string | null;
  };
  today?: {
    jar?: {
      sets?: number;
      goal?: number;
    };
  };
  monsters?: {
    due?: number;
  };
}

export interface StudyGameCache {
  state?: StudyGameState;
  manifest?: Record<string, string>;
  itemNames?: Record<string, string>;
}

export interface StudyWorldNode {
  id: string;
  name: string;
  kind?: string;
  state: "fog" | "explored" | "lit" | "gold" | string;
  order?: number;
  summary?: string;
  fade?: number;
  due?: number;
  monsters?: number;
  region?: string;
}

export interface StudyWorldRegion {
  id: string;
  name: string;
  order: number;
  art?: string;
  nodes: StudyWorldNode[];
}

export interface StudyWorldData {
  title?: string;
  status?: string;
  regions?: StudyWorldRegion[];
}

export interface StudyMonsterRecord {
  id: string;
  species: string;
  name: string;
  level?: number;
  evolved?: boolean;
  wins?: number;
  state?: "due" | "active" | "captured" | string;
  region?: string;
  blurb?: string;
  dueAt?: number;
}

export interface StudyGameHost {
  call: StudyGameRequestFn;
  state: (maxAgeMs?: number) => Promise<StudyGameState | null>;
  refresh: () => Promise<StudyGameState>;
  snapshot?: () => StudyGameState | null;
  forms: (force?: boolean) => Promise<StudyGameForm[]>;
  formOf: (id: string) => StudyGameForm | null | undefined;
  equippedForm: () => StudyGameForm | null | undefined;
  manifest: () => Promise<Record<string, string> | null | void>;
  art: (key: string) => string | null | undefined;
  portrait: (id: string) => string;
  ultArt: (id: string) => string | null | undefined;
  iconArt: (id: string) => string;
  avatarArt?: (id: string) => string | null | undefined;
  fxForm: (form: StudyGameForm | null | undefined) => unknown;
  ambient?: (
    host: HTMLElement,
    form: StudyGameForm,
    opts?: { still?: boolean },
  ) => HTMLElement | void;
  bonusText?: (text?: string) => Node;
  play: (awards: StudyGameAward[], opts?: { from?: Element | null }) => Promise<void> | void;
  pending?: () => Promise<void> | void;
  hud: (host: HTMLElement, opts?: { compact?: boolean }) => void;
  glyph: (kind: string) => Node;
  open: (id: string, opts?: Record<string, unknown>) => void;
  startNode: (
    node: StudyWorldNode,
    mode: string,
    button?: HTMLButtonElement,
  ) => Promise<unknown> | void;
  toast: (text: string) => void;
  plain?: (text: unknown) => string;
  markSeen: (ids: string[]) => void;
  backLabel?: () => string;
  goBack?: () => void;
  cache: StudyGameCache;
}

export interface StudyGameFxSettings {
  tier?: string;
  bloom?: number;
  biqi?: boolean;
  book?: string;
  density?: number;
  reduced?: boolean;
}

export interface StudyGameSceneHandle<TInstance = unknown> {
  instance?: TInstance | null;
  close?: () => void;
}

export interface StudyThreeVector2Like {
  x: number;
  y: number;
  set: (x: number, y: number) => StudyThreeVector2Like;
}

export interface StudyThreeVector3Like {
  x: number;
  y: number;
  z: number;
  set: (x: number, y: number, z: number) => StudyThreeVector3Like;
  setScalar: (s: number) => StudyThreeVector3Like;
  copy: (v: StudyThreeVector3Like) => StudyThreeVector3Like;
  clone: () => StudyThreeVector3Like;
  add: (v: StudyThreeVector3Like) => StudyThreeVector3Like;
  lerp: (v: StudyThreeVector3Like, alpha: number) => StudyThreeVector3Like;
  lerpVectors: (
    a: StudyThreeVector3Like,
    b: StudyThreeVector3Like,
    alpha: number,
  ) => StudyThreeVector3Like;
  project: (camera: unknown) => StudyThreeVector3Like;
}

export interface StudyThreeEulerLike {
  x: number;
  y: number;
  z: number;
}

export interface StudyThreeQuaternionLike {
  setFromAxisAngle: (axis: StudyThreeVector3Like, angle: number) => StudyThreeQuaternionLike;
  setFromEuler: (euler: StudyThreeEulerLike) => StudyThreeQuaternionLike;
  clone: () => StudyThreeQuaternionLike;
  multiply: (q: StudyThreeQuaternionLike) => StudyThreeQuaternionLike;
}

export interface StudyThreeMatrix4Like {
  compose: (
    pos: StudyThreeVector3Like,
    quat: StudyThreeQuaternionLike,
    scale: StudyThreeVector3Like,
  ) => StudyThreeMatrix4Like;
}

export interface StudyThreeColorLike {
  lerp: (c: StudyThreeColorLike, alpha: number) => StudyThreeColorLike;
  copy: (c: StudyThreeColorLike) => StudyThreeColorLike;
}

export interface StudyThreeTextureLike {
  colorSpace?: unknown;
  anisotropy?: number;
  image?: HTMLImageElement | HTMLCanvasElement;
  dispose?: () => void;
}

export interface StudyThreeBufferAttributeLike {
  count: number;
  needsUpdate: boolean;
  getX: (i: number) => number;
  getY: (i: number) => number;
  setX: (i: number, v: number) => void;
  setY: (i: number, v: number) => void;
  setZ: (i: number, v: number) => void;
}

export interface StudyThreeGeometryLike {
  attributes: Record<string, StudyThreeBufferAttributeLike>;
  computeVertexNormals?: () => void;
  setAttribute?: (name: string, attr: StudyThreeBufferAttributeLike) => void;
  dispose?: () => void;
}

export interface StudyThreeMaterialLike {
  map?: StudyThreeTextureLike | null;
  opacity: number;
  color?: StudyThreeColorLike;
  needsUpdate?: boolean;
  userData?: Record<string, unknown>;
  dispose?: () => void;
}

export interface StudyThreeObject3DLike {
  position: StudyThreeVector3Like;
  rotation: StudyThreeEulerLike;
  scale: StudyThreeVector3Like;
  visible: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  renderOrder?: number;
  children: StudyThreeObject3DLike[];
  userData: Record<string, unknown>;
  geometry?: StudyThreeGeometryLike;
  material?: StudyThreeMaterialLike | StudyThreeMaterialLike[];
  customDepthMaterial?: StudyThreeMaterialLike;
  add: (...objs: StudyThreeObject3DLike[]) => void;
  remove: (...objs: StudyThreeObject3DLike[]) => void;
  lookAt: (x: number | StudyThreeVector3Like, y?: number, z?: number) => void;
  traverse: (fn: (obj: StudyThreeObject3DLike) => void) => void;
  getWorldPosition: (target: StudyThreeVector3Like) => StudyThreeVector3Like;
}

export interface StudyThreeInstancedMeshLike extends StudyThreeObject3DLike {
  instanceMatrix: { needsUpdate: boolean };
  instanceColor: { needsUpdate: boolean };
  setMatrixAt: (i: number, m: StudyThreeMatrix4Like) => void;
  setColorAt: (i: number, c: StudyThreeColorLike) => void;
}

export interface StudyThreeLightLike extends StudyThreeObject3DLike {
  color: StudyThreeColorLike;
  intensity: number;
  target: StudyThreeObject3DLike;
  shadow: {
    mapSize: { set: (w: number, h: number) => void };
    bias: number;
    normalBias: number;
    radius: number;
  };
}

export interface StudyThreeCameraLike extends StudyThreeObject3DLike {
  aspect: number;
  fov: number;
  updateProjectionMatrix: () => void;
}

export interface StudyThreeRendererLike {
  toneMapping: unknown;
  toneMappingExposure: number;
  outputColorSpace: unknown;
  shadowMap: {
    enabled: boolean;
    type: unknown;
  };
  render: (scene: unknown, camera: unknown) => void;
}

export interface StudyThreeNamespaceLike {
  Scene: new () => StudyThreeObject3DLike & {
    background: unknown;
    environment: unknown;
    fog: unknown;
  };
  PerspectiveCamera: new (
    fov: number,
    aspect: number,
    near: number,
    far: number,
  ) => StudyThreeCameraLike;
  CanvasTexture: new (canvas: HTMLCanvasElement) => StudyThreeTextureLike;
  TextureLoader: new () => {
    load: (
      url: string,
      onLoad: (tex: StudyThreeTextureLike) => void,
      onProgress: undefined,
      onError: () => void,
    ) => void;
  };
  Color: new (r: string | number, g?: number, b?: number) => StudyThreeColorLike;
  Fog: new (color: unknown, near: number, far: number) => unknown;
  PlaneGeometry: new (w: number, h: number, ws?: number, hs?: number) => StudyThreeGeometryLike;
  BoxGeometry: new (w: number, h: number, d: number) => StudyThreeGeometryLike;
  CircleGeometry: new (r: number, segs: number) => StudyThreeGeometryLike;
  CylinderGeometry: new (rt: number, rb: number, h: number, segs: number) => StudyThreeGeometryLike;
  SphereGeometry: new (
    r: number,
    ws: number,
    hs: number,
    ps?: number,
    pl?: number,
    ts?: number,
    tl?: number,
  ) => StudyThreeGeometryLike;
  TorusGeometry: new (r: number, tube: number, rs: number, ts: number) => StudyThreeGeometryLike;
  BufferGeometry: new () => StudyThreeGeometryLike;
  BufferAttribute: new (array: Float32Array, itemSize: number) => StudyThreeBufferAttributeLike;
  MeshBasicMaterial: new (params?: Record<string, unknown>) => StudyThreeMaterialLike;
  MeshStandardMaterial: new (params?: Record<string, unknown>) => StudyThreeMaterialLike;
  MeshPhysicalMaterial: new (params?: Record<string, unknown>) => StudyThreeMaterialLike;
  MeshDepthMaterial: new (params?: Record<string, unknown>) => StudyThreeMaterialLike;
  ShadowMaterial: new (params?: Record<string, unknown>) => StudyThreeMaterialLike;
  SpriteMaterial: new (params?: Record<string, unknown>) => StudyThreeMaterialLike;
  PointsMaterial: new (params?: Record<string, unknown>) => StudyThreeMaterialLike;
  Mesh: new (
    geo: StudyThreeGeometryLike,
    mat: StudyThreeMaterialLike,
  ) => StudyThreeObject3DLike & {
    geometry: StudyThreeGeometryLike;
    material: StudyThreeMaterialLike;
  };
  InstancedMesh: new (
    geo: StudyThreeGeometryLike,
    mat: StudyThreeMaterialLike,
    count: number,
  ) => StudyThreeInstancedMeshLike;
  Sprite: new (mat: StudyThreeMaterialLike) => StudyThreeObject3DLike & {
    material: StudyThreeMaterialLike;
  };
  Points: new (
    geo: StudyThreeGeometryLike,
    mat: StudyThreeMaterialLike,
  ) => StudyThreeObject3DLike & {
    geometry: StudyThreeGeometryLike;
    material: StudyThreeMaterialLike;
  };
  Group: new () => StudyThreeObject3DLike;
  SpotLight: new (
    color: string,
    intensity: number,
    distance: number,
    angle: number,
    penumbra: number,
    decay: number,
  ) => StudyThreeLightLike;
  DirectionalLight: new (color: string, intensity: number) => StudyThreeLightLike;
  HemisphereLight: new (sky: string, ground: string, intensity: number) => StudyThreeObject3DLike;
  PointLight: new (
    color: string,
    intensity: number,
    distance: number,
    decay: number,
  ) => StudyThreeLightLike;
  PMREMGenerator: new (renderer: unknown) => {
    fromScene: (
      scene: unknown,
      sigma?: number,
    ) => { texture: StudyThreeTextureLike; dispose: () => void };
    dispose: () => void;
  };
  Vector2: new (x?: number, y?: number) => StudyThreeVector2Like;
  Vector3: new (x?: number, y?: number, z?: number) => StudyThreeVector3Like;
  Euler: new (x?: number, y?: number, z?: number) => StudyThreeEulerLike;
  Matrix4: new () => StudyThreeMatrix4Like;
  Quaternion: new () => StudyThreeQuaternionLike;
  Raycaster: new () => {
    setFromCamera: (ndc: StudyThreeVector2Like, camera: StudyThreeCameraLike) => void;
    intersectObjects: (
      objs: StudyThreeObject3DLike[],
      recursive: boolean,
    ) => Array<{ object: StudyThreeObject3DLike }>;
  };
  SRGBColorSpace: unknown;
  DoubleSide: unknown;
  AdditiveBlending: unknown;
  NormalBlending: unknown;
  RGBADepthPacking: unknown;
  ACESFilmicToneMapping: unknown;
  PCFSoftShadowMap: unknown;
  PCFShadowMap: unknown;
}

export interface StudyThreeAddonsLike {
  RoundedBoxGeometry?: new (
    w: number,
    h: number,
    d: number,
    segments?: number,
    radius?: number,
  ) => StudyThreeGeometryLike;
}

export interface StudyGameSceneContext {
  THREE: StudyThreeNamespaceLike;
  addons?: StudyThreeAddonsLike;
  host: HTMLElement;
  opts: Record<string, unknown>;
  settings: StudyGameFxSettings;
}

export type StudyGameSceneFactory = (ctx: StudyGameSceneContext) => Promise<unknown>;

export interface StudyGameFxHost {
  settings?: () => StudyGameFxSettings;
  hit?: (
    kind: string,
    target: Element | { x: number; y: number },
    opts?: Record<string, unknown>,
  ) => void;
  burst?: (
    kind: string,
    target: Element | { x: number; y: number },
    opts?: Record<string, unknown>,
  ) => void;
  cinematic?: (preset: string, opts?: Record<string, unknown>) => Promise<void>;
  sfx?: (name: string, opts?: Record<string, unknown>) => boolean | void;
  scene?: <TInstance = unknown>(
    name: string,
    opts?: Record<string, unknown>,
  ) => Promise<StudyGameSceneHandle<TInstance> | null>;
  registerScene?: (name: string, factory: StudyGameSceneFactory) => void;
  kick?: () => void;
  renderer?: () => unknown;
}

export interface StudyViewRuntime {
  unmount?: () => void;
  keydown?: (event: KeyboardEvent) => void;
}

export interface StudyDeskPane {
  view?: string;
  state?: Record<string, unknown>;
  runtime?: StudyViewRuntime;
}

export interface StudyDeskViewContext {
  local?: () => Record<string, unknown>;
  go?: (view: string) => void;
  pane?: StudyDeskPane | (() => StudyDeskPane | null | undefined);
}

export interface StudyDeskViewDef {
  title: string;
  wide?: boolean | number;
  mount: (
    host: HTMLElement,
    ctx: StudyDeskViewContext,
  ) => StudyViewRuntime | Promise<StudyViewRuntime | void> | void;
  keydown?: (event: KeyboardEvent, ctx: { pane?: StudyDeskPane | null }) => void;
}

export interface StudyDeskHost {
  motion?: {
    reduced?: boolean;
  };
  registerView?: (id: string, def: StudyDeskViewDef) => void;
  go: (view: string) => void;
  backName?: (view: string) => string;
  pane?: () => StudyDeskPane | null | undefined;
  openBuiltinModel?: () => void;
  rootElement?: () => HTMLElement | null;
}

export interface StudyStageWave {
  index: number;
  from: number;
  size: number;
  scene: string;
  species: string;
  speciesName: string;
  name: string;
  level: number;
  elite?: boolean;
}

export interface StudyStageEnemySpec {
  species: string;
  name: string;
  level: number;
  elite?: boolean;
  hp: number;
  left: number;
}

export interface StudyStageInstance {
  root: HTMLElement;
  top: HTMLElement;
  hero: HTMLElement;
  foe: HTMLElement;
  skillButton: HTMLButtonElement;
  readonly enemy: unknown;
  setHearts: (hp: unknown, opts?: Record<string, unknown>) => void;
  setSkill: (skill: unknown, opts?: { onUse?: () => void }) => void;
  setBuffs: (battle: Record<string, unknown>) => void;
  castSkill: (skill: unknown) => void;
  guarded: () => void;
  knockdown: () => void;
  rise: () => void;
  setScene: (scene: string) => void;
  setEnemy: (enemy: StudyStageEnemySpec | null, opts?: { instant?: boolean }) => void;
  setEnemyHp: (hp: number) => void;
  strike: (opts?: { crit?: boolean; damage?: number; keepHp?: boolean; kill?: boolean }) => void;
  counter: () => void;
  defeat: () => void;
  flee: (missed: number) => void;
  setCombo: (combo: number) => void;
  setGauge: (frac: number, opts?: { full?: boolean }) => void;
  setProgress: (states: Array<"right" | "wrong" | undefined>, index: number) => void;
  setWaveMarks: (waves: StudyStageWave[]) => void;
  setTitle: (kicker: string, subtitle: string) => void;
  addGain: (stars: number) => void;
  banner: (kicker: string, title: string, durationMs?: number) => void;
  intro: () => void;
  victory: (big?: boolean) => void;
  refreshArt: () => void;
  destroy: () => void;
}

export interface StudyStageHost {
  create: (opts?: {
    form?: StudyGameForm | null;
    scene?: string;
    compact?: boolean;
    total?: number;
  }) => StudyStageInstance;
  waves: (items: unknown[]) => StudyStageWave[];
  sceneOf: (item: unknown) => string;
  optionButton: (key: string, text: string) => HTMLButtonElement;
  actionButton: (label: string, opts?: { kind?: string; hint?: string }) => HTMLButtonElement;
  ghostButton: (label: string) => HTMLButtonElement;
  closeButton: (ariaLabel: string) => HTMLButtonElement;
  rankBadge: (rank: string) => HTMLElement;
  icon: (name: string) => Node;
  sfx: (name: string, opts?: Record<string, unknown>) => void;
  reduced: () => boolean;
}

export interface StudyFormStageLive {
  state?: (kind: string) => void;
  play?: (fromId: string) => Promise<void> | void;
  destroy?: () => void;
}

export interface StudyFormStageHost {
  has: (id: string) => boolean;
  mount: (host: HTMLElement, id: string, opts?: Record<string, unknown>) => StudyFormStageLive;
}

export interface StudyDrillHost {
  start: (opts: Record<string, unknown>) => void;
}

export interface StudyRewardHost {
  feedbackSheet?: (
    host: HTMLElement,
    opts: {
      kind: "right" | "wrong";
      title: string;
      again: boolean;
      line: string;
      onContinue: () => void;
    },
  ) => { sheet?: HTMLElement } | null | undefined;
}

export interface StudyStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

export type LoadoutSlot = "hit" | "particles" | "ult" | "result" | "cover";

export interface LoadoutStyleBase {
  slot: LoadoutSlot;
  name: string;
  tag: string;
  pal?: readonly [string, string, string];
  fx?: string;
  snd?: string;
  board?: string;
  css?: string;
}

export interface StudyLoadoutApi {
  current: (slot: LoadoutSlot | string) => LoadoutStyleBase | null;
  hit: (
    target: Element | { x: number; y: number },
    opts?: {
      form?: StudyGameForm | null;
      crit?: boolean;
      size?: number;
      style?: LoadoutStyleBase | null;
    },
  ) => boolean;
  burst: (
    target: Element | { x: number; y: number },
    opts?: {
      form?: StudyGameForm | null;
      scale?: number;
      style?: LoadoutStyleBase | null;
      kind?: string;
    },
  ) => boolean;
  ultOf: (form?: StudyGameForm | null) => {
    preset: string;
    palette?: StudyGamePalette;
    item: boolean;
  };
  result: (
    host: HTMLElement | null,
    opts?: {
      rank?: string;
      style?: LoadoutStyleBase | null;
    },
  ) => Promise<boolean>;
  emblem: (id: string, opts?: { size?: "sm" | "md" | "lg" | string }) => HTMLDivElement;
  demo: (id: string, node: Element | null) => Promise<boolean>;
  tagOf: (id: string) => string;
  canDemo: (id: string) => boolean;
  styleOf: (id: string) => LoadoutStyleBase | null;
  tables: Record<string, Record<string, Record<string, unknown>>>;
}

export interface StudyModeBaseDeps {
  game?: StudyGameHost | null;
  fx?: StudyGameFxHost | null;
  desk?: StudyDeskHost | null;
  document?: Document;
}
