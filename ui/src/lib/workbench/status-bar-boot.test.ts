// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { installWorkbenchStatus, mountWorkbenchStatus } from "./status-bar-boot.ts";

function fixture() {
  const root = document.createElement("footer");
  document.body.append(root);
  const model = {
    getValueInRange: () => "123",
    getOptions: () => ({ insertSpaces: true, tabSize: 2 }),
    getLanguageId: () => "ts",
    getEOL: () => "\n",
    pushEOL: vi.fn(),
  };
  const editor = {
    getModel: () => model,
    getSelection: () => ({ isEmpty: () => false, startLineNumber: 1, endLineNumber: 1 }),
    getPosition: () => ({ lineNumber: 2, column: 4 }),
    focus: vi.fn(),
    trigger: vi.fn(),
  };
  const tab = { path: "a", name: "a", kind: "text" as const, pinned: true, model, readOnly: false };
  const state = { active: "a", mode: "metre", held: false };
  const actions = {
    openView: vi.fn(),
    togglePanel: vi.fn(),
    showQuick: vi.fn(),
    focusComposer: vi.fn(),
  };
  const extra = document.createElement("button");
  const bar = mountWorkbenchStatus(root, {
    dom: {
      el(tag, cls, text) {
        const node = document.createElement(tag);
        node.className = cls ?? "";
        node.textContent = text ?? "";
        return node;
      },
      icon: () => document.createElement("i"),
    },
    actions,
    getState: () => state,
    findTab: () => tab,
    getEditor: () => editor,
    isHeld: () => state.held,
    langName: (x) => x,
    modeName: (x) => x,
    absolutePath: (x) => "/" + x,
    extraStatusItems: () => [
      [
        "bad",
        () => {
          throw new Error("unsupported");
        },
      ],
      ["pr", () => extra],
    ],
  })!;
  bar.render();
  const button = (key: string) => root.querySelector<HTMLButtonElement>(`[data-opt="${key}"]`)!;
  return { root, state, tab, model, editor, bar, actions, button, extra };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-cle-live");
  document.documentElement.removeAttribute("data-laolao-mode");
});

it("installs once without overriding another owner", () => {
  const host = { Pinkie: {} };
  installWorkbenchStatus(host);
  expect(host.Pinkie).toEqual({ mountWorkbenchStatus });
  installWorkbenchStatus({ Pinkie: Object.freeze({}) });
  const foreign = { Pinkie: { mountWorkbenchStatus: vi.fn() } };
  installWorkbenchStatus(foreign);
  expect(foreign.Pinkie.mountWorkbenchStatus).not.toBe(mountWorkbenchStatus);
});
it("updates the live label, tolerates failing contributions and dispatches workbench actions", () => {
  const { bar, root, button, extra, actions } = fixture();
  expect(root.textContent).toContain("碧琪");
  document.documentElement.setAttribute("data-cle-live", "");
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  bar.render();
  expect(root.textContent).toContain("Metre工作中");
  expect(button("pr")).toBe(extra);
  expect(button("ln").textContent).toBe("行 2，列 4（已选择 3）");
  button("problems").click();
  button("ln").click();
  button("lang").click();
  root.querySelector<HTMLButtonElement>(".pk-wb-status__pinkie")!.click();
  expect(actions.togglePanel).toHaveBeenCalledWith("problems", true);
  expect(actions.showQuick.mock.calls).toEqual([[":"], ["#"]]);
  expect(actions.focusComposer).toHaveBeenCalledOnce();
});
it.each(["held", "readOnly", "different tab"])("checks %s at edit time", (why) => {
  const { state, tab, model, editor, button } = fixture();
  state.held = why === "held";
  tab.readOnly = why === "readOnly";
  if (why === "different tab") {
    state.active = "b";
  }
  button("indent").click();
  button("eol").click();
  expect(editor.trigger).not.toHaveBeenCalled();
  expect(model.pushEOL).not.toHaveBeenCalled();
});
it("routes editable operations", () => {
  const { model, editor, button } = fixture();
  button("indent").click();
  button("eol").click();
  expect(model.pushEOL).toHaveBeenCalledWith(1);
  expect(editor.trigger).toHaveBeenCalledWith("status", "editor.action.indentationToSpaces");
});
it("retains a replaced flash through renders and expires only the latest one", () => {
  vi.useFakeTimers();
  const { bar, root } = fixture();
  const text = () => root.querySelector(".pk-wb-status__flash")?.textContent;
  bar.flash("first");
  vi.advanceTimersByTime(2000);
  bar.render();
  expect(text()).toBe("first");
  bar.flash("second");
  bar.render();
  vi.advanceTimersByTime(2599);
  expect(text()).toBe("second");
  vi.advanceTimersByTime(1);
  expect(text()).toBe("");
});
it("cancels pending frames when disposed", () => {
  const request = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(77);
  const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  const { bar } = fixture();
  bar.scheduleRender();
  bar.scheduleRender();
  bar.dispose();
  bar.scheduleRender();
  expect(request).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledWith(77);
});
