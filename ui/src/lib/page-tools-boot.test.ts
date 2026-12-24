// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  anchorPageDialog,
  installPageTools,
  type PageToolsInstallation,
} from "./icons-page-tools.ts";

type TargetWindow = Window & typeof globalThis & { Pinkie?: unknown };
const win = window as TargetWindow;
const HEADER =
  '<main class="content"><section class="content-header"><div>标题</div></section></main>';
const header = () => document.querySelector(".content-header")!;
const back = () => document.querySelector<HTMLButtonElement>(".pinkie-page-back--route");
const navigateTo = (url: string) => {
  history.pushState({ marker: true }, "", url);
};
const keyEscape = (target: EventTarget, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
};

let installation: PageToolsInstallation | null;
let previousPinkie: unknown;
let previousUrl: string;
beforeEach(() => {
  previousPinkie = win.Pinkie;
  previousUrl = location.pathname + location.search + location.hash;
  delete win.Pinkie;
  navigateTo("/chat?session=agent%3Amain%3Aone");
  document.body.innerHTML = HEADER;
});
afterEach(() => {
  installation?.dispose();
  installation = null;
  if (previousPinkie === undefined) {
    delete win.Pinkie;
  } else {
    win.Pinkie = previousPinkie;
  }
  history.replaceState({}, "", previousUrl);
  document.body.replaceChildren();
  document.documentElement.classList.remove("laolao-laser-on");
  vi.restoreAllMocks();
});

const install = () => (installation = installPageTools(win)!);

describe("native Pinkie.pageTools boot", () => {
  it("publishes all four frozen APIs together, preserves other namespace values and yields to legacy", () => {
    const previous = { custom: "existing" };
    win.Pinkie = previous;
    const { api } = install();
    expect(Object.keys(api)).toEqual(["putIcon", "back", "sync", "anchorDialog"]);
    expect(Object.isFrozen(api)).toBe(true);
    expect(win.Pinkie).toBe(previous);
    expect(win.Pinkie).toEqual({ custom: "existing", pageTools: api });
    expect(installPageTools(win)).toBeNull();
    installation!.dispose();
    expect(win.Pinkie).toEqual({ custom: "existing" });

    const foreign = Object.freeze({
      back: vi.fn(),
      putIcon: vi.fn(),
      sync: vi.fn(),
      anchorDialog: vi.fn(),
    });
    win.Pinkie = { pageTools: foreign };
    navigateTo("/settings/general");
    expect(installPageTools(win)).toBeNull();
    expect(win.Pinkie).toEqual({ pageTools: foreign });
    expect(back()).toBeNull();
  });

  it("creates a labelled inline SVG back button without owning its caller's close callback", () => {
    const { api } = install();
    const close = vi.fn();
    const button = api.back(close, "返回上一页");
    expect(button.type).toBe("button");
    expect(button.className).toBe("pinkie-page-back");
    expect(button.getAttribute("aria-label")).toBe("返回上一页");
    expect(button.title).toBe("返回上一页 (Esc)");
    expect(button.textContent).toBe("返回");
    expect(button.querySelector(".pinkie-page-mark path")?.getAttribute("d")).toBe(
      "M10 5 3 12l7 7M3 12h17",
    );
    expect(close).not.toHaveBeenCalled();
    button.click();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("captures session before settings navigation, restores exact encoded query and removes route control", () => {
    const { api } = install();
    // Simulate the settings link capturing the currently selected chat session;
    // the router then drops the query before the asynchronous settings render.
    navigateTo("/chat?session=agent%3Aother%3A%E6%B5%8B+%26%2F");
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    navigateTo("/settings/general");
    api.sync();
    expect(header().firstElementChild).toBe(back());
    expect(back()?.getAttribute("aria-label")).toBe("返回聊天");
    const popstate = vi.fn();
    win.addEventListener("popstate", popstate, { once: true });
    back()!.click();
    expect(location.pathname).toBe("/chat");
    expect(location.search).toBe("?session=agent%3Aother%3A%E6%B5%8B%20%26%2F");
    expect(history.state).toEqual({ marker: true });
    expect(popstate).toHaveBeenCalledTimes(1);
    api.sync();
    expect(back()).toBeNull();
  });

  it("navigates through the shell, then shell context fallback, keeping the owner's this receiver", () => {
    const { api } = install();
    navigateTo("/usage");
    api.sync();
    const shell = document.createElement("openclaw-app-shell");
    const navigate = vi.fn(function (this: unknown) {
      expect(this).toBe(shell);
    });
    Object.assign(shell, { navigate });
    document.body.append(shell);
    back()!.click();
    expect(navigate).toHaveBeenCalledWith("chat", { search: "?session=agent%3Amain%3Aone" });
    expect(location.pathname).toBe("/usage");
    const context = {
      navigate: vi.fn(function (this: unknown) {
        expect(this).toBe(context);
      }),
    };
    Object.assign(shell, { navigate: undefined, context });
    back()!.click();
    expect(context.navigate).toHaveBeenCalledWith("chat", {
      search: "?session=agent%3Amain%3Aone",
    });
  });

  it("supports direct usage/settings URL containing session and does not claim unrelated routes", () => {
    navigateTo("/usage?session=standalone");
    const { api } = install();
    expect(back()).not.toBeNull();
    back()!.click();
    expect(location.pathname).toBe("/chat");
    expect(location.search).toBe("?session=standalone");
    navigateTo("/settingsX/general");
    api.sync();
    expect(back()).toBeNull();
  });

  it("repairs asynchronously rendered/replaced headers after a programmatic route change and never duplicates", async () => {
    const { api } = install();
    navigateTo("/settings/general");
    document.body.innerHTML = "";
    api.sync();
    expect(back()).toBeNull();
    document.body.innerHTML = HEADER;
    await vi.waitFor(() => expect(back()).not.toBeNull());
    const original = back();
    api.sync();
    expect(document.querySelectorAll(".pinkie-page-back--route")).toHaveLength(1);
    header().outerHTML = '<section class="content-header"><div>重新渲染</div></section>';
    await vi.waitFor(() => expect(header().firstElementChild).toBe(original));
    expect(back()).toBe(original);
    navigateTo("/chat?session=two");
    win.dispatchEvent(new PopStateEvent("popstate"));
    await vi.waitFor(() => expect(back()).toBeNull());
  });

  it.each(["input", "textarea", "select", "div[contenteditable=true]", "div[role=combobox]"])(
    "does not steal Escape from %s",
    (selector) => {
      navigateTo("/usage");
      install();
      const tag = selector.split("[")[0];
      const editable = document.createElement(tag);
      if (selector.includes("[contenteditable")) {
        editable.setAttribute("contenteditable", "true");
      }
      if (selector.includes("[role")) {
        editable.setAttribute("role", "combobox");
      }
      document.body.append(editable);
      expect(keyEscape(editable).defaultPrevented).toBe(false);
      expect(location.pathname).toBe("/usage");
    },
  );

  it("does not steal repeated, composing, previously handled Escape or dismissal from another overlay", () => {
    navigateTo("/settings/general");
    install();
    expect(keyEscape(back()!, { repeat: true }).defaultPrevented).toBe(false);
    expect(keyEscape(back()!, { isComposing: true }).defaultPrevented).toBe(false);
    const consumed = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    consumed.preventDefault();
    back()!.dispatchEvent(consumed);
    expect(location.pathname).toBe("/settings/general");
    for (const markup of [
      "<dialog open></dialog>",
      '<div class="pinkie-art-page"></div>',
      '<div id="pinkie-laser-settings"></div>',
    ]) {
      const wrapper = document.createElement("div");
      wrapper.innerHTML = markup;
      document.body.append(wrapper);
      expect(keyEscape(back()!).defaultPrevented).toBe(false);
      expect(location.pathname).toBe("/settings/general");
      wrapper.remove();
    }
    document.documentElement.classList.add("laolao-laser-on");
    expect(keyEscape(back()!).defaultPrevented).toBe(false);
    document.documentElement.classList.remove("laolao-laser-on");

    for (const markup of [
      '<div role="dialog"></div>',
      '<div role="menu"></div>',
      '<div role="listbox"></div>',
      '<div aria-modal="true"></div>',
    ]) {
      const wrapper = document.createElement("div");
      wrapper.innerHTML = markup;
      document.body.append(wrapper);
      const overlay = wrapper.firstElementChild!;
      vi.spyOn(overlay, "getClientRects").mockReturnValue([
        { width: 20, height: 20 },
      ] as unknown as DOMRectList);
      expect(keyEscape(back()!).defaultPrevented).toBe(false);
      wrapper.remove();
    }
    expect(keyEscape(back()!).defaultPrevented).toBe(true);
    expect(location.pathname).toBe("/chat");
  });

  it("ignores invisible overlays and only consumes Escape on a supported page", () => {
    const { api } = install();
    expect(keyEscape(document.body).defaultPrevented).toBe(false);
    navigateTo("/settings/general");
    api.sync();
    const overlay = document.createElement("div");
    overlay.setAttribute("role", "menu");
    overlay.style.visibility = "hidden";
    vi.spyOn(overlay, "getClientRects").mockReturnValue([
      { width: 20, height: 20 },
    ] as unknown as DOMRectList);
    document.body.append(overlay);
    expect(keyEscape(back()!).defaultPrevented).toBe(true);
    expect(location.pathname).toBe("/chat");
  });
});

describe("native shared anchorDialog", () => {
  let abort: AbortController | undefined;
  afterEach(() => abort?.abort());

  function fixture() {
    const anchor = document.createElement("button");
    const panel = document.createElement("div");
    const closer = document.createElement("button");
    const child = document.createElement("span");
    panel.append(closer, child);
    document.body.append(anchor, panel);
    let rect = { left: 1000, top: 400, bottom: 430 };
    vi.spyOn(anchor, "getBoundingClientRect").mockImplementation(() => rect as DOMRect);
    vi.spyOn(panel, "offsetWidth", "get").mockReturnValue(200);
    vi.spyOn(panel, "offsetHeight", "get").mockReturnValue(180);
    vi.spyOn(win, "innerWidth", "get").mockReturnValue(1024);
    vi.spyOn(win, "innerHeight", "get").mockReturnValue(768);
    return { panel, closer, child, anchor, move: (next: typeof rect) => (rect = next) };
  }

  it("clamps the legacy above / below positions to margins and chrome clearance, repositions on resize", () => {
    const { panel, closer, anchor, move } = fixture();
    abort = anchorPageDialog(panel, anchor, closer, vi.fn());
    expect(panel.style.left).toBe("816px");
    expect(panel.style.top).toBe("210px");
    move({ left: 12, top: 100, bottom: 120 });
    win.dispatchEvent(new Event("resize"));
    expect(panel.style.left).toBe("8px");
    expect(panel.style.top).toBe("130px");
    move({ left: 500, top: 900, bottom: 930 });
    win.dispatchEvent(new Event("resize"));
    expect(panel.style.top).toBe("580px");
    abort.abort();
    move({ left: 10, top: 100, bottom: 120 });
    win.dispatchEvent(new Event("resize"));
    expect(panel.style.top).toBe("580px");
  });

  it("ignores panel and launcher subtree clicks, closes outside without stealing focus, consumes Esc via closer", () => {
    const { panel, closer, child, anchor } = fixture();
    const anchorChild = document.createElement("span");
    anchor.append(anchorChild);
    const close = vi.fn();
    const click = vi.fn(() => {
      close();
      anchor.focus();
    });
    closer.addEventListener("click", click);
    abort = anchorPageDialog(panel, anchor, closer, close);
    // PointerEvent may be unavailable in the fake DOM; dispatch the real event name.
    for (const target of [child, panel, anchorChild]) {
      target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    }
    expect(close).not.toHaveBeenCalled();
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    outside.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(outside);
    const otherEscape = vi.fn();
    win.addEventListener("keydown", otherEscape);
    try {
      closer.focus();
      expect(keyEscape(closer, { isComposing: true }).defaultPrevented).toBe(false);
      expect(click).not.toHaveBeenCalled();
      otherEscape.mockClear();
      expect(keyEscape(closer).defaultPrevented).toBe(true);
      expect(click).toHaveBeenCalledTimes(1);
      expect(otherEscape).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(anchor);
      abort.abort();
      expect(keyEscape(anchor).defaultPrevented).toBe(false);
      expect(click).toHaveBeenCalledTimes(1);
    } finally {
      win.removeEventListener("keydown", otherEscape);
    }
  });

  it("supports the native no-launcher fallback and a redundant launcher hit region", () => {
    const { panel, closer, anchor } = fixture();
    const close = vi.fn();
    abort = anchorPageDialog(panel, null, closer, close, { additionalAnchors: [anchor] });
    expect(panel.style.left).toBe("8px");
    expect(panel.style.top).toBe("580px");
    anchor.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(close).not.toHaveBeenCalled();
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(close).toHaveBeenCalledTimes(1);
  });
});
