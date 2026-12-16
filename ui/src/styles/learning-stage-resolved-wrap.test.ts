/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "learning-stage.css"), "utf8");

describe("fallback learning stage: resolved text", () => {
  // Only the static reading blocks from stage-view, without a controller or input.
  let style: HTMLStyleElement;
  let stage: HTMLElement;
  let body: HTMLElement;

  beforeEach(() => {
    style = document.createElement("style");
    style.textContent = css;
    stage = document.createElement("section");
    stage.className = "laolao-learning-stage";
    body = document.createElement("div");
    body.className = "laolao-learning-stage__body";
    stage.append(body);
    document.head.append(style);
    document.body.append(stage);
  });

  afterEach(() => {
    stage.remove();
    style.remove();
  });

  it.each([
    ["div", "stage__eyebrow", false],
    ["h3", "stage__question", true],
    ["p", "result__feedback", true],
    ["p", "result__explanation", true],
    ["ul", "result__criteria", false],
    ["p", "result__error", false],
    ["p", "stage__lead", true],
    ["div", "keypoint", true],
  ] as const)("wraps long terms only after explanation: %s.%s", (tag, part, preWrap) => {
    const node = document.createElement(tag);
    node.className = `laolao-learning-${part}`;
    const text = "CrossPlatformCharacterNormalization\n示例";
    if (tag === "ul") {
      const row = document.createElement("li");
      row.textContent = text;
      node.append(row);
    } else {
      node.textContent = text;
    }
    body.append(node);
    expect(getComputedStyle(node).overflowWrap).toBe("normal");
    stage.classList.add("is-resolved");
    expect(getComputedStyle(node).overflowWrap).toBe("anywhere");
    if (preWrap) {
      expect(getComputedStyle(node).whiteSpace).toBe("pre-wrap");
    }
  });

  it("leaves the body and submitted answer rules alone", () => {
    const submitted = document.createElement("div");
    submitted.className = "laolao-learning-stage__submitted";
    const answer = document.createElement("p");
    answer.textContent = "示例";
    submitted.append(answer);
    body.append(submitted);
    for (const resolved of [false, true]) {
      stage.classList.toggle("is-resolved", resolved);
      expect(getComputedStyle(body).overflowWrap).toBe("normal");
      expect(getComputedStyle(submitted).overflowWrap).toBe("normal");
      expect(getComputedStyle(answer).overflowWrap).toBe("anywhere");
      expect(getComputedStyle(answer).whiteSpace).toBe("pre-wrap");
    }
  });
});
