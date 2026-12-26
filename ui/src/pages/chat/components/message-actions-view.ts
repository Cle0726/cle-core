import { html, nothing, svg } from "lit";
import type { ModelCatalogEntry } from "../../../api/types.ts";
import { copyToClipboard } from "../../../lib/clipboard.ts";
import { createObserver } from "../../../lib/dom-watch/dom-watch.ts";
import { groupedPresentationModels } from "../../../lib/model-picker/catalog-order.ts";
import { markdownToPlainText } from "../message-actions-helpers.ts";
import type { MessageActionsRuntime } from "../message-actions-runtime.ts";
import { qualified, toModelLikes } from "../model-catalog-presentation.ts";
import { hasNativeSideBySideComparison } from "../side-by-side-controller.ts";

let menu: { box: HTMLElement; anchor: HTMLElement; dispose: () => void } | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(text: string) {
  let node = document.querySelector<HTMLElement>(".pinkie-msg-toast");
  if (!node) {
    node = document.createElement("div");
    node.className = "pinkie-msg-toast";
    node.setAttribute("role", "status");
    document.body.append(node);
  }
  node.textContent = text;
  node.dataset.show = "1";
  clearTimeout(toastTimer);
  const target = node;
  toastTimer = setTimeout(() => {
    delete target.dataset.show;
  }, 2600);
}

function closeMenu(restoreFocus = false) {
  const current = menu;
  if (!current) {
    return;
  }
  menu = null;
  current.dispose();
  current.box.remove();
  if (restoreFocus && current.anchor.isConnected) {
    current.anchor.focus({ preventScroll: true });
  }
}
function positionMenu(anchor: HTMLElement, box: HTMLElement) {
  closeMenu();
  const doc = anchor.ownerDocument;
  doc.body.append(box);
  const rect = anchor.getBoundingClientRect();
  const size = box.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - size.width - 8))}px`;
  box.style.top = `${rect.bottom + 4 + size.height <= innerHeight - 8 ? rect.bottom + 4 : Math.max(8, rect.top - size.height - 4)}px`;
  // Legacy capture behavior, scoped to the lifetime of this exact popup.
  // Outside pointerdown must keep its normal target action/focus; only Escape
  // is consumed, and its keyboard focus returns to the connected trigger.
  const onOutside = (event: PointerEvent) => {
    if (menu?.box === box && !event.composedPath().includes(box)) {
      closeMenu();
    }
  };
  const onEscape = (event: KeyboardEvent) => {
    if (menu?.box === box && event.key === "Escape") {
      event.stopPropagation();
      closeMenu(true);
    }
  };
  const anchorWasConnected = anchor.isConnected;
  const observer = createObserver(
    () => {
      if (menu?.box === box && (!box.isConnected || (anchorWasConnected && !anchor.isConnected))) {
        closeMenu();
      }
    },
    { doc },
  );
  menu = {
    box,
    anchor,
    dispose: () => {
      observer.disconnect();
      doc.removeEventListener("pointerdown", onOutside, true);
      doc.removeEventListener("keydown", onEscape, true);
    },
  };
  observer.watch(doc.body, { childList: true });
  doc.addEventListener("pointerdown", onOutside, true);
  doc.addEventListener("keydown", onEscape, true);
  box.querySelector<HTMLElement>("button, textarea")?.focus();
}

function openMenu(
  anchor: HTMLElement,
  items: Array<{ label: string; detail?: string; run: () => void }>,
  heading?: string,
) {
  const box = document.createElement("div");
  box.className = "pinkie-msg-menu";
  box.setAttribute("role", "menu");
  if (heading) {
    const title = document.createElement("div");
    title.className = "pinkie-msg-menu__heading";
    title.textContent = heading;
    box.append(title);
  }
  for (const item of items) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "pinkie-msg-menu__item";
    row.setAttribute("role", "menuitem");
    row.textContent = item.label;
    if (item.detail) {
      const detail = document.createElement("span");
      detail.className = "pinkie-msg-menu__detail";
      detail.textContent = item.detail;
      row.append(detail);
    }
    row.addEventListener("click", () => {
      if (menu?.box !== box) {
        return;
      }
      closeMenu();
      item.run();
    });
    box.append(row);
  }
  positionMenu(anchor, box);
}

function feedback(anchor: HTMLElement, save: (note: string) => void) {
  const box = document.createElement("div");
  box.className = "pinkie-msg-menu pinkie-msg-feedback";
  const area = document.createElement("textarea");
  area.className = "pinkie-msg-feedback__input";
  area.placeholder = "哪里不好？（可不填）";
  area.maxLength = 2000;
  area.rows = 3;
  const row = document.createElement("div");
  row.className = "pinkie-msg-edit__row";
  for (const [label, cls, value] of [
    ["不填了", "pinkie-msg-edit__cancel", false],
    ["提交", "pinkie-msg-edit__send", true],
  ] as const) {
    const noteButton = document.createElement("button");
    noteButton.type = "button";
    noteButton.className = cls;
    noteButton.textContent = label;
    noteButton.addEventListener("click", () => {
      if (menu?.box !== box) {
        return;
      }
      const note = value ? area.value.trim() : "";
      closeMenu();
      save(note);
    });
    row.append(noteButton);
  }
  box.append(area, row);
  positionMenu(anchor, box);
  area.focus();
}

// Fragments inside <svg> must be `svg` templates: an `html` template makes
// HTML-namespace <path> elements that never paint, leaving empty buttons.
const icons = {
  retry: svg`<path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" />`,
  copy: svg`<path d="M9 9h10v10H9z" /><path d="M5 15V5h10" />`,
  caret: svg`<path d="M7 10l5 5 5-5" />`,
  sbs: svg`<rect x="3.5" y="5" width="7" height="14" rx="1.5" /><rect
      x="13.5"
      y="5"
      width="7"
      height="14"
      rx="1.5"
    />`,
  up: svg`<path
    d="M7 11v9H4v-9zM7 11l4-8a2 2 0 0 1 2 2v4h6a2 2 0 0 1 2 2.3l-1.3 7A2 2 0 0 1 17.7 20H7"
  />`,
  down: svg`<path
    d="M7 13V4H4v9zM7 13l4 8a2 2 0 0 0 2-2v-4h6a2 2 0 0 0 2-2.3l-1.3-7A2 2 0 0 0 17.7 4H7"
  />`,
};
function button(
  label: string,
  icon: keyof typeof icons,
  click: (event: MouseEvent) => void,
  opts: { disabled?: boolean; pressed?: boolean; cls?: string; title?: string } = {},
) {
  return html`<button
    type="button"
    class="pinkie-msg-btn ${opts.cls ?? ""}"
    aria-label=${label}
    title=${opts.title ?? label}
    ?disabled=${opts.disabled}
    aria-pressed=${opts.pressed === undefined ? nothing : String(opts.pressed)}
    @click=${(event: MouseEvent) => {
      event.stopPropagation();
      click(event);
    }}
  >
    <span class="pinkie-msg-icon"
      ><svg
        viewBox="0 0 24 24"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        ${icons[icon]}
      </svg></span
    >
  </button>`;
}

/** What the 「并排再答」 key needs from `Pinkie.sideBySide` (legacy injection or native shim). */
export type SideBySideStarter = {
  supported?: () => boolean | undefined;
  /** laolao-side-by-side.js: opens its model picker when no pair is chosen yet. */
  start?: (opts: {
    pane?: Element | null;
    key?: string;
    entryId: string;
    anchor?: Element | null;
  }) => unknown;
  /** Native side-by-side-controller bridge. */
  startComparison?: (opts: {
    key?: string;
    entryId: string;
  }) => Promise<{ ok: boolean; message?: string }>;
};

function currentSideBySide(): SideBySideStarter | null {
  const value = (globalThis as { Pinkie?: { sideBySide?: unknown } }).Pinkie?.sideBySide;
  return value && typeof value === "object" ? (value as SideBySideStarter) : null;
}

/** Both entry points are optional; a bridge with neither would render a dead key. */
function canStartSideBySide(sideBySide: SideBySideStarter | null | undefined): boolean {
  return (
    typeof sideBySide?.start === "function" || typeof sideBySide?.startComparison === "function"
  );
}

function startSideBySide(
  sideBySide: SideBySideStarter,
  key: string | undefined,
  entryId: string,
  from: HTMLElement,
) {
  const fail = (reason: unknown) =>
    toast(reason instanceof Error ? reason.message : "没改成，请稍后再试");
  try {
    if (typeof sideBySide.start === "function") {
      void Promise.resolve(
        sideBySide.start({
          pane: from.closest("openclaw-chat-pane"),
          key,
          entryId,
          anchor: from.closest(".chat-group"),
        }),
      ).catch(fail);
      return;
    }
    if (typeof sideBySide.startComparison !== "function") {
      return;
    }
    void Promise.resolve(sideBySide.startComparison({ key, entryId }))
      .then((result) => {
        if (result && !result.ok && result.message) {
          toast(result.message);
        }
      })
      .catch(fail);
  } catch (reason) {
    fail(reason);
  }
}

export function renderNativeAssistantActions(options: {
  runtime: MessageActionsRuntime;
  userId: string;
  ownId: string;
  markdown: string;
  busy: boolean;
  editable: boolean;
  models: ModelCatalogEntry[];
  sessionKey?: string;
  /** Defaults to the live `Pinkie.sideBySide`. */
  sideBySide?: SideBySideStarter | null;
}) {
  const { runtime, userId, ownId, markdown, busy, editable, models, sessionKey } = options;
  const sideBySide = options.sideBySide === undefined ? currentSideBySide() : options.sideBySide;
  const showSideBySide = sideBySide?.supported?.() !== false && canStartSideBySide(sideBySide);
  // A comparison is still a live turn after normal chat streaming stopped.
  // Match the legacy action bar: mutators wait, copying and ratings do not.
  const disabled =
    busy || (sessionKey && hasNativeSideBySideComparison(sessionKey))
      ? { disabled: true, title: "这轮跑完再改" }
      : {};
  const current = runtime.rating(ownId);
  const error = (reason: unknown) =>
    toast(reason instanceof Error ? reason.message : "没改成，请稍后再试");
  const regenerate = (model?: string) =>
    void runtime
      .act("pinkie.chat.regenerate", { entryId: userId, ...(model ? { model } : {}) })
      .catch(error);
  const rate = (value: "up" | "down" | null, note = "") =>
    void runtime
      .rate(ownId, value, note)
      .then(() => {
        if (value) {
          toast(value === "up" ? "收到，谢谢" : "记下了，谢谢");
        }
      })
      .catch(error);
  const copy = (text: string) =>
    void copyToClipboard(text).then((ok) => toast(ok ? "已复制" : "没复制成功"));
  return html`<div class="pinkie-msg-row pinkie-msg-row--assistant">
    ${editable && userId
      ? html`<span class="pinkie-msg-split"
          >${button("重新回答", "retry", () => regenerate(), disabled)}${button(
            "换个模型重新回答",
            "caret",
            (event) => {
              // The legacy retry menu used the picker's presented catalog,
              // not the provider order from chat.metadata.
              const presented = groupedPresentationModels(toModelLikes(models));
              if (!presented.length) {
                toast("模型目录暂时不可用");
                return;
              }
              const anchor = event.currentTarget as HTMLElement;
              openMenu(
                anchor,
                presented.slice(0, 40).map((model) => ({
                  label: model.name || model.id,
                  detail: model.provider,
                  run: () => regenerate(qualified(model)),
                })),
                "用哪个模型重新回答（只这一次）",
              );
            },
            { ...disabled, cls: "pinkie-msg-btn--caret" },
          )}</span
        >`
      : nothing}
    ${editable && userId && showSideBySide && sideBySide
      ? button(
          "并排再答",
          "sbs",
          (event) =>
            startSideBySide(sideBySide, sessionKey, userId, event.currentTarget as HTMLElement),
          { ...disabled, cls: "pinkie-msg-btn--sbs" },
        )
      : nothing}
    <span class="pinkie-msg-split"
      >${button("复制", "copy", () => copy(markdownToPlainText(markdown)))}${button(
        "复制方式",
        "caret",
        (event) =>
          openMenu(event.currentTarget as HTMLElement, [
            { label: "复制", run: () => copy(markdownToPlainText(markdown)) },
            { label: "复制为 Markdown", run: () => copy(markdown) },
          ]),
        { cls: "pinkie-msg-btn--caret" },
      )}</span
    >
    ${button("有帮助", "up", () => rate(current === "up" ? null : "up"), {
      cls: "pinkie-msg-thumb",
      pressed: current === "up",
    })}
    ${button(
      "不太好",
      "down",
      (event) =>
        current === "down"
          ? rate(null)
          : feedback(event.currentTarget as HTMLElement, (note) => rate("down", note)),
      { cls: "pinkie-msg-thumb", pressed: current === "down" },
    )}
  </div>`;
}
