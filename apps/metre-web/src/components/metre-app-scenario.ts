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
import { buildSessionTree } from "../state/session-tree-store.js";
import type { SessionRow } from "../transport/rpc-types.js";
import "./offline/metre-offline-banner.js";
import "./topbar/metre-topbar.js";
import "./shell/index.js";
import type { HomeStageModel } from "./shell/index.js";
import "./shell/metre-live-layout.js";
import type { SplitMode } from "./shell/metre-live-layout.js";
import "./sidebar/metre-sidebar-panel.js";
import "./composer/metre-composer-bar.js";
import "./composer/metre-tempo-chip.js";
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
import "./ensemble/metre-ensemble-board.js";
import { projectLiveEnsembleBoardModel } from "./ensemble/board-projection.js";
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
  FullShellComposerEngine,
  FullShellModel,
  FullShellSessionRow,
  ScenarioAppSnapshot,
} from "../testing/scenario-app-model.js";

/** Maps `FullShellModel.sidebarRows` (the scenario-mode minimal, DOM-free
 * mirror of the real session shape -- `scenario-app-model.ts` never imports
 * `SessionRow` itself, see that file's header) onto real `SessionRow[]`, so
 * `mw-split-board`'s complete-shell render can feed `buildSessionTree` --
 * the exact same pure sidebar-tree builder `metre-app.ts`'s `renderLive()`
 * uses -- instead of a second, scenario-only tree builder. */
function mapFullShellSessions(rows: readonly FullShellSessionRow[]): SessionRow[] {
  return rows.map((row) => ({
    key: row.key,
    label: row.labelZh,
    parentSessionKey: row.parentKey ?? undefined,
    hasActiveRun: row.hasActiveRun,
  }));
}

export function renderScenario(
  snapshot: ScenarioAppSnapshot,
  focusManager: FocusManager,
  homeStageDefaultModel: HomeStageModel,
  splitMode: SplitMode,
): TemplateResult {
  const connectionModel: ConnectionModel =
    snapshot.connectionState === "offline"
      ? { status: "offline", attempt: 0, nextRetryAt: null }
      : snapshot.connectionState === "reconnecting"
        ? { status: "reconnecting", attempt: 1, nextRetryAt: null }
        : { status: "online", attempt: 0, nextRetryAt: null };
  if (snapshot.fullShell) {
    // `mw-split-board` only -- assembles the real three-column
    // `<metre-live-layout>` shell instead of this function's own
    // `.scenario-*` markup below (see `renderFullShellScenario`'s header).
    return renderFullShellScenario(snapshot, connectionModel, splitMode, focusManager);
  }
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

/** `mw-split-board` only (see `renderScenario`'s early-return above):
 * assembles the genuine three-column `<metre-live-layout>` shell -- real
 * sidebar tree, real `<metre-timeline>`, real composer dock, and the
 * workbench pane via the dedicated `renderFullShellSummaryPane` helper --
 * instead of this file's separate `.scenario-*` markup every other scenario
 * still renders. `snapshot.workbench` is guaranteed non-null here: the
 * exactly-one-slot-populated contract (scenario-app-model.test.ts) ties
 * `fullShell` and `workbench` to the same single scenario id. `splitMode`
 * is threaded in from `metre-app.ts`'s own live `matchMedia` subscription
 * (registered unconditionally in `connectedCallback`, not gated by
 * live/scenario mode) rather than re-deriving a second responsive
 * breakpoint decision here. */
function renderFullShellScenario(
  snapshot: ScenarioAppSnapshot,
  connectionModel: ConnectionModel,
  splitMode: SplitMode,
  focusManager: FocusManager,
): TemplateResult {
  const fullShell = snapshot.fullShell as FullShellModel;
  const workbench = snapshot.workbench as WorkbenchModel;
  const roots = buildSessionTree(mapFullShellSessions(fullShell.sidebarRows));
  return html`
    <metre-offline-banner .model=${connectionModel}></metre-offline-banner>
    <metre-live-layout class="live-shell" .splitMode=${splitMode} sidebar-open workbench-open>
      <metre-topbar
        slot="topbar"
        .sessionLabel=${workbench.mainDialogTitleZh}
        ?sidebar-expanded=${splitMode !== "overlay"}
      ></metre-topbar>
      <metre-sidebar-panel
        slot="sidebar"
        .roots=${roots}
        .selectedKey=${fullShell.selectedKey}
      ></metre-sidebar-panel>
      <div slot="stage">
        <metre-timeline .items=${fullShell.turnItems.map(toThreadTurnItem)}></metre-timeline>
      </div>
      <div slot="composer" class="composer-dock">
        <metre-composer-bar
          .value=${fullShell.composerDraftZh}
          usage-ratio=${fullShell.composerUsageRatio}
          connection-state=${connectionModel.status === "online" ? "online" : "offline"}
        >
          ${fullShell.composerEngine
            ? html`<metre-engine-menu
                slot="leading"
                .focusManager=${focusManager}
                .menuState=${fullShellEngineMenuState(fullShell.composerEngine)}
              ></metre-engine-menu>`
            : nothing}
          <metre-tempo-chip slot="tempo"></metre-tempo-chip>
        </metre-composer-bar>
      </div>
      <div slot="workbench" class="scenario-workbench-slot">
        ${renderFullShellSummaryPane(workbench)}
      </div>
    </metre-live-layout>
  `;
}

/** Display-only engine menu state for a full-shell scenario's composer pick. */
function fullShellEngineMenuState(engine: FullShellComposerEngine): EngineMenuState {
  return {
    engines: [
      {
        id: engine.engineId,
        label: engine.engineLabel,
        kind: "built-in",
        available: true,
        models: [{ id: engine.modelId, label: engine.modelLabel }],
      },
    ],
    selectedEngineId: engine.engineId,
    selectedModelId: engine.modelId,
  };
}

/** `renderFullShellScenario`'s third column only -- deliberately does NOT
 * reuse `renderScenarioWorkbenchPane` (still used by the narrow/floating
 * `.scenario-workbench` path elsewhere in this file, for `mw-engine-menu-esc`
 * etc., left untouched here per CLAUDE.md's one-patch rule). That shared
 * helper builds a two-tab switcher whose first tab duplicates "主对话"
 * (`mainDialogTitleZh`) -- harmless in the narrow/floating scenarios where
 * the main dialog and summary never share a column, but in this dock
 * three-column shell the main dialog already owns its own column, so a tab
 * that switches back to it inside the summary column is redundant and,
 * since it's the default-active tab, hides the summary content behind an
 * empty `<metre-workbench-pane>` default slot (the `<metre-workbench-pane>`
 * tab/content contract only paints the slot while a tab is selected;
 * selecting the "主对话" tab leaves it empty by design, which is the whole
 * bug: a screenshot of this column was never anything but an empty tab
 * shell).
 *
 * VP-BOARD (12-07 gap fix): a bare `<h3>`/`<p>`/browser-default `<button>`
 * used to stand in for the docked score panel here, which is why every past
 * screenshot of this column showed only a title line and a plain "展开总谱"
 * button -- nothing like the real-machine baseline's full skeleton (2x2
 * stat card + five section cards, each with its own "暂无..." empty state).
 * `<metre-ensemble-board>` already renders exactly that skeleton (see its
 * own file header) and is already wired the same way in live mode
 * (`metre-app.ts`'s `renderWorkbenchSlot`'s "score" case) -- this reuses it
 * here instead of fabricating a second skeleton. Fed the empty model via
 * `projectLiveEnsembleBoardModel(null)` (not any of `FullShellModel`'s
 * sidebar/turn data) because `mw-split-board`'s own coverage note
 * (`scenarios.ts`) calls for the summary to show "zero demo/placeholder
 * data" -- the board's empty-state skeleton is the correct render, not a
 * fabricated voice list. `model.dockedLabelZh` still labels the single tab;
 * `floatingLabelZh`/`navToggleLabelZh`/`navToggleHittable` stay on
 * `WorkbenchModel` (still asserted by `scenario-app-model.test.ts`) but are
 * no longer rendered here -- the real board has no floating/toggle affordance
 * of its own, matching the baseline. */
function renderFullShellSummaryPane(model: WorkbenchModel): TemplateResult {
  const tabId = "tab-summary";
  return html`
    <metre-workbench-pane
      .tabs=${[{ id: tabId, label: model.dockedLabelZh, kind: "file" as const, dirty: false }]}
      active-tab-id=${tabId}
    >
      <div class="scenario-summary-body" data-testid="scenario-summary-body">
        <metre-ensemble-board .model=${projectLiveEnsembleBoardModel(null)}></metre-ensemble-board>
      </div>
    </metre-workbench-pane>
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
      // Coordinator 12:5x: Metre never shows the scenario emptyStateHintZh.
      guideText: homeStageDefaultModel.guideText,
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
