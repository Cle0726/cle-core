/**
 * Classic shell mode catalog and breadcrumb rendering.
 *
 * Faithful TypeScript port of the mode table, active-mode resolution and
 * breadcrumb rendering from `laolao-classic-shell.js`. Only the pieces
 * covered by `classic-shell.test.ts` are ported; the footer menu, sidebar
 * rail and composer-hint DOM wiring stay in the legacy script for now.
 */

export type ClassicShellModeId =
  | "chat"
  | "project"
  | "thinking"
  | "learning"
  | "unrestricted"
  | "metre";

export interface ClassicShellMode {
  readonly id: ClassicShellModeId;
  readonly agent: string;
  readonly label: string;
  readonly avatarAsset: string;
  readonly composerHint: string;
}

const ACTIVE_MODE_ATTRIBUTE = "data-laolao-mode";
const ACTIVE_MODE_STORAGE_KEY = "laolao:active-mode";
const HEADER_LEADING_SELECTOR = ".chat-pane__header-leading";
const BREADCRUMB_CLASS = "laolao-classic-breadcrumb";
const BREADCRUMB_MODE_CLASS = "laolao-classic-breadcrumb__mode";

const CHAT_MODE: ClassicShellMode = {
  id: "chat",
  agent: "main",
  label: "唠嗑模式",
  avatarAsset: "/laolao-mode-chat-hd.png",
  composerHint: "和碧琪聊点什么吧～",
};

const DEFAULT_MODE_ID: ClassicShellModeId = CHAT_MODE.id;

export const CLASSIC_SHELL_MODES: ClassicShellMode[] = [
  CHAT_MODE,
  {
    id: "project",
    agent: "project",
    label: "项目模式",
    avatarAsset: "/laolao-mode-project-hd.png",
    composerHint: "这次要碧琪做什么？",
  },
  {
    id: "thinking",
    agent: "thinking",
    label: "想法模式",
    avatarAsset: "/laolao-mode-thinking-hd.png",
    composerHint: "有什么想法，说给碧琪听听",
  },
  {
    id: "learning",
    agent: "learning",
    label: "学习模式",
    avatarAsset: "/laolao-mode-learning-hd.png",
    composerHint: "今天想学点什么？",
  },
  {
    id: "unrestricted",
    agent: "unrestricted",
    label: "无限制模式",
    avatarAsset: "/laolao-mode-unrestricted-hd.png",
    composerHint: "想说什么都可以～",
  },
  {
    id: "metre",
    agent: "metre",
    label: "Metre",
    avatarAsset: "/laolao-mode-metre.svg",
    composerHint: "要做什么？",
  },
];

function isKnownClassicShellModeId(value: string): value is ClassicShellModeId {
  return CLASSIC_SHELL_MODES.some((mode) => mode.id === value);
}

/** Resolves a mode id to its catalog entry, falling back to the chat mode. */
export function getClassicShellMode(modeId: string): ClassicShellMode {
  return CLASSIC_SHELL_MODES.find((mode) => mode.id === modeId) ?? CHAT_MODE;
}

export interface ResolveActiveModeIdOptions {
  documentElementModeAttr: string | null;
  locationSearch: string;
  storage: { getItem(key: string): string | null } | null;
}

/**
 * Mirrors the legacy `activeMode()` lookup order: the `data-laolao-mode`
 * attribute wins, then a `session=agent:<mode>:...` query param, then
 * localStorage, then the chat default.
 */
export function resolveActiveModeId(options: ResolveActiveModeIdOptions): ClassicShellModeId {
  const { documentElementModeAttr, locationSearch, storage } = options;

  if (documentElementModeAttr !== null && isKnownClassicShellModeId(documentElementModeAttr)) {
    return documentElementModeAttr;
  }

  const session = new URLSearchParams(locationSearch).get("session") ?? "";
  if (session.startsWith("agent:main:")) {
    return "chat";
  }

  const sessionMode = CLASSIC_SHELL_MODES.find((mode) => session.startsWith(`agent:${mode.id}:`));
  if (sessionMode) {
    return sessionMode.id;
  }

  const stored = storage?.getItem(ACTIVE_MODE_STORAGE_KEY) ?? null;
  if (stored !== null && isKnownClassicShellModeId(stored)) {
    return stored;
  }

  return DEFAULT_MODE_ID;
}

export interface BreadcrumbState {
  readonly modeId: ClassicShellModeId;
  readonly modeLabel: string;
}

/** Resolves a (possibly unknown) mode id into the state the breadcrumb needs. */
export function computeBreadcrumbState(modeId: string): BreadcrumbState {
  const mode = getClassicShellMode(modeId);
  return { modeId: mode.id, modeLabel: mode.label };
}

/**
 * Mirrors the legacy `ensureBreadcrumbs()` body for a single header host:
 * creates the breadcrumb element once, then only ever updates its mode label
 * on later calls instead of appending duplicates.
 */
export function renderBreadcrumb(host: Element, state: BreadcrumbState): void {
  const doc = host.ownerDocument;
  let breadcrumb = host.querySelector(`:scope > .${BREADCRUMB_CLASS}`);
  if (!breadcrumb) {
    breadcrumb = doc.createElement("div");
    breadcrumb.className = BREADCRUMB_CLASS;
    breadcrumb.innerHTML = [
      `<strong class="${BREADCRUMB_MODE_CLASS}"></strong>`,
      '<span class="laolao-classic-breadcrumb__sep" aria-hidden="true">›</span>',
      '<span class="laolao-classic-breadcrumb__agent">碧琪</span>',
      '<span class="laolao-classic-breadcrumb__sep" aria-hidden="true">›</span>',
      '<em class="laolao-classic-breadcrumb__page">聊天</em>',
    ].join("");
    host.append(breadcrumb);
  }
  const modeElement = breadcrumb.querySelector(`.${BREADCRUMB_MODE_CLASS}`);
  if (modeElement) {
    modeElement.textContent = state.modeLabel;
  }
}

export interface ClassicShellControllerOptions {
  document: Document;
  window: Window;
  storage: { getItem(key: string): string | null } | null;
}

export interface ClassicShellController {
  getActiveModeId(): ClassicShellModeId;
  render(): void;
  dispose(): void;
}

/**
 * Wires the breadcrumb rendering to the host document/window so it re-runs
 * on mode changes, and returns a handle to re-render on demand or tear the
 * listeners back down.
 */
export function createClassicShellController(
  options: ClassicShellControllerOptions,
): ClassicShellController {
  const { document: doc, window: win, storage } = options;
  let activeModeId: ClassicShellModeId = DEFAULT_MODE_ID;

  const render = (): void => {
    activeModeId = resolveActiveModeId({
      documentElementModeAttr: doc.documentElement.getAttribute(ACTIVE_MODE_ATTRIBUTE),
      locationSearch: win.location.search,
      storage,
    });
    const state = computeBreadcrumbState(activeModeId);
    doc.querySelectorAll(HEADER_LEADING_SELECTOR).forEach((host) => {
      renderBreadcrumb(host, state);
    });
  };

  const handlePopState = (): void => render();
  const handleModeChange = (): void => render();

  win.addEventListener("popstate", handlePopState);
  win.addEventListener("laolao:modechange", handleModeChange);

  render();

  return {
    getActiveModeId: () => activeModeId,
    render,
    dispose: () => {
      win.removeEventListener("popstate", handlePopState);
      win.removeEventListener("laolao:modechange", handleModeChange);
    },
  };
}
