import { getSafeLocalStorage } from "../../local-storage.ts";
import {
  findDuplicateFolderOwner,
  findProjectByFolder,
  placementProjectNameBase,
  sameFolder,
  uniquePlacementProjectName,
  sessionLabelBase,
  uniqueProjectName,
  uniqueSessionLabel,
} from "../sidebar-project-naming/naming.ts";
// Native counterpart of laolao-sidebar's per-mode project groups and folder bridge.
import type { SkinMode } from "../skin/skin-catalog.ts";
import {
  projectOfSession,
  readSidebarModeState,
  sidebarModeForSessionKey,
  type SidebarProjectState,
  type SidebarStateStorage,
} from "./state.ts";

type PickedFolder = { path?: string; name?: string; cancelled?: boolean };
type FolderMessage = { action: "choose" | "reveal"; requestId?: string; path: string };
export const FOLDER_RESULT_KEY = "__laolaoProjectFolderResult";
type FolderHost = {
  [FOLDER_RESULT_KEY]?: (payload: unknown) => void;
  webkit?: {
    messageHandlers?: { laolaoProjectFolder?: { postMessage(message: FolderMessage): void } };
  };
  crypto?: { randomUUID?: () => string };
  dispatchEvent?: (event: Event) => boolean;
};
export interface SidebarProjectContext {
  getMode(): SkinMode;
  isNativeOwner?: () => boolean;
  getState(): SidebarProjectState;
  saveState(state: SidebarProjectState): void;
  request(method: string, params?: unknown, timeoutMs?: number): Promise<unknown>;
  toast(message: string): void;
  host?: FolderHost;
  document?: Document;
}
export type FolderValidationRequest = SidebarProjectContext["request"];
type PendingFolder = {
  resolve: (result: PickedFolder | null) => void;
  timer: ReturnType<typeof setTimeout>;
};
const TIMEOUT_MS = 120_000;
const own = (object: object, key: PropertyKey) => Object.hasOwn(object, key);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};
const text = (value: unknown) => (typeof value === "string" ? value : "");
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const folderName = (path: string) => path.split(/[\\/]/).findLast(Boolean) || "新项目";

// Track callback identity; disposal cannot remove a callback taken over by legacy.
const nativeCallbacks = new WeakSet<object>();
export function createSidebarProjectController(ctx: SidebarProjectContext) {
  const host = ctx.host ?? (typeof window === "undefined" ? {} : (window as unknown as FolderHost));
  const doc = ctx.document ?? (typeof document === "undefined" ? undefined : document);
  const pending = new Map<string, PendingFolder>();
  const creating = new Map<string, Promise<string | null>>();
  const adopting = new Map<SkinMode, Promise<string[]>>();
  let disposed = false;
  let counter = 0;
  let cancelDialog: (() => void) | undefined;
  const callback = (payload: unknown) => {
    const value = record(payload);
    const id = text(value.requestId);
    const entry = pending.get(id);
    if (!entry) {
      return;
    }
    pending.delete(id);
    clearTimeout(entry.timer);
    entry.resolve({
      path: text(value.path),
      name: text(value.name),
      cancelled: value.cancelled === true || value.ok === false,
    });
  };
  nativeCallbacks.add(callback);
  const legacyOwnsProjects = () =>
    Boolean(
      host[FOLDER_RESULT_KEY] &&
      host[FOLDER_RESULT_KEY] !== callback &&
      !nativeCallbacks.has(host[FOLDER_RESULT_KEY]),
    );
  const active = (mode = ctx.getMode()) =>
    !disposed && !legacyOwnsProjects() && (ctx.isNativeOwner?.() ?? true) && ctx.getMode() === mode;
  const getBridge = () => host.webkit?.messageHandlers?.laolaoProjectFolder;
  const validate = async (path: string, request?: FolderValidationRequest) => {
    // The retained Workbench supplies its own reference-folder validator. Keep the
    // default request's receiver and call custom validators exactly as the legacy picker did.
    const result = request
      ? await request("pinkie.project.validate", { path })
      : await ctx.request("pinkie.project.validate", { path });
    const value = text(record(result).path);
    if (!value) {
      throw new Error("文件夹路径无效");
    }
    return value;
  };

  function chooseBrowser(
    path: string,
    request?: FolderValidationRequest,
  ): Promise<PickedFolder | null> {
    if (!doc || cancelDialog) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const previous = doc.activeElement instanceof HTMLElement ? doc.activeElement : undefined;
      const make = (tag: string, cls: string, content?: string) => {
        const el = doc.createElement(tag);
        el.className = cls;
        if (content) {
          el.textContent = content;
        }
        return el;
      };
      const mask = make("div", "laolao-modal-mask");
      mask.setAttribute("data-k6-sidebar-native", "");
      const form = doc.createElement("form");
      form.className = "laolao-modal";
      form.setAttribute("role", "dialog");
      form.setAttribute("aria-modal", "true");
      form.setAttribute("aria-label", "选择项目文件夹");
      const input = doc.createElement("input");
      input.className = "laolao-menu__input";
      input.value = path;
      input.placeholder = "/完整路径/项目文件夹";
      input.setAttribute("aria-label", "项目文件夹完整路径");
      const error = make("p", "laolao-modal__body");
      error.setAttribute("role", "status");
      const buttons = make("div", "laolao-modal__buttons");
      const cancel = doc.createElement("button");
      cancel.type = "button";
      cancel.className = "laolao-modal__btn";
      cancel.textContent = "取消";
      const ok = doc.createElement("button");
      ok.type = "submit";
      ok.className = "laolao-modal__btn";
      ok.textContent = "使用这个文件夹";
      let finished = false;
      function finish(result: PickedFolder | null) {
        if (finished) {
          return;
        }
        finished = true;
        cancelDialog = undefined;
        mask.remove();
        previous?.focus();
        resolve(result);
      }
      cancelDialog = () => finish(null);
      cancel.addEventListener("click", cancelDialog);
      mask.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          finish(null);
        }
      });
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (ok.disabled) {
          return;
        }
        ok.disabled = true;
        try {
          const validated = await validate(input.value.trim(), request);
          finish({ path: validated, name: folderName(validated) });
        } catch (cause) {
          if (!finished) {
            error.textContent = errorText(cause);
          }
        } finally {
          ok.disabled = false;
        }
      });
      buttons.append(cancel, ok);
      form.append(
        make("h3", "laolao-modal__title", "选择项目文件夹"),
        make(
          "p",
          "laolao-modal__body",
          "浏览器不能直接取得本机文件夹路径。粘贴完整路径即可，App 内仍可使用系统选择器。",
        ),
        input,
        error,
        buttons,
      );
      mask.append(form);
      doc.body.append(mask);
      input.focus();
    });
  }
  async function chooseFolder(
    path: string,
    request?: FolderValidationRequest,
  ): Promise<PickedFolder | null> {
    if (!active()) {
      return null;
    }
    const bridge = getBridge();
    if (!bridge) {
      return chooseBrowser(path, request);
    }
    if (host[FOLDER_RESULT_KEY] && host[FOLDER_RESULT_KEY] !== callback) {
      return null;
    }
    host[FOLDER_RESULT_KEY] = callback;
    const requestId = host.crypto?.randomUUID?.() || `${Date.now()}-${++counter}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        ctx.toast("文件夹选择没有响应，再试一次吧");
        resolve(null);
      }, TIMEOUT_MS);
      pending.set(requestId, { resolve, timer });
      try {
        const send = bridge.postMessage.bind(bridge);
        send({ action: "choose", requestId, path });
      } catch {
        pending.delete(requestId);
        clearTimeout(timer);
        ctx.toast("文件夹选择没有响应，再试一次吧");
        resolve(null);
      }
    });
  }
  function createGroup(name: string) {
    if (!active()) {
      return false;
    }
    const clean = name.trim(),
      state = ctx.getState();
    if (!clean || own(state.projects, clean)) {
      if (clean) {
        ctx.toast(`已经有一个「${clean}」了`);
      }
      return false;
    }
    ctx.saveState({
      ...state,
      projects: { ...state.projects, [clean]: [] },
      collapsed: { ...state.collapsed, __projects: false },
    });
    return true;
  }
  function renameGroup(oldName: string, newName: string) {
    if (!active()) {
      return false;
    }
    const clean = newName.trim(),
      state = ctx.getState();
    if (
      !clean ||
      clean === oldName ||
      !own(state.projects, oldName) ||
      own(state.projects, clean)
    ) {
      return false;
    }
    const projects = { ...state.projects, [clean]: state.projects[oldName] };
    const projectFolders = { ...state.projectFolders };
    const collapsed = { ...state.collapsed };
    delete projects[oldName];
    if (own(projectFolders, oldName)) {
      Object.defineProperty(projectFolders, clean, {
        value: projectFolders[oldName],
        configurable: true,
        enumerable: true,
        writable: true,
      });
      delete projectFolders[oldName];
    }
    if (own(collapsed, `proj:${oldName}`)) {
      collapsed[`proj:${clean}`] = collapsed[`proj:${oldName}`];
      delete collapsed[`proj:${oldName}`];
    }
    ctx.saveState({ ...state, projects, projectFolders, collapsed });
    return true;
  }
  function removeGroup(name: string) {
    if (!active()) {
      return;
    }
    const state = ctx.getState();
    const projects = { ...state.projects },
      projectFolders = { ...state.projectFolders },
      collapsed = { ...state.collapsed };
    delete projects[name];
    delete projectFolders[name];
    delete collapsed[`proj:${name}`];
    ctx.saveState({ ...state, projects, projectFolders, collapsed });
  }
  function toggleCollapsed(groupKey: string) {
    if (!active()) {
      return;
    }
    const state = ctx.getState();
    ctx.saveState({
      ...state,
      collapsed: { ...state.collapsed, [groupKey]: !state.collapsed[groupKey] },
    });
  }
  async function assignSession(key: string, name: string | null): Promise<boolean> {
    const mode = ctx.getMode(),
      initial = ctx.getState();
    if (!active(mode) || sidebarModeForSessionKey(key) !== mode) {
      return false;
    }
    const path = name && own(initial.projectFolders, name) ? initial.projectFolders[name] : null;
    if (name && !own(initial.projects, name)) {
      return false;
    }
    try {
      const current = record(
        record(await ctx.request("pinkie.project.bind", { key, path: null })).binding,
      );
      if (!active(mode)) {
        return false;
      }
      if (current.root && current.root !== path) {
        throw new Error("这个会话已有固定项目。请在目标项目中新建会话。");
      }
      if (path) {
        await ctx.request("pinkie.project.bind", { key, path, name });
      }
      if (!active(mode)) {
        return false;
      }
      const state = ctx.getState();
      if (name && (!own(state.projects, name) || (state.projectFolders[name] || null) !== path)) {
        return false;
      }
      const projects = Object.fromEntries(
        Object.entries(state.projects).map(([project, keys]) => [
          project,
          keys.filter((k) => k !== key),
        ]),
      );
      if (name) {
        projects[name] = [...projects[name], key];
      }
      ctx.saveState({ ...state, projects });
      return true;
    } catch (cause) {
      ctx.toast(errorText(cause));
      return false;
    }
  }
  async function chooseFolderProject(
    existingName?: string,
    bindCurrentKey?: string,
  ): Promise<string | null> {
    const mode = ctx.getMode(),
      initial = ctx.getState();
    if (!active(mode)) {
      return null;
    }
    if (
      existingName &&
      (!own(initial.projects, existingName) ||
        (initial.projectFolders[existingName] && initial.projects[existingName]?.length))
    ) {
      ctx.toast("已有会话的项目目录固定不变。换目录请新建项目，避免混用记录。");
      return null;
    }
    try {
      const picked = await chooseFolder(
        existingName ? initial.projectFolders[existingName] || "" : "",
      );
      if (!picked?.path || picked.cancelled || !active(mode)) {
        return null;
      }
      const path = getBridge() ? await validate(picked.path) : picked.path;
      if (!active(mode)) {
        ctx.toast("模式已切换，未把文件夹添加到其他模式");
        return null;
      }
      const state = ctx.getState();
      if (
        existingName &&
        (!own(state.projects, existingName) ||
          (state.projectFolders[existingName] && state.projects[existingName]?.length))
      ) {
        return null;
      }
      const duplicate = findDuplicateFolderOwner(path, state.projectFolders, existingName);
      if (duplicate) {
        ctx.toast(`这个文件夹已经是「${duplicate}」`);
        return duplicate;
      }
      const name =
        existingName ||
        uniqueProjectName(picked.name || folderName(path), new Set(Object.keys(state.projects)));
      ctx.saveState({
        ...state,
        projects: { ...state.projects, [name]: existingName ? state.projects[name] : [] },
        projectFolders: { ...state.projectFolders, [name]: path },
        collapsed: { ...state.collapsed, __projects: false },
      });
      if (
        !existingName &&
        bindCurrentKey &&
        sidebarModeForSessionKey(bindCurrentKey) === mode &&
        !projectOfSession(ctx.getState(), bindCurrentKey) &&
        (await assignSession(bindCurrentKey, name))
      ) {
        host.dispatchEvent?.(
          new CustomEvent("pinkie:project-scope-changed", {
            detail: { key: bindCurrentKey, path },
          }),
        );
      }
      return name;
    } catch (cause) {
      ctx.toast(`文件夹未添加：${errorText(cause)}`);
      return null;
    }
  }
  function createSession(name: string, agentId: string): Promise<string | null> {
    const mode = ctx.getMode(),
      initial = ctx.getState(),
      path = initial.projectFolders[name] || null;
    if (
      !active(mode) ||
      sidebarModeForSessionKey(`agent:${agentId}:x`) !== mode ||
      !own(initial.projects, name)
    ) {
      return Promise.resolve(null);
    }
    const operation = `${mode}|${name}`;
    const existing = creating.get(operation);
    if (existing) {
      return existing;
    }
    const promise = (async () => {
      try {
        if (path) {
          await validate(path);
        }
        if (
          !active(mode) ||
          !own(ctx.getState().projects, name) ||
          (ctx.getState().projectFolders[name] || null) !== path
        ) {
          return null;
        }
        const listed = record(
          await ctx.request("sessions.list", { agentId, limit: 1000 }),
        ).sessions;
        const labels = new Set(
          Array.isArray(listed) ? listed.map((row) => text(record(row).label)) : [],
        );
        const base = sessionLabelBase(name);
        const requestedKey = `agent:${agentId}:dashboard:${host.crypto?.randomUUID?.() || Date.now() + "-" + ++counter}`;
        let key = "";
        for (let attempt = 0; attempt < 5; attempt++) {
          const label = uniqueSessionLabel(base, labels);
          try {
            key = text(
              record(
                await ctx.request("sessions.create", { agentId, key: requestedKey, label }, 20000),
              ).key,
            );
            break;
          } catch (cause) {
            if (!/label already in use/i.test(errorText(cause))) {
              throw cause;
            }
            labels.add(label);
          }
        }
        if (!key || sidebarModeForSessionKey(key) !== mode) {
          throw new Error("missing session key");
        }
        if (path) {
          await ctx.request("pinkie.project.bind", { key, path, name });
        }
        if (!active(mode)) {
          ctx.toast("项目会话已在原模式建立");
          return null;
        }
        const state = ctx.getState();
        if ((state.projectFolders[name] || null) !== path || !own(state.projects, name)) {
          return null;
        }
        ctx.saveState({
          ...state,
          projects: { ...state.projects, [name]: [...new Set([...state.projects[name], key])] },
        });
        return key;
      } catch (cause) {
        ctx.toast(`新建失败：${errorText(cause)}`);
        return null;
      }
    })();
    creating.set(operation, promise);
    void promise.finally(() => creating.delete(operation));
    return promise;
  }
  // Consume backend session placement receipts only under the current native owner.
  // Retry-safe: a matching local placement can be acknowledged after a previous
  // acknowledgement failed, but already assigned sessions with conflicting paths
  // must never be moved or acknowledged implicitly.
  function adoptPlacements(agentId: string): Promise<string[]> {
    const mode = ctx.getMode();
    if (!active(mode) || sidebarModeForSessionKey(`agent:${agentId}:x`) !== mode) {
      return Promise.resolve([]);
    }
    const inFlight = adopting.get(mode);
    if (inFlight) {
      return inFlight;
    }
    const promise = (async () => {
      try {
        const result = record(
          await ctx.request("pinkie.session.manage.placements", { agentId }, 15000),
        );
        if (!active(mode)) {
          return [];
        }
        const state = ctx.getState();
        const projects = { ...state.projects };
        const projectFolders = { ...state.projectFolders };
        const applied: string[] = [];
        let changed = false;
        for (const [key, raw] of Object.entries(record(result.placements))) {
          const placement = record(raw);
          const folder = text(placement.folder);
          if (!folder.trim() || sidebarModeForSessionKey(key) !== mode) {
            continue;
          }
          const current = projectOfSession({ ...state, projects, projectFolders }, key);
          if (current) {
            if (own(projectFolders, current) && sameFolder(projectFolders[current], folder)) {
              applied.push(key);
            }
            continue;
          }
          let name = findProjectByFolder(folder, projectFolders);
          if (!name) {
            const base = placementProjectNameBase(text(placement.project), folder);
            name = uniquePlacementProjectName(base, projectFolders, projects);
            Object.defineProperty(projectFolders, name, {
              value: folder,
              configurable: true,
              enumerable: true,
              writable: true,
            });
          }
          Object.defineProperty(projects, name, {
            value: [...(own(projects, name) ? projects[name] : []), key],
            configurable: true,
            enumerable: true,
            writable: true,
          });
          applied.push(key);
          changed = true;
        }
        if (!active(mode) || !applied.length) {
          return [];
        }
        if (changed) {
          ctx.saveState({ ...state, projects, projectFolders });
        }
        if (!active(mode)) {
          return [];
        }
        // A failed or superseded save must not consume the server receipt.
        const currentState = ctx.getState();
        const keys = applied.filter((key) => {
          const name = projectOfSession(currentState, key);
          const folder = text(record(record(result.placements)[key]).folder);
          return Boolean(
            name &&
            own(currentState.projectFolders, name) &&
            sameFolder(currentState.projectFolders[name], folder),
          );
        });
        if (keys.length) {
          await ctx.request("pinkie.session.manage.placed", { keys }, 15000);
        }
        return keys;
      } catch {
        // The next session refresh retries any unacknowledged placements.
        return [];
      }
    })();
    adopting.set(mode, promise);
    void promise.finally(() => adopting.delete(mode));
    return promise;
  }
  function revealFolder(name: string) {
    if (!active()) {
      return;
    }
    const path = ctx.getState().projectFolders[name],
      bridge = getBridge();
    if (!path || !bridge) {
      ctx.toast("这个项目还没有关联文件夹或系统选择器不可用");
      return;
    }
    try {
      const send = bridge.postMessage.bind(bridge);
      send({ action: "reveal", path });
    } catch (cause) {
      ctx.toast(errorText(cause));
    }
  }
  function dispose() {
    disposed = true;
    cancelDialog?.();
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.resolve(null);
    }
    pending.clear();
    if (host[FOLDER_RESULT_KEY] === callback) {
      delete host[FOLDER_RESULT_KEY];
    }
  }
  return {
    chooseFolderProject,
    createGroup,
    renameGroup,
    removeGroup,
    toggleCollapsed,
    assignSession,
    createSession,
    adoptPlacements,
    pickFolder: (path = "", request?: FolderValidationRequest) =>
      active() ? chooseFolder(path, request) : Promise.resolve(null),
    revealFolder,
    dispose,
    legacyOwnsProjects,
  };
}

/** While the legacy sidebar is loaded its WS wrapper owns send preparation. */
export function legacyOwnsProjectSend(
  host: Record<string, unknown> = globalThis as Record<string, unknown>,
  doc = typeof document === "undefined" ? undefined : document,
) {
  return (
    typeof (host["__laolaoSidebar"] as { sessionMenu?: unknown } | undefined)?.sessionMenu ===
      "function" || Boolean(doc?.querySelector('script[src*="laolao-sidebar.js"]'))
  );
}

/** Exact-session metadata, never the currently selected sidebar mode. */
export function readProjectSendScope(
  method: string,
  params: unknown,
  storage?: SidebarStateStorage | null,
  host: Record<string, unknown> = globalThis as Record<string, unknown>,
  doc = typeof document === "undefined" ? undefined : document,
  previouslyBound = false,
) {
  if (!["chat.send", "sessions.send"].includes(method) || legacyOwnsProjectSend(host, doc)) {
    return null;
  }
  const local = storage === undefined ? getSafeLocalStorage() : storage;
  if (!local) {
    return null;
  }
  const input = record(params);
  const key = text(input.sessionKey || input.key);
  const mode = sidebarModeForSessionKey(key);
  if (!mode) {
    return null;
  }
  const state = readSidebarModeState(mode, local);
  const name = projectOfSession(state, key);
  if (!name && !previouslyBound) {
    return null;
  }
  return { key, mode, name: name || "", path: name ? state.projectFolders[name] || "" : "" };
}

export type ProjectSendScope = NonNullable<ReturnType<typeof readProjectSendScope>>;

function showProjectScope(key: string, binding: unknown, message = "", doc?: Document) {
  if (!doc) {
    return;
  }
  // A late response must not modify another pane's current composer.
  const pane = [
    ...doc.querySelectorAll<HTMLElement & { sessionKey?: string; active?: boolean }>(
      "openclaw-chat-pane",
    ),
  ].find(
    (node) => node.sessionKey === key && (node.active === true || node.hasAttribute("active")),
  );
  const composer = pane?.querySelector(".agent-chat__input");
  if (!composer) {
    return;
  }
  let label = composer.querySelector<HTMLElement>("#laolao-project-scope");
  if (label && !label.hasAttribute("data-k6-sidebar-native")) {
    return;
  }
  if (!label) {
    label = doc.createElement("div");
    label.id = "laolao-project-scope";
    label.setAttribute("role", "status");
    label.setAttribute("data-k6-sidebar-native", "");
    composer.prepend(label);
  }
  const root = text(record(binding).root);
  label.textContent = message
    ? "项目未就绪 · " + message
    : root
      ? "当前项目 · " + root
      : "未绑定项目文件夹";
  label.title = label.textContent;
  label.dataset.error = String(Boolean(message));
  label.dataset.bound = String(Boolean(root && !message));
}

/** Finish the authenticated binding before forwarding the model message. */
export async function prepareProjectSend(
  scope: ProjectSendScope,
  request: (method: string, params: unknown) => Promise<unknown>,
  checkCurrent: () => void = () => {},
  doc = typeof document === "undefined" ? undefined : document,
) {
  if (scope.name && !scope.path) {
    throw new Error("「" + scope.name + "」还只是会话分组，请先选择项目文件夹。");
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      request("pinkie.project.bind", {
        key: scope.key,
        path: scope.path || null,
        name: scope.name,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("gateway timeout")), 15000);
      }),
    ]);
    checkCurrent();
    showProjectScope(scope.key, record(result).binding, "", doc);
  } catch (cause) {
    const message = errorText(cause);
    if (scope.mode === "project" || !/项目文件夹不在了|目录无法解析/.test(message)) {
      throw cause;
    }
    checkCurrent();
    showProjectScope(scope.key, null, message, doc);
  } finally {
    clearTimeout(timer);
  }
}
