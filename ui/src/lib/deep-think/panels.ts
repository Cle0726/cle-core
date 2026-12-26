import { render } from "lit";
import {
  computeDeepThinkStatusView,
  computeDeepThinkWorkView,
  DEEP_THINK_ACTIVE_REVIEW_PHASES,
  type DeepThinkWorkRow,
} from "../../pages/chat/deep-think-helpers.ts";
import { fields, statusView, workView } from "./panel-views.ts";
import "./panels.css";

type Options = {
  document: Document;
  session(): string;
  metre(): boolean;
  enabled(): boolean;
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
  adoptTier(value: unknown): void;
  publish(value: unknown): void;
  emit(type: string, detail: Record<string, unknown>): void;
  dock(): { track(slot: string, node: HTMLElement | null, force?: boolean): void } | undefined;
};

/** Status and work are separate, independently rate-limited projections of the same
 * session. Each async continuation captures the session *generation*, not just its key. */
export function createProgressPanels(options: Options) {
  const { document: doc } = options;
  let session = "",
    generation = 0,
    statusSeq = 0,
    workSeq = 0,
    detailSeq = 0;
  let statusPending = false,
    workPending = false,
    workNext = 0,
    statusFailures = 0,
    lastActive = 0;
  let status: Record<string, unknown> = {},
    work: Record<string, unknown> = {};
  let statusNode: HTMLElement | undefined, workNode: HTMLElement | undefined;
  let statusExpanded = false,
    workExpanded = false,
    detailKey = "",
    detailText = "",
    published = false;
  const completions = new Map<string, number>();
  const owns = () => Boolean(session && options.enabled() && options.session() === session);
  const canRender = (g: number) => g === generation && owns();
  const root = doc.documentElement;
  const pendingReads = new Set<() => void>();

  // Legacy sidebar RPC bounded these read-only status/detail requests. Native
  // RPC owners may not implement that timeout; don't indefinitely stall polling.
  function readPanel(
    method: "pinkie.deepThink.status" | "pinkie.work.status" | "pinkie.work.detail",
    params: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (callback: () => void) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        pendingReads.delete(cancel);
        callback();
      };
      const cancel = () => finish(() => reject(new Error("任务状态读取已失效")));
      const timer = setTimeout(cancel, timeoutMs);
      pendingReads.add(cancel);
      try {
        void options.request(method, params).then(
          (value) => finish(() => resolve(value)),
          (error) => finish(() => reject(error)),
        );
      } catch (error) {
        finish(() => reject(error));
      }
    });
  }

  function reset(key = "") {
    generation++;
    for (const cancel of pendingReads) {
      cancel();
    }
    session = key;
    statusSeq++;
    workSeq++;
    detailSeq++;
    statusPending = workPending = statusExpanded = workExpanded = false;
    workNext = lastActive = statusFailures = 0;
    status = {};
    work = {};
    detailKey = detailText = "";
    if (workNode) {
      options.dock()?.track("work", null);
      root.removeAttribute("data-pinkie-work");
    }
    statusNode?.remove();
    workNode?.remove();
    statusNode = workNode = undefined;
    if (published) {
      options.publish(null);
      published = false;
    }
  }
  function section(id: string) {
    const node = doc.createElement("section");
    node.id = id;
    node.dataset.nativeDeepThink = "";
    node.dataset.sessionKey = session;
    node.setAttribute("aria-live", "polite");
    doc.body.append(node);
    return node;
  }
  function position() {
    if (!owns()) {
      return;
    }
    const actions = doc.querySelector<HTMLElement>(".agent-chat__composer-actions");
    const shell =
      actions?.closest<HTMLElement>(".agent-chat__input, .agent-chat__composer-shell") ?? actions;
    if (!shell) {
      return;
    }
    const width = doc.defaultView?.innerWidth ?? root.clientWidth;
    const pin = (node: HTMLElement, ceiling: number, left: number) => {
      node.style.left = `${Math.max(12, Math.min(left, width - node.offsetWidth - 12))}px`;
      node.style.top = `${Math.max(12, ceiling - node.offsetHeight)}px`;
    };
    if (statusNode && !statusNode.hidden && actions) {
      const rect = actions.getBoundingClientRect();
      pin(statusNode, rect.top - 9, rect.right - statusNode.offsetWidth);
    }
    if (!workNode || workNode.hidden) {
      return;
    }
    const dock = options.dock();
    if (!options.metre() && dock) {
      dock.track("work", workNode, true);
      return;
    }
    workNode.style.removeProperty("width");
    const rect = shell.getBoundingClientRect();
    workNode.style.maxWidth = `${Math.max(120, Math.min(340, rect.width - 16, width - 24))}px`;
    const left = options.metre() ? rect.left + 8 : rect.right - workNode.offsetWidth;
    const pane = shell.closest(".chat-pane, .agent-chat") ?? shell.parentElement;
    let ceiling = rect.top - 8;
    for (const overlap of [
      ...(pane?.querySelectorAll<HTMLElement>(".chat-new-messages") ?? []),
      ...doc.querySelectorAll<HTMLElement>(".pk-run"),
    ]) {
      if (overlap.hidden || doc.defaultView?.getComputedStyle(overlap).visibility === "hidden") {
        continue;
      }
      const box = overlap.getBoundingClientRect();
      if (
        box.width &&
        box.height &&
        left < box.right + 8 &&
        left + workNode.offsetWidth > box.left - 8
      ) {
        ceiling = Math.min(ceiling, box.top - 10);
      }
    }
    const card = workNode.querySelector<HTMLElement>(".pinkie-work__card");
    const pill = workNode.querySelector(".pinkie-work__pill");
    if (card && !card.hidden) {
      card.style.maxHeight = `${Math.max(40, ceiling - (pill?.getBoundingClientRect().height ?? 0) - 24)}px`;
    }
    pin(workNode, ceiling, left);
  }
  function paintStatus() {
    if (!owns()) {
      return;
    }
    const view = computeDeepThinkStatusView(status);
    if (!view.visible) {
      if (statusNode) {
        statusNode.hidden = true;
      }
      return;
    }
    statusNode ??= section("laolao-deep-think-status");
    statusNode.dataset.phase = view.phase;
    statusNode.dataset.tier = String(status.tier ?? "");
    statusNode.classList.toggle("is-active", view.isActive);
    statusNode.classList.toggle("is-expanded", statusExpanded);
    statusNode.hidden = false;
    const existingRoleKeys = Array.from(
      statusNode.querySelectorAll<HTMLElement>(".laolao-deep-think-status__role"),
      (row) => row.dataset.role ?? "",
    );
    render(
      statusView(
        status,
        view,
        statusExpanded,
        () => {
          if (!owns()) {
            return;
          }
          statusExpanded = !statusExpanded;
          paintStatus();
          position();
        },
        existingRoleKeys,
      ),
      statusNode,
    );
  }
  function paintWork() {
    if (!owns() || work.sessionKey !== session) {
      return;
    }
    const model = computeDeepThinkWorkView(
      work,
      Date.now(),
      { lastActiveAt: lastActive, expanded: workExpanded },
      options.metre() ? "metre" : "chat",
    );
    lastActive = model.lastActiveAt;
    const { visible } = model;
    const review = fields(work.reasoning);
    const canStop = DEEP_THINK_ACTIVE_REVIEW_PHASES.has(String(review.phase));
    if (!visible && !workNode) {
      return;
    }
    workNode ??= section("pinkie-work-panel");
    workNode.hidden = !visible;
    root.toggleAttribute("data-pinkie-work", visible);
    if (!visible) {
      workExpanded = false;
      detailKey = "";
      options.dock()?.track("work", null);
      return;
    }
    if (detailKey && !model.rows.some((r) => r.key === detailKey)) {
      detailKey = "";
      detailSeq++;
    }
    workNode.classList.toggle("is-active", model.active);
    workNode.classList.toggle("is-expanded", workExpanded);
    render(
      workView(model, canStop, workExpanded, detailKey, detailText, {
        toggle() {
          if (!owns()) {
            return;
          }
          workExpanded = !workExpanded;
          if (!workExpanded) {
            detailKey = "";
            detailSeq++;
          }
          paintWork();
          position();
        },
        stop() {
          if (!owns() || !canStop) {
            return;
          }
          const params = {
            sessionKey: session,
            requestId: typeof review.requestId === "string" ? review.requestId : "",
          };
          doc.dispatchEvent(new CustomEvent("pinkie:reasoning-cancel", { detail: params }));
          void options.request("pinkie.reasoning.cancel", params).catch(() => {});
        },
        select(row) {
          void selectDetail(row);
        },
      }),
      workNode,
    );
  }
  async function selectDetail(row: DeepThinkWorkRow) {
    if (!owns() || !workExpanded || !row.hasOutput) {
      return;
    }
    const seq = ++detailSeq,
      g = generation;
    detailKey = detailKey === row.key ? "" : row.key;
    detailText = "读取中…";
    paintWork();
    position();
    if (!detailKey) {
      return;
    }
    try {
      const reply = fields(
        await readPanel(
          "pinkie.work.detail",
          { sessionKey: session, kind: row.kind, id: row.id },
          10_000,
        ),
      );
      if (!canRender(g) || seq !== detailSeq || detailKey !== row.key) {
        return;
      }
      detailText =
        reply.sessionKey !== session
          ? "暂时读不到结果"
          : !reply.found
            ? "这一项的结果已经清理掉了"
            : typeof reply.output === "string" && reply.output
              ? reply.output
              : "（没有内容）";
    } catch {
      if (!canRender(g) || seq !== detailSeq || detailKey !== row.key) {
        return;
      }
      detailText = "暂时读不到结果";
    }
    paintWork();
    position();
  }
  async function refreshStatus(g: number) {
    const seq = ++statusSeq;
    statusPending = true;
    try {
      const value = fields(
        await readPanel("pinkie.deepThink.status", { sessionKey: session }, 8000),
      );
      if (!canRender(g) || seq !== statusSeq) {
        return;
      }
      statusFailures = 0;
      status = value;
      if (status.active && status.tier) {
        options.adoptTier(status.tier);
      }
      const endedAt = Number(status.endedAt) || 0;
      if (!status.active && status.complete && endedAt && completions.get(session) !== endedAt) {
        completions.set(session, endedAt);
        options.emit("pinkie:tier-complete", { sessionKey: session, endedAt });
      }
      paintStatus();
      position();
    } catch {
      if (canRender(g) && seq === statusSeq && ++statusFailures >= 3) {
        status = {};
        if (statusNode) {
          statusNode.hidden = true;
        }
      }
    } finally {
      if (g === generation && seq === statusSeq) {
        statusPending = false;
      }
    }
  }
  async function refreshWork(g: number) {
    const seq = ++workSeq;
    workPending = true;
    try {
      const value = fields(await readPanel("pinkie.work.status", { sessionKey: session }, 8000));
      if (!canRender(g) || seq !== workSeq) {
        return;
      }
      if (value.sessionKey !== session) {
        workNext = Date.now() + 5000;
        return;
      }
      work = value;
      options.publish(value);
      published = true;
      paintWork();
      position();
      workNext = Date.now() + (workNode && !workNode.hidden ? 900 : 2500);
    } catch {
      if (canRender(g) && seq === workSeq) {
        workNext = Date.now() + 5000;
      }
    } finally {
      if (g === generation && seq === workSeq) {
        workPending = false;
      }
    }
  }
  function refresh(force = false, kind: "both" | "status" | "work" = "both") {
    const key = options.enabled() ? options.session() : "";
    if (key !== session) {
      reset(key);
    }
    if (!session || doc.hidden || session.includes(":subagent:")) {
      return;
    }
    const now = Date.now();
    // The caller supplies the independent legacy 900ms status tick. Do not
    // measure another 900ms from RPC completion: the next beat would be skipped.
    if (kind !== "work" && !statusPending) {
      void refreshStatus(generation);
    }
    if (kind !== "status" && !workPending && (force || now >= workNext)) {
      void refreshWork(generation);
    }
    if (kind !== "status") {
      position();
    }
  }
  return {
    refresh,
    position,
    reset,
    active: () => owns() && status.active === true,
    disarmed(key: string) {
      if (session === key) {
        statusSeq++;
        statusPending = false;
        status = {};
        if (statusNode) {
          statusNode.hidden = true;
        }
      }
    },
  };
}
