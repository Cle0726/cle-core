/**
 * K6 metre-engine (2/3: engine stage). Native port of the 「引擎台」 in
 * super-pinkie `ui/injections/laolao-metre-engine.js` (PLAN 3.3, 3.5): when a
 * Metre session is handed to an external engine, the session's body is
 * covered by the stage — the conversation feed, its own composer, the
 * approval / question cards, the C.le. status line and the controls row; the
 * 改动 chip opens the changes drawer (metre-engine-drawer.ts, 3/3).
 *
 * DOM contract kept from the injection (read elsewhere, so unchanged):
 * - `section.pk-eng-stage` appended to `.chat-main`, and
 *   `html[data-pk-engine="on"]` while it is up (the CSS hides the rest of
 *   `.chat-main`; chat-pane positions `.pinkie-run-native` on
 *   `.chat-main .pk-eng-input`);
 * - `html[data-pk-engine-title]` = the engine thread's own title
 *   (laolao-metre-home syncTitle prefers it over 「新会话」).
 */

import { createCleLine, type CleLine } from "./metre-engine-cle.ts";
import { createEngineDrawer, DRAWER_HTML, type EngineDrawer } from "./metre-engine-drawer.ts";
import type { EngineMenu } from "./metre-engine-menu.ts";
import { rowFor, sigOf, type RowContext, type ThinkMark } from "./metre-engine-rows.ts";
import { createSetupCard, makeEl } from "./metre-engine-setup.ts";
import {
  esc,
  LEVEL_SHORT,
  reasoningLabel,
  setUp,
  when,
  type EngineStore,
} from "./metre-engine-store.ts";
import {
  formatFileSize,
  formatTokens,
  pixel,
  REST,
  STATUS_WORD,
  STOP_MARK,
  type StageContext,
  type StageItem,
  type StageSummary,
} from "./metre-engine-text.ts";

export interface EngineStageDeps {
  doc: Document;
  win: Window;
  store: EngineStore;
  menu: EngineMenu;
  isMetre: () => boolean;
  /** `__laolaoSidebar.navigateSession`, resolved at call time. */
  navigateSession: (key: string) => void;
  /** Redraws the composer chip after a choice made from the stage. */
  repaint: () => void;
  /** Asks the boot for the next refresh in `ms` (after send / respond / stop). */
  schedule: (ms: number) => void;
  cle?: CleLine;
  createSpace?: Parameters<typeof createCleLine>[0]["createSpace"];
  /** Defaults to the native changes drawer. */
  drawer?: EngineDrawer;
  setTimer?: (fn: () => void, ms: number) => unknown;
}

export interface EngineStage {
  /** This session is handed to an external engine. */
  external(): boolean;
  /** Next refresh delay: 1s running, 2s waiting, 4s idle; 5s on Metre itself. */
  cadence(): number;
  /** A different session: drop per-session state and take the stage down. */
  reset(): void;
  paint(): void;
  /** After each refresh: re-read the open drawer (at most once per 4s). */
  afterRefresh(): void;
  unmount(): void;
  readonly element: HTMLElement | null;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const CODEX_GATEWAY_RE =
  /No orchestration provider adapter|实例不可用|instance.*(?:unavailable|not available)/i;
const MAX_PENDING_FILES = 10;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
type PendingFile = {
  id: string;
  file: File;
  name: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl?: string;
};

function hasDraggedFiles(dt: DataTransfer | null | undefined): boolean {
  if (!dt) {
    return false;
  }
  const types = Array.from(dt.types || []);
  return types.includes("Files") || (dt.files?.length ?? 0) > 0;
}

function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`读取文件「${file.name}」失败`));
    reader.readAsDataURL(file);
  });
}

export function createEngineStage(deps: EngineStageDeps): EngineStage {
  const { doc, win, store, menu } = deps;
  const root = doc.documentElement;
  const h = makeEl(doc);
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cle =
    deps.cle ??
    createCleLine({ doc, win, createSpace: deps.createSpace ?? (() => Promise.resolve(null)) });
  const state = {
    sending: false,
    sendError: "" as string,
    mode: "queue" as "queue" | "steer",
    worktree: false,
    stick: true,
    open: new Set<string>(),
    think: new Map<string, ThinkMark>(),
    diffOpen: false,
    nodes: new Map<string, { node: HTMLElement; sig: string }>(),
    files: [] as PendingFile[],
    dragDepth: 0,
    bannerSig: "",
    dockTopSig: "",
    dockLeftSig: "",
    dockRightSig: "",
  };
  let fileSeq = 0;

  function revokeFiles(list: PendingFile[]) {
    for (const entry of list) {
      if (entry.previewUrl) {
        try {
          URL.revokeObjectURL(entry.previewUrl);
        } catch {
          // ignore
        }
      }
    }
  }

  function clearPendingFiles() {
    revokeFiles(state.files);
    state.files = [];
  }

  function addFiles(list: FileList | File[] | null | undefined) {
    const incoming = Array.from(list || []);
    if (!incoming.length) {
      return;
    }
    let added = 0;
    for (const file of incoming) {
      if (state.files.length >= MAX_PENDING_FILES) {
        store.toast(`一次最多附 ${MAX_PENDING_FILES} 个文件`);
        break;
      }
      if (file.size <= 0) {
        store.toast(`「${file.name}」是空文件，已跳过`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        store.toast(`「${file.name}」超过 25 MB 上限`);
        continue;
      }
      const mimeType = file.type || "application/octet-stream";
      let previewUrl: string | undefined;
      if (mimeType.startsWith("image/") && typeof URL.createObjectURL === "function") {
        try {
          previewUrl = URL.createObjectURL(file);
        } catch {
          previewUrl = undefined;
        }
      }
      state.files.push({
        id: `f-${++fileSeq}`,
        file,
        name: file.name || "附件",
        mimeType,
        sizeBytes: file.size,
        previewUrl,
      });
      added += 1;
    }
    if (added > 0) {
      paintFiles();
    }
  }

  function paintFiles() {
    const box = q(".pk-eng-files");
    if (!box) {
      return;
    }
    box.replaceChildren();
    box.hidden = state.files.length === 0;
    for (const entry of state.files) {
      const chip = h("span", "pk-eng-filechip");
      if (entry.previewUrl) {
        const img = h("img", "pk-eng-filechip__thumb");
        img.src = entry.previewUrl;
        img.alt = entry.name;
        chip.append(img);
      }
      chip.append(
        h("span", "pk-eng-filechip__name", esc(entry.name)),
        h("small", "pk-eng-filechip__size", esc(formatFileSize(entry.sizeBytes))),
      );
      const rm = h("button", "pk-eng-filechip__rm", "×");
      rm.type = "button";
      rm.setAttribute("aria-label", `移除 ${entry.name}`);
      rm.addEventListener("click", () => {
        const idx = state.files.findIndex((f) => f.id === entry.id);
        if (idx >= 0) {
          const [removed] = state.files.splice(idx, 1);
          if (removed) {
            revokeFiles([removed]);
          }
          paintFiles();
        }
      });
      chip.append(rm);
      box.append(chip);
    }
  }
  let stage: HTMLElement | null = null;
  const drawer = deps.drawer ?? createEngineDrawer({ store });
  // Set once this stage writes html[data-pk-engine]; while the injection is on
  // the page that attribute (and the title) are its own, so unmount leaves them.
  let ownsRoot = false;
  let setupNode: { engine: string; node: HTMLElement } | null = null;

  const pref = () => store.pref();
  const summary = () => (store.view?.summary as StageSummary | undefined) ?? undefined;
  const external = () => Boolean(pref().engine && pref().engine !== "metre");
  const q = <T extends Element = HTMLElement>(sel: string) => stage?.querySelector<T>(sel) ?? null;
  // Changed files are written relative to this session's folder (hello.md); only
  // files outside it keep the full path.
  const shortPath = (file: string | undefined) => {
    const text = String(file || "").replace(/\\/g, "/");
    const base = String(pref().folder || "")
      .replace(/\\/g, "/")
      .replace(/\/+$/, "");
    return base && text.toLowerCase().startsWith(base.toLowerCase() + "/")
      ? text.slice(base.length + 1)
      : text;
  };

  // A reset can remount the same session, so the session key alone is not enough.
  function stageGuard() {
    const owner = stage;
    const key = store.key;
    const { engine, threadId } = pref();
    return () =>
      stage === owner &&
      store.key === key &&
      store.sessionKey() === key &&
      pref().engine === engine &&
      pref().threadId === threadId;
  }

  const rows: RowContext = {
    doc,
    open: state.open,
    think: state.think,
    shortPath,
    replaceRow,
    paint,
    respond: (item, params) => void respond(item, params),
    runPlan: () =>
      void (async () => {
        const current = stageGuard();
        await store.choose({ plan: false });
        if (!current()) {
          return;
        }
        const area = q<HTMLTextAreaElement>("textarea");
        if (area) {
          area.value = "照这个方案开始做。";
        }
        await send();
      })(),
    showSetup: (engine) => {
      paintSetup(engine);
      const scroll = q(".pk-eng-scroll");
      if (scroll) {
        scroll.scrollTop = 0;
      }
    },
    setTimer,
  };

  function mount(): HTMLElement | null {
    const host = doc.querySelector(".chat-main");
    if (!host) {
      return null;
    }
    if (stage && stage.parentElement === host) {
      return stage;
    }
    stage = h("section", "pk-eng-stage");
    stage.setAttribute("aria-label", "引擎台");
    stage.innerHTML = `
      <div class="pk-eng-scroll"><div class="pk-eng-col"><div class="pk-eng-banner"></div><div class="pk-eng-feed" role="log" aria-live="polite"></div><div class="pk-eng-live" hidden><span class="cle-glyph"></span><span class="cle-status"><b></b><span class="cle-status__what"><em class="cle-status__cmd"></em></span><i></i></span></div></div></div>
      <div class="pk-eng-dock">
        <div class="pk-eng-input">
          <div class="pk-eng-files" hidden></div>
          <textarea rows="1" placeholder="要做什么？可拖入或粘贴文件" aria-label="对引擎说"></textarea>
          <div class="pk-eng-input__actions">
            <input type="file" class="pk-eng-file-input" multiple hidden>
            <button type="button" class="pk-eng-attach" aria-label="添加文件" data-pinkie-tooltip="添加或拖入图片与文件">＋</button>
            <button type="button" class="pk-eng-mode" aria-pressed="false" data-pinkie-tooltip="引擎正在做的时候：排队＝等这一步做完再说；插话＝马上递给它，不打断">排队</button>
            <button type="button" class="pk-eng-stop" hidden aria-label="停下">${pixel(STOP_MARK, "pk-eng-stop__ic")}</button>
            <button type="button" class="pk-eng-send" aria-label="发送"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15.5v-11M5.5 9L10 4.5 14.5 9"/></svg></button>
          </div>
        </div><div class="pk-eng-send-error" role="alert" hidden></div>
        <div class="pk-eng-controls">
          <span class="pk-eng-controls__left"></span>
          <span class="pk-eng-controls__right"></span>
        </div>
      </div><div class="pk-eng-drop" hidden><span>松开添加到当前引擎对话</span></div>${DRAWER_HTML}`;
    host.append(stage);
    stage.querySelector(".pk-eng-drawer__close")!.addEventListener("click", () => {
      state.diffOpen = false;
      paint();
    });
    const area = stage.querySelector("textarea")!;
    area.addEventListener("input", () => {
      area.style.height = "auto";
      area.style.height = Math.min(220, area.scrollHeight) + "px";
    });
    area.addEventListener("keydown", (event) => {
      if (
        event.key === "Enter" &&
        !event.shiftKey &&
        !event.isComposing &&
        Reflect.get(event, "keyCode") !== 229
      ) {
        event.preventDefault();
        void send();
      }
    });
    stage
      .querySelector<HTMLButtonElement>(".pk-eng-send")!
      .addEventListener("click", () => void send());
    stage
      .querySelector<HTMLButtonElement>(".pk-eng-stop")!
      .addEventListener("click", () => void stop());
    stage.querySelector<HTMLButtonElement>(".pk-eng-mode")!.addEventListener("click", (event) => {
      state.mode = state.mode === "steer" ? "queue" : "steer";
      const btn = event.currentTarget as HTMLButtonElement;
      btn.textContent = state.mode === "steer" ? "插话" : "排队";
      btn.setAttribute("aria-pressed", String(state.mode === "steer"));
    });
    stage.querySelector(".pk-eng-scroll")!.addEventListener("scroll", (event) => {
      const el = event.currentTarget as HTMLElement;
      state.stick = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    });
    const fileInput = stage.querySelector<HTMLInputElement>(".pk-eng-file-input")!;
    stage.querySelector<HTMLButtonElement>(".pk-eng-attach")!.addEventListener("click", () => {
      fileInput.value = "";
      fileInput.click();
    });
    fileInput.addEventListener("change", () => {
      addFiles(fileInput.files);
      fileInput.value = "";
    });
    area.addEventListener("paste", (event) => {
      const files = event.clipboardData?.files;
      if (files && files.length > 0) {
        event.preventDefault();
        addFiles(files);
      }
    });
    const setDragOver = (on: boolean) => {
      stage?.classList.toggle("pk-eng-stage--dragover", on);
      const drop = q(".pk-eng-drop");
      if (drop) {
        drop.hidden = !on;
      }
    };
    stage.addEventListener("dragenter", (event) => {
      if (!hasDraggedFiles(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      state.dragDepth += 1;
      setDragOver(true);
    });
    stage.addEventListener("dragover", (event) => {
      if (!hasDraggedFiles(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "copy";
      }
      setDragOver(true);
    });
    stage.addEventListener("dragleave", (event) => {
      if (!state.dragDepth) {
        return;
      }
      event.stopPropagation();
      state.dragDepth = Math.max(0, state.dragDepth - 1);
      if (state.dragDepth === 0) {
        setDragOver(false);
      }
    });
    stage.addEventListener("drop", (event) => {
      if (!hasDraggedFiles(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      state.dragDepth = 0;
      setDragOver(false);
      addFiles(event.dataTransfer?.files);
    });
    state.stick = true;
    state.dragDepth = 0;
    state.nodes.clear();
    state.bannerSig = "";
    state.dockTopSig = "";
    state.dockLeftSig = "";
    state.dockRightSig = "";
    paintFiles();
    return stage;
  }

  function unmount() {
    cle.drop();
    state.sending = false;
    state.dragDepth = 0;
    clearPendingFiles();
    stage?.remove();
    stage = null;
    state.nodes.clear();
    state.bannerSig = "";
    state.dockTopSig = "";
    state.dockLeftSig = "";
    state.dockRightSig = "";
    if (ownsRoot) {
      ownsRoot = false;
      root.removeAttribute("data-pk-engine");
      delete root.dataset.pkEngineTitle;
    }
  }

  async function send() {
    const area = q<HTMLTextAreaElement>("textarea");
    const text = area?.value.trim() || "";
    const pendingFiles = state.files.slice();
    if (!area || (!text && !pendingFiles.length) || state.sending) {
      return;
    }
    const key = store.key;
    if (!pref().model) {
      store.toast("先在引擎按钮里选一个模型");
      return;
    }
    state.sending = true;
    state.sendError = "";
    area.value = "";
    area.style.height = "auto";
    state.files = [];
    paintFiles();
    paintDock();
    const current = stageGuard();
    try {
      const attachments = pendingFiles.length
        ? await Promise.all(
            pendingFiles.map(async (entry) => ({
              name: entry.name,
              mimeType: entry.mimeType,
              sizeBytes: entry.sizeBytes,
              dataBase64: await readFileBase64(entry.file),
            })),
          )
        : [];
      // 「新工作树」 only applies to the sentence that opens a new conversation:
      // once it is open, the folder it works in is settled.
      const view = (await store.rpc(
        "pinkie.engines.say",
        {
          sessionKey: key,
          text,
          mode: state.mode,
          ...(attachments.length ? { attachments } : {}),
          ...(!pref().threadId && state.worktree ? { worktree: true } : {}),
        },
        180000,
      )) as typeof store.view;
      revokeFiles(pendingFiles);
      if (!current()) {
        return;
      }
      store.view = view;
      state.stick = true;
      state.worktree = false;
    } catch (error) {
      if (current()) {
        area.value = area.value ? text + "\n" + area.value : text;
        state.files = [...pendingFiles, ...state.files];
        paintFiles();
        state.sendError =
          CODEX_GATEWAY_RE.test(errorText(error)) && pref().engine === "codex-pinkie"
            ? "Codex · 本机网关没有启动成功，请重试。"
            : "发送失败，请稍后重试。";
      } else {
        revokeFiles(pendingFiles);
      }
    } finally {
      if (q("textarea") === area) {
        state.sending = false;
        paint();
        deps.schedule(400);
      }
    }
  }

  async function stop() {
    const threadId = pref().threadId;
    if (!threadId) {
      return;
    }
    const current = stageGuard();
    try {
      await store.rpc("pinkie.engines.stop", { threadId }, 30000);
      if (!current()) {
        return;
      }
      store.toast("已经叫它停下");
    } catch (error) {
      if (!current()) {
        return;
      }
      store.toast(errorText(error));
    }
    deps.schedule(0);
  }

  async function respond(item: StageItem, params: Record<string, unknown>) {
    const current = stageGuard();
    try {
      const next = await store.rpc(
        "pinkie.engines.respond",
        { threadId: pref().threadId, requestId: item.requestId, ...params },
        30000,
      );
      if (!current()) {
        return;
      }
      if (store.view) {
        store.view.summary = next as StageSummary;
      }
      paint();
    } catch (error) {
      if (!current()) {
        return;
      }
      store.toast(errorText(error));
    }
    deps.schedule(300);
  }

  async function organize(action: "pin" | "archive") {
    const current = stageGuard();
    try {
      await store.rpc("pinkie.engines.organize", { threadId: pref().threadId, action }, 20000);
      if (!current()) {
        return;
      }
      store.toast(action === "pin" ? "已置顶" : "已归档");
    } catch (error) {
      if (!current()) {
        return;
      }
      store.toast(errorText(error));
    }
  }

  async function detachThread() {
    const current = stageGuard();
    try {
      const view = (await store.rpc(
        "pinkie.engines.choose",
        { sessionKey: store.key, newThread: true },
        20000,
      )) as typeof store.view;
      if (!current()) {
        return;
      }
      store.view = view;
    } catch (error) {
      if (!current()) {
        return;
      }
      store.toast(errorText(error));
    }
    state.nodes.clear();
    q(".pk-eng-feed")?.replaceChildren();
    paint();
  }

  function replaceRow(item: StageItem, current: StageSummary | null | undefined) {
    const old = state.nodes.get(item.id);
    const next = rowFor(item, current, rows);
    next.dataset.sig = sigOf(item, state);
    old?.node.replaceWith(next);
    state.nodes.set(item.id, { node: next, sig: next.dataset.sig });
  }

  function paintFeed() {
    const feed = q(".pk-eng-feed");
    if (!feed) {
      return;
    }
    const current = summary();
    const seen = new Set<string>();
    let prev: HTMLElement | null = null;
    let changed = false;
    for (const item of current?.items || []) {
      seen.add(item.id);
      const sig = sigOf(item, state);
      let entry = state.nodes.get(item.id);
      if (!entry || entry.sig !== sig) {
        const node = rowFor(item, current, rows);
        node.dataset.sig = sig;
        entry?.node.replaceWith(node);
        entry = { node, sig };
        state.nodes.set(item.id, entry);
        changed = true;
      }
      const want: ChildNode | null = prev ? prev.nextSibling : feed.firstChild;
      if (entry.node !== want) {
        feed.insertBefore(entry.node, want);
        changed = true;
      }
      prev = entry.node;
    }
    for (const [id, entry] of state.nodes) {
      if (!seen.has(id)) {
        entry.node.remove();
        state.nodes.delete(id);
        changed = true;
      }
    }
    if (state.stick && changed) {
      const scroll = q(".pk-eng-scroll");
      if (scroll) {
        scroll.scrollTop = scroll.scrollHeight;
      }
    }
  }

  // The setup card at the top of the stage: the same engine keeps the same
  // card, so a refresh never wipes a sign-in step in progress.
  function setupFor(engine: string) {
    if (setupNode?.engine !== engine) {
      setupNode = {
        engine,
        node: createSetupCard({ doc, store, repaint: deps.repaint }, engine, {
          onReady: () => paint(),
          onRemoved: () => paint(),
        }),
      };
    }
    return setupNode.node;
  }

  function paintSetup(engine: string) {
    const banner = q(".pk-eng-banner");
    if (!banner) {
      return;
    }
    state.bannerSig = "";
    let card = banner.querySelector<HTMLElement>(":scope > .pk-eng-card--setup[data-engine]");
    if (card?.dataset.engine !== engine) {
      card = h(
        "div",
        "pk-eng-card pk-eng-card--setup",
        `<div class="pk-eng-card__head">${esc(store.nameOf(engine))} 还要设置一下</div>`,
      );
      card.dataset.engine = engine;
    }
    card.append(setupFor(engine));
    banner.replaceChildren(card);
  }

  function paintBanner() {
    const banner = q(".pk-eng-banner");
    if (!banner) {
      return;
    }
    const p = pref();
    const row = store.engineRow(p.engine);
    const catalog = store.catalog;
    const current = summary();
    const bannerSig = JSON.stringify([
      Boolean(store.enabling),
      catalog ? [Boolean(catalog.enabled), Boolean(catalog.running), catalog.source ?? ""] : null,
      p.engine ?? "",
      store.nameOf(p.engine),
      p.model ?? "",
      p.model ? store.modelLabel(p.model) : "",
      Boolean(p.task),
      p.parentKey ?? "",
      Boolean(state.sendError),
      row ? [setUp(row), row.quota?.state ?? "", row.quota?.resetAt ?? ""] : null,
      Boolean(current?.items?.length),
    ]);
    if (bannerSig === state.bannerSig) {
      return;
    }
    state.bannerSig = bannerSig;
    banner.replaceChildren();
    if (store.enabling) {
      banner.append(
        h(
          "div",
          "pk-eng-card pk-eng-card--setup",
          '<div class="pk-eng-card__head">正在准备外部引擎</div>',
        ),
      );
      return;
    }
    if (catalog && !catalog.enabled && !catalog.running) {
      const box = h(
        "div",
        "pk-eng-card pk-eng-card--setup",
        '<div class="pk-eng-card__head">外部引擎未开启</div>',
      );
      const on = h("button", "pk-eng-btn pk-eng-btn--primary", "打开外部引擎");
      on.addEventListener("click", () => void store.enableEngines());
      box.append(on);
      banner.append(box);
      return;
    }
    // Work Metre handed to an engine (pinkie_engine_task): say who sent it,
    // one click back to the Metre session that sent it.
    if (p.task && p.parentKey) {
      const parentKey = p.parentKey;
      const from = h(
        "div",
        "pk-eng-from",
        `<span><i>Part</i> Metre 派给 ${esc(store.nameOf(p.engine))} 的活，做完会自动交回</span>`,
      );
      const back = h("button", "pk-eng-btn", "回到 Metre ›");
      back.addEventListener("click", () => deps.navigateSession(parentKey));
      from.append(back);
      banner.append(from);
    }
    if (
      !state.sendError &&
      row &&
      !setUp(row) &&
      catalog?.source === "live" &&
      !current?.items?.length
    ) {
      paintSetup(String(p.engine));
      state.bannerSig = bannerSig;
      return;
    }
    if (row?.quota?.state === "out") {
      banner.append(
        h(
          "div",
          "pk-eng-card pk-eng-card--warn",
          `<div class="pk-eng-card__head">${esc(store.nameOf(p.engine))} 额度用完了</div>${row.quota.resetAt ? `<p>${esc(when(row.quota.resetAt))} 恢复</p>` : ""}`,
        ),
      );
    }
    if (!p.model) {
      banner.append(
        h(
          "div",
          "pk-eng-card pk-eng-card--setup",
          '<div class="pk-eng-card__head">还没选模型</div>',
        ),
      );
    }
    if (!current?.items?.length && !banner.querySelector(".pk-eng-card")) {
      banner.append(
        h(
          "div",
          "pk-eng-empty",
          `${pixel(REST, "pk-eng-empty__glyph")}<div><div class="pk-eng-empty__title">${esc(store.nameOf(p.engine))}<span>${esc(store.modelLabel(p.model))}</span></div></div>`,
        ),
      );
    }
  }

  function moreMenu(anchor: HTMLElement) {
    menu.close();
    const node = h("div", "pk-eng-menu");
    const body = h("div", "pk-eng-menu__body");
    for (const [label, action] of [
      ["置顶这段对话", "pin"],
      ["归档这段对话", "archive"],
    ] as const) {
      const item = h(
        "button",
        "pk-eng-menu__item",
        `<span class="pk-eng-menu__name">${label}</span>`,
      );
      item.addEventListener("click", () => {
        menu.close();
        void organize(action);
      });
      body.append(item);
    }
    const fresh = h(
      "button",
      "pk-eng-menu__item",
      '<span class="pk-eng-menu__name">换一段新的对话</span>',
    );
    fresh.addEventListener("click", () => {
      menu.close();
      void detachThread();
    });
    body.append(fresh);
    node.append(body);
    menu.place(anchor, node);
  }

  function openContextMenu(anchor: HTMLElement, ctx: StageContext) {
    menu.close();
    const pct = ctx.percent != null ? Math.max(0, Math.min(100, ctx.percent)) : null;
    const node = h("div", "pk-eng-menu");
    node.innerHTML = `<div class="pk-eng-menu__head"><span class="pk-eng-menu__title">Context</span><span class="pk-eng-menu__sub">${pct != null ? `${Math.round(pct)}%` : formatTokens(ctx.usedTokens)}</span></div>`;
    const body = h("div", "pk-eng-menu__body");
    const box = h("div", "pk-eng-ctx-pop");
    const total = ctx.maxTokens
      ? `${formatTokens(ctx.usedTokens)} / ${formatTokens(ctx.maxTokens)}`
      : `${formatTokens(ctx.usedTokens)} tokens`;
    box.innerHTML =
      `<div class="pk-eng-ctx-pop__row"><span>当前上下文</span><b>${esc(total)}</b></div>` +
      (pct != null
        ? `<div class="pk-eng-quota-bar"><span class="pk-eng-quota-bar__fill${pct >= 90 ? " pk-eng-quota-bar__fill--out" : pct >= 80 ? " pk-eng-quota-bar__fill--warn" : ""}" style="width:${pct}%"></span></div>`
        : "");
    const details: Array<[string, number | undefined]> = [
      ["最近输入", ctx.inputTokens],
      ["最近输出", ctx.outputTokens],
      ["思考推理", ctx.reasoningTokens],
      ["缓存命中", ctx.cachedInputTokens],
    ];
    for (const [label, val] of details) {
      if (typeof val === "number" && val > 0) {
        box.append(
          h(
            "div",
            "pk-eng-ctx-pop__detail",
            `<span>${label}</span><span>${esc(formatTokens(val))}</span>`,
          ),
        );
      }
    }
    const freshBtn = h("button", "pk-eng-btn", "换一段新对话（清空上下文）");
    freshBtn.type = "button";
    freshBtn.addEventListener("click", () => {
      menu.close();
      void detachThread();
    });
    box.append(freshBtn);
    body.append(box);
    node.append(body);
    menu.place(anchor, node);
  }

  function paintDock() {
    if (!stage) {
      return;
    }
    const current = summary();
    const status = current?.status || "idle";
    const busy = status === "running" || status === "waiting";
    const topSig = JSON.stringify([state.sendError || "", busy, state.sending, state.mode]);
    if (topSig !== state.dockTopSig) {
      state.dockTopSig = topSig;
      const errorLine = q(".pk-eng-send-error")!;
      errorLine.textContent = state.sendError || "";
      errorLine.hidden = !state.sendError;
      q(".pk-eng-stop")!.hidden = !busy;
      q(".pk-eng-mode")!.hidden = !busy;
      q<HTMLButtonElement>(".pk-eng-send")!.disabled = state.sending;
      q<HTMLTextAreaElement>("textarea")!.placeholder = busy
        ? state.mode === "steer"
          ? "递一句话给它（不打断）"
          : "接着说（等这一步做完再交给它）"
        : "要做什么？可拖入或粘贴文件";
    }
    const left = q(".pk-eng-controls__left")!;
    const right = q(".pk-eng-controls__right")!;
    const p = pref();
    const reasoning = store.reasoningFor(p.engine, p.model);
    const effortVal = reasoning ? store.currentReasoningValue(p.engine, p.model) : "";
    const effortOptLabel = reasoning
      ? (reasoning.options.find((o) => o.id === effortVal)?.label ?? "")
      : "";
    const leftSig = JSON.stringify([
      p.engine ?? "",
      store.nameOf(p.engine),
      p.model ?? "",
      p.model ? store.modelLabel(p.model) : "",
      reasoning?.key ?? "",
      effortVal,
      effortOptLabel,
      p.level || "full-access",
      p.plan === true,
      Boolean(p.threadId),
      state.worktree,
    ]);
    if (leftSig !== state.dockLeftSig) {
      state.dockLeftSig = leftSig;
      // Keep the chooser's actual anchor connected across polls. The menu and
      // its asynchronous catalog/model submenus are fenced to this node and
      // session; replacing it would close the chooser or reject a valid click.
      const existingEngineBtn = left.querySelector<HTMLButtonElement>(
        ":scope > .pk-eng-chip:not(.pk-eng-chip--level):not(.pk-eng-chip--plan):not(.pk-eng-chip--effort)",
      );
      const engineBtn = existingEngineBtn ?? h("button", "pk-eng-chip");
      engineBtn.innerHTML = `<span class="pk-eng-chip__name">${esc(store.nameOf(p.engine))}</span><span class="pk-eng-chip__model">${esc(p.model ? store.modelLabel(p.model) : "选模型")}</span><svg class="pk-eng-chip__caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.2 3.8L5 6.5l2.8-2.7"/></svg>`;
      if (!existingEngineBtn) {
        engineBtn.addEventListener("click", () =>
          menu.isOpen() ? menu.close() : void menu.open(engineBtn),
        );
      }
      const effortBtn = reasoning
        ? (() => {
            const btn = h(
              "button",
              "pk-eng-chip pk-eng-chip--effort",
              `<span class="pk-eng-chip__name">思考 · ${esc(reasoningLabel(effortVal, effortOptLabel || undefined))}</span><svg class="pk-eng-chip__caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.2 3.8L5 6.5l2.8-2.7"/></svg>`,
            );
            btn.dataset.pinkieTooltip = "思考等级：调节模型推理深度";
            btn.addEventListener("click", () =>
              menu.isOpen() ? menu.close() : menu.openReasoning(btn),
            );
            return btn;
          })()
        : null;
      const levelBtn = h(
        "button",
        "pk-eng-chip pk-eng-chip--level",
        `<span class="pk-eng-chip__name">${esc(LEVEL_SHORT[p.level || "full-access"])}</span>`,
      );
      levelBtn.dataset.pinkieTooltip = "放手程度：引擎动手之前要不要先问你";
      levelBtn.addEventListener("click", () =>
        menu.isOpen() ? menu.close() : menu.openLevels(levelBtn),
      );
      const planBtn = h(
        "button",
        "pk-eng-chip pk-eng-chip--plan",
        '<span class="pk-eng-chip__name">先出方案</span>',
      );
      planBtn.setAttribute("aria-pressed", String(p.plan === true));
      planBtn.dataset.pinkieTooltip = "打开后它先写方案给你看，你点「照这个方案做」才动手";
      planBtn.addEventListener("click", () => void store.choose({ plan: pref().plan !== true }));
      // PLAN 3.5 「每个会话独立工作树」: before a conversation is open it can be
      // started in a fresh git worktree, leaving the current folder alone.
      const treeBtn = p.threadId
        ? null
        : h(
            "button",
            "pk-eng-chip pk-eng-chip--plan pk-eng-chip--tree",
            '<span class="pk-eng-chip__name">新工作树</span>',
          );
      if (treeBtn) {
        treeBtn.addEventListener("click", () => {
          state.worktree = !state.worktree;
          paintDock();
        });
        treeBtn.setAttribute("aria-pressed", String(state.worktree));
        treeBtn.dataset.pinkieTooltip =
          "打开后这段新对话在一个新的 git 工作树里做，不动当前文件夹里的文件";
      }
      // Refresh the remaining controls without disconnecting the engine anchor.
      // Keep focus on the chip that had it (Esc hands it back to the engine chip).
      const keepFocus = [...left.children].indexOf(doc.activeElement as Element);
      for (const child of left.querySelectorAll(":scope > *")) {
        if (child !== engineBtn) {
          child.remove();
        }
      }
      if (engineBtn.parentElement !== left) {
        left.append(engineBtn);
      }
      left.append(...(effortBtn ? [effortBtn] : []), levelBtn, planBtn, ...(treeBtn ? [treeBtn] : []));
      if (keepFocus >= 0) {
        (
          left.children[Math.min(keepFocus, left.childElementCount - 1)] as HTMLElement | undefined
        )?.focus?.({ preventScroll: true });
      }
    }
    const changes = current?.changes || [];
    const add = changes.reduce((n, c) => n + c.additions, 0);
    const del = changes.reduce((n, c) => n + c.deletions, 0);
    const counted = changes.some((c) => c.counted !== false);
    const ctx = current?.context;
    const modeAttr = root.getAttribute("data-laolao-mode") || "";
    const rightSig = JSON.stringify([
      Boolean(current),
      modeAttr,
      status,
      changes.length,
      add,
      del,
      counted,
      state.diffOpen,
      ctx
        ? [
            ctx.usedTokens,
            ctx.maxTokens ?? null,
            ctx.percent ?? null,
            ctx.inputTokens ?? null,
            ctx.outputTokens ?? null,
            ctx.reasoningTokens ?? null,
            ctx.cachedInputTokens ?? null,
          ]
        : null,
    ]);
    if (rightSig !== state.dockRightSig) {
      state.dockRightSig = rightSig;
      const parts: HTMLElement[] = [];
      if (current) {
        const word = STATUS_WORD[status] ?? status;
        if (word) {
          parts.push(h("span", `pk-eng-state pk-eng-state--${status}`, `<i></i>${esc(word)}`));
        }
        // Some engines (Antigravity) report no line counts: then only the file
        // count, never +0 −0.
        const changesBtn = h(
          "button",
          "pk-eng-chip pk-eng-chip--changes",
          changes.length
            ? `<span class="pk-eng-chip__name">${changes.length} 个文件</span>${counted ? `<span class="pk-eng-add">+${add}</span><span class="pk-eng-del">−${del}</span>` : ""}`
            : '<span class="pk-eng-chip__name">改动</span>',
        );
        changesBtn.setAttribute("aria-pressed", String(state.diffOpen));
        changesBtn.addEventListener("click", () => {
          state.diffOpen = !state.diffOpen;
          paint();
          if (state.diffOpen) {
            void drawer.load(true);
          }
        });
        const more = h(
          "button",
          "pk-eng-chip pk-eng-chip--more",
          '<span class="pk-eng-chip__name">···</span>',
        );
        more.setAttribute("aria-label", "更多");
        more.addEventListener("click", () => moreMenu(more));
        if (ctx) {
          const pct = ctx.percent != null ? Math.max(0, Math.min(100, ctx.percent)) : null;
          const dashOffset = pct != null ? (40.84 * (1 - pct / 100)).toFixed(2) : "28";
          const tone = pct != null && pct >= 90 ? " pk-eng-chip--ctx-high" : pct != null && pct >= 80 ? " pk-eng-chip--ctx-warn" : "";
          const label = pct != null ? `${Math.round(pct)}%` : formatTokens(ctx.usedTokens);
          const ctxBtn = h(
            "button",
            `pk-eng-chip pk-eng-chip--ctx${tone}`,
            `<svg class="pk-eng-ctx__ring" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="6.5" class="pk-eng-ctx__track"/><circle cx="8" cy="8" r="6.5" class="pk-eng-ctx__fill" style="stroke-dashoffset:${dashOffset}"/></svg><span class="pk-eng-chip__name">${esc(label)}</span>`,
          );
          ctxBtn.dataset.pinkieTooltip = ctx.maxTokens
            ? `上下文：${formatTokens(ctx.usedTokens)} / ${formatTokens(ctx.maxTokens)}`
            : `上下文：${formatTokens(ctx.usedTokens)} tokens`;
          ctxBtn.addEventListener("click", () => openContextMenu(ctxBtn, ctx));
          parts.push(ctxBtn);
        }
        const returnBtn = h(
          "button",
          "pk-eng-chip pk-eng-chip--return",
          '<span class="pk-eng-chip__name">回 Metre</span>',
        );
        returnBtn.type = "button";
        returnBtn.dataset.pinkieTooltip = "切回 Metre 原模型，并把这段对话带入继续";
        returnBtn.addEventListener("click", () => void store.choose({ engine: "metre" }));
        parts.push(returnBtn, changesBtn, more);
      }
      right.replaceChildren(...parts);
    }
  }

  function paint() {
    const show = deps.isMetre() && Boolean(store.sessionKey()) && external();
    if (!show) {
      if (stage) {
        unmount();
      }
      return;
    }
    if (!mount()) {
      return;
    }
    ownsRoot = true;
    root.setAttribute("data-pk-engine", "on");
    // Top-bar title (user walkthrough 11-30: it kept saying 「新会话」): the
    // engine thread has its own real title; the sidebar row is the outer Metre
    // session, which may never have been named.
    const title = summary()?.thread?.title;
    if (title && title !== "Metre") {
      root.dataset.pkEngineTitle = title;
    } else {
      delete root.dataset.pkEngineTitle;
    }
    paintBanner();
    paintFeed();
    cle.paint(q(".pk-eng-live"), summary());
    paintDock();
    if (stage) {
      drawer.paint({ stage, open: state.diffOpen, changes: summary()?.changes ?? [], shortPath });
    }
  }

  return {
    external,
    cadence() {
      if (!external()) {
        return 5000;
      }
      const status = summary()?.status;
      return status === "running" ? 1000 : status === "waiting" ? 2000 : 4000;
    },
    reset() {
      state.sendError = "";
      state.worktree = false;
      state.open.clear();
      state.diffOpen = false;
      drawer.reset();
      unmount();
    },
    paint,
    afterRefresh() {
      if (state.diffOpen && stage) {
        void drawer.load(false);
      }
    },
    unmount,
    get element() {
      return stage;
    },
  };
}
