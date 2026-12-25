import { expect, it, vi } from "vitest";
import { installDomWatch } from "../../lib/dom-watch/dom-watch-boot.ts";
import { installPhrases } from "./phrases-boot.ts";

// The exact retained Product declarations (super-pinkie f76aa583:
// laolao-tool-stream.css:146-150 and laolao-process-card.css:2-6).
// Importing these conflict rules into a fixture, instead of masking them,
// reproduces the production cascade when phrases alone is retired.
const retainedStyles = `
.chat-group--timeline-step {
  display: block !important;
  width: 100%;
  margin: 2px 0 !important;
  animation: none !important;
}
.chat-group.chat-group--process {
  display: block !important;
  margin: 0 16px 6px 4px !important;
  padding-left: 46px;
  animation: pinkie-process-in 0.42s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
`;

it.each(["light", "dark"])(
  "native boot conceals internal timeline/process groups against retained CSS (%s)",
  async (theme) => {
    const frame = document.body.appendChild(document.createElement("iframe"));
    const doc = frame.contentDocument!;
    const win = frame.contentWindow! as Window & Record<string, unknown>;
    let boot: ReturnType<typeof installPhrases> = null;
    try {
      doc.documentElement.setAttribute("data-theme-mode", theme);
      doc.documentElement.setAttribute("data-laolao-mode", "chat");
      const style = doc.createElement("style");
      style.textContent = retainedStyles;
      doc.head.append(style);
      doc.body.innerHTML = `
      <div class="chat-thread">
        <div id="watchdog" class="chat-group user chat-group--process">
          <div class="chat-group-messages"><div class="chat-bubble" data-message-text="[pinkie-watchdog] synthetic"><div class="chat-text">internal recovery</div></div></div>
        </div>
        <div id="fence" class="chat-group assistant chat-group--timeline-step">
          <div class="chat-group-messages"><div class="chat-bubble" data-message-text="Agent failed before reply: session file changed while embedded prompt lock was released: synthetic"><div class="chat-text">internal fence</div></div></div>
        </div>
        <div id="normal" class="chat-group assistant chat-group--timeline-step" style="color:rgb(1,2,3)">
          <div class="chat-group-messages"><div class="chat-bubble" data-message-text="Terminal reply"><div class="chat-text">Terminal reply</div></div></div>
        </div>
      </div>`;
      const watchdog = doc.querySelector<HTMLElement>("#watchdog")!;
      const fence = doc.querySelector<HTMLElement>("#fence")!;
      const normal = doc.querySelector<HTMLElement>("#normal")!;
      for (const group of [watchdog, fence, normal]) {
        expect(win.getComputedStyle(group).display).toBe("block");
      }
      installDomWatch(win);
      boot = installPhrases({ win, doc });
      expect(boot).not.toBeNull();
      await vi.waitFor(() => expect(fence.hidden).toBe(true));
      for (const group of [watchdog, fence]) {
        const bubble = group.querySelector<HTMLElement>(".chat-bubble")!;
        expect(group.getAttribute("data-pinkie-internal-only")).toBe("true");
        expect(win.getComputedStyle(group).display).toBe("none");
        expect(group.getBoundingClientRect().height).toBe(0);
        expect(bubble.getAttribute("data-pinkie-internal-recovery")).toBe("true");
        expect(win.getComputedStyle(bubble).display).toBe("none");
      }
      expect(win.getComputedStyle(normal).display).toBe("block");
      expect(normal.hidden).toBe(false);
      expect(normal.style.color).toBe("rgb(1, 2, 3)");

      // Reusing the two rows triggers the actual native watcher and must clear
      // the inline priority, not leave an ordinary message permanently hidden.
      for (const group of [watchdog, fence]) {
        const bubble = group.querySelector<HTMLElement>(".chat-bubble")!;
        bubble.setAttribute("data-message-text", "Visible turn");
        bubble.querySelector(".chat-text")!.textContent = "Visible turn";
      }
      await vi.waitFor(() => expect(watchdog.hidden || fence.hidden).toBe(false));
      for (const group of [watchdog, fence]) {
        const bubble = group.querySelector<HTMLElement>(".chat-bubble")!;
        expect(group.hasAttribute("data-pinkie-internal-only")).toBe(false);
        expect(group.style.getPropertyPriority("display")).toBe("");
        expect(win.getComputedStyle(group).display).toBe("block");
        expect(group.getBoundingClientRect().height).toBeGreaterThan(0);
        expect(bubble.hidden).toBe(false);
        expect(bubble.hasAttribute("data-pinkie-internal-recovery")).toBe(false);
        expect(bubble.style.display).toBe("");
      }
    } finally {
      boot?.dispose();
      frame.remove();
    }
  },
);
