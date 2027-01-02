/**
 * K6 plan card: native DOM layer for the 「工作计划」 card, replacing the
 * build/update/paint half of super-pinkie's `ui/injections/laolao-plan.js`.
 *
 * Data comes from the K6-15 `plan-controller.ts` (`pinkie.plan.get`); the
 * header projection and the repaint signature come from `plan-helpers.ts`.
 * This module only builds and updates the card, 1:1 with the injection: the
 * same classes, copy, ARIA and status marks, auto-fold once every step is
 * done (unless the user folded/unfolded it), row reuse by item id with
 * `is-new` on rows added after the first paint, and placement inside the
 * plan's assistant group, right after `.pinkie-process` (second-to-last slot,
 * immediately above live status / final output so long process steps never
 * push it off the top of the viewport, without floating over the composer).
 *
 * The host pane calls `paint()` after each render, which re-attaches the card
 * when a render replaced its group; there is no observer, timer, CSS or
 * window global here. Styling stays in the `.pk-plan` rules shipped by
 * `laolao-rich.css`.
 */
import { planCardView, planSignature, type PlanData, type PlanRowStatus } from "./plan-helpers.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
/** The injection only falls back to the latest group for a plan this fresh. */
const RECENT_PLAN_MS = 300_000;
const SAY: Record<PlanRowStatus, string> = {
  completed: "已完成",
  in_progress: "进行中",
  pending: "未开始",
  paused: "停在这一步",
};

export interface PlanCardDom {
  /**
   * Paints `plan` into `host` (the chat thread); a plan with no items removes the
   * card. `busy` is false when no run is working in this conversation: nothing
   * spins then, and the unfinished step shows where the work stopped.
   */
  paint(host: ParentNode, plan: PlanData | null | undefined, now?: number, busy?: boolean): void;
  /** The run was stopped: this list stays stopped until plan_update writes it again. */
  halt(): void;
  /** Drops the card and its fold state (session switch, legacy injection present). */
  reset(): void;
  /** The card element while one exists (tests, diagnostics). */
  card(): HTMLElement | null;
}

function svgMark(doc: Document, status: PlanRowStatus): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const circle = (r: string, className?: string) => {
    const node = doc.createElementNS(SVG_NS, "circle");
    node.setAttribute("cx", "8");
    node.setAttribute("cy", "8");
    node.setAttribute("r", r);
    if (className) {
      node.setAttribute("class", className);
    }
    svg.append(node);
  };
  if (status === "completed") {
    circle("7");
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M4.9 8.3 7 10.3l4.2-4.5");
    svg.append(path);
  } else if (status === "in_progress" || status === "paused") {
    circle("6.2");
    circle("6.2", "pk-plan__arc");
  } else {
    circle("6.2");
  }
  return svg;
}

function userSpokeBetween(host: ParentNode, card: Element, target: Element): boolean {
  return [...host.querySelectorAll(".chat-group.user")].some(
    (group) =>
      Boolean(card.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      Boolean(group.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING),
  );
}

const messageIds = (node: Element): string[] =>
  [...node.querySelectorAll<HTMLElement>("[data-message-id]")]
    .map((child) => child.dataset.messageId ?? "")
    .filter(Boolean);

function userSpokeAfter(host: ParentNode, node: Element): boolean {
  return [...host.querySelectorAll(".chat-group.user")].some((group) =>
    Boolean(node.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING),
  );
}

/**
 * Resolves the outermost visible assistant turn group. Inner timeline rows
 * (`.chat-group--timeline-step`) live inside `<details class="pinkie-process">`
 * and would hide the plan card whenever the process card is collapsed.
 */
function outerAssistantGroup(node: Element | null | undefined): Element | null {
  let group = node?.closest(".chat-group.assistant") ?? null;
  while (group) {
    const parent = group.parentElement?.closest(".chat-group.assistant") ?? null;
    if (!parent) {
      return group.classList.contains("chat-group--timeline-step") ||
        Boolean(group.closest(".pinkie-process"))
        ? null
        : group;
    }
    group = parent;
  }
  return null;
}

function outerTimelineGroups(host: ParentNode): Element[] {
  return [...host.querySelectorAll(".chat-group.assistant, .chat-group.user")].filter(
    (group) =>
      !group.classList.contains("chat-group--timeline-step") && !group.closest(".pinkie-process"),
  );
}

function latestOuterAssistantGroup(host: ParentNode): Element | undefined {
  const group = outerTimelineGroups(host).at(-1);
  // No output yet for the newest prompt: never borrow the previous reply.
  return group && !group.classList.contains("user") ? group : undefined;
}

/**
 * Moves a plan anchor forward across the rest of the same piece of work:
 * later process cards of the same turn, and the turns that carry on a run the
 * user interrupted with a follow-up (`data-superseded="1"`, "已接上"). It stops
 * at the first user message that follows a turn which finished on its own.
 */
function advancePlanAnchor(host: ParentNode, anchor: Element): Element {
  const groups = outerTimelineGroups(host);
  const start = groups.indexOf(anchor);
  if (start < 0) {
    return anchor;
  }
  let best = anchor;
  let prevSuperseded = anchor.getAttribute("data-superseded") === "1";
  let sawProcessAfterFollowUp = anchor.classList.contains("chat-group--process");
  let crossed = false;
  for (const group of groups.slice(start + 1)) {
    if (group.classList.contains("user")) {
      if (!prevSuperseded) {
        break;
      }
      crossed = true;
      prevSuperseded = false;
      sawProcessAfterFollowUp = false;
      continue;
    }
    const process = group.classList.contains("chat-group--process");
    const superseded = group.getAttribute("data-superseded") === "1";
    if (process) {
      best = group;
      sawProcessAfterFollowUp = true;
      prevSuperseded = superseded;
    } else if (crossed && !sawProcessAfterFollowUp) {
      best = group;
      prevSuperseded = superseded;
    } else if (superseded) {
      best = group;
      prevSuperseded = true;
    }
  }
  return best;
}

function findPlanAnchor(host: ParentNode, plan: PlanData): Element | undefined {
  const toolCallId = plan.toolCallId;
  if (toolCallId) {
    const byMessageId = [...host.querySelectorAll<HTMLElement>("[data-message-id]")].find((node) =>
      (node.dataset.messageId ?? "").split(":").includes(toolCallId),
    );
    if (byMessageId) {
      return byMessageId;
    }
    const byProcessCalls = [...host.querySelectorAll<HTMLElement>("[data-pinkie-tool-calls]")].find(
      (node) => (node.dataset.pinkieToolCalls ?? "").split(" ").includes(toolCallId),
    );
    if (byProcessCalls) {
      return byProcessCalls;
    }
  }
  const runId = plan.runId;
  if (runId) {
    return [...host.querySelectorAll<HTMLElement>("[data-pinkie-run]")].find(
      (node) => node.dataset.pinkieRun === runId,
    );
  }
  return undefined;
}

export function createPlanCardDom(doc: Document = document): PlanCardDom {
  let card: HTMLElement | null = null;
  let sig = "";
  let shownLive = true;
  /** Signature of a list seen with nobody working on it. */
  let idleSig = "";
  /** Message ids of the turn the card sits in: how to find it again after a re-render. */
  let home: string[] = [];
  let folded = false;
  let userFolded = false;
  let painted = false;

  const el = (tag: string, className?: string, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  // Reparenting restarts pk-in at opacity 0. Only its own fade to a visible card
  // may bypass the opacity check; the button and the destination must remain visible.
  const entering = (head: HTMLButtonElement): boolean => {
    const section = head.parentElement;
    if (
      !head.checkVisibility?.({ visibilityProperty: true }) ||
      !section?.parentElement?.checkVisibility?.({ opacityProperty: true }) ||
      doc.defaultView?.getComputedStyle(head).opacity === "0"
    ) {
      return false;
    }
    return (
      section.getAnimations?.().some((animation) => {
        if (
          !("animationName" in animation) ||
          animation.animationName !== "pk-in" ||
          animation.playState !== "running"
        ) {
          return false;
        }
        const effect = animation.effect as KeyframeEffect | null;
        return Number(effect?.getKeyframes?.().at(-1)?.opacity) > 0;
      }) ?? false
    );
  };

  const focusHead = (head: HTMLButtonElement): void => {
    if (
      head.isConnected &&
      !head.matches(":disabled, [aria-disabled=true]") &&
      !head.closest("[hidden], [inert], [aria-hidden=true]") &&
      (head.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false ||
        entering(head))
    ) {
      head.focus({ preventScroll: true });
    }
  };

  const setFolded = (section: HTMLElement, next: boolean): void => {
    const head = section.querySelector<HTMLButtonElement>(".pk-plan__head")!;
    const list = section.querySelector<HTMLElement>(".pk-plan__list")!;
    // Only the list collapses; the note can remain visible. Never hide a focused descendant.
    if (next && list.contains(doc.activeElement)) {
      focusHead(head);
      if (list.contains(doc.activeElement)) {
        return;
      }
    }
    folded = next;
    section.classList.toggle("is-folded", folded);
    head.setAttribute("aria-expanded", String(!folded));
    list.toggleAttribute("inert", folded);
    if (folded) {
      list.setAttribute("aria-hidden", "true");
    } else {
      list.removeAttribute("aria-hidden");
    }
  };

  const build = (): HTMLElement => {
    const section = el("section", "pk-plan");
    section.setAttribute("aria-label", "工作计划");
    const head = el("button", "pk-plan__head") as HTMLButtonElement;
    head.type = "button";
    head.append(
      el("span", "pk-plan__label", "计划"),
      el("span", "pk-plan__title"),
      el("span", "pk-plan__count"),
      el("span", "pk-plan__chev"),
    );
    head.addEventListener("click", () => {
      userFolded = true;
      setFolded(section, !folded);
    });
    const bar = el("div", "pk-plan__bar");
    bar.setAttribute("aria-hidden", "true");
    const body = el("div", "pk-plan__body");
    body.append(el("ol", "pk-plan__list"), el("p", "pk-plan__note"));
    section.append(head, bar, body);
    return section;
  };

  const update = (section: HTMLElement, plan: PlanData, live: boolean): void => {
    const view = planCardView(plan, { folded, userFolded, painted, live });
    if (!view) {
      return;
    }
    const items = plan.items ?? [];
    section.dataset.state = view.state;
    section.querySelector(".pk-plan__title")!.textContent = view.title;
    section.querySelector(".pk-plan__count")!.textContent = view.count;
    setFolded(section, view.folded);

    const bar = section.querySelector(".pk-plan__bar")!;
    while (bar.children.length > view.total) {
      bar.lastElementChild!.remove();
    }
    while (bar.children.length < view.total) {
      bar.append(el("i"));
    }
    view.statuses.forEach((status, index) => {
      (bar.children[index] as HTMLElement).dataset.status = status;
    });

    const list = section.querySelector(".pk-plan__list")!;
    // Optional and repeated ids need one row per occurrence. Pop in original DOM order.
    const rows = new Map<string, HTMLElement[]>();
    for (const node of [...list.children].toReversed()) {
      const row = node as HTMLElement;
      const id = row.dataset.id ?? "";
      const bucket = rows.get(id) ?? [];
      bucket.push(row);
      rows.set(id, bucket);
    }
    let prev: HTMLElement | null = null;
    for (const [index, item] of items.entries()) {
      const id = String(item.id ?? "");
      const status = view.statuses[index]!;
      const text = String(item.text ?? "");
      let li = rows.get(id)?.pop();
      if (!li) {
        li = el("li", "pk-plan__item");
        li.dataset.id = id;
        li.append(el("span", "pk-plan__mark"), el("span", "pk-plan__text"));
        if (painted) {
          li.classList.add("is-new");
        }
      }
      if (li.dataset.status !== status || li.dataset.text !== text) {
        li.setAttribute("aria-label", `${SAY[status]}：${text}`);
        li.dataset.text = text;
      }
      if (li.dataset.status !== status) {
        li.dataset.status = status;
        li.querySelector(".pk-plan__mark")!.replaceChildren(svgMark(doc, status));
      }
      const textNode = li.querySelector(".pk-plan__text")!;
      if (textNode.textContent !== text) {
        textNode.textContent = text;
      }
      if (prev ? prev.nextSibling !== li : list.firstChild !== li) {
        if (prev) {
          prev.after(li);
        } else {
          list.prepend(li);
        }
      }
      prev = li;
    }
    for (const unused of rows.values()) {
      for (const li of unused) {
        li.remove();
      }
    }
    const note = section.querySelector<HTMLElement>(".pk-plan__note")!;
    note.textContent = view.note;
    note.hidden = view.noteHidden;
    painted = true;
  };

  const removeCard = () => {
    card?.remove();
    card = null;
    folded = false;
    userFolded = false;
    painted = false;
    sig = "";
    shownLive = true;
    idleSig = "";
    home = [];
  };

  const isPlacedIn = (messages: Element, elCard: HTMLElement): boolean => {
    if (!elCard.isConnected || elCard.parentElement !== messages) {
      return false;
    }
    const process = messages.querySelector(":scope > .pinkie-process");
    if (process) {
      return process.nextElementSibling === elCard;
    }
    const status = messages.querySelector(":scope > .pinkie-process__status");
    if (status) {
      return status.previousElementSibling === elCard;
    }
    const last = messages.lastElementChild;
    return last === elCard || last?.previousElementSibling === elCard;
  };

  const attachInOrder = (messages: Element, elCard: HTMLElement): void => {
    const process = messages.querySelector(":scope > .pinkie-process");
    if (process) {
      process.after(elCard);
      return;
    }
    const status = messages.querySelector(":scope > .pinkie-process__status");
    if (status) {
      status.before(elCard);
      return;
    }
    const last = messages.lastElementChild;
    if (last && last !== elCard) {
      last.before(elCard);
      return;
    }
    messages.append(elCard);
  };

  // The list is being worked on only while a run is busy. A card the user has
  // since spoken past stays stopped unless plan_update writes the list again
  // (a follow-up steered into the same run never goes idle, so it stays live).
  const liveness = (host: ParentNode, at: Element, nextSig: string, busy: boolean): boolean => {
    const spokeAfter = userSpokeAfter(host, at);
    if (!busy || (spokeAfter && !card)) {
      idleSig = nextSig;
    }
    return busy && !(spokeAfter && idleSig === nextSig);
  };

  const repaint = (section: HTMLElement, plan: PlanData, nextSig: string, live: boolean) => {
    if (sig !== nextSig || shownLive !== live) {
      update(section, plan, live);
    }
    sig = nextSig;
    shownLive = live;
  };

  const remember = (section: HTMLElement) => {
    const turn = section.closest(".chat-group.assistant");
    const ids = turn ? messageIds(turn) : [];
    if (ids.length) {
      home = ids;
    }
  };

  const homeGroup = (host: ParentNode): Element | undefined => {
    const node = [...host.querySelectorAll<HTMLElement>("[data-message-id]")].find((child) =>
      home.includes(child.dataset.messageId ?? ""),
    );
    return outerAssistantGroup(node) ?? undefined;
  };

  return {
    paint(host, plan, now = Date.now(), busy = true) {
      if (!plan || !plan.items?.length) {
        removeCard();
        return;
      }
      const anchor = outerAssistantGroup(findPlanAnchor(host, plan));
      const matched = anchor ? advancePlanAnchor(host, anchor) : undefined;
      const browsing =
        host instanceof Element && Boolean(host.querySelector("[data-pinkie-history-latest]"));
      // The same list written again counts as new: it belongs to the turn that wrote it.
      const nextSig = `${planSignature(plan)}|${plan.updatedAt ?? ""}`;
      // An unchanged list goes back to the turn it was in: a re-render that drops
      // the card must not carry it down to a newer reply.
      const target =
        matched ??
        (!browsing && sig === nextSig ? homeGroup(host) : undefined) ??
        (!browsing && now - Number(plan.updatedAt) < RECENT_PLAN_MS
          ? latestOuterAssistantGroup(host)
          : undefined);
      if (!target) {
        if (browsing) {
          card?.remove();
        } else if (card?.isConnected && sig === nextSig) {
          // A long run outlives the fallback window; the card must still stop.
          repaint(card, plan, nextSig, liveness(host, card, nextSig, busy));
        }
        return;
      }
      const messages = target.querySelector(":scope > .chat-group-messages");
      if (!messages) {
        return;
      }
      // An unchanged card stays with its own turn: once the user has spoken
      // again, the newest reply is about something else.
      const stays = Boolean(card?.isConnected) && sig === nextSig;
      // A turn the user's follow-up picked up (已接上) is not finished business:
      // its card follows the run into the continuation instead of being left behind.
      const carriedOn =
        stays && outerAssistantGroup(card)?.getAttribute("data-superseded") === "1";
      const movedOn = Boolean(stays && !carriedOn && userSpokeBetween(host, card!, target));
      const live = liveness(host, stays ? card! : target, nextSig, busy);
      if (stays && shownLive === live && (movedOn || isPlacedIn(messages, card!))) {
        remember(card!);
        return;
      }
      card ??= build();
      repaint(card, plan, nextSig, live);
      if (!movedOn && !isPlacedIn(messages, card)) {
        const head = card.querySelector<HTMLButtonElement>(".pk-plan__head")!;
        const focused = doc.activeElement === head;
        attachInOrder(messages, card);
        // Moving a connected node can drop focus. Do not override another focus owner.
        if (
          focused &&
          doc.activeElement === doc.body &&
          head.parentElement === card &&
          card.parentElement === messages
        ) {
          focusHead(head);
        }
      }
      remember(card);
    },
    halt() {
      idleSig = sig;
    },
    reset() {
      removeCard();
    },
    card: () => card,
  };
}
