import { html } from "lit";
import { repeat } from "lit/directives/repeat.js";
import {
  buildDeepThinkRoleRows,
  deepThinkClock,
  type DeepThinkStatus,
  type DeepThinkStatusView,
  type DeepThinkWorkView,
  type DeepThinkWorkRow,
} from "../../pages/chat/deep-think-helpers.ts";

type Fields = Record<string, unknown>;
export const fields = (v: unknown): Fields =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : {};
export function statusView(
  status: DeepThinkStatus,
  view: DeepThinkStatusView,
  expanded: boolean,
  toggle: () => void,
  existingRoleKeys: readonly string[],
) {
  const { rows, retryNotice } = buildDeepThinkRoleRows(
    status.roles,
    status.failedChildren,
    status.workflow,
  );
  // The legacy reconciler only prepends the workflow kind. Surviving rows
  // stay in their original order, and new route/stage/role rows append.
  const remaining = new Map(rows.map((row) => [row.key, row]));
  const ordered: typeof rows = [];
  const take = (key: string) => {
    const row = remaining.get(key);
    if (row) {
      ordered.push(row);
      remaining.delete(key);
    }
  };
  if (status.workflow?.kindLabel) {
    take("workflow-kind");
  }
  existingRoleKeys.forEach(take);
  ordered.push(...remaining.values());
  return html`<button
      class="laolao-deep-think-status__summary"
      type="button"
      aria-expanded=${String(expanded)}
      @click=${toggle}
    >
      <span class="laolao-deep-think-status__pulse" aria-hidden="true"></span
      ><span class="laolao-deep-think-status__phase">${view.phaseLabel}</span>
      <span class="laolao-deep-think-status__count">${view.countLabel}</span
      ><span class="laolao-deep-think-status__chevron" aria-hidden="true">⌄</span>
    </button>
    <div class="laolao-deep-think-status__track" aria-hidden="true">
      <span
        data-progress=${String(view.progress)}
        style=${`transform:scaleX(${view.progress})`}
      ></span>
    </div>
    <div class="laolao-deep-think-status__details" ?hidden=${!expanded}>
      ${repeat(
        ordered,
        (r) => r.key,
        (r) =>
          html`<div class="laolao-deep-think-status__role" data-role=${r.key}>
            <span>${r.label}</span><span>${r.value}</span>
          </div>`,
      )}
      ${retryNotice ? html`<div class="laolao-deep-think-status__retry">${retryNotice}</div>` : ""}
    </div>`;
}
type Actions = { toggle(): void; stop(): void; select(row: DeepThinkWorkRow): void };
function icon(state: unknown) {
  return state === "running" ? "◌" : state === "failed" ? "!" : "✓";
}
function shortModel(ref: unknown) {
  return (
    String(ref ?? "")
      .split("/")
      .pop()
      ?.replace(/-(?:tiered|thinking|preview)$/i, "")
      .split("-")
      .map((s) =>
        /^(gpt|glm)$/i.test(s) ? s.toUpperCase() : s.charAt(0).toUpperCase() + s.slice(1),
      )
      .join(" ") ?? ""
  );
}
export function workView(
  model: DeepThinkWorkView,
  canStop: boolean,
  expanded: boolean,
  detailKey: string,
  detailText: string,
  actions: Actions,
) {
  const { rows } = model;
  return html`<button
      type="button"
      class="pinkie-work__pill"
      aria-expanded=${String(expanded)}
      @click=${actions.toggle}
    >
      <span class="pinkie-work__dot" aria-hidden="true">${icon(model.iconState)}</span
      ><span class="pinkie-work__title">${model.headline}</span>
      <span class="pinkie-work__count">${model.countLabel}</span
      ><span class="pinkie-work__time">${model.timeLabel}</span
      ><span class="pinkie-work__chevron" aria-hidden="true">⌃</span>
    </button>
    <div class="pinkie-work__card" ?hidden=${!expanded}>
      <div class="pinkie-work__head">
        <span>后台工作</span>
        <button class="pinkie-work__stop" type="button" ?hidden=${!canStop} @click=${actions.stop}>
          停止核对
        </button>
      </div>
      <div class="pinkie-work__rows" role="list">
        ${repeat(
          rows,
          (r) => r.key,
          (r) => html`<div
            role="listitem"
            data-key=${r.key}
            data-kind=${r.kind}
            data-id=${r.id}
            data-state=${r.state}
            data-has-output=${r.hasOutput ? "1" : "0"}
            class="pinkie-work__row"
            @click=${r.hasOutput ? () => actions.select(r) : undefined}
          >
            <span class="pinkie-work__state" aria-hidden="true">${icon(r.state)}</span
            ><span class="pinkie-work__main">
              ${r.hasOutput
                ? html`<button
                    type="button"
                    class="pinkie-work__name"
                    aria-expanded=${String(detailKey === r.key)}
                  >
                    ${r.title}${r.model ? " · " + shortModel(r.model) : ""}
                  </button>`
                : html`<span class="pinkie-work__name"
                    >${r.title}${r.model ? " · " + shortModel(r.model) : ""}</span
                  >`}
              <span class="pinkie-work__sum">${r.summary}</span></span
            ><span class="pinkie-work__clock"
              >${r.startedAt
                ? deepThinkClock((Number(r.endedAt) || Date.now()) - Number(r.startedAt))
                : ""}</span
            >
          </div>`,
        )}
      </div>
      <div class="pinkie-work__detail" ?hidden=${!detailKey}>${detailText}</div>
    </div>`;
}
