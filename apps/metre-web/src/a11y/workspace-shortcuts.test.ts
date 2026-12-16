/* @vitest-environment jsdom */
import type { LitElement } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../components/metre-app.ts";
import type { MetreApp } from "../components/metre-app.ts";
import type { MetreComposerBar } from "../components/composer/metre-composer-bar.ts";
import { resolveScenarioFromQuery } from "../testing/scenario-app-adapter.ts";

async function mountApp(selectedKey: string | null = "s1"): Promise<MetreApp> {
  const app = document.createElement("metre-app") as MetreApp;
  app.model = {
    sessions: [
      { key: "s1", label: "会话一" },
      { key: "s2", label: "会话二" },
    ],
    connection: "connected",
    selectedKey,
  };
  document.body.append(app);
  await app.updateComplete;
  return app;
}

describe("workspace keyboard wiring on <metre-app>", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("dispatches metre-new-session and prevents default on Ctrl+N and Cmd+N", async () => {
    const app = await mountApp("s1");
    const onNewSession = vi.fn<() => void>();
    app.addEventListener("metre-new-session", onNewSession);

    const ctrlEvent = new KeyboardEvent("keydown", {
      key: "n",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ctrlEvent);
    expect(onNewSession).toHaveBeenCalledTimes(1);
    expect(ctrlEvent.defaultPrevented).toBe(true);

    const metaEvent = new KeyboardEvent("keydown", {
      key: "n",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(metaEvent);
    expect(onNewSession).toHaveBeenCalledTimes(2);
    expect(metaEvent.defaultPrevented).toBe(true);

    const shiftEvent = new KeyboardEvent("keydown", {
      key: "n",
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(shiftEvent);
    expect(onNewSession).toHaveBeenCalledTimes(2);
    expect(shiftEvent.defaultPrevented).toBe(false);
  });

  describe("keyboard focus after opening a blank session", () => {
    async function mountFromTitle() {
      const app = await mountApp("s1");
      const stage = app.shadowRoot!.querySelector<LitElement>("metre-session-meta")!;
      const composer = app.shadowRoot!.querySelector<MetreComposerBar>("metre-composer-bar")!;
      await Promise.all([stage.updateComplete, composer.updateComplete]);
      const title = stage.shadowRoot!.querySelector<HTMLElement>(".title-text")!;
      const textarea = composer.shadowRoot!.querySelector<HTMLTextAreaElement>(".input")!;
      title.focus();
      expect(stage.shadowRoot!.activeElement).toBe(title);
      return { app, title, composer, textarea };
    }

    function requestFrom(title: HTMLElement, modifier: KeyboardEventInit = { ctrlKey: true }) {
      const event = new KeyboardEvent("keydown", {
        key: "n",
        ...modifier,
        bubbles: true,
        composed: true,
        cancelable: true,
      });
      title.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }

    async function settle(app: MetreApp) {
      await Promise.resolve();
      await app.updateComplete;
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it.each([{ ctrlKey: true }, { metaKey: true }])(
      "focuses the blank composer after the host accepts (%j)",
      async (modifier) => {
        const noExternal = vi.fn(() => { throw new Error("unexpected external action"); });
        vi.stubGlobal("fetch", noExternal);
        vi.stubGlobal("WebSocket", noExternal);
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(noExternal);
        const { app, title, composer, textarea } = await mountFromTitle();
        const onNew = vi.fn(() => {
          queueMicrotask(() => {
            app.model = { ...app.model, selectedKey: null };
          });
        });
        const submit = vi.fn();
        app.addEventListener("metre-new-session", onNew);
        app.addEventListener("metre-send-message", submit);

        requestFrom(title, modifier);
        expect(onNew).toHaveBeenCalledTimes(1);
        expect(app.model.selectedKey).toBe("s1");
        await settle(app);
        expect(app.model.selectedKey).toBeNull();
        expect(title.isConnected).toBe(false);
        expect(app.shadowRoot!.querySelector("metre-home-stage")).not.toBeNull();
        expect(submit).not.toHaveBeenCalled();
        expect(noExternal).not.toHaveBeenCalled();
        expect(composer.shadowRoot!.activeElement).toBe(textarea);
      },
    );

    it.each([false, true])("does not steal moved focus (external control removed: %s)", async (removed) => {
      const { app, title, composer } = await mountFromTitle();
      const external = document.createElement("button");
      document.body.append(external);
      app.addEventListener("metre-new-session", () => {
        external.focus();
        queueMicrotask(() => {
          if (removed) {
            external.remove();
          }
          app.model = { ...app.model, selectedKey: null };
        });
      });

      requestFrom(title);
      await settle(app);
      expect(app.model.selectedKey).toBeNull();
      expect(document.activeElement).toBe(removed ? document.body : external);
      expect(composer.shadowRoot!.activeElement).toBeNull();
    });

    it("does not refocus the same app after a detach and reattach", async () => {
      const { app, title, composer } = await mountFromTitle();
      app.addEventListener("metre-new-session", () => {
        queueMicrotask(() => {
          app.remove();
          document.body.append(app);
          app.model = { ...app.model, selectedKey: null };
        });
      });

      requestFrom(title);
      await settle(app);
      expect(app.isConnected).toBe(true);
      expect(app.model.selectedKey).toBeNull();
      expect(title.isConnected).toBe(false);
      expect(composer.shadowRoot!.activeElement).toBeNull();
    });

    it("accepts a new shortcut from the reattached app without the old intent", async () => {
      const { app, title, composer, textarea } = await mountFromTitle();
      const onNew = vi.fn();
      app.addEventListener("metre-new-session", onNew);
      requestFrom(title);
      app.remove();
      document.body.append(app);
      app.addEventListener("metre-new-session", () => {
        queueMicrotask(() => {
          app.model = { ...app.model, selectedKey: null };
        });
      }, { once: true });
      title.focus();
      requestFrom(title);
      await settle(app);

      expect(onNew).toHaveBeenCalledTimes(2);
      expect(app.model.selectedKey).toBeNull();
      expect(composer.shadowRoot!.activeElement).toBe(textarea);
    });

    it("does not send focus into a scenario rendered during selection", async () => {
      const { app, title } = await mountFromTitle();
      const scenario = resolveScenarioFromQuery("?scenario=mw-split-board");
      expect(scenario).not.toBeNull();
      app.addEventListener("metre-new-session", () => {
        queueMicrotask(() => {
          app.scenarioSnapshot = scenario;
          app.model = { ...app.model, selectedKey: null };
        });
      });

      requestFrom(title);
      await settle(app);
      const composer = app.shadowRoot!.querySelector<MetreComposerBar>("metre-composer-bar")!;
      expect(title.isConnected).toBe(false);
      expect(composer.shadowRoot!.activeElement).toBeNull();
    });

    it("does not carry focus through an intervening session selection", async () => {
      const { app, title, composer } = await mountFromTitle();
      app.addEventListener("metre-new-session", () => {
        queueMicrotask(() => {
          app.model = { ...app.model, selectedKey: "s2" };
          app.model = { ...app.model, selectedKey: null };
        });
      });

      requestFrom(title);
      await settle(app);
      expect(app.model.selectedKey).toBeNull();
      expect(composer.shadowRoot!.activeElement).toBeNull();
    });

    it("does not carry focus to a later navigation if the host declines", async () => {
      const { app, title, composer } = await mountFromTitle();
      requestFrom(title);
      await settle(app);
      expect(app.model.selectedKey).toBe("s1");
      expect((title.getRootNode() as ShadowRoot).activeElement).toBe(title);

      app.model = { ...app.model, selectedKey: null };
      await settle(app);
      expect(title.isConnected).toBe(false);
      expect(composer.shadowRoot!.activeElement).toBeNull();
    });

    it.each([{ locked: true }, { compareSendLocked: true }])(
      "does not focus an unavailable composer after selection (%j)",
      async (unavailable) => {
        const { app, title, composer } = await mountFromTitle();
        app.addEventListener("metre-new-session", () => {
          queueMicrotask(() => {
            app.model = { ...app.model, ...unavailable, selectedKey: null };
          });
        });

        requestFrom(title);
        await settle(app);
        expect(app.model.selectedKey).toBeNull();
        expect(composer.shadowRoot!.activeElement).toBeNull();
      },
    );
  });

  it("does not open shortcuts help when typing '?' inside the composer textarea", async () => {
    const app = await mountApp("s1");
    const composer = app.shadowRoot!.querySelector<MetreComposerBar>("metre-composer-bar")!;
    await composer.updateComplete;
    const textarea = composer.shadowRoot!.querySelector<HTMLTextAreaElement>(".input")!;

    const questionEvent = new KeyboardEvent("keydown", {
      key: "?",
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    textarea.dispatchEvent(questionEvent);
    await app.updateComplete;

    expect(questionEvent.defaultPrevented).toBe(false);
    expect(app.shadowRoot!.querySelector("metre-shortcuts-help")).toBeNull();

    // Ctrl+/ still toggles shortcuts help even from the composer textarea.
    const slashEvent = new KeyboardEvent("keydown", {
      key: "/",
      ctrlKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    textarea.dispatchEvent(slashEvent);
    await app.updateComplete;

    expect(slashEvent.defaultPrevented).toBe(true);
    expect(app.shadowRoot!.querySelector("metre-shortcuts-help")).not.toBeNull();
  });

  it("opens shortcuts help on bare '?' outside typing controls", async () => {
    const app = await mountApp("s1");
    const event = new KeyboardEvent("keydown", {
      key: "?",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(event);
    await app.updateComplete;

    expect(event.defaultPrevented).toBe(true);
    expect(app.shadowRoot!.querySelector("metre-shortcuts-help")).not.toBeNull();
  });

  it("opens <metre-find-bar> on Ctrl/Cmd+F, guards '?' inside find input, and closes on Escape", async () => {
    const app = await mountApp("s1");
    expect(app.shadowRoot!.querySelector("metre-find-bar")).toBeNull();

    const openEvent = new KeyboardEvent("keydown", {
      key: "f",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(openEvent);
    await app.updateComplete;

    expect(openEvent.defaultPrevented).toBe(true);
    const findBar = app.shadowRoot!.querySelector("metre-find-bar");
    expect(findBar).not.toBeNull();
    await findBar!.updateComplete;

    // Typing '?' inside the find input must stay text input and never open shortcuts help.
    const findInput = findBar!.shadowRoot!.querySelector<HTMLInputElement>(".find-input")!;
    const questionInFind = new KeyboardEvent("keydown", {
      key: "?",
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    findInput.dispatchEvent(questionInFind);
    await app.updateComplete;
    expect(questionInFind.defaultPrevented).toBe(false);
    expect(app.shadowRoot!.querySelector("metre-shortcuts-help")).toBeNull();

    // Opening command palette on top: first Esc closes palette only, second Esc closes find bar.
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }),
    );
    await app.updateComplete;
    expect(app.shadowRoot!.querySelector("metre-command-palette")).not.toBeNull();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await app.updateComplete;
    expect(app.shadowRoot!.querySelector("metre-command-palette")).toBeNull();
    expect(app.shadowRoot!.querySelector("metre-find-bar")).not.toBeNull();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await app.updateComplete;
    expect(app.shadowRoot!.querySelector("metre-find-bar")).toBeNull();
  });

  it("does not open <metre-find-bar> on home stage (no selected session) or inside workbench editor", async () => {
    const homeApp = await mountApp(null);
    const homeFind = new KeyboardEvent("keydown", {
      key: "f",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(homeFind);
    await homeApp.updateComplete;
    expect(homeFind.defaultPrevented).toBe(false);
    expect(homeApp.shadowRoot!.querySelector("metre-find-bar")).toBeNull();
    homeApp.remove();

    const app = await mountApp("s1");
    const editorHost = document.createElement("div");
    editorHost.className = "monaco-editor";
    document.body.append(editorHost);
    const editorFind = new KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    editorHost.dispatchEvent(editorFind);
    await app.updateComplete;
    expect(editorFind.defaultPrevented).toBe(false);
    expect(app.shadowRoot!.querySelector("metre-find-bar")).toBeNull();
  });
});
