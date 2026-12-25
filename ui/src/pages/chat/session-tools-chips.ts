/**
 * C3 reply style + mode chips (laolao-session-tools.js "C3 / C4 composer
 * chips"): the per-session settings read / written through
 * pinkie.session.prefs.get / set, the 风格 chip and its menu, the one
 * mode-specific chip (project 工作程度 / thinking 取向 / Metre Baton｜Virtuoso)
 * and the guard that holds a send while a Baton / Virtuoso save is in flight.
 * The C4 web switch joins the same chip row.
 */
import type { ChatPaneElement, SessionToolsKit } from "./session-tools-kit.ts";

const NATIVE_KEY = "__pinkieNativeBridge";
const COMPOSER_TEXTAREA = ".agent-chat__composer-combobox textarea";

export type SessionPrefs = {
  style: string;
  web: boolean;
  pace?: string;
  lens?: string;
  dispatch?: string;
  unread?: boolean;
  [field: string]: unknown;
};

export const STYLE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  default: "默认",
  concise: "简洁",
  detailed: "详细讲解",
  casual: "口语聊天",
  formal: "正式书面",
  custom: "自定义",
});

// 缺的字段用默认值补上：web 只有明确是 false 才算关。
export const normalPrefs = (got: Record<string, unknown>): SessionPrefs => ({
  style: "default",
  ...got,
  web: got.web !== false,
});

export const NOT_SAVED = "没有改成：这个设置暂时存不上，界面显示的是现在真正生效的那个";
/** Only report what the backend actually stored. */
export const confirmed = (fresh: SessionPrefs, field: string, value: unknown): boolean =>
  !fresh.unread && fresh[field] === value;

type ChoiceItem = { value: string; label: string; hint?: string; icon?: string };

// 图标和侧栏那套线条图标同一种画法：细线跟文字颜色走，只有小记号（pk-f / pk-a）带一点粉。
const svg = (body: string) =>
  `<svg class="pinkie-ic" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const STAR4 =
  "c.4 2.4 1.4 3.4 3.8 3.8-2.4.4-3.4 1.4-3.8 3.8-.4-2.4-1.4-3.4-3.8-3.8 2.4-.4 3.4-1.4 3.8-3.8z";

export const MODE_OPTION: Readonly<
  Record<
    string,
    {
      field: string;
      label: string;
      short: string;
      note: string;
      items: ChoiceItem[];
      toast: Record<string, string>;
    }
  >
> = {
  project: {
    field: "pace",
    label: "工作程度",
    short: "程度",
    note: "只改这个会话里碧琪做事和验证的分量；没验证的照样会说没验证",
    items: [
      {
        value: "default",
        label: "默认",
        hint: "碧琪按活儿的大小自己拿捏",
        icon: svg(
          '<ellipse cx="12" cy="9.6" rx="5.4" ry="6.2"/><path d="M11.2 15.7l.8 1.1.8-1.1"/><path d="M12 16.8c.2 1.4-1.3 1.9-.6 3.9"/><path class="pk-a" d="M9.4 8c.4-1.200 1.200-2 2.400-2.300"/>',
        ),
      },
      {
        value: "fast",
        label: "效率",
        hint: "小改动、急活：直接做，验一次就交",
        icon: svg(
          `<path d="M3 8.5h5.5M2 12h4.5M4 15.5h4.5"/><path class="pk-f" d="M15.5 4.5${STAR4}"/><path d="M11 16.5l3-3"/>`,
        ),
      },
      {
        value: "strict",
        label: "严谨",
        hint: "要紧的活：先摸清再动，逐项验证、交付前复查",
        icon: svg(
          '<circle cx="10.5" cy="10.5" r="6.2"/><path d="M15.3 15.3L20 20"/><path class="pk-a" d="M7.8 10.6l1.9 1.9 3.5-3.7"/>',
        ),
      },
    ],
    toast: {
      default: "工作程度回到默认",
      fast: "这个会话按效率来：直接做，验一次就交",
      strict: "这个会话按严谨来：逐项验证，交付前复查",
    },
  },
  thinking: {
    field: "lens",
    label: "想法取向",
    short: "取向",
    note: "只管这个会话里碧琪怎么陪你想；随时可以换",
    items: [
      {
        value: "default",
        label: "默认",
        hint: "碧琪看情况来",
        icon: svg(
          '<path d="M8.5 14.5a5.5 5.5 0 1 1 7 0c-.7.6-1 1.300-1 2.200h-5c0-.9-.3-1.600-1-2.200z"/><path d="M10 19.500h4"/><path class="pk-f" d="M12 6.800' +
            'c.2 1.300.8 1.900 2.100 2.100-1.300.2-1.900.8-2.100 2.100-.2-1.300-.8-1.900-2.100-2.100 1.300-.2 1.900-.8 2.100-2.100z"/>',
        ),
      },
      {
        value: "diverge",
        label: "发散",
        hint: "多给几个明显不一样的方向",
        icon: svg(
          '<path d="M12 12L4.500 6.500M12 12l7.500-5.500M12 12v8.500M12 12l-7 5.500M12 12l7 5.500"/><circle class="pk-f" cx="12" cy="12" r="1.900"/><path class="pk-a" d="M12 2.800v2.400"/>',
        ),
      },
      {
        value: "converge",
        label: "收敛",
        hint: "选定一个，落成能开工的方案",
        icon: svg(
          '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.300" opacity=".6"/><circle class="pk-f" cx="12" cy="12" r="1.700"/>',
        ),
      },
      {
        value: "critic",
        label: "挑刺",
        hint: "专找硬伤和站不住的地方",
        icon: svg(
          '<circle cx="10.500" cy="10.500" r="6.200"/><path d="M15.300 15.300L20 20"/><path class="pk-a" d="M10.500 7.300v3.900"/><circle class="pk-f" cx="10.500" cy="13.600" r=".9"/>',
        ),
      },
    ],
    toast: {
      default: "想法取向回到默认",
      diverge: "这个会话先发散：多给方向，不急着定",
      converge: "这个会话收敛：选一个，落成方案",
      critic: "这个会话挑刺：先找硬伤",
    },
  },
};
export const modeOptionFor = (key: string) =>
  MODE_OPTION[/^agent:([^:]+):/.exec(key || "")?.[1] ?? ""] ?? null;

// Metre 的「派发 / 独做」：界面上只写 Baton｜Virtuoso；中文的意思只在悬停时出现，小 i 给没有悬停的屏幕看。
export const BATON: ReadonlyArray<{ value: string; label: string; tip: string }> = [
  {
    value: "dispatch",
    label: "Baton",
    tip: "指挥棒 · 指挥分派：把活拆开派给其他模式里的轻量模型，Metre 把关、验收、汇报",
  },
  { value: "solo", label: "Virtuoso", tip: "独奏 · 一个人奏完：Metre 亲手做完，不开子会话" },
];

/** Builds an extra chip for the row (C4 web switch); receives the setter. */
export type ExtraChip = (
  key: string,
  prefs: SessionPrefs,
  setSessionPref: (key: string, patch: Record<string, unknown>) => Promise<SessionPrefs>,
) => HTMLElement;

export interface ComposerChips {
  prefsKey(): string;
  sessionPrefs(key: string, force?: boolean): Promise<SessionPrefs>;
  setSessionPref(key: string, patch: Record<string, unknown>): Promise<SessionPrefs>;
  paintChips(force?: boolean, given?: SessionPrefs | null): Promise<void>;
  dispatchSavePending(key: string): boolean;
  runningNow(): boolean;
  nextTurn(text: string): string;
  bind(): () => void;
}

export function createComposerChips(
  kit: SessionToolsKit,
  extraChips: ExtraChip[] = [],
): ComposerChips {
  const { doc, win } = kit;
  const root = doc.documentElement;
  const prefsCache = new Map<string, SessionPrefs>();
  const dispatchSaving = new Map<string, Promise<SessionPrefs>>();

  const prefsPane = (): ChatPaneElement | null => {
    if (root.dataset.laolaoMode !== "metre") {
      return kit.pane();
    }
    const all = [...doc.querySelectorAll<ChatPaneElement>("openclaw-chat-pane")];
    return (
      all.find((item) => item.active === true || item.hasAttribute("active")) ??
      all.find((item) => item.state?.sessionKey === kit.currentKey()) ??
      all[0] ??
      null
    );
  };
  const prefsKey = (): string => {
    const live = prefsPane()?.state?.sessionKey;
    return (live || "").startsWith("agent:metre:") && root.dataset.laolaoMode === "metre"
      ? String(live)
      : kit.currentKey();
  };

  let prefsRetry = 0;
  const sessionPrefs: ComposerChips["sessionPrefs"] = async (key, force = false) => {
    const cached = prefsCache.get(key);
    if (!force && cached && !cached.unread) {
      return cached;
    }
    try {
      const got = await kit.request("pinkie.session.prefs.get", { key }, 8000);
      const latest = prefsCache.get(key);
      if (latest && latest !== cached && !latest.unread) {
        return latest;
      }
      if (got?.ok) {
        const value = normalPrefs(got);
        prefsCache.set(key, value);
        return value;
      }
    } catch {
      // Fall through: keep what we had, or mark unread.
    }
    // 读不到后端：不能把默认值当成这个会话的真实设置画出来、存下来。
    if (cached && !cached.unread) {
      return cached;
    }
    const unread: SessionPrefs = { style: "default", web: true, unread: true };
    prefsCache.set(key, unread);
    win.clearTimeout(prefsRetry);
    prefsRetry = win.setTimeout(() => {
      if (prefsKey() === key) {
        void paintChips(true);
      }
    }, 6000);
    return unread;
  };

  // 存完以后按后端回的那一份画；老网关只回 {ok:true} 时再读一次。
  const setSessionPref: ComposerChips["setSessionPref"] = async (key, patch) => {
    const saved = await kit.rpcOk("pinkie.session.prefs.set", { key, ...patch });
    const fresh =
      saved && typeof saved === "object" && "web" in saved
        ? normalPrefs(saved)
        : await sessionPrefs(key, true);
    if (!fresh.unread) {
      prefsCache.set(key, fresh);
    }
    if (prefsKey() === key) {
      void paintChips(true, fresh);
    }
    return fresh;
  };

  // 风格等在组装下一轮提示时才读：碧琪正在回的这一轮不会变，提示里照实说。
  const runningNow = (): boolean => {
    const state = kit.pane()?.state;
    return Boolean(state?.chatRunId || state?.chatSending);
  };
  const nextTurn = (text: string): string =>
    runningNow() ? `${text}（这一轮已经在回了，从下一条消息开始）` : text;

  // 从按钮上方弹出的单选菜单；按钮被收进「工具」菜单而不可见时，贴着那个工具按钮弹。
  let closeChoiceMenu: (() => void) | undefined;
  const choiceMenu = (
    anchor: HTMLElement,
    {
      label,
      items,
      current,
      note,
      onPick,
      modeKey,
    }: {
      label: string;
      items: ChoiceItem[];
      current: string;
      note?: string;
      onPick: (value: string) => Promise<void>;
      modeKey?: string;
    },
  ): void => {
    closeChoiceMenu?.();
    doc.querySelector(".pinkie-style-menu")?.remove();
    const menu = kit.el("div", "pinkie-style-menu");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", label);
    for (const entry of items) {
      const item = kit.button(
        `${label}：${entry.label}`,
        "pinkie-style-menu__item",
        async () => {
          dismiss();
          await onPick(entry.value);
        },
        "",
      );
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(current === entry.value));
      if (entry.icon) {
        const icon = kit.el("span", "pinkie-style-menu__icon");
        icon.innerHTML = entry.icon;
        item.append(icon);
      }
      const text = kit.el("span", "pinkie-style-menu__text");
      text.append(kit.el("span", "pinkie-style-menu__name", entry.label));
      if (entry.hint) {
        text.append(kit.el("span", "pinkie-style-menu__hint", entry.hint));
      }
      item.append(text);
      menu.append(item);
    }
    if (note) {
      menu.append(kit.el("div", "pinkie-style-menu__note", note));
    }
    doc.body.append(menu);
    const visible = (node: Element | null | undefined) => {
      const rect = node?.getBoundingClientRect?.();
      return rect && rect.width > 0 && rect.height > 0 ? rect : null;
    };
    const rect = visible(anchor) ??
      visible(doc.querySelector("openclaw-chat-pane .pinkie-tray-btn")) ??
      visible(doc.querySelector("openclaw-chat-pane .agent-chat__composer-combobox")) ?? {
        left: 24,
        top: win.innerHeight - 80,
      };
    menu.style.left = `${Math.round(Math.max(8, Math.min(rect.left, win.innerWidth - menu.offsetWidth - 8)))}px`;
    menu.style.bottom = `${Math.round(win.innerHeight - rect.top + 6)}px`;
    const dismiss = () => {
      menu.remove();
      doc.removeEventListener("pointerdown", close, true);
      doc.removeEventListener("keydown", onKey, true);
      win.clearTimeout(pointerTimer);
      if (closeChoiceMenu === dismiss) {
        closeChoiceMenu = undefined;
      }
    };
    closeChoiceMenu = dismiss;
    const close = (event: Event) => {
      if (!menu.contains(event.target as Node | null)) {
        dismiss();
      }
    };
    const onKey = (event: KeyboardEvent) => {
      const inside = Boolean(
        modeKey && menu.contains(event.target as Node | null) && menu.contains(doc.activeElement),
      );
      if (
        inside &&
        (event.defaultPrevented ||
          event.isComposing ||
          event.keyCode === 229 ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey)
      ) {
        return;
      }
      const { key } = event;
      if (!menu.isConnected || key === "Escape") {
        dismiss();
        if (!inside || prefsKey() !== modeKey) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        prefsPane()
          ?.querySelector<HTMLElement>(".agent-chat__composer-controls > button.pinkie-chip--mode")
          ?.focus({ preventScroll: true });
      } else if (inside && ["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) {
        event.preventDefault();
        event.stopPropagation();
        const rows = [...menu.querySelectorAll<HTMLButtonElement>("button:enabled")].filter(
          (row) =>
            !row.closest("[hidden], [inert]") &&
            visible(row) &&
            win.getComputedStyle(row).visibility === "visible",
        );
        const index = rows.indexOf(doc.activeElement as HTMLButtonElement);
        const step = key === "ArrowDown" ? (index + 1) % rows.length : Math.max(index, 0) - 1;
        rows.at(key === "Home" ? 0 : key === "End" ? -1 : step)?.focus();
      }
    };
    const pointerTimer = win.setTimeout(() => {
      if (menu.isConnected) {
        doc.addEventListener("pointerdown", close, true);
      }
    }, 0);
    doc.addEventListener("keydown", onKey, true);
    menu.querySelector<HTMLElement>('[aria-checked="true"]')?.focus?.({ preventScroll: true });
  };

  const styleMenu = (anchor: HTMLElement, key: string, prefs: SessionPrefs): void => {
    choiceMenu(anchor, {
      label: "回答风格",
      current: prefs.style,
      items: Object.entries(STYLE_LABEL).map(([value, label]) => ({ value, label })),
      note: "只管写法；新会话的默认风格在设置「常用」里选",
      onPick: async (style) => {
        if (style === "custom") {
          const native = kit.at<Record<string, unknown>>(NATIVE_KEY);
          const global = (await kit
            .fn<(fresh: boolean) => Promise<{ customStyle?: unknown }>>(native, "loadPrefs")
            ?.call(native, true)) as { customStyle?: unknown } | undefined;
          if (!String(global?.customStyle || "").trim()) {
            kit.toast("先在设置「常用」页写好自定义风格");
            kit.fn<() => void>(native, "openSettings")?.call(native);
            return;
          }
        }
        try {
          const fresh = await setSessionPref(key, { style });
          if (!confirmed(fresh, "style", style)) {
            kit.toast(NOT_SAVED);
          } else if (runningNow()) {
            kit.toast(nextTurn(`回答风格改成「${STYLE_LABEL[style] || style}」`));
          }
        } catch (error) {
          kit.toast((error as Error).message);
        }
      },
    });
  };

  const metreSwitch = (key: string, prefs: SessionPrefs): HTMLElement | null => {
    if (!(key || "").startsWith("agent:metre:")) {
      return null;
    }
    const value = prefs.dispatch === "solo" ? "solo" : "dispatch";
    const host = kit.el("div", "pinkie-chip pinkie-chip--mode pinkie-baton");
    host.setAttribute("role", "radiogroup");
    host.setAttribute("aria-label", "Baton / Virtuoso");
    host.dataset.option = "dispatch";
    host.dataset.value = value === "dispatch" ? "default" : value;
    for (const item of BATON) {
      const seg = kit.button(item.label, "pinkie-baton__seg", async () => {
        if (item.value === value || dispatchSaving.has(key)) {
          return;
        }
        const saving = setSessionPref(key, { dispatch: item.value });
        dispatchSaving.set(key, saving);
        for (const option of host.querySelectorAll<HTMLButtonElement>('[role="radio"]')) {
          option.disabled = true;
        }
        try {
          const fresh = await saving;
          // 切换提示只写英文（PLAN 6.1）。
          kit.toast(
            confirmed(fresh, "dispatch", item.value)
              ? runningNow()
                ? `${item.label} · next turn`
                : item.label
              : NOT_SAVED,
          );
        } catch (error) {
          kit.toast((error as Error).message);
        } finally {
          dispatchSaving.delete(key);
          for (const option of host.querySelectorAll<HTMLButtonElement>('[role="radio"]')) {
            option.disabled = false;
          }
        }
      });
      seg.setAttribute("role", "radio");
      seg.setAttribute("aria-checked", String(item.value === value));
      seg.dataset.pinkieTooltip = item.tip;
      seg.title = item.tip;
      seg.dataset.short = item.value === "dispatch" ? "指" : "独";
      host.append(seg);
    }
    const all = BATON.map((item) => `${item.label}：${item.tip}`).join("\n");
    const info = kit.button("Baton / Virtuoso", "pinkie-baton__info", () => kit.toast(all), "i");
    info.dataset.pinkieTooltip = all;
    host.append(info);
    return host;
  };

  const modeChip = (key: string, prefs: SessionPrefs): HTMLElement | null => {
    const option = modeOptionFor(key);
    if (!option) {
      return null;
    }
    const raw = prefs[option.field];
    const value = option.items.some((item) => item.value === raw) ? String(raw) : "default";
    const item = option.items.find((entry) => entry.value === value) ?? option.items[0];
    const chip = kit.button(
      `${option.label}：${item.label}（${item.hint}）`,
      "pinkie-chip pinkie-chip--mode",
      (event) =>
        choiceMenu(event.currentTarget as HTMLElement, {
          label: option.label,
          current: value,
          items: option.items,
          note: option.note,
          modeKey: key,
          onPick: async (next) => {
            try {
              const fresh = await setSessionPref(key, { [option.field]: next });
              kit.toast(
                confirmed(fresh, option.field, next) ? nextTurn(option.toast[next]) : NOT_SAVED,
              );
            } catch (error) {
              kit.toast((error as Error).message);
            }
          },
        }),
      "",
    );
    chip.dataset.option = option.field;
    chip.dataset.value = value;
    chip.setAttribute("aria-haspopup", "menu");
    chip.innerHTML = `${item.icon}<span></span><svg class="pinkie-chip__caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.2 3.800L5 6.500l2.800-2.700"/></svg>`;
    const label = chip.querySelector("span");
    if (label) {
      label.textContent = value === "default" ? option.label : `${option.short}：${item.label}`;
    }
    return chip;
  };

  let chipsLoading = "";
  const paintChips: ComposerChips["paintChips"] = async (force = false, given = null) => {
    const key = prefsKey();
    const controls = prefsPane()?.querySelector(".agent-chat__composer-controls");
    if (!controls || !key) {
      return;
    }
    let host = controls.querySelector<HTMLElement>(":scope > .pinkie-composer-chips");
    if (host && !force && host.dataset.key === key) {
      return;
    }
    // 重画循环在一次读取还没回来时不再叠一次。
    if (!force && !given && chipsLoading === key) {
      return;
    }
    chipsLoading = key;
    let prefs: SessionPrefs;
    try {
      prefs = given ?? (await sessionPrefs(key, force || host?.dataset.key !== key));
    } finally {
      if (chipsLoading === key) {
        chipsLoading = "";
      }
    }
    // A slower load for a session we already left must not repaint the chips.
    if (prefsKey() !== key || !controls.isConnected) {
      return;
    }
    host = controls.querySelector<HTMLElement>(":scope > .pinkie-composer-chips");
    if (!host) {
      host = kit.el("div", "pinkie-composer-chips");
      controls.append(host);
    }
    host.dataset.key = key;
    host.dataset.unread = prefs.unread ? "true" : "false";
    const style = kit.button(
      `回答风格：${STYLE_LABEL[prefs.style] || "默认"}`,
      "pinkie-chip pinkie-chip--style",
      (event) => styleMenu(event.currentTarget as HTMLElement, key, prefs),
      `风格：${STYLE_LABEL[prefs.style] || "默认"} ▾`,
    );
    style.dataset.style = prefs.style || "default";
    const extras = extraChips.map((build) => build(key, prefs, setSessionPref));
    host.replaceChildren(style, ...extras);
    // 没读到这个会话的设置时，不让按钮装作知道：停用，悬停说明原因，过几秒自己再读。
    if (prefs.unread) {
      style.textContent = "风格：… ▾";
      for (const chip of [style, ...extras]) {
        if (chip.getAttribute("aria-pressed") !== null) {
          chip.setAttribute("aria-pressed", "mixed");
        }
        (chip as HTMLButtonElement).disabled = true;
        chip.dataset.pinkieTooltip = "还没读到这个会话的设置，会自动重试";
        chip.setAttribute("aria-label", chip.dataset.pinkieTooltip);
      }
    }
    // 模式专属的那一颗单独放：通用按钮收进「工具」菜单后，它仍然留在输入框下面。
    const mode = prefs.unread ? null : (metreSwitch(key, prefs) ?? modeChip(key, prefs));
    const old = controls.querySelector(":scope > .pinkie-chip--mode");
    if (mode) {
      if (old) {
        old.replaceWith(mode);
      } else {
        controls.append(mode);
      }
    } else {
      old?.remove();
    }
    win.dispatchEvent(new CustomEvent("pinkie:composer-chips", { detail: { sessionKey: key } }));
  };

  const dispatchSavePending: ComposerChips["dispatchSavePending"] = (key) => {
    if (!dispatchSaving.has(key)) {
      return false;
    }
    kit.toast("正在保存 Baton / Virtuoso，保存后再发送。");
    return true;
  };
  const waitForDispatchSave = (event: Event, composer: Element) => {
    const key =
      composer.closest<ChatPaneElement>("openclaw-chat-pane")?.state?.sessionKey || prefsKey();
    if (!dispatchSavePending(key)) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onClick = (event: MouseEvent) => {
    const send = (event.target as Element | null)?.closest?.(".chat-send-btn");
    if (send && !/--(?:stop|voice|laolao-dictation)\b/.test(send.className)) {
      waitForDispatchSave(event, send);
    }
  };
  const onKeydown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) {
      return;
    }
    const input = (event.target as Element | null)?.closest?.(COMPOSER_TEXTAREA);
    if (input) {
      waitForDispatchSave(event, input);
    }
  };
  // 切回这个窗口时按后端重画一次：别处改过的设置要立刻看得到。
  const onFocus = () => {
    if (doc.querySelector(".pinkie-composer-chips")) {
      void paintChips(true);
    }
  };
  const onGatewayReady = () => void paintChips(true);

  const bind = () => {
    doc.addEventListener("click", onClick, true);
    doc.addEventListener("keydown", onKeydown, true);
    win.addEventListener("focus", onFocus);
    win.addEventListener("pinkie:sidebar-gateway-ready", onGatewayReady);
    return () => {
      doc.removeEventListener("click", onClick, true);
      doc.removeEventListener("keydown", onKeydown, true);
      win.removeEventListener("focus", onFocus);
      win.removeEventListener("pinkie:sidebar-gateway-ready", onGatewayReady);
      win.clearTimeout(prefsRetry);
      closeChoiceMenu?.();
    };
  };

  return {
    prefsKey,
    sessionPrefs,
    setSessionPref,
    paintChips,
    dispatchSavePending,
    runningNow,
    nextTurn,
    bind,
  };
}
