/**
 * K6-8d native side-by-side composer controls.
 *
 * Pure presentational re-implementation of the legacy injection's
 * `mountComposer(pane, key)` / `picker(key, pick, onChange)` composer-row
 * pieces (`laolao-side-by-side.js`): the toggle button and, once armed, the
 * two-model picker row placed next to it, using the exact same DOM
 * structure and class names (`.pinkie-sbs-toggle`, `.pinkie-sbs-models`,
 * `.pinkie-sbs-pick*`) as the legacy injection so `laolao-side-by-side.css`
 * continues to style it unmodified, and so `tray.ts`'s existing
 * `.pinkie-sbs-toggle` lookup (composer tool-tray collapsing) keeps working.
 *
 * Not a custom element: like `renderChatPrimaryActions`, this is a plain
 * render function meant to be inlined as a sibling inside the composer's
 * `.agent-chat__composer-actions` row. All status/label/enablement
 * decisions are delegated to the already-tested pure helpers in
 * `../side-by-side-helpers.ts`; this module only lays out their results and
 * forwards clicks/changes to the host via callback props. No DOM
 * observers, no gateway calls, no storage access, no window globals live
 * here.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import {
  computeSideBySidePickHint,
  SIDE_BY_SIDE_COPY,
  sideBySideModelLabel,
  sideBySideModelValueKey,
  type SideBySideModelOption,
  type SideBySideToggleState,
} from "../side-by-side-helpers.ts";

const SIDE_BY_SIDE_ICON_SVG =
  '<svg class="pinkie-sbs-ic" viewBox="0 0 24 24" aria-hidden="true">' +
  '<rect x="3.5" y="5" width="7.2" height="14" rx="1.8"/>' +
  '<rect x="13.3" y="5" width="7.2" height="14" rx="1.8"/></svg>';

export type SideBySidePickRowProps = {
  pick: readonly [string, string];
  options: readonly SideBySideModelOption[];
  modelNames?: ReadonlyMap<string, string> | null;
  /** Catalog values that exist but are unavailable: kept when already picked, never selectable. */
  unavailableValues?: readonly string[];
};

export type SideBySideComposerControlsProps = {
  toggleState: SideBySideToggleState;
  /** Null hides the model-pair row entirely (mirrors the legacy `!s?.armed` branch). */
  pickRow: SideBySidePickRowProps | null;
  onToggle: () => void;
  onPickChange: (index: 0 | 1, value: string) => void;
};

function renderSideBySidePickSelect(
  index: 0 | 1,
  row: SideBySidePickRowProps,
  onPickChange: (index: 0 | 1, value: string) => void,
): TemplateResult {
  const current = row.pick[index];
  const hasCurrentInCatalog = Boolean(current) && row.options.some((o) => o.value === current);
  const showsSyntheticOption = Boolean(current) && !hasCurrentInCatalog;
  // A value the catalog lists as unavailable is not an option: it only stays
  // visible (and selected) so the pick is not silently swapped for another model.
  // Matched on the normalized availability key (`sideBySideModelValueKey`), the same
  // key the model picker matches on, so a session value spelled with a legacy provider
  // alias or a different case is still recognized as the unavailable catalog entry.
  const currentUnavailable =
    Boolean(current) &&
    (row.unavailableValues ?? []).some(
      (value) => sideBySideModelValueKey(value) === sideBySideModelValueKey(current),
    );
  // Deliberately uses `?selected` on each <option> rather than a `.value`
  // property binding on the <select>: lit commits the select's own
  // attribute/property parts before the ChildParts that insert these
  // <option> elements on first render, so a `.value` binding would run
  // against an empty select and lose the selection.
  return html`
    <select
      class="pinkie-sbs-pick__select"
      aria-label=${index === 0 ? SIDE_BY_SIDE_COPY.leftModel : SIDE_BY_SIDE_COPY.rightModel}
      @change=${(event: Event) => {
        onPickChange(index, (event.target as HTMLSelectElement).value);
      }}
    >
      <option value="" ?selected=${!current}>
        ${index === 0 ? SIDE_BY_SIDE_COPY.leftPlaceholder : SIDE_BY_SIDE_COPY.rightPlaceholder}
      </option>
      ${showsSyntheticOption
        ? html`<option value=${current} ?selected=${true} ?disabled=${currentUnavailable}>
            ${sideBySideModelLabel(current, row.modelNames)}${currentUnavailable
              ? SIDE_BY_SIDE_COPY.unavailableSuffix
              : ""}
          </option>`
        : nothing}
      ${row.options.map(
        (option) =>
          html`<option value=${option.value} ?selected=${option.value === current}>
            ${option.label}
          </option>`,
      )}
    </select>
  `;
}

export function renderSideBySideComposerControls(
  props: SideBySideComposerControlsProps,
): TemplateResult {
  const { toggleState, pickRow } = props;
  const toggleClasses = ["pinkie-sbs-toggle", toggleState.on ? "is-on" : ""]
    .filter(Boolean)
    .join(" ");

  return html`
    <button
      class=${toggleClasses}
      type="button"
      ?disabled=${toggleState.disabled}
      aria-pressed=${String(toggleState.on)}
      aria-label=${SIDE_BY_SIDE_COPY.title}
      @click=${() => props.onToggle()}
    >
      ${unsafeHTML(SIDE_BY_SIDE_ICON_SVG)}<span>${SIDE_BY_SIDE_COPY.title}</span>
    </button>
    ${pickRow
      ? (() => {
          const hint = computeSideBySidePickHint(pickRow.pick);
          return html`
            <span class=${`pinkie-sbs-models${hint.invalid ? " is-invalid" : ""}`}>
              <span class="pinkie-sbs-pick">
                ${renderSideBySidePickSelect(0, pickRow, props.onPickChange)}
                <span class="pinkie-sbs-pick__vs">vs</span>
                ${renderSideBySidePickSelect(1, pickRow, props.onPickChange)}
              </span>
              <span class="pinkie-sbs-models__hint">${hint.text}</span>
            </span>
          `;
        })()
      : nothing}
  `;
}
