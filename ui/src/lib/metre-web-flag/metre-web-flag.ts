/**
 * K6 metre-web-flag: experimental Metre standalone frontend (`/metre/`) toggle
 * and one-click rollback controls mounted inside the Settings "Connection" card
 * (`.pinkie-user-settings__engines`).
 *
 * Ported 1:1 from super-pinkie `ui/injections/laolao-metre-web-flag.js`.
 * Default off; shows unknown until confirmed; navigates to `/metre/`
 * only while in Metre mode (`data-laolao-mode="metre"`).
 */

export const METRE_WEB_FLAG_STATUS_PENDING = "正在读取开关状态…";
export const METRE_WEB_FLAG_STATUS_OFF = "当前为旧版界面（默认关闭）";
export const METRE_WEB_FLAG_STATUS_ON = "新版 Metre 已开启（实验性）";
export const METRE_WEB_FLAG_STATUS_BACK = "已回退到原版 Metre 界面";
export const METRE_WEB_FLAG_STATUS_UNKNOWN = "无法读取开关状态，当前状态未确认";
export const METRE_WEB_FLAG_ACTION_ERROR = "操作失败，请稍后重试";

export interface SettingsEnginesKitLike {
  row: (
    host: HTMLElement,
    title: string,
    description: string,
  ) => {
    control: HTMLElement;
  };
  setPressed?: (button: HTMLButtonElement, pressed: boolean) => void;
}

export interface SettingsEnginesHostLike extends HTMLElement {
  pinkieKit?: SettingsEnginesKitLike;
}

export interface SidebarRpcBridgeLike {
  gwRequest?: (
    method: string,
    params?: Record<string, unknown>,
    timeout?: number,
  ) => Promise<unknown>;
}

export interface MetreWebFlagOptions {
  doc?: Document;
  win?: Window;
  rpc?: (method: string, params?: Record<string, unknown>, timeout?: number) => Promise<unknown>;
  navigate?: (url: string) => void;
  getPathname?: () => string;
}

export interface MetreWebFlagApi {
  mount: (host: SettingsEnginesHostLike | null | undefined) => void;
}

export interface MetreWebFlagController extends MetreWebFlagApi {
  attach: () => void;
  dispose: () => void;
}

function resolveErrorText(result: unknown, error: unknown): string {
  if (result && typeof result === "object") {
    const errField = (result as { error?: unknown }).error;
    if (typeof errField === "string" && errField) {
      return errField;
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (error && typeof error === "object") {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === "string" && msg) {
      return msg;
    }
  }
  return METRE_WEB_FLAG_ACTION_ERROR;
}

export function createMetreWebFlag(options: MetreWebFlagOptions = {}): MetreWebFlagController {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const rpc =
    options.rpc ??
    ((method: string, params: Record<string, unknown> = {}, timeout = 8000): Promise<unknown> => {
      const sidebar = Reflect.get(win, "__laolaoSidebar") as SidebarRpcBridgeLike | undefined;
      if (typeof sidebar?.gwRequest === "function") {
        return sidebar.gwRequest(method, params, timeout);
      }
      return Promise.reject(new Error("还没连上本机服务"));
    });
  const navigate = options.navigate ?? ((url: string) => win.location.assign(url));
  const getPathname = options.getPathname ?? (() => win.location?.pathname || "");

  let attached = false;

  function mount(host: SettingsEnginesHostLike | null | undefined): void {
    if (
      !host ||
      host.dataset?.pkMetreWebFlag === "1" ||
      typeof host.pinkieKit?.row !== "function"
    ) {
      return;
    }
    host.dataset.pkMetreWebFlag = "1";
    const kit = host.pinkieKit;
    const line = kit.row(
      host,
      "新版 Metre（实验性）",
      "默认关闭。开启后进入新版独立前台（/metre/）；随时可一键关闭并立即回退到原版界面，五个老模式不受影响。",
    );
    const controls = doc.createElement("div");
    controls.className = "pinkie-user-settings__segments";
    controls.dataset.pkMetreWebControls = "1";
    line.control.append(controls);

    const createChoice = (label: string, action: string, aria: string): HTMLButtonElement => {
      const button = doc.createElement("button");
      button.className = "pinkie-user-settings__choice";
      button.type = "button";
      button.textContent = label;
      button.dataset.pkMetreWebAction = action;
      button.setAttribute("aria-label", aria);
      controls.append(button);
      return button;
    };

    const enableBtn = createChoice("开启新版", "enable", "开启新版 Metre（实验性）");
    const rollbackBtn = createChoice("关闭（回退旧版）", "rollback", "关闭新版 Metre 并回退旧版");

    const note = doc.createElement("p");
    note.className = "pinkie-user-settings__soft-note";
    note.dataset.pkMetreWebStatus = "1";
    note.setAttribute("role", "status");
    note.setAttribute("aria-live", "polite");
    note.textContent = METRE_WEB_FLAG_STATUS_PENDING;
    host.append(note);

    let enabled: boolean | null = null;
    let writeConfirmed = false;
    let writeError = "";
    let busy = false;
    let currentMessage: string = METRE_WEB_FLAG_STATUS_PENDING;

    const setPressed = (button: HTMLButtonElement, pressed: boolean): void => {
      if (typeof kit.setPressed === "function") {
        kit.setPressed(button, pressed);
      } else {
        button.setAttribute("aria-pressed", pressed ? "true" : "false");
      }
    };

    const paint = (): void => {
      setPressed(enableBtn, enabled === true);
      setPressed(rollbackBtn, enabled === false);
      enableBtn.disabled = busy;
      rollbackBtn.disabled = busy;
      note.textContent = currentMessage;
    };

    const say = (text: string): void => {
      currentMessage = text;
      paint();
    };

    paint();

    async function syncStatus(): Promise<void> {
      let result: unknown;
      try {
        result = await rpc("pinkie.metreWeb.status", {}, 8000);
      } catch {
        result = null;
      }
      // A late initial read cannot supersede a confirmed write.
      if (writeConfirmed) return;
      const typed =
        result && typeof result === "object"
          ? (result as { ok?: unknown; enabled?: unknown })
          : null;
      if (!typed || typeof typed.enabled !== "boolean" || typed.ok === false) {
        say(writeError || METRE_WEB_FLAG_STATUS_UNKNOWN);
        return;
      }
      enabled = typed.enabled;
      say(writeError || (enabled ? METRE_WEB_FLAG_STATUS_ON : METRE_WEB_FLAG_STATUS_OFF));
    }

    async function act(next: boolean): Promise<void> {
      if (busy) {
        return;
      }
      busy = true;
      paint();
      let result: unknown;
      let caughtError: unknown;
      try {
        result = await rpc("pinkie.metreWeb.set", { enabled: next }, 8000);
      } catch (caught) {
        caughtError = caught;
      } finally {
        busy = false;
      }
      const typed =
        result && typeof result === "object"
          ? (result as { ok?: unknown; enabled?: unknown })
          : null;
      if (caughtError || !typed || typed.ok === false || typed.enabled !== next) {
        writeError = resolveErrorText(result, caughtError);
        say(writeError);
        return;
      }
      writeConfirmed = true;
      writeError = "";
      enabled = next;
      if (next) {
        say(METRE_WEB_FLAG_STATUS_ON);
        if (doc.documentElement?.getAttribute("data-laolao-mode") === "metre") {
          navigate("/metre/");
        }
      } else {
        say(METRE_WEB_FLAG_STATUS_BACK);
        const pathname = String(getPathname() || "");
        if (pathname === "/metre" || pathname.startsWith("/metre/")) {
          navigate("/");
        }
      }
      paint();
    }

    enableBtn.addEventListener("click", () => {
      void act(true);
    });
    rollbackBtn.addEventListener("click", () => {
      void act(false);
    });
    void syncStatus();
  }

  const onSettingsEngines = (event: Event): void => {
    const detail = (event as CustomEvent<{ host?: SettingsEnginesHostLike }>).detail;
    mount(detail?.host);
  };

  const attach = (): void => {
    if (attached) {
      return;
    }
    attached = true;
    win.addEventListener("pinkie:settings-engines", onSettingsEngines);
    doc
      .querySelectorAll<SettingsEnginesHostLike>(".pinkie-user-settings__engines")
      .forEach((host) => mount(host));
  };

  const dispose = (): void => {
    if (!attached) {
      return;
    }
    attached = false;
    win.removeEventListener("pinkie:settings-engines", onSettingsEngines);
  };

  return { mount, attach, dispose };
}
