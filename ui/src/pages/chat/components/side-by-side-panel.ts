/**
 * K6-8d native side-by-side comparison panel Lit component.
 *
 * Pure presentational re-implementation of the legacy injection's
 * `panelFor(key, s)` / `placePanel(pane, key)` (`laolao-side-by-side.js`):
 * renders the two-column comparison panel below a turn once a comparison
 * view exists, using the exact same DOM structure, class names and data
 * attributes as the legacy injection so `laolao-side-by-side.css` styles it
 * unmodified.
 *
 * Every status/label/enablement decision is delegated to the already-tested
 * pure helpers in `../side-by-side-helpers.ts`; this component only lays out
 * their results and forwards clicks to the host via `handlers`. No DOM
 * observers, no gateway calls, no storage access, no window globals live
 * here.
 *
 * Deliberately does not render the legacy "pick" phase (the inline model-pair
 * chooser shown before a comparison starts): the native controller requires
 * a pair to be armed before `startComparison`, so picking lives in the
 * composer toggle/model row, not in this panel.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";
import { property } from "lit/decorators.js";
import {
  formatSideBySideTotalUsageText,
  formatSideBySideUsageText,
  isSideBySideAdoptDisabled,
  isSideBySideDiscardDisabled,
  isSideBySideFailedStatus,
  isSideBySideSideStopVisible,
  isSideBySideStopAllVisible,
  SIDE_BY_SIDE_COPY,
  SIDE_BY_SIDE_SIDES,
  sideBySideFailureReason,
  sideBySideLostMessage,
  sideBySideModelLabel,
  sideBySideSideModel,
  sideBySideStatusLabel,
  sideBySideUsagePercent,
  type SideBySideSide,
  type SideBySideTexts,
  type SideBySideView,
  type SideBySideWords,
} from "../side-by-side-helpers.ts";

export type SideBySidePanelHandlers = {
  onStopAll: () => void;
  onStopSide: (side: SideBySideSide) => void;
  onAdopt: (side: SideBySideSide) => void;
  onDiscard: () => void;
  onDismissLost: () => void;
};

export type SideBySidePanelView = {
  key: string;
  metre: boolean;
  busy: boolean;
  question: string;
  view: SideBySideView;
  texts: SideBySideTexts;
  words: SideBySideWords;
  modelNames?: ReadonlyMap<string, string> | null;
};

export class SideBySidePanel extends LitElement {
  @property({ attribute: false }) view: SideBySidePanelView | null = null;
  @property({ attribute: false }) handlers: SideBySidePanelHandlers | null = null;

  override createRenderRoot() {
    return this;
  }

  private renderPanel(): TemplateResult | typeof nothing {
    const props = this.view;
    if (!props) {
      return nothing;
    }
    const { key, metre, busy, question, view, texts, words, modelNames } = props;
    const handlers = this.handlers;
    const classes = ["pinkie-sbs", metre ? "pinkie-sbs--metre" : ""].filter(Boolean).join(" ");

    if (view.phase === "lost") {
      return html`
        <section
          class=${classes}
          role="region"
          aria-label=${SIDE_BY_SIDE_COPY.title}
          data-key=${key}
          data-phase="lost"
        >
          <p class="pinkie-sbs__lost">${sideBySideLostMessage(view)}</p>
          <button class="pinkie-sbs__btn" type="button" @click=${() => handlers?.onDismissLost()}>
            ${SIDE_BY_SIDE_COPY.dismiss}
          </button>
        </section>
      `;
    }

    const usage = view.usage;
    const total = usage?.total?.totalTokens || 0;

    return html`
      <section
        class=${classes}
        role="region"
        aria-label=${SIDE_BY_SIDE_COPY.title}
        data-key=${key}
        data-phase=${view.phase ?? ""}
      >
        <div class="pinkie-sbs__head">
          <span class="pinkie-sbs__title">${SIDE_BY_SIDE_COPY.title}</span>
          ${question ? html`<span class="pinkie-sbs__ask">${question}</span>` : nothing}
          ${isSideBySideStopAllVisible(view)
            ? html`
                <button
                  class="pinkie-sbs__btn pinkie-sbs__stop-all"
                  type="button"
                  @click=${() => handlers?.onStopAll()}
                >
                  ${SIDE_BY_SIDE_COPY.stopAll}
                </button>
              `
            : nothing}
        </div>
        <div class="pinkie-sbs__cols">
          ${SIDE_BY_SIDE_SIDES.map((side, index) => {
            const info = view.sides?.[side] ?? {};
            const model = sideBySideSideModel(view, side, index);
            const sideName =
              side === "left" ? SIDE_BY_SIDE_COPY.leftModel : SIDE_BY_SIDE_COPY.rightModel;
            // Avoid repeating a raw model key when no display name is available.
            const displayName = modelNames?.get(model)?.trim();
            const columnName =
              displayName && displayName !== model ? `${sideName}：${displayName}` : sideName;
            const status = info.status || "running";
            const failed = isSideBySideFailedStatus(status);
            const used = usage?.sides?.[side];
            const usageText = formatSideBySideUsageText(used);
            return html`
              <article
                class="pinkie-sbs__col"
                data-side=${side}
                data-status=${status}
                aria-label=${columnName}
              >
                <header class="pinkie-sbs__col-head">
                  <span class="pinkie-sbs__model">${sideBySideModelLabel(model, modelNames)}</span>
                  <span class="pinkie-sbs__state">${sideBySideStatusLabel(status)}</span>
                  ${isSideBySideSideStopVisible(view.phase ?? "", status)
                    ? html`
                        <button
                          class="pinkie-sbs__btn pinkie-sbs__stop"
                          type="button"
                          aria-label=${`${SIDE_BY_SIDE_COPY.stop}，${columnName}`}
                          @click=${() => handlers?.onStopSide(side)}
                        >
                          ${SIDE_BY_SIDE_COPY.stop}
                        </button>
                      `
                    : nothing}
                </header>
                <div class="pinkie-sbs__text" data-side=${side}>${texts[side] || ""}</div>
                ${failed
                  ? html`<p class="pinkie-sbs__why">
                      ${sideBySideFailureReason(status, info.error)}
                    </p>`
                  : nothing}
                <footer class="pinkie-sbs__col-foot">
                  ${usageText
                    ? html`
                        <span class="pinkie-sbs__usage">${usageText}</span>
                        <span class="pinkie-sbs__meter"
                          ><i
                            style=${`width:${sideBySideUsagePercent(used?.totalTokens, total)}%`}
                          ></i
                        ></span>
                      `
                    : nothing}
                  <button
                    class="pinkie-sbs__btn pinkie-sbs__adopt"
                    type="button"
                    aria-label=${`${words.adopt}，${columnName}`}
                    ?disabled=${isSideBySideAdoptDisabled({ busy, phase: view.phase, status })}
                    @click=${() => handlers?.onAdopt(side)}
                  >
                    ${words.adopt}
                  </button>
                </footer>
              </article>
            `;
          })}
        </div>
        <footer class="pinkie-sbs__foot">
          ${usage?.total
            ? html`<span class="pinkie-sbs__total"
                >${formatSideBySideTotalUsageText(usage.total)}</span
              >`
            : nothing}
          <button
            class="pinkie-sbs__btn pinkie-sbs__discard"
            type="button"
            ?disabled=${isSideBySideDiscardDisabled({ busy, phase: view.phase })}
            @click=${() => handlers?.onDiscard()}
          >
            ${words.discard}
          </button>
        </footer>
      </section>
    `;
  }

  override render() {
    return this.renderPanel();
  }
}

if (!customElements.get("laolao-side-by-side-panel")) {
  customElements.define("laolao-side-by-side-panel", SideBySidePanel);
}
