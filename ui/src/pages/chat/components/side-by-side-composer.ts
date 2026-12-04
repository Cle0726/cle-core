import { html, nothing } from "lit";
import { ref } from "lit/directives/ref.js";
import {
  computeSideBySidePickHint,
  computeSideBySideToggleState,
  isValidModelPair,
  SIDE_BY_SIDE_COPY as copy,
  type SideBySideModelPair,
} from "../side-by-side-helpers.ts";

const SIDE_BY_SIDE_VS_LABEL = "vs";

export type SideBySideComposerProps = {
  sessionKey: string;
  armed: boolean;
  comparing: boolean;
  running: boolean;
  mode: string;
  pick: SideBySideModelPair;
  models: readonly { value: string; label: string }[];
  onToggle: () => void;
  onSelect: (index: number, model: string) => void;
};

export function renderSideBySidePicker(
  props: Pick<SideBySideComposerProps, "models" | "pick" | "onSelect">,
) {
  return html`<span class="pinkie-sbs-pick">
    ${[0, 1].map((index) => {
      const selectedValue = props.pick[index] || "";
      return html` ${index
          ? html`<span class="pinkie-sbs-pick__vs">${SIDE_BY_SIDE_VS_LABEL}</span>`
          : nothing}
        <select
          class="pinkie-sbs-pick__select"
          aria-label=${index ? copy.rightModel : copy.leftModel}
          ${ref((element) => {
            if (element instanceof HTMLSelectElement && element.value !== selectedValue) {
              element.value = selectedValue;
            }
          })}
          @change=${(event: Event) =>
            props.onSelect(index, (event.target as HTMLSelectElement).value)}
        >
          <option value="" ?selected=${!selectedValue}>
            ${index ? copy.rightPlaceholder : copy.leftPlaceholder}
          </option>
          ${selectedValue && !props.models.some((model) => model.value === selectedValue)
            ? html`<option value=${selectedValue} selected>${selectedValue}</option>`
            : nothing}
          ${props.models.map(
            (model) =>
              html`<option value=${model.value} ?selected=${model.value === selectedValue}>
                ${model.label}
              </option>`,
          )}
        </select>`;
    })}
  </span>`;
}

export function renderSideBySideComposer(props: SideBySideComposerProps) {
  const toggle = computeSideBySideToggleState(props);
  const hint = computeSideBySidePickHint(props.pick);
  return html`
    <button
      type="button"
      class="pinkie-sbs-toggle ${toggle.on ? "is-on" : ""}"
      aria-label=${copy.title}
      aria-pressed=${String(toggle.on)}
      title=${toggle.tip}
      data-pinkie-tooltip=${toggle.tip}
      ?disabled=${toggle.disabled}
      @click=${props.onToggle}
    >
      <svg class="pinkie-sbs-ic" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3.5" y="5" width="7.2" height="14" rx="1.8"></rect>
        <rect x="13.3" y="5" width="7.2" height="14" rx="1.8"></rect></svg
      ><span>${copy.title}</span>
    </button>
    ${props.armed
      ? html`<span class="pinkie-sbs-models ${hint.invalid ? "is-invalid" : ""}">
          ${renderSideBySidePicker(props)}<span class="pinkie-sbs-models__hint">${hint.text}</span>
        </span>`
      : nothing}
  `;
}

export function renderSideBySideEntryPicker(
  props: Pick<SideBySideComposerProps, "sessionKey" | "mode" | "models" | "pick" | "onSelect"> & {
    onStart: () => void;
    onCancel: () => void;
  },
) {
  return html`<section
    class="pinkie-sbs ${props.mode === "metre" ? "pinkie-sbs--metre" : ""}"
    role="region"
    aria-label=${copy.title}
    data-key=${props.sessionKey}
    data-phase="pick"
  >
    <p class="pinkie-sbs__lead">${copy.pickLead}</p>
    ${renderSideBySidePicker(props)}
    <button
      type="button"
      class="pinkie-sbs__btn pinkie-sbs__go"
      ?disabled=${!isValidModelPair(props.pick)}
      @click=${props.onStart}
    >
      ${copy.start}
    </button>
    <button type="button" class="pinkie-sbs__btn" @click=${props.onCancel}>${copy.cancel}</button>
  </section>`;
}
