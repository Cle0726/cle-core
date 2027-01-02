/**
 * K6 metre-engine: the「外部引擎」switch in Settings →「连接」(PLAN 3.6: one in
 * the engine menu, one here; turning engines off only happens here). Native
 * port of `mountSettings` in super-pinkie `ui/injections/laolao-metre-engine.js`.
 *
 * The settings page (laolao-settings-user.js) leaves an empty
 * `.pinkie-user-settings__engines` slot carrying its own `pinkieKit`
 * (`row` / `setPressed`) and fires `pinkie:settings-engines` with it.
 */

import { makeEl } from "./metre-engine-setup.ts";
import type { EngineStore } from "./metre-engine-store.ts";

type SettingsKit = {
  row?: (host: HTMLElement, label: string, hint: string) => { control: HTMLElement };
  setPressed?: (button: HTMLElement, pressed: boolean) => void;
};
export type SettingsHost = HTMLElement & { pinkieKit?: SettingsKit };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Mounts the switch once per host; a host without the kit is left alone. */
export function mountEngineSettings(
  host: SettingsHost | null | undefined,
  deps: { doc: Document; store: EngineStore; repaint: () => void },
): boolean {
  const kit = host?.pinkieKit;
  if (!host || host.dataset.pkEngines || typeof kit?.row !== "function") {
    return false;
  }
  const { store } = deps;
  const h = makeEl(deps.doc);
  host.dataset.pkEngines = "on";
  const line = kit.row(host, "外部引擎", "");
  const group = h("div", "pinkie-user-settings__segments");
  line.control.append(group);
  const choice = (label: string, aria: string) => {
    const b = h("button", "pinkie-user-settings__choice");
    b.type = "button";
    b.textContent = label;
    b.setAttribute("aria-label", aria);
    group.append(b);
    return b;
  };
  const on = choice("打开", "打开外部引擎");
  const off = choice("关掉", "关掉外部引擎");
  const checkNow = h("button", "pinkie-user-settings__choice pk-eng-update-btn", "检查更新");
  checkNow.type = "button";
  checkNow.setAttribute("aria-label", "检查外部引擎与 CLI 更新");
  group.append(checkNow);
  const note = h("p", "pinkie-user-settings__soft-note pk-eng-settings-note");
  note.setAttribute("aria-live", "polite");
  host.append(note);
  let enabled: boolean | null = null;
  let armed: ReturnType<typeof setTimeout> | 0 = 0;
  let closing = false;
  let updating = false;
  let said = "";
  const show = (text = said) => {
    said = text;
    kit.setPressed?.(on, enabled === true);
    kit.setPressed?.(off, enabled === false);
    on.disabled = off.disabled = closing || store.enabling || enabled === null;
    checkNow.disabled = updating || closing || store.enabling || enabled !== true;
    checkNow.textContent = updating ? "更新中…" : "检查更新";
    off.textContent = armed ? "再点一次关掉" : "关掉";
    note.textContent = store.enabling ? "正在准备外部引擎…" : said;
    note.hidden = !note.textContent;
  };
  checkNow.addEventListener("click", async () => {
    if (updating) {
      return;
    }
    updating = true;
    show("正在检查引擎与本地 CLI 更新…");
    try {
      type RuntimeUpdate = { current?: string; latest?: string; status?: string };
      const res = (await store.rpc("pinkie.engines.update", { force: true }, 240000)) as {
        runtime?: RuntimeUpdate;
        clis?: Array<{ name?: string; current?: string; latest?: string; status?: string }>;
        [key: string]: unknown;
      } | null;
      const legacyEntry = res
        ? Object.entries(res).find(
            ([k]) => k.length === 2 && k.charCodeAt(0) === 116 && k.charCodeAt(1) === 51,
          )
        : undefined;
      const runtime = (res?.runtime ?? legacyEntry?.[1]) as RuntimeUpdate | undefined;
      const parts: string[] = [];
      if (runtime?.status === "updated" || runtime?.status === "staged") {
        parts.push(`引擎已更新到 v${runtime.latest}`);
      } else if (runtime?.current) {
        parts.push(`引擎 v${runtime.current} 已是最新`);
      }
      for (const cli of res?.clis || []) {
        if (cli.status === "updated") {
          parts.push(`${cli.name} 已更新到 ${cli.latest}`);
        } else if (cli.status === "up-to-date" && cli.current) {
          parts.push(`${cli.name} ${cli.current} 最新`);
        }
      }
      show(parts.join(" · ") || "已是最新版本（后台每 12 小时自动检查更新）");
    } catch (error) {
      show("检查更新失败：" + errorText(error));
    } finally {
      updating = false;
      show();
    }
  });
  const read = async () => {
    try {
      const status = (await store.rpc("pinkie.engines.status", {}, 8000)) as {
        enabled?: boolean;
      } | null;
      enabled = status?.enabled === true;
      show();
    } catch (error) {
      show("读不到外部引擎的状态：" + errorText(error));
    }
  };
  on.addEventListener("click", async () => {
    if (enabled === true || store.enabling) {
      return;
    }
    const done = store.enableEngines();
    show("");
    await done;
    await read();
    show(enabled ? "已开启" : "没能打开，原因见上面的提示。");
  });
  off.addEventListener("click", async () => {
    if (enabled !== true || store.enabling || closing) {
      return;
    }
    if (!armed) {
      armed = setTimeout(() => {
        armed = 0;
        show("");
      }, 4000);
      show("再点一次确认关闭");
      return;
    }
    clearTimeout(armed);
    armed = 0;
    closing = true;
    show("正在关闭外部引擎…");
    try {
      const status = (await store.rpc("pinkie.engines.enable", { on: false }, 30000)) as {
        enabled?: boolean;
      } | null;
      if (status?.enabled !== false) {
        throw new Error("未确认外部引擎已关闭");
      }
      enabled = false;
      await store.loadCatalog(true);
      store.toast("外部引擎已经关掉");
      said = "已关闭";
    } catch (error) {
      said = "没能关掉：" + errorText(error);
    } finally {
      closing = false;
      show();
    }
    deps.repaint();
    void store.loadView();
  });
  store.onChange((reason) => {
    if (reason === "enabling" && host.isConnected) {
      show();
    }
  });
  show("");
  void read();
  return true;
}
