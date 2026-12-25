import type { NativeRpcController, NativeRpcDeps } from "./native-rpc.ts";

export const LONG_RUN_MS = 20_000;

export function clip(text: unknown, max: number): string {
  const chars = [
    ...String(text || "")
      .replace(/\s+/g, " ")
      .trim(),
  ];
  return chars.length > max ? chars.slice(0, max).join("") + "…" : chars.join("");
}

export function plain(text: unknown): string {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[#>\-*+\s]+/gm, "")
    .replace(/[*_~]{1,3}/g, "");
}

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue =>
  value !== null && typeof value === "object" ? (value as RecordValue) : {};
const records = (value: unknown): RecordValue[] => (Array.isArray(value) ? value.map(record) : []);
const str = (value: unknown): string => (typeof value === "string" ? value : "");

function messageText(value: unknown): string {
  const message = record(value);
  if (typeof message.content === "string") {
    return message.content;
  }
  return Array.isArray(message.content)
    ? records(message.content)
        .map((part) => str(part.text))
        .join("")
    : str(message.text);
}

export type NativeBridgePageTarget = Pick<
  Window,
  "addEventListener" | "removeEventListener" | "document" | "location"
> & {
  __pinkieNativeBridge?: unknown;
  __pinkieNotifyTest?: { forceBackground?: boolean; minMs?: number };
  __pinkieNotifyLog?: RecordValue[];
  __laolaoAskUser?: { parseRecord?: (text: string) => { question?: string } | undefined };
  __laolaoSidebar?: { createSession?: () => void; navigateSession?: (key: string) => void };
  __pinkieMetreLock?: { ensureUnlocked?: () => Promise<boolean> };
  __laolaoToast?: (text: string) => void;
};

type PageBridgeDeps = {
  win: NativeBridgePageTarget;
  controller: NativeRpcController;
  now?: NativeRpcDeps["now"];
  currentKey: () => string;
  agentOf: (key: string) => string;
  modeAgents: Record<string, string>;
  modeLabels: Record<string, string>;
  hasNative: () => boolean;
};

export function installNativeBridgePage(deps: PageBridgeDeps): () => void {
  const { win, controller } = deps;
  const now = deps.now ?? Date.now;
  const runs = new Map<string, { startedAt: number; question?: string }>();
  const notified = new Set<string>();
  const titles = new Map<string, string>();
  const owner = () => win["__pinkieNativeBridge"] === bridge;
  const parseQuestion = (text: string) => win["__laolaoAskUser"]?.parseRecord?.(text)?.question;

  function openSettings() {
    if (!owner()) {
      return;
    }
    const link = win.document.querySelector<HTMLAnchorElement>(
      'a[href="/settings/general"], a[href$="/settings/general"]',
    );
    if (link) {
      link.click();
    } else {
      win.location.assign("/settings/general" + win.location.hash);
    }
  }

  function shouldNotify(sessionKey: string): boolean {
    return (
      win["__pinkieNotifyTest"]?.forceBackground === true ||
      win.document.visibilityState !== "visible" ||
      !win.document.hasFocus() ||
      sessionKey !== deps.currentKey()
    );
  }

  async function sessionTitle(key: string): Promise<string> {
    const existing = titles.get(key);
    if (existing) {
      return existing;
    }
    let title = "";
    try {
      const listed = record(
        await controller.request("sessions.list", {
          agentId: deps.agentOf(key) || undefined,
          limit: 1000,
        }),
      );
      const item = records(listed.sessions).find((entry) => entry.key === key);
      title = str(item?.label || item?.displayName || item?.derivedTitle);
    } catch {
      // Fall back to the sidebar title below.
    }
    if (!title) {
      const row = [...win.document.querySelectorAll<HTMLElement>(".session-row-host")].find(
        (node) => node.dataset.sessionKey === key,
      );
      title =
        row
          ?.querySelector(".sidebar-recent-session__title, .pinkie-session-title")
          ?.textContent?.trim() || "";
    }
    if (titles.size >= 400) {
      const oldest = titles.keys().next();
      if (!oldest.done) {
        titles.delete(oldest.value);
      }
    }
    titles.set(key, title || "会话");
    return title || "会话";
  }

  async function pendingQuestion(key: string): Promise<string> {
    try {
      const history = record(
        await controller.request("chat.history", { sessionKey: key, limit: 12 }),
      );
      for (const message of records(history.messages).toReversed()) {
        if (message.role === "user" && messageText(message).trim()) {
          return "";
        }
        if (/^toolresult$/i.test(str(message.role)) && message.toolName === "ask_user") {
          return parseQuestion(messageText(message)) || "";
        }
      }
    } catch {
      // Older gateways may not return history.
    }
    return "";
  }

  async function pendingProposal(key: string, runId: string): Promise<string> {
    try {
      const result = record(await controller.request("pinkie.session.cards", { key }));
      const card = records(result.cards ?? result.items).find(
        (item) =>
          item.kind !== "report" &&
          item.state === "pending" &&
          (!item.anchor || record(item.anchor).runId === runId),
      );
      return card ? str(card.title) || "要不要开一个子会话" : "";
    } catch {
      return "";
    }
  }

  async function send(kind: string, id: string, sessionKey: string, text: string): Promise<void> {
    const settings = await controller.loadPrefs();
    const enabled =
      kind === "waiting" ? settings.notify?.waiting !== false : settings.notify?.done !== false;
    if (!enabled || !owner() || notified.has(id) || !shouldNotify(sessionKey)) {
      return;
    }
    notified.add(id);
    if (notified.size > 400) {
      const oldest = notified.values().next();
      if (!oldest.done) {
        notified.delete(oldest.value);
      }
    }
    const title = "碧琪 · " + (await sessionTitle(sessionKey));
    const body =
      kind === "waiting"
        ? "等你回答：" + clip(text, 60)
        : kind === "error"
          ? "这轮出错了：" + clip(text || "没有说明原因", 60)
          : clip(plain(text), 80) || "这轮做完了";
    // As in laolao-native.js, this is diagnostic only. run-notify owns shell notifications.
    if (owner()) {
      win["__pinkieNotifyLog"]?.push({ type: "notify", id, sessionKey, title, body, kind });
    }
  }

  function runFor(id: string): { startedAt: number; question?: string } {
    const existing = runs.get(id);
    if (existing) {
      return existing;
    }
    if (runs.size >= 200) {
      const oldest = runs.keys().next();
      if (!oldest.done) {
        runs.delete(oldest.value);
      }
    }
    const run = { startedAt: now() };
    runs.set(id, run);
    return run;
  }

  async function onChat(value: unknown): Promise<void> {
    if (!owner()) {
      return;
    }
    const payload = record(value);
    const id = str(payload.runId);
    const key = str(payload.sessionKey);
    if (!id || !key || /:subagent:/i.test(key)) {
      return;
    }
    const run = runFor(id);
    const state = str(payload.state);
    if (!["final", "error", "aborted"].includes(state)) {
      return;
    }
    runs.delete(id);
    if (!owner() || state === "aborted" || notified.has(id) || !shouldNotify(key)) {
      return;
    }
    if (state === "error") {
      await send("error", id, key, str(payload.errorMessage || payload.error));
      return;
    }
    let question = run.question || (await pendingQuestion(key));
    if (!owner()) {
      return;
    }
    question ||= await pendingProposal(key, id);
    if (!owner()) {
      return;
    }
    if (question) {
      await send("waiting", id, key, question);
    } else if (now() - run.startedAt >= LONG_RUN_MS || win["__pinkieNotifyTest"]?.minMs === 0) {
      await send("done", id, key, messageText(payload.message));
    }
  }

  async function quickAsk(mode: string, text: string): Promise<void> {
    try {
      if (!owner()) {
        return;
      }
      const lock = win["__pinkieMetreLock"];
      if (mode === "metre" && lock?.ensureUnlocked && !(await lock.ensureUnlocked())) {
        return;
      }
      if (!owner()) {
        return;
      }
      const agentId = deps.modeAgents[mode] || deps.modeAgents[controller.currentMode()] || "main";
      const key = `agent:${agentId}:dashboard:${globalThis.crypto?.randomUUID?.() || now().toString(36)}`;
      const created = record(
        await controller.request(
          "sessions.create",
          { agentId, key, label: clip(text, 24) || "快速提问" },
          20_000,
        ),
      );
      if (!owner()) {
        return;
      }
      const sessionKey = str(created.key) || key;
      await controller.request(
        "chat.send",
        {
          sessionKey,
          message: text,
          deliver: false,
          idempotencyKey: "quick-" + now().toString(36),
        },
        30_000,
      );
      if (owner()) {
        controller.openSession(sessionKey, owner);
      }
    } catch (error) {
      if (owner()) {
        win["__laolaoToast"]?.(
          "快速提问没发出去：" + (error instanceof Error ? error.message : "请稍后再试"),
        );
      }
    }
  }

  let lastContext = "";
  let contextTimer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let contextGeneration = 0;
  let pushingContext = false;
  let trailingContext = false;
  async function pushContext(): Promise<void> {
    if (!owner() || !deps.hasNative() || (win.document.hidden && !lastContext)) {
      return;
    }
    if (pushingContext) {
      trailingContext = true;
      return;
    }
    pushingContext = true;
    const generation = contextGeneration;
    try {
      const listed = record(await controller.request("sessions.list", { limit: 1000 }, 10_000));
      // A newer mode/session event owns the next context. Never publish an old
      // snapshot after it, or renew an awake lease on behalf of a replaced page.
      if (!owner() || generation !== contextGeneration) {
        return;
      }
      const running = records(listed.sessions)
        .filter(
          (item) =>
            item.key &&
            !/:subagent:/i.test(str(item.key)) &&
            (item.hasActiveRun || /^(?:running|queued)$/i.test(str(item.status))),
        )
        .slice(0, 20)
        .map((item) => ({
          key: item.key,
          title: item.label || item.displayName || item.derivedTitle || "未命名会话",
        }));
      const mode = controller.currentMode();
      const context = {
        type: "context",
        mode,
        modeLabel: deps.modeLabels[mode] || "碧琪",
        running,
      };
      const signature = JSON.stringify(context);
      if (signature === lastContext && !running.length) {
        return;
      }
      // The same active list is a heartbeat. Only dedup an empty context
      // once the shell acknowledges it; a failed clear must be retried.
      const response = record(await controller.pinkieNative(context, 10_000));
      if (owner() && generation === contextGeneration && response.ok !== false) {
        lastContext = signature;
      }
    } catch {
      // Native/gateway reconnect: a future poll retries without a busy loop.
    } finally {
      pushingContext = false;
      if (trailingContext && owner()) {
        trailingContext = false;
        void pushContext();
      }
    }
  }
  const scheduleContext = () => {
    if (!owner()) {
      return;
    }
    contextGeneration += 1;
    clearTimeout(contextTimer);
    contextTimer = setTimeout(() => void pushContext(), 400);
  };
  const gateway = (event: Event) => {
    if (!owner()) {
      return;
    }
    const { event: name, payload: value } = record((event as CustomEvent).detail);
    const payload = record(value);
    const id = str(payload.runId);
    if (name === "chat") {
      void onChat(payload);
      if (payload.state !== "delta") {
        scheduleContext();
      }
    } else if (name === "sessions.changed") {
      scheduleContext();
    }
    if (name === "agent" && id && payload.sessionKey) {
      runFor(id);
    }
    if ((name === "agent" || name === "session.tool") && payload.stream === "tool" && id) {
      const data = record(payload.data);
      if (data.name === "ask_user" && data.phase === "result" && data.isError !== true) {
        const run = runs.get(id);
        const question = parseQuestion(str(data.result) || messageText(data.result));
        if (run && question) {
          run.question = question;
        }
      }
    }
  };
  const native = (event: Event) => {
    if (!owner()) {
      return;
    }
    const detail = record((event as CustomEvent).detail);
    if (detail.type === "openSettings") {
      openSettings();
    } else if (detail.type === "openSession") {
      controller.openSession(str(detail.sessionKey), owner);
    } else if (detail.type === "newSession") {
      win["__laolaoSidebar"]?.createSession?.();
    } else if (detail.type === "quickAsk" && detail.text) {
      void quickAsk(str(detail.mode), str(detail.text));
    }
  };
  const bridge = {
    pinkieNative: controller.pinkieNative,
    hasNative: deps.hasNative,
    loadPrefs: controller.loadPrefs,
    savePrefs: controller.savePrefs,
    openSession: (key: string) => controller.openSession(key, owner),
    openSettings,
    shouldNotify,
    onChat,
    plain,
    clip,
    LONG_RUN_MS,
  };
  let hydrateQueued = false;
  let hydrateInFlight = false;
  let hydrateAfterFlight = false;
  // Embedded feature surfaces can use the gateway bridge on demand without
  // mounting the chat notification/settings consumers of desktop preferences.
  // Full Control UI (including browser-only sessions) and desktop hosts still
  // hydrate eagerly, so a saved disabled notification is honored before a run.
  const needsPrefsHydration = () =>
    deps.hasNative() || Boolean(win.document.querySelector("openclaw-app"));
  function queuePrefsHydration(): void {
    if (!owner() || !needsPrefsHydration()) {
      return;
    }
    if (hydrateInFlight) {
      hydrateAfterFlight = true;
      return;
    }
    if (hydrateQueued) {
      return;
    }
    hydrateQueued = true;
    // Coalesce boot and synchronous readiness events; settings need to register
    // their existing prefs-change listener before a synchronous fixture resolves.
    queueMicrotask(() => {
      hydrateQueued = false;
      if (!owner() || !needsPrefsHydration()) {
        return;
      }
      hydrateInFlight = true;
      void controller.hydratePrefs(owner).finally(() => {
        hydrateInFlight = false;
        if (hydrateAfterFlight) {
          hydrateAfterFlight = false;
          queuePrefsHydration();
        }
      });
    });
  }
  function install() {
    if (win["__pinkieNativeBridge"]) {
      return;
    }
    win["__pinkieNativeBridge"] = bridge;
    win.addEventListener("pinkie:gateway-event", gateway);
    win.addEventListener("pinkie-native", native);
    win.addEventListener("laolao:modechange", scheduleContext);
    win.addEventListener("pinkie:sidebar-gateway-ready", queuePrefsHydration);
    queuePrefsHydration();
    contextTimer = setTimeout(() => void pushContext(), 3_000);
    pollTimer = setInterval(() => void pushContext(), 15_000);
  }
  // Defer ownership until legacy defer scripts have had a chance to install.
  // In legacy-first or defer-first cases, neither listeners nor a second owner are installed.
  if (win.document.readyState !== "complete") {
    // The initial module runs in interactive state before DOMContentLoaded.
    // Waiting for window.load needlessly delays the bridge behind images and
    // fonts. Keep load as a fallback for dynamically imported late boots.
    win.addEventListener("DOMContentLoaded", install, { once: true });
    win.addEventListener("load", install, { once: true });
  } else {
    install();
  }
  return () => {
    win.removeEventListener("DOMContentLoaded", install);
    win.removeEventListener("load", install);
    win.removeEventListener("pinkie:gateway-event", gateway);
    win.removeEventListener("pinkie-native", native);
    win.removeEventListener("laolao:modechange", scheduleContext);
    win.removeEventListener("pinkie:sidebar-gateway-ready", queuePrefsHydration);
    clearTimeout(contextTimer);
    clearInterval(pollTimer);
    trailingContext = false;
    contextGeneration += 1;
    if (owner()) {
      delete win["__pinkieNativeBridge"];
    }
  };
}
