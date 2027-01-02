/* @vitest-environment jsdom */
import { html, render } from "lit";
import { expect, it, vi } from "vitest";
import { streamingMarkdownChunks } from "../../../components/markdown.ts";
import { renderStreamingText } from "./streaming-markdown-view.ts";

vi.mock("../../../components/markdown.ts", () => ({
  streamingMarkdownChunks: vi.fn((text: string) => [{ text }]),
}));

it("keeps a growing reply live while skipping unchanged text on tool-only updates", () => {
  const host = document.createElement("div");
  const draw = (text: string, count: number, fileLinks = true) =>
    render(html`${renderStreamingText(text, { fileLinks })}<b>${count}</b>`, host);
  draw("first", 0);
  const tail = host.querySelector(".markdown-plain-text-fallback");
  for (let i = 1; i <= 300; i++) {
    draw("first", i);
  }
  expect(streamingMarkdownChunks).toHaveBeenCalledOnce();
  expect(host.querySelector("b")?.textContent).toBe("300");
  draw("first second", 301);
  expect(host.querySelector(".markdown-plain-text-fallback")).toBe(tail);
  expect(tail?.textContent).toBe("first second");
  draw("first second", 302, false);
  expect(streamingMarkdownChunks).toHaveBeenCalledTimes(3);
  draw("$x$", 303);
  draw("$x$", 304);
  expect(streamingMarkdownChunks).toHaveBeenCalledTimes(5);
});
