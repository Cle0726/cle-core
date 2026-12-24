/**
 * H1 temp sessions (laolao-session-tools.js "H1 temp sessions"): the 「临时」
 * entry beside 新会话, the dashed banner over a temp thread, leaving a temp
 * session as soon as the page shows another one, and sweeping temps left by a
 * previous app run.
 */
import {
  bindDocumentReadLifecycle,
  isUnsupportedBackgroundRead,
} from "../../lib/document-read-lifecycle.ts";
import { poll } from "../../lib/dom-watch/dom-watch.ts";
import { domWatchEnv, isTemp, type SessionToolsKit } from "./session-tools-kit.ts";

const SESSION_LIST_KEY = "PinkieSessionList";
const ICONS_KEY = "PinkieIcons";
const TEMP_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="2.6 2.6" aria-hidden="true"><circle cx="12" cy="12" r="8"/></svg>';
const BANNER_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="2.6 2.6" aria-hidden="true"><circle cx="12" cy="12" r="8"/></svg>';

export interface TempSessions {
  startTemp(): Promise<string>;
  leaveTemp(key: string): Promise<void>;
  watchSession(): void;
  cleanLeftovers(attempt?: number): Promise<void>;
  ensureTempEntry(): void;
  ensureTempBanner(): void;
  /** Hooks URL changes (history + popstate + 300 ms poll) and the leftover sweep. */
  bind(): () => void;
}

export function createTempSessions(
  kit: SessionToolsKit,
  onSessionChange: () => void,
): TempSessions {
  const { doc, win } = kit;
  let pageActive = true;
  let pageGeneration = 0;
  let sweepComplete = false;
  let sweepPaused = doc.hidden;
  const invalidateList = () => {
    if (pageActive) {
      kit.fn<() => void>(kit.at(SESSION_LIST_KEY), "invalidate")?.();
    }
  };

  let creatingTemp: Promise<string> | null = null;
  const createdHere = new Set<string>();
  const startTemp = (): Promise<string> => {
    if (creatingTemp) {
      return creatingTemp;
    }
    creatingTemp = (async () => {
      try {
        const { key } = (await kit.rpcOk(
          "pinkie.session.temp.create",
          { mode: kit.currentAgent() },
          25_000,
        )) as { key: string };
        createdHere.add(key);
        invalidateList();
        kit.fn<(k: string) => void>(kit.at("__laolaoSidebar"), "navigateSession")?.(key);
        return key;
      } catch (error) {
        kit.toast(`临时会话没开成：${(error as Error)?.message || "请稍后再试"}`);
        return "";
      } finally {
        creatingTemp = null;
      }
    })();
    return creatingTemp;
  };

  const leaving = new Set<string>();
  const leaveTemp = async (key: string): Promise<void> => {
    if (!pageActive || !isTemp(key) || leaving.has(key)) {
      return;
    }
    leaving.add(key);
    try {
      await kit.rpcOk("pinkie.session.temp.leave", { key }, 30_000);
    } catch {
      // The gateway sweeps leftovers on start.
    } finally {
      leaving.delete(key);
      invalidateList();
    }
  };

  // Leaving = the page now shows another session. Closing the app is covered
  // on the next launch (leftovers below) and by the gateway's 24 h sweep.
  let lastKey = kit.currentKey();
  const openTemps = new Set<string>(isTemp(lastKey) ? [lastKey] : []);
  const watchSession = (): void => {
    if (!pageActive) {
      return;
    }
    const key = kit.currentKey();
    if (isTemp(key)) {
      openTemps.add(key);
    }
    for (const temp of openTemps) {
      if (temp !== key) {
        openTemps.delete(temp);
        void leaveTemp(temp);
      }
    }
    if (key === lastKey) {
      return;
    }
    lastKey = key;
    onSessionChange();
  };

  const timers = new Set<number>();
  const clearTimers = () => {
    for (const id of timers) {
      win.clearTimeout(id);
    }
    timers.clear();
  };
  const later = (fnc: () => void, ms: number) => {
    if (!pageActive || doc.hidden) {
      return;
    }
    const id = win.setTimeout(() => {
      timers.delete(id);
      if (pageActive && !doc.hidden) {
        fnc();
      }
    }, ms);
    timers.add(id);
  };
  // Temp sessions left by a previous app run (closed while one was open).
  const cleanLeftovers = async (attempt = 0): Promise<void> => {
    if (!pageActive || doc.hidden) {
      return;
    }
    const generation = pageGeneration;
    const isCurrent = () => pageActive && !doc.hidden && generation === pageGeneration;
    if (!kit.fn(kit.at("__laolaoSidebar"), "gwRequest")) {
      if (attempt < 60) {
        later(() => void cleanLeftovers(attempt + 1), 1000);
      }
      return;
    }
    try {
      const { keys = [] } = (await kit.rpcOk("pinkie.session.temp.list", {})) as {
        keys?: string[];
      };
      if (!isCurrent()) {
        return;
      }
      sweepComplete = true;
      for (const key of keys) {
        if (key !== kit.currentKey() && key !== lastKey && !createdHere.has(key)) {
          void leaveTemp(key);
        }
      }
    } catch (error) {
      if (isCurrent() && isUnsupportedBackgroundRead(error, "pinkie.session.temp.list")) {
        sweepComplete = true;
      } else if (isCurrent() && attempt < 60) {
        later(() => void cleanLeftovers(attempt + 1), 2000);
      }
    }
  };

  const ensureTempEntry = (): void => {
    const newSession = doc.querySelector(
      ".sidebar-new-session:not(.sidebar-new-session--worktree)",
    );
    const host = newSession?.parentElement;
    if (!newSession || !host) {
      return;
    }
    let ghost = host.querySelector<HTMLButtonElement>(":scope > .pinkie-temp-entry");
    if (!ghost) {
      ghost = kit.button(
        "开一个临时会话（关掉就删除，不写进记忆）",
        "pinkie-temp-entry",
        () => void startTemp(),
        "",
      );
      ghost.dataset.pinkieTooltip = `临时会话 ${kit.isMac ? "⌘⇧N" : "Ctrl+Shift+N"}`;
      const icons = kit.fn<(name: string) => string>(kit.at(ICONS_KEY), "markup");
      ghost.innerHTML = `${icons?.("temp") || TEMP_ICON}<span>临时</span>`;
    }
    if (ghost.previousElementSibling !== newSession) {
      newSession.after(ghost);
    }
  };

  const ensureTempBanner = (): void => {
    const key = kit.currentKey();
    const page = doc.querySelector("openclaw-chat-page");
    const existing = doc.querySelector(".pinkie-temp-banner");
    if (!isTemp(key) || !page) {
      existing?.remove();
      doc.documentElement.removeAttribute("data-pinkie-temp");
      return;
    }
    doc.documentElement.setAttribute("data-pinkie-temp", "1");
    const thread = page.querySelector(".chat-thread");
    const anchor = thread?.parentElement;
    if (!thread || !anchor) {
      return;
    }
    if (existing && existing.parentElement === anchor && existing.nextElementSibling === thread) {
      return;
    }
    existing?.remove();
    const banner = kit.el("div", "pinkie-temp-banner");
    banner.setAttribute("role", "note");
    banner.innerHTML = BANNER_ICON;
    banner.append(kit.el("span", "", "临时会话：关掉就删除，也不会写进记忆"));
    anchor.insertBefore(banner, thread);
  };

  const bind = (): (() => void) => {
    // Observe every URL change as it happens (a quick visit must still count).
    const history = win.history;
    const originals = {
      pushState: history.pushState,
      replaceState: history.replaceState,
    };
    for (const name of ["pushState", "replaceState"] as const) {
      const original = originals[name];
      history[name] = function patched(this: History, ...args: Parameters<History["pushState"]>) {
        const result = original.apply(this, args);
        try {
          watchSession();
        } catch {
          // Never break navigation.
        }
        return result;
      };
    }
    const ticker = poll(watchSession, 300, {}, domWatchEnv(kit));
    win.addEventListener("popstate", watchSession);
    const onVisibilityChange = () => {
      if (sweepPaused === doc.hidden) {
        return;
      }
      sweepPaused = doc.hidden;
      // A hidden page may be in the process of navigating away. This one-off
      // housekeeping read is not user-initiated and can wait for the foreground.
      pageGeneration += 1;
      clearTimers();
      if (!sweepPaused && pageActive && !sweepComplete) {
        later(() => void cleanLeftovers(), 1500);
      }
    };
    const onPageHide = () => {
      // Closing a document is not a session switch. Do not issue a new RPC or
      // sweep a stale reply after the browser has started destroying the page.
      // The next launch already owns the leftover sweep.
      pageActive = false;
      pageGeneration += 1;
      clearTimers();
    };
    const onPageShow = () => {
      if (pageActive) {
        return;
      }
      pageActive = true;
      sweepPaused = doc.hidden;
      pageGeneration += 1;
      watchSession();
      if (!sweepComplete) {
        later(() => void cleanLeftovers(), 1500);
      }
    };
    doc.addEventListener("visibilitychange", onVisibilityChange);
    const readLifecycle = bindDocumentReadLifecycle(win, doc, {
      suspend: onPageHide,
      resume: onPageShow,
    });
    later(() => void cleanLeftovers(), 1500);
    return () => {
      history.pushState = originals.pushState;
      history.replaceState = originals.replaceState;
      ticker.stop();
      win.removeEventListener("popstate", watchSession);
      doc.removeEventListener("visibilitychange", onVisibilityChange);
      readLifecycle.dispose();
      onPageHide();
    };
  };

  return {
    startTemp,
    leaveTemp,
    watchSession,
    cleanLeftovers,
    ensureTempEntry,
    ensureTempBanner,
    bind,
  };
}
