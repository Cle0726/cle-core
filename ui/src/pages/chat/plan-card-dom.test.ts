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

  it("stays off the page for a stale plan with no matching tool call", () => {
    const host = thread();
    const dom = createPlanCardDom();
    dom.paint(host, plan(["pending"], { updatedAt: NOW - 301_000 }), NOW);

    expect(host.querySelector(".pk-plan")).toBeNull();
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
