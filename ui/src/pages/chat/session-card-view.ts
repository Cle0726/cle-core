// K6-26. Keep markup and class names in sync with laolao-session-cards.css.
import {
  cardActions,
  manageSummary,
  plainMarkdown as plainMd,
  proposalState,
  type SessionCard,
} from "./session-cards.ts";

export type Card = Omit<SessionCard, "state"> & {
  id: string;
  state: SessionCard["state"] | "done" | "failed" | "adopted" | "rejected";
  target?: string;
  error?: string;
  metreRoleId?: string;
  summary?: string;
  overridesOfficial?: boolean;
  childKey?: string;
  modeName?: string;
  roleSuggestion?: string;
  consult?: boolean;
  roleName?: string;
  failed?: boolean;
  text?: string;
  prompt?: string;
};
// The pure helper predates terminal manage and role states. Only pending cards have actions.
export function actionsFor(card: Card) {
  return card.state === "pending" ? cardActions({ ...card, state: "pending" }, Date.now()) : [];
}
export function effectiveState(card: Card): string {
  return card.state === "pending" ? proposalState({ ...card, state: "pending" }) : card.state;
}
interface View {
  expanded: Set<string>;
  fullPrompts: Map<string, string>;
  loadingFull: Set<string>;
  errors: Map<string, string>;
  busy: Set<string>;
  childStates: Record<string, string>;
  link: (key: string, label: string, className?: string) => HTMLAnchorElement;
  paint: () => void;
  showFullPrompt: (card: Card) => void;
  act: (card: Card, action: string) => void;
}
const stateLabels: Record<string, string> = {
  expired: "已过期",
  dismissed: "已跳过",
  here: "已在这里继续",
  started: "已开启",
};
export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
};

// 子会话的汇报是 Markdown：收起时只露干净的文字（不露 ## ** `），展开时按段落 / 标题 / 列表排好。
// 全用 textContent 拼，不走 innerHTML。
const inlineMd = (text: string) =>
  String(text)
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1");
function inlineNodes(parent: HTMLElement, text: string) {
  const re = /\*\*([^*\n]+)\*\*|`([^`\n]+)`/g;
  let last = 0,
    m;
  while ((m = re.exec(text))) {
    if (m.index > last) {
      parent.append(inlineMd(text.slice(last, m.index)));
    }
    parent.append(m[1] != null ? el("strong", "", m[1]) : el("code", "", m[2]));
    last = re.lastIndex;
  }
  if (last < text.length) {
    parent.append(inlineMd(text.slice(last)));
  }
}
function mdBody(className: string, text = "") {
  const box = el("div", className + " pinkie-session-card__body--md");
  let list: HTMLElement | null = null,
    fence: HTMLElement | null = null;
  for (const raw of String(text || "").split("\n")) {
    if (/^\s*(?:```|~~~)/.test(raw)) {
      if (fence) {
        box.append(fence);
        fence = null;
      } else {
        list = null;
        fence = el("pre", "");
      }
      continue;
    }
    if (fence) {
      fence.textContent += (fence.textContent ? "\n" : "") + raw;
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(raw);
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(raw);
    if (item) {
      if (!list) {
        list = el(/^\s*\d/.test(raw) ? "ol" : "ul", "");
        box.append(list);
      }
      const li = el("li", "");
      inlineNodes(li, item[1]);
      list.append(li);
      continue;
    }
    list = null;
    if (!raw.trim() || /^\s*\|?\s*:?-{3,}/.test(raw)) {
      continue;
    }
    const node = el(heading ? "h4" : "p", "");
    inlineNodes(node, heading ? heading[2] : raw.replace(/^\s{0,3}>\s?/, ""));
    box.append(node);
  }
  if (fence) {
    box.append(fence);
  }
  return box;
}

const manageLabels: Record<string, string> = {
  done: "已执行",
  failed: "没做成",
  dismissed: "已跳过",
  expired: "已过期",
};
export function cardButton(label: string, action: HTMLButtonElement["onclick"], className = "") {
  const button = el("button", "pinkie-session-card__button " + className, label);
  button.type = "button";
  button.setAttribute("aria-label", label);
  if (action) {
    button.addEventListener("click", action);
  }
  return button;
}

export function renderSessionCard(input: Card, view: View) {
  const {
    expanded,
    fullPrompts,
    loadingFull,
    errors,
    busy,
    link,
    paint,
    showFullPrompt,
    act,
    childStates,
  } = view;
  function renderManageCard(card: Card) {
    const state = effectiveState(card);
    const box = el("section", "pinkie-session-card pinkie-session-card--manage");
    box.dataset.sessionCard = card.id;
    box.dataset.state = state;
    if (state !== "pending") {
      const header = el("div", "pinkie-session-card__compact");
      const icon =
        ({ done: "✓", failed: "!", dismissed: "—", expired: "◷" } as Record<string, string>)[
          state
        ] || "•";
      header.append(
        el(
          "span",
          "pinkie-session-card__compact-toggle",
          `${icon} ${manageLabels[state] || state} · ${manageSummary({ ...card, state: "pending" })}`,
        ),
      );
      box.append(header);
      if (card.error) {
        box.append(el("div", "pinkie-session-card__error", card.error));
      }
      return box;
    }
    box.append(
      el(
        "div",
        "pinkie-session-card__title",
        "碧琪想" + manageSummary({ ...card, state: "pending" }),
      ),
      el("div", "pinkie-session-card__body", "这是别的会话，要你点头才做。"),
    );
    const actions = el("div", "pinkie-session-card__actions");
    actions.append(link(card.target || "", "先去看看 ›"));
    for (const [action, label] of actionsFor(card)) {
      const button = cardButton(
        label,
        null,
        action === "run" ? "pinkie-session-card__primary" : "pinkie-session-card__secondary",
      );
      button.disabled = busy.has(card.id);
      button.addEventListener("click", () => act(card, action));
      actions.append(button);
    }
    if (errors.has(card.id)) {
      actions.append(el("span", "pinkie-session-card__error", errors.get(card.id)));
    }
    box.append(actions);
    return box;
  }

  function appendDecisionActions(actions: HTMLElement, card: Card) {
    for (const [action, label] of actionsFor(card)) {
      const primary = action === "start" || action === "adopt";
      const button = cardButton(
        label,
        null,
        primary ? "pinkie-session-card__primary" : "pinkie-session-card__secondary",
      );
      button.disabled = busy.has(card.id);
      button.addEventListener("click", () => act(card, action));
      actions.append(button);
    }
    if (errors.has(card.id)) {
      actions.append(el("span", "pinkie-session-card__error", errors.get(card.id)));
    }
  }

  function renderMetreRoleDraft(card: Card) {
    const box = el("section", "pinkie-session-card");
    box.dataset.sessionCard = card.id;
    box.dataset.state = card.state;
    const title = `${card.title}（${card.metreRoleId}）`;
    if (card.state !== "pending") {
      box.append(
        el(
          "div",
          "pinkie-session-card__compact",
          (card.state === "adopted" ? "已采用 · " : "已丢弃 · ") + title,
        ),
      );
      return box;
    }
    box.append(
      el("div", "pinkie-session-card__title", "角色草稿 · " + title),
      el(
        "div",
        "pinkie-session-card__body",
        `${card.summary}。尚未生效，采用后才可派活。${card.overridesOfficial ? "采用后将优先用这张卡，而不是同 ID 的官方卡。" : ""}`,
      ),
    );
    const open = expanded.has(card.id);
    const preview = cardButton(
      loadingFull.has(card.id) ? "正在读取草稿…" : open ? "收起草稿 ⌃" : "看完整草稿 ⌄",
      () => void showFullPrompt(card),
      "pinkie-session-card__text-button",
    );
    preview.disabled = loadingFull.has(card.id);
    preview.setAttribute("aria-expanded", String(open));
    box.append(preview);
    if (open) {
      box.append(el("pre", "pinkie-session-card__body", fullPrompts.get(card.id) || ""));
    }
    const actions = el("div", "pinkie-session-card__actions");
    appendDecisionActions(actions, card);
    box.append(actions);
    return box;
  }

  function renderCard(card: Card) {
    if (card.kind === "manage") {
      return renderManageCard(card);
    }
    if (card.kind === "metre-role-draft") {
      return renderMetreRoleDraft(card);
    }
    const proposal = card.kind === "proposal";
    const state = proposal ? effectiveState(card) : "report";
    const box = el("section", "pinkie-session-card");
    box.dataset.sessionCard = card.id;
    box.dataset.state = state;
    if (proposal && state !== "pending") {
      const header = el("div", "pinkie-session-card__compact");
      const icon =
        ({ started: "✓", dismissed: "—", here: "↩", expired: "◷" } as Record<string, string>)[
          state
        ] || "•";
      const childState =
        state === "started" && card.childKey
          ? " · " + (childStates[card.childKey] || "已完成")
          : "";
      const toggle = cardButton(
        `${icon} ${stateLabels[state] || state} · ${card.title}${childState}`,
        () => {
          if (expanded.has(card.id)) {
            expanded.delete(card.id);
            paint();
          } else {
            void showFullPrompt(card);
          }
        },
        "pinkie-session-card__compact-toggle",
      );
      toggle.setAttribute("aria-expanded", String(expanded.has(card.id)));
      header.append(toggle);
      if (state === "started" && card.childKey) {
        header.append(
          link(card.childKey || "", card.modeName ? "去" + card.modeName + "打开 ›" : "打开 ›"),
        );
      }
      box.append(header);
      if (expanded.has(card.id)) {
        box.append(
          el("div", "pinkie-session-card__body", fullPrompts.get(card.id) || card.summary || ""),
        );
      }
      if (card.roleSuggestion) {
        box.append(el("div", "pinkie-session-card__body", card.roleSuggestion));
      }
      if (errors.has(card.id)) {
        box.append(el("div", "pinkie-session-card__error", errors.get(card.id)));
      }
      return box;
    }
    const heading = el("div", "pinkie-session-card__title");
    const role =
      card.childKey?.startsWith("agent:roles:pinkie-child:") || card.consult ? card.roleName : "";
    const where = role ? role + " · " : card.modeName ? card.modeName + " · " : "";
    if (proposal) {
      heading.textContent = where + card.title;
    } else {
      heading.textContent =
        where + card.title + (card.failed ? " 没做成" : card.consult ? " 的回答" : " 做完一轮");
    }
    const body = proposal
      ? el(
          "div",
          "pinkie-session-card__body",
          expanded.has(card.id) ? fullPrompts.get(card.id) : card.summary,
        )
      : expanded.has(card.id)
        ? mdBody("pinkie-session-card__body", card.text)
        : el("div", "pinkie-session-card__body", plainMd(card.text ?? ""));
    if (!expanded.has(card.id)) {
      body.classList.add("pinkie-session-card__body--preview");
    }
    box.append(heading, body);

    const actions = el("div", "pinkie-session-card__actions");
    if (proposal) {
      const full = cardButton(
        loadingFull.has(card.id)
          ? "正在读取简报…"
          : expanded.has(card.id)
            ? "收起简报 ⌃"
            : "看完整简报 ⌄",
        () => void showFullPrompt(card),
        "pinkie-session-card__text-button",
      );
      full.disabled = loadingFull.has(card.id);
      full.setAttribute("aria-expanded", String(expanded.has(card.id)));
      box.append(full);
    } else {
      const full = cardButton(
        expanded.has(card.id) ? "收起全文" : "展开全文",
        () => {
          if (expanded.has(card.id)) {
            expanded.delete(card.id);
          } else {
            expanded.add(card.id);
          }
          paint();
        },
        "pinkie-session-card__text-button",
      );
      full.setAttribute("aria-expanded", String(expanded.has(card.id)));
      // 去别的模式问一句的会话答完就归档了，没有可打开的东西。
      actions.append(full);
      if (!card.consult) {
        actions.append(
          link(
            card.childKey || "",
            card.modeName ? "去" + card.modeName + "打开 ›" : "打开子会话 ›",
          ),
        );
      }
    }
    appendDecisionActions(actions, card);
    if (actions.childNodes.length) {
      box.append(actions);
    }
    return box;
  }
  return renderCard(input);
}
