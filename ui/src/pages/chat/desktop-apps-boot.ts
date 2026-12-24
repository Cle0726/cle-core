/**
 * K6-15b: boot glue for desktop apps (作品装成桌面上的独立应用).
 *
 * Ported from super-pinkie `laolao-desktop-apps.js`: adds the「装到桌面」button
 * to the artifact viewer (via `pinkie:art-viewer`) and the「已装的应用」card to
 * the settings panel (via `pinkie:settings-ready`). No observers, timers or new
 * `window.__*` globals; the only published surface is `window.Pinkie.desktopApps`.
 * Settings-card I/O goes through `createDesktopAppsController`; install keeps
 * the legacy flow so the letter icon still reaches `pinkie.apps.install`.
 */
import { pngOf, type CanvasLike } from "../../lib/rich-chart/rich-chart.ts";
import {
  createDesktopAppsController,
  type DesktopAppsNative,
  type DesktopAppsNativeMessage,
  type DesktopAppsRequest,
} from "./desktop-apps-controller.ts";
import { appNameForArtifact, type DesktopAppArtifact } from "./desktop-apps-name.ts";

export interface InstallDesktopAppsOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
}

export interface PinkieDesktopAppsApi {
  mount: (target: Element | null | undefined) => void;
  hasNative: () => boolean;
}

export interface DesktopAppsBootHandle {
  publicApi: Readonly<PinkieDesktopAppsApi>;
  dispose: () => void;
}

type HostWindow = Window & Record<string, unknown>;

interface PermissionPicks {
  network: string[];
  files: boolean;
}

interface InstallChoice extends PermissionPicks {
  name: string;
}

const S = "pinkie-user-settings__";
// 256×256 圆角方块 + 名字第一个字。颜色按名字挑，同一件作品每次一样。
const COLORS: readonly string[] = [
  "#F26BA8",
  "#8E7CF0",
  "#4FB3E8",
  "#F2A65A",
  "#5BC79A",
  "#E8697A",
];
const FILES_PICK = "__files__";
const LEGACY_SCRIPT_SELECTOR = 'script[src*="/laolao-desktop-apps.js"]';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && (typeof value === "object" || typeof value === "function");
}

function pick(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[key];
  }
  return current;
}

function isElement(value: unknown): value is Element {
  return isRecord(value) && value["nodeType"] === 1 && typeof value["querySelector"] === "function";
}

function errorMessage(error: unknown): string {
  const message = pick(error, "message");
  return typeof message === "string" && message ? message : "不知道为什么";
}

function failureOf(value: unknown): Error | null {
  if (isRecord(value) && value["ok"] === false) {
    const error = value["error"];
    return new Error(error ? String(error) : "没有成功");
  }
  return null;
}

function toArtifact(item: Record<string, unknown>): DesktopAppArtifact {
  return item as unknown as DesktopAppArtifact;
}

function defaultWindow(): HostWindow | undefined {
  return typeof window === "undefined" ? undefined : (window as unknown as HostWindow);
}

/** Encode a generated icon without importing retired product chart assets. */
export async function encodeDesktopAppIcon(canvas: HTMLCanvasElement): Promise<string> {
  const url = canvas.toDataURL("image/png");
  if (/^data:image\/png;base64,./.test(url)) {
    return url;
  }
  // WebKit can return data:,; keep the same toBlob / dataURL / pixel fallback.
  const blob = await pngOf(canvas as unknown as CanvasLike);
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      resolve(typeof reader.result === "string" ? reader.result : "");
    });
    reader.addEventListener("error", () => {
      reject(reader.error ?? new Error("读不出图标"));
    });
    reader.readAsDataURL(blob);
  });
}

export function installDesktopApps(
  options: InstallDesktopAppsOptions = {},
): DesktopAppsBootHandle | null {
  const win = options.win ?? defaultWindow();
  if (!win) {
    return null;
  }
  const doc = options.doc ?? win.document;
  const hasLegacyScript = (): boolean => Boolean(doc.querySelector(LEGACY_SCRIPT_SELECTOR));
  const existingPinkie = win["Pinkie"];
  if (isRecord(existingPinkie) && existingPinkie["desktopApps"] !== undefined) {
    return null;
  }
  // 碧琪旧版 laolao-desktop-apps.js 已经在页面上：让它管，内核这份不挂。
  if (doc.readyState === "complete" && hasLegacyScript()) {
    return null;
  }
  let pinkie: Record<string, unknown>;
  if (isRecord(existingPinkie)) {
    pinkie = existingPinkie;
  } else {
    pinkie = {};
    win["Pinkie"] = pinkie;
  }
  let disposed = false;
  let activated = false;

  const request = (method: string, params?: unknown, timeout = 20_000): Promise<unknown> => {
    const rpc = pick(win, "__laolaoSidebar", "gwRequest");
    return typeof rpc === "function"
      ? (rpc as DesktopAppsRequest)(method, params, timeout)
      : Promise.reject(new Error("网关未连接"));
  };
  const rpcOk = async (method: string, params?: unknown, timeout?: number): Promise<unknown> => {
    const value = await request(method, params, timeout);
    const failure = failureOf(value);
    if (failure) {
      throw failure;
    }
    return value;
  };
  const native: DesktopAppsNative = (message, timeout = 30_000) => {
    const call = win["pinkieNative"];
    return typeof call === "function"
      ? (call as DesktopAppsNative)(message, timeout)
      : Promise.reject(new Error("装到桌面要在碧琪 App 里用"));
  };
  const nativeOk = async (message: DesktopAppsNativeMessage): Promise<unknown> => {
    const value = await native(message, 30_000);
    const failure = failureOf(value);
    if (failure) {
      throw failure;
    }
    return value;
  };
  const hasNative = (): boolean =>
    Boolean(
      pick(win, "webkit", "messageHandlers", "pinkieNative") ||
      pick(win, "pywebview", "api", "pinkieNative"),
    );
  const isMac = /Mac/i.test(win.navigator.platform || "");
  const placeLabel = (): string => (isMac ? "「应用程序」文件夹" : "开始菜单和桌面");
  const toast = (text: string): void => {
    const direct = win["__laolaoToast"];
    if (typeof direct === "function") {
      (direct as (text: string) => void)(text);
      return;
    }
    const sidebar = win["__laolaoSidebar"];
    const viaSidebar = pick(sidebar, "toast");
    if (typeof viaSidebar === "function") {
      (viaSidebar as (this: unknown, text: string) => void).call(sidebar, text);
    }
  };

  const controller = createDesktopAppsController({
    request,
    native,
    isNativeHost: hasNative,
    toast,
  });

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };
  const button = (
    label: string,
    className: string,
    onClick: (event: MouseEvent) => void,
  ): HTMLButtonElement => {
    const node = el("button", className, label);
    node.type = "button";
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      onClick(event);
    });
    return node;
  };
  const appName = (item: Record<string, unknown>): string => appNameForArtifact(toArtifact(item));

  async function drawIcon(name: string): Promise<string> {
    try {
      const canvas = doc.createElement("canvas");
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return "";
      }
      let hash = 0;
      for (const ch of name) {
        hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
      }
      ctx.fillStyle = COLORS[hash % COLORS.length] ?? "#F26BA8";
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(16, 16, 224, 224, 52);
      } else {
        ctx.rect(16, 16, 224, 224);
      }
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.font = '600 132px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText([...name][0]?.toUpperCase() || "★", 128, 138);
      return await encodeDesktopAppIcon(canvas);
    } catch {
      return "";
    }
  }

  // 勾选框：默认都不勾。返回读勾选结果的函数。
  function permissionRows(box: HTMLElement, needs: unknown): () => PermissionPicks {
    const rawNetwork = pick(needs, "network");
    const network = Array.isArray(rawNetwork)
      ? rawNetwork.filter((origin): origin is string => typeof origin === "string")
      : [];
    const files = Boolean(pick(needs, "files"));
    if (!needs || (!network.length && !files)) {
      return () => ({ network: [], files: false });
    }
    const picks: [HTMLInputElement, string][] = [];
    box.append(
      el(
        "p",
        "pinkie-art-confirm__text pk-apps-dialog__perm-head",
        "这件作品想用到下面这些。默认都不给，要给就勾上：",
      ),
    );
    const list = el("div", "pk-apps-dialog__perms");
    const row = (label: string, value: string): void => {
      const line = el("label", "pk-apps-dialog__perm");
      const check = el("input");
      check.type = "checkbox";
      line.append(check, el("span", "", label));
      list.append(line);
      picks.push([check, value]);
    };
    for (const origin of network) {
      row("联网：" + origin.replace(/^[a-z]+:\/\//, ""), origin);
    }
    if (files) {
      row("读你选的文件", FILES_PICK);
    }
    box.append(list);
    return () => ({
      network: picks
        .filter(([check, value]) => check.checked && value !== FILES_PICK)
        .map(([, value]) => value),
      files: picks.some(([check, value]) => check.checked && value === FILES_PICK),
    });
  }

  // 碧琪弹层，装到桌面和卸载确认共用（皮肤走 artifacts.css 里 .pk-apps-dialog 那组）。
  // 确认回 read(box) 给的值；取消 / Esc / dispose 回 null。
  const activeModals = new Set<() => void>();
  function modal<T>(
    title: string,
    text: string,
    okLabel: string,
    read: (box: HTMLElement) => () => T,
    input?: HTMLInputElement,
  ): Promise<T | null> {
    return new Promise((resolve) => {
      if (disposed || activeModals.size > 0) {
        resolve(null);
        return;
      }
      const previous = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
      const mask = el(
        "div",
        "laolao-modal-mask pinkie-tools-mask pinkie-art-confirm pk-apps-dialog-mask",
      );
      // Activate the existing native modal skin when the sidebar injection has retired.
      mask.setAttribute("data-k6-sidebar-native", "");
      const box = el("div", "laolao-modal pinkie-tools-modal pk-apps-dialog");
      box.setAttribute("role", input ? "dialog" : "alertdialog");
      box.setAttribute("aria-label", title);
      box.setAttribute("aria-modal", "true");
      box.append(el("h3", "laolao-modal__title", title), el("p", "pinkie-art-confirm__text", text));
      if (input) {
        box.append(input);
      }
      const value = read(box);
      const buttons = el("div", "laolao-modal__buttons");
      let closed = false;
      function done(result: T | null): void {
        if (closed) {
          return;
        }
        closed = true;
        const ownedFocus = box.contains(doc.activeElement);
        mask.remove();
        doc.removeEventListener("keydown", onKey, true);
        activeModals.delete(cancel);
        if (!disposed && ownedFocus && previous?.isConnected) {
          previous.focus({ preventScroll: true });
        }
        resolve(result);
      }
      function cancel(): void {
        done(null);
      }
      function onKey(event: KeyboardEvent): void {
        if (event.isComposing || event.defaultPrevented) {
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          done(null);
        } else if (event.key === "Tab") {
          const focusable = Array.from(
            box.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])"),
          );
          const first = focusable[0];
          const last = focusable.at(-1);
          const active = doc.activeElement;
          if (
            first &&
            last &&
            (!box.contains(active) || (event.shiftKey ? active === first : active === last))
          ) {
            event.preventDefault();
            event.stopPropagation();
            (event.shiftKey ? last : first).focus({ preventScroll: true });
          }
        } else if (input && event.key === "Enter" && event.target === input) {
          event.preventDefault();
          done(value());
        }
      }
      doc.addEventListener("keydown", onKey, true);
      activeModals.add(cancel);
      const ok = button(okLabel, "laolao-modal__button laolao-modal__button--primary", () =>
        done(value()),
      );
      const cancelButton = button("取消", "laolao-modal__button", cancel);
      buttons.append(cancelButton, ok);
      box.append(buttons);
      mask.append(box);
      doc.body.append(mask);
      if (input) {
        input.focus();
        input.select();
      } else {
        cancelButton.focus({ preventScroll: true });
      }
    });
  }

  function nameBox(
    item: Record<string, unknown>,
    current: string | undefined,
    needs: unknown,
  ): Promise<InstallChoice | null> {
    const fallback = appName(item);
    const input = el("input", "pk-apps-dialog__name");
    input.value = current || fallback;
    input.maxLength = 40;
    input.setAttribute("aria-label", "应用名字");
    const hint = current
      ? "已经装过了。再装一次会换成作品现在的版本，名字也可以改。"
      : `装好以后在${placeLabel()}里有它自己的图标，双击直接打开，不用先开碧琪。默认不联网。`;
    return modal(
      "装到桌面",
      hint,
      current ? "重新装" : "装到桌面",
      (box) => {
        const picked = permissionRows(box, needs);
        return () => ({ name: input.value.trim() || fallback, ...picked() });
      },
      input,
    );
  }

  async function install(item: Record<string, unknown>, trigger: HTMLButtonElement): Promise<void> {
    const id = item["id"];
    const existing = await rpcOk("pinkie.apps.forArtifact", { id }).catch(() => null);
    const existingName = pick(existing, "app", "name");
    const needs = await rpcOk("pinkie.apps.needs", { id }).catch(() => null);
    const choice = await nameBox(
      item,
      typeof existingName === "string" ? existingName : undefined,
      needs,
    );
    if (!choice || disposed) {
      return;
    }
    const { name, network, files } = choice;
    trigger.disabled = true;
    try {
      const icon = await drawIcon(name);
      const result = await rpcOk("pinkie.apps.install", { id, name, icon, network, files }, 60_000);
      const appId = String(pick(result, "app", "id") ?? "");
      const appLabel = String(pick(result, "app", "name") ?? name);
      try {
        await nativeOk({ type: "installApp", appId });
      } catch (error) {
        // 入口没建成就别留半个应用：副本也删掉，用户看到的是「没装上」。
        await request("pinkie.apps.remove", { id: appId }).catch(() => null);
        throw error;
      }
      toast(`「${appLabel}」装好了，在${placeLabel()}里`);
      trigger.textContent = "已装到桌面";
    } catch (error) {
      toast("没装上：" + errorMessage(error));
    } finally {
      trigger.disabled = false;
    }
  }

  const onArtViewer = (event: Event): void => {
    if (disposed) {
      return;
    }
    const item = pick(event, "detail", "item");
    const actions = pick(event, "detail", "actions");
    if (!isRecord(item) || !isElement(actions) || item["kind"] !== "html" || !hasNative()) {
      return;
    }
    const trigger = button("装到桌面", "pinkie-art-btn pk-apps-install", () => {
      void install(item, trigger);
    });
    trigger.title = `装成${placeLabel()}里的独立应用`;
    actions.insertBefore(trigger, actions.firstChild);
    void controller.artifactViewerAction(toArtifact(item)).then((info) => {
      if (info.installed && trigger.isConnected) {
        trigger.textContent = "已装到桌面";
      }
    });
  };

  // ---------- 设置里的「已装的应用」 ----------
  async function uninstall(app: { id: string; name: string }, row: HTMLElement): Promise<void> {
    const ok = await modal(
      `卸载「${app.name}」？`,
      `${placeLabel()}里的图标和碧琪里存的副本会一起删掉，原来的作品文件不动。`,
      "卸载",
      () => () => true,
    );
    if (!ok || disposed) {
      return;
    }
    if (await controller.uninstall(app)) {
      row.remove();
    }
  }

  // 更新：名字、图标、勾选不变；新版本多用到的地址不自动放行，告诉用户要的话卸了重装再勾。
  async function update(app: { id: string; name: string }, list: HTMLElement): Promise<void> {
    await controller.update(app);
    if (!disposed) {
      await paintList(list);
    }
  }

  async function paintList(list: HTMLElement): Promise<void> {
    list.replaceChildren(el("p", S + "hint", "正在读…"));
    const view = await controller.listApps();
    if (disposed) {
      return;
    }
    if (view.error) {
      list.replaceChildren(el("p", S + "hint", view.error));
      return;
    }
    list.replaceChildren();
    if (view.empty || !view.rows.length) {
      list.append(
        el(
          "p",
          S + "hint",
          view.empty ?? "还没有。在作品预览里点「装到桌面」，网页作品就能变成单独的应用。",
        ),
      );
      return;
    }
    for (const entry of view.rows) {
      const app = { id: String(pick(entry.app, "id") ?? ""), name: entry.name };
      const row = el("div", S + "row pk-apps-row");
      const copy = el("div", S + "row-copy");
      copy.append(el("span", S + "row-title", entry.name), el("span", S + "hint", entry.note));
      const control = el("div", S + "row-control pk-apps-row__actions");
      for (const action of entry.actions) {
        if (action === "update") {
          control.append(
            button("更新成新版本", "pk-apps-update", () => {
              void update(app, list);
            }),
          );
        } else if (action === "open") {
          control.append(
            button("打开", "pinkie-art-btn", () => {
              nativeOk({ type: "openApp", appId: app.id }).catch((error: unknown) => {
                toast(errorMessage(error));
              });
            }),
          );
        } else {
          control.append(
            button("卸载", "pinkie-art-btn pk-apps-uninstall", () => {
              void uninstall(app, row);
            }),
          );
        }
      }
      row.append(copy, control);
      list.append(row);
    }
  }

  const mountedCards = new Set<HTMLElement>();
  const mount = (target: Element | null | undefined): void => {
    if (disposed || !target || !hasNative()) {
      return;
    }
    const host = target.querySelector("." + S + "scroll") ?? target;
    if (host.querySelector(".pk-apps-card")) {
      return;
    }
    const card = el("section", S + "card pk-apps-card");
    const head = el("header", S + "card-header");
    const icon = el("span", S + "icon", "▣");
    icon.setAttribute("aria-hidden", "true");
    head.append(icon, el("h3", S + "card-title", "已装的应用"));
    const list = el("div", "pk-apps-list");
    card.append(
      head,
      el(
        "p",
        S + "card-hint",
        `从作品装到${placeLabel()}的应用。卸载会把图标和碧琪里存的副本一起删掉，原来的作品文件不动。`,
      ),
      list,
    );
    const footer = host.querySelector("." + S + "footer");
    if (footer) {
      footer.before(card);
    } else {
      host.append(card);
    }
    mountedCards.add(card);
    void paintList(list);
  };

  const onSettingsReady = (event: Event): void => {
    const detail = pick(event, "detail");
    mount(isElement(detail) ? detail : null);
  };
  const publicApi: Readonly<PinkieDesktopAppsApi> = Object.freeze({ mount, hasNative });

  // 所有副作用都等到这里：页面上要是还有旧版 laolao-desktop-apps.js，就让它管，内核这份不挂。
  const activate = (): void => {
    if (disposed || activated || pinkie["desktopApps"] !== undefined || hasLegacyScript()) {
      return;
    }
    activated = true;
    pinkie["desktopApps"] = publicApi;
    win.addEventListener("pinkie:art-viewer", onArtViewer);
    win.addEventListener("pinkie:settings-ready", onSettingsReady);
    mount(doc.querySelector("#laolao-user-settings ." + S + "scroll"));
  };

  let waitingForReady = false;
  const stopWaiting = (): void => {
    if (!waitingForReady) {
      return;
    }
    waitingForReady = false;
    doc.removeEventListener("DOMContentLoaded", onReady);
    win.removeEventListener("load", onReady);
  };
  // "interactive" 时 DOMContentLoaded 可能已经发过了，所以 load 也挂一个兜底；谁先到谁算。
  function onReady(): void {
    if (!waitingForReady) {
      return;
    }
    stopWaiting();
    activate();
  }

  if (doc.readyState === "complete") {
    activate();
  } else {
    waitingForReady = true;
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
    win.addEventListener("load", onReady, { once: true });
  }

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    stopWaiting();
    win.removeEventListener("pinkie:art-viewer", onArtViewer);
    win.removeEventListener("pinkie:settings-ready", onSettingsReady);
    // Set 迭代时删掉当前项是安全的，cancel() 会把自己从 activeModals 里移除。
    for (const cancel of activeModals) {
      cancel();
    }
    activeModals.clear();
    for (const card of mountedCards) {
      card.remove();
    }
    mountedCards.clear();
    if (pinkie["desktopApps"] === publicApi) {
      delete pinkie["desktopApps"];
    }
  };

  return { publicApi, dispose };
}
