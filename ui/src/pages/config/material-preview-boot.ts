// Boot wiring migrated from super-pinkie's
// ui/injections/laolao-material-preview.js (K6-18 settings family):
// rail decoration, chat path clicks, inline delivery cards and the
// `Pinkie.materialPreview` namespace. The panel / native bridge live in
// ./material-preview-panel.ts, pure helpers in ./material-preview-paths.ts.

import { createMaterialPreviewPanel, type NativeMaterialResult } from "./material-preview-panel.ts";
import {
  deliveryType,
  normalizePath,
  pathFromText,
  resolveRelativeFileCandidates,
  revealLabel,
  sizeLabel,
  targetFromPath,
  typeLabel,
  type MaterialTarget,
} from "./material-preview-paths.ts";

export interface InstallMaterialPreviewOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
}

export interface PinkieMaterialPreviewApi {
  openPreview: (
    rail: Element | null,
    target: MaterialTarget,
    registered?: NativeMaterialResult | null,
  ) => void;
  closePreview: (rail?: Element | null) => void;
  decorateRail: (rail: Element) => void;
  decorateDeliveries: () => void;
  showActionMenu: (target: MaterialTarget, anchor: Element, rail?: Element | null) => void;
}

export interface MaterialPreviewBootHandle {
  publicApi: Readonly<PinkieMaterialPreviewApi>;
  dispose: () => void;
}

const RAIL = '.chat-workspace-rail:not([data-laolao-fallback-rail="1"])';
const RAIL_FILE = ".chat-workspace-rail__file:not(.chat-workspace-rail__file--directory)";
const RAIL_FILE_MAIN = ".chat-workspace-rail__file-main";
const RAIL_OPENER = ".chat-workspace-rail__file-open, .chat-workspace-rail__row-action";
const CHAT_CONTENT =
  ".chat-bubble, .chat-tool-card, .chat-tool-card__block-content, .chat-activity-group, .chat-assistant-attachment-card, .markdown, .markdown-reader, .sidebar-markdown, .pk-eng-reply";
const RELATIVE_CODE_FILE_RE =
  /^(?:\.\.?\/)?[\p{L}\p{N}_.@#+-]+(?: [\p{L}\p{N}_.@#+-]+)*(?:\/[\p{L}\p{N}_.@#+-]+(?: [\p{L}\p{N}_.@#+-]+)*)+\.[A-Za-z][A-Za-z0-9]{0,7}$/u;
// Root-relative app routes are URLs, not filesystem paths. In particular,
// the sidebar's /settings/general must reach the native router.
const APP_ROUTE =
  /^\/(?:settings|chat|overview|agents|cron|skills|sessions|logs|config|channels|nodes|plugins|usage)(?:[/?#]|$)/i;
const LEGACY_SCRIPT = 'script[src*="laolao-material-preview.js"]';
const DISABLED_LEGACY_TYPE = "application/x-pinkie-legacy";
const DELIVERY_PATH_ATTR = "data-laolao-material-path";
const DELIVERY_CARD = `.laolao-delivery-card[${DELIVERY_PATH_ATTR}]`;
const DELIVERY_GLYPHS: Record<string, string> = {
  image: "▧",
  video: "▷",
  audio: "♫",
  pdf: "▤",
  html: "⌘",
  text: "≡",
};
const MEDIA_SOURCE = /^(?:clekk-material:|data:(?:image|video)\/)/i;
const THUMBNAIL_SOURCE = /^(?:clekk-material:|data:image\/)/i;
const MISSING_REASON = /不存在|已移动|已删除|没有找到|原位置/;

type DeliveryAction = "preview" | "save" | "reveal";

function isRecord(value: unknown): value is Record<string, unknown> {
  return (typeof value === "object" || typeof value === "function") && value !== null;
}

function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

/** Bound method of a loosely typed host object, or null when absent. */
function method(owner: unknown, key: string): ((...args: unknown[]) => unknown) | null {
  const fn = field(owner, key);
  if (typeof fn !== "function") {
    return null;
  }
  return (...args: unknown[]): unknown => Reflect.apply(fn, owner, args);
}

function errorMessage(error: unknown, fallback: string): string {
  const message = field(error, "message");
  return typeof message === "string" && message ? message : fallback;
}

function decodePath(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function installMaterialPreview(
  options: InstallMaterialPreviewOptions = {},
): MaterialPreviewBootHandle | null {
  const win =
    options.win ??
    (typeof window === "undefined" ? undefined : (window as Window & Record<string, unknown>));
  if (!win) {
    return null;
  }
  const doc = options.doc ?? win.document;

  const existing = win["Pinkie"];
  let ns: Record<string, unknown>;
  if (isRecord(existing)) {
    ns = existing;
  } else if (existing === undefined || existing === null) {
    ns = {};
    win["Pinkie"] = ns;
  } else {
    return null;
  }
  const legacyScript = Array.from(doc.querySelectorAll<HTMLScriptElement>(LEGACY_SCRIPT)).some(
    (script) => script.type.trim().toLowerCase() !== DISABLED_LEGACY_TYPE,
  );
  if (ns["materialPreview"] || legacyScript) {
    return null;
  }

  const panel = createMaterialPreviewPanel({ win, doc });
  const controller = new AbortController();
  const { signal } = controller;
  const deliveryCards = new WeakMap<
    Element,
    { target: MaterialTarget; native: boolean; pathAttribute: string }
  >();
  const viewportWatchers = new Set<IntersectionObserver>();
  let disposed = false;
  let cardsTimer: number | null = null;
  let deliveryWatch: unknown = null;

  const decorateRail = (rail: Element): void => {
    if (disposed) {
      return;
    }
    rail.querySelectorAll<HTMLElement>(RAIL_FILE).forEach((row) => {
      const target = panel.pathFromRow(row, rail);
      if (!target) {
        return;
      }
      row.classList.add("laolao-material-file");
      if (target.kind !== "external" && !row.querySelector(".laolao-material-file__badge")) {
        const badge = doc.createElement("span");
        badge.className = "laolao-material-file__badge";
        badge.textContent = typeLabel(target.kind);
        row.querySelector(RAIL_FILE_MAIN)?.append(badge);
      }
      if (!row.querySelector(".laolao-material-file__actions")) {
        const actions = doc.createElement("span");
        actions.className = "laolao-material-file__actions";
        const menu = panel.makeButton("打开文件操作", "laolao-material-file__menu");
        menu.textContent = "⋯";
        menu.setAttribute("data-laolao-file-actions", "1");
        actions.append(menu);
        row.querySelector(RAIL_FILE_MAIN)?.append(actions);
      }
    });
  };

  const activeWorkspaceRoots = (rail: Element | null): string[] => {
    const roots: string[] = [];
    const addRoot = (candidate: unknown): void => {
      const normalized = normalizePath(candidate);
      if (normalized && !roots.includes(normalized)) {
        roots.push(normalized);
      }
    };
    const scopeEl = doc.getElementById("laolao-project-scope");
    if (scopeEl) {
      const rawScope = (
        scopeEl.getAttribute("title") ||
        scopeEl.textContent ||
        ""
      ).trim();
      const marker = "当前项目 · ";
      if (rawScope.startsWith(marker)) {
        addRoot(rawScope.slice(marker.length).trim());
      }
    }
    const sidebarState = field(win["__laolaoSidebar"], "state");
    const projects = field(sidebarState, "projects");
    const projectFolders = field(sidebarState, "projectFolders");
    if (isRecord(projects) && isRecord(projectFolders)) {
      let sessionKey = "";
      try {
        sessionKey = new URLSearchParams(win.location?.search ?? "").get("session") ?? "";
      } catch {
        sessionKey = "";
      }
      if (sessionKey) {
        const matched = Object.keys(projects).find((name) => {
          const keys = projects[name];
          return Array.isArray(keys) && keys.includes(sessionKey);
        });
        if (matched) {
          addRoot(projectFolders[matched]);
        }
      }
    }
    const railPath = (rail ?? doc.querySelector(RAIL))
      ?.querySelector(".chat-workspace-rail__path")
      ?.textContent?.trim();
    if (railPath) {
      addRoot(railPath);
    }
    return roots;
  };

  const targetsFromChatClick = (
    event: MouseEvent,
    origin: Element,
    rail: Element | null,
  ): MaterialTarget[] => {
    const code = origin.closest("pre, code");
    const content = origin.closest(CHAT_CONTENT);
    if (!content) {
      return [];
    }
    const fileButton = origin.closest<HTMLElement>("button.markdown-file-link[data-file-path]");
    if (fileButton) {
      const rawPath = fileButton.dataset["filePath"] ?? "";
      const direct = targetFromPath(rawPath);
      if (direct) {
        return [direct];
      }
      return resolveRelativeFileCandidates(rawPath, activeWorkspaceRoots(rail));
    }
    const anchor = origin.closest("a[href]");
    const href = anchor?.getAttribute("href") ?? "";
    if (APP_ROUTE.test(href) || /^(?:https?:|\/\/)/i.test(href)) {
      return [];
    }
    if (href.toLowerCase().startsWith("file://")) {
      try {
        const pathname = decodePath(new URL(href).pathname);
        const target = targetFromPath(pathname.replace(/^\/([a-z]:[\\/])/i, "$1"));
        return target ? [target] : [];
      } catch {
        return [];
      }
    }
    const linkedTarget = targetFromPath(decodePath(href).replace(/^\/([a-z]:[\\/])/i, "$1"));
    if (linkedTarget && !href.startsWith("//")) {
      return [linkedTarget];
    }
    if (code) {
      const exact = targetFromPath(pathFromText(code.textContent));
      if (exact) {
        return [exact];
      }
      if (code.tagName === "CODE" && !code.closest("pre")) {
        const text = (code.textContent ?? "").trim();
        if (RELATIVE_CODE_FILE_RE.test(text)) {
          const relativeTargets = resolveRelativeFileCandidates(text, activeWorkspaceRoots(rail));
          if (relativeTargets.length > 0) {
            return relativeTargets;
          }
        }
      }
    }
    const caret =
      typeof doc.caretRangeFromPoint === "function"
        ? doc.caretRangeFromPoint(event.clientX, event.clientY)
        : null;
    const node = caret?.startContainer;
    if (caret && node && node.nodeType === Node.TEXT_NODE) {
      const line = node.textContent ?? "";
      const start = line.lastIndexOf("\n", Math.max(0, caret.startOffset - 1)) + 1;
      const endIndex = line.indexOf("\n", caret.startOffset);
      const lineEnd = endIndex < 0 ? line.length : endIndex;
      const candidate = targetFromPath(pathFromText(line.slice(start, lineEnd)));
      if (candidate) {
        return [candidate];
      }
    }
    const fallback = code ? targetFromPath(pathFromText(code.textContent)) : null;
    return fallback ? [fallback] : [];
  };

  doc.addEventListener(
    "pointerover",
    (event) => {
      const origin = event.target instanceof Element ? event.target : null;
      const rail = origin?.closest(RAIL);
      if (rail) {
        decorateRail(rail);
      }
      const code = origin?.closest("pre, code");
      if (code) {
        const text = (code.textContent ?? "").trim();
        if (
          pathFromText(text) ||
          (code.tagName === "CODE" &&
            !code.closest("pre") &&
            Boolean(code.closest(".pk-eng-reply")) &&
            RELATIVE_CODE_FILE_RE.test(text) &&
            activeWorkspaceRoots(rail ?? null).length > 0)
        ) {
          code.classList.add("laolao-material-path");
        }
      }
    },
    { capture: true, signal },
  );

  win.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        panel.closeActionMenu();
      }
    },
    { signal },
  );

  doc.addEventListener(
    "pointerdown",
    (event) => {
      if (event.target instanceof Node) {
        panel.dismissActionMenuOutside(event.target);
      }
    },
    { capture: true, signal },
  );

  doc.addEventListener(
    "click",
    (event) => {
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !panel.nativeBridgeAvailable()
      ) {
        return;
      }
      const origin = event.target instanceof Element ? event.target : null;
      if (!origin) {
        return;
      }
      const rail = origin.closest(RAIL);
      const row = origin.closest<HTMLElement>(RAIL_FILE);
      const opener = origin.closest(RAIL_OPENER);
      if (row && rail) {
        const target = panel.pathFromRow(row, rail);
        if (!target) {
          return;
        }
        if (origin.closest("[data-laolao-file-actions='1']")) {
          event.preventDefault();
          event.stopImmediatePropagation();
          panel.checkAndShowActionMenu(
            target,
            origin,
            rail,
            () =>
              row.matches(RAIL_FILE) &&
              rail.contains(row) &&
              panel.pathFromRow(row, rail)?.path === target.path,
          );
          return;
        }
        if (opener) {
          if (
            opener.classList.contains("chat-workspace-rail__row-action") &&
            !/preview|预览/i.test(opener.getAttribute("aria-label") ?? "")
          ) {
            return;
          }
          event.preventDefault();
          event.stopImmediatePropagation();
          panel.runFileAction(target, "preview", rail);
          return;
        }
      }
      if (
        origin.closest(
          ".laolao-delivery-card, .pinkie-file-cards, .laolao-material-preview, .pinkie-art-viewer",
        )
      ) {
        return;
      }
      const previewRail = rail ?? doc.querySelector(RAIL);
      const targets = targetsFromChatClick(event, origin, previewRail);
      if (targets.length === 0) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      const firstTarget = targets[0];
      if (
        targets.length === 1 &&
        origin.closest("a[href]") &&
        method(ns["outputPreview"], "isDocument")?.(firstTarget.path) === true
      ) {
        void panel.runFileAction(firstTarget, "preview", previewRail);
      } else {
        const anchor = origin.closest("a[href]");
        const fileButton = origin.closest<HTMLElement>("button.markdown-file-link[data-file-path]");
        const source =
          anchor ?? fileButton ?? origin.closest("pre, code") ?? origin.closest(CHAT_CONTENT);
        const readIdentity = (): string | null | undefined =>
          anchor
            ? anchor.getAttribute("href")
            : fileButton
              ? fileButton.dataset["filePath"]
              : source?.textContent;
        const identity = readIdentity();
        panel.checkAndShowActionMenu(targets, origin, previewRail, () =>
          Boolean(source?.contains(origin) && readIdentity() === identity),
        );
      }
    },
    { capture: true, signal },
  );

  const alive = (card: Element, target: MaterialTarget): boolean => {
    const current = deliveryCards.get(card);
    return (
      !disposed &&
      card.isConnected &&
      current?.target === target &&
      card.getAttribute(DELIVERY_PATH_ATTR) === current.pathAttribute
    );
  };

  /* 图片、视频直接在聊天里显示：图片默认大图，点一下全屏看；视频显示封面，点一下就在原地播放。
     地址每次现取（Mac 的 clekk-material 地址 15 分钟后失效，失效了就重取一次；Windows 是 data: 地址）。 */
  const mediaSource = async (target: MaterialTarget): Promise<string> => {
    const result = await panel.requestNativeAction(target, "open");
    const source = field(result, "url") || field(result, "src");
    if (typeof source !== "string" || !MEDIA_SOURCE.test(source)) {
      throw new Error("这个文件暂时无法显示。");
    }
    return source;
  };

  const openImageLarge = (source: string, name: string): void => {
    const open =
      method(win["__laolaoImageViewer"], "open") ??
      method(field(win["Pinkie"], "imageViewer"), "open") ??
      method(win["__pinkieImageViewer"], "open");
    open?.(source, name);
  };

  // The panel's toast is preferred when it exposes one; otherwise the card's
  // own meta line carries the error.
  const showActionError = (message: string, meta: Element): void => {
    const show = method(panel, "showFileActionError");
    if (show) {
      show(message);
      return;
    }
    meta.textContent = message;
  };

  const mountInlineMedia = (
    card: Element,
    target: MaterialTarget,
    stage: Element,
    setPoster: (sink: (source: string) => void) => void,
    meta: Element,
  ): void => {
    if (target.kind === "image") {
      const image = doc.createElement("img");
      image.className = "laolao-delivery-card__image";
      image.alt = target.name;
      image.decoding = "async";
      let retried = false;
      const load = (): Promise<void> =>
        !alive(card, target)
          ? Promise.resolve()
          : mediaSource(target).then(
              (source) => {
                if (alive(card, target)) {
                  image.src = source;
                }
              },
              () => {
                if (alive(card, target)) {
                  stage.classList.add("is-failed");
                }
              },
            );
      image.addEventListener("load", () => stage.classList.add("is-ready"), { signal });
      image.addEventListener(
        "error",
        () => {
          if (retried || !alive(card, target)) {
            stage.classList.add("is-failed");
            return;
          }
          retried = true;
          void load();
        },
        { signal },
      );
      stage.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          const source = image.currentSrc || image.src;
          if (source && alive(card, target)) {
            openImageLarge(source, target.name);
          }
        },
        { signal },
      );
      stage.setAttribute("aria-label", `查看大图：${target.name}`);
      stage.setAttribute("title", "点击查看大图");
      stage.append(image);
      if (typeof IntersectionObserver !== "function") {
        void load();
        return;
      }
      const seen = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) {
            return;
          }
          seen.disconnect();
          viewportWatchers.delete(seen);
          void load();
        },
        { rootMargin: "400px 0px" },
      );
      viewportWatchers.add(seen);
      seen.observe(stage);
      return;
    }
    // 视频：先放封面（有缩略图就用），点了才取地址开始播，免得一屏几个视频一起加载。
    stage.setAttribute("aria-label", `播放视频：${target.name}`);
    stage.setAttribute("title", "点击播放");
    const play = doc.createElement("span");
    play.className = "laolao-delivery-card__play";
    play.setAttribute("aria-hidden", "true");
    play.textContent = "▶";
    stage.append(play);
    setPoster((source) => {
      const poster = doc.createElement("img");
      poster.className = "laolao-delivery-card__image laolao-delivery-card__poster";
      poster.alt = "";
      poster.decoding = "async";
      poster.src = source;
      poster.addEventListener("load", () => stage.classList.add("is-ready"), {
        once: true,
        signal,
      });
      poster.addEventListener("error", () => poster.remove(), { once: true, signal });
      stage.prepend(poster);
    });
    const start = (event: Event): void => {
      event.preventDefault();
      event.stopPropagation();
      if (!alive(card, target) || stage.classList.contains("is-loading")) {
        return;
      }
      stage.classList.add("is-loading");
      mediaSource(target)
        .then((source) => {
          if (!alive(card, target)) {
            return;
          }
          const video = doc.createElement("video");
          video.className = "laolao-delivery-card__video";
          video.controls = true;
          video.playsInline = true;
          video.setAttribute("playsinline", "");
          video.preload = "auto";
          video.setAttribute("aria-label", target.name);
          let retried = false;
          video.addEventListener(
            "error",
            () => {
              if (retried || !alive(card, target)) {
                return;
              }
              retried = true;
              const at = video.currentTime || 0;
              mediaSource(target)
                .then((fresh) => {
                  video.src = fresh;
                  video.currentTime = at;
                  video.play().catch(() => undefined);
                })
                .catch(() => undefined);
            },
            { signal },
          );
          video.src = source;
          const box = doc.createElement("div");
          box.className = "laolao-delivery-card__stage is-video is-ready is-playing";
          box.append(video);
          stage.replaceWith(box);
          video.play().catch(() => undefined);
        })
        .catch((error: unknown) => {
          stage.classList.remove("is-loading");
          if (!disposed) {
            showActionError(errorMessage(error, "视频没有打开。"), meta);
          }
        });
    };
    stage.addEventListener("click", start, { signal });
  };

  const decorateDeliveryCard = (card: Element): void => {
    const pathAttribute = card.getAttribute(DELIVERY_PATH_ATTR);
    const target = targetFromPath(pathAttribute);
    const native = panel.nativeBridgeAvailable();
    const previous = deliveryCards.get(card);
    if (
      !target ||
      pathAttribute === null ||
      (previous?.pathAttribute === pathAttribute && previous.native === native)
    ) {
      return;
    }
    deliveryCards.set(card, { target, native, pathAttribute });
    card.classList.remove("is-unavailable", "is-media", "is-image", "is-video");
    // 图片、视频照旧是缩略图；别的文件在聊天里只是一行带图标、能点开的名字。
    card.classList.toggle("pinkie-link-file", target.kind !== "image" && target.kind !== "video");
    // The bundle supplies an empty host; Lit keeps ownership of the surrounding
    // interpolation. Only this host's children belong to the injection.
    card.replaceChildren();
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", `${target.name} 文件`);
    const typeText = deliveryType(target.path, target.kind);
    const metaText = (size: unknown): string => {
      const label = typeof size === "number" ? sizeLabel(size) : "";
      return `${typeText}${label ? ` · ${label}` : ""}`;
    };
    const visual = doc.createElement("span");
    visual.className = "laolao-delivery-card__visual";
    visual.setAttribute("aria-hidden", "true");
    visual.textContent = DELIVERY_GLYPHS[target.kind] ?? "▤";
    const info = doc.createElement("div");
    info.className = "laolao-delivery-card__info";
    const name = doc.createElement("strong");
    name.className = "laolao-delivery-card__name";
    name.textContent = target.name;
    name.title = target.name;
    if (native) {
      // 碧琪自己看不了的类型，点名字就在文件夹里找到它。
      const action = target.kind === "external" ? "reveal" : "preview";
      const open = (): void => {
        if (alive(card, target)) {
          void panel.runFileAction(target, action, doc.querySelector(RAIL));
        }
      };
      const bindOutputTitle =
        action === "preview" ? method(ns["outputPreview"], "bindTitle") : null;
      if (bindOutputTitle) {
        bindOutputTitle(name, target, open);
      } else {
        name.tabIndex = 0;
        name.setAttribute("role", "button");
        name.addEventListener("click", open, { signal });
        name.addEventListener(
          "keydown",
          (event) => {
            if (
              (event.key === "Enter" || event.key === " ") &&
              !event.repeat &&
              !event.isComposing
            ) {
              event.preventDefault();
              open();
            }
          },
          { signal },
        );
      }
    }
    const meta = doc.createElement("span");
    meta.className = "laolao-delivery-card__meta";
    meta.textContent = typeText;
    info.append(name, meta);
    const actions = doc.createElement("div");
    actions.className = "laolao-delivery-card__actions";
    const buttons: Element[] = [];
    const inline = (target.kind === "image" || target.kind === "video") && native;
    const allEntries: Array<[string, DeliveryAction]> = [
      ["预览", "preview"],
      ["保存到下载", "save"],
      [revealLabel(win.navigator.userAgent), "reveal"],
    ];
    const entries = allEntries.filter(([, action]) => !(inline && action === "preview"));
    for (const [label, action] of entries) {
      const button = panel.makeButton(
        label,
        `laolao-delivery-card__button${action === "preview" ? " is-primary" : ""}`,
      );
      button.textContent = label;
      button.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (alive(card, target)) {
            void panel.runFileAction(target, action, doc.querySelector(RAIL));
          }
        },
        { signal },
      );
      actions.append(button);
      buttons.push(button);
    }
    // 原生检查回来之前大按钮里还没有图，先给名字（和 mountInlineMedia 里的一致），读屏不会读成空按钮。
    const stage = inline
      ? panel.makeButton(
          target.kind === "image" ? `查看大图：${target.name}` : `播放视频：${target.name}`,
          `laolao-delivery-card__stage is-${target.kind}`,
        )
      : null;
    let posterSink: ((source: string) => void) | null = null;
    if (stage) {
      card.classList.add("is-media", `is-${target.kind}`);
      stage.setAttribute("title", target.kind === "image" ? "点击查看大图" : "点击播放");
      card.append(stage, info, actions);
    } else {
      card.append(visual, info, actions);
    }
    card.dispatchEvent(new CustomEvent("laolao-delivery-ready"));
    if (!native) {
      meta.textContent = `${typeText} · 请在碧琪中打开`;
      return;
    }
    panel
      .requestNativeAction(target, "check")
      .then((result) => {
        if (!alive(card, target)) {
          return undefined;
        }
        meta.textContent = metaText(field(result, "size"));
        if (stage) {
          mountInlineMedia(
            card,
            target,
            stage,
            (sink) => {
              posterSink = sink;
            },
            meta,
          );
        }
        if (stage && target.kind === "image") {
          return undefined;
        }
        return panel
          .requestNativeAction(target, "describe")
          .then((description) => {
            if (!alive(card, target)) {
              return;
            }
            meta.textContent = metaText(field(description, "size"));
            const source = field(description, "thumbnailUrl") || field(description, "thumbnailSrc");
            if (typeof source !== "string" || !THUMBNAIL_SOURCE.test(source)) {
              return;
            }
            if (stage) {
              posterSink?.(source);
              return;
            }
            const thumbnail = doc.createElement("img");
            thumbnail.className = "laolao-delivery-card__thumbnail";
            thumbnail.alt = "";
            thumbnail.loading = "lazy";
            thumbnail.decoding = "async";
            thumbnail.src = source;
            thumbnail.addEventListener("error", () => thumbnail.remove(), { once: true, signal });
            visual.append(thumbnail);
          })
          .catch(() => undefined); // A thumbnail failure keeps the verified file's icon.
      })
      .catch((error: unknown) => {
        if (!alive(card, target)) {
          return;
        }
        card.classList.add("is-unavailable");
        stage?.replaceWith(visual);
        const reason = errorMessage(error, "这个文件暂时无法打开。");
        meta.textContent = MISSING_REASON.test(reason) ? "文件已不在原位置" : reason;
        for (const button of buttons) {
          button.setAttribute("disabled", "");
        }
      });
  };

  const decorateDeliveries = (): void => {
    if (cardsTimer !== null) {
      win.clearTimeout(cardsTimer);
      cardsTimer = null;
    }
    if (disposed) {
      return;
    }
    doc.querySelectorAll(DELIVERY_CARD).forEach(decorateDeliveryCard);
  };

  const scheduleDeliveries = (): void => {
    if (disposed || cardsTimer !== null) {
      return;
    }
    cardsTimer = win.setTimeout(decorateDeliveries, 60);
  };

  win.addEventListener("pinkie-native-bridge-ready", scheduleDeliveries, { signal });
  win.addEventListener("pywebviewready", scheduleDeliveries, { signal });

  const initialize = (): void => {
    if (disposed) {
      return;
    }
    doc.querySelectorAll(RAIL).forEach(decorateRail);
    decorateDeliveries();
    const observer = method(ns["domWatch"], "createObserver")?.(scheduleDeliveries);
    deliveryWatch = observer ?? null;
    method(observer, "watch")?.(doc.body, {
      childList: true,
      attributes: true,
      attributeFilter: [DELIVERY_PATH_ATTR],
    });
  };

  const api: PinkieMaterialPreviewApi = {
    openPreview: panel.openPreview,
    closePreview: panel.closePreview,
    decorateRail,
    decorateDeliveries,
    showActionMenu: panel.showActionMenu,
  };
  const publicApi = Object.freeze(api);
  ns["materialPreview"] = publicApi;

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    controller.abort();
    if (cardsTimer !== null) {
      win.clearTimeout(cardsTimer);
      cardsTimer = null;
    }
    for (const watcher of viewportWatchers) {
      watcher.disconnect();
    }
    viewportWatchers.clear();
    const watch = deliveryWatch;
    deliveryWatch = null;
    (method(watch, "disconnect") ?? method(watch, "stop") ?? method(watch, "dispose"))?.();
    panel.dispose();
    if (ns["materialPreview"] === publicApi) {
      delete ns["materialPreview"];
    }
  };

  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", initialize, { once: true, signal });
  } else {
    initialize();
  }

  return { publicApi, dispose };
}
