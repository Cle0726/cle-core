// Read-only watchdog status belongs to the same selected-pane lease as resume.
// An unknown method is not evidence of a missing plugin: older plugin versions
// still serve usage.get, and a timeout/disconnect must not invent a retry.
import { poll } from "../../lib/dom-watch/dom-watch.ts";
import type { ResumeTarget } from "./chat-resume-history.ts";
import { record } from "./chat-resume-history.ts";

const STATE = "data-laolao-watchdog-state";
const MESSAGE = "data-laolao-watchdog-message";
const RETRY = "上游波动，碧琪正在自动重试…";
const RECOVERED = "连接已恢复，当前回复已同步";
const RECOVERED_MS = 1800;
const NO_PLUGIN = "碧琪的核心插件没有加载，这次失败不会自动重试。请重启碧琪；还不行就重新安装。";
const delays = [300, 700, 1200, 2000, 3000];
const unknownMethod = (error: unknown) =>
  /unknown method/i.test(String(record(error).message ?? error));

export function installResumeWatchdog(lease: () => ResumeTarget | null, legacy: () => boolean) {
  let disposed = false;
  let sequence = 0;
  let pending: number | undefined;
  let recoveredTimer: number | undefined;
  let checkedOwner: unknown;
  let checkedMethod: unknown;
  let pluginMissing = false;
  let checking = false;
  let lastError = "";
  let owned: { state: string; message: string } | undefined;
  let retryOwner: ResumeTarget | undefined;
  const roots = () => [document.documentElement, document.body].filter(Boolean);
  const cancel = () => {
    sequence++;
    window.clearTimeout(pending);
    pending = undefined;
    window.clearTimeout(recoveredTimer);
    recoveredTimer = undefined;
  };
  const clear = () => {
    retryOwner = undefined;
    if (owned) {
      for (const el of roots()) {
        if (el.getAttribute(STATE) === owned.state && el.getAttribute(MESSAGE) === owned.message) {
          el.removeAttribute(STATE);
          el.removeAttribute(MESSAGE);
        }
      }
      owned = undefined;
    }
  };
  const publish = (state: string, message: string, retry?: ResumeTarget) => {
    if (disposed || legacy()) {
      return;
    }
    if (
      roots().every(
        (el) => el.getAttribute(STATE) === state && el.getAttribute(MESSAGE) === message,
      )
    ) {
      // An equal foreign marker is not ours. A repeated confirmation may
      // renew a lease only for a ribbon we already own.
      if (owned?.state === state && owned.message === message) {
        retryOwner = retry;
      }
      return;
    }
    for (const el of roots()) {
      el.setAttribute(STATE, state);
      el.setAttribute(MESSAGE, message);
    }
    owned = { state, message };
    retryOwner = retry;
    window.dispatchEvent(new CustomEvent("pinkie:watchdog-status", { detail: owned }));
  };
  const request = (
    t: ResumeTarget,
    method: string,
    params: Record<string, unknown>,
    timeout: number,
  ) =>
    (
      t.historyMethod as (
        method: string,
        params: Record<string, unknown>,
        timeout: number,
      ) => Promise<unknown>
    ).call(t.historyOwner, method, params, timeout);
  const valid = (t: ResumeTarget, token: number) =>
    !disposed && !legacy() && sequence === token && t.current();
  const missing = async (t: ResumeTarget) => {
    try {
      await request(t, "pinkie.usage.get", {}, 8000);
      return false;
    } catch (error) {
      if (unknownMethod(error)) {
        return true;
      }
      throw error;
    }
  };
  const onFailure = () => {
    if (disposed || legacy() || pluginMissing) {
      return;
    }
    const t = lease();
    if (!t) {
      return;
    }
    cancel();
    if (owned?.state === "recovered") {
      clear();
    }
    const token = sequence;
    let index = 0;
    const next = () => {
      if (!valid(t, token) || index >= delays.length) {
        return;
      }
      pending = window.setTimeout(async () => {
        pending = undefined;
        if (!valid(t, token)) {
          return;
        }
        try {
          const status = record(
            await request(t, "pinkie.watchdog.status", { sessionKey: t.key }, 5000),
          );
          if (!valid(t, token)) {
            return;
          }
          if (status.state === "retrying") {
            publish("retrying", RETRY, t);
          } else if (status.state === "stopped") {
            publish(
              "offline",
              typeof status.message === "string" && status.message
                ? status.message
                : "这次失败不会自动重试。",
            );
          } else {
            next();
          }
        } catch (error) {
          if (!valid(t, token) || !unknownMethod(error)) {
            return;
          }
          try {
            if ((await missing(t)) && valid(t, token)) {
              checkedOwner = t.historyOwner;
              checkedMethod = t.historyMethod;
              pluginMissing = true;
              publish("offline", NO_PLUGIN);
            }
          } catch {
            // Transient connection failure proves nothing.
          }
        }
      }, delays[index++]);
    };
    next();
  };
  const onSessionResynced = (event: Event) => {
    const retry = retryOwner;
    const ribbon = owned;
    // Only a confirmed, still-owned retry for this exact selected-pane
    // lease is resolved by its authoritative history sync. First-load sync,
    // stopped/missing plugin notices, and another owner's attrs stay silent.
    if (
      disposed ||
      legacy() ||
      pluginMissing ||
      !retry ||
      ribbon?.state !== "retrying" ||
      record((event as CustomEvent).detail).sessionKey !== retry.key ||
      !retry.current() ||
      !roots().every(
        (el) =>
          el.getAttribute(STATE) === ribbon.state && el.getAttribute(MESSAGE) === ribbon.message,
      )
    ) {
      return;
    }
    const current = lease();
    if (
      !current ||
      !current.current() ||
      current.pane !== retry.pane ||
      current.state !== retry.state ||
      current.key !== retry.key ||
      current.client !== retry.client ||
      current.historyOwner !== retry.historyOwner ||
      current.historyMethod !== retry.historyMethod
    ) {
      return;
    }

    // Fence any in-flight retry poll and its later response before changing
    // the ribbon. A delayed expiry cannot remove a newer run's own marker.
    cancel();
    const token = sequence;
    publish("recovered", RECOVERED);
    const marker = owned;
    if (sequence === token && marker?.state === "recovered") {
      recoveredTimer = window.setTimeout(() => {
        recoveredTimer = undefined;
        if (!disposed && !legacy() && sequence === token && owned === marker) {
          clear();
        }
      }, RECOVERED_MS);
    }
  };
  const onRecovered = () => {
    // The render of a resynchronized reply may emit run-recovered immediately
    // afterwards. Do not erase the already-confirmed 1800 ms ribbon early.
    // A recovery event before history sync still clears an active retry.
    if (owned?.state === "recovered") {
      return;
    }
    cancel();
    if (!pluginMissing) {
      clear();
    }
  };
  const onSelection = () => {
    cancel();
    lastError = "";
    if (!pluginMissing) {
      clear();
    }
  };
  const tick = async () => {
    if (disposed || legacy()) {
      return;
    }
    const t = lease();
    if (!t) {
      cancel();
      clear();
      return;
    }
    if (checkedOwner !== t.historyOwner || checkedMethod !== t.historyMethod) {
      checkedOwner = undefined;
      checkedMethod = undefined;
      pluginMissing = false;
    }
    if (t.state.connected && !checking && checkedOwner === undefined) {
      checking = true;
      try {
        const absent = await missing(t);
        if (disposed || legacy() || !t.current()) {
          return;
        }
        checkedOwner = t.historyOwner;
        checkedMethod = t.historyMethod;
        pluginMissing = absent;
        if (absent) {
          publish("offline", NO_PLUGIN);
        }
      } catch {
        // Retry after the next connected tick, never label a timeout as offline.
      } finally {
        checking = false;
      }
    }
    if (disposed || legacy() || !t.current()) {
      return;
    }
    if (pluginMissing) {
      publish("offline", NO_PLUGIN);
    }
    const banner =
      document.querySelector(".callout.danger.callout--dismissible")?.textContent?.trim() || "";
    if (banner && banner !== lastError) {
      onFailure();
    }
    lastError = banner;
  };
  const interval = poll(
    () => {
      void tick();
    },
    1000,
    { pauseWhenHidden: true },
  );
  window.addEventListener("pinkie:run-failed", onFailure);
  window.addEventListener("pinkie:run-recovered", onRecovered);
  window.addEventListener("pinkie:session-resynced", onSessionResynced);
  window.addEventListener("pinkie:session-selected", onSelection, true);
  window.addEventListener("laolao:mode-session-handoff", onSelection, true);
  window.addEventListener("popstate", onSelection);
  return () => {
    disposed = true;
    cancel();
    interval.stop();
    window.removeEventListener("pinkie:run-failed", onFailure);
    window.removeEventListener("pinkie:run-recovered", onRecovered);
    window.removeEventListener("pinkie:session-resynced", onSessionResynced);
    window.removeEventListener("pinkie:session-selected", onSelection, true);
    window.removeEventListener("laolao:mode-session-handoff", onSelection, true);
    window.removeEventListener("popstate", onSelection);
    if (!legacy()) {
      clear();
    }
  };
}
