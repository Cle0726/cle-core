import { html, nothing } from "lit";
import type { RunStatusActionId, RunStatusView } from "./run-status-describe.ts";

const STICKERS = new Set(["asking", "done", "oops", "thinking", "working", "writing"]);

export function renderRunStatusBar(view: RunStatusView, onAction: (id: RunStatusActionId) => void) {
  if (!view.visible) {
    return nothing;
  }
  const src = `/laolao-pinkie-status-${STICKERS.has(view.sticker) ? view.sticker : "thinking"}.png`;
  return html`
    <section class="pk-run pinkie-run-native is-shown" data-tone=${view.tone} aria-label="运行进度">
      <div
        class="pinkie-run-native__details"
        @keydown=${(event: KeyboardEvent) => {
          if (event.key === "Escape") {
            const section = (event.currentTarget as HTMLElement).parentElement;
            if (section?.classList.contains("is-open")) {
              section.classList.remove("is-open");
              const dot = section.querySelector<HTMLButtonElement>(".pk-run__dot");
              dot?.setAttribute("aria-expanded", "false");
              dot?.focus();
            }
          }
        }}
      >
        <button
          class="pk-run__dot"
          type="button"
          aria-label="看看在做什么"
          aria-expanded="false"
          @click=${(event: MouseEvent) => {
            const button = event.currentTarget as HTMLButtonElement;
            const open = button.closest(".pk-run")?.classList.toggle("is-open") ?? false;
            button.setAttribute("aria-expanded", String(open));
          }}
        >
          <img class="pk-run__dot-face" src=${src} alt="" decoding="async" />
        </button>
        <div class="pk-run__body">
          <img class="pk-run__face" src=${src} alt="" decoding="async" />
          <span class="pk-run__text" role="status" aria-live="polite" title=${view.text}
            >${view.text}</span
          >
          <span class="pk-run__meta" ?hidden=${!view.meta}>${view.meta}</span>
          <span class="pk-run__actions"
            >${view.actions.map(
              (action) =>
                html`<button
                  class="pk-run__btn"
                  type="button"
                  data-act=${action.id}
                  @click=${() => onAction(action.id)}
                >
                  ${action.label}
                </button>`,
            )}</span
          >
        </div>
      </div>
    </section>
  `;
}
