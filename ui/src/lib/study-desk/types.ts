/**
 * Shared types and dependency-injection contracts for the native Study Desk
 * subsystem (K6-23a).
 *
 * Keeps all host integrations (gateway RPCs, icons, stickers, motion helpers,
 * view registry, and split-pane state) explicit rather than relying on global
 * `window.__*` properties.
 */

export type StudyDeskRequestFn = <T = Record<string, unknown>>(
  method: string,
  params?: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<T>;

export type StudyDeskIconFn = (
  name: string,
  options?: { size?: string; label?: string },
) => HTMLElement | SVGElement | null;

export type StudyDeskStickerFn = (name: string) => string;

export interface StudyDeskMotionTween {
  kill?: () => void;
}

export interface StudyDeskMotionApi {
  readonly reduced?: boolean;
  readonly gsap?: {
    to: (target: Record<string, unknown>, vars: Record<string, unknown>) => StudyDeskMotionTween;
  } | null;
  drawIn?: (element: SVGElement) => StudyDeskMotionTween | undefined;
  splitIn?: (element: HTMLElement) => StudyDeskMotionTween | null | undefined;
  confettiAt?: (element: HTMLElement, size?: string) => void;
}

export interface StudyDeskViewHandle {
  unmount?: () => void;
  pause?: () => void;
  /** Called when the owning pane regains focus. */
  resume?: () => void;
  /** Receives desk-level key events while the owning pane is focused. */
  keydown?: (event: KeyboardEvent) => void;
}

export interface StudyDeskPaneState {
  boardRange?: string;
  [key: string]: unknown;
}

export interface StudyDeskViewContext {
  request: StudyDeskRequestFn;
  sessionKey: string | (() => string);
  go: (view: string, params?: Record<string, unknown>) => boolean | void;
  pane?: { state: StudyDeskPaneState; builtin?: { mountToday: (host: HTMLElement) => void } };
  motion?: StudyDeskMotionApi;
  icon?: StudyDeskIconFn;
  sticker?: StudyDeskStickerFn;
  deskKit?: StudyDeskKitApi;
  local?: () => StudyDeskLocalSnapshot;
  startSet?: (options: { chapter: string; item: number; size?: number }) => Promise<unknown>;
}

export interface StudyDeskViewSpec {
  title: string;
  icon?: string;
  mount: (host: HTMLElement, ctx: StudyDeskViewContext) => StudyDeskViewHandle | void;
  /** Tears down resources shared by this registration after its panes unmount. */
  dispose?: () => void;
}

export interface StudyDeskMasteryItem {
  i: number;
  text?: string;
  state?: string;
}

export interface StudyDeskMasteryChapter {
  k: string;
  items: StudyDeskMasteryItem[];
}

export interface StudyDeskMasterySubject {
  chapters?: StudyDeskMasteryChapter[];
}

export interface StudyDeskLocalSnapshot {
  gameStack?: string[];
  deskView?: string;
  today?: {
    focus?: import("../study-game/types.ts").StudyGameFocusPayload;
    mastery?: {
      subjects?: StudyDeskMasterySubject[];
    };
  };
  [key: string]: unknown;
}

export interface StudyDeskHostBridge {
  request: StudyDeskRequestFn;
  conversationKey: () => string;
  sessionKey?: () => string;
  icon?: StudyDeskIconFn;
  sticker?: StudyDeskStickerFn;
  go: (view: string, params?: Record<string, unknown>) => boolean | void;
  local?: () => StudyDeskLocalSnapshot;
  hasChat?: () => boolean;
  toggleChat?: (force?: boolean) => boolean | void;
  registerView?: (id: string, spec: StudyDeskViewSpec) => void;
  startSet?: (options: { chapter: string; item: number; size?: number }) => Promise<unknown>;
  openRef?: (ref: string, fallback?: Record<string, unknown>) => void;
}

export type DeskStarState =
  | ""
  | "none"
  | "learned"
  | "weak"
  | "lit"
  | "mastered"
  | "half"
  | "full"
  | "gold";

export interface DeskStarCounts {
  gold?: number;
  full?: number;
  half?: number;
  total?: number;
}

export interface DeskRefCardData {
  kind?: string;
  id?: string;
  ref?: string;
  title?: string;
  subtitle?: string;
  state?: string;
}

export interface StudyDeskKitApi {
  el: <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string | number,
  ) => HTMLElementTagNameMap[K];
  star: (state?: string, options?: { label?: string; animateIn?: boolean }) => SVGSVGElement;
  stars: (
    spec: readonly string[] | DeskStarCounts,
    options?: { label?: string },
  ) => HTMLSpanElement;
  stamp: (
    text: string,
    options?: { tone?: string; size?: string; animateIn?: boolean },
  ) => HTMLSpanElement;
  note: (text: string, options?: { by?: string }) => HTMLDivElement;
  highlight: (text: string, options?: { animateIn?: boolean }) => HTMLSpanElement;
  taped: <T extends HTMLElement>(node: T, options?: { animateIn?: boolean; one?: boolean }) => T;
  sticker: (
    src: string,
    options?: { width?: number; alt?: string; src2x?: string; raw?: boolean; animateIn?: boolean },
  ) => HTMLImageElement;
  button: (
    label: string,
    action?: ((event: MouseEvent) => void) | null,
    options?: { kind?: string; size?: string; withStar?: boolean },
  ) => HTMLButtonElement;
  segmented: (
    options: readonly (readonly [string, string])[],
    value: string,
    onChange?: (id: string) => void,
    config?: { label?: string },
  ) => HTMLDivElement;
  refChip: (card: DeskRefCardData, options?: { onOpen?: () => void }) => HTMLElement;
  refCard: (
    card: DeskRefCardData,
    options?: { onOpen?: () => void; action?: string },
  ) => HTMLDivElement;
  receipt: (
    text: string,
    options?: { onUndo?: () => Promise<void> | void; label?: string },
  ) => HTMLDivElement;
  parseRef: (ref: unknown) => { kind: string; id: string } | null;
  readonly STATE_STAR: Readonly<Record<string, string>>;
  readonly STATE_LABEL: Readonly<Record<string, string>>;
  readonly KIND_LABEL: Readonly<Record<string, string>>;
  readonly reduced: boolean;
}
