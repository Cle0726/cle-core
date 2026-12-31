/* @vitest-environment jsdom */

// K6 plan card DOM: native replacement for laolao-plan.js's build/update/paint.
import { beforeEach, describe, expect, it } from "vitest";
import { createPlanCardDom } from "./plan-card-dom.ts";
import type { PlanData } from "./plan-helpers.ts";

const NOW = 1_000_000_000;

function thread(): HTMLElement {
  const host = document.createElement("div");
  host.className = "chat-thread-inner";
  host.innerHTML = `
    <div class="chat-group assistant" id="g1">
      <div class="chat-group-messages">
        <div data-message-id="msg:call-plan-1">old</div>
      </div>
    </div>
    <div class="chat-group user"><div class="chat-group-messages"></div></div>
    <div class="chat-group assistant" id="g2">
      <div class="chat-group-messages">
        <details class="pinkie-process"></details>
        <div data-message-id="msg:latest">latest</div>
      </div>
    </div>`;
  document.body.append(host);
  return host;
}

function plan(statuses: string[], extra: Partial<PlanData> = {}): PlanData {
  const texts = ["读取订单", "核对退款", "画趋势图", "写结论", "复查"];
  return {
    title: "工作计划",
    items: statuses.map((status, index) => ({ id: `s${index}`, text: texts[index], status })),
    updatedAt: NOW - 1000,
    ...extra,
  };
}

const q = (root: ParentNode, selector: string) => root.querySelector<HTMLElement>(selector);

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("placement", () => {
  it("never borrows a prior reply, a partial tool id or an unrelated history page", () => {
    const host = thread();
    const dom = createPlanCardDom();
    const data = plan(["pending"], { toolCallId: "call-plan" });
    const user = document.createElement("div");
    user.className = "chat-group user";
    host.append(user);
    dom.paint(host, data, NOW);
    expect(dom.card()).toBeNull();
    user.remove();
    dom.paint(host, data, NOW);
    expect(dom.card()?.closest(".chat-group")?.id).toBe("g2");
    const back = document.createElement("button");
    back.setAttribute("data-pinkie-history-latest", "");
    host.append(back);
    dom.paint(host, data, NOW);
    expect(host.querySelector(".pk-plan")).toBeNull();
    dom.paint(host, { ...data, toolCallId: "call-plan-1" }, NOW);
    expect(dom.card()?.closest(".chat-group")?.id).toBe("g1");
  });

  it("goes before the process card of the newest assistant group for a fresh plan", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, plan(["completed", "in_progress", "pending"]), NOW);

    const card = dom.card()!;
    expect(card.parentElement?.parentElement?.id).toBe("g2");
    expect(card.nextElementSibling?.classList.contains("pinkie-process")).toBe(true);
    expect(card.getAttribute("aria-label")).toBe("工作计划");
  });

  it("follows the group of the plan_update tool call when it is known", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, plan(["pending"], { toolCallId: "call-plan-1", updatedAt: 0 }), NOW);

    const card = dom.card()!;
    expect(card.parentElement?.parentElement?.id).toBe("g1");
    expect(card.parentElement?.firstElementChild).toBe(card);
  });

  it("keeps an unchanged card with its own turn once the user has spoken again", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, plan(["completed", "completed"]), NOW);
    host.insertAdjacentHTML(
      "beforeend",
      `<div class="chat-group user"><div class="chat-group-messages"></div></div>
       <div class="chat-group assistant" id="g3"><div class="chat-group-messages"></div></div>`,
    );

    dom.paint(host, plan(["completed", "completed"]), NOW);
    expect(dom.card()!.closest(".chat-group")?.id).toBe("g2");

    // The new turn's own plan moves the card down.
    dom.paint(host, plan(["in_progress", "pending"]), NOW);
    expect(dom.card()!.closest(".chat-group")?.id).toBe("g3");
  });

  it("stays off the page for a stale plan with no matching tool call", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, plan(["pending"], { updatedAt: NOW - 301_000 }), NOW);

    expect(host.querySelector(".pk-plan")).toBeNull();
  });

  it("mounts on the outer assistant group rather than inside a nested process timeline step", () => {
    const host = document.createElement("div");
    host.className = "chat-thread-inner";
    host.innerHTML = `
      <div class="chat-group assistant chat-group--process" id="outer-turn" data-pinkie-run="run-9">
        <div class="chat-group-messages">
          <details class="pinkie-process" open>
            <div class="pinkie-process__rows">
              <div class="chat-group assistant chat-group--timeline-step" id="inner-step">
                <div class="chat-group-messages">
                  <div data-message-id="msg:call-nested">tool</div>
                </div>
              </div>
            </div>
          </details>
        </div>
      </div>`;
    document.body.append(host);
    const dom = createPlanCardDom();

    // Even when toolCallId matches inside .pinkie-process__rows, mount on #outer-turn before .pinkie-process.
    dom.paint(host, plan(["in_progress"], { toolCallId: "call-nested" }), NOW);
    const card = dom.card()!;
    expect(card.parentElement?.parentElement?.id).toBe("outer-turn");
    expect(card.nextElementSibling?.classList.contains("pinkie-process")).toBe(true);

    // Fresh fallback with unknown toolCallId also picks #outer-turn, never #inner-step.
    dom.reset();
    dom.paint(host, plan(["pending"]), NOW);
    expect(dom.card()!.parentElement?.parentElement?.id).toBe("outer-turn");
  });

  it("places older plans on collapsed process cards via data-pinkie-tool-calls and data-pinkie-run", () => {
    const host = document.createElement("div");
    host.className = "chat-thread-inner";
    host.innerHTML = `
      <div class="chat-group assistant chat-group--process" id="hist-turn"
           data-pinkie-run="run-old" data-pinkie-tool-calls="call-a call-plan-old">
        <div class="chat-group-messages">
          <details class="pinkie-process"></details>
        </div>
      </div>
      <div class="chat-group assistant" id="later-turn">
        <div class="chat-group-messages"><div data-message-id="msg:final">done</div></div>
      </div>`;
    document.body.append(host);
    const dom = createPlanCardDom();

    // Collapsed history card (>1 hour old) still anchors by data-pinkie-tool-calls.
    dom.paint(
      host,
      plan(["completed"], { toolCallId: "call-plan-old", updatedAt: NOW - 3_600_000 }),
      NOW,
    );
    expect(dom.card()!.parentElement?.parentElement?.id).toBe("hist-turn");
    expect(dom.card()!.nextElementSibling?.classList.contains("pinkie-process")).toBe(true);

    // Falls back to data-pinkie-run when toolCallId is absent.
    dom.reset();
    dom.paint(host, plan(["completed"], { runId: "run-old", updatedAt: NOW - 3_600_000 }), NOW);
    expect(dom.card()!.parentElement?.parentElement?.id).toBe("hist-turn");
  });

  it("re-attaches when a render replaced the group, and removes the card for an empty plan", () => {
    const host = thread();
    const dom = createPlanCardDom();
    const data = plan(["pending", "pending"]);
    dom.paint(host, data, NOW);
    const card = dom.card();

    q(host, "#g2 .chat-group-messages")!.replaceChildren(
      Object.assign(document.createElement("details"), { className: "pinkie-process" }),
    );
    expect(card?.isConnected).toBe(false);
    dom.paint(host, data, NOW);
    expect(dom.card()).toBe(card);
    expect(card?.isConnected).toBe(true);

    dom.paint(host, { items: [] }, NOW);
    expect(host.querySelector(".pk-plan")).toBeNull();
    expect(dom.card()).toBeNull();
  });
});

describe("content", () => {
  it("shows the progress count, one bar segment and one row per step", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, plan(["completed", "completed", "in_progress", "pending", "pending"]), NOW);
    const card = dom.card()!;

    expect(card.dataset.state).toBe("running");
    expect(q(card, ".pk-plan__label")?.textContent).toBe("计划");
    expect(q(card, ".pk-plan__title")?.textContent).toBe("这次要做的 5 件事");
    expect(q(card, ".pk-plan__count")?.textContent).toBe("2 / 5");
    expect(
      [...card.querySelectorAll<HTMLElement>(".pk-plan__bar i")].map((i) => i.dataset.status),
    ).toEqual(["completed", "completed", "in_progress", "pending", "pending"]);
    const rows = [...card.querySelectorAll<HTMLElement>(".pk-plan__item")];
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "已完成：读取订单",
      "已完成：核对退款",
      "进行中：画趋势图",
      "未开始：写结论",
      "未开始：复查",
    ]);
    expect(rows[2]?.querySelector("svg .pk-plan__arc")).not.toBeNull();
    expect(rows[0]?.querySelector("svg path")).not.toBeNull();
    expect(q(card, ".pk-plan__head")?.getAttribute("aria-expanded")).toBe("true");
    expect(q(card, ".pk-plan__note")?.hidden).toBe(true);
  });

  it("uses a named title and shows the explanation note", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, plan(["pending"], { title: "整理销售数据", explanation: "先读数据" }), NOW);
    const card = dom.card()!;

    expect(q(card, ".pk-plan__title")?.textContent).toBe("整理销售数据");
    const note = q(card, ".pk-plan__note")!;
    expect(note.textContent).toBe("先读数据");
    expect(note.hidden).toBe(false);
  });

  it("updates rows in place, marks later additions new and drops removed steps", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, plan(["in_progress", "pending"]), NOW);
    const first = dom.card()!.querySelector(".pk-plan__item");
    expect(first?.classList.contains("is-new")).toBe(false);

    dom.paint(host, plan(["completed", "in_progress", "pending"]), NOW);
    const rows = [...dom.card()!.querySelectorAll<HTMLElement>(".pk-plan__item")];
    expect(rows[0]).toBe(first);
    expect(rows[0]?.dataset.status).toBe("completed");
    expect(rows[2]?.classList.contains("is-new")).toBe(true);

    dom.paint(host, plan(["completed"]), NOW);
    expect(dom.card()!.querySelectorAll(".pk-plan__item")).toHaveLength(1);
    expect(dom.card()!.querySelectorAll(".pk-plan__bar i")).toHaveLength(1);
  });
});

describe("folding", () => {
  it("collapses into one line once every step is done", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, plan(["completed", "in_progress"]), NOW);
    dom.paint(host, plan(["completed", "completed"], { title: "整理销售数据" }), NOW);
    const card = dom.card()!;

    expect(card.dataset.state).toBe("done");
    expect(card.classList.contains("is-folded")).toBe(true);
    expect(q(card, ".pk-plan__title")?.textContent).toBe("整理销售数据 · 2 项都完成了");
    expect(q(card, ".pk-plan__count")?.textContent).toBe("");
    expect(q(card, ".pk-plan__head")?.getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps the user's own choice after they toggle the header", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, plan(["in_progress", "pending"]), NOW);
    const card = dom.card()!;
    q(card, ".pk-plan__head")!.click();
    expect(card.classList.contains("is-folded")).toBe(true);

    q(card, ".pk-plan__head")!.click();
    dom.paint(host, plan(["completed", "completed"]), NOW);
    expect(card.classList.contains("is-folded")).toBe(false);
  });

  it("forgets the fold state on reset", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, plan(["pending"]), NOW);
    q(dom.card()!, ".pk-plan__head")!.click();
    dom.reset();
    expect(host.querySelector(".pk-plan")).toBeNull();

    dom.paint(host, plan(["pending"]), NOW);
    expect(dom.card()!.classList.contains("is-folded")).toBe(false);
  });
});

describe("step identity across repaints", () => {
  const detail = (ids: (string | undefined)[], frame: number): PlanData => ({
    updatedAt: NOW,
    items: ids.map((id, i) => ({
      id,
      text: `frame-${frame}-step-${i}`,
      status: i === 0 ? "completed" : "pending",
    })),
  });
  const currentRows = (card: HTMLElement) => [
    ...card.querySelectorAll<HTMLElement>(".pk-plan__item"),
  ];

  it.each([
    { kind: "anonymous", ids: [undefined, undefined] },
    { kind: "duplicate", ids: ["x", "x"] },
  ])("shows only current $kind steps after repeated updates", ({ ids }) => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, detail(ids, 0), NOW);
    const card = dom.card()!;
    const first = currentRows(card);
    for (let frame = 1; frame <= 4; frame++) {
      dom.paint(host, detail(ids, frame), NOW);
      const rows = currentRows(card);
      expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
        `已完成：frame-${frame}-step-0`,
        `未开始：frame-${frame}-step-1`,
      ]);
      expect(rows[0]).toBe(first[0]);
      expect(rows[1]).toBe(first[1]);
      expect(q(card, ".pk-plan__count")?.textContent).toBe("1 / 2");
      expect(card.querySelectorAll(".pk-plan__bar i")).toHaveLength(2);
    }
  });

  it("keeps occurrence order within each id without colliding with named steps", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, detail([undefined, "a", "0", "", "a", "__proto__"], 0), NOW);
    const card = dom.card()!;
    const first = currentRows(card);
    const next = detail(["a", undefined, "__proto__", "a", "0", undefined, "a"], 1);
    dom.paint(host, next, NOW);
    const moved = currentRows(card);
    expect(moved).toHaveLength(7);
    [1, 0, 5, 4, 2, 3].forEach((old, i) => expect(moved[i]).toBe(first[old]));
    expect(moved[6]?.classList.contains("is-new")).toBe(true);
    dom.paint(host, next, NOW);
    currentRows(card).forEach((row, i) => expect(row).toBe(moved[i]));
    dom.paint(host, detail(["0", "a"], 2), NOW);
    const last = currentRows(card);
    expect(last).toHaveLength(2);
    expect(last[0]).toBe(first[2]);
    expect(last[1]).toBe(first[1]);
    expect(moved[6]?.isConnected).toBe(false);
  });
});

describe("disclosure and focus continuity", () => {
  function setup() {
    const host = thread();
    const dom = createPlanCardDom();
    const initial = plan(["pending", "pending"], { explanation: "保留这条说明" });
    dom.paint(host, initial, NOW);
    const card = dom.card()!;
    const head = card.querySelector<HTMLButtonElement>(".pk-plan__head")!;
    const list = q(card, ".pk-plan__list")!;
    const move = () => dom.paint(host, { ...initial, toolCallId: "call-plan-1" }, NOW);
    return { host, dom, card, head, list, move };
  }

  it("hides just the folded step list and keeps the header and note available", () => {
    const { dom, host, card, head, list } = setup();
    head.focus();
    head.click();
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(list.getAttribute("aria-hidden")).toBe("true");
    expect(list.hasAttribute("inert")).toBe(true);
    const note = q(card, ".pk-plan__note")!;
    expect(note.textContent).toBe("保留这条说明");
    expect(note.closest('[hidden], [inert], [aria-hidden="true"]')).toBeNull();
    expect(head.closest('[hidden], [inert], [aria-hidden="true"]')).toBeNull();
    head.click();
    dom.paint(host, plan(["completed", "completed"]), NOW);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(list.hasAttribute("aria-hidden")).toBe(false);
    expect(list.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(head);
  });

  it("moves focus off a step before automatic folding and exposes it on reopen", () => {
    const { dom, host, head, list } = setup();
    const step = q(list, ".pk-plan__text")!;
    step.tabIndex = 0;
    step.focus();
    expect(document.activeElement).toBe(step);
    dom.paint(host, plan(["completed", "completed"]), NOW);
    expect(document.activeElement).toBe(head);
    expect(list.getAttribute("aria-hidden")).toBe("true");
    expect(head.getAttribute("aria-expanded")).toBe("false");
    dom.paint(host, plan(["completed", "in_progress"]), NOW);
    expect(list.hasAttribute("aria-hidden")).toBe(false);
    expect(list.hasAttribute("inert")).toBe(false);
    expect(head.getAttribute("aria-expanded")).toBe("true");
  });

  it("never hides a still-focused step if the header cannot accept focus", () => {
    const { dom, host, head, list } = setup();
    const step = q(list, ".pk-plan__text")!;
    step.tabIndex = 0;
    step.focus();
    head.disabled = true;
    dom.paint(host, plan(["completed", "completed"]), NOW);
    expect(document.activeElement).toBe(step);
    expect(list.hasAttribute("aria-hidden")).toBe(false);
    expect(list.hasAttribute("inert")).toBe(false);
    expect(head.getAttribute("aria-expanded")).toBe("true");
  });

  it("retains only the same focused header when the card moves to its matching group", () => {
    const { head, card, move } = setup();
    head.focus();
    head.click();
    move();
    expect(card.closest(".chat-group")?.id).toBe("g1");
    expect(document.activeElement).toBe(head);
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(q(card, ".pk-plan__list")?.getAttribute("aria-hidden")).toBe("true");
  });

  it.each([
    ["entering", "pk-in", "running", "1", true],
    ["transparent card", "pk-in", "running", "0", false],
    ["transparent host", "pk-in", "running", "1", false],
    ["transparent button", "pk-in", "running", "1", false],
    ["hidden host", "pk-in", "running", "1", false],
    ["paused entry", "pk-in", "paused", "1", false],
    ["unrelated effect", "other", "running", "1", false],
  ] as const)(
    "restores focus only through the card's own visible entrance: %s",
    (state, name, playState, opacity, expected) => {
      const { host, card, head, move } = setup();
      const target = q(host, "#g1 .chat-group-messages")!;
      Object.defineProperty(head, "checkVisibility", {
        value: (options: { opacityProperty?: boolean }) =>
          !options.opacityProperty && state !== "hidden host",
      });
      Object.defineProperty(target, "checkVisibility", {
        value: () => state !== "transparent host",
      });
      if (state === "transparent button") {
        head.style.opacity = "0";
      }
      Object.defineProperty(card, "getAnimations", {
        value: () => [
          {
            animationName: name,
            playState,
            effect: { getKeyframes: () => [{ opacity: "0" }, { opacity }] },
          },
        ],
      });
      head.focus();
      move();
      expect(document.activeElement === head).toBe(expected);
    },
  );

  it.each(["hidden", "inert", "aria-hidden"])(
    "does not refocus inside a %s destination",
    (attr) => {
      const { host, head, move } = setup();
      q(host, "#g1")!.setAttribute(attr, "true");
      head.focus();
      move();
      expect(document.activeElement).not.toBe(head);
    },
  );

  it("does not take external focus, including when the former host is detached", () => {
    const { host, head, move, dom } = setup();
    const other = document.createElement("button");
    document.body.append(other);
    head.focus();
    other.focus();
    move();
    expect(document.activeElement).toBe(other);
    host.remove();
    dom.paint(host, plan(["completed"]), NOW);
    expect(document.activeElement).toBe(other);
    dom.reset();
    document.body.append(host);
    dom.paint(host, plan(["pending"]), NOW);
    expect(document.activeElement).toBe(other);
    expect(head.isConnected).toBe(false);
  });
});

describe("docked plans in panes with a composer", () => {
  function paneWithComposer(): HTMLElement {
    const pane = document.createElement("openclaw-chat-pane");
    pane.innerHTML = `
      <div class="chat-thread">
        <div class="chat-thread-inner">
          <div class="chat-group assistant" id="g1">
            <div class="chat-group-messages">
              <details class="pinkie-process"></details>
            </div>
          </div>
        </div>
      </div>
      <div class="agent-chat__composer-shell">
        <div class="pinkie-run-native-container"></div>
        <div class="agent-chat__input"></div>
      </div>`;
    document.body.append(pane);
    return pane;
  }

  it("docks directly above the composer input and stays pinned as assistant output grows", () => {
    const pane = paneWithComposer();
    const dom = createPlanCardDom();
    const steps = plan(["completed", "in_progress", "pending"], { title: "体检计划" });
    dom.paint(pane, steps, NOW);
    const card = dom.card()!;
    const shell = pane.querySelector(".agent-chat__composer-shell")!;
    expect(card.parentElement).toBe(shell);
    expect(card.classList.contains("pk-plan--docked")).toBe(true);
    expect(card.nextElementSibling?.classList.contains("pinkie-run-native-container")).toBe(true);
    expect(pane.querySelector(".chat-thread-inner .pk-plan")).toBeNull();
    expect(q(card, ".pk-plan__count")?.textContent).toBe("1 / 3");
    q(card, ".pk-plan__head")!.click();
    dom.paint(pane, plan(["completed", "completed", "in_progress"]), NOW);
    expect(card.parentElement).toBe(shell);
    expect(card.classList.contains("is-folded")).toBe(true);
    expect(q(card, ".pk-plan__count")?.textContent).toBe("2 / 3");
    q(card, ".pk-plan__head")!.click();
    expect(card.classList.contains("is-folded")).toBe(false);
  });

  it("keeps an active plan docked above the composer even before assistant messages mount", () => {
    const pane = paneWithComposer();
    pane.querySelector(".chat-thread-inner")!.replaceChildren();
    const dom = createPlanCardDom();
    dom.paint(pane, plan(["in_progress", "pending"]), NOW);
    const card = dom.card()!;
    expect(card.parentElement).toBe(pane.querySelector(".agent-chat__composer-shell"));
    expect(card.classList.contains("pk-plan--docked")).toBe(true);
  });

  it("auto-folds completed plans above the composer, hides them while browsing older pages, and removes empty plans", () => {
    const pane = paneWithComposer();
    const dom = createPlanCardDom();
    dom.paint(pane, plan(["in_progress", "pending"], { title: "扫描" }), NOW);
    dom.paint(pane, plan(["completed", "completed"], { title: "扫描" }), NOW);
    const card = dom.card()!;
    expect(card.parentElement).toBe(pane.querySelector(".agent-chat__composer-shell"));
    expect(card.classList.contains("is-folded")).toBe(true);
    expect(q(card, ".pk-plan__title")?.textContent).toBe("扫描 · 2 项都完成了");

    const back = document.createElement("button");
    back.setAttribute("data-pinkie-history-latest", "");
    pane.querySelector(".chat-thread-inner")!.append(back);
    dom.paint(pane, plan(["completed", "completed"], { title: "扫描" }), NOW);
    expect(pane.querySelector(".pk-plan")).toBeNull();

    back.remove();
    dom.paint(pane, plan(["completed", "completed"], { title: "扫描" }), NOW);
    expect(pane.querySelector(".agent-chat__composer-shell > .pk-plan")).toBe(card);

    dom.paint(pane, { items: [] }, NOW);
    expect(pane.querySelector(".pk-plan")).toBeNull();
  });
});
