/**
 * K6 session-tools boot: native replacement for super-pinkie
 * `ui/injections/laolao-session-tools.js` (+ `laolao-session-tools.css`, now
 * `ui/src/styles/boot/758-session-tools.css`):
 *   H1 temp sessions · H2 export · H3 long-chat outline · C1 long paste ·
 *   C2 @ mentions · C3 reply style / mode chips · C4 web switch + sources.
 *
 * Publishes `window.PinkieSessionTools` with the injection's exact members.
 * The injection starts with `if (window.PinkieSessionTools) return;`, so once
 * this boot owns the name the injection steps aside (and the reverse: when the
 * injection loaded first this boot is inert). Readers still in the package
 * (`laolao-startup-home`, `laolao-session-list`, …) keep calling it.
 *
 * Keys: ⌘/Ctrl+Shift+N opens a temp session; Alt+↑ / Alt+↓ jumps between
 * questions. Painting is coalesced per frame and driven by the native
 * dom-watch observer on <body> (ignoring our own nodes) plus a 1.5 s poll,
 * like the injection.
 */
import { createObserver, poll } from "../../lib/dom-watch/dom-watch.ts";
import { createComposerChips } from "./session-tools-chips.ts";
import { exportHtml, markdownToHtml, createSessionExport } from "./session-tools-export.ts";
import {
  createSessionToolsKit,
  domWatchEnv,
  isTemp,
  type SessionToolsTarget,
} from "./session-tools-kit.ts";
import {
  createLongPaste,
  foldPastes,
  isLongPaste,
  pasteAttachment,
} from "./session-tools-long-paste.ts";
import { createMentions } from "./session-tools-mention-ui.ts";
import { createSessionOutline } from "./session-tools-outline.ts";
import { createTempSessions } from "./session-tools-temp.ts";
import { createWebSources, sourcesFromResult, turnSources } from "./session-tools-web.ts";

export const SESSION_TOOLS_KEY = "PinkieSessionTools";
const OWN_NODES =
  ".pinkie-sources, .pinkie-cite, .pinkie-composer-chips, .pinkie-temp-banner, .pinkie-outline, .pinkie-mention, .pinkie-mention-tags";

export type SessionToolsApi = Readonly<{
  isTemp: typeof isTemp;
  startTemp: () => Promise<string>;
  leaveTemp: (key: string) => Promise<void>;
  openExport: (key?: string, title?: string) => void;
  runExport: ReturnType<typeof createSessionExport>["runExport"];
  exportHtml: typeof exportHtml;
  markdownToHtml: typeof markdownToHtml;
  openOutline: (anchor: HTMLElement) => void;
  jumpUser: (direction: number) => void;
  isLongPaste: typeof isLongPaste;
  pasteAttachment: typeof pasteAttachment;
  foldPastes: typeof foldPastes;
  expandMentions: ReturnType<typeof createMentions>["expandMentions"];
  keepMentions: ReturnType<typeof createMentions>["keepMentions"];
  mentionMap: ReturnType<typeof createMentions>["mentionMap"];
  sessionPrefs: ReturnType<typeof createComposerChips>["sessionPrefs"];
  paintChips: ReturnType<typeof createComposerChips>["paintChips"];
  dispatchSavePending: (key: string) => boolean;
  turnSources: typeof turnSources;
  sourcesFromResult: typeof sourcesFromResult;
}>;

export interface SessionToolsBoot {
  readonly api: SessionToolsApi;
  /** Runs one paint pass now (tests / after a manual DOM change). */
  paintAll(): void;
  /** Unbinds every listener / watcher, restores history, removes the global if ours. */
  dispose(): void;
}

/** Installs the session tools. Returns the boot, or null (no document / already owned). */
export function installSessionTools(
  target: SessionToolsTarget = globalThis as unknown as SessionToolsTarget,
): SessionToolsBoot | null {
  const doc = target.document;
  if (!doc || target[SESSION_TOOLS_KEY]) {
    return null;
  }
  const kit = createSessionToolsKit(target);
  const win = kit.win;

  let frame = 0;
  const scheduleAll = () => {
    if (!frame) {
      frame = win.requestAnimationFrame(paintAll);
    }
  };

  const temp = createTempSessions(kit, scheduleAll);
  const exporter = createSessionExport(kit);
  const outline = createSessionOutline(kit);
  const paste = createLongPaste(kit, scheduleAll);
  const web = createWebSources(kit);
  const chips = createComposerChips(kit, [web.webChip]);
  const mentions = createMentions(kit, chips.dispatchSavePending);

  function paintAll(): void {
    frame = 0;
    const steps = [
      temp.ensureTempEntry,
      temp.ensureTempBanner,
      outline.ensureOutlineButton,
      () => void chips.paintChips(),
      web.paintSources,
      paste.markChips,
    ];
    for (const step of steps) {
      try {
        step();
      } catch {
        // One block failing must not stop the others.
      }
    }
  }

  const onKeydown = (event: KeyboardEvent) => {
    const mod = kit.isMac ? event.metaKey : event.ctrlKey;
    if (
      mod &&
      event.shiftKey &&
      !event.altKey &&
      (event.key === "N" || event.key === "n" || event.code === "KeyN")
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      void temp.startTemp();
      return;
    }
    if (
      event.altKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      (event.key === "ArrowUp" || event.key === "ArrowDown")
    ) {
      const typing = (event.target as Element | null)?.closest?.<HTMLInputElement>(
        'textarea, input, [contenteditable="true"]',
      );
      if (typing && typing.value) {
        return;
      }
      event.preventDefault();
      outline.jumpUser(event.key === "ArrowUp" ? -1 : 1);
    }
  };

  const api: SessionToolsApi = Object.freeze({
    isTemp,
    startTemp: temp.startTemp,
    leaveTemp: temp.leaveTemp,
    openExport: exporter.openExport,
    runExport: exporter.runExport,
    exportHtml,
    markdownToHtml,
    openOutline: outline.openOutline,
    jumpUser: outline.jumpUser,
    isLongPaste,
    pasteAttachment,
    foldPastes,
    expandMentions: mentions.expandMentions,
    keepMentions: mentions.keepMentions,
    mentionMap: mentions.mentionMap,
    sessionPrefs: chips.sessionPrefs,
    paintChips: chips.paintChips,
    dispatchSavePending: chips.dispatchSavePending,
    turnSources,
    sourcesFromResult,
  });
  Object.defineProperty(target, SESSION_TOOLS_KEY, {
    value: api,
    writable: true,
    enumerable: true,
    configurable: true,
  });

  const unbinders = [temp.bind(), paste.bind(), mentions.bind(), chips.bind()];
  doc.addEventListener("keydown", onKeydown, true);
  const env = domWatchEnv(kit);
  const observer = createObserver((records) => {
    const ours = records.every((record) =>
      [...record.addedNodes, ...record.removedNodes].every(
        (node) => node.nodeType !== 1 || Boolean((node as Element).closest?.(OWN_NODES)),
      ),
    );
    if (!ours) {
      scheduleAll();
    }
  }, env);
  const startWatching = () => {
    observer.watch(doc.body, { childList: true });
    scheduleAll();
  };
  if (doc.body) {
    startWatching();
  } else {
    doc.addEventListener("DOMContentLoaded", startWatching, { once: true });
  }
  const ticker = poll(scheduleAll, 1500, {}, env);

  return {
    api,
    paintAll,
    dispose() {
      for (const unbind of unbinders) {
        unbind();
      }
      doc.removeEventListener("keydown", onKeydown, true);
      doc.removeEventListener("DOMContentLoaded", startWatching);
      observer.disconnect();
      ticker.stop();
      if (frame) {
        win.cancelAnimationFrame(frame);
        frame = 0;
      }
      if (target[SESSION_TOOLS_KEY] === api) {
        delete target[SESSION_TOOLS_KEY];
      }
    },
  };
}
