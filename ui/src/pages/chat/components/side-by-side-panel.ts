import { html, nothing, type TemplateResult } from "lit";
import {
  SIDE_BY_SIDE_COPY as copy,
  SIDE_BY_SIDE_SIDES,
  formatSideBySideTotalUsageText,
  formatSideBySideUsageText,
  isSideBySideAdoptDisabled,
  isSideBySideDiscardDisabled,
  isSideBySideSideStopVisible,
  isSideBySideStopAllVisible,
  sideBySideFailureReason,
  sideBySideLostMessage,
  sideBySideModelLabel,
  sideBySidePanelPhase,
  sideBySideSideModel,
  sideBySideStatusLabel,
  sideBySideUsagePercent,
  sideBySideWords,
  type SideBySideSide,
  type SideBySideTexts,
  type SideBySideView,
} from "../side-by-side-helpers.ts";

export type SideBySidePanelProps = {
  sessionKey: string;
  mode: string;
  busy: boolean;
  view: SideBySideView;
  texts: SideBySideTexts;
  question?: string;
  names?: ReadonlyMap<string, string>;
  onAbort: (side?: SideBySideSide) => void;
  onAdopt: (side: SideBySideSide) => void;
  onDiscard: () => void;
  onDismiss: () => void;
};

export function renderSideBySidePanel(props: SideBySidePanelProps): TemplateResult {
  const { view } = props;
  const phase = sideBySidePanelPhase(view, false);
  const words = sideBySideWords(props.mode);
  return html`<section
    class="pinkie-sbs ${props.mode === "metre" ? "pinkie-sbs--metre" : ""}"
    role="region"
    aria-label=${copy.title}
    data-key=${props.sessionKey}
    data-phase=${phase}
  >
    ${phase === "lost"
      ? html`<p class="pinkie-sbs__lost">${sideBySideLostMessage(view)}</p>
          <button type="button" class="pinkie-sbs__btn" @click=${props.onDismiss}>
            ${copy.dismiss}
          </button>`
      : html`<div class="pinkie-sbs__head">
            <span class="pinkie-sbs__title">${copy.title}</span>
            ${props.question
              ? html`<span class="pinkie-sbs__ask">${props.question}</span>`
              : nothing}
            ${isSideBySideStopAllVisible(view)
              ? html`<button
                  type="button"
                  class="pinkie-sbs__btn pinkie-sbs__stop-all"
                  @click=${() => props.onAbort()}
                >
                  ${copy.stopAll}
                </button>`
              : nothing}
          </div>
          <div class="pinkie-sbs__cols">
            ${SIDE_BY_SIDE_SIDES.map((side, index) => {
              const info = view.sides?.[side];
              const status = info?.status || "running";
              const reason = sideBySideFailureReason(status, info?.error);
              const used = view.usage?.sides?.[side];
              const percent = sideBySideUsagePercent(
                used?.totalTokens,
                view.usage?.total?.totalTokens,
              );
              return html`<article class="pinkie-sbs__col" data-side=${side} data-status=${status}>
                <header class="pinkie-sbs__col-head">
                  <span class="pinkie-sbs__model"
                    >${sideBySideModelLabel(
                      sideBySideSideModel(view, side, index),
                      props.names,
                    )}</span
                  >
                  <span class="pinkie-sbs__state">${sideBySideStatusLabel(status)}</span>
                  ${isSideBySideSideStopVisible(phase, status)
                    ? html`<button
                        type="button"
                        class="pinkie-sbs__btn pinkie-sbs__stop"
                        @click=${() => props.onAbort(side)}
                      >
                        ${copy.stop}
                      </button>`
                    : nothing}
                </header>
                <div class="pinkie-sbs__text" data-side=${side}>${props.texts[side]}</div>
                ${reason ? html`<p class="pinkie-sbs__why">${reason}</p>` : nothing}
                <footer class="pinkie-sbs__col-foot">
                  ${used
                    ? html`<span class="pinkie-sbs__usage">${formatSideBySideUsageText(used)}</span
                        ><span class="pinkie-sbs__meter"
                          ><i style=${`width: ${percent}%`}></i
                        ></span>`
                    : nothing}
                  <button
                    type="button"
                    class="pinkie-sbs__btn pinkie-sbs__adopt"
                    ?disabled=${isSideBySideAdoptDisabled({ busy: props.busy, phase, status })}
                    @click=${() => props.onAdopt(side)}
                  >
                    ${words.adopt}
                  </button>
                </footer>
              </article>`;
            })}
          </div>
          <footer class="pinkie-sbs__foot">
            ${view.usage?.total
              ? html`<span class="pinkie-sbs__total"
                  >${formatSideBySideTotalUsageText(view.usage.total)}</span
                >`
              : nothing}
            <button
              type="button"
              class="pinkie-sbs__btn pinkie-sbs__discard"
              ?disabled=${isSideBySideDiscardDisabled({ busy: props.busy, phase })}
              @click=${props.onDiscard}
            >
              ${words.discard}
            </button>
          </footer>`}
  </section>`;
}
