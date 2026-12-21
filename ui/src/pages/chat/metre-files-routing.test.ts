// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { connectMetreFilesPane, installSidebarMetreFiles } from "./metre-files-controller.ts";

it("keeps the sidebar hold on mount, ignores duplicate streams and releases on disconnect", () => {
  const held = new Map();
  vi.stubGlobal("__pinkieWorkbench", { held });
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  const pane = Object.assign(document.createElement("openclaw-chat-pane"), {
    state: { sessionKey: "s" },
  });
  pane.setAttribute("active", "");
  const hidden = document.createElement("openclaw-chat-pane");
  document.body.append(hidden, pane);
  installSidebarMetreFiles();
  const start = (path: string) => ({
    sessionKey: "s",
    stream: "tool",
    data: { phase: "start", name: "edit", args: { path } },
  });
  const sidebar = (path: string) =>
    window.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", { detail: { event: "agent", payload: start(path) } }),
    );
  sidebar("a.md");
  expect(held.has("a.md")).toBe(true);
  const live = connectMetreFilesPane(pane);
  const other = connectMetreFilesPane(hidden);
  sidebar("b.md");
  other.handleGatewayEvent("agent", start("c.md"));
  other.dispose();
  expect([...held.keys()]).toEqual(["a.md"]);
  live.handleGatewayEvent("agent", {
    sessionKey: "s",
    stream: "lifecycle",
    data: { phase: "end" },
  });
  expect(held.size).toBe(0);
  live.handleGatewayEvent("agent", start("d.md"));
  expect(held.has("d.md")).toBe(true);
  live.dispose();
  expect(held.size).toBe(0);
  vi.unstubAllGlobals();
});
