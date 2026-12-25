import {
  isCancellableReviewPhase,
  isIdleReviewPhase,
  isTerminalReviewPhase,
  reviewDismissDelayMs,
  reviewPollDelayMs,
  reviewStatusText,
  type ReviewStatus,
} from "../../lib/reasoning-review/text.ts";
// Explicit authenticated gateway preflight, replacing the legacy sidebar socket interception.
type ReasoningGateway = { request(method: string, params?: unknown): Promise<unknown> };
type EffortChoice = { tier?: string; backend?: string; model?: string };
type Prepared = {
  prepared?: boolean;
  mode?: string;
  model?: string;
  thinkingLevel?: string;
  recipe?: { kind?: string };
};
type ReviewTicket = { requestId: string; tier: string };
type Job = { requestId: string; cancel(): void; dismiss?(): void };
const reviews = new WeakMap<ReasoningGateway, Map<string, Job>>();
const jobs = new WeakMap<ReasoningGateway, Map<string, Job>>();
const SESSION = /^agent:(main|project|thinking|learning|unrestricted|metre):/;
const LEVELS = new Set([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "adaptive",
  "max",
  "ultra",
]);

function storage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function readChoice(raw: string | null): EffortChoice | null {
  try {
    const choice = JSON.parse(raw ?? "null");
    return choice && typeof choice === "object" ? choice : null;
  } catch {
    return null;
  }
}
function progress(detail: Record<string, unknown>): void {
  if (typeof document !== "undefined") {
    document.dispatchEvent(new CustomEvent("pinkie:reasoning-preparing", { detail }));
  }
}

export function cancelReasoningPreparation(client: ReasoningGateway, sessionKey: string): void {
  jobs.get(client)?.get(sessionKey)?.cancel();
  reviews.get(client)?.get(sessionKey)?.cancel();
}

function deadline<T>(promise: Promise<T>, ms: number, cancellation?: Promise<never>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    ...(cancellation ? [cancellation] : []),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("增强推演请求超时")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export function prepareReasoningSend(
  client: ReasoningGateway,
  sessionKey: string,
  requestId: string,
  message: string,
  isCurrent: () => boolean = () => true,
): Promise<ReviewTicket | undefined> | undefined {
  if (
    !SESSION.test(sessionKey) ||
    /:subagent:/i.test(sessionKey) ||
    (typeof document !== "undefined" && document.querySelector('script[src*="laolao-sidebar.js"]'))
  ) {
    return;
  }
  const choiceKey = `pinkie:effort-choice:v1:${sessionKey}`;
  const raw = storage(choiceKey);
  const choice = readChoice(raw);
  const legacy = storage(`laolao:reasoning-enhance:v1:${sessionKey}`);
  const tier =
    legacy === "max" || legacy === "ultra"
      ? legacy
      : choice?.tier === "adaptive" || (choice?.backend && choice.backend !== choice.tier)
        ? choice?.tier
        : undefined;
  const text = message.trim();
  if (!tier || !LEVELS.has(tier) || !text || text.startsWith("/")) {
    return;
  }
  const enhanced = tier === "max" || tier === "ultra";
  if (text.length > 12_000) {
    if (enhanced) {
      throw new Error("消息太长，增强推演没有启动；请缩短或先关闭增强档位");
    }
    return;
  }
  return runPreparation(
    client,
    sessionKey,
    requestId,
    text,
    tier,
    enhanced,
    choiceKey,
    raw,
    choice,
    isCurrent,
  );
}
async function runPreparation(
  client: ReasoningGateway,
  sessionKey: string,
  requestId: string,
  text: string,
  tier: string,
  enhanced: boolean,
  choiceKey: string,
  raw: string | null,
  choice: EffortChoice | null,
  isCurrent: () => boolean,
): Promise<ReviewTicket | undefined> {
  let cancelled = false;
  let rejectCancel!: (error: Error) => void;
  const cancellation = new Promise<never>((_, reject) => {
    rejectCancel = reject;
  });
  const cancel = () => {
    if (cancelled) {
      return;
    }
    cancelled = true;
    rejectCancel(new Error("增强推演已取消"));
    void client.request("pinkie.reasoning.cancel", { sessionKey, requestId }).catch(() => {});
  };
  const bySession = jobs.get(client) ?? new Map<string, Job>();
  jobs.set(client, bySession);
  bySession.get(sessionKey)?.cancel();
  const job = { requestId, cancel };
  bySession.set(sessionKey, job);
  const onCancel = (event: Event) => {
    const detail = (event as CustomEvent<{ sessionKey?: string; requestId?: string }>).detail;
    if (
      detail?.sessionKey === sessionKey &&
      (!detail.requestId || detail.requestId === requestId)
    ) {
      cancel();
    }
  };
  const onSessionSelected = (event: Event) => {
    const selected = (event as CustomEvent<{ sessionKey?: string }>).detail?.sessionKey;
    if (selected && selected !== sessionKey) {
      cancel();
    }
  };
  window.addEventListener("pinkie:session-selected", onSessionSelected);
  document.addEventListener("pinkie:reasoning-cancel", onCancel);
  progress({ active: true, sessionKey, requestId, tier });
  const checkCurrent = () => {
    if (cancelled || !isCurrent()) {
      throw new Error("增强推演已取消");
    }
  };
  try {
    let prepared: Prepared | undefined;
    try {
      prepared = (await deadline(
        client.request("pinkie.reasoning.prepare", {
          sessionKey,
          requestId,
          level: tier,
          tier,
          message: text,
        }),
        30_000,
        cancellation,
      )) as Prepared | undefined;
    } catch (error) {
      if (enhanced || cancelled || !isCurrent()) {
        throw error;
      }
    }
    checkCurrent();
    if (enhanced && !prepared?.prepared) {
      throw new Error("交付验收没有开启");
    }
    if (prepared?.model || (prepared?.recipe?.kind === "adaptive" && prepared.thinkingLevel)) {
      try {
        await deadline(
          client.request("sessions.patch", {
            key: sessionKey,
            agentId: sessionKey.split(":")[1],
            thinkingLevel: prepared.thinkingLevel,
            ...(prepared.model ? { model: prepared.model } : {}),
          }),
          15_000,
          cancellation,
        );
        checkCurrent();
        if (choice && storage(choiceKey) === raw) {
          try {
            localStorage.setItem(
              choiceKey,
              JSON.stringify({
                ...choice,
                backend: prepared.thinkingLevel,
                ...(prepared.model ? { model: prepared.model } : {}),
              }),
            );
          } catch {
            /* unavailable storage does not invalidate a confirmed route */
          }
        }
      } catch (error) {
        if (prepared.model || cancelled || !isCurrent()) {
          throw error;
        }
      }
    }
    checkCurrent();
    return prepared?.prepared && prepared.mode === "delivery-review"
      ? { requestId, tier }
      : undefined;
  } catch (error) {
    // Preparation may have succeeded even if its transport failed; never leave
    // a stale enhanced/endpoint registration behind after rejecting the send.
    if (!cancelled) {
      void client.request("pinkie.reasoning.cancel", { sessionKey, requestId }).catch(() => {});
    }
    throw error;
  } finally {
    if (bySession.get(sessionKey) === job) {
      bySession.delete(sessionKey);
    }
    document.removeEventListener("pinkie:reasoning-cancel", onCancel);
    window.removeEventListener("pinkie:session-selected", onSessionSelected);
    progress({ active: false, sessionKey, requestId });
  }
}

// Post-send review status belongs to the accepted turn only. Never allow a
// previous timer or a late response to publish after replacement or a switch.
export function watchReasoningReview(
  client: ReasoningGateway,
  sessionKey: string,
  message: string,
  ticket: ReviewTicket | undefined,
  isCurrent: () => boolean,
): void {
  if (
    !SESSION.test(sessionKey) ||
    /:subagent:/i.test(sessionKey) ||
    !message.trim() ||
    message.trim().startsWith("/") ||
    typeof document === "undefined" ||
    document.querySelector('script[src*="laolao-sidebar.js"]')
  ) {
    return;
  }
  const workTier = storage(`laolao:deep-think-tier:${sessionKey}`);
  const review =
    ticket ??
    (workTier && ["boost", "full", "marathon"].includes(workTier)
      ? { requestId: "", tier: workTier }
      : undefined);
  if (!review) {
    return;
  }
  const { requestId, tier } = review;
  const bySession = reviews.get(client) ?? new Map<string, Job>();
  reviews.set(client, bySession);
  // Replacing a watcher must not cancel the new backend turn.
  const previous = bySession.get(sessionKey);
  previous?.dismiss?.();
  const until = Date.now() + 15 * 60_000;
  let timer: ReturnType<typeof setTimeout>;
  let active = true;
  let rejectPoll: ((error: Error) => void) | undefined;
  function finish(cancel = false): void {
    if (!active) {
      return;
    }
    active = false;
    clearTimeout(timer);
    rejectPoll?.(new Error("Review ended"));
    document.removeEventListener("pinkie:reasoning-cancel", onCancel);
    window.removeEventListener("pinkie:session-selected", onSessionSelected);
    if (bySession.get(sessionKey) === job) {
      bySession.delete(sessionKey);
    }
    progress({ active: false, sessionKey, requestId });
    if (cancel) {
      void client.request("pinkie.reasoning.cancel", { sessionKey, requestId }).catch(() => {});
    }
  }
  const job = { requestId, cancel: () => finish(true), dismiss: () => finish() };
  const onCancel = (event: Event) => {
    const detail = (event as CustomEvent<{ sessionKey?: string; requestId?: string }>).detail;
    if (
      detail?.sessionKey === sessionKey &&
      (!detail.requestId || detail.requestId === requestId)
    ) {
      finish(true);
    }
  };
  const onSessionSelected = (event: Event) => {
    const selected = (event as CustomEvent<{ sessionKey?: string }>).detail?.sessionKey;
    if (selected && selected !== sessionKey) {
      finish();
    }
  };
  bySession.set(sessionKey, job);
  document.addEventListener("pinkie:reasoning-cancel", onCancel);
  window.addEventListener("pinkie:session-selected", onSessionSelected);
  async function tick(): Promise<void> {
    if (!active) {
      return;
    }
    if (!isCurrent() || Date.now() >= until) {
      finish();
      return;
    }
    let status: ReviewStatus & { phase?: string } = {};
    try {
      const cancellation = new Promise<never>((_, reject) => {
        rejectPoll = reject;
      });
      status =
        ((await deadline(
          client.request("pinkie.reasoning.status", { sessionKey }),
          10_000,
          cancellation,
        )) as typeof status) ?? {};
    } catch {
      /* status may be temporarily unavailable */
    } finally {
      rejectPoll = undefined;
    }
    if (!active) {
      return;
    }
    if (!isCurrent() || (requestId && status.requestId && requestId !== status.requestId)) {
      finish();
      return;
    }
    const phase = status.phase ?? "idle";
    const text = reviewStatusText(tier, phase, status);
    if (text) {
      progress({
        active: true,
        sessionKey,
        requestId,
        tier,
        phase,
        text,
        cancellable: isCancellableReviewPhase(phase),
      });
    } else {
      progress({ active: false, sessionKey, requestId });
    }
    if (isTerminalReviewPhase(phase)) {
      timer = setTimeout(() => finish(), reviewDismissDelayMs(phase));
    } else if (
      (isIdleReviewPhase(phase) && Date.now() > until - 14 * 60_000) ||
      Date.now() >= until
    ) {
      finish();
    } else {
      timer = setTimeout(() => void tick(), reviewPollDelayMs(phase));
    }
  }
  timer = setTimeout(() => void tick(), 4_000);
}
