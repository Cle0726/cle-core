import { expect, it } from "vitest";
import { parsePlanPayload } from "./turn-item-formatters.js";

it("counts checked Markdown steps in string arrays just as in plain plan text", () => {
  const steps = ["- [x] 已核对", "* [X] 已测试", "- [ ] 待复查"];
  expect(parsePlanPayload({ steps })).toEqual(parsePlanPayload(steps.join("\n")));
  expect(parsePlanPayload({ steps: ["- ordinary", "  plain  "] })?.steps).toEqual([
    { text: "- ordinary", status: "pending" },
    { text: "plain", status: "pending" },
  ]);
});

it.each(["\r\n", "\n", "\r"])("does not apply a detached checkbox to the next line (%j)", (separator) => {
  const text = `- [x] ${separator}继续核对`;
  expect(parsePlanPayload({ steps: [text] })).toEqual({
    title: null,
    steps: [{ text, status: "pending" }],
    completedCount: 0,
  });
  expect(parsePlanPayload({ steps: ["- [x] 继续核对"] })?.completedCount).toBe(1);
});
