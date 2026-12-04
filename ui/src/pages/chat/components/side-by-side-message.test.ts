/* @vitest-environment jsdom */
import { html, render } from "lit";
import { expect, it } from "vitest";
import { renderMessageGroup } from "./chat-message.ts";

it("places a comparison action in the assistant message footer", () => {
  const host = document.createElement("div");
  render(
    renderMessageGroup(
      {
        kind: "group",
        key: "a",
        role: "assistant",
        messages: [{ key: "a1", message: { role: "assistant", content: "answer" } }],
        timestamp: 1,
        isStreaming: false,
      },
      {
        showReasoning: false,
        sideBySideAction: html`<button class="test-side-by-side-action"></button>`,
      } as never,
    ),
    host,
  );
  expect(host.querySelector(".chat-group-footer-actions .test-side-by-side-action")).not.toBeNull();
});
