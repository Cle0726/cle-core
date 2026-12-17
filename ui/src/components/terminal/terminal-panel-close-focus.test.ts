/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { OpenClawTerminalPanel } from "./terminal-panel.ts";

const forbidden = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("display-only fixture");
  }),
);
vi.mock("./terminal-runtime.ts", () => ({ createIsolatedGhosttyTerminal: forbidden }));
vi.mock("./terminal-connection.ts", () => ({ TerminalConnection: forbidden }));

afterEach(() => {
  document.body.replaceChildren();
  sessionStorage.clear();
  expect(forbidden).not.toHaveBeenCalled();
});

async function mount(ids: string[], activeId: string) {
  const panel = new OpenClawTerminalPanel();
  panel.fullscreen = true;
  panel.available = true;
  // Exit-only tabs have no gateway ID, input stream, or real terminal renderer.
  Object.assign(panel, {
    activeId,
    tabs: ids.map((id) => ({
      id,
      shellName: id,
      hint: "",
      gatewaySessionId: "",
      status: "exited",
      host: document.createElement("div"),
      controller: { fit: vi.fn(), dispose: vi.fn(), terminal: { focus: forbidden } },
    })),
  });
  document.body.append(panel);
  await panel.updateComplete;
  const root = panel.shadowRoot!;
  const selected = () => root.querySelector<HTMLElement>('.tp-tab[aria-selected="true"]');
  const closer = selected()!.querySelector<HTMLButtonElement>(".tp-tab__close")!;
  return { panel, root, selected, closer };
}

it.each(["B", "C"])(
  "closing exited tab %s leaves focus on the surviving active tab, not its close button",
  async (id) => {
    const { panel, root, selected, closer } = await mount(["A", "B", "C"], id);
    closer.focus();
    closer.click();
    await panel.updateComplete;
    expect(selected()?.querySelector(".tp-tab__label")?.textContent).toBe(id === "B" ? "C" : "B");
    expect(root.activeElement).toBe(selected());
  },
);

it("returns focus to the new-tab button in an empty fullscreen panel without opening it", async () => {
  const { panel, root, closer } = await mount(["A"], "A");
  closer.focus();
  closer.click();
  await panel.updateComplete;
  expect(root.querySelector(".tp-tab")).toBeNull();
  expect(root.activeElement).toBe(root.querySelector(".tp-new"));
});

it("does not pull focus back from an external control during the update", async () => {
  const { panel, closer } = await mount(["A", "B"], "B");
  const outside = document.createElement("input");
  document.body.append(outside);
  closer.focus();
  closer.click();
  outside.focus();
  await panel.updateComplete;
  expect(document.activeElement).toBe(outside);
});
