import type { ApplicationContext } from "../../app/context.ts";
import { redactToolDetail } from "../../lib/browser-redact.ts";
import type { MetreLockBridge } from "../../lib/metre-lock/metre-lock.ts";
import type { NativeRpcController, NativeRpcPrefs } from "../../lib/native-rpc/index.ts";
import { friendlyError, productSettingsPanel } from "./product-settings-panel.ts";
import {
  isAbsoluteProjectPath,
  pickSettingsProjectFolder,
  type FolderWindow,
} from "./project-folder-picker.ts";
import type { QuickSettingsProps } from "./quick.ts";
import {
  authMode,
  guardPresentation,
  isObject,
  kernelCredit,
  remoteAccessEnabled,
} from "./user-settings-rules.ts";

export type SettingsRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>;
type SettingsWindow = FolderWindow & {
  __laolaoUserSettingsPageLoaded?: boolean;
  __pinkieNativeBridge?: Pick<NativeRpcController, "loadPrefs" | "savePrefs" | "pinkieNative">;
  __pinkieMetreLock?: MetreLockBridge;
  __pinkieUpdateDialog?: { open: () => boolean };
  PinkieArtifacts?: { openShortcuts?: () => unknown };
  __pinkieRunNotify?: {
    prefs: { list?: boolean; title?: boolean };
    setPrefs: (prefs: { list?: boolean; title?: boolean }) => void;
  };
  Pinkie?: {
    pageTools?: { putIcon?: (node: HTMLElement, icon: string) => void };
    official?: { mount?: (host: HTMLElement) => unknown };
  };
  __pinkieModelSetup?: { mount?: (host: HTMLElement) => unknown };
  __pinkieCapabilities?: { mount?: (host: HTMLElement) => unknown };
  __laolaoUsage?: { view?: Record<string, unknown>; refresh?: () => Promise<unknown> };
  pywebview?: {
    api?: {
      browser_proxy_get?: () => Promise<unknown>;
      browser_proxy_set?: (params: { mode: string; server: string }) => Promise<unknown>;
    };
  };
};
const prefix = "pinkie-user-settings__";
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

const CHANNEL_LABELS: Readonly<Record<string, string>> = Object.freeze({
  telegram: "Telegram",
  discord: "Discord",
  slack: "Slack",
  whatsapp: "WhatsApp",
  signal: "Signal",
  imessage: "iMessage",
});

function prettyHotkey(value: string | null, isMac: boolean): string {
  if (!value) {
    return "已关闭";
  }
  const labels: Readonly<Record<string, string>> = isMac
    ? {
        alt: "⌥",
        option: "⌥",
        ctrl: "⌃",
        control: "⌃",
        shift: "⇧",
        cmd: "⌘",
        command: "⌘",
        space: "Space",
      }
    : { alt: "Alt", ctrl: "Ctrl", control: "Ctrl", shift: "Shift", cmd: "Win", space: "Space" };
  return value
    .split("+")
    .map((part) => labels[part.trim().toLowerCase()] || part.trim().toUpperCase())
    .join(isMac ? "" : "+");
}

// Keep the Product's localized settings guidance, but do not put the original
// Error object (including arbitrary fields or stack) in the console or UI.
function friendlyHotkeyError(error: unknown): string {
  const original = String(record(error).message || error || "");
  const diagnostic = redactToolDetail(original);
  globalThis.console?.warn?.("[pinkie] 设置操作没完成", diagnostic);
  if (/(?:hash|version|conflict)/i.test(original)) {
    return "设置刚刚有变化，请重新打开后再试。";
  }
  if (/(?:schema|invalid|required|validation|parse)/i.test(original)) {
    return "这项设置不符合当前要求，请检查高级设置。";
  }
  if (/(?:unauthori[sz]ed|forbidden|permission|authentication|token)/i.test(original)) {
    return "当前连接没有修改权限。";
  }
  if (/(?:timeout|timed out|disconnect|connection|network|closed)/i.test(original)) {
    return "连接暂时中断，请恢复连接后重试。";
  }
  const plain = diagnostic
    .replace(/openclaw(?:\.json)?/gi, "设置")
    .replace(/gateway/gi, "网关")
    .replace(/config(?:uration)?/gi, "设置")
    .replace(/\s+/g, " ")
    .trim();
  return /[㐀-鿿]/.test(plain) && diagnostic === original && !/\n\s+at\s|[{}]/.test(original)
    ? plain
    : "操作没有完成，请到高级设置查看原因。";
}

export function mountSettingsUserCards(
  root: HTMLElement,
  request: SettingsRequest,
  settings: () => QuickSettingsProps | undefined = () => undefined,
): () => void {
  const doc = root.ownerDocument;
  const win = doc.defaultView as SettingsWindow;
  const abort = new AbortController();
  const { signal } = abort;
  const active = () =>
    root.isConnected && !signal.aborted && !win["__laolaoUserSettingsPageLoaded"];
  const make = <T extends keyof HTMLElementTagNameMap>(
    tag: T,
    kind: string,
    parent: HTMLElement,
    text?: string,
  ) => {
    const node = doc.createElement(tag);
    node.className = prefix + kind;
    if (text !== undefined) {
      node.textContent = text;
    }
    parent.append(node);
    return node;
  };
  const card = (icon: string, title: string, hint: string) => {
    const section = make("section", "card", root);
    const header = make("header", "card-header", section);
    const symbol = make("span", "icon", header);
    win.Pinkie?.pageTools?.putIcon?.(symbol, icon);
    make("h3", "card-title", header, title);
    make("p", "card-hint", section, hint);
    return section;
  };
  const row = (host: HTMLElement, label: string, hint = "") => {
    const item = make("div", "row", host);
    const copy = make("div", "row-copy", item);
    make("span", "row-title", copy, label);
    if (hint) {
      make("span", "hint", copy, hint);
    }
    return { item, control: make("div", "row-control", item) };
  };
  const pressed = (el: HTMLElement, value: boolean) => {
    el.classList.toggle("is-selected", value);
    el.setAttribute("aria-pressed", String(value));
  };
  const button = (host: HTMLElement, title: string, click: () => void, kind = "button") => {
    const el = make("button", kind, host, title);
    el.type = "button";
    el.addEventListener(
      "click",
      () => {
        if (active()) {
          click();
        }
      },
      { signal },
    );
    return el;
  };
  const status = (parent: HTMLElement) => {
    const el = make("p", "status", parent);
    el.setAttribute("aria-live", "polite");
    return el;
  };
  let started = false;
  function install() {
    if (started || !active()) {
      return;
    }
    started = true;
    root.hidden = false;
    // The official service remains a Product-owned host capability. Mount its
    // existing UI only; never implement its trust/permission operations here.
    const product = doc.documentElement.dataset.pinkieNativeGlass === "1";
    let connectionConfig: Record<string, unknown> | null = null;
    let paintConnections = () => {};
    const primary = product
      ? productSettingsPanel({
          root,
          active,
          signal,
          request,
          card,
          row,
          make,
          button,
          pressed,
          status,
          settings,
          onConfig: (cfg) => {
            connectionConfig = cfg;
            paintConnections();
          },
        })
      : null;
    if (!product) {
      win.Pinkie?.official?.mount?.(root);
      win["__pinkieModelSetup"]?.mount?.(root);
    }
    const notify = card("bell", "通知与快捷", "碧琪在后台做完事或等你回答时，用系统通知告诉你。");
    const notifyStatus = status(notify);
    const showNotify = (text: string, state: "success" | "error") => {
      notifyStatus.textContent = text;
      notifyStatus.dataset.state = state;
    };
    let prefs: NativeRpcPrefs = {};
    const switches: Array<{ button: HTMLButtonElement; value: (p: NativeRpcPrefs) => boolean }> =
      [];
    let saving = false;
    const paint = (value: NativeRpcPrefs) => {
      if (!active()) {
        return;
      }
      prefs = value;
      primary?.paintStyle(value);
      for (const item of switches) {
        item.button.setAttribute("aria-checked", String(item.value(value)));
        item.button.disabled = saving;
      }
      const hotkey = value.hotkey;
      keyLabel.textContent = prettyHotkey(
        hotkey === null
          ? null
          : typeof hotkey === "string" && hotkey !== "default" && hotkey
            ? hotkey
            : defaultHotkey,
        isMac,
      );
    };
    async function save(
      patch: Record<string, unknown>,
      receipt: string,
      after?: () => Promise<unknown>,
    ): Promise<boolean> {
      if (saving || !active()) {
        return false;
      }
      saving = true;
      for (const item of switches) {
        item.button.disabled = true;
      }
      try {
        const bridge = win["__pinkieNativeBridge"];
        const result = record(
          await (bridge ? bridge.savePrefs(patch) : request("pinkie.prefs.set", patch)),
        );
        if (!active()) {
          return false;
        }
        if (!Object.keys(result).length || result.ok === false) {
          throw new Error(typeof result.error === "string" ? result.error : "保存未确认");
        }
        paint(result);
        if (!bridge) {
          win.dispatchEvent(new CustomEvent("pinkie:prefs-change", { detail: result }));
        }
        if (after) {
          await after();
        }
        if (!active()) {
          return false;
        }
        showNotify(receipt, "success");
        return true;
      } catch (error) {
        if (active()) {
          showNotify("没保存上：" + friendlyError(error), "error");
        }
        return false;
      } finally {
        saving = false;
        if (active()) {
          paint(prefs);
        }
      }
    }

    const toggle = (
      label: string,
      hint: string,
      aria: string,
      value: (p: NativeRpcPrefs) => boolean,
      change: (on: boolean) => void,
    ) => {
      const el = button(
        row(notify, label, hint).control,
        "",
        () => change(el.getAttribute("aria-checked") !== "true"),
        "switch",
      );
      el.setAttribute("aria-label", aria);
      el.setAttribute("role", "switch");
      el.disabled = true;
      make("span", "switch-knob", el);
      switches.push({ button: el, value });
      return el;
    };
    toggle(
      "做完时",
      "一轮跑了 1 分钟以上、你又不在看碧琪时，发一条系统通知。",
      "做完时通知",
      (p) => p.notify?.done !== false,
      (on) => void save({ notify: { done: on } }, on ? "做完时会通知你" : "做完时不再通知"),
    );
    toggle(
      "等我回答时",
      "碧琪提问、或有事等你拍板时提醒。",
      "等我回答时通知",
      (p) => p.notify?.waiting !== false,
      (on) =>
        void save({ notify: { waiting: on } }, on ? "等你回答时会通知你" : "等你回答时不再通知"),
    );
    const isMac = /Mac/i.test(win.navigator.platform || win.navigator.userAgent);
    toggle(
      isMac ? "菜单栏图标" : "托盘图标",
      "从这里新建会话、快速提问、看正在运行的会话。",
      "显示菜单栏图标",
      (p) => p.menubar !== false,
      (on) =>
        void save({ menubar: on }, on ? "图标已显示" : "图标已隐藏", async () =>
          win["__pinkieNativeBridge"]?.pinkieNative({ type: "setMenubar", enabled: on }),
        ),
    );
    toggle(
      "碧琪自己分工",
      product
        ? "一条消息里有几件互不相干的大活时，碧琪直接分头并行做。关掉后她只提一张卡片，等你点了才开。"
        : "一条消息里有几件互不相干的大活时，碧琪直接分头并行做。",
      "碧琪自己分工",
      (p) => p.autoSplit !== false,
      (on) => void save({ autoSplit: on }, on ? "大活会自己分头做" : "分头做之前会先问你"),
    );
    const keys = row(notify, "快速提问快捷键", "在任何地方按下，弹出小窗直接问碧琪。").control;
    const defaultHotkey = isMac ? "Alt+Space" : "Ctrl+Alt+Space";
    const keyLabel = make(
      "kbd",
      "kbd",
      keys,
      product ? prettyHotkey(defaultHotkey, isMac) : "读取中…",
    );
    async function setHotkey(accelerator: string | null) {
      const bridge = win["__pinkieNativeBridge"];
      if (!bridge || saving) {
        showNotify("此环境没有可用的原生快捷键桥接。", "error");
        return;
      }
      try {
        const data = record(await bridge.pinkieNative({ type: "setHotkey", accelerator }));
        if (!active()) {
          return;
        }
        if (data.ok === false) {
          showNotify(
            typeof data.error === "string" && data.error
              ? friendlyHotkeyError(data.error)
              : "这个快捷键用不了",
            "error",
          );
          return;
        }
        if (
          data.accelerator !== null &&
          (typeof data.accelerator !== "string" || !data.accelerator.trim())
        ) {
          throw new Error("这个快捷键用不了");
        }
        const value = data.accelerator;
        const display = prettyHotkey(value, isMac);
        const conflict = `这个快捷键被占用了，已改用 ${display}`;
        const saved = await save(
          { hotkey: value },
          data.conflict ? conflict : value ? `快捷键改成 ${display}` : "快捷键已关闭",
        );
        // A rejected save must retain its own error receipt; the fallback
        // accelerator is only announced as installed after durable confirmation.
        if (saved && active() && data.conflict) {
          showNotify(conflict, "error");
        }
      } catch (error) {
        if (active()) {
          showNotify("快捷键没改成：" + friendlyHotkeyError(error), "error");
        }
      }
    }
    const edit = button(keys, "修改", () => {
      edit.disabled = true;
      keyLabel.textContent = "按下新的组合键…";
      const capture = (event: KeyboardEvent) => {
        if (!active()) {
          win.removeEventListener("keydown", capture, true);
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (["Shift", "Alt", "Control", "Meta"].includes(event.key)) {
          return;
        }
        const parts = [
          event.metaKey && "Cmd",
          event.ctrlKey && "Ctrl",
          event.altKey && "Alt",
          event.shiftKey && "Shift",
        ].filter(Boolean);
        const code =
          event.code === "Space"
            ? "Space"
            : /^(?:Key[A-Z]|Digit\d)$/.test(event.code)
              ? event.code.replace(/^(?:Key|Digit)/, "")
              : "";
        if (event.key !== "Escape" && (!parts.length || !code)) {
          showNotify("要至少带一个修饰键，再加字母、数字或空格", "error");
          return;
        }
        win.removeEventListener("keydown", capture, true);
        edit.disabled = false;
        paint(prefs);
        if (event.key === "Escape") {
          // Disabling the recorder can move focus to body. Restore only that
          // lost focus; never steal it from another deliberately focused control.
          if (doc.activeElement === doc.body) {
            edit.focus({ preventScroll: true });
          }
        } else {
          void setHotkey([...parts, code].join("+"));
        }
      };
      win.addEventListener("keydown", capture, { capture: true, signal });
    });
    const disableHotkey = button(keys, "关闭", () => void setHotkey(null));
    if (product) {
      edit.classList.add(prefix + "button--small");
      disableHotkey.classList.add(prefix + "button--small");
    }
    const shortcuts = button(keys, "全部快捷键", () => {
      const open = win.PinkieArtifacts?.openShortcuts;
      if (!open) {
        notifyStatus.textContent = "快捷键面板暂不可用。";
        return;
      }
      void Promise.resolve(open()).catch(() => {
        if (active()) {
          notifyStatus.textContent = "快捷键面板没打开，请重试。";
        }
      });
    });
    shortcuts.classList.add(prefix + "button--small", prefix + "all-keys");
    if (product) {
      notify.append(notifyStatus);
      win.Pinkie?.official?.mount?.(root);
      win["__pinkieModelSetup"]?.mount?.(root);
    }
    const detailCards = primary?.buildDetail();
    const markGroup = make(
      "div",
      "segments",
      detailCards?.marks ??
        row(notify, "碧琪做完时提醒我", "系统通知和界面提醒可以分别关闭。").control,
    );
    const marks = (["list", "title"] as const).map((key) => {
      const control = button(
        markGroup,
        key === "list" ? "会话列表标记" : "标题和图标",
        () => {
          const api = win["__pinkieRunNotify"];
          if (api) {
            const on = api.prefs[key] === false;
            api.setPrefs({ [key]: on });
            syncMarks();
            detailCards?.receipt(
              `${key === "list" ? "会话列表标记" : "标题和图标"}：${on ? "已打开" : "已关闭"}`,
            );
          }
        },
        "choice",
      );
      return { key, control };
    });
    function syncMarks() {
      if (!active()) {
        return;
      }
      const api = win["__pinkieRunNotify"];
      for (const { key, control } of marks) {
        control.disabled = !api;
        pressed(control, api?.prefs[key] !== false);
      }
    }
    syncMarks();
    win.addEventListener("pinkie:run-notify-prefs", syncMarks, { signal });

    let prefsEpoch = 0;
    win.addEventListener(
      "pinkie:prefs-change",
      (event) => {
        prefsEpoch++;
        paint(record((event as CustomEvent).detail));
      },
      { signal },
    );
    const atPrefs = prefsEpoch;
    const prefsBridge = product && win["__pinkieNativeBridge"];
    const initialPrefs =
      prefsBridge && typeof prefsBridge.loadPrefs === "function"
        ? prefsBridge.loadPrefs(true)
        : request("pinkie.prefs.get", {});
    void initialPrefs.then(
      (data) => {
        if (atPrefs === prefsEpoch) {
          paint(record(data));
        }
      },
      () => {
        if (active()) {
          notifyStatus.textContent = "暂时无法读取通知设置。";
        }
      },
    );

    const backup = card("about", "关于与更新", "查看版本和本机累计用量。");
    const version = make("span", "value", row(backup, "版本").control, "读取中…");
    type ShellContext = Partial<Pick<ApplicationContext, "config" | "gateway" | "overlays">>;
    const shellContext = () =>
      (doc.querySelector("openclaw-app-shell") as (HTMLElement & { context?: ShellContext }) | null)
        ?.context;
    const guard = make("span", "value", row(backup, "产品设定").control, "读取中…");
    const detail = make("p", "soft-note", backup);
    detail.hidden = true;
    guard.classList.add(prefix + "guard");
    detail.classList.add(prefix + "guard-detail");
    const displayGuard = (data: unknown) => {
      if (!active()) {
        return;
      }
      const view = guardPresentation(data == null ? null : record(data));
      guard.textContent = view.label;
      guard.dataset.tone = view.tone;
      detail.textContent = view.detail;
      detail.hidden = !view.detail;
    };
    let guardEpoch = 0;
    function loadGuard() {
      const ticket = ++guardEpoch;
      void request("pinkie.guard.status", {}).then(
        (value) => {
          if (ticket === guardEpoch) {
            displayGuard(value);
          }
        },
        () => {
          if (ticket === guardEpoch) {
            displayGuard(null);
          }
        },
      );
    }
    loadGuard();

    const lockRow = row(backup, "开发者模式");
    lockRow.item.hidden = true;
    const lockControls = make("div", "segments", lockRow.control);
    lockControls.classList.add(prefix + "segments--wrap");
    const lockStatus = make("span", "value", lockControls, "已上锁");
    lockStatus.classList.add(prefix + "guard");
    let lockData: Record<string, unknown> = {};
    let lockBusy = false,
      lockEpoch = 0;
    function showLock(value: unknown) {
      if (!active()) {
        return;
      }
      lockData = record(value);
      lockRow.item.hidden = !lockData.required;
      const cooling = Number(lockData.retryAfterMs || 0) > 0;
      lockStatus.textContent = lockData.unlocked
        ? "已解锁"
        : lockData.configured === false
          ? "未配置"
          : cooling
            ? "冷却中"
            : "已上锁";
      lockStatus.dataset.tone = lockData.unlocked
        ? "ok"
        : lockData.configured === false || cooling
          ? "warn"
          : "";
      lockAction.textContent = lockData.unlocked ? "重新上锁" : "解锁";
      lockAction.disabled = lockBusy || lockData.configured === false;
    }
    const lockAction = button(lockControls, "重新上锁", () => void changeLock());
    lockAction.classList.add(prefix + "button--small");
    const lockNote = status(backup);
    async function changeLock() {
      if (!active() || lockBusy || !lockData.required || lockData.configured === false) {
        return;
      }
      const lock = win["__pinkieMetreLock"];
      if (!lock && !lockData.unlocked) {
        return;
      }
      lockBusy = true;
      lockAction.disabled = true;
      const ticket = ++lockEpoch;
      try {
        let value: unknown;
        if (lock) {
          if (lockData.unlocked) {
            await lock.lock();
          } else {
            await lock.ensureUnlocked();
          }
          value = await lock.status(true);
        } else {
          value = await request("pinkie.guard.metreLock", {});
        }
        if (ticket === lockEpoch) {
          showLock(value);
        }
      } catch {
        if (active()) {
          lockNote.textContent = "操作未完成，请重试。";
        }
      } finally {
        lockBusy = false;
        if (active()) {
          lockAction.disabled = lockData.configured === false;
        }
      }
    }
    function loadLock() {
      const lock = win["__pinkieMetreLock"];
      const cached = lock?.cachedStatus?.();
      if (cached) {
        showLock(cached);
      }
      const ticket = ++lockEpoch;
      void (lock ? lock.status(true) : request("pinkie.guard.metreStatus", {})).then(
        (value) => {
          if (ticket === lockEpoch) {
            showLock(value);
          }
        },
        () => {
          if (ticket === lockEpoch) {
            showLock(null);
          }
        },
      );
    }
    win.addEventListener(
      "pinkie:metre-lock-change",
      (event) => {
        lockEpoch++;
        showLock((event as CustomEvent).detail);
      },
      { signal },
    );
    loadLock();

    const updateRow = row(backup, "检查更新");
    const updateButton = button(updateRow.control, "检查更新", () => void checkUpdates());
    const updateStatus = status(backup);
    let updating = false;
    function showUpdate(text: string, state: string) {
      if (active()) {
        updateStatus.textContent = text;
        updateStatus.dataset.state = state;
      }
    }
    async function checkUpdates() {
      if (updating || !active()) {
        return;
      }
      updating = true;
      updateButton.disabled = true;
      showUpdate("正在打开更新检查…", "busy");
      try {
        if (win["__pinkieUpdateDialog"]?.open()) {
          showUpdate("更新窗口已打开。", "success");
          return;
        }
        const overlays =
          shellContext()?.overlays ??
          Array.from(doc.querySelectorAll("*"))
            .map((node) => (node as Element & { context?: ShellContext }).context?.overlays)
            .find((owner) => typeof owner?.runUpdate === "function");
        if (typeof overlays?.runUpdate !== "function") {
          showUpdate("暂时无法打开更新入口，请到高级设置的更新页查看。", "error");
          return;
        }
        await overlays.runUpdate();
        showUpdate("更新检查已启动；如应用正在更新，等它重新连接即可。", "success");
      } catch (error) {
        const message = String(record(error).message || error || "");
        const visible = /(?:hash|version|conflict)/i.test(message)
          ? "设置刚刚有变化，请重新打开后再试。"
          : /(?:schema|invalid|required|validation|parse)/i.test(message)
            ? "这项设置不符合当前要求，请检查高级设置。"
            : /(?:unauthori[sz]ed|forbidden|permission|authentication|token)/i.test(message)
              ? "当前连接没有修改权限。"
              : /(?:timeout|timed out|disconnect|connection|network|closed)/i.test(message)
                ? "连接暂时中断，请恢复连接后重试。"
                : "操作没有完成，请到高级设置查看原因。";
        showUpdate("检查失败：" + visible, "error");
      } finally {
        updating = false;
        if (active()) {
          updateButton.disabled = false;
        }
      }
    }

    const usageLabel = make("div", "usage-label", backup, "用量统计");
    usageLabel.setAttribute("aria-hidden", "true");

    const usageGrid = make("div", "usage-grid", backup);
    const usageValues = new Map<string, HTMLElement>();
    for (const [key, title] of [
      ["input", "输入"],
      ["output", "输出"],
      ["cacheRead", "缓存读"],
      ["requests", "请求"],
      ["cost", "累计估算"],
    ]) {
      const chip = make("div", "usage-chip", usageGrid);
      make("span", "usage-name", chip, title);
      const value = make("strong", "usage-value", chip, "—");
      value.dataset.usageKey = key;
      usageValues.set(key, value);
    }
    const tokenCount = (value: number) => {
      for (const [divisor, suffix] of [
        [1e9, "B"],
        [1e6, "M"],
        [1e3, "K"],
      ] as const) {
        if (value >= divisor) {
          return (value / divisor).toFixed(1).replace(/\.0$/, "") + suffix;
        }
      }
      return String(Math.round(value));
    };
    const usageStatus = status(backup);
    const kernelNote = make("p", "soft-note", backup, kernelCredit("读取中…"));
    let boundContext: ShellContext | undefined;
    let stopConfig: (() => void) | undefined;
    let stopGateway: (() => void) | undefined;
    function syncVersion() {
      if (!active()) {
        return;
      }
      const ctx = shellContext();
      const value =
        ctx?.config?.current?.serverVersion ||
        ctx?.gateway?.snapshot?.hello?.server?.version ||
        "暂不可用";
      const versionText = String(value);
      const creditText = kernelCredit(value);
      if (version.textContent !== versionText) {
        version.textContent = versionText;
      }
      if (kernelNote.textContent !== creditText) {
        kernelNote.textContent = creditText;
      }
    }
    function bindVersion() {
      const ctx = shellContext();
      if (ctx !== boundContext) {
        stopConfig?.();
        stopGateway?.();
        boundContext = ctx;
        stopConfig = ctx?.config?.subscribe?.(syncVersion);
        stopGateway = ctx?.gateway?.subscribe?.(syncVersion);
      }
      syncVersion();
    }
    bindVersion();
    signal.addEventListener(
      "abort",
      () => {
        stopConfig?.();
        stopGateway?.();
      },
      { once: true },
    );
    win.addEventListener(
      "pinkie:sidebar-gateway-ready",
      () => {
        bindVersion();
        loadLock();
        loadGuard();
      },
      { signal },
    );
    let refreshedUsage: SettingsWindow["__laolaoUsage"];
    function syncUsage() {
      if (!active()) {
        return;
      }
      const usage = win["__laolaoUsage"];
      if (!usage) {
        return;
      }
      if (usage !== refreshedUsage && usage.refresh) {
        refreshedUsage = usage;
        void usage.refresh().then(syncUsage, () => {});
      }
      for (const [key, node] of usageValues) {
        const value = usage.view?.[key];
        node.textContent =
          typeof value !== "number" || !Number.isFinite(value)
            ? "—"
            : key === "cost"
              ? "$" + value.toFixed(2)
              : tokenCount(value);
      }
      if (usage.view) {
        usageStatus.textContent = "用量数据已更新。";
        usageStatus.dataset.state = "success";
      }
    }
    syncUsage();

    const project = card("phone", "连接", "管理手机配对和已连接的应用。");
    const connectionStatus = status(project);
    button(row(project, "手机版配对", "把手机连接到这台碧琪。").control, "配对移动设备", () => {
      const native = doc.querySelector<HTMLButtonElement>(
        ".qs-card--security .qs-row__value--action",
      );
      if (!native || native.disabled) {
        connectionStatus.textContent = "当前连接暂不支持手机配对。";
      } else {
        native.click();
        connectionStatus.textContent = "已打开手机配对。";
      }
    });
    function mountMessaging(key: "wechat" | "feishu", title: string, agent: string) {
      const section = make("div", "messaging-connection", project);
      section.dataset.messagingChannel = key;
      const prefixRpc = "pinkie." + key;
      const panel = make("div", "messaging-panel", section);
      panel.hidden = true;
      const qr = make("img", "messaging-qr", panel);
      qr.alt = "用手机 " + title + " 扫描连接";
      const link = make("a", "messaging-link", panel, "打开" + title + "连接链接");
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const code = make("input", "messaging-input", panel);
      code.inputMode = "numeric";
      code.autocomplete = "one-time-code";
      code.maxLength = 12;
      code.setAttribute("aria-label", "手机微信显示的数字");
      const accounts = make("div", "wechat-accounts", section);
      const note = status(section);
      let data: Record<string, unknown> = {};
      const accountNodes = new Map<
        string,
        { item: HTMLElement; disconnect: HTMLButtonElement; text: HTMLElement }
      >();
      let pending = false;
      let reading = false;
      let unsupported = false;
      let epoch = 0;
      const connect = button(row(section, title).control, "连接" + title, () => {
        void channelAction("login.start");
      });
      connect.disabled = true;
      const submit = button(panel, "确认数字", () => {
        const value = code.value.trim();
        if (/^\d{1,12}$/.test(value)) {
          code.value = "";
          void channelAction("login.verify", { id: record(data.job).id, code: value });
        } else {
          note.textContent = "请输入手机微信显示的数字。";
        }
      });
      const cancel = button(panel, "取消连接" + title, () => {
        void channelAction("login.cancel", { id: record(data.job).id });
      });
      const manual =
        key === "feishu"
          ? (() => {
              const disclosure = make("details", "messaging-manual", section);
              disclosure.hidden = true;
              make("summary", "channels-summary", disclosure, "使用已有机器人");
              make("p", "soft-note", disclosure, "填入已有机器人的 App ID 和 App Secret。");
              const form = make("form", "messaging-form", disclosure);
              const inputField = (label: string, type: string, maxLength: number) => {
                const field = make("label", "messaging-field", form);
                make("span", "row-title", field, label);
                const input = make("input", "messaging-input", field);
                input.setAttribute("aria-label", label);
                input.type = type;
                input.maxLength = maxLength;
                input.autocomplete = type === "password" ? "new-password" : "off";
                input.spellcheck = false;
                input.required = true;
                return input;
              };
              const appId = inputField("App ID", "text", 128);
              const secret = inputField("App Secret", "password", 1024);
              const send = make("button", "button", form, "保存并连接");
              send.type = "submit";
              form.addEventListener(
                "submit",
                (event) => {
                  event.preventDefault();
                  const credentials = { appId: appId.value.trim(), appSecret: secret.value.trim() };
                  // Never retain credentials in UI state, error text or the input
                  // while the Product-owned gateway operation is in flight.
                  appId.value = "";
                  secret.value = "";
                  if (!active() || send.disabled || unsupported) {
                    return;
                  }
                  if (!credentials.appId || !credentials.appSecret) {
                    note.textContent = "请填入 App ID 和 App Secret。";
                    return;
                  }
                  void channelAction("login.manual", credentials);
                },
                { signal },
              );
              appId.disabled = secret.disabled = send.disabled = true;
              return { disclosure, appId, secret, send };
            })()
          : null;
      function paintChannel(result: unknown) {
        if (!active()) {
          return;
        }
        data = record(result);
        const job = record(data.job);
        const available = key === "wechat" || (data.available === true && data.agentId === agent);
        const inFlight =
          available &&
          ["starting", "waiting", "confirming", "verify", "finishing"].includes(String(job.state));
        panel.hidden = !inFlight;
        if (manual) {
          manual.disclosure.hidden = !available;
          manual.appId.disabled =
            manual.secret.disabled =
            manual.send.disabled =
              pending || inFlight || !available;
        }
        connect.disabled =
          pending ||
          inFlight ||
          (key === "feishu" && (data.available !== true || data.agentId !== agent));
        code.hidden = submit.hidden = key !== "wechat" || job.state !== "verify";
        submit.disabled = cancel.disabled = pending;
        cancel.disabled ||= job.state === "finishing";
        const image =
          typeof job.qrDataUrl === "string" &&
          /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(job.qrDataUrl)
            ? job.qrDataUrl
            : "";
        qr.hidden = !inFlight || (key === "feishu" && job.state === "finishing") || !image;
        if (qr.hidden) {
          qr.removeAttribute("src");
        } else if (qr.getAttribute("src") !== image) {
          qr.src = image;
        }
        let href = "";
        try {
          const url = new URL(String(job.qrUrl ?? ""));
          const hosts =
            key === "wechat"
              ? ["weixin.qq.com", "wechat.com"]
              : [
                  "accounts.feishu.cn",
                  "accounts.larksuite.com",
                  "open.feishu.cn",
                  "open.larksuite.com",
                ];
          if (
            !url.username &&
            !url.password &&
            (key === "wechat"
              ? ["https:", "http:"].includes(url.protocol) &&
                hosts.some((host) => url.hostname === host || url.hostname.endsWith("." + host))
              : url.protocol === "https:" && !url.port && hosts.includes(url.hostname))
          ) {
            href = url.href;
          }
        } catch {
          /* Only recognized pairing hosts are rendered as links. */
        }
        link.hidden = !inFlight || (key === "feishu" && job.state === "finishing") || !href;
        if (link.hidden) {
          link.removeAttribute("href");
        } else {
          link.href = href;
        }
        if (!inFlight) {
          code.value = "";
        }
        const visible = new Set<string>();
        let connectedCount = 0;
        for (const account of available && Array.isArray(data.accounts)
          ? data.accounts.map(record)
          : []) {
          if (account.enabled !== true || typeof account.accountId !== "string") {
            continue;
          }
          const connected =
            account.routeReady === true && (key === "wechat" || account.connected === true);
          if (
            key === "wechat"
              ? !connected
              : !(account.configured || account.connected || account.needsPairing)
          ) {
            continue;
          }
          const id = account.accountId;
          visible.add(id);
          if (connected) {
            connectedCount++;
          }
          let nodes = accountNodes.get(id);
          if (!nodes) {
            const item = make("div", "wechat-account", accounts);
            const text = make("span", "channel-name", item);
            const disconnect = button(
              item,
              "断开" + title,
              () => void channelAction("disconnect", { accountId: id }),
            );
            nodes = { item, text, disconnect };
            accountNodes.set(id, nodes);
          }
          nodes.text.textContent = connected ? title + "已连接" : title + "已保存，尚未接通";
          nodes.disconnect.disabled = pending || inFlight;
        }
        for (const [id, nodes] of accountNodes) {
          if (!visible.has(id)) {
            nodes.item.remove();
            accountNodes.delete(id);
          }
        }
        note.textContent = !available
          ? title + "连接暂时还没准备好。"
          : inFlight
            ? "正在连接…"
            : String(job.state) === "error"
              ? "连接未完成，请重试。"
              : connectedCount
                ? title + "已连接。"
                : "还没有连接" + title + "。";
      }
      async function channelAction(operation: string, params: Record<string, unknown> = {}) {
        if (
          !active() ||
          unsupported ||
          pending ||
          (key === "feishu" && (data.available !== true || data.agentId !== agent))
        ) {
          return;
        }
        if (operation === "login.verify" && (record(data.job).state !== "verify" || !params.id)) {
          return;
        }
        pending = true;
        epoch++;
        paintChannel(data);
        try {
          const result = await request(prefixRpc + "." + operation, params);
          pending = false;
          paintChannel(result);
        } catch {
          pending = false;
          paintChannel(data);
          if (active()) {
            note.textContent = "连接未完成，请重试。";
          }
        }
      }
      function pollChannel() {
        if (!active() || pending || reading || unsupported) {
          return;
        }
        reading = true;
        const at = epoch;
        void request(prefixRpc + ".status", {})
          .then(
            (result) => {
              if (at === epoch && !pending) {
                paintChannel(result);
              }
            },
            (error: unknown) => {
              if (!active() || at !== epoch) {
                return;
              }
              const message = error instanceof Error ? error.message : String(error ?? "");
              if (/unknown method|method (?:not found|not registered)|未知方法/i.test(message)) {
                // Optional Product plugin absent: do not repeatedly hit the
                // unsupported endpoint or render a non-actionable error row.
                unsupported = true;
                section.hidden = true;
                return;
              }
              note.textContent = "暂时无法读取" + title + "状态。";
            },
          )
          .finally(() => {
            reading = false;
          });
      }
      pollChannel();
      return pollChannel;
    }
    const pollWechat = mountMessaging("wechat", "微信", "unrestricted");
    const pollFeishu = mountMessaging("feishu", "飞书", "learning");
    const qqSection = make("div", "messaging-connection", project);
    qqSection.dataset.messagingChannel = "qq";
    const qqRow = row(qqSection, "QQ", "QQ 聊天固定使用项目模式，会话单独保存。");
    const field = make("div", "messaging-project", qqSection);
    const projectField = make("label", "messaging-field", field);
    make("span", "row-title", projectField, "QQ 绑定的项目");
    const input = make("input", "messaging-input", projectField);
    input.type = "text";
    input.maxLength = 4096;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = "粘贴项目文件夹的完整路径";
    input.setAttribute("aria-label", "QQ 绑定的项目");
    let revision = 0;
    let picking = false;
    input.addEventListener("input", () => revision++, { signal });
    const choose = button(field, "选择文件夹", () => {
      if (busy || picking || !available || !panel.hidden) {
        return;
      }
      const at = revision;
      picking = true;
      syncProjectControls();
      void pickSettingsProjectFolder(input.value, win, signal)
        .then((path) => {
          if (active() && at === revision && path !== null) {
            input.value = path;
            revision++;
          }
        })
        .finally(() => {
          picking = false;
          if (active()) {
            syncProjectControls();
          }
        });
    });
    choose.hidden =
      typeof win.webkit?.messageHandlers?.laolaoProjectFolder?.postMessage !== "function";
    make("p", "soft-note", qqSection, "先选定 QQ 要处理的项目，再扫码连接。");
    const bound = make("p", "soft-note", qqSection);
    bound.classList.add(prefix + "messaging-bound");
    bound.hidden = true;
    const panel = make("div", "messaging-panel", qqSection);
    panel.hidden = true;
    const qr = make("img", "messaging-qr", panel);
    qr.alt = "用手机 QQ 扫描，连接碧琪项目模式";
    qr.hidden = true;
    qr.width = qr.height = 280;
    const guide = make("p", "soft-note", panel);
    const qrLink = make("a", "messaging-link", panel, "打开QQ连接链接");
    qrLink.target = "_blank";
    qrLink.rel = "noopener noreferrer";
    qrLink.hidden = true;
    const verifyForm = make("form", "messaging-verify", panel);
    verifyForm.hidden = true;
    const pairing = make("input", "messaging-input", verifyForm);
    pairing.placeholder = "粘贴配对码";
    pairing.autocomplete = "one-time-code";
    pairing.spellcheck = false;
    pairing.maxLength = 128;
    pairing.setAttribute("aria-label", "QQ 配对码");
    let busy = false;
    let polling = false;
    let unsupported = false;
    let epoch = 0;
    let available = false;
    let job: Record<string, unknown> = {};
    const verify = button(verifyForm, "确认配对", () => submitPairing());
    function submitPairing() {
      if (busy || picking || !available || job.state !== "pairing") {
        return;
      }
      const code = pairing.value.trim();
      pairing.value = "";
      if (!code) {
        projectStatus.textContent = "请填入 QQ 机器人私信里的配对码。";
        return;
      }
      void action("login.verify", { id: job.id, code, projectRoot: input.value.trim() });
    }
    verifyForm.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        if (active()) {
          submitPairing();
        }
      },
      { signal },
    );
    const cancel = button(
      panel,
      "取消连接",
      () => void action("login.cancel", { id: job.id }),
      "text-button",
    );
    const connect = button(
      qqRow.control,
      "连接QQ",
      () => void action("login.start", { projectRoot: input.value.trim() }),
    );
    connect.classList.add(prefix + "button--primary");
    connect.disabled = true;
    const manual = make("details", "messaging-manual", qqSection);
    manual.hidden = true;
    make("summary", "channels-summary", manual, "使用已有机器人");
    make("p", "soft-note", manual, "填入已有机器人的 App ID 和 App Secret。");
    const manualForm = make("form", "messaging-form", manual);
    const credentialField = (label: string, type: string, maxLength: number) => {
      const host = make("label", "messaging-field", manualForm);
      make("span", "row-title", host, label);
      const control = make("input", "messaging-input", host);
      control.setAttribute("aria-label", label);
      control.type = type;
      control.maxLength = maxLength;
      control.autocomplete = type === "password" ? "new-password" : "off";
      control.spellcheck = false;
      control.required = true;
      return control;
    };
    const appId = credentialField("App ID", "text", 128);
    const appSecret = credentialField("App Secret", "password", 1024);
    const manualSubmit = make("button", "button", manualForm, "保存并连接");
    manualSubmit.type = "submit";
    manualForm.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        const credentials = { appId: appId.value.trim(), appSecret: appSecret.value.trim() };
        appId.value = "";
        appSecret.value = "";
        if (!active() || manualSubmit.disabled) {
          return;
        }
        if (!credentials.appId || !credentials.appSecret) {
          projectStatus.textContent = "请填入 App ID 和 App Secret。";
          return;
        }
        void action("login.manual", { ...credentials, projectRoot: input.value.trim() });
      },
      { signal },
    );
    const accounts = make("div", "messaging-accounts", qqSection);
    const accountNodes = new Map<
      string,
      { node: HTMLElement; label: HTMLElement; disconnect: HTMLButtonElement }
    >();
    const projectStatus = status(qqSection);
    // The Product manager emits fixed user-facing messages. Do not display
    // arbitrary provider/transport text: it can include the submitted secret
    // or pairing code even when returned as a successful status snapshot.
    const publicJobMessages = new Set([
      "正在准备QQ连接…",
      "二维码过期了，正在刷新…",
      "用手机QQ扫一扫，按手机提示确认。",
      "扫码已确认，正在接入项目模式…",
      "正在验证应用信息…",
      "机器人已保存。请在QQ发一句话，再填入收到的配对码，确认你的帐号。",
      "请在QQ发一句话，再填入收到的配对码，确认你的帐号。",
      "QQ帐号已确认，正在接通项目模式…",
      "二维码已过期，请重新扫码。",
      "二维码已过期或授权未完成，请重新扫码。",
      "手机上取消了授权，请重新扫码。",
      "QQ扫码未完成，请重试或手动填写应用信息。",
      "应用信息没有通过验证，请检查 App ID 和 App Secret。",
      "恢复连接未完成，请刷新后重试。",
      "已改用手动连接。",
      "已取消连接。",
      "已断开连接。",
      "连接服务已更新，请重新连接。",
    ]);

    function syncProjectControls() {
      const inFlight = !panel.hidden;
      const blocked = busy || picking || !available || inFlight;
      connect.disabled = choose.disabled = input.disabled = blocked;
      choose.hidden =
        typeof win.webkit?.messageHandlers?.laolaoProjectFolder?.postMessage !== "function";
      manualSubmit.disabled = appId.disabled = appSecret.disabled = blocked;
      cancel.disabled = busy || !available || job.state === "finishing";
      pairing.disabled = verify.disabled = busy || !available || job.state !== "pairing";
      for (const account of accountNodes.values()) {
        account.disconnect.disabled = blocked;
      }
    }
    syncProjectControls();
    function renderProject(value: unknown) {
      if (!active()) {
        return;
      }
      const projectData = record(value);
      job = record(projectData.job);
      available = projectData.available === true && projectData.agentId === "project";
      const inFlight =
        available &&
        ["starting", "waiting", "confirming", "finishing", "pairing"].includes(String(job.state));
      panel.hidden = !inFlight;
      manual.hidden = !available;
      if (!revision) {
        input.value = typeof projectData.projectRoot === "string" ? projectData.projectRoot : "";
      }
      const projectReady = isAbsoluteProjectPath(projectData.projectRoot);
      bound.hidden = !projectReady;
      bound.textContent = projectReady ? `当前连接的项目：${projectData.projectRoot}` : "";
      const needsPairing = inFlight && job.state === "pairing";
      verifyForm.hidden = pairing.hidden = verify.hidden = !needsPairing;
      guide.textContent = needsPairing
        ? "先给 QQ 机器人发一条私信，再把它回复的配对码填在这里。"
        : "用手机 QQ 扫一扫，按手机上的提示连接机器人。QQ 聊天会单独保存。";
      if (!needsPairing) {
        pairing.value = "";
      }
      const showQr = inFlight && !needsPairing && job.state !== "finishing";
      const img =
        typeof job.qrDataUrl === "string" &&
        /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(job.qrDataUrl)
          ? job.qrDataUrl
          : "";
      qr.hidden = !showQr || !img;
      if (qr.hidden) {
        qr.removeAttribute("src");
      } else if (qr.getAttribute("src") !== img) {
        qr.src = img;
      }
      let href = "";
      try {
        const url = new URL(String(job.qrUrl ?? ""));
        if (
          url.protocol === "https:" &&
          url.hostname === "q.qq.com" &&
          !url.username &&
          !url.password &&
          !url.port
        ) {
          href = url.href;
        }
      } catch {
        /* Only the official QQ host is rendered as a clickable link. */
      }
      qrLink.hidden = !showQr || !href;
      if (qrLink.hidden) {
        qrLink.removeAttribute("href");
      } else {
        qrLink.href = href;
      }
      const visible = new Set<string>();
      let connectedCount = 0;
      let unpaired = false;
      for (const account of available && Array.isArray(projectData.accounts)
        ? projectData.accounts.map(record)
        : []) {
        if (
          account.enabled !== true ||
          typeof account.accountId !== "string" ||
          !(account.configured || account.connected || account.needsPairing)
        ) {
          continue;
        }
        const id = account.accountId;
        visible.add(id);
        const connected =
          account.routeReady === true &&
          account.connected === true &&
          account.paired === true &&
          projectReady;
        if (connected) {
          connectedCount++;
        }
        if (account.paired !== true) {
          unpaired = true;
        }
        let nodes = accountNodes.get(id);
        if (!nodes) {
          const node = make("div", "messaging-account", accounts);
          const label = make("span", "channel-name", node);
          const disconnect = button(
            node,
            "断开QQ",
            () => void action("disconnect", { accountId: id }),
            "text-button",
          );
          nodes = { node, label, disconnect };
          accountNodes.set(id, nodes);
        }
        nodes.label.textContent = connected
          ? "QQ已连接 · 项目模式"
          : account.paired !== true
            ? "QQ等待配对 · 项目模式"
            : "QQ已保存，尚未接通项目模式";
      }
      for (const [id, nodes] of accountNodes) {
        if (!visible.has(id)) {
          nodes.node.remove();
          accountNodes.delete(id);
        }
      }
      connect.textContent = inFlight ? "正在连接…" : connectedCount ? "重新扫码" : "连接QQ";
      syncProjectControls();
      projectStatus.textContent = !available
        ? "QQ 连接暂时还没准备好。"
        : inFlight || ["error", "expired", "cancelled"].includes(String(job.state))
          ? typeof job.message === "string" && publicJobMessages.has(job.message)
            ? job.message
            : needsPairing
              ? "请填入 QQ 私信里的配对码。"
              : job.state === "error"
                ? "连接未完成，请刷新状态后重试。"
                : job.state === "expired"
                  ? "二维码已过期，请重新扫码。"
                  : job.state === "cancelled"
                    ? "已取消连接。"
                    : "正在连接，请稍等…"
          : connectedCount
            ? "QQ已连接到项目模式，聊天会单独保存。"
            : visible.size
              ? unpaired
                ? "QQ 机器人还需要配对，请点击连接 QQ 继续。"
                : "QQ机器人已保存，尚未接通项目模式。"
              : "还没有连接 QQ。";
      projectStatus.dataset.state =
        !available || job.state === "error" || job.state === "expired"
          ? "error"
          : inFlight
            ? "busy"
            : connectedCount
              ? "success"
              : "";
    }

    function poll() {
      if (!active() || busy || picking || polling || unsupported) {
        return;
      }
      const at = epoch;
      polling = true;
      void request("pinkie.qq.status", {})
        .then(
          (data) => {
            if (epoch === at && !busy && !picking) {
              renderProject(data);
            }
          },
          (error: unknown) => {
            if (active() && epoch === at && !busy) {
              const message = error instanceof Error ? error.message : String(error ?? "");
              if (/unknown method|method (?:not found|not registered)|未知方法/i.test(message)) {
                unsupported = true;
                qqSection.hidden = true;
                return;
              }
              projectStatus.textContent = "暂时无法读取 QQ 状态。";
            }
          },
        )
        .finally(() => {
          polling = false;
        });
    }
    async function action(operation: string, params: Record<string, unknown>) {
      if (!active() || busy || picking || !available || unsupported) {
        return;
      }
      if (
        ["login.start", "login.manual", "login.verify"].includes(operation) &&
        !isAbsoluteProjectPath(params.projectRoot)
      ) {
        projectStatus.textContent = "请先选择 QQ 绑定的项目，或填入完整路径。";
        return;
      }
      if (
        operation === "login.verify" &&
        (job.state !== "pairing" || !params.id || params.id !== job.id)
      ) {
        projectStatus.textContent = "这次配对已经结束，请重新连接 QQ。";
        return;
      }
      if (
        (operation === "login.start" ||
          operation === "login.manual" ||
          operation === "disconnect") &&
        !panel.hidden
      ) {
        return;
      }
      if (
        operation === "disconnect" &&
        (typeof params.accountId !== "string" || !accountNodes.has(params.accountId))
      ) {
        return;
      }
      if (
        operation === "login.cancel" &&
        (panel.hidden || job.state === "finishing" || !params.id || params.id !== job.id)
      ) {
        return;
      }
      busy = true;
      epoch++;
      syncProjectControls();
      projectStatus.textContent =
        operation === "disconnect"
          ? "正在断开…"
          : operation === "login.cancel"
            ? "正在取消…"
            : "正在连接，请稍等…";
      projectStatus.dataset.state = "busy";
      try {
        const result = await request("pinkie.qq." + operation, params);
        busy = false;
        renderProject(result);
      } catch {
        busy = false;
        if (active()) {
          syncProjectControls();
          projectStatus.textContent = "连接未完成，请刷新状态后重试。";
          projectStatus.dataset.state = "error";
        }
      }
    }
    poll();
    const timer = win.setInterval(() => {
      poll();
      pollWechat();
      pollFeishu();
      syncUsage();
      bindVersion();
    }, 2500);
    signal.addEventListener("abort", () => win.clearInterval(timer), { once: true });

    const metre = product ? project : card("phone", "Metre", "管理外部引擎与消息渠道。");
    const group = make(
      "div",
      "segments",
      row(
        metre,
        "Metre 模式下暂停消息渠道",
        "打开后，用 Metre 时渠道发来的消息先不处理；默认照常。",
      ).control,
    );
    const note = status(metre);
    let quietBusy = false;
    const on = button(group, "暂停", () => void writeQuiet(true), "choice");
    const off = button(group, "照常", () => void writeQuiet(false), "choice");
    on.setAttribute("aria-label", "Metre 模式下暂停消息渠道");
    off.setAttribute("aria-label", "Metre 模式下消息渠道照常");
    function quiet(result: unknown) {
      if (!active()) {
        return;
      }
      const value = record(result).pauseChannels;
      if (typeof value !== "boolean") {
        note.textContent = "暂时无法读取渠道设置。";
        return;
      }
      pressed(on, value);
      pressed(off, !value);
      on.disabled = off.disabled = false;
    }
    async function writeQuiet(value: boolean) {
      if (quietBusy) {
        return;
      }
      quietBusy = true;
      on.disabled = off.disabled = true;
      try {
        quiet(await request("pinkie.quiet.prefs", { pauseChannels: value }));
      } catch {
        if (active()) {
          note.textContent = "没保存上，请重试。";
          on.disabled = off.disabled = false;
        }
      } finally {
        quietBusy = false;
      }
    }
    on.disabled = off.disabled = true;
    void request("pinkie.quiet.status", {}).then(quiet, () => {
      if (active()) {
        note.textContent = "暂时无法读取渠道设置。";
      }
    });
    const host = Object.assign(make("div", "engines", metre), {
      pinkieKit: { row, setPressed: pressed },
    });
    // Dedicated existing slot; the general legacy sheet has additional consumers with its own layout.
    win.dispatchEvent(new CustomEvent("pinkie:settings-engines", { detail: { host } }));
    if (product) {
      const disclosure = make("details", "channels", project);
      const summary = make("summary", "channels-summary", disclosure, "已连接的其他应用");
      const count = make("span", "count", summary, "0");
      const list = make("div", "channel-list", disclosure);
      const warning = make("div", "warning", project);
      warning.hidden = true;
      win.Pinkie?.pageTools?.putIcon?.(make("span", "warning-icon", warning), "warning");
      const copy = make("div", "warning-copy", warning);
      make(
        "p",
        "warning-text",
        copy,
        "网关可能可以从本机以外连接，但还没有设置访问验证。请到高级设置检查。",
      );
      button(warning, "去高级设置", () => settings()?.onSecurityConfigure?.()).classList.add(
        prefix + "button--small",
      );
      const actions = make("div", "actions", project);
      button(
        actions,
        "连接更多",
        () => settings()?.onChannelConfigure?.("channels"),
        "text-button",
      );
      paintConnections = () => {
        if (!active() || !connectionConfig) {
          return;
        }
        const cfg = connectionConfig;
        const channels = isObject(cfg.channels) ? cfg.channels : {};
        const connected = Object.entries(channels).filter(
          ([id, value]) =>
            !["openclaw-weixin", "feishu", "qqbot"].includes(id) &&
            isObject(value) &&
            Object.keys(value).length > 0 &&
            value.enabled !== false,
        );
        count.textContent = String(connected.length);
        list.replaceChildren();
        for (const [id] of connected) {
          const item = make("div", "channel", list);
          item.dataset.channel = id;
          make("span", "channel-name", item, CHANNEL_LABELS[id.toLowerCase()] || "其他应用");
          make("span", "channel-state", item, "已连接");
        }
        if (connected.length === 0) {
          make("p", "empty", list, "还没有连接其他应用。");
        }
        warning.hidden = !(
          remoteAccessEnabled(cfg, win.location?.hostname || "") && authMode(cfg) === "none"
        );
      };
      paintConnections();
      project.append(connectionStatus);
    }
    // Other native and Product feature cards subscribe to the same attached host.
    win["__pinkieCapabilities"]?.mount?.(root);
    win.dispatchEvent(new CustomEvent("pinkie:settings-ready", { detail: root }));
    const proxyHint =
      "碧琪替你打开网页时用的网络。访问被墙的网站：开着代理软件，选「跟随系统」即可。";
    const productProxy = product ? card("network", "浏览器网络", proxyHint) : null;
    if (productProxy) {
      productProxy.hidden = true;
      project.after(productProxy);
      productProxy.after(backup);
    }
    let proxyMounted = false;
    function mountProxy() {
      const api = win.pywebview?.api;
      if (proxyMounted || !active() || !api?.browser_proxy_get || !api.browser_proxy_set) {
        return;
      }
      proxyMounted = true;
      const proxy = productProxy ?? card("network", "浏览器网络", proxyHint);
      proxy.hidden = false;
      const controls = make("div", "segments", row(proxy, "代理方式").control);
      controls.classList.add(prefix + "segments--wrap");
      const proxyField = row(proxy, "代理地址", "例如 127.0.0.1:7890 或 socks5://127.0.0.1:7891");
      const proxyInput = make("input", "messaging-input", proxyField.control);
      proxyInput.setAttribute("aria-label", "代理地址");
      proxyInput.placeholder = "127.0.0.1:7890";
      proxyInput.spellcheck = false;
      const effective = make("p", "soft-note", proxy);
      const proxyNote = status(proxy);
      let proxyBusy = false;
      let proxyRevision = 0;
      const choices = new Map<string, HTMLButtonElement>();
      // These messages are fixed strings emitted by the desktop proxy API.
      // Never display arbitrary OS errors, paths, tokens or diagnostics verbatim.
      const knownProxyErrors = new Set([
        "请填写代理地址，例如 127.0.0.1:7890",
        "浏览器代理不支持用户名和密码，请在代理软件里开一个本机端口再填这里",
        "代理地址格式不对，请写成 主机:端口，例如 127.0.0.1:7890 或 socks5://127.0.0.1:7891",
        "openclaw.json 的 browser 设置不是对象",
        "不认识的代理方式",
        "openclaw.json 正在被改动，请稍后再试",
      ]);
      const savedMessage = "已保存。碧琪下次打开浏览器时生效；浏览器已经开着的话，关掉重开一次。";
      const receipt = (message: string, state: string) => {
        if (!active()) {
          return;
        }
        proxyNote.textContent = message;
        proxyNote.dataset.state = state;
      };
      const show = (value: unknown) => {
        if (!active()) {
          return;
        }
        const data = record(value);
        const mode = typeof data.mode === "string" ? data.mode : "system";
        for (const [key, node] of choices) {
          pressed(node, key === mode);
        }
        proxyField.item.hidden = mode !== "custom";
        if (typeof data.server === "string" && doc.activeElement !== proxyInput) {
          proxyInput.value = data.server;
        }
        if ("effective" in data || "system" in data) {
          // System proxy status is not an error channel. Display fixed known
          // descriptions or validated host:port endpoints only (never credentials,
          // PAC URLs, or arbitrary text).
          const endpoint =
            /^(?:(?:https?|socks[45]):\/\/)?(?:[a-z0-9.-]+|\[[0-9a-f:]+\]):[0-9]{1,5}$/i;
          const system =
            typeof data.system === "string" &&
            (data.system === "没有开代理" ||
              data.system === "自动代理脚本" ||
              data.system
                .split(";")
                .every((part) => endpoint.test(part.replace(/^(?:http|https|socks)=/i, ""))))
              ? data.system
              : "";
          const fixed = [
            "跟随系统",
            "不使用代理，直接连接",
            "跟随系统：系统现在没有开代理，直接连接",
            "跟随系统：使用系统的自动代理脚本",
          ];
          const proxyDetail = typeof data.effective === "string" ? data.effective : "";
          const ownAddress =
            proxyDetail.startsWith("使用自定义代理 ") &&
            endpoint.test(proxyDetail.slice("使用自定义代理 ".length));
          const systemAddress =
            Boolean(system) && proxyDetail === `跟随系统：使用系统代理 ${system}`;
          effective.textContent = [
            fixed.includes(proxyDetail) || ownAddress || systemAddress ? proxyDetail : "",
            system ? `系统代理：${system}` : "",
          ]
            .filter(Boolean)
            .join(" · ");
        }
      };
      async function saveProxy(mode: string) {
        if (proxyBusy || !active()) {
          return;
        }
        if (mode === "custom" && !proxyInput.value.trim()) {
          show({ mode });
          proxyInput.focus();
          return;
        }
        proxyBusy = true;
        proxyRevision++;
        saveButton.disabled = true;
        for (const node of choices.values()) {
          node.disabled = true;
        }
        receipt("正在保存…", "");
        try {
          const result = record(await api?.browser_proxy_set?.({ mode, server: proxyInput.value }));
          if (!active()) {
            return;
          }
          if (result.ok !== true) {
            const message = typeof result.message === "string" ? result.message : "";
            receipt(
              knownProxyErrors.has(message) ? message : "没有保存成功，请再试一次。",
              "error",
            );
            return;
          }
          show(result);
          receipt(result.message === savedMessage ? savedMessage : "已保存。", "success");
        } catch (error) {
          if (active()) {
            receipt("没有保存成功：" + friendlyError(error), "error");
          }
        } finally {
          proxyBusy = false;
          if (active()) {
            saveButton.disabled = false;
            for (const node of choices.values()) {
              node.disabled = false;
            }
          }
        }
      }
      for (const [key, title] of [
        ["system", "跟随系统"],
        ["custom", "自定义代理"],
        ["off", "不用代理"],
      ]) {
        choices.set(
          key,
          button(
            controls,
            title,
            () => {
              if (key === "custom") {
                proxyRevision++;
                show({ mode: key });
                proxyInput.focus();
              } else {
                void saveProxy(key);
              }
            },
            "choice",
          ),
        );
      }
      const saveButton = button(proxyField.control, "保存", () => void saveProxy("custom"));
      saveButton.classList.add(prefix + "button--small");
      proxyInput.addEventListener(
        "keydown",
        (event) => {
          // Some older Windows IMEs do not set isComposing on this event.
          if (
            event.key === "Enter" &&
            !event.isComposing &&
            Reflect.get(event, "keyCode") !== 229
          ) {
            void saveProxy("custom");
          }
        },
        { signal },
      );
      proxyInput.addEventListener("input", () => proxyRevision++, { signal });
      const at = proxyRevision;
      void api.browser_proxy_get().then(
        (result) => {
          if (at === proxyRevision) {
            show(result);
            const data = record(result);
            if (data.ok === false) {
              const message = typeof data.message === "string" ? data.message : "";
              receipt(knownProxyErrors.has(message) ? message : "暂时无法读取代理设置。", "error");
            }
          }
        },
        () => {
          if (at === proxyRevision) {
            receipt("暂时无法读取代理设置。", "error");
          }
        },
      );
    }
    mountProxy();
    win.addEventListener("pywebviewready", mountProxy, { once: true, signal });
  }
  root.hidden = true;
  // Legacy scripts are deferred; only choose native after they have had a chance to claim.
  if (doc.readyState === "complete") {
    queueMicrotask(install);
  } else {
    win.addEventListener("load", install, { once: true, signal });
  }
  return () => {
    abort.abort();
    root.replaceChildren();
  };
}

class NativeUserSettingsCards extends HTMLElement {
  request?: SettingsRequest;
  settings?: QuickSettingsProps;
  private stop?: () => void;
  connectedCallback() {
    queueMicrotask(() => {
      if (!this.isConnected || !this.request || this.stop) {
        return;
      }
      this.stop = mountSettingsUserCards(this, this.request, () => this.settings);
    });
  }
  disconnectedCallback() {
    this.stop?.();
    this.stop = undefined;
  }
}
export function defineSettingsUserCards(): void {
  if (!customElements.get("pinkie-native-user-settings")) {
    customElements.define("pinkie-native-user-settings", NativeUserSettingsCards);
  }
}
