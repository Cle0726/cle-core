// Control UI module implements app scroll behavior.
import { normalizeChatAutoScrollMode, type ChatAutoScrollMode } from "../../app/settings.ts";

/** Distance (px) from the bottom within which we consider the user "near bottom". */
const NEAR_BOTTOM_THRESHOLD = 450;
const FOLLOW_REACQUIRE_THRESHOLD = 8;
const HEADER_HIDE_SCROLL_DELTA = 12;
const HEADER_SHOW_TOP_THRESHOLD = 24;

type ChatScrollHost = {
  updateComplete: Promise<unknown>;
  querySelector: (selectors: string) => Element | null;
  chatScrollFrame: number | null;
  chatScrollTimeout: number | null;
  chatLastScrollTop: number;
  chatLastScrollHeight?: number;
  chatHasAutoScrolled: boolean;
  chatUserNearBottom: boolean;
  chatFollowLocked: boolean;
  chatWheelUpUntil?: number;
  chatHeaderControlsHidden: boolean;
  chatNewMessagesBelow: boolean;
  chatIsProgrammaticScroll: boolean;
  chatProgrammaticScrollTarget: number;
  /** A returning reader is being put back; arriving history is not "new messages". */
  chatPlacingReader?: boolean;
  settings?: {
    chatAutoScroll?: ChatAutoScrollMode;
  };
};

function queryHost(host: Partial<ChatScrollHost>, selectors: string): Element | null {
  return typeof host.querySelector === "function" ? host.querySelector(selectors) : null;
}

type ChatScrollOptions = {
  contentChanged?: boolean;
  source?: "auto" | "manual" | "resize";
  observedStream?: boolean;
};

export function scheduleChatScroll(
  host: ChatScrollHost,
  force = false,
  smooth = false,
  options: ChatScrollOptions = {},
) {
  if (host.chatScrollFrame) {
    cancelAnimationFrame(host.chatScrollFrame);
  }
  if (host.chatScrollTimeout != null) {
    clearTimeout(host.chatScrollTimeout);
    host.chatScrollTimeout = null;
  }
  const pickScrollTarget = () => {
    const container = queryHost(host, ".chat-thread") as HTMLElement | null;
    if (container) {
      if (container.scrollHeight - container.clientHeight > 1) {
        return container;
      }
      const overflowY = getComputedStyle(container).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") {
        return container;
      }
    }
    return (document.scrollingElement ?? document.documentElement) as HTMLElement | null;
  };
  // Wait for Lit render to complete, then scroll
  void host.updateComplete.then(() => {
    host.chatScrollFrame = requestAnimationFrame(() => {
      host.chatScrollFrame = null;
      const contentChanged = options.contentChanged ?? options.source !== "resize";
      const autoScrollMode = normalizeChatAutoScrollMode(host.settings?.chatAutoScroll);
      const manualScroll = options.source === "manual";
      const effectiveForce = force && !host.chatHasAutoScrolled;
      if (
        !manualScroll &&
        !effectiveForce &&
        autoScrollMode === "near-bottom" &&
        host.chatFollowLocked &&
        contentChanged
      ) {
        if (!host.chatPlacingReader) {
          host.chatNewMessagesBelow = true;
        }
        return;
      }
      const fastStreamFollow = Boolean(
        options.observedStream &&
        !manualScroll &&
        !effectiveForce &&
        !smooth &&
        !host.chatFollowLocked &&
        host.chatUserNearBottom &&
        autoScrollMode !== "off",
      );
      const target = fastStreamFollow
        ? ((queryHost(host, ".chat-thread") as HTMLElement | null) ?? pickScrollTarget())
        : pickScrollTarget();
      if (!target) {
        return;
      }
      if (fastStreamFollow) {
        const scrollHeight = target.scrollHeight;
        const clientHeight = target.clientHeight;
        if (
          scrollHeight === host.chatLastScrollHeight &&
          host.chatProgrammaticScrollTarget === scrollHeight
        ) {
          host.chatNewMessagesBelow = false;
          return;
        }
        host.chatLastScrollHeight = scrollHeight;
        host.chatLastScrollTop = Math.max(0, scrollHeight - clientHeight);
        host.chatFollowLocked = false;
        host.chatProgrammaticScrollTarget = scrollHeight;
        host.chatIsProgrammaticScroll = true;
        if (target.dataset) {
          target.dataset.pinkieProgrammaticScroll = "1";
        }
        if (typeof target.scrollTo === "function") {
          target.scrollTo({ top: scrollHeight, behavior: "auto" });
        } else {
          target.scrollTop = scrollHeight;
        }
        requestAnimationFrame(() => {
          host.chatIsProgrammaticScroll = false;
          if (target.dataset?.pinkieProgrammaticScroll) {
            delete target.dataset.pinkieProgrammaticScroll;
          }
        });
        host.chatUserNearBottom = true;
        host.chatNewMessagesBelow = false;
        return;
      }
      const scrollHeight = target.scrollHeight;
      const clientHeight = target.clientHeight;
      const currentScrollTop = target.scrollTop;
      const distanceFromBottom = scrollHeight - currentScrollTop - clientHeight;
      const contentGrew = scrollHeight > (host.chatLastScrollHeight ?? 0) + 1;
      host.chatLastScrollHeight = scrollHeight;

      // force=true only overrides when we haven't auto-scrolled yet (initial load).
      // After initial load, respect the user's scroll position.
      const shouldStick =
        manualScroll ||
        autoScrollMode === "always" ||
        (autoScrollMode === "near-bottom" &&
          (effectiveForce ||
            (!host.chatFollowLocked &&
              (host.chatUserNearBottom || distanceFromBottom < NEAR_BOTTOM_THRESHOLD))));

      if (!shouldStick) {
        if (
          !host.chatPlacingReader &&
          (contentChanged || (options.source === "resize" && contentGrew))
        ) {
          host.chatNewMessagesBelow = true;
        }
        return;
      }
      if (effectiveForce) {
        host.chatHasAutoScrolled = true;
      }
      host.chatFollowLocked = false;
      const smoothEnabled =
        smooth &&
        (typeof window === "undefined" ||
          typeof window.matchMedia !== "function" ||
          !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      const scrollTop = scrollHeight;
      host.chatLastScrollTop = Math.max(0, scrollHeight - clientHeight);
      host.chatProgrammaticScrollTarget = scrollTop;
      host.chatIsProgrammaticScroll = true;
      if (target.dataset && target.dataset.pinkieProgrammaticScroll !== "1") {
        target.dataset.pinkieProgrammaticScroll = "1";
      }
      if (typeof target.scrollTo === "function") {
        target.scrollTo({ top: scrollTop, behavior: smoothEnabled ? "smooth" : "auto" });
      } else {
        target.scrollTop = scrollTop;
      }
      // Clear the flag after the scroll event has fired (sync or next microtask).
      requestAnimationFrame(() => {
        host.chatIsProgrammaticScroll = false;
        if (target.dataset?.pinkieProgrammaticScroll) {
          delete target.dataset.pinkieProgrammaticScroll;
        }
      });
      host.chatUserNearBottom = true;
      host.chatNewMessagesBelow = false;
      // In a mixed turn the next bubble/tool paint frequently lands just
      // before the delayed retry. Its geometry is already tracked by the
      // pane's ResizeObserver; polling it again forces an extra layout.
      if (options.observedStream && !manualScroll && !effectiveForce && !smoothEnabled) {
        return;
      }
      const retryDelay = effectiveForce ? 150 : 120;
      host.chatScrollTimeout = window.setTimeout(() => {
        host.chatScrollTimeout = null;
        const latest = pickScrollTarget();
        if (!latest) {
          return;
        }
        const latestDistanceFromBottom =
          latest.scrollHeight - latest.scrollTop - latest.clientHeight;
        // The delayed follow re-reads the user's latest scroll: once they have
        // scrolled away, neither "always" nor the initial force pulls them back.
        const shouldStickRetry =
          manualScroll ||
          (autoScrollMode !== "off" &&
            !host.chatFollowLocked &&
            (host.chatUserNearBottom || latestDistanceFromBottom < NEAR_BOTTOM_THRESHOLD));
        if (!shouldStickRetry) {
          return;
        }
        host.chatProgrammaticScrollTarget = latest.scrollHeight;
        host.chatIsProgrammaticScroll = true;
        if (latest.dataset) {
          latest.dataset.pinkieProgrammaticScroll = "1";
        }
        latest.scrollTop = latest.scrollHeight;
        requestAnimationFrame(() => {
          host.chatIsProgrammaticScroll = false;
          if (latest.dataset?.pinkieProgrammaticScroll) {
            delete latest.dataset.pinkieProgrammaticScroll;
          }
        });
        host.chatUserNearBottom = true;
      }, retryDelay);
    });
  });
}

export function followChatBottomClean(host: ChatScrollHost, thread: HTMLElement): boolean {
  const autoScrollMode = normalizeChatAutoScrollMode(host.settings?.chatAutoScroll);
  if (
    autoScrollMode === "off" ||
    host.chatFollowLocked ||
    !host.chatUserNearBottom ||
    !host.chatHasAutoScrolled
  ) {
    return false;
  }
  const scrollHeight = thread.scrollHeight;
  const clientHeight = thread.clientHeight;
  if (
    scrollHeight === host.chatLastScrollHeight &&
    host.chatProgrammaticScrollTarget === scrollHeight
  ) {
    host.chatNewMessagesBelow = false;
    return true;
  }
  host.chatLastScrollHeight = scrollHeight;
  host.chatLastScrollTop = Math.max(0, scrollHeight - clientHeight);
  host.chatProgrammaticScrollTarget = scrollHeight;
  host.chatIsProgrammaticScroll = true;
  if (thread.dataset) {
    thread.dataset.pinkieProgrammaticScroll = "1";
  }
  if (typeof thread.scrollTo === "function") {
    thread.scrollTo({ top: scrollHeight, behavior: "auto" });
  } else {
    thread.scrollTop = scrollHeight;
  }
  requestAnimationFrame(() => {
    host.chatIsProgrammaticScroll = false;
    if (thread.dataset?.pinkieProgrammaticScroll) {
      delete thread.dataset.pinkieProgrammaticScroll;
    }
  });
  host.chatUserNearBottom = true;
  host.chatNewMessagesBelow = false;
  return true;
}

export function handleChatScroll(host: ChatScrollHost, event: Event) {
  const container = event.currentTarget as HTMLElement | null;
  if (!container) {
    return;
  }
  if (
    host.chatIsProgrammaticScroll &&
    container.dataset?.pinkieProgrammaticScroll === "1" &&
    !host.chatFollowLocked &&
    host.chatUserNearBottom
  ) {
    return;
  }
  const scrollTop = Math.max(0, container.scrollTop);
  const delta = scrollTop - host.chatLastScrollTop;
  host.chatLastScrollTop = scrollTop;
  host.chatLastScrollHeight = container.scrollHeight;
  // Ignore scroll events that we ourselves triggered — they must not flip
  // chatUserNearBottom to false while streaming content grows the page.
  // Only suppress if scrollTop is still at or above the position we scrolled to;
  // if it dropped below, the user scrolled up during the guard window and we must
  // process the event so streaming stops pinning them back to the bottom.
  // WebView2 reports fractional scrollTop at desktop zoom, but scrollHeight
  // and clientHeight are integers. A target rounded down by less than one CSS
  // pixel isn't a reader scrolling up, even if the next chunk has arrived.
  const atProgrammaticTarget =
    host.chatIsProgrammaticScroll &&
    Math.abs(scrollTop + container.clientHeight - host.chatProgrammaticScrollTarget) < 1;
  const isUserScrollUp = delta < 0 && !(delta > -1 && atProgrammaticTarget);
  const isDeliberateScrollUp = delta < -HEADER_HIDE_SCROLL_DELTA;
  if (
    host.chatIsProgrammaticScroll &&
    !isUserScrollUp &&
    (atProgrammaticTarget ||
      scrollTop >= host.chatProgrammaticScrollTarget - container.clientHeight)
  ) {
    return;
  }
  const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
  if (host.chatWheelUpUntil !== undefined) {
    if (
      host.chatFollowLocked &&
      distanceFromBottom <= FOLLOW_REACQUIRE_THRESHOLD &&
      performance.now() < host.chatWheelUpUntil
    ) {
      return;
    }
    host.chatWheelUpUntil = undefined;
  }
  if (isUserScrollUp && distanceFromBottom > FOLLOW_REACQUIRE_THRESHOLD) {
    host.chatFollowLocked = true;
  } else if (distanceFromBottom <= FOLLOW_REACQUIRE_THRESHOLD) {
    host.chatFollowLocked = false;
  }
  host.chatUserNearBottom = !host.chatFollowLocked && distanceFromBottom < NEAR_BOTTOM_THRESHOLD;
  const hasUsefulScroll = container.scrollHeight - container.clientHeight > NEAR_BOTTOM_THRESHOLD;

  if (!hasUsefulScroll || scrollTop <= HEADER_SHOW_TOP_THRESHOLD || host.chatUserNearBottom) {
    host.chatHeaderControlsHidden = false;
  } else if (delta > HEADER_HIDE_SCROLL_DELTA) {
    host.chatHeaderControlsHidden = true;
  } else if (isDeliberateScrollUp) {
    host.chatHeaderControlsHidden = false;
  }

  // Clear the "new messages below" indicator when user scrolls back to bottom.
  if (host.chatUserNearBottom) {
    host.chatNewMessagesBelow = false;
  }
}

export function resetChatScroll(host: ChatScrollHost) {
  host.chatWheelUpUntil = undefined;
  host.chatHasAutoScrolled = false;
  host.chatUserNearBottom = true;
  host.chatFollowLocked = false;
  host.chatLastScrollTop = 0;
  host.chatLastScrollHeight = 0;
  host.chatHeaderControlsHidden = false;
  host.chatNewMessagesBelow = false;
  host.chatIsProgrammaticScroll = false;
  host.chatProgrammaticScrollTarget = 0;
}
