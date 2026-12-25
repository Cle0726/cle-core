/* 输入框下面的"工具箱"（一个礼物盒按钮）。
 *
 * 把每个模式通用的那几样（联网、回答风格、深度研究、并排答、网页 GPT 协作、拆分视图）收进
 * 一个按钮，点开才展开；模式专属的留在外面。做法和侧栏底部的"更多"一样：原来的按钮一个都
 * 不删、不重做，只是用样式收起来，菜单里的每一行把点击转给原来的按钮，所以各自的状态、
 * 快捷键和后端调用都还是原来那一份。收起来的只是"在默认状态"的按钮：某一项点亮/开着/不是
 * 默认值时，那一颗会自己回到输入框下面，让人一眼看到这个会话现在不是默认的。
 *
 * 这个模块只导出纯函数和一个控制器工厂：导入它本身不做任何事，调用
 * `createComposerTrayController` 才会挂上事件监听和轮询，调用返回的 `dispose` 才会全部
 * 撤掉。轮询由调用者通过 `pollDom` 适配器注入（替代观察 DOM 变化的另一种做法），控制器
 * 本身不直接依赖任何特定的轮询实现。
 */

import {
  canCaptureScreenshot,
  createScreenshotIcon,
  runScreenshot,
  type ScreenshotHost,
} from "./shot.ts";

export type TrayRowGroup = "session" | "window";

export type TrayRowState = { kind: "switch"; on: boolean } | { kind: "value"; value: string };

export interface TrayRowMoreAction {
  label: string;
  title: string;
  run: (node: HTMLElement) => void;
}

export interface TrayRowContext {
  /** <html> 节点，只用来读 data-laolao-mode 决定并排答这一行的说明文字。 */
  root: HTMLElement;
}

/** 原按钮可能不是 <button>，但找到的几个都具备 .disabled（没有就是 undefined，等价于启用）。 */
export type TrayTargetElement = HTMLElement & { disabled?: boolean };

export interface TrayRowDef {
  key: string;
  group: TrayRowGroup;
  icon: string;
  name: string;
  hint: string | ((ctx: TrayRowContext) => string);
  find: (input: Element) => TrayTargetElement | null;
  state: (node: TrayTargetElement) => TrayRowState;
  closes?: boolean;
  more?: TrayRowMoreAction;
}

export interface TrayRowEntry {
  row: TrayRowDef;
  node: TrayTargetElement;
}

const svgIcon = (body: string): string =>
  `<svg class="pinkie-ic" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;

export const TRAY_ICONS = {
  // 礼物盒：盒身和盖子是细线，蝴蝶结是粉的；悬停时盖子抬一下（在样式里做）。
  tray: svgIcon(
    '<path d="M5.2 11.4h13.6v8.100H5.2z"/><path d="M12 11.4v8.100" opacity=".55"/>' +
      '<g class="pk-lid"><path d="M4 7.900h16v3.500H4z"/>' +
      '<path class="pk-a" d="M12 7.900c-1.500-3.300-5.200-3.400-5-1.300.2 1.500 3 1.600 5 1.300zM12 7.900c1.500-3.300 5.200-3.400 5-1.300-.2 1.500-3 1.600-5 1.300z"/></g>',
  ),
  file: svgIcon(
    '<path d="M7 3.500h7l4 4v13H7z"/><path d="M14 3.500v4h4"/><path class="pk-a" d="M12 11v5.500M9.300 13.700h5.400"/>',
  ),
  web: svgIcon(
    '<circle cx="12" cy="12" r="8"/><path d="M4 12h16" opacity=".6"/>' +
      '<path class="pk-a" d="M12 4c2.700 2.500 2.700 13.500 0 16"/><path d="M12 4c-2.700 2.500-2.700 13.500 0 16" opacity=".6"/>',
  ),
  style: svgIcon(
    '<path d="M5 19.500l3.600-.8L19 8.300a1.900 1.900 0 0 0-2.700-2.700L5.900 16z"/><path class="pk-a" d="M14.600 7.300l2.700 2.700"/>',
  ),
  research: svgIcon(
    '<circle cx="10.500" cy="10.500" r="6.200"/><path d="M15.300 15.300L20 20"/>' +
      '<path class="pk-f" d="M10.500 7.300c.3 1.900 1.100 2.700 3 3-1.900.3-2.700 1.100-3 3-.3-1.900-1.100-2.700-3-3 1.900-.3 2.700-1.100 3-3z"/>',
  ),
  webgpt: svgIcon(
    '<rect x="3.500" y="5.500" width="17" height="12" rx="2.200"/><path d="M9 20.500h6"/><path class="pk-a" d="M8.500 11.500h3M14 11.500h1.500"/>',
  ),
  split: svgIcon(
    '<rect x="3.500" y="5" width="17" height="14" rx="2.200"/><path class="pk-a" d="M12 5v14"/>',
  ),
  sbs: svgIcon(
    '<rect x="3.500" y="5" width="7.200" height="14" rx="1.800"/><rect x="13.300" y="5" width="7.200" height="14" rx="1.800"/>' +
      '<path class="pk-a" d="M8.6 12h6.8M10.2 10.3L8.6 12l1.6 1.7M13.8 10.3l1.6 1.7-1.6 1.7"/>',
  ),
} as const;

export const extractText = (node: Element | null | undefined): string =>
  (node?.textContent ?? "").replace(/\s+/g, " ").trim();

export const resolveHint = (row: TrayRowDef, ctx: TrayRowContext): string =>
  typeof row.hint === "function" ? row.hint(ctx) : row.hint;

/** 每一行：在这个输入框里找原来的那颗按钮；找不到（这个模式或这个版本没有）就不出这一行。 */
export const TRAY_ROWS: TrayRowDef[] = [
  {
    key: "web",
    group: "session",
    icon: TRAY_ICONS.web,
    name: "联网搜索",
    hint: "要最新信息时先搜再答",
    find: (input) => input.querySelector<TrayTargetElement>(".pinkie-chip--web"),
    state: (node) => ({ kind: "switch", on: node.getAttribute("aria-pressed") !== "false" }),
  },
  {
    key: "style",
    group: "session",
    icon: TRAY_ICONS.style,
    name: "回答风格",
    hint: "只管写法，不改做事的方式",
    find: (input) => input.querySelector<TrayTargetElement>(".pinkie-chip--style"),
    state: (node) => ({
      kind: "value",
      value:
        extractText(node)
          .replace(/^风格[:：]\s*/, "")
          .replace(/\s*▾$/, "") || "默认",
    }),
    closes: true,
  },
  {
    key: "research",
    group: "session",
    icon: TRAY_ICONS.research,
    name: "深度研究",
    hint: "下一条消息查资料，写成带来源的报告",
    find: (input) => input.querySelector<TrayTargetElement>(".laolao-research-btn"),
    state: (node) => ({ kind: "switch", on: node.classList.contains("is-on") }),
  },
  {
    key: "sidebyside",
    group: "session",
    icon: TRAY_ICONS.sbs,
    name: "并排答",
    hint: (ctx) =>
      ctx.root.getAttribute("data-laolao-mode") === "metre"
        ? "下一拍两个模型对着写"
        : "下一句用两个模型同时答",
    find: (input) => {
      const scope = input.ownerDocument.defaultView as
        | (Window & { Pinkie?: { sideBySide?: { supported?: () => boolean } } })
        | null;
      return scope?.Pinkie?.sideBySide?.supported?.() === false
        ? null
        : input.querySelector<TrayTargetElement>(".pinkie-sbs-toggle");
    },
    state: (node) => ({ kind: "switch", on: node.getAttribute("aria-pressed") === "true" }),
  },
  {
    key: "webgpt",
    group: "session",
    icon: TRAY_ICONS.webgpt,
    name: "网页 GPT 协作",
    hint: "借你登录的网页 GPT 一起做",
    find: (input) => input.querySelector<TrayTargetElement>(".laolao-web-gpt-collab"),
    state: (node) => ({ kind: "switch", on: node.classList.contains("is-active") }),
    more: {
      label: "管理",
      title: "管理网页 GPT 协作",
      run: (node) =>
        node.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })),
    },
  },
  {
    key: "split",
    group: "window",
    icon: TRAY_ICONS.split,
    name: "拆分视图",
    hint: "两个会话并排放",
    find: (input) => input.querySelector<TrayTargetElement>(".chat-open-split-view"),
    state: (node) => ({ kind: "switch", on: node.getAttribute("aria-pressed") === "true" }),
    closes: true,
  },
];

export const TRAY_GROUP_TITLES: Record<"attach" | TrayRowGroup, string> = {
  attach: "添加",
  session: "这个会话",
  window: "窗口",
};

export const ATTACH_LABELS: Record<string, string> = {
  "take photo": "拍照",
  photo: "图片",
  file: "文件",
};

export const findComposerInput = (node: Element | null | undefined): Element | null =>
  node?.closest?.(".agent-chat__input") ?? null;

export const collectAttachOptions = (input: Element | null): HTMLElement[] =>
  input
    ? [
        ...input.querySelectorAll<HTMLElement>(
          ".agent-chat__attach-menu-popover .agent-chat__attach-menu-option",
        ),
      ]
    : [];

export const collectAvailableRows = (input: Element): TrayRowEntry[] =>
  TRAY_ROWS.map((row) => ({ row, node: row.find(input) })).filter(
    (entry): entry is TrayRowEntry => entry.node != null,
  );

export const rowsFor = (input: Element): Array<{ key: string } & TrayRowState> =>
  collectAvailableRows(input).map((entry) =>
    Object.assign({ key: entry.row.key }, entry.row.state(entry.node)),
  );

export const computeSignature = (
  attachOptionTexts: string[],
  rowSnapshots: Array<{ key: string; state: TrayRowState; disabled: boolean }>,
): string =>
  JSON.stringify([
    attachOptionTexts,
    rowSnapshots.map((entry) => [entry.key, entry.state, entry.disabled]),
  ]);

export interface TrayViewportMetrics {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const readViewportMetrics = (win: Window): TrayViewportMetrics => {
  const view = win.visualViewport;
  return {
    left: view?.offsetLeft ?? 0,
    top: view?.offsetTop ?? 0,
    width: view?.width ?? win.innerWidth,
    height: view?.height ?? win.innerHeight,
  };
};

export const computeMenuLeft = (
  rect: DOMRect,
  viewport: TrayViewportMetrics,
  menuWidth: number,
  margin = 8,
): number =>
  Math.round(
    Math.max(
      viewport.left + margin,
      Math.min(rect.left, viewport.left + viewport.width - menuWidth - margin),
    ),
  );

export interface TrayMenuVerticalDecision {
  side: "up" | "down";
  maxHeight: number;
  fits: boolean;
  desired: number;
  available: number;
}

export const computeMenuVertical = (
  rect: DOMRect,
  viewport: TrayViewportMetrics,
  desiredHeight: number,
  margin = 8,
  gap = 8,
): TrayMenuVerticalDecision => {
  const above = Math.max(0, rect.top - viewport.top - gap - margin);
  const below = Math.max(0, viewport.top + viewport.height - rect.bottom - gap - margin);
  const down = desiredHeight > above && below > above;
  const available = Math.max(0, down ? below : above);
  const fits = desiredHeight <= viewport.height - margin * 2;
  return {
    side: down ? "down" : "up",
    maxHeight: Math.floor(fits ? desiredHeight : available),
    fits,
    desired: desiredHeight,
    available,
  };
};

export const computeMenuTop = (
  rect: DOMRect,
  viewport: TrayViewportMetrics,
  decision: TrayMenuVerticalDecision,
  measuredHeight: number,
  margin = 8,
  gap = 8,
): number => {
  const height = Math.min(measuredHeight, decision.fits ? decision.desired : decision.available);
  const y = decision.side === "down" ? rect.bottom + gap : rect.top - gap - height;
  return Math.round(
    Math.max(viewport.top + margin, Math.min(y, viewport.top + viewport.height - height - margin)),
  );
};

export interface TrayRowButtonSpec {
  icon: string | Node;
  name: string;
  hint?: string;
  state?: TrayRowState | null;
  more?: { label: string; title: string; onClick: (event: MouseEvent) => void };
  disabled?: boolean;
}

export const createRowButton = (
  doc: Document,
  spec: TrayRowButtonSpec,
  onClick: (event: MouseEvent) => void,
): HTMLDivElement => {
  const row = doc.createElement("div");
  row.className = "pinkie-tray__row";
  const main = doc.createElement("button");
  main.type = "button";
  main.className = "pinkie-tray__item";
  main.disabled = Boolean(spec.disabled);
  main.setAttribute("role", spec.state?.kind === "switch" ? "menuitemcheckbox" : "menuitem");
  if (spec.state?.kind === "switch") {
    main.setAttribute("aria-checked", String(spec.state.on));
  }
  const glyph = doc.createElement("span");
  glyph.className = "pinkie-tray__icon";
  if (typeof spec.icon === "string") {
    glyph.innerHTML = spec.icon;
  } else {
    glyph.append(spec.icon);
  }
  const body = doc.createElement("span");
  body.className = "pinkie-tray__body";
  const title = doc.createElement("span");
  title.className = "pinkie-tray__name";
  title.textContent = spec.name;
  body.append(title);
  if (spec.hint) {
    const sub = doc.createElement("span");
    sub.className = "pinkie-tray__hint";
    sub.textContent = spec.hint;
    body.append(sub);
  }
  main.append(glyph, body);
  if (spec.state?.kind === "switch") {
    const knob = doc.createElement("span");
    knob.className = "pinkie-tray__switch";
    knob.setAttribute("aria-hidden", "true");
    main.append(knob);
  }
  if (spec.state?.kind === "value") {
    const value = doc.createElement("span");
    value.className = "pinkie-tray__value";
    value.textContent = `${spec.state.value} ›`;
    main.append(value);
  }
  main.addEventListener("click", onClick);
  row.append(main);
  if (spec.more) {
    const extra = doc.createElement("button");
    extra.type = "button";
    extra.className = "pinkie-tray__more";
    extra.textContent = spec.more.label;
    extra.title = spec.more.title;
    extra.setAttribute("aria-label", spec.more.title);
    extra.addEventListener("click", spec.more.onClick);
    row.append(extra);
  }
  return row;
};

export const buildTrayGroup = (
  doc: Document,
  name: keyof typeof TRAY_GROUP_TITLES,
  children: HTMLElement[],
): HTMLDivElement | null => {
  if (!children.length) {
    return null;
  }
  const section = doc.createElement("div");
  section.className = "pinkie-tray__group";
  section.setAttribute("role", "group");
  section.setAttribute("aria-label", TRAY_GROUP_TITLES[name]);
  const title = doc.createElement("div");
  title.className = "pinkie-tray__title";
  title.textContent = TRAY_GROUP_TITLES[name];
  if (name === "attach") {
    const tiles = doc.createElement("div");
    tiles.className = "pinkie-tray__tiles";
    tiles.append(...children);
    section.append(title, tiles);
  } else {
    section.append(title, ...children);
  }
  return section;
};

export const buildAttachRow = (
  doc: Document,
  option: HTMLElement,
  index: number,
  onSelect: () => void,
): HTMLDivElement => {
  const icon = option.querySelector("svg")?.cloneNode(true) as SVGElement | undefined;
  icon?.setAttribute("aria-hidden", "true");
  const label =
    ATTACH_LABELS[extractText(option).toLowerCase()] || extractText(option) || "添加文件";
  const row = createRowButton(doc, { icon: icon ?? TRAY_ICONS.file, name: label }, onSelect);
  row.dataset.key = `attach-${index}`;
  return row;
};

/** 「添加」组末尾的「截图」那一格的 data-key（原注入 laolao-composer-shot.js 用的同一个）。 */
export const SCREENSHOT_ROW_KEY = "attach-shot";

/** 这个输入框对应的原生「照片」文件框：截下来的那张图交给它，和用户自己选图走同一条路。 */
export const findPhotoInput = (input: Element | null | undefined): HTMLInputElement | null =>
  input
    ?.closest(".agent-chat__composer-shell")
    ?.querySelector<HTMLInputElement>(".agent-chat__photo-input") ?? null;

/** 「截图」一格：图标套上工具箱自己的线宽类名（pinkie-ic / pk-a），名字只有「截图」，不加说明。 */
export const buildScreenshotRow = (doc: Document, onSelect: () => void): HTMLDivElement => {
  const icon = createScreenshotIcon();
  icon.setAttribute("class", "pinkie-ic");
  icon.querySelector("rect")?.setAttribute("class", "pk-a");
  const row = createRowButton(doc, { icon, name: "截图" }, onSelect);
  row.dataset.key = SCREENSHOT_ROW_KEY;
  return row;
};

export const buildRowItem = (
  doc: Document,
  entry: { row: TrayRowDef; node: TrayTargetElement; state: TrayRowState },
  ctx: TrayRowContext,
  onActivate: (event: MouseEvent) => void,
  onMore: ((event: MouseEvent) => void) | undefined,
): HTMLDivElement => {
  const disabled = entry.node.disabled === true;
  // 停用时不显示开关或"默认 ›"：那是没读到时的占位，不是这个会话真的设置。
  const why = disabled
    ? entry.node.dataset.pinkieTooltip || entry.node.getAttribute("aria-label") || ""
    : "";
  const item = createRowButton(
    doc,
    {
      icon: entry.row.icon,
      name: entry.row.name,
      hint: why || resolveHint(entry.row, ctx),
      state: why ? null : entry.state,
      disabled,
      more:
        entry.row.more && onMore
          ? { label: entry.row.more.label, title: entry.row.more.title, onClick: onMore }
          : undefined,
    },
    onActivate,
  );
  item.dataset.key = entry.row.key;
  return item;
};

export interface TrayAdapters {
  document?: Document;
  window?: Window;
  /** 轮询钩子（替代观察 DOM 变化），由调用方接入自己现成的轮询工具；返回值可选的停止函数。 */
  pollDom?: (callback: () => void, intervalMs: number) => (() => void) | void;
  /** 控制器建好后要不要立刻挂上礼物盒按钮（DOM 就位时同步挂，还没就位时等 DOMContentLoaded）。默认 true。 */
  autoMount?: boolean;
  /** 「截图」失败时给用户的一句话。默认走全部注入功能共用的 `laolao:toast` 通知出口。 */
  notice?: (message: string) => void;
  /** 是不是 Mac（只有 Mac 才有「系统设置 → 隐私与安全性 → 屏幕录制」可指）。默认看 navigator.platform。 */
  isMac?: () => boolean;
}

export interface TrayController {
  mount: () => void;
  close: (restoreFocus?: boolean) => void;
  rows: (input: Element) => Array<{ key: string } & TrayRowState>;
  forwards: (node: HTMLElement) => boolean;
  dispose: () => void;
}

export const createComposerTrayController = (adapters: TrayAdapters = {}): TrayController => {
  const doc = adapters.document ?? document;
  const win = adapters.window ?? window;
  const root = doc.documentElement;
  const ctx: TrayRowContext = { root };
  const notice =
    adapters.notice ??
    ((message: string) => {
      win.dispatchEvent(new CustomEvent("laolao:toast", { detail: { message } }));
    });
  const isMac = adapters.isMac ?? (() => /^Mac/i.test(win.navigator?.platform || ""));
  let disposed = false;
  const screenshotHost = (input: Element): ScreenshotHost => {
    const pane = input.closest<Element & { state?: { sessionKey?: string } }>("openclaw-chat-pane");
    const key = pane?.state?.sessionKey;
    return {
      getAttachTarget: () => findPhotoInput(input),
      ownsDraft: () =>
        !disposed &&
        input.isConnected &&
        input.closest("openclaw-chat-pane") === pane &&
        (!pane || pane.state?.sessionKey === key),
      notice,
      isMac,
    };
  };

  let menu: HTMLDivElement | null = null;
  let anchor: HTMLButtonElement | null = null;
  let timer = 0;
  let signature = "";
  let forwarded: HTMLElement | null = null;
  let domReadyHandler: (() => void) | null = null;

  function close(restoreFocus = false): void {
    if (!menu) {
      return;
    }
    win.clearInterval(timer);
    timer = 0;
    menu.remove();
    menu = null;
    signature = "";
    anchor?.setAttribute("aria-expanded", "false");
    if (restoreFocus) {
      anchor?.focus?.({ preventScroll: true });
    }
    anchor = null;
  }

  function place(): void {
    if (!menu || !anchor) {
      return;
    }
    if (!anchor.isConnected) {
      close();
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const viewport = readViewportMetrics(win);
    const margin = 8;
    menu.style.top = `${viewport.top + margin}px`;
    menu.style.bottom = "auto";
    const width = menu.offsetWidth;
    const desired = menu.offsetHeight;
    menu.style.left = `${computeMenuLeft(rect, viewport, width, margin)}px`;
    const decision = computeMenuVertical(rect, viewport, desired, margin);
    menu.dataset.side = decision.side;
    menu.style.maxHeight = `${decision.maxHeight}px`;
    // 再量一次高度：上面的 max-height 可能已经把盒子压矮了。
    menu.style.top = `${computeMenuTop(rect, viewport, decision, menu.offsetHeight, margin)}px`;
  }

  function render(): void {
    if (!menu || !anchor) {
      return;
    }
    const input = findComposerInput(anchor);
    if (!input) {
      close();
      return;
    }
    const options = collectAttachOptions(input);
    const entries = collectAvailableRows(input).map((entry) => ({
      row: entry.row,
      node: entry.node,
      state: entry.row.state(entry.node),
    }));
    // 「截图」接在「添加」那一排末尾：没有「添加」组、环境没有 getDisplayMedia、或者照片框停用
    //（还不能发消息）时不出这一格。
    const shotHost = screenshotHost(input);
    const withShot = options.length > 0 && canCaptureScreenshot(shotHost);
    // 只在内容真的变了时重画，开着菜单的这段时间里焦点和悬停不会被打断。
    const nextSignature = computeSignature(
      [...options.map(extractText), ...(withShot ? [SCREENSHOT_ROW_KEY] : [])],
      entries.map((entry) => ({
        key: entry.row.key,
        state: entry.state,
        disabled: entry.node.disabled === true,
      })),
    );
    if (nextSignature === signature) {
      return;
    }
    const activeRow = menu.contains(doc.activeElement)
      ? (doc.activeElement as HTMLElement | null)?.closest<HTMLElement>(".pinkie-tray__row")
      : null;
    const focusedKey = activeRow?.dataset.key;
    signature = nextSignature;

    const parts: HTMLElement[] = [];
    const attachRows = options.map((option, index) =>
      buildAttachRow(doc, option, index, () => {
        close();
        option.click();
      }),
    );
    if (withShot) {
      // 先关菜单，再弹浏览器自己的「选择要共享的屏幕或窗口」。
      attachRows.push(
        buildScreenshotRow(doc, () => {
          const captureHost = screenshotHost(input);
          close();
          void runScreenshot(captureHost);
        }),
      );
    }
    const attachGroup = buildTrayGroup(doc, "attach", attachRows);
    if (attachGroup) {
      parts.push(attachGroup);
    }
    for (const groupName of ["session", "window"] as const) {
      const groupRows = entries
        .filter((entry) => entry.row.group === groupName)
        .map((entry) =>
          buildRowItem(
            doc,
            entry,
            ctx,
            (event) => {
              if (entry.row.closes) {
                close();
                entry.node.click();
                return;
              }
              // Keep the live row focused across the async consumer's repaint,
              // and expose the same scoped forwarding contract as the legacy tray.
              (event.currentTarget as HTMLElement).focus({ preventScroll: true });
              const previous = forwarded;
              forwarded = entry.node;
              try {
                entry.node.click();
              } finally {
                forwarded = previous;
              }
            },
            entry.row.more
              ? () => {
                  close();
                  entry.row.more?.run(entry.node);
                }
              : undefined,
          ),
        );
      const group = buildTrayGroup(doc, groupName, groupRows);
      if (group) {
        parts.push(group);
      }
    }
    menu.replaceChildren(...parts);
    if (focusedKey) {
      menu
        .querySelector<HTMLElement>(
          `.pinkie-tray__row[data-key="${focusedKey}"] .pinkie-tray__item`,
        )
        ?.focus?.({ preventScroll: true });
    }
    place();
  }

  function open(button: HTMLButtonElement, viaKeyboard: boolean): void {
    close();
    anchor = button;
    menu = doc.createElement("div");
    menu.className = "pinkie-tray";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "工具箱");
    doc.body.append(menu);
    button.setAttribute("aria-expanded", "true");
    render();
    if (!menu.querySelector(".pinkie-tray__item")) {
      close();
      return;
    }
    // 开关的状态是各自的脚本异步改的（要等后端回话），菜单开着时跟着看。
    timer = win.setInterval(render, 250);
    if (viaKeyboard) {
      menu
        .querySelector<HTMLElement>(".pinkie-tray__item:not(:disabled)")
        ?.focus?.({ preventScroll: true });
    }
  }

  function trayButton(): HTMLButtonElement {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "pinkie-tray-btn";
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", "工具箱：附件、联网、回答风格、深度研究等");
    button.dataset.pinkieTooltip = "工具箱";
    button.innerHTML = `${TRAY_ICONS.tray}<span>工具</span>`;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (menu && anchor === button) {
        close();
      } else {
        open(button, event.detail === 0);
      }
    });
    return button;
  }

  function mount(): void {
    let mounted = false;
    for (const actions of doc.querySelectorAll<HTMLElement>(
      ".agent-chat__input .agent-chat__composer-actions",
    )) {
      if (!actions.querySelector(":scope > .pinkie-tray-btn")) {
        actions.prepend(trayButton());
      }
      mounted = true;
    }
    // 标在根节点上：样式据此收起通用按钮。没有输入框的页面不标。
    // 根节点属性一改整页都要重算样式，没变就不动。
    const current = root.getAttribute("data-pinkie-tray");
    if (mounted && current !== "1") {
      root.setAttribute("data-pinkie-tray", "1");
    } else if (!mounted && current !== null) {
      root.removeAttribute("data-pinkie-tray");
    }
    if (menu && !anchor?.isConnected) {
      close();
    }
  }

  const onOutsideInteraction = (event: Event): void => {
    if (!menu || menu.contains(event.target as Node) || anchor?.contains(event.target as Node)) {
      return;
    }
    close();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!menu || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      // The menu lives at the end of body. Restore the trigger at either
      // boundary so the browser continues its original sequential tab order.
      const buttons = [...menu.querySelectorAll<HTMLButtonElement>("button:enabled")];
      if (event.target === buttons.at(event.shiftKey ? 0 : -1)) {
        close(true);
      }
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }
    const items = [...menu.querySelectorAll<HTMLElement>(".pinkie-tray__item:not(:disabled)")];
    if (!items.length) {
      return;
    }
    event.preventDefault();
    const activeItem = doc.activeElement
      ?.closest(".pinkie-tray__row")
      ?.querySelector<HTMLElement>(".pinkie-tray__item");
    const index = activeItem ? items.indexOf(activeItem) : -1;
    const down = event.key === "ArrowDown";
    const next =
      index < 0
        ? down
          ? 0
          : items.length - 1
        : (index + (down ? 1 : -1) + items.length) % items.length;
    items[next]?.focus?.({ preventScroll: true });
  };
  const onViewportChange = (): void => place();
  const onDocScroll = (event: Event): void => {
    if (menu?.contains(event.target as Node)) {
      return;
    }
    place();
  };
  const onModeChange = (): void => {
    close();
    mount();
  };
  const onSessionSelected = (): void => close();
  const onComposerChips = (): void => mount();

  doc.addEventListener("pointerdown", onOutsideInteraction, true);
  doc.addEventListener("focusin", onOutsideInteraction, true);
  doc.addEventListener("keydown", onKeyDown, true);
  win.addEventListener("resize", onViewportChange);
  win.visualViewport?.addEventListener("resize", onViewportChange, { passive: true });
  win.visualViewport?.addEventListener("scroll", onViewportChange, { passive: true });
  doc.addEventListener("scroll", onDocScroll, { capture: true, passive: true });
  win.addEventListener("laolao:modechange", onModeChange);
  win.addEventListener("pinkie:session-selected", onSessionSelected);
  win.addEventListener("pinkie:composer-chips", onComposerChips);
  const stopPoll = adapters.pollDom?.(mount, 1000) ?? undefined;

  if (adapters.autoMount ?? true) {
    if (doc.readyState === "loading") {
      domReadyHandler = mount;
      doc.addEventListener("DOMContentLoaded", domReadyHandler, { once: true });
    } else {
      mount();
    }
  }

  function dispose(): void {
    disposed = true;
    close();
    doc.removeEventListener("pointerdown", onOutsideInteraction, true);
    doc.removeEventListener("focusin", onOutsideInteraction, true);
    doc.removeEventListener("keydown", onKeyDown, true);
    win.removeEventListener("resize", onViewportChange);
    win.visualViewport?.removeEventListener("resize", onViewportChange);
    win.visualViewport?.removeEventListener("scroll", onViewportChange);
    doc.removeEventListener("scroll", onDocScroll, true);
    win.removeEventListener("laolao:modechange", onModeChange);
    win.removeEventListener("pinkie:session-selected", onSessionSelected);
    win.removeEventListener("pinkie:composer-chips", onComposerChips);
    stopPoll?.();
    if (domReadyHandler) {
      doc.removeEventListener("DOMContentLoaded", domReadyHandler);
      domReadyHandler = null;
    }
  }

  return { mount, close, rows: rowsFor, forwards: (node) => forwarded === node, dispose };
};
