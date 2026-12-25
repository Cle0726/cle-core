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
import { AsyncDirective } from "lit/async-directive.js";
import { directive, type ElementPart } from "lit/directive.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import {
  computeSideBySidePickHint,
  SIDE_BY_SIDE_COPY,
  SIDE_BY_SIDE_MESSAGES,
  SIDE_BY_SIDE_UNSUPPORTED_MESSAGE,
  sideBySideModelLabel,
  sideBySideModelValueKey,
  type SideBySideModelOption,
  type SideBySidePickHint,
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

// One id per rendered row, not per model or render. Only manage our own IDREF:
// a host can supply other descriptions before or after the picker is mounted.
class PickHintDescription extends AsyncDirective {
  private static nextId = 0;
  private id?: string;
  private element?: Element;
  private hint?: SideBySidePickHint;

  override update(part: ElementPart, [hint]: [SideBySidePickHint]) {
    this.element = part.element;
    return this.render(hint);
  }

  override render(hint: SideBySidePickHint) {
    this.hint = hint;
    this.sync();
    return nothing;
  }

  protected override disconnected() {
    this.sync();
  }

  protected override reconnected() {
    this.sync();
  }

  private sync() {
    const { element, hint } = this;
    if (!element || !hint) {
      return;
    }
    const visible = this.isConnected && Boolean(hint.text);
    if (visible && !this.id) {
      do {
        this.id = `pinkie-sbs-hint-${++PickHintDescription.nextId}`;
      } while (element.ownerDocument.getElementById(this.id));
    }
    const id = this.id;
    if (!id) {
      return;
    }
    if (visible && element.id !== id) {
      element.id = id;
    } else if (!visible && element.id === id) {
      element.removeAttribute("id");
    }
    const picks = element.previousElementSibling?.querySelectorAll(".pinkie-sbs-pick__select");
    picks?.forEach((pick, index) => {
      const describe = visible && (hint.invalid || index === 1);
      const tokens = pick.getAttribute("aria-describedby")?.split(/\s+/u).filter(Boolean) ?? [];
      if (describe === tokens.includes(id)) {
        return;
      }
      const next = describe ? [...tokens, id] : tokens.filter((token) => token !== id);
      if (next.length) {
        pick.setAttribute("aria-describedby", next.join(" "));
      } else {
        pick.removeAttribute("aria-describedby");
      }
    });
  }
}

const describePickHint = directive(PickHintDescription);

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

  const busyHint =
    toggleState.disabled &&
    (toggleState.why === SIDE_BY_SIDE_MESSAGES.BUSY ||
      toggleState.why === SIDE_BY_SIDE_MESSAGES.WAIT ||
      toggleState.why === SIDE_BY_SIDE_UNSUPPORTED_MESSAGE)
      ? toggleState.why
      : nothing;
  return html`
    <button
      class=${toggleClasses}
      type="button"
      ?disabled=${toggleState.disabled}
      aria-pressed=${String(toggleState.on)}
      aria-label=${SIDE_BY_SIDE_COPY.title}
      title=${busyHint}
      data-pinkie-tooltip=${busyHint}
      @click=${(event: MouseEvent) => {
        const button = event.currentTarget as HTMLButtonElement;
        // The native tray forwards via entry.node.click(), i.e. an
        // untrusted click. Keep its menu row focused; direct pointer or
        // keyboard activation restores the original composer focus on arm.
        const composer =
          event.isTrusted && !toggleState.on && !toggleState.disabled
            ? button
                .closest(".agent-chat__input")
                ?.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea")
            : null;
        props.onToggle();
        if (composer?.isConnected && !composer.disabled && composer.getClientRects().length) {
          composer.focus({ preventScroll: true });
        }
      }}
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
              <span class="pinkie-sbs-models__hint" ${describePickHint(hint)}>${hint.text}</span>
            </span>
          `;
        })()
      : nothing}
  `;
}
