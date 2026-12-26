import { expect, it } from "vitest";
import source from "../../../index.html?raw";
import { createMetreSkin } from "./metre-skin.ts";

it("restores only the current Metre owner's real stylesheet links on disposal", () => {
  const root = document.documentElement;
  const previousMode = root.getAttribute("data-laolao-mode");
  const links: HTMLLinkElement[] = [];
  const link = (name: string) => {
    const node = document.createElement("link");
    node.rel = "stylesheet";
    // The fragment identifies the legacy stylesheet without any network request.
    node.href = `data:text/css,/* fixture */#/laolao-${name}.css`;
    document.head.append(node);
    links.push(node);
    return node;
  };
  const owned = link("redesign");
  const external = link("night");
  external.disabled = true;
  external.dataset.metreOff = "1";
  const transition = link("mode-transition-fx");
  const externalKeep = link("mode-transition-fx");
  externalKeep.dataset.metreKeep = "1";
  root.setAttribute("data-laolao-mode", "metre");
  const skin = createMetreSkin({
    doc: document,
    win: window,
    now: () => Date.now(),
    setTimeout: (...args) => globalThis.setTimeout(...args),
    clearTimeout: (...args) => globalThis.clearTimeout(...args),
    requestAnimationFrame: (callback) => globalThis.requestAnimationFrame(callback),
  });
  try {
    skin.start();
    expect(owned.disabled).toBe(true);
    expect(transition.disabled).toBe(true);
    window.dispatchEvent(
      new CustomEvent("laolao:mode-transition-start", { detail: { mode: "chat" } }),
    );
    expect(transition.disabled).toBe(false);
    expect(transition.dataset.metreKeep).toBe("1");
    skin.dispose();
    expect(owned.disabled).toBe(false);
    expect(owned.hasAttribute("data-metre-off")).toBe(false);
    expect(transition.hasAttribute("data-metre-keep")).toBe(false);
    expect(external.disabled).toBe(true);
    expect(external.dataset.metreOff).toBe("1");
    expect(externalKeep.dataset.metreKeep).toBe("1");
  } finally {
    skin.dispose();
    links.forEach((node) => node.remove());
    if (previousMode === null) {
      root.removeAttribute("data-laolao-mode");
    } else {
      root.setAttribute("data-laolao-mode", previousMode);
    }
  }
});

it.each(["mode", "splash-clear", "dispose"] as const)(
  "adopts the parser-disabled styles without a flash and restores on %s",
  async (release) => {
    const frame = document.createElement("iframe");
    const prelude = `<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline' data:;img-src data:">
    <script>
      Object.defineProperty(window, "localStorage", {value:{getItem(key){return key === "laolao:active-mode" ? "metre" : null;}}});
      Object.defineProperty(window,"sessionStorage",{value:{getItem(){return null;}}});
    </script>`;
    const links = `<link id="owned" rel="stylesheet" href="data:text/css,/* fixture */#/laolao-companion.css">
    <link id="external" rel="stylesheet" href="data:text/css,/* fixture */#/laolao-night.css">
    <script>document.getElementById("external").disabled=true;</script>`;
    frame.srcdoc = source
      .replace('<html lang="en"', '<html lang="zh-CN" data-pinkie-native-glass="1"')
      .replace("<head>", "<head>" + prelude)
      .replace("</head>", links + "</head>")
      .replace('<script type="module" src="/src/main.ts"></script>', "");
    const loaded = new Promise<void>((resolve) => {
      frame.addEventListener("load", () => resolve(), { once: true });
    });
    document.body.append(frame);
    try {
      await loaded;
      const doc = frame.contentDocument!;
      const win = frame.contentWindow! as Window & typeof globalThis;
      const root = doc.documentElement;
      const owned = doc.getElementById("owned") as HTMLLinkElement;
      const external = doc.getElementById("external") as HTMLLinkElement;
      expect(root.hasAttribute("data-laolao-splash-metre")).toBe(true);
      expect(root.getAttribute("data-laolao-mode")).toBeNull();
      expect(owned.disabled).toBe(true);
      expect(owned.dataset.metreOff).toBe("1");
      expect(external.dataset.metreOff).toBeUndefined();

      const skin = createMetreSkin({
        doc,
        win,
        now: () => Date.now(),
        setTimeout: (...args) => globalThis.setTimeout(...args),
        clearTimeout: (...args) => globalThis.clearTimeout(...args),
        requestAnimationFrame: (callback) => win.requestAnimationFrame(callback),
      });
      try {
        skin.start();
        // Boot/025 runs before the mode switcher; keep the parser-owned sheet off
        // while the actual mode is unresolved instead of flashing it on.
        expect(owned.disabled).toBe(true);
        const late = doc.createElement("link");
        late.rel = "stylesheet";
        late.href = "data:text/css,/*fixture*/#/laolao-study-desk.css";
        doc.head.append(late);
        await expect.poll(() => late.disabled).toBe(true);
        if (release === "mode") {
          root.setAttribute("data-laolao-mode", "chat");
          win.dispatchEvent(new win.Event("laolao:modechange"));
        } else if (release === "splash-clear") {
          // An entry failure may clear the startup marker before the actual
          // mode resolves. Do not retain ownership of those disabled sheets.
          root.removeAttribute("data-laolao-splash-metre");
        } else {
          skin.dispose();
        }
        await expect.poll(() => owned.disabled).toBe(false);
        expect(late.disabled).toBe(false);
        expect(owned.hasAttribute("data-metre-off")).toBe(false);
        expect(external.disabled).toBe(true);
        expect(external.hasAttribute("data-metre-off")).toBe(false);
        if (release === "dispose") {
          return;
        }
        root.setAttribute("data-laolao-mode", "metre");
        win.dispatchEvent(new win.Event("laolao:modechange"));
        expect(owned.disabled).toBe(true);
        expect(late.disabled).toBe(true);
        skin.dispose();
        expect(owned.disabled).toBe(false);
        expect(late.disabled).toBe(false);
        expect(external.disabled).toBe(true);
      } finally {
        skin.dispose();
      }
    } finally {
      frame.remove();
    }
  },
);
