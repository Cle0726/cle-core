// K6: Metre approval card extras, migrated from super-pinkie
// ui/injections/laolao-metre-perm.js (P1 title, P4 "还有 N 处在等你批").
// The native card shows only the first queued item plus "N 个待处理"; in
// Metre the rest are listed inside the card, each with its own 允许一次 / 拒绝.
// (showModal makes the rest of the page inert, so the list has to live in
// the card.) Labels / expiry text are #538's metre-perm-controller, not here.
// While the legacy injection is still installed (window.PinkieMetrePerm) it
// paints these itself, so this stays out of the way to avoid a second list.
import { html, nothing, type TemplateResult } from "lit";
import type { ExecApprovalDecision, ExecApprovalRequest } from "../app/exec-approval.ts";
import { clip } from "../lib/metre-perm/index.ts";

export type MetreQueueRowState = { busy: boolean; error: string | null };

export type MetreQueueEnv = {
  root: { getAttribute(name: string): string | null } | null;
  legacyInstalled: boolean;
};

export function readMetreQueueEnv(): MetreQueueEnv {
  if (typeof document === "undefined") {
    return { root: null, legacyInstalled: false };
  }
  const legacy = (globalThis as { PinkieMetrePerm?: unknown }).PinkieMetrePerm;
  return { root: document.documentElement, legacyInstalled: Boolean(legacy) };
}

/** Metre mode and no legacy painter: the native card owns the extras. */
export function metreQueueActive(env: MetreQueueEnv): boolean {
  return !env.legacyInstalled && env.root?.getAttribute("data-laolao-mode") === "metre";
}

/** P1: Metre's plain-Chinese card title (legacy data-pk-title wording). */
export function metreApprovalTitle(active: ExecApprovalRequest): string {
  return active.kind === "plugin" ? "一个插件在等你批" : "要跑一条命令，等你批";
}

/** Row decisions: the request's own list, else the legacy default (no "always" here). */
export function metreRowDecisions(item: ExecApprovalRequest): readonly ExecApprovalDecision[] {
  const allowed = item.request.allowedDecisions;
  return allowed?.length ? allowed : ["allow-once", "deny"];
}

export function metreRowText(item: ExecApprovalRequest): string {
  return clip(metreRowFullText(item), 80);
}

/** Unclipped row text: the hover title, so a cut-off command can still be read in full. */
export function metreRowFullText(item: ExecApprovalRequest): string {
  return item.kind === "plugin" ? item.pluginTitle || "插件审批" : (item.request.command ?? "");
}

/** Session name as the sidebar shows it; falls back to the key's last segment. */
export function metreSessionName(
  sessionKey: string | null | undefined,
  lookup: (key: string) => string | null = sidebarSessionName,
): string {
  if (!sessionKey) {
    return "";
  }
  const named = lookup(sessionKey)?.trim();
  if (named) {
    return clip(named, 30);
  }
  return clip(sessionKey.split(":").pop() || sessionKey, 30);
}

function sidebarSessionName(key: string): string | null {
  if (typeof document === "undefined") {
    return null;
  }
  for (const row of document.querySelectorAll<HTMLElement>("[data-session-key]")) {
    if (row.dataset.sessionKey === key) {
      return row.querySelector(".sidebar-recent-session__name")?.textContent ?? null;
    }
  }
  return null;
}

export function metreRowError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return `没批成：${clip(message.trim() || "网关暂时没有回应，请稍后再试", 40)}`;
}

export function renderMetreApprovalQueue(
  rest: readonly ExecApprovalRequest[],
  rows: ReadonlyMap<string, MetreQueueRowState>,
  onDecide: (item: ExecApprovalRequest, decision: ExecApprovalDecision) => void,
  sessionName: (key: string | null | undefined) => string = metreSessionName,
): TemplateResult | typeof nothing {
  if (rest.length === 0) {
    return nothing;
  }
  return html`<section class="pk-perm-q" aria-label="其余在等你批的">
    <div class="pk-perm-q__head">还有 ${rest.length} 处在等你批</div>
    ${rest.map((item) => {
      const state = rows.get(item.id);
      const decisions = metreRowDecisions(item);
      const who = sessionName(item.request.sessionKey);
      return html`<div class="pk-perm-q__row" data-id=${item.id}>
        <div class="pk-perm-q__info">
          <code class="pk-perm-q__cmd" title=${metreRowFullText(item)}>${metreRowText(item)}</code>
          ${who ? html`<span class="pk-perm-q__who">${who}</span>` : nothing}
          ${state?.error
            ? html`<span class="pk-perm-q__err" role="alert">${state.error}</span>`
            : nothing}
        </div>
        <div class="pk-perm-q__acts">
          ${decisions.includes("allow-once")
            ? html`<button
                type="button"
                class="pk-perm-q__btn pk-perm-q__btn--yes"
                ?disabled=${state?.busy === true}
                @click=${() => onDecide(item, "allow-once")}
              >
                允许一次
              </button>`
            : nothing}
          ${decisions.includes("deny")
            ? html`<button
                type="button"
                class="pk-perm-q__btn"
                ?disabled=${state?.busy === true}
                @click=${() => onDecide(item, "deny")}
              >
                拒绝
              </button>`
            : nothing}
        </div>
      </div>`;
    })}
  </section>`;
}
