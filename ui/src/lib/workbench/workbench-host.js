import { disposeWorkbenchCode, mountWorkbenchCodeFallback } from "./code-editor-boot.ts";
import { mountWorkbenchStatus } from "./status-bar-boot.ts";
import { createWorkbenchElements } from "./workbench-elements.js";
import { createWorkbenchLayout } from "./workbench-layout.js";
import * as panels from "./workbench-panel-term.ts";
import * as scm from "./workbench-scm-ext.ts";
import { renderProjectSearch } from "./workbench-search-boot.ts";
import * as shell from "./workbench-shell.ts";
import { tabLifecycle } from "./workbench-tabs-boot.ts";
import { WORKBENCH_TERM } from "./workbench-term-boot.ts";
import { createWorkbenchTheme } from "./workbench-theme.js";
/**
 * Native browser host for the control UI. workbench.ts owns the state model,
 * tab transitions and file actions; this module binds them to the live DOM,
 * current session and editor. It is loaded only by boot step 562.
 */
import * as core from "./workbench.ts";

export function mountNativeWorkbench(life, loadWorkbenchMonaco) {
  if (window["__pinkieWorkbench"] || !document.body) {
    return;
  }

  const {
    on: listen,
    poll,
    resize,
    observe,
    setTimeout,
    clearTimeout,
    requestAnimationFrame,
  } = life;
  const assetBase = new URL(
    "./",
    new URL(window["__pinkieAsset"]?.("laolao-workbench.js") || "./", document.baseURI),
  );
  const BASE =
    assetBase.origin === location.origin ? assetBase.href : new URL("./", location.href).href;
  const {
    WORKBENCH_MODES: MODES,
    WORKBENCH_MODE_NAMES: MODE_NAME,
    basename,
    dirname,
    join,
    shellQuote,
  } = core;
  const el = (...args) => core.el(document, ...args);
  const icon = (...args) => core.icon(document, ...args);
  const button = (...args) => core.button(document, ...args);
  const store = core.createStore({
    getItem: (k) => localStorage.getItem(k),
    setItem: (k, v) => localStorage.setItem(k, v),
  });
  const state = core.createInitialWorkbenchState(store);
  const tracker = core.createHeldFilesTracker(),
    { extraStatus, held } = tracker;
  const heldOf = (path) => core.heldOf(tracker, path, absolute);
  async function gwRequest(method, params, timeout) {
    if (life.disposed) {
      throw new Error("工作台已关闭");
    }
    const sidebar = window["__laolaoSidebar"],
      gateway = window.Pinkie?.gateway;
    const result =
      typeof sidebar?.gwRequest === "function"
        ? await sidebar.gwRequest(method, params, timeout)
        : typeof gateway?.request === "function"
          ? await gateway.request(method, params, timeout)
          : await Promise.reject(new Error("还没连上网关"));
    if (life.disposed) {
      throw new Error("工作台已关闭");
    }
    return result;
  }
  const scopedRequest = core.createRpc({ gateway: { request: gwRequest } }, () => state.key);
  const rpc = scopedRequest;
  const toast = (message, action) => showNotice(message, action);
  const debounce = (fn, ms) => core.debounce({ setTimeout, clearTimeout }, fn, ms);
  const isMac = /Mac/.test(navigator.platform),
    benchKey = (e) => core.benchKey({ isMac }, e),
    keyLabel = (s) => core.keyLabel({ isMac }, s);

  const api = {
    state,
    open: (path, options) => openFile(path, options),
    refresh: () => refreshAll(),
    extraStatus,
    held,
    rel: (path) => relativePath(path),
    diff: async (path) => {
      if (!state.git) {
        try {
          state.git = await rpc("pinkie.fs.git");
        } catch {
          state.git = null;
        }
      }
      return state.git?.repo ? openDiff(path, false) : openFile(path, { pinned: true });
    },
    show: async () => {
      if (!wanted()) {
        return false;
      }
      state.mode = document.documentElement.dataset.laolaoMode || "";
      if (!enabledPref(state.mode)) {
        setEnabled(true);
      }
      layoutState.workspaceView = "code";
      place();
      for (let i = 0; i < 60 && !life.disposed && !state.info; i++) {
        await life.delay(50);
      }
      return Boolean(state.visible && state.info && !state.info.error);
    },
  }; // R5 ①：Metre 文件签条用 show / rel / diff
  /* ───────── 让模型看见当前工作台和运行现场 ───────── */
  const contextClientId =
    crypto.randomUUID?.() ?? `workbench-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  // 每个聊天会话一个终端（R2）：终端现场、会话↔终端对应表都在 laolao-workbench-term.js，这里只留调用点。
  // 单独注入工作台、没带 laolao-workbench-term.js 时（如只加载本文件的测试页）终端整块不可用，其他照常。
  const TERM = window.Pinkie?.workbench?.term ?? WORKBENCH_TERM;
  const terminalContext = TERM
      ? TERM.createContext()
      : { adopt: () => false, input: () => false, event: () => false, snapshot: () => [] },
    contextSent = new Map();
  let contextQueue = Promise.resolve(),
    contextBusy = 0;
  const adoptTerminalContext = (...args) => {
    if (terminalContext.adopt(...args)) {
      contextSoon();
    }
  };
  listen(window, "pinkie:gateway-event", (event) => {
    const { event: name, payload } = event.detail || {};
    if (name === "terminal.data") {
      termSession?.control.noteOutput(payload?.sessionId);
    }
    if (terminalContext.event(name, payload)) {
      contextSoon();
    }
  });
  function workbenchSnapshot(key) {
    const active = state.visible && key === sessionKey();
    const ready = active && key === state.key && Boolean(state.info?.root);
    const snapshot = {
      active,
      root: ready ? state.root : "",
      activeFile: null,
      diagnostics: [],
      terminals: [],
    };
    if (!ready) {
      return snapshot;
    }
    const tab = findTab(state.active),
      model = tab?.kind === "text" ? tab.model : null;
    const position = model && editor?.getModel() === model ? editor.getPosition() : null;
    if (tab && !["page", "pending", "loading"].includes(tab.kind)) {
      const line = position?.lineNumber || 1,
        selection = model && editor?.getModel() === model ? editor.getSelection() : null;
      const excerptStartLine = Math.max(1, line - 15);
      snapshot.activeFile = {
        path: tab.kind === "diff" ? tab.source : tab.path,
        language: model?.getLanguageId() || "",
        dirty: Boolean(tab.dirty),
        line,
        column: position?.column || 1,
        selection:
          selection && !selection.isEmpty()
            ? {
                startLine: selection.startLineNumber,
                endLine: selection.endLineNumber,
                text: model.getValueInRange(selection).slice(0, 2000),
              }
            : null,
        unsavedExcerpt:
          tab.dirty && model
            ? model
                .getLinesContent()
                .slice(excerptStartLine - 1, line + 15)
                .join("\n")
                .slice(0, 4000)
            : "",
        excerptStartLine,
      };
    }
    const modelPaths = new Map(
      state.tabs.filter((t) => t.model).map((t) => [t.model.uri.toString(), t.path]),
    );
    snapshot.diagnostics = (modelPaths.size ? window.monaco?.editor.getModelMarkers({}) || [] : [])
      .filter(
        (m) => modelPaths.has(m.resource.toString()) && (m.severity === 8 || m.severity === 4),
      )
      .toSorted((a, b) => b.severity - a.severity)
      .slice(0, 30)
      .map((m) => ({
        path: modelPaths.get(m.resource.toString()),
        line: m.startLineNumber,
        column: m.startColumn,
        severity: m.severity === 8 ? "error" : "warning",
        message: m.message,
        source: m.source || "",
      }));
    snapshot.terminals = terminalContext.snapshot(key, state.root);
    return snapshot;
  }
  function publishContext(forMessage, requestedKey, closed = false) {
    // Resolve an omitted key inside the workbench's own scope. Keeping this
    // call out of the default parameter prevents the production bundle from
    // binding it to another module's session reader.
    const key = requestedKey === undefined ? sessionKey() : requestedKey;
    if (!/^agent:(project|learning|unrestricted|metre):/.test(key)) {
      return Promise.resolve();
    }
    if (!forMessage && !closed && contextBusy) {
      return Promise.resolve();
    }
    contextBusy++;
    const task = contextQueue
      .catch(() => {})
      .then(async () => {
        const snapshot = closed ? { active: false } : workbenchSnapshot(key);
        const signature = JSON.stringify(snapshot),
          previous = contextSent.get(key);
        if (!forMessage && !closed && !snapshot.active && !previous) {
          return;
        }
        if (
          !forMessage &&
          previous?.signature === signature &&
          (!snapshot.active || Date.now() - previous.at < 15000)
        ) {
          return;
        }
        await rpc(
          "pinkie.workbench.context",
          { sessionKey: key, clientId: contextClientId, forMessage, ...snapshot },
          8000,
        );
        contextSent.set(key, { signature, at: Date.now() });
        if (contextSent.size > 40) {
          contextSent.delete(contextSent.keys().next().value);
        }
      });
    contextQueue = task;
    return task.finally(() => {
      contextBusy--;
    });
  }
  const contextSoon = debounce(() => void publishContext(false, sessionKey()).catch(() => {}), 180);
  // 聊天发送流程会等待这一帧现场同步完成，避免用户刚运行出错就发送时读到旧状态。
  api.flushContext = async (key) => {
    if (
      /^agent:(project|learning|unrestricted|metre):/.test(key) &&
      wanted() &&
      key === sessionKey() &&
      (state.key !== key || !state.info?.root)
    ) {
      await switchSession(key);
    }
    return publishContext(true, key);
  };

  /* ───────── 文件图标（material-icon-theme 精选） ───────── */
  let iconMap = null,
    iconsRequested = false;
  function requestIcons() {
    if (iconsRequested) {
      return;
    }
    iconsRequested = true;
    void core.loadFileIconMap(fetch, BASE + "laolao-vendor-fileicons/icons.json").then((map) => {
      if (
        !life.disposed &&
        map?.fileNames &&
        map.fileExtensions &&
        map.folderNames &&
        map.folderNamesExpanded
      ) {
        iconMap = map;
        renderTree();
        // Only file icons changed. Do not recreate extension actions or
        // repaint the independent terminal toggle when the manifest arrives.
        if (state.tabs.length) {
          renderTabList();
        }
      }
    });
  }
  const fileIcon = (...args) =>
    core.fileIcon(document, BASE + "laolao-vendor-fileicons/", iconMap, ...args);
  const layoutState = { workspaceView: "code", compactSide: false };
  const elements = createWorkbenchElements({
    state,
    el,
    icon,
    button,
    keyLabel,
    activate,
    showMenu,
    togglePanel,
    askPinkie,
    setEnabled,
    toggleView,
    resize,
    selectWorkspaceView: (value) => {
      layoutState.workspaceView = value;
      place();
    },
  });
  const {
    root,
    activity,
    side,
    status,
    activityButtons,
    actTerminal,
    sideTitle,
    sideActions,
    sideBody,
    editorArea,
    tabsBar,
    tabsList,
    tabsActions,
    updateTabsOverflow,
    crumbs,
    notice,
    monacoHost,
    diffHost,
    preview,
    welcome,
    panelHead,
    panelBody,
    toggleButton,
    quick,
    menu,
    workspaceHeader,
  } = elements;
  const { applyTheme, applyCardColors, themeColors } = createWorkbenchTheme(root);
  /* ───────── 何时出现 ───────── */
  // Every new window starts on the chat home. Opening the editor is an
  // explicit choice for this window; project files and tabs stay persisted.
  const openWorkbenchModes = new Set();
  const enabledPref = (mode) => openWorkbenchModes.has(mode);
  function setEnabled(on) {
    if (on) {
      openWorkbenchModes.add(state.mode);
    } else {
      openWorkbenchModes.delete(state.mode);
    }
    sync();
    if (on) {
      setTimeout(() => {
        if (state.visible && wanted()) {
          if (state.active) {
            editor?.focus();
          } else {
            sideBody.focus();
          }
        }
      }, 60);
    }
  }
  const mainContent = () => document.querySelector("main.content.content--chat");
  function wanted() {
    const mode = document.documentElement.dataset.laolaoMode || "";
    return (
      MODES.has(mode) &&
      !document.documentElement.matches(
        '[data-laolao-workspace-split="1"], [data-laolao-workspace-dock="1"], [data-laolao-browser-workspace="1"]',
      ) &&
      /\/chat\/?$/.test(location.pathname) &&
      Boolean(mainContent()) &&
      innerWidth >= 600 &&
      /^agent:(project|learning|unrestricted|metre):/.test(sessionKey())
    );
  }
  const sessionKey = () => new URLSearchParams(location.search).get("session") || "";
  const { place, placeReopen, invalidatePlacement, cancelDrag } = createWorkbenchLayout({
    elements,
    life,
    state,
    layoutState,
    store,
    wanted,
    enabledPref,
    mainContent,
  });
  function sync() {
    if (life.disposed) {
      return;
    }
    const mode = document.documentElement.dataset.laolaoMode || "";
    if (mode !== state.mode) {
      state.mode = mode;
    }
    const can = wanted();
    const show = can && enabledPref(mode);
    toggleButton.hidden = !can || show;
    if (!root.isConnected) {
      document.body.append(root, toggleButton, quick, menu, workspaceHeader);
    }
    if (show !== state.visible) {
      state.visible = show;
      invalidatePlacement();
      if (!show) {
        hideQuick();
        hideMenu();
      }
    }
    // Async file/editor loads can finish after the user closes the bench.
    // Reconcile the whole surface on every sync, not only on a state change.
    if (root.hidden !== !show) {
      root.hidden = !show;
    }
    if (show) {
      if (document.documentElement.dataset.pinkieWb !== "on") {
        document.documentElement.dataset.pinkieWb = "on";
      }
    } else {
      cancelDrag();
      if (!workspaceHeader.hidden) {
        workspaceHeader.hidden = true;
      }
      for (const key of ["pinkieWb", "pkWbCompact", "pkWbNarrow", "pkWbView"]) {
        if (key in document.documentElement.dataset) {
          delete document.documentElement.dataset[key];
        }
      }
      document.documentElement.style.removeProperty("--pk-wb-w");
      document.documentElement.style.removeProperty("--pk-wb-headroom");
    }
    if (show) {
      requestIcons();
      if (!root.style.getPropertyValue("--wb-editor")) {
        applyCardColors();
      }
      place();
      const key = sessionKey();
      if (key !== state.key) {
        switchSession(key);
      }
    } else if (can) {
      placeReopen();
    }
    contextSoon();
  }

  function toggleView(id) {
    if (root.clientWidth < 520) {
      layoutState.compactSide = !(layoutState.compactSide && state.view === id);
      state.view = id;
      state.sideOpen = true;
      renderSide();
      place();
      return;
    }
    if (state.view === id && state.sideOpen) {
      state.sideOpen = false;
    } else {
      state.view = id;
      state.sideOpen = true;
    }
    store.set("view", state.view);
    store.set("sideOpen", state.sideOpen);
    renderSide();
    place();
    if (state.sideOpen && id === "search") {
      setTimeout(() => side.querySelector(".pk-wb-search__query")?.focus(), 30);
    }
  }
  function openView(id) {
    if (root.clientWidth < 520) {
      layoutState.compactSide = true;
    }
    state.view = id;
    state.sideOpen = true;
    store.set("view", id);
    store.set("sideOpen", true);
    renderSide();
    place();
    if (id === "search") {
      setTimeout(() => {
        const q = side.querySelector(".pk-wb-search__query");
        q?.focus();
        q?.select();
      }, 30);
    }
  }
  function togglePanel(tab, force) {
    const open = force ?? !(state.panelOpen && state.panelTab === tab);
    state.panelOpen = open;
    if (tab) {
      state.panelTab = tab;
    }
    store.set("panelOpen", open);
    renderPanel();
    place();
  }
  /* ───────── 会话 / 根目录 ───────── */
  let sessionLoadGeneration = 0;
  async function switchSession(key) {
    const generation = ++sessionLoadGeneration;
    const isCurrent = () =>
      generation === sessionLoadGeneration && state.key === key && sessionKey() === key;
    persistTabs();
    if (state.key !== key) {
      parkTerminal(state.key, state.root);
    }
    if (state.key && state.key !== key) {
      void publishContext(false, state.key, true).catch(() => {});
    }
    state.key = key;
    state.info = null;
    if (!key) {
      return;
    }
    let info;
    try {
      info = await rpc("pinkie.fs.status");
    } catch (error) {
      if (isCurrent()) {
        state.info = { error: error.message };
        if (state.visible) {
          renderSide();
          renderWelcome();
          renderStatus();
        }
      }
      return;
    }
    if (!isCurrent()) {
      return;
    }
    const changed = info.root !== state.root;
    state.info = info;
    state.root = info.root;
    state.referenceFolders = store
      .get("references." + info.agentId, [])
      .filter((item) => item && typeof item.path === "string" && item.path.startsWith("/"))
      .slice(0, 8);
    const restore = changed || (!state.tree.has("") && !state.tabs.length);
    if (changed) {
      closeAllTabs(true);
      state.tree.clear();
      state.expanded = new Set(store.get("expanded." + info.root, []));
      state.selected = "";
      state.files = null;
      state.git = null;
      state.search.results = null;
    }
    // A newer status request may adopt the same root while its first list is
    // still pending. The newer generation must load that missing list itself.
    if (changed || !state.tree.has("")) {
      await loadDir("");
      if (!isCurrent()) {
        return;
      }
      if (restore) {
        restoreTabs();
      }
    }
    if (!isCurrent()) {
      return;
    }
    if (state.visible) {
      renderAll();
    }
    refreshGit();
    void fileList().then(() => loadExtensions(true));
    const terminal = terminalBridge.getTerminalElement();
    if (terminal) {
      terminal.agentId = info.agentId;
    }
    contextSoon();
  }
  // Resolve each method at call time: a legacy host or a later boot can publish
  // a partial owner after this shell has been mounted. A claimed operation never
  // falls through, even when the public owner rejects or returns undefined.
  const tabMethod = (name) => {
    const registered = window.Pinkie?.workbench?.tabLifecycle?.[name];
    return typeof registered === "function" ? registered : tabLifecycle[name];
  };
  const persistTabs = () => tabMethod("persistTabs")(store, state);
  const restoreTabs = () => tabMethod("restoreTabs")(store, state, activate);
  /* ───────── 资源管理器 ───────── */
  const loadingDirs = new Set();
  function treeContext() {
    const { key, root: folder } = state,
      gen = sessionLoadGeneration;
    return {
      state,
      rpc,
      isCurrent: () =>
        !life.disposed &&
        key === state.key &&
        folder === state.root &&
        gen === sessionLoadGeneration,
    };
  }
  function loadDir(path) {
    return core.loadDir(treeContext(), path);
  }
  function refreshTree() {
    return core.refreshTree(treeContext(), renderTree);
  }
  const refreshSoon = debounce(() => {
    if (state.visible) {
      refreshTree();
      refreshGit();
      state.files = null;
      checkOpenFiles();
    }
  }, 700);

  function visibleRows() {
    return core.visibleRows(state, {
      ensureDirLoaded: (dir) => {
        const { key } = state,
          token = key + "\0" + dir;
        if (loadingDirs.has(token)) {
          return;
        }
        loadingDirs.add(token);
        void loadDir(dir).finally(() => {
          loadingDirs.delete(token);
          if (!life.disposed && key === state.key) {
            renderTree();
          }
        });
      },
    });
  }
  function renderTree() {
    if (state.view !== "explorer" || !state.sideOpen) {
      return;
    }
    const list = sideBody.querySelector(".pk-wb-tree");
    if (!list) {
      return;
    }
    const dirty = new Set(state.tabs.filter((t) => t.dirty).map((t) => t.path)),
      frag = document.createDocumentFragment();
    if (!state.info?.bound || (!state.tree.get("")?.length && !state.tree.get("")?.error)) {
      const empty = el("div", "pk-wb-empty");
      if (!state.info?.bound) {
        empty.append(
          el("p", "", "打开项目文件夹，在项目里写代码、运行和管理 Git。"),
          Object.assign(el("button", "pk-wb-btn pk-wb-open-project", "打开项目文件夹…"), {
            type: "button",
            onclick: () => pickAndBindFolder(),
          }),
        );
      } else {
        empty.append(
          el("p", "", "这个文件夹还是空的。"),
          Object.assign(el("button", "pk-wb-btn", "新建文件"), {
            type: "button",
            onclick: () => newEntry("", "file"),
          }),
        );
      }
      frag.append(empty);
    }
    for (const row of visibleRows()) {
      if (row.section) {
        const heading = el("div", "pk-wb-reference-head");
        heading.append(
          el("span", "", row.section),
          button("folder-opened", "浏览其他文件夹（不切换项目）", () => browseReferenceFolder()),
        );
        frag.append(heading);
        continue;
      }
      if (row.error) {
        const e = el("div", "pk-wb-row pk-wb-row--error", row.error);
        e.style.setProperty("--depth", row.depth);
        frag.append(e);
        continue;
      }
      const { entry, depth, open, deco } = row;
      const item = el("div", "pk-wb-row");
      item.setAttribute("role", "treeitem");
      item.tabIndex = -1;
      item.dataset.path = entry.path;
      item.dataset.kind = entry.kind;
      if (row.referenceRoot) {
        item.classList.add("is-reference-root");
        item.title = entry.path;
      }
      if (entry.kind === "dir") {
        item.setAttribute("aria-expanded", String(open));
      }
      item.style.setProperty("--depth", depth);
      if (entry.path === state.selected) {
        item.classList.add("is-selected");
      }
      if (entry.path === state.active) {
        item.classList.add("is-active");
      }
      item.append(
        icon(
          entry.kind === "dir" ? (open ? "chevron-down" : "chevron-right") : "blank",
          "pk-wb-row__twist",
        ),
        fileIcon(entry.name, entry.kind, open),
        el("span", "pk-wb-row__name", entry.name),
      );
      if (dirty.has(entry.path)) {
        item.append(el("span", "pk-wb-row__dirty"));
      }
      if (deco) {
        item.dataset.git = deco;
        item.append(el("span", "pk-wb-row__git", deco === "U" ? "U" : deco === "C" ? "!" : deco));
      }
      item.draggable = !readOnlyPath(entry.path);
      frag.append(item);
    }
    list.replaceChildren(frag);
  }
  function toggleDir(path, force) {
    return core.toggleDir({ state, treeLoad: treeContext(), renderTree, persistTabs }, path, force);
  }
  function revealInTree(path) {
    return core.revealInTree(
      {
        state,
        treeLoad: treeContext(),
        store,
        renderTree,
        scrollRowIntoView: (p) =>
          sideBody
            .querySelector('.pk-wb-row[data-path="' + CSS.escape(p) + '"]')
            ?.scrollIntoView({ block: "nearest" }),
      },
      path,
    );
  }
  function treeEvents(list) {
    list.addEventListener("click", (event) => {
      const row = event.target.closest(".pk-wb-row[data-path]");
      if (!row) {
        return;
      }
      state.selected = row.dataset.path;
      if (row.dataset.kind === "dir") {
        void toggleDir(row.dataset.path);
      } else {
        void openFile(row.dataset.path, { preview: true });
        renderTree();
      }
      row.focus({ preventScroll: true });
    });
    list.addEventListener("dblclick", (event) => {
      const row = event.target.closest('.pk-wb-row[data-kind="file"]');
      if (row) {
        pinTab(row.dataset.path);
      }
    });
    list.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      const { path = "", kind = "dir" } =
        event.target.closest(".pk-wb-row[data-path]")?.dataset || {};
      if (path) {
        state.selected = path;
        renderTree();
      }
      treeMenu(path, kind, event.clientX, event.clientY);
    });
    list.addEventListener("keydown", (event) => {
      const rows = [...list.querySelectorAll(".pk-wb-row[data-path]")];
      const index = rows.findIndex((r) => r.dataset.path === state.selected);
      const current = rows[index];
      const go = (i) => {
        const r = rows[Math.max(0, Math.min(rows.length - 1, i))];
        if (!r) {
          return;
        }
        state.selected = r.dataset.path;
        renderTree();
        list.querySelector(".is-selected")?.focus();
        list.querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
      };
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        go(index + (event.key === "ArrowDown" ? 1 : -1));
      } else if (event.key === "ArrowRight" && current?.dataset.kind === "dir") {
        event.preventDefault();
        void toggleDir(current.dataset.path, true);
      } else if (event.key === "ArrowLeft" && current) {
        event.preventDefault();
        if (current.dataset.kind === "dir" && state.expanded.has(current.dataset.path)) {
          void toggleDir(current.dataset.path, false);
        } else {
          const parent = dirname(current.dataset.path);
          if (parent) {
            state.selected = parent;
            renderTree();
          }
        }
      } else if (event.key === "Enter" && current) {
        event.preventDefault();
        if (isMac) {
          startRename(current.dataset.path);
        } else {
          current.click();
        }
      } else if (event.key === "F2" && current) {
        event.preventDefault();
        startRename(current.dataset.path);
      } else if (
        ((event.key === "Backspace" && event.metaKey) || event.key === "Delete") &&
        current
      ) {
        event.preventDefault();
        void trashPath(current.dataset.path);
      } else if (event.key === " " && current?.dataset.kind === "file") {
        event.preventDefault();
        void openFile(current.dataset.path, { preview: true });
      }
    });
    // 拖动到文件夹 = 移动
    list.addEventListener("dragstart", (event) => {
      const row = event.target.closest(".pk-wb-row[data-path]");
      if (!row) {
        return;
      }
      event.dataTransfer.setData("text/x-pinkie-path", row.dataset.path);
      event.dataTransfer.setData("text/plain", row.dataset.path);
      event.dataTransfer.effectAllowed = "move";
    });
    list.addEventListener("dragover", (event) => {
      if (!event.dataTransfer.types.includes("text/x-pinkie-path")) {
        return;
      }
      event.preventDefault();
      list.querySelectorAll(".is-drop").forEach((n) => n.classList.remove("is-drop"));
      const row = event.target.closest(".pk-wb-row[data-path]");
      (row?.dataset.kind === "dir"
        ? row
        : row
          ? list.querySelector(
              '.pk-wb-row[data-path="' + CSS.escape(dirname(row.dataset.path)) + '"]',
            )
          : null
      )?.classList.add("is-drop");
      if (!row) {
        list.classList.add("is-drop-root");
      }
    });
    list.addEventListener("dragleave", (event) => {
      if (!list.contains(event.relatedTarget)) {
        list.querySelectorAll(".is-drop").forEach((n) => n.classList.remove("is-drop"));
        list.classList.remove("is-drop-root");
      }
    });
    list.addEventListener("drop", (event) => {
      const from = event.dataTransfer.getData("text/x-pinkie-path");
      list.querySelectorAll(".is-drop").forEach((n) => n.classList.remove("is-drop"));
      list.classList.remove("is-drop-root");
      if (!from) {
        return;
      }
      event.preventDefault();
      const row = event.target.closest(".pk-wb-row[data-path]");
      const dir = row
        ? row.dataset.kind === "dir"
          ? row.dataset.path
          : dirname(row.dataset.path)
        : "";
      if (dir === dirname(from) || dir === from || dir.startsWith(from + "/")) {
        return;
      }
      void movePath(from, join(dir, basename(from)));
    });
  }
  function treeMenu(path, kind, x, y) {
    const dir = kind === "dir" ? path : dirname(path),
      readOnly = readOnlyPath(path);
    const items = readOnly
      ? []
      : [
          { label: "新建文件…", icon: "new-file", run: () => newEntry(dir, "file") },
          { label: "新建文件夹…", icon: "new-folder", run: () => newEntry(dir, "dir") },
        ];
    if (path) {
      items.push(
        "-",
        ...(kind === "file"
          ? [
              { label: "打开", icon: "go-to-file", run: () => openFile(path) },
              {
                label: "让碧琪看看这个文件",
                icon: "comment-discussion",
                run: () => askAboutFile(path),
              },
            ]
          : [{ label: "在终端中打开", icon: "terminal", run: () => terminalCd(path) }]),
        {
          label: "在访达中显示",
          icon: "folder-opened",
          run: () => rpc("pinkie.fs.reveal", { path }).catch((e) => toast(e.message)),
        },
        "-",
        { label: "复制路径", icon: "copy", key: "⌥⌘C", run: () => copyText(absolute(path)) },
        { label: "复制相对路径", icon: "copy", key: "⌥⇧⌘C", run: () => copyText(path) },
        ...(!readOnly
          ? [
              "-",
              { label: "重命名…", icon: "edit", key: "F2", run: () => startRename(path) },
              { label: "删除", icon: "trash", key: "⌘⌫", run: () => trashPath(path) },
            ]
          : []),
      );
    } else {
      items.push(
        "-",
        {
          label: "在访达中显示项目",
          icon: "folder-opened",
          run: () => rpc("pinkie.fs.reveal", { path: "" }).catch((e) => toast(e.message)),
        },
        { label: "刷新", icon: "refresh", run: () => refreshAll() },
      );
    }
    showMenu(items, x, y, {
      path,
      kind,
      key: state.key,
      root: state.root,
      mode: state.mode,
      generation: sessionLoadGeneration,
    });
  }
  const absolute = (path) =>
    path.startsWith("/") ? path : state.root.replace(/\/$/, "") + (path ? "/" + path : "");
  const readOnlyPath = (path) =>
    !state.info?.unrestricted &&
    String(path).startsWith("/") &&
    path !== state.root &&
    !path.startsWith(state.root.replace(/\/$/, "") + "/");
  function copyText(text) {
    navigator.clipboard?.writeText(text).then(
      () => toast("已复制：" + text),
      () => toast("复制失败"),
    );
  }

  function inlineInput(row, initial, onDone, select) {
    return core.inlineInput(row, initial, onDone, { doc: document, selectStem: select });
  }
  async function newEntry(dir, kind) {
    if (state.view !== "explorer" || !state.sideOpen) {
      openView("explorer");
    }
    if (dir) {
      await toggleDir(dir, true);
    }
    const list = sideBody.querySelector(".pk-wb-tree");
    const ghost = el("div", "pk-wb-row pk-wb-row--ghost");
    const depth = dir ? dir.split("/").length : 0;
    ghost.style.setProperty("--depth", depth);
    ghost.append(
      icon("blank", "pk-wb-row__twist"),
      fileIcon(kind === "dir" ? "folder" : "file", kind, false),
    );
    const anchor = dir
      ? list.querySelector('.pk-wb-row[data-path="' + CSS.escape(dir) + '"]')
      : null;
    if (anchor) {
      anchor.after(ghost);
    } else {
      list.prepend(ghost);
    }
    inlineInput(ghost, "", async (name) => {
      ghost.remove();
      if (!name) {
        return;
      }
      if (/[\\:]/.test(name) || name.split("/").some((p) => p === ".." || p === "")) {
        toast("名字里不能有 \\ : 或 ..");
        return;
      }
      const path = join(dir, name);
      try {
        await rpc("pinkie.fs.touch", { path, kind });
        await loadDir(dir);
        if (name.includes("/")) {
          await refreshTree();
        }
        state.selected = path;
        renderTree();
        refreshGit();
        state.files = null;
        if (kind === "file") {
          openFile(path, { pinned: true });
        }
      } catch (error) {
        toast(error.message);
      }
    });
  }
  function startRename(path) {
    const row = sideBody.querySelector('.pk-wb-row[data-path="' + CSS.escape(path) + '"]');
    if (!row) {
      return;
    }
    row.classList.add("is-renaming");
    inlineInput(
      row,
      basename(path),
      async (name) => {
        row.classList.remove("is-renaming");
        if (!name) {
          return;
        }
        if (/[\\:/]/.test(name) || name === "..") {
          toast("名字里不能有 / \\ : 或 ..");
          return;
        }
        await movePath(path, join(dirname(path), name));
      },
      true,
    );
  }
  async function movePath(from, to) {
    try {
      await rpc("pinkie.fs.rename", { from, to });
      for (const tab of state.tabs) {
        if (tab.path === from || tab.path.startsWith(from + "/")) {
          const next = to + tab.path.slice(from.length);
          if (state.active === tab.path) {
            state.active = next;
          }
          tab.path = next;
          tab.name = basename(next);
          if (tab.model) {
            const value = tab.model.getValue();
            const old = tab.model;
            emitModel("close", { path: from + tab.path.slice(next.length) || from, model: old });
            tab.model = window.monaco.editor.createModel(value, languageFor(next), uriFor(next));
            if (editor?.getModel() === old) {
              editor.setModel(tab.model);
            }
            old.dispose();
            trackModel(tab);
            emitModel("open", tab);
          }
        }
      }
      if (state.expanded.has(from)) {
        state.expanded.delete(from);
        state.expanded.add(to);
      }
      await loadDir(dirname(from));
      if (dirname(to) !== dirname(from)) {
        await loadDir(dirname(to));
      }
      state.selected = to;
      renderTree();
      renderTabs();
      renderCrumbs();
      refreshGit();
      state.files = null;
    } catch (error) {
      toast(error.message);
    }
  }
  function trashPath(path) {
    return core.trashPath(
      {
        state,
        rpc,
        treeLoad: treeContext(),
        toast,
        renderTree,
        refreshGit,
        invalidateFilesCache: () => {
          state.files = null;
        },
        closeTab,
        showUndoToast: (message, undo) => toast(message, { label: "撤销", run: undo }),
      },
      path,
    );
  }
  const confirmTwice = core.createConfirmTwice(toast);
  /* ───────── Monaco ───────── */
  let editor = null,
    diffEditor = null,
    codeReady;
  async function loadMonaco() {
    const m = await loadWorkbenchMonaco();
    if (life.disposed) {
      throw new Error("工作台已关闭");
    }
    return m;
  }

  // Share one code activation across callers. If the optional public hook
  // cannot claim the live owner, mount the bundled native feature instead.
  // Retry only when even that fails (for example an incompatible Monaco).
  function startCodeModule() {
    if (!codeReady) {
      const monaco = window.monaco;
      const isCurrent = () =>
        !life.disposed && window["__pinkieWorkbench"] === api && window.monaco === monaco;
      const pending = Promise.resolve()
        .then(() => {
          if (!isCurrent()) {
            return false;
          }
          if (window["__pinkieWorkbenchCode"] === true) {
            return true;
          }
          return window["__pinkieStartWorkbenchCode"]?.();
        })
        .then(
          (started) => started === true,
          () => false,
        )
        .then((started) => {
          if (!isCurrent()) {
            return false;
          }
          return started || mountWorkbenchCodeFallback(api, monaco);
        });
      codeReady = pending;
      void pending.then((ready) => {
        if (!ready && codeReady === pending) {
          codeReady = undefined;
        }
      });
    }
    return codeReady;
  }

  async function ensureEditor() {
    const m = await loadMonaco();
    if (editor) {
      return editor;
    }
    applyTheme();
    editor = m.editor.create(monacoHost, {
      model: null,
      automaticLayout: false,
      fontFamily: '"SF Mono", "JetBrains Mono", Menlo, ui-monospace, monospace',
      fontSize: 13,
      lineHeight: 20,
      fontLigatures: true,
      minimap: {
        enabled: store.get("minimap", false),
        renderCharacters: false,
        scale: 1,
        showSlider: "mouseover",
      },
      smoothScrolling: true,
      cursorBlinking: "smooth",
      cursorSmoothCaretAnimation: "on",
      renderLineHighlight: "all",
      roundedSelection: true,
      scrollBeyondLastLine: false,
      padding: { top: 8, bottom: 8 },
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: "active", indentation: true },
      stickyScroll: { enabled: true },
      tabSize: 2,
      detectIndentation: true,
      wordWrap: "off",
      mouseWheelZoom: true,
      fixedOverflowWidgets: true,
      contextmenu: true,
      unicodeHighlight: { ambiguousCharacters: false },
    });
    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => saveActive());
    editor.addAction({
      id: "pinkie.ask",
      label: "问碧琪（带上选中的代码）",
      keybindings: [m.KeyMod.CtrlCmd | m.KeyCode.KeyL],
      contextMenuGroupId: "0_pinkie",
      contextMenuOrder: 1,
      run: () => askPinkie(),
    });
    editor.addAction({
      id: "pinkie.explain",
      label: "让碧琪解释这段代码",
      contextMenuGroupId: "0_pinkie",
      contextMenuOrder: 2,
      run: () => askPinkie("请解释这段代码在做什么，有没有隐患："),
    });
    editor.addAction({
      id: "pinkie.fix",
      label: "在对话里让碧琪修改这段代码",
      contextMenuGroupId: "0_pinkie",
      contextMenuOrder: 4,
      run: () => askPinkie("请修改这段代码："),
    });
    editor.addAction({
      id: "pinkie.copyRef",
      label: "复制代码位置",
      contextMenuGroupId: "9_cutcopypaste",
      contextMenuOrder: 9,
      run: () => {
        const s = editor.getSelection();
        copyText(
          state.active +
            ":" +
            s.startLineNumber +
            (s.endLineNumber !== s.startLineNumber ? "-" + s.endLineNumber : ""),
        );
      },
    });
    editor.onDidChangeCursorSelection(() => renderStatusSoon());
    editor.onDidChangeModel(() => renderStatusSoon());
    const markers = m.editor.onDidChangeMarkers(
      debounce(() => {
        renderStatus();
        if (state.panelOpen && state.panelTab === "problems") {
          renderPanel();
        }
      }, 250),
    );
    life.own(() => markers.dispose());
    void startCodeModule();
    return editor;
  }
  // 代码模块（语言服务 / AI / 运行 / 模型路由）在编辑器加载后才注入；命令需要它时先把它加载好
  async function codeModule() {
    await ensureEditor();
    let ready = await startCodeModule();
    if (!ready && !life.disposed) {
      ready = await startCodeModule();
    }
    if (life.disposed) {
      throw new Error("工作台已关闭");
    }
    if (!ready) {
      toast("代码功能加载失败，请重试");
    }
    return api;
  }
  async function ensureDiff() {
    const m = await loadMonaco();
    if (diffEditor) {
      return diffEditor;
    }
    applyTheme();
    diffEditor = m.editor.createDiffEditor(diffHost, {
      automaticLayout: false,
      fontFamily: '"SF Mono", Menlo, ui-monospace, monospace',
      fontSize: 13,
      lineHeight: 20,
      renderSideBySide: true,
      readOnly: false,
      originalEditable: false,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      renderOverviewRuler: true,
      useInlineViewWhenSpaceIsLimited: true,
      hideUnchangedRegions: { enabled: true },
    });
    diffEditor
      .getModifiedEditor()
      .addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => saveActive());
    return diffEditor;
  }
  function languageFor(path) {
    const m = window.monaco;
    const name = basename(path).toLowerCase();
    const ext = name.includes(".") ? "." + name.split(".").pop() : "";
    for (const lang of m.languages.getLanguages()) {
      if (lang.filenames?.some((f) => f.toLowerCase() === name)) {
        return lang.id;
      }
    }
    const special = {
      ".mjs": "javascript",
      ".cjs": "javascript",
      ".mts": "typescript",
      ".cts": "typescript",
      ".jsonc": "json",
      ".zsh": "shell",
      ".env": "ini",
      ".toml": "ini",
      ".vue": "html",
      ".svelte": "html",
      ".plist": "xml",
      ".gradle": "java",
    };
    if (special[ext]) {
      return special[ext];
    }
    if (/^\.env(\.|$)/.test(name)) {
      return "ini";
    }
    for (const lang of m.languages.getLanguages()) {
      if (ext && lang.extensions?.includes(ext)) {
        return lang.id;
      }
    }
    return "plaintext";
  }
  const uriFor = (path) =>
    window.monaco.Uri.from({ scheme: "pinkie", path: "/" + path.replace(/^\/+/, "") });
  function langName(id) {
    const lang = window.monaco?.languages.getLanguages().find((l) => l.id === id);
    return lang?.aliases?.[0] || id;
  }
  /* ───────── 标签与打开文件 ───────── */
  const findTab = (path) => core.findTab(state, path);

  async function openFile(path, options = {}) {
    return tabMethod("openFile")({ state, activate, disposeTab }, path, options);
  }
  const pinTab = (path) => {
    if (tabMethod("pinTab")(state, path)) {
      renderTabs();
    }
  };
  async function loadTab(tab) {
    const currentKey = state.key,
      currentRoot = state.root;
    const ownsTab = () =>
      !life.disposed &&
      state.key === currentKey &&
      state.root === currentRoot &&
      findTab(tab.path) === tab;
    tab.kind = "loading";
    renderTabs();
    try {
      const result = await rpc("pinkie.fs.read", { path: tab.path }, 30000);
      if (!ownsTab()) {
        return;
      }
      tab.mtimeMs = result.mtimeMs;
      tab.size = result.size;
      tab.readOnly = Boolean(result.readOnly);
      // .ipynb 不按文本打开：交给笔记本视图（cell 可编辑 + 可执行）
      if (/\.ipynb$/i.test(tab.path) && result.kind === "text") {
        tab.kind = "notebook";
        tab.readOnly = Boolean(result.readOnly);
        return;
      }
      if (result.kind === "text") {
        await ensureEditor();
        if (!ownsTab()) {
          return;
        }
        tab.kind = "text";
        tab.eol = result.eol;
        const uri = uriFor(tab.path);
        window.monaco.editor.getModel(uri)?.dispose();
        tab.model = window.monaco.editor.createModel(result.content, languageFor(tab.path), uri);
        tab.model.setEOL(result.eol === "crlf" ? 1 : 0);
        tab.saved = tab.model.getAlternativeVersionId();
        trackModel(tab);
        emitModel("open", tab);
        if (result.dataUrl) {
          tab.dataUrl = result.dataUrl;
        }
      } else {
        tab.kind = result.kind;
        tab.dataUrl = result.dataUrl;
      }
    } catch (error) {
      tab.kind = "error";
      tab.error = error.message;
    }
  }
  function trackModel(tab) {
    tab.model.onDidChangeContent(() => {
      const dirty = tab.model.getAlternativeVersionId() !== tab.saved;
      if (!tab.pinned) {
        tab.pinned = true;
      }
      if (dirty !== tab.dirty) {
        tab.dirty = dirty;
        renderTabs();
        renderTree();
      }
    });
  }
  async function activate(path, options = {}) {
    const tab = findTab(path);
    if (!tab) {
      return;
    }
    const activeKey = state.key,
      activeRoot = state.root;
    const isCurrent = () =>
      !life.disposed &&
      state.key === activeKey &&
      state.root === activeRoot &&
      state.active === path &&
      findTab(path) === tab;
    const prev = findTab(state.active);
    if (prev?.model && editor?.getModel() === prev.model) {
      prev.viewState = editor.saveViewState();
    }
    state.active = path;
    state.selected = path.startsWith("diff:") ? state.selected : path;
    if (tab.kind === "pending") {
      renderTabs();
      await loadTab(tab);
      if (!isCurrent()) {
        return;
      }
    }
    renderTabs();
    renderCrumbs();
    renderTree();
    hideNotice();
    monacoHost.hidden = diffHost.hidden = preview.hidden = welcome.hidden = true;
    if (tab.kind !== "diff" && tab.kind !== "error" && tab.kind !== "page") {
      remember(path);
    }
    if (tab.kind === "text") {
      await ensureEditor();
      if (!isCurrent()) {
        return;
      }
      monacoHost.hidden = false;
      if (editor.getModel() !== tab.model) {
        editor.setModel(tab.model);
      }
      editor.updateOptions({ readOnly: Boolean(tab.readOnly || heldOf(tab.path)) });
      if (tab.viewState) {
        editor.restoreViewState(tab.viewState);
      }
      place();
      if (options.line) {
        const range = new window.monaco.Range(
          options.line,
          options.column || 1,
          options.line,
          (options.column || 1) + (options.length || 0),
        );
        editor.revealRangeInCenterIfOutsideViewport(range);
        editor.setSelection(range);
        flashLine(options.line);
      }
      if (options.focus !== false && state.visible && wanted()) {
        editor.focus();
      }
    } else if (tab.kind === "notebook") {
      preview.hidden = false;
      preview.classList.remove("is-page");
      preview.replaceChildren();
      const notebookHost = el("div", "pk-nb-host");
      preview.append(notebookHost);
      if (!isCurrent()) {
        return;
      }
      try {
        await window["__pinkieNotebook"].open(notebookHost, absolute(tab.path));
      } catch (error) {
        console.warn("[workbench] notebook open failed", error);
      }
    } else if (tab.kind === "page") {
      preview.hidden = false;
      preview.classList.add("is-page");
      preview.replaceChildren();
      try {
        tab.render(preview);
      } catch (error) {
        preview.append(el("p", "pk-wb-msg pk-wb-msg--error", error.message));
      }
    } else if (tab.kind === "diff") {
      await ensureDiff();
      if (!isCurrent()) {
        return;
      }
      diffHost.hidden = false;
      diffEditor.setModel({ original: tab.original, modified: tab.modified });
      diffEditor.updateOptions({ readOnly: Boolean(heldOf(tab.source)) });
      place();
    } else {
      renderPreview(tab);
    }
    renderStatus();
    persistTabs();
    const heldWhy = heldOf(tab.kind === "diff" ? tab.source : path);
    if (heldWhy) {
      showBar(heldWhy, []);
    }
    if (state.view === "explorer" && !path.startsWith("diff:") && !path.startsWith("page:")) {
      revealInTree(path);
    }
  }
  function flashLine(line) {
    if (!editor) {
      return;
    }
    const ids = editor.deltaDecorations(
      [],
      [
        {
          range: new window.monaco.Range(line, 1, line, 1),
          options: { isWholeLine: true, className: "pk-wb-flash" },
        },
      ],
    );
    setTimeout(() => editor.deltaDecorations(ids, []), 1400);
  }
  function renderPreview(tab) {
    preview.hidden = false;
    preview.classList.remove("is-page");
    preview.replaceChildren();
    const card = el("div", "pk-wb-preview__card");
    if (tab.kind === "image" && tab.dataUrl) {
      const img = el("img", "pk-wb-preview__img");
      img.src = tab.dataUrl;
      img.alt = tab.name;
      const meta = el("p", "pk-wb-preview__meta");
      img.addEventListener("load", () => {
        meta.textContent =
          img.naturalWidth + " × " + img.naturalHeight + " · " + core.formatSize(tab.size);
      });
      preview.append(img, meta);
      return;
    }
    if (tab.kind === "loading") {
      card.append(el("div", "pk-wb-spinner"), el("p", "", "正在打开…"));
      preview.append(card);
      return;
    }
    const text =
      {
        binary: "这是二进制文件，工作台不直接显示。",
        "too-large": "文件超过 8 MB，工作台里不打开。",
        error: tab.error || "打不开这个文件。",
      }[tab.kind] || "打不开这个文件。";
    card.append(
      icon(tab.kind === "error" ? "warning" : "file-binary", "pk-wb-preview__icon"),
      el("p", "", text),
    );
    if (tab.kind !== "error") {
      card.append(
        Object.assign(el("button", "pk-wb-btn", "用系统默认程序打开"), {
          type: "button",
          onclick: () =>
            rpc("pinkie.fs.reveal", { path: tab.path, open: true }).catch((e) => toast(e.message)),
        }),
      );
    }
    preview.append(card);
  }
  function disposeTab(tab) {
    if (tab.kind === "diff" && tab.original && diffEditor?.getModel()?.original === tab.original) {
      diffEditor.setModel(null);
    }
    if (tab.kind === "diff") {
      tab.original?.dispose();
      if (tab.modifiedOwned) {
        tab.modified?.dispose();
      }
    } else if (tab.model) {
      emitModel("close", tab);
      tab.model.dispose();
    }
  }
  function emitModel(type, tab) {
    try {
      window.dispatchEvent(
        new CustomEvent("pinkie:wb-model", {
          detail: { type, path: tab.path, model: tab.model, absolute: absolute(tab.path) },
        }),
      );
    } catch {}
  }
  const closeTab = (path, force) =>
    tabMethod("closeTab")(
      {
        state,
        editor,
        disposeTab,
        activate,
        confirmTwice,
        platform: { isMac },
        renderTabs,
        renderCrumbs,
        renderWelcome,
        renderStatus,
        renderTree,
        persistTabs,
      },
      path,
      force,
    );
  const closeAllTabs = (force) =>
    tabMethod("closeAllTabs")(
      {
        state,
        editor,
        diffEditor,
        disposeTab,
        renderTabs,
        renderCrumbs,
        renderWelcome,
        persistTabs,
      },
      force,
    );
  function renderTabList() {
    core.renderTabsBar(tabsList, {
      doc: document,
      state,
      platform: { isMac },
      iconBaseUrl: BASE + "laolao-vendor-fileicons/",
      iconMap,
      heldOf,
      onActivate: activate,
      onPin: pinTab,
      onClose: closeTab,
      onCloseOthers: (tab) =>
        state.tabs.filter((t) => t !== tab && !t.dirty).forEach((t) => closeTab(t.path)),
      onCloseToRight: (tab) =>
        state.tabs
          .slice(state.tabs.indexOf(tab) + 1)
          .filter((t) => !t.dirty)
          .forEach((t) => closeTab(t.path)),
      onCloseSaved: () => state.tabs.filter((t) => !t.dirty).forEach((t) => closeTab(t.path)),
      onCopyPath: (path) => copyText(absolute(path)),
      onRevealInExplorer: (path) => {
        openView("explorer");
        revealInTree(path);
      },
      onShowTabContextMenu: showMenu,
      trailingActions: () => [],
    });
    updateTabsOverflow();
  }
  function renderTabs() {
    renderTabList();
    tabsBar.classList.toggle("is-empty", !state.tabs.length);
    const tab = findTab(state.active);
    const extra = [];
    for (const make of (api.tabActions || new Map()).values()) {
      try {
        const node = make(tab);
        if (node) {
          extra.push(node);
        }
      } catch {}
    }
    tabsActions.replaceChildren(
      ...extra,
      ...(tab?.kind === "text" && state.git?.repo
        ? [button("git-compare", "和上次提交比较", () => openDiff(tab.path, false))]
        : []),
      ...(tab?.kind === "text" && /\.(md|markdown|html?)$/i.test(tab.path)
        ? [button("open-preview", "在侧栏浏览器预览", () => previewInBrowser(tab))]
        : []),
    );
    actTerminal.classList.toggle("is-on", state.panelOpen);
  }
  function renderCrumbs() {
    core.renderActiveCrumbs(crumbs, state, {
      doc: document,
      iconBaseUrl: BASE + "laolao-vendor-fileicons/",
      iconMap,
      onRootClick: (path) => {
        openView("explorer");
        revealInTree(path);
      },
      onSegmentClick: (path, last) => {
        if (!last) {
          openView("explorer");
          toggleDir(path, true).then(() => revealInTree(path));
        }
      },
    });
  }
  function renderWelcome() {
    core.renderWelcomePane({
      doc: document,
      state,
      store,
      elements: { welcome, monacoHost, diffHost, preview },
      findTab,
      openFile,
      showQuick,
      openView,
      togglePanel,
      askPinkie,
      platform: { isMac },
    });
  }
  function remember(path) {
    core.remember(store, state.root, path);
  }
  /* ───────── 保存、冲突、同步碧琪的改动 ───────── */
  function saveActive(force) {
    return core.saveActive(
      {
        state,
        rpc,
        toast,
        heldOf,
        beforeSave: (tab) => api.beforeSave?.(tab),
        getModelValue: (tab) => tab.model.getValue(tab.eol === "crlf" ? 2 : 1),
        getModelVersionId: (tab) => tab.model.getAlternativeVersionId(),
        renderTabs,
        renderTree,
        hideNotice,
        remember,
        emitModel,
        statusFlash,
        refreshGit,
        conflictNotice,
      },
      force,
    );
  }
  function conflictNotice(tab, message) {
    showBar(message, [
      { label: "比较", run: () => compareWithDisk(tab) },
      { label: "用我的覆盖", run: () => saveActive(true) },
      { label: "重新载入（放弃我的改动）", run: () => reloadTab(tab, true) },
    ]);
  }
  function reloadTab(tab, force) {
    return core.reloadTab(
      {
        rpc,
        toast,
        isEditorShowing: (t) => editor?.getModel() === t.model,
        saveViewState: () => editor.saveViewState(),
        restoreViewState: (view) => editor.restoreViewState(view),
        replaceModelContent: (t, content) =>
          t.model.pushEditOperations(
            [],
            [{ range: t.model.getFullModelRange(), text: content }],
            () => null,
          ),
        getModelVersionId: (t) => t.model.getAlternativeVersionId(),
        hideNotice,
        renderTabs,
        renderTree,
      },
      tab,
      force,
    );
  }
  function createModelFromText(content, path) {
    return window.monaco.editor.createModel(content, languageFor(path));
  }
  function compareWithDisk(tab) {
    return core.compareWithDisk({ rpc, toast, loadMonaco, createModelFromText, openDiffTab }, tab);
  }
  function checkOpenFiles() {
    return core.checkOpenFiles({
      state,
      rpc,
      isDocumentHidden: () => document.hidden,
      conflictNotice,
      isNoticeHidden: () => notice.hidden,
      reloadTab,
      renderTabs,
      statusFlash,
    });
  }
  poll(() => void checkOpenFiles(), 2500);
  listen(window, "focus", () => {
    if (state.visible) {
      void checkOpenFiles();
      refreshSoon();
    }
  });
  /* ───────── 改动对比（Git） ───────── */
  function openDiff(path) {
    return core.openDiff({ state, rpc, toast, loadMonaco, createModelFromText, openDiffTab }, path);
  }
  function openDiffTab(spec) {
    return tabMethod("openDiffTab")({ state, activate, disposeTab }, spec);
  }
  async function refreshGit() {
    if (!state.key || !state.visible) {
      return;
    }
    try {
      state.git = await rpc("pinkie.fs.git");
    } catch {
      state.git = null;
    }
    const count = state.git?.changes?.length || 0;
    const badge = activityButtons.scm.querySelector(".pk-wb-badge");
    badge.hidden = !count;
    badge.textContent = count > 99 ? "99" : String(count);
    badge.title = count + " 个改动";
    if (state.view === "scm" && state.sideOpen) {
      renderScm();
    }
    renderTree();
    renderStatus();
  }
  function gitAction(action, paths, extra = {}) {
    return core.gitAction(
      {
        rpc,
        toast,
        findTabFor: findTab,
        reloadTab,
        showUndoToast: (message, undo) => toast(message, { label: "撤销", run: undo }),
        refreshGit,
        refreshTree,
        refreshSoon,
      },
      action,
      paths,
      extra,
    );
  }
  /* ───────── 侧栏视图 ───────── */
  // 在工作台里选文件夹开工：弹出系统选择器（App 内）或粘贴路径（外部浏览器），绑定当前会话后切根目录
  function pickFolderDialog(initialPath, { reference = false } = {}) {
    const bridge = window.webkit?.messageHandlers?.laolaoProjectFolder;
    if (bridge) {
      return new Promise((resolve) => {
        const requestId = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
        const previous = window["__laolaoProjectFolderResult"];

        const handler = (payload) => {
          if (payload?.requestId !== requestId) {
            if (typeof previous === "function") {
              previous(payload);
            }
            return;
          }
          clearTimeout(timer);
          if (window["__laolaoProjectFolderResult"] === handler) {
            window["__laolaoProjectFolderResult"] = previous;
          }
          resolve(payload);
        };
        window["__laolaoProjectFolderResult"] = handler;
        life.own(() => {
          if (window["__laolaoProjectFolderResult"] === handler) {
            handler({ requestId, cancelled: true });
          }
        });
        const timer = setTimeout(() => handler({ requestId, timeout: true }), 120000);
        try {
          const send = bridge.postMessage.bind(bridge);
          send({ action: "choose", requestId, path: initialPath || "" });
        } catch {
          handler({ requestId, error: true });
        }
      });
    }
    const request = reference
      ? async (method, params, timeout) => {
          if (method !== "pinkie.project.validate") {
            return rpc(method, params, timeout);
          }
          const listed = await rpc("pinkie.fs.list", { path: params.path });
          return { path: listed.absolutePath || params.path };
        }
      : rpc;
    return window.PinkieSessionList?.chooseFolder(initialPath, request) || Promise.resolve(null);
  }
  function pickAndBindFolder() {
    return core.pickAndBindFolder({
      state,
      rpc,
      pickFolder: pickFolderDialog,
      toast,
      dispatchProjectScopeChanged: (key, path) =>
        window.dispatchEvent(
          new CustomEvent("pinkie:project-scope-changed", { detail: { key, path } }),
        ),
    });
  }
  function browseReferenceFolder() {
    return core.browseReferenceFolder({
      state,
      rpc,
      pickFolder: pickFolderDialog,
      store,
      toast,
      renderTree,
      persistTabs,
    });
  }
  function renderSide() {
    for (const [id, b] of Object.entries(activityButtons)) {
      b.classList.toggle("is-active", state.view === id);
      b.setAttribute("aria-selected", String(state.view === id));
    }
    activity.classList.toggle("is-vertical", !state.sideOpen);
    if (!state.sideOpen) {
      return;
    }
    sideActions.replaceChildren();
    sideBody.replaceChildren();
    sideBody.tabIndex = -1;
    if (state.view === "explorer") {
      sideTitle.textContent = "资源管理器";
      // 文件操作放在项目名那一行（悬停显示），卡片顶部只留视图标签，窄的时候也不挤
      const head = el("div", "pk-wb-project");
      head.title = state.info?.root || "";
      head.append(
        icon("root-folder"),
        el("span", "pk-wb-project__name", state.info?.bound ? state.info.name : "当前项目"),
      );
      if (state.info) {
        head.append(el("span", "pk-wb-project__tag", state.info.bound ? "主目录" : "未打开"));
      }
      const acts = el("span", "pk-wb-project__acts");
      acts.append(
        button("folder-opened", "打开文件夹（选目录开工）", () => pickAndBindFolder()),
        button("new-file", "新建文件", () => newEntry(selectedDir(), "file")),
        button("new-folder", "新建文件夹", () => newEntry(selectedDir(), "dir")),
        button("refresh", "刷新", () => refreshAll()),
        button("collapse-all", "全部折叠", () => {
          state.expanded.clear();
          renderTree();
          persistTabs();
        }),
      );
      head.append(acts);
      const list = el("div", "pk-wb-tree");
      list.setAttribute("role", "tree");
      list.tabIndex = 0;
      treeEvents(list);
      sideBody.append(head, list);
      renderTree();
    } else if (state.view === "search") {
      sideTitle.textContent = "搜索";
      sideActions.append(
        button("clear-all", "清除结果", () => {
          state.search.results = null;
          state.search.query = "";
          renderSide();
        }),
        button("collapse-all", "全部折叠", () => {
          sideBody.querySelectorAll(".pk-wb-hits").forEach((n) => n.classList.add("is-collapsed"));
        }),
      );
      renderSearch();
    } else if (state.view === "extensions") {
      sideTitle.textContent = "扩展";
      sideActions.append(button("refresh", "刷新", () => loadExtensions(true)));
      renderExtensions();
    } else if (state.view === "scm") {
      sideTitle.textContent = "源代码管理";
      sideActions.append(
        button("refresh", "刷新", () => refreshGit()),
        button("check", "提交（" + keyLabel("⌘↵") + "）", () => commit()),
      );
      renderScm();
    }
  }
  const selectedDir = () => core.selectedDir(state);

  function renderSearch() {
    const context = {
      state,
      sideBody,
      el,
      icon,
      button,
      fileIcon,
      basename,
      dirname,
      rpc,
      toast,
      openFile,
      findTab,
      reloadTab,
      refreshGit,
      rerenderSide: renderSide,
      generation: () => sessionLoadGeneration,
    };
    const search = window.Pinkie?.workbench?.search;
    return typeof search?.render === "function"
      ? search.render(context)
      : renderProjectSearch(context);
  }
  const scmCtx = () => ({
    doc: document,
    sideBody,
    state,
    store,
    keyLabel,
    button,
    fileIcon,
    basename,
    dirname,
    togglePanel,
    terminalType,
    openFile,
    openDiff,
    saveActive,
    toast,
    gitAction,
  });
  function renderScm() {
    scm.renderScm(scmCtx());
  }
  function commit() {
    return scm.commit(scmCtx());
  }
  /* ───────── 扩展市场 ───────── */
  // 语言服务、格式化 / 检查、运行环境、开发工具：一键安装 / 卸载，不弹确认；装完自动接进补全 / 格式化 / 运行 / code_check
  const EXT_KINDS = {
    lsp: "语言服务",
    format: "格式化与检查",
    runtime: "运行环境",
    tool: "开发工具",
  };
  const EXT_FILTERS = [
    ["all", "全部"],
    ["installed", "已安装"],
    ["recommended", "推荐"],
    ["lsp", "语言服务"],
    ["format", "格式化"],
    ["runtime", "运行环境"],
    ["tool", "工具"],
  ];
  const extCtx = () => ({
    doc: document,
    state,
    activityButtons,
    rpc,
    toast,
    basename,
    langName,
    assetBase: BASE,
    renderExtensions,
  });
  function loadExtensions(force) {
    return scm.loadExtensions(extCtx(), force);
  }
  function updateExtBadge() {
    scm.updateExtBadge(extCtx());
  }
  function extDeps() {
    return {
      sideBody,
      el,
      icon,
      toast,
      extFilters: EXT_FILTERS,
      extKinds: EXT_KINDS,
      rpc,
      loadExtensions,
      updateExtBadge,
      openView,
      recommended: (items) => scm.recommended(extCtx(), items),
      extRow: (item) => scm.extRow(extCtx(), item),
      dispatchExtChanged: (detail) =>
        window.dispatchEvent(new CustomEvent("pinkie:wb-ext-changed", { detail })),
    };
  }
  function renderExtensions() {
    panels.renderExtensions(state, extDeps());
  }
  listen(window, "pinkie:gateway-event", (event) => {
    if (event.detail?.event === "plugin.pinkie.ext.progress") {
      panels.handleExtensionJobEvent(event.detail.payload || {}, state, extDeps());
    }
  });
  /* ───────── 面板：终端 / 问题 ───────── */
  // 每个聊天会话一个终端（R2）：切走时停放（不关），切回来 terminal.attach 接回；没有就显示「打开终端」，不自动开。
  let termSession;
  const terminalBridge = panels.createWorkbenchTerminalBridge({
    el,
    icon,
    toast,
    termModule: {
      ...TERM,
      createSession: (options) => {
        termSession = TERM.createSession(options);
        return termSession;
      },
    },
    eventTarget: {
      addEventListener: (type, handler) => listen(window, type, handler),
      removeEventListener: (type, handler) => window.removeEventListener(type, handler),
    },
    renderPanel,
    sessionNameOf: (key) =>
      document
        .querySelector(`.session-row-host[data-session-key="${CSS.escape(key)}"]`)
        ?.textContent?.trim()
        .slice(0, 40) ||
      key.split(":").slice(2).join(":") ||
      key,
    gwRequest,
    basename,
    getState: () => state,
    trackTerminalInput: (id, text) => terminalContext.input(id, text),
    scheduleContextSync: contextSoon,
    adoptTerminalSession: adoptTerminalContext,
    getThemeColors: themeColors,
    togglePanel,
    shellQuote,
    absolute,
    currentSessionKey: sessionKey,
  });
  const { parkTerminal, terminalType, terminalCd } = terminalBridge;
  listen(window, "beforeunload", terminalBridge.handleBeforeUnload);
  function renderPanel() {
    if (life.disposed) {
      return;
    }
    panels.renderPanel({
      panelHead,
      panelBody,
      el,
      icon,
      button,
      getState: () => state,
      setPanelTab: (tab) => {
        state.panelTab = tab;
        renderPanel();
      },
      togglePanel,
      getMonaco: () => window.monaco,
      terminalBridge,
      isLightTheme: () => root.classList.contains("is-light"),
      basename,
      dirname,
      fileIcon,
      openFile,
      getInnerHeight: () => innerHeight,
      resizePanel: (height) => {
        state.panelHeight = height;
        store.set("panelHeight", height);
        place();
        renderPanel();
      },
    });
  }

  /* ───────── 状态栏 ───────── */
  let nativeStatus;
  let statusUsesFallback = false;
  function statusBar() {
    const pinkie = window.Pinkie;
    const hasPublicOwner =
      typeof pinkie?.mountWorkbenchStatus === "function" &&
      pinkie.mountWorkbenchStatus !== mountWorkbenchStatus;
    // Boot can publish the bundled factory later, or install a distinct
    // status owner. Keep the bundled handle unless a distinct owner claims it.
    if (nativeStatus && (!statusUsesFallback || !hasPublicOwner)) {
      return nativeStatus;
    }
    const context = {
      dom: { el, icon },
      getState: () => state,
      findTab,
      getEditor: () => editor,
      isHeld: (path) => Boolean(heldOf(path)),
      modeName: (mode) => MODE_NAME[mode],
      langName,
      absolutePath: absolute,
      actions: { openView, togglePanel, showQuick, focusComposer: () => composer()?.focus() },
      extraStatusItems: () => extraStatus,
    };
    if (hasPublicOwner) {
      const claimed = pinkie.mountWorkbenchStatus(status, context);
      if (claimed) {
        nativeStatus?.dispose?.();
        nativeStatus = claimed;
        statusUsesFallback = false;
        return nativeStatus;
      }
    }
    if (!nativeStatus) {
      nativeStatus = mountWorkbenchStatus(status, context);
      statusUsesFallback = true;
    }
    return nativeStatus;
  }
  function renderStatusSoon() {
    statusBar()?.scheduleRender();
  }
  function renderStatus() {
    statusBar()?.render();
  }
  function fitStatus() {
    statusBar()?.fit();
  }
  function statusFlash(text) {
    statusBar()?.flash(text);
  }
  observe(
    debounce(() => {
      if (state.visible) {
        renderStatus();
      }
    }, 200),
  ).observe(document.documentElement, { attributes: true, attributeFilter: ["data-cle-live"] });
  listen(document.fonts, "loadingdone", () => fitStatus());

  /* ───────── 问碧琪 ───────── */
  const composer = () => document.querySelector(".agent-chat__input textarea");
  const composerContext = { getComposerTextarea: composer, toast };
  function insertIntoComposer(text) {
    shell.insertIntoComposer(composerContext, text);
  }
  function askPinkie(prefix = "") {
    shell.askPinkie(
      {
        ...composerContext,
        setWorkspaceView: (value) => {
          layoutState.workspaceView = value;
        },
        place,
        getActiveTab: () => findTab(state.active),
        getEditor: () => editor,
      },
      prefix,
    );
  }
  function askAboutFile(path) {
    shell.askAboutFile(composerContext, path);
  }
  function previewInBrowser(tab) {
    shell.previewInBrowser(composerContext, absolute, tab.path);
  }

  /* ───────── 对话里的文件名 → 点击打开 ───────── */

  async function fileList() {
    if (state.files && Date.now() - state.filesAt < 20000) {
      return state.files;
    }
    try {
      const r = await rpc("pinkie.fs.find", {}, 20000);
      state.files = r.files;
      state.filesAt = Date.now();
    } catch {
      state.files = state.files || [];
    }
    return state.files;
  }
  const resolveChatPath = (text) => shell.resolveChatPath(state.root, state.files, text);
  listen(
    document,
    "mouseover",
    (event) => {
      if (!state.visible) {
        return;
      }
      const code = event.target.closest?.(".chat-thread code:not(pre code), .chat-thread a");
      if (!code || code.dataset.pkWbChecked) {
        return;
      }
      code.dataset.pkWbChecked = "1";
      void fileList().then(() => {
        if (resolveChatPath(code.textContent || "")) {
          code.classList.add("pk-wb-filelink");
          code.title = "在工作台打开";
        }
      });
    },
    { passive: true },
  );
  listen(
    document,
    "click",
    (event) => {
      if (!state.visible) {
        return;
      }
      const code = event.target.closest?.("code.pk-wb-filelink, a.pk-wb-filelink");
      if (!code) {
        return;
      }
      const hit = resolveChatPath(code.textContent || "");
      if (!hit) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      void openFile(hit.path, { pinned: true, line: hit.line || undefined });
    },
    true,
  );

  /* ───────── 快速打开 / 命令 ───────── */
  const quickState = shell.createQuickOpenState();
  function toggleSidebar() {
    state.sideOpen = !state.sideOpen;
    store.set("sideOpen", state.sideOpen);
    renderSide();
    place();
  }
  function showQuick(prefix = "") {
    if (!state.visible) {
      return;
    }
    return shell.showQuick(
      {
        dom: { el, icon, fileIcon, button, keyLabel },
        quickHost: quick,
        getEditorAreaRect: () => editorArea.getBoundingClientRect(),
        store,
        fileListCtx: {
          root: state.root,
          getFilesCache: () => ({ files: state.files, fetchedAt: state.filesAt }),
          setFilesCache: (files) => {
            state.files = files;
            state.filesAt = Date.now();
          },
          fetchFiles: () => rpc("pinkie.fs.find", {}),
        },
        monaco: window.monaco,
        getEditor: () => editor,
        getActiveTab: () => findTab(state.active),
        flashLine,
        openFile,
        hideMenu,
        commandsCtx: {
          store,
          monaco: window.monaco,
          getEditor: () => editor,
          getActivePath: () => state.active,
          saveActive,
          newEntry,
          selectedDir,
          pickAndBindFolder,
          openView,
          browseReferenceFolder,
          closeTab,
          getDirtyTabPaths: () => state.tabs.filter((t) => t.dirty).map((t) => t.path),
          toggleSidebar,
          togglePanel,
          setEnabled,
          showQuick,
          codeModule,
          toggleMinimap: () => {
            const on = !store.get("minimap", false);
            store.set("minimap", on);
            editor?.updateOptions({ minimap: { enabled: on } });
          },
          openDiff,
          refreshGit,
          askPinkie,
          askAboutFile,
          runRpc: rpc,
          toast,
          refreshAll,
        },
      },
      quickState,
      prefix,
    );
  }
  function hideQuick() {
    shell.hideQuick({ quickHost: quick });
  }

  /* ───────── 右键菜单、提示条 ───────── */
  let treeMenuOrigin;
  function showMenu(items, x, y, origin) {
    hideQuick();
    menu.replaceChildren();
    treeMenuOrigin = origin;
    for (const item of items) {
      if (item === "-") {
        menu.append(el("div", "pk-wb-menu__sep"));
        continue;
      }
      const b = el("button", "pk-wb-menu__item");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.append(
        item.icon ? icon(item.icon) : el("i", "pk-wb-menu__pad"),
        el("span", "", item.label),
      );
      if (item.key) {
        b.append(el("kbd", "", keyLabel(item.key)));
      }
      b.addEventListener("click", () => {
        hideMenu();
        item.run();
      });
      menu.append(b);
    }
    menu.hidden = false;
    const r = menu.getBoundingClientRect();
    Object.assign(menu.style, {
      left: Math.min(x, innerWidth - r.width - 8) + "px",
      top: Math.min(y, innerHeight - r.height - 8) + "px",
    });
    menu.querySelector("button")?.focus();
  }
  function hideMenu() {
    treeMenuOrigin = null;
    menu.hidden = true;
  }
  listen(
    document,
    "pointerdown",
    (e) => {
      if (!menu.hidden && !menu.contains(e.target)) {
        hideMenu();
      }
    },
    true,
  );
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.querySelectorAll("button")];
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + items.length + (e.key === "ArrowDown" ? 1 : -1)) % items.length]?.focus();
    } else if (e.key === "Escape") {
      const origin = !menu.hidden && i !== -1 ? treeMenuOrigin : null;
      e.preventDefault();
      hideMenu();
      if (
        !origin ||
        !menu.hidden ||
        (!menu.contains(document.activeElement) && document.activeElement !== document.body)
      ) {
        return;
      }
      if (
        !state.visible ||
        !state.sideOpen ||
        state.view !== "explorer" ||
        !wanted() ||
        state.key !== origin.key ||
        sessionKey() !== origin.key ||
        state.root !== origin.root ||
        document.documentElement.dataset.laolaoMode !== origin.mode ||
        sessionLoadGeneration !== origin.generation
      ) {
        return;
      }
      const tree = sideBody.querySelector(".pk-wb-tree"),
        visible = (item) =>
          item?.getClientRects().length && getComputedStyle(item).visibility === "visible";
      const row =
        origin.path &&
        tree?.querySelector(
          `.pk-wb-row[data-path="${CSS.escape(origin.path)}"][data-kind="${CSS.escape(origin.kind)}"]`,
        );
      if (visible(tree)) {
        (visible(row) ? row : tree).focus();
      }
    }
  });
  const noticeHost = el("div", "pk-wb-toasts");
  root.append(noticeHost);
  function showNotice(message, action) {
    const t = el("div", "pk-wb-toast");
    t.setAttribute("role", "status");
    t.append(el("span", "", message));
    if (action) {
      const b = el("button", "pk-wb-toast__act", action.label);
      b.type = "button";
      b.addEventListener("click", () => {
        t.remove();
        action.run();
      });
      t.append(b);
    }
    const x = button("close", "关闭", () => t.remove(), "pk-wb-toast__x");
    t.append(x);
    noticeHost.append(t);
    while (noticeHost.children.length > 3) {
      noticeHost.firstChild.remove();
    }
    setTimeout(
      () => {
        t.classList.add("is-out");
        setTimeout(() => t.remove(), 260);
      },
      action ? 9000 : 3600,
    );
  }
  function showBar(message, actions) {
    notice.hidden = false;
    notice.replaceChildren(icon("warning"), el("span", "pk-wb-notice__text", message));
    for (const a of actions) {
      const b = el("button", "pk-wb-btn", a.label);
      b.type = "button";
      b.addEventListener("click", () => a.run());
      notice.append(b);
    }
    notice.append(button("close", "关闭", () => hideNotice()));
  }
  function hideNotice() {
    notice.hidden = true;
  }

  /* ───────── 快捷键 ───────── */
  life.own(
    shell.installKeyboardShortcuts({
      isMac,
      benchKey,
      wanted,
      isVisible: () => state.visible,
      benchRoot: root,
      quickHost: quick,
      setEnabled,
      showQuick,
      openView,
      togglePanel,
      toggleSidebar,
      saveActive,
      closeTab,
      getActivePath: () => state.active,
      getTabPaths: () => state.tabs.map((t) => t.path),
      activate,
    }),
  );

  /* ───────── 刷新与监听 ───────── */
  function renderAll() {
    if (!state.visible || !wanted()) {
      return;
    }
    renderSide();
    renderTabs();
    renderCrumbs();
    if (!state.active) {
      renderWelcome();
    }
    renderPanel();
    renderStatus();
    place();
  }
  async function refreshAll() {
    state.files = null;
    await refreshTree();
    await refreshGit();
    void checkOpenFiles();
  }
  // 当前窗口选了开工文件夹后，立刻按新的项目根目录重读文件树。
  listen(window, "pinkie:project-scope-changed", (event) => {
    if (!state.visible) {
      return;
    }
    const key = event.detail?.key || "";
    if (key && key !== state.key) {
      return;
    }
    switchSession(state.key);
  });
  // 碧琪用工具改文件时，文件树、Git 和打开的标签跟着更新
  listen(window, "pinkie:gateway-event", (event) => {
    if (!state.visible) {
      return;
    }
    const { event: name, payload } = event.detail || {};
    if (payload?.sessionKey && payload.sessionKey !== state.key) {
      return;
    }
    const data = payload?.data || {};
    const tool = String(data.name || data.toolName || "");
    if (name === "agent" && payload?.stream === "tool") {
      followAgent(tool, data);
    }
    if (
      (name === "agent" &&
        payload?.stream === "tool" &&
        /^(write|edit|apply_patch|exec|bash|process)$/i.test(tool) &&
        /result|end|done|complete/i.test(String(data.phase || data.state || "result"))) ||
      (name === "chat" && ["final", "aborted", "error"].includes(payload?.state))
    ) {
      refreshSoon();
    }
  });
  // 碧琪用 workbench_show 指给用户看；写 / 改文件时（跟随开着）在预览标签里打开，不抢输入框的焦点
  const toolArgs = new Map();
  function relativePath(raw) {
    return shell.relativePath(state.root, raw);
  }
  function followAgent(tool, data) {
    if (data.phase === "start" && data.toolCallId) {
      toolArgs.set(data.toolCallId, data.args || {});
      if (toolArgs.size > 200) {
        toolArgs.delete(toolArgs.keys().next().value);
      }
      return;
    }
    if (data.phase !== "result" || data.isError) {
      return;
    }
    const args = toolArgs.get(data.toolCallId) || {};
    toolArgs.delete(data.toolCallId);
    if (tool === "workbench_show") {
      const p = relativePath(args.path);
      if (p) {
        void openFile(p, { pinned: true, line: Number(args.line) || undefined, focus: false });
      }
      return;
    }
    if (/^(write|edit)$/i.test(tool) && store.get("follow", true)) {
      const p = relativePath(args.path || args.file_path);
      if (p && !findTab(p)?.dirty) {
        setTimeout(() => void openFile(p, { preview: !findTab(p), focus: false }), 350);
      }
    }
  }
  let themeTimer = 0;
  observe(() => {
    clearTimeout(themeTimer);
    themeTimer = setTimeout(() => {
      applyTheme();
      sync();
    }, 40);
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: [
      "data-laolao-mode",
      "data-pinkie-night",
      "data-theme",
      "data-theme-mode",
      "class",
      "data-laolao-workspace-split",
      "data-laolao-workspace-dock",
      "data-laolao-browser-workspace",
    ],
  });
  observe(() => {
    if (state.visible) {
      place();
    } else if (!toggleButton.hidden) {
      placeReopen();
    }
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-pinkie-sidebar-auto"],
  });
  listen(
    window,
    "resize",
    debounce(() => sync(), 60),
  );
  listen(window, "popstate", () => setTimeout(sync, 30));
  listen(window, "pinkie:session-selected", () => setTimeout(sync, 60));
  listen(window, "laolao:modechange", () => setTimeout(sync, 60));
  // Lit 换路由、侧栏收放时 main.content 的位置会变；轻量轮询兜底（只读几何，不改 DOM）
  poll(() => {
    if (state.visible || !toggleButton.hidden || wanted()) {
      sync();
    }
  }, 700);
  // Resize only the editor whose actual host changed, including hidden -> shown.
  // Geometry polling must not re-layout Monaco or replace a pressed button.
  let editorLayoutFrame = 0;
  const editorSizes = new WeakMap();
  const editorResize = resize(() => {
    if (editorLayoutFrame) {
      return;
    }
    editorLayoutFrame = requestAnimationFrame(() => {
      editorLayoutFrame = 0;
      fitStatus();
      for (const [node, instance] of [
        [monacoHost, editor],
        [diffHost, diffEditor],
      ]) {
        const width = node.clientWidth,
          height = node.clientHeight;
        if (!instance || !width || !height) {
          continue;
        }
        const size = width + ":" + height;
        if (editorSizes.get(instance) !== size) {
          editorSizes.set(instance, size);
          instance.layout({ width, height });
        }
      }
    });
  });
  editorResize.observe(monacoHost);
  editorResize.observe(diffHost);
  const ro = resize(
    debounce(() => {
      if (state.visible) {
        place();
      }
    }, 30),
  );
  let observed;
  const watchContent = () => {
    const c = mainContent();
    if (c !== observed) {
      if (observed) {
        ro.unobserve?.(observed);
      }
      if (c) {
        ro.observe(c);
      }
      observed = c;
    }
  };
  poll(watchContent, 1500);
  listen(window, "beforeunload", persistTabs);
  // 给代码模块（语言服务、AI、运行）用的接口
  Object.assign(api, {
    rpc,
    toast,
    absolute,
    findTab,
    openFile,
    statusFlash,
    insertIntoComposer,
    togglePanel,
    terminalType,
    renderStatus,
    renderTabs,
    basename,
    dirname,
    shellQuote,
    keyLabel,
    fileList,
    async saveAll() {
      for (const tab of state.tabs.filter((t) => t.dirty && t.model)) {
        const keep = state.active;
        state.active = tab.path;
        await saveActive();
        state.active = keep;
      }
    },
    tabActions: new Map(),
    openView,
    showMenu,
    codeModule,
    // 编辑区里的自定义页面（例如「AI 模型路由」）
    async openPage(id, title, iconName, render) {
      const path = "page:" + id;
      let tab = findTab(path);
      if (!tab) {
        tab = { path, name: title, title, kind: "page", icon: iconName, pinned: true, render };
        state.tabs.push(tab);
      } else {
        tab.render = render;
      }
      await activate(path);
    },
    refreshPage(id) {
      if (state.active === "page:" + id) {
        void activate(state.active);
      }
    },
    loadExtensions: () => loadExtensions(true),
    showExtension(query) {
      state.ext.query = query || "";
      state.ext.filter = "all";
      state.ext.brew = null;
      openView("extensions");
    },
  });
  // 注意：Object.assign 会把 getter 求值成固定值，编辑器是后来才创建的，必须用 defineProperty
  Object.defineProperty(api, "editor", { get: () => editor, configurable: true });
  Object.defineProperty(api, "monaco", { get: () => window.monaco, configurable: true });
  window["__pinkieWorkbench"] = api;
  if (document.readyState === "loading") {
    listen(document, "DOMContentLoaded", sync);
  } else {
    sync();
  }
  return function dispose() {
    if (life.disposed) {
      return;
    }
    state.visible = false;
    ++sessionLoadGeneration;
    terminalBridge.handleBeforeUnload();
    cancelDrag();
    disposeWorkbenchCode(api);
    life.dispose();
    nativeStatus?.dispose?.();
    editor?.setModel(null);
    diffEditor?.setModel(null);
    for (const tab of state.tabs) {
      disposeTab(tab);
    }
    state.tabs.length = 0;
    editor?.dispose();
    diffEditor?.dispose();
    for (const node of [root, toggleButton, quick, menu, workspaceHeader]) {
      node.remove();
    }
    if (window["__pinkieWorkbench"] === api) {
      delete window["__pinkieWorkbench"];
      for (const key of ["pinkieWb", "pkWbCompact", "pkWbNarrow", "pkWbView"]) {
        delete document.documentElement.dataset[key];
      }
      for (const key of ["--pk-wb-w", "--pk-wb-headroom"]) {
        document.documentElement.style.removeProperty(key);
      }
    }
  };
}
