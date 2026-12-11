/* @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import type { MetreTempoChip } from "./composer/metre-tempo-chip.js";
import { MetreApp } from "./metre-app.js";
import { createBoundComposerWiring } from "../controllers/composer-live-wiring.js";
import { createMemoryStorage } from "../state/workspace-prefs-bridge.js";

function press(target: HTMLElement, key: string): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true }));
}

describe("installed Metre composer tempo", () => {
  it.each(["B", "A"])("discards a pending choice after A → B → %s before repaint", async (finalKey) => {
    const app = new MetreApp();
    const outside = document.createElement("button");
    app.model = {
      sessions: [{ key: "A", label: "A" }, { key: "B", label: "B" }],
      selectedKey: "A", connection: "connected",
    };
    const request = vi.fn<(method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>>(
      async () => ({ ok: true }),
    );
    const { wiring, dispose } = createBoundComposerWiring(app, {
      rpc: { request }, storage: createMemoryStorage(), refreshSessions: () => {},
      onChange: () => { app.model = { ...app.model, composerLive: wiring.getState() }; },
    });
    function select(sessionKey: string) {
      wiring.syncSessionState({ sessionKey, streaming: false, locked: false, connected: true });
      app.model = { ...app.model, selectedKey: sessionKey, composerLive: wiring.getState() };
    }
    async function open() {
      await app.updateComplete;
      const chip = app.shadowRoot!.querySelector<MetreTempoChip>("metre-tempo-chip")!;
      await chip.updateComplete;
      const trigger = chip.shadowRoot!.querySelector<HTMLButtonElement>(".trigger")!;
      trigger.click();
      await chip.updateComplete;
      const slider = chip.shadowRoot!.querySelector<HTMLElement>("[role=slider]")!;
      expect(slider).not.toBeNull();
      return { chip, slider, trigger };
    }

    try {
      select("A");
      document.body.append(app, outside);
      const first = await open();
      expect(first.trigger.textContent).toContain("默认");
      expect(first.slider.getAttribute("aria-valuetext")).toContain("沿用");
      expect(first.slider.getAttribute("aria-label")).toBe("思考档位（仅此浏览器）");
      expect(first.slider.title).toBe("思考档位（仅此浏览器）");
      press(first.slider, "ArrowRight"); // pending explicit off, not yet committed
      outside.focus();
      select("B");
      select(finalKey);
      press(first.slider, "Enter"); // deliberately do not wait for a Lit update
      expect(wiring.getState().tempoTier).toBe("inherit");
      await first.chip.updateComplete;
      expect(first.chip.shadowRoot!.querySelector("[role=slider]")).toBeNull();
      expect(document.activeElement).toBe(outside);
      expect(request).not.toHaveBeenCalled();

      const next = await open();
      select(finalKey); // a same-session repaint must not discard the menu
      await app.updateComplete;
      press(next.slider, "ArrowRight");
      press(next.slider, "Enter");
      await app.updateComplete;
      await next.chip.updateComplete;
      expect(next.trigger.textContent).toContain("关闭");
      await wiring.submit({ sessionKey: finalKey, text: "explicit" });
      expect(request.mock.calls.at(-1)?.[1]).toHaveProperty("thinking", "off");

      const last = await open();
      press(last.slider, "Home");
      press(last.slider, "Enter");
      await last.chip.updateComplete;
      expect(last.trigger.textContent).toContain("默认");
      await wiring.submit({ sessionKey: finalKey, text: "inherit" });
      expect(request.mock.calls.at(-1)?.[1]).not.toHaveProperty("thinking");
      expect(request.mock.calls.map(([method]) => method)).toEqual(["chat.send", "chat.send"]);

      // Navigation can also happen while a commit is bubbling to its owner.
      const raced = await open();
      const other = finalKey === "A" ? "B" : "A";
      raced.chip.addEventListener("metre-tempo-change", () => select(other), { once: true });
      press(raced.slider, "ArrowRight");
      press(raced.slider, "Enter");
      expect(wiring.getState().tempoTier).toBe("inherit");
      expect(raced.chip.tier).toBe("inherit");
    } finally {
      dispose();
      app.remove();
      outside.remove();
    }
  });
});
