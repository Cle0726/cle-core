/**
 * K6 metre-engine: one engine's「打开 → 安装 → 登录」card (PLAN 3.7), shared by
 * the engine menu and (later) the top of the engine stage. Native port of
 * `setupCard` in super-pinkie `ui/injections/laolao-metre-engine.js`.
 *
 * Pinkie never handles the account: managed sign-in only opens the vendor's
 * login page in the browser and passes the code it shows back to the engine
 * service; the terminal path only shows the official command.
 */

import { esc, setUp, type EngineRow, type EngineStore } from "./metre-engine-store.ts";

/** `document.createElement` + class + (escaped by the caller) markup. */
export function makeEl(doc: Document) {
  return <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    html?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (html != null) {
      node.innerHTML = html;
    }
    return node;
  };
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

type InstallState = {
  phase?: string;
  version?: string;
  total?: number;
  downloaded?: number;
  message?: string;
};
type AuthStep = { type?: string; code?: string; url?: string; paste?: boolean };
type AuthState = {
  phase?: string;
  message?: string;
  url?: string;
  step?: AuthStep;
  methods?: Array<{ id: string; name: string; type: string }>;
};
type SetupLive = { install?: InstallState; auth?: AuthState } | null;

export interface SetupCardDeps {
  doc: Document;
  store: EngineStore;
  /** Redraws whatever shows the engine choice (composer chip, stage). */
  repaint: () => void;
  writeClipboard?: (text: string) => Promise<void>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface SetupCardOptions {
  onReady?: (() => void) | null;
  relayout?: (() => void) | null;
  onRemoved?: (() => void) | null;
}

export function createSetupCard(
  deps: SetupCardDeps,
  engine: string,
  { onReady = null, relayout = null, onRemoved = null }: SetupCardOptions = {},
): HTMLDivElement {
  const { doc, store } = deps;
  const h = makeEl(doc);
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const box = h("div", "pk-eng-setup");
  const name = store.nameOf(engine);
  let live: SetupLive = null;
  let timer: unknown = 0;
  let sig = "";

  const btn = (label: string, primary: boolean, fn: () => unknown) => {
    const node = h("button", "pk-eng-btn" + (primary ? " pk-eng-btn--primary" : ""), esc(label));
    node.type = "button";
    node.addEventListener("click", async (event) => {
      event.stopPropagation();
      node.disabled = true;
      try {
        await fn();
      } catch (error) {
        store.toast(errorText(error));
      } finally {
        node.disabled = false;
      }
    });
    return node;
  };
  const commandLine = (command: string) => {
    const line = h("div", "pk-eng-cmd", `<code>${esc(command)}</code>`);
    line.append(
      btn("复制", false, async () => {
        await (deps.writeClipboard ?? ((text) => navigator.clipboard.writeText(text)))(command);
        store.toast("复制好了");
      }),
    );
    return line;
  };
  const say = (text: string, cls = "") =>
    h("p", "pk-eng-setup__text" + (cls ? " " + cls : ""), text);

  const recheck = async (quiet = false) => {
    await store.loadCatalog(true);
    live = null;
    sig = "";
    render(true);
    const row = store.engineRow(engine);
    if (!quiet) {
      store.toast(setUp(row) ? `${name} 可以用了` : `${name}：${row?.text || "还没好"}`);
    }
    if (setUp(row)) {
      deps.repaint();
    }
  };
  const poll = async () => {
    clearTimer(timer);
    if (!box.isConnected) {
      return;
    }
    try {
      live = (await store.rpc("pinkie.engines.setup", { engine }, 10000)) as SetupLive;
    } catch {
      // keep the last known step; the next poll or「再查一次」retries
    }
    const phase = live?.install?.phase || live?.auth?.phase || "";
    if (phase === "succeeded") {
      store.toast(live?.install ? `${name} 装好了` : `${name} 登录好了`);
      await recheck(true);
      return;
    }
    render();
    if (!["failed", "cancelled", "idle", ""].includes(phase)) {
      timer = setTimer(() => void poll(), 1200);
    }
  };

  async function startInstall() {
    const result = (await store.rpc("pinkie.engines.install", { engine, open: true }, 120000)) as {
      how?: string;
      install?: InstallState;
      opened?: boolean;
    };
    if (result.how === "managed") {
      live = { install: result.install };
      void poll();
      return;
    }
    if (result.opened) {
      store.toast("安装后点「再查一次」");
    }
  }
  async function startSignin(methodId: unknown = "") {
    const result = (await store.rpc(
      "pinkie.engines.signin",
      { engine, open: true, ...(typeof methodId === "string" && methodId ? { methodId } : {}) },
      60000,
    )) as { how?: string; auth?: AuthState; opened?: boolean };
    if (result.how === "managed") {
      live = { auth: result.auth };
      sig = "";
      render();
      void poll();
      return;
    }
    if (result.opened) {
      store.toast("登录后点「再查一次」");
    }
  }

  const managed = () => {
    const wrap = h("div", "pk-eng-setup__live");
    const install = live?.install;
    const auth = live?.auth;
    if (install) {
      const pct = install.total
        ? Math.min(100, Math.round(((install.downloaded ?? 0) / install.total) * 100))
        : 0;
      const words: Record<string, string> = {
        downloading: `正在下载 ${install.version || ""}`.trim(),
        extracting: "正在解压",
        verifying: "正在校验",
        failed: "没装上",
        cancelled: "取消了",
      };
      wrap.append(
        say(
          `${words[install.phase ?? ""] || "正在准备"}${install.phase === "downloading" && install.total ? ` · ${pct}%` : ""}${install.message ? " · " + esc(install.message) : ""}`,
        ),
      );
      if (install.phase === "downloading") {
        wrap.append(h("div", "pk-eng-progress", `<span style="width:${pct}%"></span>`));
      }
      if (install.phase === "failed") {
        wrap.append(btn("再装一次", true, startInstall));
      }
      return wrap;
    }
    if (!auth) {
      return wrap;
    }
    const step = auth.step;
    if (auth.phase === "failed") {
      wrap.append(
        say(
          "没登录上" + (auth.message ? "：" + esc(auth.message) : ""),
          "pk-eng-setup__text--warn",
        ),
        btn("再试一次", true, startSignin),
      );
      return wrap;
    }
    if (auth.phase === "cancelled") {
      wrap.append(say("登录取消了。"), btn("重新登录", true, startSignin));
      return wrap;
    }
    if (auth.phase === "verifying") {
      wrap.append(say("正在确认账号…"));
      return wrap;
    }
    if (step?.type === "credentials" || step?.type === "terminal") {
      wrap.append(say(step.type === "terminal" ? "请在终端里登录" : "请改用浏览器或终端登录"));
      const others = (auth.methods || []).filter(
        (method) => !/terminal|credentials|env_var/.test(method.type),
      );
      if (others.length) {
        const acts = h("div", "pk-eng-card__acts");
        for (const method of others) {
          acts.append(btn(`改用：${method.name}`, false, () => startSignin(method.id)));
        }
        wrap.append(acts);
      }
      return wrap;
    }
    if (step?.type === "deviceCode") {
      wrap.append(say(`在登录页里输入这串代码：`), h("div", "pk-eng-code", esc(step.code)));
    } else if (step?.type === "code") {
      wrap.append(say("登录后把页面给的代码贴到下面"));
    } else {
      wrap.append(say(auth.phase === "starting" ? "正在准备登录页…" : "在弹出的窗口里登录"));
    }
    const acts = h("div", "pk-eng-card__acts");
    if (step?.url || auth.url) {
      acts.append(
        btn("打开登录页", true, async () => {
          live = (await store.rpc(
            "pinkie.engines.setup",
            { engine, action: "open" },
            30000,
          )) as SetupLive;
          store.toast("登录页在浏览器里打开了");
          void poll();
        }),
      );
    }
    acts.append(
      btn("取消", false, async () => {
        live = (await store.rpc(
          "pinkie.engines.setup",
          { engine, action: "cancel" },
          20000,
        )) as SetupLive;
        sig = "";
        render();
      }),
    );
    wrap.append(acts);
    // The login page hands back a code to paste (Antigravity and the like):
    // Metre only forwards it to the engine service and never keeps it.
    if (step?.paste || engine === "antigravity") {
      const field = h("div", "pk-eng-paste");
      const input = h("input", "pk-eng-input");
      input.placeholder = "登录代码或地址";
      input.autocomplete = "off";
      field.append(
        input,
        btn("确定", false, async () => {
          live = (await store.rpc(
            "pinkie.engines.setup",
            { engine, action: "paste", code: input.value },
            60000,
          )) as SetupLive;
          input.value = "";
          void poll();
        }),
      );
      wrap.append(field);
    }
    return wrap;
  };

  // Added accounts: rename, or remove (two clicks; signs this account out of
  // the engine service, the Claude / Codex login folders stay). Registry
  // engines can only be removed, which does not sign them out.
  function manageAccount(row: EngineRow) {
    const line = h("div", "pk-eng-setup__manage");
    const rename = h("button", "pk-eng-setup__link", "改名字");
    rename.type = "button";
    rename.addEventListener("click", (event) => {
      event.stopPropagation();
      const field = h("div", "pk-eng-paste");
      const input = h("input", "pk-eng-input");
      input.value = String(row.name || "")
        .split(" · ")
        .slice(1)
        .join(" · ");
      input.maxLength = 40;
      field.append(
        input,
        btn("好", false, async () => {
          store.mergeCatalog(
            await store.rpc(
              "pinkie.engines.account",
              { action: "rename", engine, name: input.value },
              60000,
            ),
          );
          render(true);
          deps.repaint();
        }),
      );
      line.replaceWith(field);
      input.focus();
      relayout?.();
    });
    const remove = h(
      "button",
      "pk-eng-setup__link pk-eng-setup__link--warn",
      row.registry ? "删掉这个引擎" : "删掉这个账号",
    );
    remove.type = "button";
    remove.addEventListener("click", async (event) => {
      event.stopPropagation();
      if (remove.dataset.armed !== "1") {
        remove.dataset.armed = "1";
        remove.textContent = "再点一次确认删掉";
        return;
      }
      remove.disabled = true;
      try {
        store.mergeCatalog(
          await store.rpc("pinkie.engines.account", { action: "remove", engine }, 60000),
        );
        store.toast(`删掉了 ${row.name}`);
        if (store.pref().engine === engine) {
          await store.choose({ engine: "metre" });
        }
        onRemoved?.();
      } catch (error) {
        store.toast(errorText(error));
        remove.disabled = false;
      }
    });
    line.append(...(row.registry ? [] : [rename]), remove);
    return line;
  }

  function render(force = false) {
    const row = store.engineRow(engine);
    const guide = row?.guide || {};
    const next = JSON.stringify([row?.state, row?.text, store.catalog?.enabled, live]);
    if (!force && next === sig) {
      return;
    }
    sig = next;
    box.replaceChildren();
    const acts = h("div", "pk-eng-card__acts");
    const link = guide.link ? h("a", "pk-eng-setup__link", "官方说明") : null;
    if (link && guide.link) {
      link.href = guide.link;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    if (!store.catalog?.enabled && !store.catalog?.running) {
      box.append(say("外部引擎未开启"));
      acts.append(
        btn("打开外部引擎", true, async () => {
          await store.enableEngines();
          await recheck(true);
        }),
      );
    } else if (live?.install || live?.auth) {
      box.append(managed());
    } else if (!row || row.state === "off") {
      box.append(say(`${esc(name)} 未开启`));
      acts.append(
        btn(`打开 ${name}`, true, async () => {
          store.mergeCatalog(
            await store.rpc("pinkie.engines.turnOn", { engine, on: true }, 120000),
          );
          await recheck(true);
        }),
      );
    } else if (row.state === "missing") {
      if (guide.managedInstall || row.setup?.canInstall) {
        box.append(say(`${esc(name)} 未安装`));
        acts.append(btn("安装", true, startInstall));
      } else if (guide.install) {
        box.append(say("在终端里运行安装命令"), commandLine(guide.install));
        acts.append(
          btn("在终端里装", true, startInstall),
          btn("装好了，再查一次", false, () => recheck()),
        );
      } else {
        box.append(say("请按官方说明安装"));
        acts.append(btn("装好了，再查一次", true, () => recheck()));
      }
    } else if (row.state === "signin") {
      if (guide.managedSignin && (row.setup?.canAuthenticate !== false || row.registry)) {
        box.append(say("在弹出的窗口里登录"));
        acts.append(btn("登录", true, startSignin));
      } else {
        box.append(say("在终端里运行登录命令"), commandLine(guide.login ?? ""));
        acts.append(
          btn("在终端里登录", true, startSignin),
          btn("登好了，再查一次", false, () => recheck()),
        );
      }
    } else if (row.state === "keyonly") {
      box.append(say(`${esc(name)} 仅支持密钥登录，暂时用不了`, "pk-eng-setup__text--warn"));
      acts.append(btn("再查一次", false, () => recheck()));
    } else if (row.state === "ready") {
      box.append(say(`${esc(name)} 可以用了。`));
      if (onReady) {
        acts.append(btn("选模型", true, async () => onReady()));
      }
    } else {
      box.append(say(esc(row.text || "暂时用不了"), "pk-eng-setup__text--warn"));
      acts.append(btn("再查一次", true, () => recheck()));
    }
    if (link) {
      acts.append(link);
    }
    if (acts.childElementCount) {
      box.append(acts);
    }
    if (row?.account) {
      box.append(manageAccount(row));
    }
    relayout?.();
  }

  render(true);
  return box;
}
