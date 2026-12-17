import { html, nothing } from "lit";
import type { UsageProps } from "./types.ts";

type UsageQueryInput = {
  draft: string;
  label: string;
  placeholder: string;
  actions: Pick<UsageProps["callbacks"]["filters"], "onQueryDraftChange" | "onApplyQuery">;
};

export function renderUsageQueryInput(input: UsageQueryInput) {
  // Preserve the browser's full filter example as the name outside Metre.
  return html`
    <input
      class="usage-query-input"
      type="text"
      .value=${input.draft}
      aria-label=${input.placeholder === "" ? input.label : nothing}
      placeholder=${input.placeholder}
      @input=${(e: Event) => input.actions.onQueryDraftChange((e.target as HTMLInputElement).value)}
      @keydown=${(e: KeyboardEvent) => {
        if (e.key !== "Enter" || e.defaultPrevented) {
          return;
        }
        // Some IMEs only report 229 while composing.
        // oxlint-disable-next-line unicorn/prefer-keyboard-event-key
        if (e.isComposing || e.keyCode === 229) {
          return;
        }
        e.preventDefault();
        input.actions.onApplyQuery();
      }}
    />
  `;
}
