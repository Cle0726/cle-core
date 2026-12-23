/* @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  openSessionSearch,
  scrollToSessionSearchHit,
  type SessionSearch,
} from "./session-search.ts";

let search: SessionSearch | undefined;
let cleanup: (() => void) | undefined;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  search?.close();
  cleanup?.();
  document.body.replaceChildren();
  vi.useRealTimers();
});

it("drops a late reply after a new query, routes Enter to the selected hit and does not steal focus", async () => {
  const opener = document.createElement("button");
  const outer = document.createElement("button");
  document.body.append(opener, outer);
  let resolveOld: (reply: { results: { key: string; title: string }[] }) => void = () => {};
  const old = new Promise<{ results: { key: string; title: string }[] }>((resolve) => {
    resolveOld = resolve;
  });
  const request = vi.fn(async ({ query }: { query: string }) =>
    query === "old"
      ? old
      : {
          results: [
            { key: "agent:main:first", title: "First" },
            { key: "agent:main:second", title: "Second" },
          ],
        },
  );
  const open = vi.fn();
  search = openSessionSearch({
    agentId: "main",
    mode: "chat",
    request,
    current: () => true,
    opener: () => opener,
    onClose: () => {},
    open,
  });
  const input = document.querySelector<HTMLInputElement>(".pinkie-session-search-input")!;
  const enterQuery = (value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  enterQuery("old");
  await vi.advanceTimersByTimeAsync(210);
  enterQuery("new");
  await vi.advanceTimersByTimeAsync(210);
  resolveOld({ results: [{ key: "agent:main:old", title: "Old" }] });
  await vi.advanceTimersByTimeAsync(0);
  expect(document.body.textContent).not.toContain("Old");
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  expect(document.querySelector('[aria-selected="true"]')?.textContent).toContain("Second");
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(open.mock.calls[0]?.[0]).toEqual({ key: "agent:main:second", title: "Second" });
  expect(document.querySelector(".pinkie-session-search-dialog")).toBeNull();
  expect(document.activeElement).not.toBe(opener);
});

it("targets only the matching session pane, reveals older messages and clears the highlight", async () => {
  const pane = document.createElement("openclaw-chat-pane");
  Object.assign(pane, { active: true, state: { sessionKey: "agent:main:other" } });
  pane.innerHTML =
    '<div data-message-id="msg:hit"></div><button data-pinkie-load-earlier></button>';
  document.body.append(pane);
  const earlier = pane.querySelector("button")!;
  const loadEarlier = vi.fn();
  earlier.addEventListener("click", loadEarlier);
  const unrelated = pane.querySelector<HTMLElement>("[data-message-id]")!;
  const unrelatedScroll = vi.fn();
  Object.defineProperty(unrelated, "scrollIntoView", {
    value: unrelatedScroll,
    configurable: true,
    writable: true,
  });
  const toast = vi.fn();
  cleanup = scrollToSessionSearchHit(
    { key: "agent:main:target", entryId: "hit" },
    () => true,
    toast,
  );
  await vi.advanceTimersByTimeAsync(250);
  expect(unrelatedScroll).not.toHaveBeenCalled();
  expect(loadEarlier).not.toHaveBeenCalled();
  Object.assign(pane, { state: { sessionKey: "agent:main:target" } });
  unrelated.remove();
  await vi.advanceTimersByTimeAsync(800);
  expect(loadEarlier).toHaveBeenCalled();
  const target = document.createElement("div");
  target.dataset.messageId = "msg:hit";
  const scroll = vi.fn();
  Object.defineProperty(target, "scrollIntoView", {
    value: scroll,
    configurable: true,
    writable: true,
  });
  pane.append(target);
  await vi.advanceTimersByTimeAsync(150);
  expect(scroll).toHaveBeenCalledWith({ block: "center", behavior: "auto" });
  expect(target.classList.contains("pinkie-search-hit")).toBe(true);
  await vi.advanceTimersByTimeAsync(3000);
  expect(target.classList.contains("pinkie-search-hit")).toBe(false);
  expect(toast).not.toHaveBeenCalled();
});
