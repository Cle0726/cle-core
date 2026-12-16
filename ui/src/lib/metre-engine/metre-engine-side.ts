/**
 * K6 metre-engine (2/3) — sidebar labels for sessions handed to an external
 * engine (PLAN 3.3, 3.4). Native port of `sideRules` / `refreshSide` in
 * super-pinkie `ui/injections/laolao-metre-engine.js`: the sidebar rows are
 * rebuilt wholesale by the session list, so this never touches them; it
 * writes one stylesheet (`#pk-eng-side`) keyed by `data-session-key`, and
 * rebuilt rows pick the label up by themselves. Work Metre handed to an
 * engine reads 「引擎名 · 模型」; a running one gets a stripe in the accent.
 */

import type { Rpc } from "./metre-engine-store.ts";

export type SideSession = { name?: string; modelName?: string; task?: unknown; status?: string };

const cssString = (text: unknown) =>
  '"' +
  String(text ?? "")
    .replace(/[\r\n\f]+/g, " ")
    .replace(/["\\]/g, (ch) => "\\" + ch) +
  '"';
const familyName = (name: unknown) => String(name || "").split(" · ")[0];
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const modelShort = (name: unknown, engine: unknown) =>
  String(name || "").replace(
    new RegExp("^" + escapeRe(familyName(engine).split(" ")[0]) + "\\s+", "i"),
    "",
  );

export function sideRules(sessions: Record<string, SideSession> | null | undefined): string {
  const rules: string[] = [];
  for (const [key, row] of Object.entries(sessions || {})) {
    const sel = `html[data-laolao-mode="metre"] #laolao-session-manager .session-row-host[data-session-key=${cssString(key)}] .sidebar-recent-session__link`;
    const label = row.task
      ? [familyName(row.name), modelShort(row.modelName, row.name)].filter(Boolean).join(" · ")
      : row.name;
    rules.push(`${sel}::after{content:${cssString(label)}}`);
    if (row.task) {
      rules.push(`${sel}::after{max-width:10.5em}`);
    }
    if (row.task && row.status === "running") {
      rules.push(`${sel}::after{box-shadow:inset 2px 0 0 var(--metre-accent,#96681C)}`);
    }
  }
  return rules.join("\n");
}

export interface SideLabels {
  refresh(): Promise<void>;
  /** Refresh after `ms` (mode change / navigation, as the injection did). */
  soon(ms: number): void;
  dispose(): void;
}

export function createSideLabels(deps: {
  doc: Document;
  rpc: Rpc;
  isMetre: () => boolean;
  /** False while the legacy injection is on the page (it writes its own sheet). */
  active: () => boolean;
}): SideLabels {
  const { doc } = deps;
  let css: HTMLStyleElement | null = null;
  let text = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loading = false;
  let refreshPending = false;
  let disposed = false;
  const later = (ms: number) => {
    clearTimeout(timer);
    if (!disposed) {
      timer = setTimeout(() => void refresh(), ms);
    }
  };
  async function refresh() {
    clearTimeout(timer);
    timer = undefined;
    if (disposed) {
      return;
    }
    if (loading) {
      refreshPending = true;
      return;
    }
    if (!deps.active() || !deps.isMetre() || doc.hidden) {
      later(6000);
      return;
    }
    loading = true;
    let running = false;
    try {
      const reply = (await deps.rpc("pinkie.engines.sessions", {}, 15000)) as {
        sessions?: Record<string, SideSession>;
      };
      const sessions = reply?.sessions;
      running = Object.values(sessions || {}).some((row) => row.task && row.status === "running");
      const next = sideRules(sessions);
      if (next !== text && !disposed) {
        css ||= doc.head.appendChild(
          Object.assign(doc.createElement("style"), { id: "pk-eng-side" }),
        );
        css.textContent = text = next;
      }
    } catch {
      // No engine service: keep the last labels.
    } finally {
      loading = false;
    }
    // Keep a navigation timer scheduled during the read. If it already
    // fired, coalesce missed refreshes into one follow-up without overlap.
    if (refreshPending) {
      refreshPending = false;
      later(0);
    } else if (timer === undefined) {
      later(running ? 4000 : 15000);
    }
  }
  return {
    refresh,
    soon: later,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      css?.remove();
      css = null;
    },
  };
}
