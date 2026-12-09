/* @vitest-environment jsdom */
import { render } from "lit";
import { describe, expect, it } from "vitest";
import type { MessageActionsRuntime } from "../message-actions-runtime.ts";
import { renderNativeAssistantActions } from "./message-actions-view.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

describe("native assistant action icons", () => {
  it("draws every button icon as SVG-namespace paths", () => {
    const host = document.createElement("div");
    const runtime = { rating: () => null } as unknown as MessageActionsRuntime;
    render(
      renderNativeAssistantActions({
        runtime,
        userId: "user",
        ownId: "own",
        markdown: "hi",
        busy: false,
        editable: true,
        models: [],
      }),
      host,
    );
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".pinkie-msg-btn")];
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "重新回答",
      "换个模型重新回答",
      "复制",
      "复制方式",
      "有帮助",
      "不太好",
    ]);
    for (const button of buttons) {
      const paths = [...button.querySelectorAll("svg > *")];
      expect(paths.length, button.getAttribute("aria-label") ?? "").toBeGreaterThan(0);
      for (const path of paths) {
        expect(path.namespaceURI).toBe(SVG_NS);
        expect(path).toBeInstanceOf(SVGElement);
      }
    }
  });
});
