// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { install } from "../../boot/743-metre-outputs.ts";
vi.mock("../metre-outputs/metre-outputs-boot.ts", () => ({ installMetreOutputs: vi.fn() }));

it("coalesces native paints, delegates nested clicks and yields to legacy ownership", async () => {
  const watch = vi.fn();
  const registry = { domWatch: { watch }, metreFiles: undefined as unknown };
  vi.stubGlobal("Pinkie", registry);
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal(
    "requestAnimationFrame",
    (callback: FrameRequestCallback) => frames.push(callback) - 1,
  );
  const item = {
    role: "assistant",
    content: [{ type: "toolCall", name: "read", arguments: { path: "/p/a" } }],
  };
  vi.stubGlobal("__pinkieMessageActions", { historyItem: () => item });
  const open = vi.fn();
  vi.stubGlobal("__pinkieWorkbench", {
    state: { root: "/p" },
    show: () => true,
    rel: () => "a",
    open,
  });
  document.body.innerHTML =
    '<openclaw-chat-pane active><div class="chat-group assistant"><div class="chat-group-messages"><div class="chat-bubble" data-message-id="m"></div></div></div></openclaw-chat-pane>';
  Object.assign(document.querySelector("[active]")!, {
    state: { sessionKey: "s", chatMessages: [item] },
  });
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  install();
  install();
  document.dispatchEvent(new Event("DOMContentLoaded"));
  expect(watch).toHaveBeenCalledTimes(1);
  watch.mock.calls[0][1]();
  window.dispatchEvent(new Event("pinkie:session-selected"));
  expect(frames).toHaveLength(1);
  frames.shift()!(0);
  const chip = document.querySelector<HTMLElement>(".pk-mfile-chip__text")!;
  chip.dispatchEvent(new MouseEvent("click", { button: 1, bubbles: true }));
  expect(open).not.toHaveBeenCalled();
  chip.click();
  await Promise.resolve();
  expect(open).toHaveBeenCalledTimes(1);
  registry.metreFiles = { paint: vi.fn(), filesFor: vi.fn(), openChip: vi.fn() };
  chip.click();
  await Promise.resolve();
  expect(open).toHaveBeenCalledTimes(1);
  registry.metreFiles = undefined;
  document.documentElement.removeAttribute("data-laolao-mode");
  window.dispatchEvent(new Event("laolao:modechange"));
  frames.shift()!(0);
  expect(document.querySelector(".pk-mfile-row")).toBeNull();
  vi.unstubAllGlobals();
});
