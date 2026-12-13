// @vitest-environment jsdom
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MetreWaitingCard,
  WAITING_ANSWER_EVENT,
  type WaitingAnswerDetail,
  type WaitingCardItem,
} from "./metre-waiting-card.ts";

async function mountCard(props: {
  items?: readonly WaitingCardItem[];
  loading?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  now?: number;
}): Promise<{ container: HTMLDivElement; el: MetreWaitingCard }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-waiting-card
      .items=${props.items ?? []}
      .loading=${props.loading ?? false}
      .disabled=${props.disabled ?? false}
      .disabledReason=${props.disabledReason ?? ""}
      .now=${props.now ?? 0}
    ></metre-waiting-card>`,
    container,
  );
  const el = container.querySelector("metre-waiting-card") as MetreWaitingCard;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-waiting-card", () => {
  it("renders a pre-existing pending approval immediately on mount, with zero prior live events", async () => {
    const items: WaitingCardItem[] = [
      {
        id: "appr-pre-1",
        threadId: "child-1",
        source: "approval",
        summary: "允许执行测试命令",
        createdAt: 1000,
      },
    ];
    const { el } = await mountCard({ items });
    const rows = el.shadowRoot!.querySelectorAll(".item");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector(".source-tag")?.textContent).toBe("审批");
    expect(rows[0]!.querySelector(".summary")?.textContent).toBe("允许执行测试命令");
    expect(rows[0]!.querySelector(".answer-btn")).not.toBeNull();
  });

  it("dispatches metre-waiting-answer with the exact id/threadId/source when 去回答 is clicked", async () => {
    const items: WaitingCardItem[] = [
      {
        id: "q-1",
        threadId: "child-2",
        source: "user_question",
        summary: "要不要继续？",
        createdAt: null,
      },
    ];
    const { el } = await mountCard({ items });
    const handler = vi.fn();
    el.addEventListener(WAITING_ANSWER_EVENT, (event) =>
      handler((event as CustomEvent<WaitingAnswerDetail>).detail),
    );
    (el.shadowRoot!.querySelector(".answer-btn") as HTMLButtonElement).click();
    expect(handler).toHaveBeenCalledWith({
      id: "q-1",
      threadId: "child-2",
      source: "user_question",
    });
  });

  it("keeps focus on the same pending item when a preceding request is resolved", async () => {
    const items = ["a", "b", "c"].map((id): WaitingCardItem => ({
      id,
      threadId: `thread-${id}`,
      source: "user_question",
      summary: id,
      createdAt: null,
    }));
    const { el } = await mountCard({ items });
    const answer = el.shadowRoot!.querySelector<HTMLButtonElement>('[data-id="b"] button')!;
    answer.focus();

    // A fresh snapshot has new objects, but the remaining requests keep their IDs.
    el.items = items.slice(1).map((item) => ({ ...item }));
    await el.updateComplete;

    expect(el.shadowRoot!.activeElement).toBe(answer);
    expect(answer.closest(".item")?.getAttribute("data-id")).toBe("b");
    const onAnswer = vi.fn();
    el.addEventListener(WAITING_ANSWER_EVENT, (event) =>
      onAnswer((event as CustomEvent<WaitingAnswerDetail>).detail),
    );
    answer.click();
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
      id: "b",
      threadId: "thread-b",
      source: "user_question",
    });
  });

  it("renders the 提问 badge for a user_question item", async () => {
    const items: WaitingCardItem[] = [
      { id: "q-2", threadId: "t", source: "user_question", summary: "摘要", createdAt: null },
    ];
    const { el } = await mountCard({ items });
    expect(el.shadowRoot!.querySelector(".source-tag")?.textContent).toBe("提问");
  });

  it("shows the loading copy when loading and no items have arrived yet", async () => {
    const { el } = await mountCard({ loading: true });
    expect(el.shadowRoot!.querySelector(".loading")?.textContent).toContain("正在读取");
    expect(el.shadowRoot!.querySelector(".item-list")).toBeNull();
  });

  it("shows the empty-state copy with no fake sample rows when there is nothing pending", async () => {
    const { el } = await mountCard({});
    expect(el.shadowRoot!.querySelector(".empty")?.textContent).toContain(
      "当前没有等你拍板的事项",
    );
    expect(el.shadowRoot!.querySelectorAll(".item")).toHaveLength(0);
  });

  it("disables every 去回答 button and renders disabledReason once when disabled", async () => {
    const items: WaitingCardItem[] = [
      { id: "a1", threadId: "t1", source: "approval", summary: "摘要一", createdAt: null },
      { id: "a2", threadId: "t2", source: "approval", summary: "摘要二", createdAt: null },
    ];
    const { el } = await mountCard({
      items,
      disabled: true,
      disabledReason: "连接已断开，暂不可回答",
    });
    const buttons = el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".answer-btn");
    expect(buttons).toHaveLength(2);
    for (const button of Array.from(buttons)) {
      expect(button.disabled).toBe(true);
    }
    const reasons = el.shadowRoot!.querySelectorAll(".disabled-reason");
    expect(reasons).toHaveLength(1);
    expect(reasons[0]!.textContent).toBe("连接已断开，暂不可回答");
  });

  it("shows the count badge exactly once, in the header, never repeated in the body", async () => {
    const items: WaitingCardItem[] = [
      { id: "a1", threadId: "t1", source: "approval", summary: "摘要一", createdAt: null },
      { id: "a2", threadId: "t2", source: "user_question", summary: "摘要二", createdAt: null },
    ];
    const { el } = await mountCard({ items });
    // Scope the check to the actually-rendered header/body text, excluding the <style>
    // tag Lit falls back to injecting in this test environment (its CSS literals are
    // full of digits and would otherwise produce false matches against the raw
    // shadowRoot.textContent).
    const headerText = el.shadowRoot!.querySelector(".header")?.textContent ?? "";
    const bodyText = el.shadowRoot!.querySelector(".item-list")?.textContent ?? "";
    expect(headerText).toContain("2");
    expect(bodyText.includes("2")).toBe(false);
    expect(el.shadowRoot!.querySelector(".count-badge")?.textContent).toBe("2");
  });

  it("highlights the count badge only when there are pending items", async () => {
    const none = await mountCard({ items: [] });
    expect(none.el.shadowRoot!.querySelector(".count-badge")?.classList.contains("has-items")).toBe(
      false,
    );

    const some = await mountCard({
      items: [{ id: "a1", threadId: "t1", source: "approval", summary: "摘要", createdAt: null }],
    });
    expect(some.el.shadowRoot!.querySelector(".count-badge")?.classList.contains("has-items")).toBe(
      true,
    );
  });

  it("shows elapsed wait time only once createdAt is in the past relative to now", async () => {
    const items: WaitingCardItem[] = [
      { id: "a1", threadId: "t1", source: "approval", summary: "摘要", createdAt: 1000 },
    ];
    const notYet = await mountCard({ items, now: 1000 });
    expect(notYet.el.shadowRoot!.querySelector(".wait-elapsed")).toBeNull();

    const later = await mountCard({ items, now: 1000 + 90_000 });
    expect(later.el.shadowRoot!.querySelector(".wait-elapsed")?.textContent).toContain("1分");
  });

  it("renders an optional threadTitle when present", async () => {
    const items: WaitingCardItem[] = [
      {
        id: "a1",
        threadId: "t1",
        source: "approval",
        summary: "摘要",
        createdAt: null,
        threadTitle: "子任务：构建部署",
      },
    ];
    const { el } = await mountCard({ items });
    expect(el.shadowRoot!.querySelector(".thread-title")?.textContent).toBe("子任务：构建部署");
  });
});
