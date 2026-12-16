/* @vitest-environment jsdom */
import { afterEach, expect, it } from "vitest";
import { MetreTurnItem } from "./metre-turn-item.ts";
import type { SubagentStopDetail } from "./subagent-stop.ts";

afterEach(() => document.body.replaceChildren());

it("scopes busy state and delayed stop replies to the running child", async () => {
  const el = new MetreTurnItem();
  document.body.append(el);
  const show = async (childThreadId: string, status = "running", sequence = 1) => {
    const kind = "subagent.updated";
    const envelope = { sequence, threadId: "parent", kind, payload: { childThreadId, status } };
    el.item = { type: "event", id: `ev-${sequence}`, ...envelope, envelope };
    await el.updateComplete;
  };
  const replies: SubagentStopDetail[] = [];
  el.addEventListener("metre-subagent-stop", (e) => replies.push((e as CustomEvent<SubagentStopDetail>).detail));
  const button = () => el.shadowRoot!.querySelector<HTMLButtonElement>(".subagent-stop")!;
  const a = "agent:metre:main:subagent:a";
  const b = "agent:metre:main:subagent:b";
  await show(a);
  button().click();
  await show(a, "running", 2);
  expect(button().disabled).toBe(true);
  await show(b);
  expect(button().disabled).toBe(false);
  button().click();
  replies[0]!.settle!("old failure");
  await el.updateComplete;
  expect(button().disabled).toBe(true);
  expect(el.shadowRoot!.textContent).not.toContain("old failure");
  replies[1]!.settle!("current failure");
  await el.updateComplete;
  expect(el.shadowRoot!.textContent).toContain("current failure");
  await show(b, "completed");
  expect(el.shadowRoot!.textContent).not.toContain("current failure");
});
