import { isForeignSidebarMenu } from "../sidebar-publish/sidebar-publish.ts";
import { connectionState, connectionStateLabel } from "./status.ts";
export interface SidebarConnectionHandle {
  sync(): void;
  dispose(): void;
}
export interface SidebarConnectionOptions {
  doc: Document;
  getFooter(): HTMLElement | null;
  connected(): boolean;
  serverVersion(): string | null | undefined;
  toast(message: string): void;
  watch?(sync: () => void): { stop(): void };
}
// super-pinkie 的账号条（头像、名字、档位、本周用量）。原生这份不另画一套，有它就交给它画。
type AccountBar = {
  paintBar(button: HTMLElement, label: string, state: string): void;
  barClick(button: HTMLElement, keyboard: boolean): void;
};
type Root = Window & {
  __laolaoUsage?: { link?: { latency?: unknown } };
  __pinkieUpdateDialog?: { open?: () => boolean };
  Pinkie?: { membership?: Partial<AccountBar> };
};
export function createSidebarConnection(
  options: SidebarConnectionOptions,
): SidebarConnectionHandle {
  const { doc } = options;
  const win = doc.defaultView as Root | null;
  let button: HTMLButtonElement | null = null;
  let menu: HTMLElement | null = null;
  let timer: { stop(): void } | undefined;
  let disposed = false;
  const latency = () => win?.["__laolaoUsage"]?.link?.latency;
  const accountBar = () => {
    const bar = win?.Pinkie?.membership;
    return bar?.paintBar && bar.barClick ? (bar as AccountBar) : null;
  };
  const repaint = () => sync();
  const legacy = () =>
    isForeignSidebarMenu(win as unknown as Record<string, unknown>) ||
    Array.from(doc.querySelectorAll<HTMLScriptElement>('script[src*="laolao-sidebar.js"]')).some(
      (script) =>
        !script.noModule &&
        ["", "module", "text/javascript", "application/javascript"].includes(
          script.type.trim().toLowerCase(),
        ),
    );
  function close(restore = false) {
    menu?.remove();
    menu = null;
    button?.setAttribute("aria-expanded", "false");
    doc.removeEventListener("pointerdown", outside, true);
    doc.removeEventListener("focusin", outside);
    win?.removeEventListener("keydown", keydown, true);
    if (restore && button?.isConnected) {
      button.focus({ preventScroll: true });
    }
  }
  function outside(event: Event) {
    if (
      event.target instanceof Node &&
      !menu?.contains(event.target) &&
      !button?.contains(event.target)
    ) {
      close();
    }
  }
  function keydown(event: KeyboardEvent) {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      !(event.target instanceof Node) ||
      (!menu?.contains(event.target) && !button?.contains(event.target))
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    close(true);
  }
  function open() {
    if (!button?.isConnected || legacy()) {
      return;
    }
    if (menu) {
      close(true);
      return;
    }
    menu = doc.createElement("div");
    menu.className = "laolao-menu";
    menu.setAttribute("data-k6-sidebar-native", "");
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", "连接详情");
    const ping = latency();
    for (const text of [
      "链路延迟：" + (Number.isFinite(ping) ? String(ping) + " ms" : "暂不可用"),
      "版本：" + (options.serverVersion() || "暂不可用"),
      "累计估算：" +
        (doc.querySelector(".laolao-usage__chip--cost .laolao-usage__value")?.textContent || "—"),
    ]) {
      const row = doc.createElement("div");
      row.className = "pinkie-connection-detail";
      row.textContent = text;
      menu.append(row);
    }
    const action = doc.createElement("button");
    action.type = "button";
    action.className = "laolao-menu__item";
    action.textContent = "检查更新";
    action.addEventListener("click", () => {
      close(true);
      if (!win?.["__pinkieUpdateDialog"]?.open?.()) {
        options.toast("请到设置中的「关于与更新」检查更新");
      }
    });
    menu.append(action);
    doc.body.append(menu);
    const rect = button.getBoundingClientRect();
    const { width, height } = menu.getBoundingClientRect();
    const below = rect.bottom + 6;
    menu.style.left =
      Math.max(8, Math.min(rect.right - width, (win?.innerWidth ?? 0) - width - 8)) + "px";
    menu.style.top =
      (below + height <= (win?.innerHeight ?? 0) - 8 ? below : Math.max(8, rect.top - height - 6)) +
      "px";
    button.setAttribute("aria-expanded", "true");
    doc.addEventListener("pointerdown", outside, true);
    doc.addEventListener("focusin", outside);
    win?.addEventListener("keydown", keydown, true);
    action.focus({ preventScroll: true });
  }
  function removeOwned() {
    close();
    button?.remove();
    button = null;
  }
  function sync() {
    if (disposed) {
      return;
    }
    const footer = options.getFooter();
    if (
      !footer ||
      legacy() ||
      Array.from(footer.querySelectorAll(".pinkie-connection-status")).some(
        (node) => node !== button,
      )
    ) {
      removeOwned();
      return;
    }
    if (!button || button.parentElement !== footer) {
      removeOwned();
      button = doc.createElement("button");
      button.type = "button";
      button.className = "pinkie-connection-status";
      button.setAttribute("data-k6-sidebar-native", "");
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-expanded", "false");
      const dot = doc.createElement("span");
      dot.className = "pinkie-connection-status__dot";
      dot.setAttribute("aria-hidden", "true");
      const label = doc.createElement("span");
      label.className = "pinkie-connection-status__label";
      const arrow = doc.createElement("span");
      arrow.textContent = "▾";
      arrow.setAttribute("aria-hidden", "true");
      button.append(dot, label, arrow);
      button.addEventListener("click", (event) => {
        const bar = accountBar();
        if (bar) {
          bar.barClick(event.currentTarget as HTMLElement, event.detail === 0);
        } else {
          open();
        }
      });
      footer.prepend(button);
    }
    const state = connectionState(options.connected(), latency());
    const label = connectionStateLabel(
      state,
      doc.documentElement.getAttribute("data-laolao-mode") === "metre",
    );
    if (button.dataset.state !== state) {
      button.dataset.state = state;
    }
    const bar = accountBar();
    if (bar) {
      bar.paintBar(button, label, state);
    } else {
      const aria = label + "，查看连接详情";
      if (button.getAttribute("aria-label") !== aria) {
        button.setAttribute("aria-label", aria);
      }
      const text = button.querySelector(".pinkie-connection-status__label");
      if (text && text.textContent !== label) {
        text.textContent = label;
      }
    }
    timer ??= options.watch?.(sync);
  }
  win?.addEventListener("pinkie:account", repaint);
  return {
    sync,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      win?.removeEventListener("pinkie:account", repaint);
      timer?.stop();
      timer = undefined;
      removeOwned();
    },
  };
}
