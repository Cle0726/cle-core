/**
 * DOM half of laolao-metre-usage.js (界面吸收计划第 27 项「用量页入口」, #96 L39),
 * migrated 1:1 over the pure functions already in ./metre-usage.ts
 * (`isUsagePath`, `translateUsageText`), which are reused, not copied.
 *
 * - Metre only: a「用量」key at the top of the sidebar, in the same row as
 *  「总谱」「筛选」(`.pk-metre-nav`, so the session list keeps it on repaint and the
 *   other modes hide it). Clicking goes through the native route to the native
 *   usage page: `openclaw-app-shell`'s `navigate` first (no reload), else
 *   history + popstate. On the usage page the key carries `aria-current="page"`.
 * - All modes: the native usage page's gateway branding and token copy are
 *   rewritten to the Chinese wording; in Metre the timestamp explanation is
 *   tagged for the stylesheet to hide, and the query input's placeholder reads
 *  「筛选会话」(restored when leaving Metre).
 *
 * The injection's guardUsagePage() prototype patch is not ported: cle-core owns
 * the usage page, so usage-page.ts applies `normalizeUsageResult` itself.
 * No timers, no observers, no globals here; the boot wires the refreshes.
 */
import { isUsagePath, translateUsageText } from "./metre-usage.ts";

export const ROUTE = "usage";
export const CONTROLS = "aside.sidebar .laolao-session-controls";
export const NAV_CLASS = "pk-metre-nav--usage";
const FILTER_PLACEHOLDER = "筛选会话";
const EXPLANATION = /估算需要会话时间戳/;
const ATTRS = ["title", "aria-label", "placeholder"] as const;

type Navigator = { navigate: (route: string) => unknown };

export interface MetreUsageNav {
  ensure(): void;
  openUsage(): "navigate" | "history";
  onUsage(): boolean;
}

function navigatorOf(value: unknown): Navigator | null {
  return value && typeof (value as Navigator).navigate === "function" ? (value as Navigator) : null;
}

export function createMetreUsageNav(doc: Document, win: Window): MetreUsageNav {
  const root = doc.documentElement;
  const isMetre = (): boolean => root.getAttribute("data-laolao-mode") === "metre";
  const onUsage = (): boolean => isUsagePath(String(win.location?.pathname || ""));
  const placeholders = new WeakMap<Element, string>();

  function openUsage(): "navigate" | "history" {
    const shell = doc.querySelector("openclaw-app-shell") as
      | (Element & { context?: unknown })
      | null;
    const nav = navigatorOf(shell) ?? navigatorOf(shell?.context);
    if (nav) {
      nav.navigate(ROUTE);
      return "navigate";
    }
    win.history.pushState({}, "", `/${ROUTE}`);
    win.dispatchEvent(new PopStateEvent("popstate"));
    return "history";
  }

  function paint(btn: Element): void {
    if (onUsage()) {
      btn.setAttribute("aria-current", "page");
    } else {
      btn.removeAttribute("aria-current");
    }
  }

  function localizeUsage(): void {
    const page = doc.querySelector("openclaw-usage-page");
    if (!page) {
      return;
    }
    // 4 = NodeFilter.SHOW_TEXT, without depending on a window global.
    const walker = doc.createTreeWalker(page, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const old = node.nodeValue ?? "";
      const value = translateUsageText(old);
      if (value !== old) {
        node.nodeValue = value;
      }
      if (isMetre() && EXPLANATION.test(value)) {
        node.parentElement?.setAttribute("data-pinkie-usage-explanation", "");
      }
    }
    for (const el of page.querySelectorAll("[title],[aria-label],[placeholder]")) {
      for (const attr of ATTRS) {
        const old = el.getAttribute(attr);
        if (old != null) {
          const value = translateUsageText(old);
          if (value !== old) {
            el.setAttribute(attr, value);
          }
        }
      }
    }
  }

  function polishPlaceholder(): void {
    const input = doc.querySelector("openclaw-usage-page .usage-query-input");
    if (!input) {
      return;
    }
    const value = input.getAttribute("placeholder");
    if (isMetre()) {
      if (value && value !== FILTER_PLACEHOLDER) {
        placeholders.set(input, value);
        input.setAttribute("placeholder", FILTER_PLACEHOLDER);
      }
    } else if (value === FILTER_PLACEHOLDER && placeholders.has(input)) {
      input.setAttribute("placeholder", placeholders.get(input)!);
      placeholders.delete(input);
    }
  }

  function ensure(): void {
    localizeUsage();
    polishPlaceholder();
    if (!isMetre()) {
      return;
    }
    const controls = doc.querySelector(CONTROLS);
    if (!controls) {
      return;
    }
    let btn = controls.querySelector(`.${NAV_CLASS}`);
    if (!btn) {
      const created = doc.createElement("button");
      created.className = `pinkie-sidebar-entry pk-metre-nav ${NAV_CLASS}`;
      created.type = "button";
      created.setAttribute("aria-label", "打开用量页：按天、按模型看令牌和估算花费");
      const label = doc.createElement("span");
      label.textContent = "用量";
      created.append(label);
      created.addEventListener("click", () => {
        openUsage();
        paint(created);
      });
      controls.append(created);
      btn = created;
    }
    paint(btn);
  }

  return { ensure, openUsage, onUsage };
}
