/** 设置页的「兼容插件」卡片：总开关和市场入口。默认关，只由用户自己打开。 */
import { saveSettingsPatch } from "../config/permission-preset-save.ts";

export type SettingsRequest = (name: string, params?: Record<string, unknown>) => Promise<unknown>;

export interface CommunityPluginsCardDeps {
  doc: Document;
  request: SettingsRequest;
  openMarket: () => void;
}

export interface CommunityPluginsCardHandle {
  mount(parent: Element): void;
  dispose(): void;
}

const CARD_ID = "pinkie-community-plugins";
const PREFIX = "pinkie-user-settings__";
export const COMMUNITY_MARKET_EVENT = "pinkie:community-market";
let marketRequested = false;

/** 技能页打开时问一次：是不是从「打开插件市场」来的。 */
export function takeCommunityMarketRequest(): boolean {
  const requested = marketRequested;
  marketRequested = false;
  return requested;
}

export function openCommunityMarket(win: Window): void {
  type Navigator = { navigate?: (route: string) => void } | null | undefined;
  const shell = win.document.querySelector("openclaw-app-shell") as
    | (Element & { navigate?: (route: string) => void; context?: Navigator })
    | null;
  marketRequested = true;
  // 设置页盖在页面上面，自己要过一秒才发现换页了；先收起来，不和市场叠在一起。
  const settings = win.document.getElementById("laolao-user-settings");
  if (settings) {
    settings.hidden = true;
    win.document.body.removeAttribute("data-pinkie-user-settings");
  }
  // 已经停在技能页时不会重新挂载，直接告诉它。
  win.dispatchEvent(new CustomEvent(COMMUNITY_MARKET_EVENT));
  const nav = [shell, shell?.context].find((item) => typeof item?.navigate === "function");
  if (nav) {
    nav.navigate?.("skills");
    return;
  }
  win.history.pushState({}, "", "/skills");
  win.dispatchEvent(new PopStateEvent("popstate"));
}

export async function setCommunityPluginsEnabled(
  request: SettingsRequest,
  enabled: boolean,
): Promise<boolean> {
  await saveSettingsPatch(request, () => [[["communityPlugins", "enabled"], enabled]]);
  const status = (await request("communityPlugins.status", {})) as { enabled?: unknown } | null;
  return status?.enabled === true;
}

export function createCommunityPluginsCard(
  deps: CommunityPluginsCardDeps,
): CommunityPluginsCardHandle {
  const { doc, request } = deps;
  let mounted: { root: HTMLElement; controller: AbortController } | null = null;

  function build(signal: AbortSignal): HTMLElement {
    const node = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") => {
      const element = doc.createElement(tag);
      element.className = cls;
      element.textContent = text;
      return element;
    };
    const card = node("section", `${PREFIX}card pk-cap`);
    card.id = CARD_ID;
    const header = node("header", `${PREFIX}card-header`);
    const toggle = node("button", "pk-cap__switch");
    toggle.type = "button";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", "启用兼容插件");
    toggle.setAttribute("aria-checked", "false");
    toggle.disabled = true;
    toggle.append(node("i"));
    header.append(node("h3", `${PREFIX}card-title`, "兼容插件"), toggle);
    const bar = node("div", "pk-cap__bar");
    const open = node("button", `${PREFIX}button`, "插件市场");
    open.type = "button";
    open.addEventListener("click", deps.openMarket, { signal });
    bar.append(open);
    const status = node("p", `${PREFIX}status pk-cap__status`);
    status.setAttribute("aria-live", "polite");
    const say = (text: string, state = "") => {
      status.textContent = text;
      status.dataset.state = state;
    };
    const paint = (enabled: boolean) => {
      toggle.setAttribute("aria-checked", String(enabled));
      toggle.disabled = false;
    };
    toggle.addEventListener(
      "click",
      async () => {
        const next = toggle.getAttribute("aria-checked") !== "true";
        toggle.disabled = true;
        say("正在保存…", "busy");
        try {
          const enabled = await setCommunityPluginsEnabled(request, next);
          if (!signal.aborted) {
            paint(enabled);
            say(enabled ? "已启用，新开的对话里生效。" : "已停用。", "ok");
          }
        } catch {
          if (!signal.aborted) {
            paint(!next);
            say("没有保存成功，再试一次。", "error");
          }
        }
      },
      { signal },
    );
    card.append(header, bar, status);
    request("communityPlugins.status", {}).then(
      (value) => {
        if (!signal.aborted) {
          paint((value as { enabled?: unknown } | null)?.enabled === true);
        }
      },
      () => {
        if (!signal.aborted) {
          say("没有读到插件状态，重新打开设置再试。", "error");
        }
      },
    );
    return card;
  }

  function dispose(): void {
    mounted?.controller.abort();
    mounted?.root.remove();
    mounted = null;
  }

  return {
    mount(parent) {
      if (parent.querySelector(`#${CARD_ID}`)) {
        return;
      }
      dispose();
      const controller = new AbortController();
      const root = build(controller.signal);
      parent.append(root);
      mounted = { root, controller };
    },
    dispose,
  };
}
