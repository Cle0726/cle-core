// K8-3 scenario-mode rendering, split out of components/metre-app.ts (W0,
// K8-3 dispatch 12-07): the `render()` branch taken when `scenarioSnapshot`
// is set -- a fully separate path, driven by a static §5.3 scenario snapshot
// instead of a live gateway, for the PR-5 screenshot-acceptance harness
// (tools/pr-shots/metre-web-suite.mjs). See metre-app.ts's file header for
// the live-mode context these functions sit beside.
//
// These were private `MetreApp` methods; moved here as plain exported
// functions with explicit parameters (`snapshot`, `focusManager`, `model`)
// in place of implicit `this` access -- `focusManager` is the one piece of
// live component state the scenario render path still touches (engine-menu
// overlay layering, see metre-app.ts's "overlay" ShortcutRouter layer). No
// other behavior change: same markup, same call graph, same `data-testid`s.

import { html, nothing, type TemplateResult } from "lit";
import type { FocusManager } from "../a11y/index.js";
import type { ConnectionModel } from "../state/connection-state.js";
import "./offline/metre-offline-banner.js";
import "./topbar/metre-topbar.js";
import "./shell/index.js";
import type { HomeStageModel } from "./shell/index.js";
import "./thread/metre-timeline.js";
import "./engine-menu/metre-engine-menu.js";
import type { EngineMenuState } from "./engine-menu/engine-menu-state.js";
import "./approval/metre-approval-modal.js";
import "./approval/metre-ask-card.js";
import "./approval/metre-lock-gate.js";
import type { MetreLockStatus } from "./approval/metre-lock-controller.js";
import type { ApprovalQueue, ApprovalQueueItem } from "./approval/approval-queue-store.js";
import "./permissions/metre-perm-chips.js";
import "./workbench/metre-workbench-pane.js";
import "./usage-popover/metre-usage-popover.js";
import "./compare/metre-compare.js";
import type { CompareModel as RealCompareModel } from "../state/compare-state.js";
import "./diff/metre-diff-panel.js";
import {
  buildScenarioDiffText,
  stripTempoArrow,
  toShellRecapBarModel,
  toThreadTurnItem,
} from "../testing/scenario-app-adapter.js";
import type {
  TempoChipModel,
  EngineMenuModel,
  WorkbenchModel,
  ApprovalQueueModel,
  AskUserModel,
  EnsembleModel,
  CompareModel as ScenarioCompareModel,
  DiffModel,
  LockCurtainModel,
  ScenarioAppSnapshot,
} from "../testing/scenario-app-model.js";

export function renderScenario(
  snapshot: ScenarioAppSnapshot,
  focusManager: FocusManager,
  homeStageDefaultModel: HomeStageModel,
): TemplateResult {
  const connectionModel: ConnectionModel =
    snapshot.connectionState === "offline"
      ? { status: "offline", attempt: 0, nextRetryAt: null }
      : snapshot.connectionState === "reconnecting"
        ? { status: "reconnecting", attempt: 1, nextRetryAt: null }
        : { status: "online", attempt: 0, nextRetryAt: null };
  const voiceParts = snapshot.offline
    ? [
        {
          id: "voice-hint",
          label: snapshot.offline.voiceHintZh,
          playback: "idle",
          wasPlayingBeforeDisconnect: true,
        },
      ]
    : [];
  const openWorkbench = snapshot.workbench?.open ? snapshot.workbench : null;
  const hasBottomBar =
    snapshot.tempoChip !== null || snapshot.engineMenu !== null || snapshot.approvalQueue !== null;

  return html`
    <metre-offline-banner .model=${connectionModel} .voiceParts=${voiceParts}></metre-offline-banner>
    ${openWorkbench
      ? html`<div class="scenario-topbar">
          <metre-topbar
            data-testid="topbar"
            .sessionLabel=${openWorkbench.mainDialogTitleZh}
            sidebar-expanded
          ></metre-topbar>
        </div>`
      : nothing}
    <div class=${openWorkbench ? "layout layout--split" : "layout"}>
      <main class="stage">
        ${snapshot.recapBar
          ? html`<metre-recap-bar
              class="metre-recap"
              data-testid="month-recap"
              .model=${toShellRecapBarModel(snapshot.recapBar)}
            ></metre-recap-bar>`
          : nothing}
        ${renderScenarioStageBody(snapshot, focusManager, homeStageDefaultModel)}
        ${snapshot.offline
          ? html`<button
              type="button"
              class="offline-write-button"
              data-testid="offline-write-button"
              ?disabled=${snapshot.offline.writeButtonDisabled}
            >
              ${snapshot.offline.writeButtonLabelZh}
            </button>`
          : nothing}
        ${snapshot.approvalQueue ? renderScenarioApprovalDock(snapshot.approvalQueue) : nothing}
        ${hasBottomBar
          ? html`<div class="scenario-bar">
              ${renderScenarioTempoChip(snapshot.tempoChip)}
              ${renderScenarioEngineMenu(snapshot.engineMenu, focusManager)}
              ${snapshot.approvalQueue
                ? html`<metre-perm-chips
                    data-testid="perm-tray"
                    .gateway=${null}
                    .runtimePolicy=${null}
                  ></metre-perm-chips>`
                : nothing}
            </div>`
          : nothing}
      </main>
      ${openWorkbench
        ? html`<aside class="scenario-workbench" aria-label="工作台">
            ${renderScenarioWorkbenchPane(openWorkbench)}
          </aside>`
        : nothing}
    </div>
    ${snapshot.lockCurtain ? renderScenarioLockCurtain(snapshot.lockCurtain) : nothing}
  `;
}

function renderScenarioStageBody(
  snapshot: ScenarioAppSnapshot,
  focusManager: FocusManager,
  homeStageDefaultModel: HomeStageModel,
): TemplateResult {
  if (snapshot.turnItems.length > 0) {
    return html`<div class="scenario-timeline">
      <metre-timeline .items=${snapshot.turnItems.map(toThreadTurnItem)}></metre-timeline>
    </div>`;
  }
  if (snapshot.diff) {
    return html`<div class="scenario-diff">${renderScenarioDiff(snapshot.diff)}</div>`;
  }
  if (snapshot.compare) {
    return html`<div class="scenario-compare">${renderScenarioCompare(snapshot.compare)}</div>`;
  }
  if (snapshot.ensemble) {
    return renderScenarioEnsemble(snapshot);
  }
  if (snapshot.askUser) {
    return html`<div class="scenario-ask">${renderScenarioAskUser(snapshot.askUser)}</div>`;
  }
  return html`<metre-home-stage
    class="metre-stage"
    data-testid="metre-stage"
    .model=${{
      catStatus: "idle",
      guideText: snapshot.recapBar?.emptyStateHintZh ?? homeStageDefaultModel.guideText,
    }}
  ></metre-home-stage>`;
}

function renderScenarioTempoChip(model: TempoChipModel | null): TemplateResult | typeof nothing {
  if (!model) {
    return nothing;
  }
  return html`
    <div class="metre-tempo" data-testid="tempo-chip">
      <span data-testid="tempo-label">${stripTempoArrow(model.quietLabelZh)}</span>
      <span data-testid="tempo-arrow" aria-hidden="true">∨</span>
    </div>
  `;
}

function renderScenarioEngineMenu(
  model: EngineMenuModel | null,
  focusManager: FocusManager,
): TemplateResult | typeof nothing {
  if (!model) {
    return nothing;
  }
  const menuState: EngineMenuState = {
    engines: model.itemsZh.map((label, index) => ({
      id: `engine-${index}`,
      label,
      kind: "built-in",
      available: true,
      models: [],
    })),
    selectedEngineId: null,
    selectedModelId: null,
  };
  // The real clickable trigger button inside <metre-engine-menu>'s shadow
  // root already carries `data-testid="engine-chip"` and handles toggle +
  // #842 focus return. Do not mirror `data-testid="engine-chip"` or attach
  // a forwarding click handler on the host, which would recurse when the
  // inner button's composed click event bubbles back up.
  return html`
    <metre-engine-menu .focusManager=${focusManager} .menuState=${menuState}></metre-engine-menu>
  `;
}

function renderScenarioWorkbenchPane(model: WorkbenchModel): TemplateResult {
  const tabs = model.tabsZh.map((label, index) => ({
    id: `tab-${index}`,
    label,
    kind: "file" as const,
    dirty: false,
  }));
  return html`
    <metre-workbench-pane .tabs=${tabs} active-tab-id=${tabs[0]?.id ?? null}></metre-workbench-pane>
  `;
}

function renderScenarioApprovalDock(model: ApprovalQueueModel): TemplateResult {
  const primary: ApprovalQueueItem = {
    id: "scenario-primary",
    threadId: "",
    source: "exec_approval",
    state: "pending",
    createdAt: 0,
    payload: model.mainCardBodyZh,
    isDescendant: model.childSessionBadgeLabelZh.length > 0,
    childTitle: model.childSessionBadgeLabelZh || undefined,
  };
  const queued: ApprovalQueueItem[] = model.queuedCardTitlesZh.map((title, index) => ({
    id: `scenario-queued-${index}`,
    threadId: "",
    source: "exec_approval",
    state: "pending",
    createdAt: index + 1,
    payload: title,
    isDescendant: false,
  }));
  const queue: ApprovalQueue = { primary, queued };
  return html`
    <div class="scenario-approval-dock">
      <metre-approval-modal .queue=${queue} .controller=${null}></metre-approval-modal>
    </div>
  `;
}

function renderScenarioAskUser(model: AskUserModel): TemplateResult {
  return html`
    <metre-ask-card .question=${model.singleChoiceQuestionZh} .options=${model.singleChoiceOptionsZh}></metre-ask-card>
  `;
}

function renderScenarioEnsemble(snapshot: ScenarioAppSnapshot): TemplateResult {
  const model = snapshot.ensemble as EnsembleModel;
  const hasUsageColumn = model.columnsZh.length > 2;
  return html`
    <section class="ensemble-board" data-testid="ensemble-board">
      <table class="ensemble-table">
        <thead>
          <tr>
            ${model.columnsZh.map((col) => html`<th>${col}</th>`)}
          </tr>
        </thead>
        <tbody>
          ${snapshot.sessions.map(
            (session, index) => html`
              <tr>
                <td>${session.labelZh}</td>
                <td>${session.statusZh}</td>
                ${hasUsageColumn ? html`<td>${(index + 1) * 120} 词元</td>` : nothing}
              </tr>
            `,
          )}
        </tbody>
      </table>
      <metre-usage-popover .turns=${[]}></metre-usage-popover>
    </section>
  `;
}

function renderScenarioCompare(model: ScenarioCompareModel): TemplateResult {
  const compareModel: RealCompareModel = {
    sides: [
      { id: "a", label: model.leftColumnLabelZh, status: "complete", text: model.completionStateZh },
      { id: "b", label: model.rightColumnLabelZh, status: "complete", text: model.completionStateZh },
    ],
    resolution: null,
  };
  return html`<metre-compare .model=${compareModel}></metre-compare>`;
}

function renderScenarioDiff(model: DiffModel): TemplateResult {
  return html`<metre-diff-panel
    data-testid="diff-panel"
    .diffText=${buildScenarioDiffText(model)}
  ></metre-diff-panel>`;
}

function renderScenarioLockCurtain(model: LockCurtainModel): TemplateResult {
  const status: MetreLockStatus = {
    locked: true,
    required: true,
    unlocked: false,
    lockedUntil: Date.now() + model.cooldownRemainingSeconds * 1000,
    configured: true,
  };
  return html`<metre-lock-gate .status=${status} .controller=${null} .onCancel=${null} ?dismissible=${false}></metre-lock-gate>`;
}
