/* @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import "../components/metre-app.ts";
import type { MetreApp } from "../components/metre-app.ts";
import type { MetreComposerBar } from "../components/composer/metre-composer-bar.ts";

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
});
