/* @vitest-environment jsdom */
import { afterEach, expect, it } from "vitest";
import { MetreDiffPanel } from "./metre-diff-panel.ts";
import type { MetreDiffView } from "./metre-diff-view.ts";

afterEach(() => document.body.replaceChildren());

const early = "@@ -2 +2 @@\n-before first\n+after first\n";
const tail = "@@ -20 +20 @@\n-before anchor\n+keep this exact phrase here\n";
const patch = (name: string, hunks: string) =>
  `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n${hunks}`;

async function mount(initial: string) {
  const panel = new MetreDiffPanel();
  document.body.append(panel);
  const refresh = async (text: string) => {
    panel.diffText = text;
    await panel.updateComplete;
    const view = panel.shadowRoot!.querySelector<MetreDiffView>("metre-diff-view")!;
    await view.updateComplete;
    return view;
  };
  const view = await refresh(initial);
  const cell = [...view.shadowRoot!.querySelectorAll("tr.add td.content")]
    .find((node) => node.textContent === "keep this exact phrase here")!;
  const text = [...cell.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!;
  const range = document.createRange();
  range.setStart(text, 5);
  range.setEnd(text, 22);
  expect(range.toString()).toBe("this exact phrase");
  return { refresh, view, text, range };
}

it.each([
  ["inserting", tail, early + tail], ["removing", early + tail, tail],
])("retains a live DOM range on an unchanged hunk when %s an earlier one", async (_, before, after) => {
  const { refresh, view, text, range } = await mount(patch("one.txt", before));
  expect(await refresh(patch("one.txt", after))).toBe(view);
  expect(range.toString()).toBe("this exact phrase");
  expect(range.startContainer).toBe(text);
  expect(range.endContainer).toBe(text);
  expect(text.isConnected).toBe(true);
});

it("never carries a range onto a different file with identical coordinates and contents", async () => {
  const { refresh, view, text, range } = await mount(patch("one.txt", tail));
  expect(await refresh(patch("two.txt", tail))).toBe(view);
  expect(view.shadowRoot!.querySelector(".path-header")!.textContent!.trim()).toBe("two.txt");
  expect(text.isConnected).toBe(false);
  expect(range.toString()).toBe("");
});

it("keeps both hunks when a supplied patch repeats a coordinate pair", async () => {
  const duplicate = tail.replace("keep this exact phrase here", "other text");
  const { refresh, view, range } = await mount(patch("one.txt", tail + duplicate));
  await refresh(patch("one.txt", early + tail + duplicate));
  expect([...view.shadowRoot!.querySelectorAll("tr.add .content")].map((el) => el.textContent))
    .toEqual(["after first", "keep this exact phrase here", "other text"]);
  expect(range.toString()).toBe("this exact phrase");
});

it("retains selected text when rows are added and removed inside the same hunk", async () => {
  const { refresh, text, range } = await mount(patch("one.txt", tail));
  const extended = tail.replace("+20 @@", "+20,2 @@").replace("+keep", "+inserted\n+keep");
  for (const hunk of [extended, tail]) {
    const view = await refresh(patch("one.txt", hunk));
    expect(view.shadowRoot!.querySelectorAll("tr.add")).toHaveLength(hunk === tail ? 1 : 2);
    expect(range.toString()).toBe("this exact phrase");
    expect(range.startContainer).toBe(text);
    expect(text.parentElement!.previousElementSibling!.textContent).toBe(hunk === tail ? "20" : "21");
  }
});
