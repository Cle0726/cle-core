/* 输入框旁的「权限档位」：自动 / 改前问 / 先出方案。只在项目和无限制模式的会话里出现，
 * 档位存在后端（super-pinkie 的 pinkie.perm.get / set）；网关没报这个方法时不问、也什么都不画。
 * 编程模式（Metre）有自己的那一套（metre-perm），这里不碰。 */

import { gatewayKnows } from "../gateway-methods.ts";

export type PermMode = "auto" | "ask" | "plan";

export const PERM_LEVELS: readonly { id: PermMode; name: string; hint: string }[] = [
  { id: "auto", name: "自动", hint: "改文件、跑命令直接做" },
  { id: "ask", name: "改前问", hint: "改文件、跑命令前先问你" },
  { id: "plan", name: "先出方案", hint: "只看、只写方案，切回去再动手" },
];
const GO = "照这个方案做。";
const MODES = new Set(["project", "unrestricted"]);
const SESSION = /^agent:(?:project|unrestricted):/;
const HOST = ".chat-main .agent-chat__composer-controls";
const RETRY_MS = 5000;
// 问几次问不到就算了，换会话再问。
const MAX_FAILS = 3;

type Request = (method: string, params: Record<string, unknown>, timeout?: number) => unknown;
type Win = Window & {
  __laolaoSidebar?: { gwRequest?: Request };
  Pinkie?: {
    domWatch?: {
      watch?: (
        selector: null,
        handler: () => void,
        options: { always: boolean; immediate: boolean },
      ) => { disconnect?: () => void } | undefined;
    };
  };
};

export function installPermModeChip(win: Window = window): { dispose: () => void } {
  const doc = win.document;
  const host = win as Win;
  let key = "";
  let mode: PermMode | null = null;
  let asking = false;
  let saving = false;
  let failedAt = 0;
  let fails = 0;
  let open = false;
  let error = "";
  let disposed = false;

  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") => {
    const element = doc.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  };
  const sessionKey = () => new URL(win.location.href).searchParams.get("session") || "";
  const eligible = () =>
    MODES.has(doc.documentElement.dataset["laolaoMode"] ?? "") && SESSION.test(sessionKey());
  const request = async (method: string, params: Record<string, unknown>) => {
    const gateway = host["__laolaoSidebar"]?.gwRequest;
    if (!gateway) {
      throw new Error("网关还没连上");
    }
    return (await gateway(method, params, 15_000)) as Record<string, unknown> | undefined;
  };

  async function load(forKey: string): Promise<void> {
    asking = true;
    let next: PermMode | null = null;
    let answered = false;
    try {
      const result = await request("pinkie.perm.get", { sessionKey: forKey });
      const found = PERM_LEVELS.find((level) => level.id === result?.["mode"]);
      next = result?.["supported"] === true && found ? found.id : null;
      answered = true;
    } catch {
      next = null;
    }
    asking = false;
    if (disposed) {
      return;
    }
    if (forKey === key) {
      mode = next;
      failedAt = next ? 0 : Date.now();
      fails = next ? 0 : answered ? MAX_FAILS : fails + 1;
    }
    paint();
  }

  async function choose(next: PermMode, go = false): Promise<void> {
    if (saving || !eligible() || key !== sessionKey() || (go && mode !== "plan")) {
      return;
    }
    saving = true;
    const forKey = key;
    open = false;
    error = "";
    paint();
    try {
      const result = await request("pinkie.perm.set", { sessionKey: forKey, mode: next });
      if (disposed || forKey !== sessionKey() || forKey !== key || !eligible()) {
        return;
      }
      if (result?.["mode"] !== next || result?.["sessionKey"] !== forKey) {
        throw new Error("档位未确认，请重试");
      }
      mode = next;
      if (go) {
        await request("chat.send", {
          sessionKey: forKey,
          message: GO,
          deliver: false,
          idempotencyKey: win.crypto.randomUUID(),
        });
      }
    } catch (cause) {
      if (disposed || forKey !== sessionKey()) return;
      error = cause instanceof Error && cause.message ? cause.message : "没有改成，请再试一次";
      open = true;
    } finally {
      saving = false;
      paint();
    }
  }

  function menu(): HTMLElement {
    const list = node("div", "pk-perm-mode__menu");
    list.setAttribute("role", "menu");
    list.setAttribute("aria-label", "权限档位");
    for (const level of PERM_LEVELS) {
      const item = node("button", "pk-perm-mode__item");
      item.type = "button";
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(mode === level.id));
      item.append(
        node("span", "pk-perm-mode__name", level.name),
        node("span", "pk-perm-mode__hint", level.hint),
      );
      item.addEventListener("click", () => void choose(level.id));
      list.append(item);
    }
    if (mode === "plan") {
      const go = node("button", "pk-perm-mode__go", "照这个方案做");
      go.type = "button";
      go.setAttribute("role", "menuitem");
      go.addEventListener("click", () => void choose("auto", true));
      list.append(go);
    }
    if (error) {
      const alert = node("div", "pk-perm-mode__error", error);
      alert.setAttribute("role", "alert");
      list.append(alert);
    }
    return list;
  }

  // 页面观察器会因为这里的改动再叫一次，所以只在内容真的变了时才动页面。
  function paint(): void {
    if (disposed) {
      return;
    }
    const current = sessionKey();
    if (current !== key) {
      key = current;
      mode = null;
      failedAt = 0;
      fails = 0;
      open = false;
      error = "";
    }
    const controls =
      eligible() && gatewayKnows("pinkie.perm.get") ? doc.querySelector(HOST) : null;
    if (controls && !mode && !asking && fails < MAX_FAILS && Date.now() - failedAt > RETRY_MS) {
      void load(key);
    }
    let box = controls?.querySelector<HTMLElement>(":scope > .pk-perm-mode") ?? null;
    for (const stray of doc.querySelectorAll(".pk-perm-mode")) {
      if (stray !== box || !mode) {
        stray.remove();
      }
    }
    if (!controls || !mode) {
      open = false;
      return;
    }
    if (!box?.isConnected) {
      box = node("span", "pk-perm-mode");
      const chip = node("button", "pk-perm-mode__chip");
      chip.type = "button";
      chip.setAttribute("aria-haspopup", "menu");
      chip.addEventListener("click", () => {
        open = !open;
        error = "";
        paint();
      });
      box.append(chip);
      controls.append(box);
    }
    const level = PERM_LEVELS.find((item) => item.id === mode)!;
    const stamp = `${mode}|${open}|${error}`;
    if (box.dataset["stamp"] === stamp) {
      return;
    }
    box.dataset["stamp"] = stamp;
    const chip = box.querySelector<HTMLButtonElement>(".pk-perm-mode__chip")!;
    chip.textContent = level.name;
    chip.title = `权限档位：${level.name}（${level.hint}）`;
    chip.dataset["mode"] = mode;
    chip.setAttribute("aria-expanded", String(open));
    box.querySelector(".pk-perm-mode__menu")?.remove();
    if (open) {
      const list = menu();
      box.append(list);
      list.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    }
  }

  const close = () => {
    if (open) {
      open = false;
      paint();
    }
  };
  const onPointer = (event: Event) => {
    if (!(event.target as Element).closest?.(".pk-perm-mode")) {
      close();
    }
  };
  const onKey = (event: KeyboardEvent) => {
    if (open && event.key === "Escape") {
      event.preventDefault();
      close();
      doc.querySelector<HTMLElement>(".pk-perm-mode__chip")?.focus();
    }
  };
  // 子任务做完、别处改了档位：切会话或一轮结束时重新问一次。
  const reload = () => {
    if (mode && !asking) {
      void load(key);
    }
    paint();
  };
  doc.addEventListener("pointerdown", onPointer);
  doc.addEventListener("keydown", onKey);
  win.addEventListener("laolao:modechange", paint);
  win.addEventListener("pinkie:session-selected", reload);
  const watch = host["Pinkie"]?.domWatch?.watch?.(null, paint, { always: true, immediate: true });
  const timer = watch ? 0 : win.setInterval(paint, 1000);
  paint();

  return {
    dispose() {
      disposed = true;
      watch?.disconnect?.();
      win.clearInterval(timer);
      doc.removeEventListener("pointerdown", onPointer);
      doc.removeEventListener("keydown", onKey);
      win.removeEventListener("laolao:modechange", paint);
      win.removeEventListener("pinkie:session-selected", reload);
      doc.querySelectorAll(".pk-perm-mode").forEach((element) => element.remove());
    },
  };
}
