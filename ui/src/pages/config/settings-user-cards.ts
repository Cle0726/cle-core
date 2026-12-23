import type { MetreLockBridge } from "../../lib/metre-lock/metre-lock.ts";
import type { NativeRpcController, NativeRpcPrefs } from "../../lib/native-rpc/index.ts";
import {
  isAbsoluteProjectPath,
  pickSettingsProjectFolder,
  type FolderWindow,
} from "./project-folder-picker.ts";
import { guardPresentation } from "./user-settings-rules.ts";

export type SettingsRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>;
type SettingsWindow = FolderWindow & {
  __laolaoUserSettingsPageLoaded?: boolean;
  __pinkieNativeBridge?: Pick<NativeRpcController, "loadPrefs" | "savePrefs" | "pinkieNative">;
  __pinkieMetreLock?: MetreLockBridge;
  PinkieArtifacts?: { openShortcuts?: () => unknown };
  __pinkieRunNotify?: {
    prefs: { list?: boolean; title?: boolean };
    setPrefs: (prefs: { list?: boolean; title?: boolean }) => void;
  };
  Pinkie?: { pageTools?: { putIcon?: (node: HTMLElement, icon: string) => void } };
};
const prefix = "pinkie-user-settings__";
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

export function mountSettingsUserCards(root: HTMLElement, request: SettingsRequest): () => void {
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
    const notify = card("bell", "通知与快捷", "碧琪在后台做完事或等你回答时，用系统通知告诉你。");
    const notifyStatus = status(notify);
    let prefs: NativeRpcPrefs = {};
    const switches: Array<{ button: HTMLButtonElement; value: (p: NativeRpcPrefs) => boolean }> =
      [];
    let saving = false;
    const paint = (value: NativeRpcPrefs) => {
      if (!active()) {
        return;
      }
      prefs = value;
      for (const item of switches) {
        item.button.setAttribute("aria-checked", String(item.value(value)));
        item.button.disabled = saving;
      }
      const hotkey = value.hotkey;
      keyLabel.textContent =
        hotkey === null
          ? "已关闭"
          : typeof hotkey === "string" && hotkey !== "default"
            ? hotkey
            : defaultHotkey;
    };
    async function save(patch: Record<string, unknown>, after?: () => Promise<unknown>) {
      if (saving || !active()) {
        return;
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
          return;
        }
        if (!Object.keys(result).length || result.ok === false) {
          throw new Error("保存未确认");
        }
        paint(result);
        if (!bridge) {
          win.dispatchEvent(new CustomEvent("pinkie:prefs-change", { detail: result }));
        }
        if (after) {
          await after();
        }
        if (active()) {
          notifyStatus.textContent = "已保存";
        }
      } catch {
        if (active()) {
          notifyStatus.textContent = "没保存上，请重试。";
        }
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
      (on) => void save({ notify: { done: on } }),
    );
    toggle(
      "等我回答时",
      "碧琪提问、或有事等你拍板时提醒。",
      "等我回答时通知",
      (p) => p.notify?.waiting !== false,
      (on) => void save({ notify: { waiting: on } }),
    );
    const isMac = /Mac/i.test(win.navigator.platform || win.navigator.userAgent);
    toggle(
      isMac ? "菜单栏图标" : "托盘图标",
      "从这里新建会话、快速提问、看正在运行的会话。",
      "显示菜单栏图标",
      (p) => p.menubar !== false,
      (on) =>
        void save({ menubar: on }, async () =>
          win["__pinkieNativeBridge"]?.pinkieNative({ type: "setMenubar", enabled: on }),
        ),
    );
    toggle(
      "碧琪自己分工",
      "一条消息里有几件互不相干的大活时，碧琪直接分头并行做。",
      "碧琪自己分工",
      (p) => p.autoSplit !== false,
      (on) => void save({ autoSplit: on }),
    );
    const keys = row(notify, "快速提问快捷键", "在任何地方按下，弹出小窗直接问碧琪。").control;
    const defaultHotkey = isMac ? "Alt+Space" : "Ctrl+Alt+Space";
    const keyLabel = make("kbd", "kbd", keys, "读取中…");
    async function setHotkey(accelerator: string | null) {
      const bridge = win["__pinkieNativeBridge"];
      if (!bridge || saving) {
        notifyStatus.textContent = "此环境没有可用的原生快捷键桥接。";
        return;
      }
      try {
        const data = record(await bridge.pinkieNative({ type: "setHotkey", accelerator }));
        if (!active()) {
          return;
        }
        if (data.ok === false || !Object.hasOwn(data, "accelerator")) {
          throw new Error("快捷键不可用");
        }
        await save({ hotkey: data.accelerator ?? null });
        if (active() && data.conflict) {
          notifyStatus.textContent = "这个快捷键被占用了，已改用 " + String(data.accelerator ?? "");
        }
      } catch {
        if (active()) {
          notifyStatus.textContent = "快捷键没改成，请重试。";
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
          notifyStatus.textContent = "要至少带一个修饰键，再加字母、数字或空格";
          return;
        }
        win.removeEventListener("keydown", capture, true);
        edit.disabled = false;
        paint(prefs);
        if (event.key !== "Escape") {
          void setHotkey([...parts, code].join("+"));
        }
      };
      win.addEventListener("keydown", capture, { capture: true, signal });
    });
    button(keys, "关闭", () => void setHotkey(null));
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
    const markGroup = make(
      "div",
      "segments",
      row(notify, "碧琪做完时提醒我", "系统通知和界面提醒可以分别关闭。").control,
    );
    const marks = (["list", "title"] as const).map((key) => {
      const control = button(
        markGroup,
        key === "list" ? "会话列表标记" : "标题和图标",
        () => {
          const api = win["__pinkieRunNotify"];
          if (api) {
            api.setPrefs({ [key]: api.prefs[key] === false });
            syncMarks();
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

    win.addEventListener(
      "pinkie:prefs-change",
      (event) => paint(record((event as CustomEvent).detail)),
      { signal },
    );
    void request("pinkie.prefs.get", {}).then(
      (data) => paint(record(data)),
      () => {
        if (active()) {
          notifyStatus.textContent = "暂时无法读取通知设置。";
        }
      },
    );

    const backup = card("about", "设定备份", "查看设定防护状态和最近一次恢复记录。");
    const guard = make("span", "value", row(backup, "产品设定").control, "读取中…");
    const detail = make("p", "soft-note", backup);
    detail.hidden = true;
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
    void request("pinkie.guard.status", {}).then(displayGuard, () => displayGuard(null));

    const project = card("phone", "项目目录", "选择 QQ 连接使用的目录，或粘贴完整路径。");
    const field = row(project, "QQ 绑定的项目").control;
    const input = make("input", "messaging-input", field);
    input.type = "text";
    input.maxLength = 4096;
    input.placeholder = "粘贴项目文件夹的完整路径";
    input.setAttribute("aria-label", "QQ 绑定的项目");
    let revision = 0;
    let picking = false;
    input.addEventListener(
      "input",
      () => {
        revision++;
      },
      { signal },
    );
    const choose = button(field, "选择文件夹", () => {
      const at = revision;
      picking = true;
      choose.disabled = true;
      connect.disabled = true;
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
            choose.disabled = false;
            connect.disabled = busy || !available || !panel.hidden;
          }
        });
    });
    choose.hidden = !win.webkit?.messageHandlers?.laolaoProjectFolder;
    const projectStatus = status(project);
    const panel = make("div", "messaging-panel", project);
    panel.hidden = true;
    const qr = make("img", "messaging-qr", panel);
    qr.alt = "用手机 QQ 扫描，连接碧琪项目模式";
    qr.hidden = true;
    const pairing = make("input", "messaging-input", panel);
    pairing.placeholder = "QQ 机器人私信里的配对码";
    pairing.setAttribute("aria-label", "QQ 配对码");
    let busy = false;
    let polling = false;
    let epoch = 0;
    let available = false;
    let job: Record<string, unknown> = {};
    const verify = button(panel, "确认配对", () => {
      const code = pairing.value.trim();
      if (code && job.state === "pairing") {
        pairing.value = "";
        void action("login.verify", { id: job.id, code, projectRoot: input.value.trim() });
      }
    });
    button(panel, "取消连接", () => void action("login.cancel", { id: job.id }));
    const connect = button(
      field,
      "连接QQ",
      () => void action("login.start", { projectRoot: input.value.trim() }),
    );
    connect.disabled = true;
    function renderProject(value: unknown) {
      if (!active()) {
        return;
      }
      const data = record(value);
      job = record(data.job);
      available = data.available === true && data.agentId === "project";
      const inFlight =
        available &&
        ["starting", "waiting", "confirming", "finishing", "pairing"].includes(String(job.state));
      panel.hidden = !inFlight;
      connect.disabled = busy || picking || !available || inFlight;
      choose.disabled = busy || picking || inFlight;
      input.disabled = inFlight || busy;
      const img =
        typeof job.qrDataUrl === "string" &&
        /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(job.qrDataUrl)
          ? job.qrDataUrl
          : "";
      qr.hidden = !inFlight || !img || job.state === "pairing";
      if (!qr.hidden) {
        qr.src = img;
      } else {
        qr.removeAttribute("src");
      }
      pairing.hidden = verify.hidden = job.state !== "pairing";
      if (!revision && typeof data.projectRoot === "string") {
        input.value = data.projectRoot;
      }
      projectStatus.textContent =
        typeof job.message === "string"
          ? job.message
          : isAbsoluteProjectPath(data.projectRoot)
            ? `当前连接的项目：${data.projectRoot}`
            : available
              ? "还没有连接 QQ。"
              : "QQ 连接暂时还没准备好。";
    }

    function poll() {
      if (!active() || busy || picking || polling) {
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
          () => {
            if (active() && epoch === at && !busy) {
              projectStatus.textContent = "暂时无法读取 QQ 状态。";
            }
          },
        )
        .finally(() => {
          polling = false;
        });
    }
    async function action(operation: string, params: Record<string, unknown>) {
      if (busy || picking || !available) {
        return;
      }
      if (operation !== "login.cancel" && !isAbsoluteProjectPath(params.projectRoot)) {
        projectStatus.textContent = "请先选择 QQ 绑定的项目，或填入完整路径。";
        return;
      }
      busy = true;
      epoch++;
      connect.disabled = true;
      choose.disabled = true;
      input.disabled = true;
      try {
        const result = await request("pinkie.qq." + operation, params);
        busy = false;
        renderProject(result);
      } catch {
        busy = false;
        if (active()) {
          projectStatus.textContent = "连接未完成，请刷新状态后重试。";
          connect.disabled = !available;
          choose.disabled = false;
          input.disabled = false;
        }
      }
    }
    poll();
    const timer = win.setInterval(poll, 2500);
    signal.addEventListener("abort", () => win.clearInterval(timer), { once: true });

    const metre = card("phone", "Metre", "管理外部引擎与消息渠道。");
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
    const lockRow = row(metre, "开发者模式");
    lockRow.item.hidden = true;
    const lockStatus = make("span", "value", lockRow.control, "");
    let lockData: Record<string, unknown> | undefined;
    function showLock(value: unknown) {
      if (!active()) {
        return;
      }
      lockData = record(value);
      lockRow.item.hidden = !lockData.required;
      lockStatus.textContent = lockData.unlocked
        ? "已解锁"
        : lockData.configured === false
          ? "未配置"
          : Number(lockData.retryAfterMs) > 0
            ? "冷却中"
            : "已上锁";
      lockAction.textContent = lockData.unlocked ? "重新上锁" : "解锁";
      lockAction.disabled = lockData.configured === false;
    }
    const lockAction = button(lockRow.control, "重新上锁", () => {
      const lock = win["__pinkieMetreLock"];
      if (!lock) {
        return;
      }
      lockAction.disabled = true;
      void (lockData?.unlocked ? lock.lock() : lock.ensureUnlocked())
        .then(() => lock.status(true))
        .then(showLock, () => {
          if (active()) {
            lockAction.disabled = false;
            note.textContent = "操作未完成，请重试。";
          }
        });
    });
    win.addEventListener(
      "pinkie:metre-lock-change",
      (event) => showLock((event as CustomEvent).detail),
      { signal },
    );
    const lock = win["__pinkieMetreLock"];
    void (lock ? lock.status(true) : request("pinkie.guard.metreStatus", {})).then(
      showLock,
      () => {},
    );
    const host = Object.assign(make("div", "engines", metre), {
      pinkieKit: { row, setPressed: pressed },
    });
    // Dedicated existing slot; the general legacy sheet has additional consumers with its own layout.
    win.dispatchEvent(new CustomEvent("pinkie:settings-engines", { detail: { host } }));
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
  private stop?: () => void;
  connectedCallback() {
    queueMicrotask(() => {
      if (!this.isConnected || !this.request || this.stop) {
        return;
      }
      this.stop = mountSettingsUserCards(this, this.request);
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
