/// <reference types="vite/client" />
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createComposerChips } from "./session-tools-chips.ts";
import { createSessionToolsKit, type SessionToolsTarget } from "./session-tools-kit.ts";
import styles from "../../styles/boot/758-session-tools.css?raw";

it.each(["project", "thinking"])(
  "uses real %s picker keyboard controls and returns focus",
  async (mode) => {
    const host = window as unknown as SessionToolsTarget;
    const key = `agent:${mode}:fixture`;
    const oldPath = location.pathname + location.search + location.hash;
    const sidebarKey = "__laolaoSidebar";
    const originalSidebar = host[sidebarKey];
    const style = document.createElement("style");
    style.textContent = styles;
    document.head.append(style);
    window.history.replaceState(null, "", `/chat?session=${key}`);
    const pane = document.createElement("openclaw-chat-pane") as HTMLElement & { state?: unknown };
    pane.state = { sessionKey: key };
    pane.innerHTML = '<div class="agent-chat__composer-controls"></div><textarea></textarea>';
    document.body.append(pane);
    host[sidebarKey] = {
      gwRequest: async () => ({ ok: true, style: "default", pace: "strict" }),
    };
    // Focus the fixture window before binding focus-driven repaint, as the UI
    // already has window focus when the user opens a composer menu.
    const focusWindow = document.createElement("button");
    focusWindow.textContent = "Fixture window focus";
    pane.append(focusWindow);
    await page.getByRole("button", { name: "Fixture window focus" }).click();
    focusWindow.remove();
    const chips = createComposerChips(createSessionToolsKit(host));
    const dispose = chips.bind();
    try {
      await chips.paintChips();
      const trigger = page.getByRole("button", { name: /工作程度|想法取向/ });
      await trigger.click();
      const rows = [...document.querySelectorAll<HTMLButtonElement>(".pinkie-style-menu__item")];
      expect(rows.length).toBeGreaterThanOrEqual(3);
      await userEvent.keyboard("{Home}");
      expect(document.activeElement).toBe(rows[0]);
      rows[1].hidden = true;
      // The production flex declaration beats the UA [hidden] rule. A
      // hidden item must still be excluded from keyboard navigation.
      expect(getComputedStyle(rows[1]).display).toBe("flex");
      await userEvent.keyboard("{ArrowDown}");
      expect(document.activeElement).toBe(rows[2]);
      await userEvent.keyboard("{End}");
      expect(document.activeElement).toBe(rows.at(-1));
      await userEvent.keyboard("{ArrowDown}");
      expect(document.activeElement).toBe(rows[0]);
      // Reopening must not accumulate key handlers or include a hidden item.
      await trigger.click();
      const reopened = [
        ...document.querySelectorAll<HTMLButtonElement>(".pinkie-style-menu__item"),
      ];
      expect(document.querySelectorAll(".pinkie-style-menu")).toHaveLength(1);
      await userEvent.keyboard("{Home}");
      reopened[1].disabled = true;
      if (reopened.length > 3) {
        reopened[2].hidden = true;
      }
      await userEvent.keyboard("{ArrowDown}");
      expect(document.activeElement).toBe(reopened.at(-1));
      await userEvent.keyboard("{Escape}");
      expect(document.querySelector(".pinkie-style-menu")).toBeNull();
      expect(document.activeElement).toBe(pane.querySelector(".pinkie-chip--mode"));
    } finally {
      dispose();
      host[sidebarKey] = originalSidebar;
      pane.remove();
      style.remove();
      window.history.replaceState(null, "", oldPath);
    }
  },
);
