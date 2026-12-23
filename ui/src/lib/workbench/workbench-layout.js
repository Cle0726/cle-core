// Layout and sash listeners belong to one host. Focus restoration is fenced by
// the move generation and cancelled by the next real user interaction.
export function createWorkbenchLayout({
  elements,
  life,
  state,
  layoutState,
  store,
  wanted,
  enabledPref,
  mainContent,
}) {
  const {
    root,
    activity,
    sideSash,
    chatSash,
    benchTools,
    toggleButton,
    workspaceHeader,
    workspaceViews,
    codeView,
    chatView,
    panelSash,
  } = elements;
  const { setTimeout, clearTimeout, on: listen, requestAnimationFrame } = life;
  /* ───────── 布局与拖动 ───────── */
  let lastPlacement = "",
    workspaceTabMove = 0;
  const setStyle = (node, key, value) => {
    if (node.style[key] !== value) {
      node.style[key] = value;
    }
  };
  const setVariable = (node, key, value) => {
    if (node.style.getPropertyValue(key) !== value) {
      node.style.setProperty(key, value);
    }
  };
  const setAttr = (node, key, value) => {
    if (node.getAttribute(key) !== value) {
      node.setAttribute(key, value);
    }
  };
  function place() {
    if (!state.visible || !wanted() || !enabledPref(state.mode)) {
      return;
    }
    const content = mainContent();
    if (!content) {
      return;
    }
    const r = content.getBoundingClientRect();
    const { compactSide, workspaceView } = layoutState;
    const signature = [
      r.left,
      r.top,
      r.width,
      innerHeight,
      state.chatWidth,
      state.sideWidth,
      state.sideOpen,
      compactSide,
      state.panelHeight,
      state.panelOpen,
      workspaceView,
    ].join(":");
    if (
      lastPlacement === signature &&
      workspaceHeader.isConnected &&
      !workspaceHeader.hidden &&
      root.style.width
    ) {
      return;
    }
    lastPlacement = signature;
    const total = r.width;
    const narrow = total < 840;
    const compact = true;
    const chatPage = narrow && workspaceView === "chat";
    const viewParent = chatPage ? workspaceHeader : benchTools;
    const movingTabs = workspaceViews.parentElement !== viewParent;
    const focusedTab = movingTabs ? document.activeElement : null;
    const tabMove = movingTabs ? ++workspaceTabMove : workspaceTabMove;
    for (const [key, value] of Object.entries({
      pkWbCompact: compact ? "1" : "0",
      pkWbNarrow: narrow ? "1" : "0",
      pkWbView: narrow ? workspaceView : "both",
    })) {
      if (document.documentElement.dataset[key] !== value) {
        document.documentElement.dataset[key] = value;
      }
    }
    workspaceHeader.hidden = narrow && workspaceView === "code";
    if (workspaceHeader.parentElement !== document.body) {
      document.body.append(workspaceHeader);
    }
    if (movingTabs) {
      viewParent.prepend(workspaceViews);
    }
    setAttr(codeView, "aria-selected", String(workspaceView === "code"));
    setAttr(chatView, "aria-selected", String(workspaceView === "chat"));
    const minChat = 320,
      minBench = Math.min(Math.max(560, total * 0.6), total - minChat);
    const chat = Math.min(Math.max(state.chatWidth, minChat), Math.max(minChat, total - minBench));
    const bench = narrow ? total : Math.max(0, total - chat);
    setStyle(workspaceHeader, "left", (narrow ? r.left : r.left + bench) + "px");
    setStyle(workspaceHeader, "width", (narrow ? total : chat) + "px");
    const top = Math.max(r.top, 0);
    const s = root.style;
    const want = {
      left: r.left + "px",
      top: top + "px",
      width: bench + "px",
      height: innerHeight - top + "px",
    };
    for (const [k, v] of Object.entries(want)) {
      if (s[k] !== v) {
        s[k] = v;
      }
    }
    setVariable(document.documentElement, "--pk-wb-w", (narrow ? 0 : bench) + "px");
    setVariable(
      document.documentElement,
      "--pk-wb-headroom",
      (narrow && !chatPage ? 0 : 36) + "px",
    );
    const smallSide = bench < 520;
    const showSide = state.sideOpen && (!smallSide || compactSide);
    setVariable(
      root,
      "--pk-wb-side",
      (showSide && !smallSide ? Math.min(state.sideWidth, Math.max(170, bench * 0.32)) : 46) + "px",
    );
    setVariable(root, "--pk-wb-panel", (state.panelOpen ? state.panelHeight : 0) + "px");
    root.classList.toggle("is-side-closed", !showSide);
    root.classList.toggle("is-side-overlay", smallSide && showSide);
    activity.classList.toggle("is-vertical", !showSide || smallSide);
    root.classList.toggle("is-panel-closed", !state.panelOpen);

    if (narrow && focusedTab === (chatPage ? chatView : codeView)) {
      // The returning bar can stay hidden during its entrance. Restore only
      // the focused tab for this move, and never override a newer user action.
      const cancel = new AbortController();
      const timeout = setTimeout(() => cancel.abort(), 1200);
      cancel.signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
      for (const event of ["focusin", "keydown", "pointerdown"]) {
        listen(document, event, () => cancel.abort(), {
          capture: true,
          once: true,
          signal: cancel.signal,
        });
      }
      const restoreTabFocus = () => {
        if (cancel.signal.aborted) {
          return;
        }
        if (
          tabMove !== workspaceTabMove ||
          !state.visible ||
          workspaceViews.parentElement !== viewParent ||
          focusedTab.getAttribute("aria-selected") !== "true" ||
          document.activeElement !== document.body
        ) {
          cancel.abort();
          return;
        }
        if (getComputedStyle(focusedTab).visibility === "visible") {
          focusedTab.focus({ preventScroll: true });
        }
        if (!cancel.signal.aborted) {
          requestAnimationFrame(restoreTabFocus);
        }
      };
      requestAnimationFrame(restoreTabFocus);
    }
  }
  function placeReopen() {
    // The rail belongs to the chat, and cannot cover a peeking history sidebar.
    const rail = document.querySelector(".chat-workspace-rail");
    const parent = rail || document.body;
    if (toggleButton.parentElement !== parent) {
      parent.prepend(toggleButton);
    }
    toggleButton.classList.toggle("is-in-rail", Boolean(rail));
    toggleButton.style.removeProperty("left");
    toggleButton.style.removeProperty("top");
  }
  let cancelSashDrag = null;
  function dragSash(sash, onMove, onEnd) {
    sash.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !state.visible) {
        return;
      }
      event.preventDefault();
      cancelSashDrag?.();
      const pointerId = event.pointerId;
      sash.setPointerCapture(pointerId);
      sash.classList.add("is-dragging");
      root.classList.add("is-dragging");
      const start = { x: event.clientX, y: event.clientY };
      const move = (e) => {
        if (e.pointerId === pointerId) {
          onMove(e.clientX - start.x, e.clientY - start.y, e);
        }
      };
      let finished = false;
      const finish = (e) => {
        if (finished || (e && e.pointerId !== pointerId)) {
          return;
        }
        finished = true;
        sash.removeEventListener("pointermove", move);
        for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
          sash.removeEventListener(type, finish);
        }
        sash.classList.remove("is-dragging");
        root.classList.remove("is-dragging");
        if (cancelSashDrag === finish) {
          cancelSashDrag = null;
        }
        if (sash.hasPointerCapture(pointerId)) {
          sash.releasePointerCapture(pointerId);
        }
        onEnd?.();
      };
      cancelSashDrag = finish;
      sash.addEventListener("pointermove", move);
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
        sash.addEventListener(type, finish);
      }
      onMove(0, 0, event, true);
    });
  }
  {
    let base;
    dragSash(
      sideSash,
      (dx, dy, e, first) => {
        if (first) {
          base = state.sideWidth;
        }
        state.sideWidth = Math.min(Math.max(base + dx, 170), 560);
        place();
      },
      () => store.set("sideWidth", state.sideWidth),
    );
  }
  {
    let base;
    dragSash(
      chatSash,
      (dx, dy, e, first) => {
        if (first) {
          base = state.chatWidth;
        }
        state.chatWidth = Math.min(Math.max(base - dx, 340), innerWidth * 0.7);
        place();
      },
      () => store.set("chatWidth", state.chatWidth),
    );
  }
  {
    let base;
    dragSash(
      panelSash,
      (dx, dy, e, first) => {
        if (first) {
          base = state.panelHeight;
        }
        state.panelHeight = Math.min(Math.max(base - dy, 120), innerHeight * 0.75);
        place();
      },
      () => store.set("panelHeight", state.panelHeight),
    );
  }
  sideSash.addEventListener("dblclick", () => {
    state.sideWidth = 220;
    store.set("sideWidth", 220);
    place();
  });
  chatSash.addEventListener("dblclick", () => {
    state.chatWidth = 380;
    store.set("chatWidth", 380);
    place();
  });

  return {
    place,
    placeReopen,
    invalidatePlacement: () => {
      lastPlacement = "";
    },
    cancelDrag: () => cancelSashDrag?.(),
  };
}
