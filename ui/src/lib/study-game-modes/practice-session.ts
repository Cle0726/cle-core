/**
 * K6 game-practice-session: Study Desk practice module resume strip, per-module
 * picker, debounced draft/audio-position persistence, Task 4 term-match dual
 * slot helper, read-only answered history drawer, and original audio bar.
 *
 * Ported 1:1 from super-pinkie `ui/injections/laolao-game-practice-session.js`.
 * Local copies store only unsynced user drafts (never question banks, keys, or
 * audio URLs) and never cross set boundaries.
 */

const DRAFT_STORAGE_PREFIX = "pinkie-practice-pending:";
const LEGACY_DRAFT_PREFIX = "pkp-draft:";
const SVG_NS = "http://www.w3.org/2000/svg";

export interface PracticeGameBridge {
  call: (method: string, params: Record<string, unknown>, timeout?: number) => Promise<unknown>;
  toast: (message: string) => void;
}

export interface StudyDeskBridge {
  go: (route: string) => void;
}

export interface TermExampleLike {
  letter: string;
  text: string;
}

export interface GameExamBridge {
  parseTermExamples?: (raw: string) => TermExampleLike[];
}

export interface PracticeOpenSummary {
  setId: string;
  bucket?: string;
  title?: string;
  mode?: string;
  module?: string;
  kind?: string;
  point?: string;
  done: number;
  total: number;
  draftCount: number;
  audioTime: number;
}

export interface PracticeModuleEntry {
  id: string;
  name: string;
  note?: string;
  total: number;
  done: number;
  open?: PracticeOpenSummary | null;
}

export interface PracticeOverviewLike {
  inProgress?: PracticeOpenSummary[];
  modules?: PracticeModuleEntry[];
}

export interface PracticeHomeArgs {
  body: HTMLElement;
  go: (trigger: HTMLButtonElement, params: Record<string, unknown>) => void;
  ov: PracticeOverviewLike;
  g: PracticeGameBridge;
}

export interface PracticeRuntimeLike {
  pause?: () => void;
  keydown?: (event: KeyboardEvent) => unknown;
  unmount?: () => void;
}

export interface PracticeLocalLike {
  practiceSet?: unknown;
  practiceParams?: Record<string, unknown>;
}

export interface PracticeItemLike {
  itemId: string;
  qkind?: string;
  material?: string;
  no?: string | number;
  prompt?: string;
  options?: Record<string, string> | string[];
}

export interface PracticeAnswerRecord {
  given?: string;
  key?: string;
  why?: string;
}

export interface PracticeSessionData {
  setId: string;
  updatedAt?: number;
  cursor?: number;
  audioTime?: number;
  drafts?: Record<string, string | number>;
  crossed?: Record<string, string[]>;
  answered?: Record<string, PracticeAnswerRecord>;
  materials?: Record<string, string>;
  items: PracticeItemLike[];
}

export interface PracticeSessionState {
  drafts: Record<string, string | number>;
  crossed: Record<string, string[]>;
  write: (item: PracticeItemLike, value: string | number | null | undefined) => void;
  bind: (
    input: HTMLInputElement | HTMLTextAreaElement,
    item: PracticeItemLike,
    fire: Element,
  ) => void;
  answeredItem: (item: PracticeItemLike, result: PracticeAnswerRecord) => void;
  position: (index: number) => void;
  audioBar: (audio: HTMLAudioElement) => HTMLDivElement;
  flush: () => Promise<void> | undefined;
  stop: (finished?: boolean) => void;
  changed: () => void;
  hasDraft: () => boolean;
}

export interface PracticeTermsArgs {
  it: PracticeItemLike;
  data: PracticeSessionData;
  list: Element;
  qCol: Element;
  state: PracticeSessionState;
  answered: Record<string, PracticeAnswerRecord>;
  fire: Element;
  clear: () => void;
}

export interface PracticeSessionApi {
  home: (args: PracticeHomeArgs) => void;
  session: (
    data: PracticeSessionData,
    answered: Record<string, PracticeAnswerRecord>,
  ) => PracticeSessionState;
  resume: (
    host: HTMLElement,
    local: PracticeLocalLike,
    mount: () => PracticeRuntimeLike,
    leave: () => void,
  ) => PracticeRuntimeLike;
  terms: (args: PracticeTermsArgs) => void;
  history: (
    qCol: Element,
    items: PracticeItemLike[],
    answered: Record<string, PracticeAnswerRecord>,
    index: number,
  ) => void;
}

export interface PracticeSessionOptions {
  doc?: Document;
  win?: Window;
  localStorage?: () => Storage | null;
  sessionStorage?: () => Pick<Storage, "getItem" | "removeItem"> | null;
  now?: () => number;
  getGame?: () => PracticeGameBridge | null | undefined;
  getDesk?: () => StudyDeskBridge | null | undefined;
  getExam?: () => GameExamBridge | null | undefined;
}

function fmtSeconds(sec: unknown): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function openBadgeText(op: PracticeOpenSummary | null | undefined): string {
  if (!op) {
    return "";
  }
  if (op.done > 0 && op.draftCount > 0) {
    return `继续 ${op.done}/${op.total} · 草稿 ${op.draftCount}`;
  }
  if (op.done > 0) {
    return `继续 ${op.done}/${op.total}`;
  }
  if (op.draftCount > 0) {
    return `草稿 ${op.draftCount}/${op.total}`;
  }
  if (op.audioTime > 5) {
    return `已听 ${fmtSeconds(op.audioTime)}`;
  }
  return "继续";
}

function openParamsOf(op: PracticeOpenSummary): Record<string, unknown> {
  if (op.mode === "module") {
    return { mode: "module", module: op.module };
  }
  if (op.mode === "listening") {
    return { mode: "listening" };
  }
  if (op.mode === "kind") {
    return { mode: "kind", kind: op.kind, count: op.total || 10 };
  }
  if (op.mode === "point") {
    return { mode: "point", point: op.point, count: op.total || 10 };
  }
  if (op.mode === "wrong") {
    return { mode: "wrong", count: op.total || 10 };
  }
  return { mode: "random", count: op.total || 10 };
}

function draftKey(id: string): string {
  return DRAFT_STORAGE_PREFIX + id;
}

function formatMmSs(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function createAudioIcon(doc: Document, paused: boolean): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", paused ? "M7 5v14l12-7z" : "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z");
  path.setAttribute("fill", "currentColor");
  svg.append(path);
  return svg;
}

export function createPracticeSession(options: PracticeSessionOptions = {}): PracticeSessionApi {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const getNow = options.now ?? (() => Date.now());
  const getLocalStorage =
    options.localStorage ??
    (() => {
      try {
        return win.localStorage ?? null;
      } catch {
        return null;
      }
    });
  const getSessionStorage =
    options.sessionStorage ??
    (() => {
      try {
        return win.sessionStorage ?? null;
      } catch {
        return null;
      }
    });
  const getGame =
    options.getGame ??
    (() => Reflect.get(win, "__pinkieGame") as PracticeGameBridge | null | undefined);
  const getDesk =
    options.getDesk ??
    (() => Reflect.get(win, "__pinkieStudyDesk") as StudyDeskBridge | null | undefined);
  const getExam =
    options.getExam ??
    (() => Reflect.get(win, "__pinkieGameExam") as GameExamBridge | null | undefined);

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const btn = (cls?: string, text?: string): HTMLButtonElement => {
    const button = el("button", cls, text);
    button.type = "button";
    return button;
  };

  function forget(id: string, expected?: string): void {
    try {
      const store = getLocalStorage();
      if (!store) {
        return;
      }
      const key = draftKey(id);
      if (expected === undefined || store.getItem(key) === expected) {
        store.removeItem(key);
      }
    } catch {
      // Online practice still works when storage is unavailable.
    }
  }

  function home({ body, go, ov, g }: PracticeHomeArgs): void {
    const inProgress = Array.isArray(ov.inProgress) ? ov.inProgress : [];
    if (inProgress.length > 0) {
      const strip = el("section", "pkp-resume");
      const rh = el("header", "pkg-sec");
      rh.append(
        el("small", "pkg-kicker", "IN PROGRESS"),
        el("h3", "", "继续上次练习"),
        el("span", "pkg-sec__meta", `${inProgress.length} 个模块有未完成进度，互不覆盖`),
      );
      const row = el("div", "pkp-resume__list");
      for (const op of inProgress) {
        const item = el("div", "pkp-rcard");
        if (op.bucket !== undefined) {
          item.dataset.bucket = op.bucket;
        }
        const mainBtn = btn("pkp-rcard__main");
        mainBtn.append(
          el("b", "", op.title || "刷题"),
          el("span", "pkp-open-pill pkg-num", openBadgeText(op)),
        );
        mainBtn.addEventListener("click", () =>
          go(mainBtn, { setId: op.setId, ...openParamsOf(op) }),
        );
        const acts = el("div", "pkp-rcard__act");
        const restartBtn = btn("pkb-link pkp-rcard__reset", "重开");
        restartBtn.title = "放弃这组进度，重新抽一组";
        restartBtn.addEventListener("click", () =>
          go(restartBtn, { ...openParamsOf(op), fresh: true }),
        );
        const dropBtn = btn("pkp-rcard__drop", "×");
        dropBtn.setAttribute("aria-label", `放弃「${op.title ?? ""}」的进度`);
        dropBtn.title = "清除这组进度";
        dropBtn.addEventListener("click", async () => {
          dropBtn.disabled = true;
          try {
            await g.call("practice.abandon", { setId: op.setId }, 15000);
            forget(op.setId);
            getDesk()?.go("gamepractice");
          } catch (error) {
            dropBtn.disabled = false;
            g.toast((error instanceof Error && error.message) || "清除失败");
          }
        });
        acts.append(restartBtn, dropBtn);
        item.append(mainBtn, acts);
        row.append(item);
      }
      strip.append(rh, row);
      body.append(strip);
    }

    if (!ov.modules?.length) {
      return;
    }
    const mods = el("section", "pkp-modules");
    const mh = el("header", "pkg-sec");
    mh.append(
      el("small", "pkg-kicker", "BY MODULE"),
      el("h3", "", "按试卷模块"),
      el("span", "pkg-sec__meta", "各模块独立保存进度 · 2025–2020 跨年优先混刷"),
    );
    const modRow = el("div", "pkp-modules__row");
    for (const mod of ov.modules) {
      const b = btn("pkp-kind pkp-mod");
      b.dataset.module = mod.id;
      if (mod.open) {
        b.dataset.open = "1";
      }
      const txt = el("span", "pkp-kind__t");
      txt.append(el("b", "", mod.name), el("small", "", mod.note || ""));
      if (mod.open) {
        txt.append(el("span", "pkp-open-pill pkg-num", openBadgeText(mod.open)));
      }
      b.append(
        txt,
        el("span", "pkp-kind__n pkg-num", mod.total ? `${mod.done}/${mod.total}` : "—"),
      );
      if (!mod.total) {
        b.disabled = true;
      } else {
        b.addEventListener("click", () => go(b, { mode: "module", module: mod.id }));
      }
      modRow.append(b);
    }
    mods.append(mh, modRow);
    body.append(mods);
  }

  function resume(
    host: HTMLElement,
    local: PracticeLocalLike,
    mount: () => PracticeRuntimeLike,
    leave: () => void,
  ): PracticeRuntimeLike {
    let dead = false;
    let runtime: PracticeRuntimeLike | undefined;
    const loading = el("p", "pkg-empty", "在找上次做到的地方…");
    host.replaceChildren(loading);
    const back = (): void => {
      if (dead || !host.isConnected) {
        return;
      }
      const retry = btn("pkg-btn", "回题库");
      retry.addEventListener("click", leave);
      host.replaceChildren(el("p", "pkg-empty", "没有找到未完成的练习。"), retry);
    };
    const game = getGame();
    if (game) {
      game
        .call("practice.current", {}, 15000)
        .then((rawSet) => {
          if (dead || !host.isConnected) {
            return;
          }
          const set = rawSet as {
            items?: unknown[];
            finished?: boolean;
            mode?: unknown;
            kind?: unknown;
            point?: unknown;
            module?: unknown;
          } | null;
          if (!set?.items?.length || set.finished) {
            back();
            return;
          }
          local.practiceSet = set;
          local.practiceParams = {
            mode: set.mode,
            kind: set.kind,
            point: set.point,
            module: set.module,
          };
          loading.remove();
          runtime = mount();
        })
        .catch(back);
    } else {
      back();
    }
    return {
      pause() {
        runtime?.pause?.();
      },
      keydown(event) {
        return runtime?.keydown?.(event);
      },
      unmount() {
        dead = true;
        runtime?.unmount?.();
      },
    };
  }

  function recordBar(audio: HTMLAudioElement): HTMLDivElement {
    const bar = el("div", "pke-record pkp-record");
    const playBtn = btn("pke-play");
    const meta = el("div", "pke-record__meta");
    meta.append(el("small", "pkg-kicker", "ORIGINAL AUDIO"), el("b", "", "原录音"));
    const track = el("div", "pke-record__track");
    track.tabIndex = 0;
    track.setAttribute("role", "slider");
    track.setAttribute("aria-label", "录音进度");
    const fill = el("i", "pke-record__fill");
    track.append(el("i", "pke-record__rail"), fill);
    const time = el("span", "pke-record__time pkg-num", "00:00 / --:--");
    const paintIcon = (): void => {
      playBtn.replaceChildren(createAudioIcon(doc, audio.paused));
      playBtn.setAttribute("aria-label", audio.paused ? "播放原录音" : "暂停");
    };
    const paint = (): void => {
      const duration = audio.duration;
      const ratio = Number.isFinite(duration) && duration > 0 ? audio.currentTime / duration : 0;
      fill.style.transform = `scaleX(${ratio})`;
      time.textContent = `${formatMmSs(audio.currentTime * 1000)} / ${
        Number.isFinite(duration) ? formatMmSs(duration * 1000) : "--:--"
      }`;
      bar.dataset.on = audio.paused ? "" : "1";
      paintIcon();
    };
    playBtn.addEventListener("click", () => {
      if (audio.paused) {
        audio.play().catch(() => {
          time.textContent = "录音放不了，请检查声音输出";
        });
      } else {
        audio.pause();
      }
    });
    const seek = (clientX: number): void => {
      const rect = track.getBoundingClientRect();
      if (Number.isFinite(audio.duration) && rect.width > 0) {
        audio.currentTime =
          Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * audio.duration;
      }
    };
    track.addEventListener("pointerdown", (event) => {
      seek(event.clientX);
      track.setPointerCapture?.(event.pointerId);
    });
    track.addEventListener("pointermove", (event) => {
      if (event.buttons) {
        seek(event.clientX);
      }
    });
    track.addEventListener("keydown", (event) => {
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        audio.currentTime = Math.max(0, audio.currentTime + (event.key === "ArrowRight" ? 5 : -5));
      }
    });
    for (const ev of ["timeupdate", "play", "pause", "loadedmetadata", "ended"] as const) {
      audio.addEventListener(ev, () => {
        if (bar.isConnected) {
          paint();
        }
      });
    }
    audio.addEventListener("error", () => {
      if (bar.isConnected) {
        time.textContent = "录音没加载上（重开这一组会重新取）";
        bar.dataset.err = "1";
      }
    });
    paintIcon();
    bar.append(playBtn, meta, track, time);
    return bar;
  }

  function session(
    data: PracticeSessionData,
    answered: Record<string, PracticeAnswerRecord>,
  ): PracticeSessionState {
    const { setId } = data;
    type LocalCopy = {
      at?: number;
      cursor?: number;
      audioTime?: number;
      drafts?: Record<string, string | number>;
      crossed?: Record<string, string[]>;
    };
    let localCopy: LocalCopy | null = null;
    try {
      localCopy = JSON.parse(
        getLocalStorage()?.getItem(draftKey(setId)) || "null",
      ) as LocalCopy | null;
    } catch {
      // Optional local cache.
    }
    const useLocal = Boolean(localCopy && (localCopy.at || 0) > (data.updatedAt || 0));
    const source = useLocal && localCopy ? localCopy : data;
    const drafts: Record<string, string | number> = { ...source.drafts };
    const crossed: Record<string, string[]> = { ...source.crossed };
    let cursor = source.cursor || 0;
    let audioTime = source.audioTime || 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let saving: Promise<void> | undefined;
    let closed = false;
    let dirty = useLocal;
    let savedVersion = 0;

    for (const id of Object.keys(answered)) {
      delete drafts[id];
    }

    const snapshot = () => ({
      setId,
      cursor,
      audioTime,
      drafts: { ...drafts },
      crossed: { ...crossed },
      replace: true,
    });

    function persist(): string {
      const copy = snapshot();
      Object.assign(data, copy);
      const pending = JSON.stringify({ ...copy, at: getNow() });
      try {
        getLocalStorage()?.setItem(draftKey(setId), pending);
      } catch {
        // Optional local cache.
      }
      return pending;
    }

    function flush(): Promise<void> | undefined {
      clearTimeout(timer);
      if (closed || !dirty) {
        return saving;
      }
      const pending = persist();
      const copy = snapshot();
      const version = ++savedVersion;
      dirty = false;
      saving = Promise.resolve(saving).then(async () => {
        if (closed) {
          return;
        }
        try {
          const game = getGame();
          if (!game) {
            throw new Error("进度没有保存");
          }
          const result = (await game.call("practice.saveDraft", copy, 15000)) as {
            ok?: boolean;
          } | null;
          if (!result?.ok) {
            throw new Error("进度没有保存");
          }
          if (!dirty && version === savedVersion) {
            forget(setId, pending);
          }
        } catch {
          if (version === savedVersion && !closed) {
            dirty = true;
          }
        }
      });
      return saving;
    }

    function changed(): void {
      if (closed) {
        return;
      }
      dirty = true;
      persist();
      clearTimeout(timer);
      timer = setTimeout(() => {
        void flush();
      }, 450);
    }

    function write(it: PracticeItemLike, value: string | number | null | undefined): void {
      if (answered[it.itemId]) {
        return;
      }
      if (value === "" || value === null || value === undefined) {
        delete drafts[it.itemId];
      } else {
        drafts[it.itemId] = value;
      }
      changed();
    }

    function bind(
      input: HTMLInputElement | HTMLTextAreaElement,
      it: PracticeItemLike,
      fire: Element,
    ): void {
      const oldKey = `${LEGACY_DRAFT_PREFIX}${setId}:${it.itemId}`;
      let legacy: string | null | undefined;
      try {
        legacy = getSessionStorage()?.getItem(oldKey);
      } catch {
        // Optional legacy session cache.
      }
      input.value = String(drafts[it.itemId] ?? legacy ?? "");
      if (input.value.trim()) {
        fire.setAttribute("aria-disabled", "false");
      }
      input.addEventListener("input", () => {
        try {
          getSessionStorage()?.removeItem(oldKey);
        } catch {
          // Optional legacy session cache.
        }
        write(it, input.value);
      });
    }

    function answeredItem(it: PracticeItemLike, result: PracticeAnswerRecord): void {
      answered[it.itemId] = result;
      data.answered = answered;
      delete drafts[it.itemId];
      try {
        getSessionStorage()?.removeItem(`${LEGACY_DRAFT_PREFIX}${setId}:${it.itemId}`);
      } catch {
        // Optional legacy session cache.
      }
      changed();
    }

    function position(index: number): void {
      cursor = index;
    }

    function audioBar(audio: HTMLAudioElement): HTMLDivElement {
      audio.addEventListener(
        "loadedmetadata",
        () => {
          if (audioTime > 0 && audioTime < audio.duration) {
            audio.currentTime = audioTime;
          }
        },
        { once: true },
      );
      let lastSync = getNow();
      const update = (): void => {
        if (!closed && Number.isFinite(audio.currentTime)) {
          audioTime = audio.currentTime;
          changed();
          if (audio.paused || getNow() - lastSync > 5000) {
            lastSync = getNow();
            void flush();
          }
        }
      };
      audio.addEventListener("timeupdate", update);
      audio.addEventListener("pause", update);
      return recordBar(audio);
    }

    const onHide = (): void => {
      if (doc.hidden) {
        void flush();
      }
    };
    const onPageHide = (): void => {
      void flush();
    };

    function stop(finished = false): void {
      if (closed) {
        return;
      }
      if (finished) {
        closed = true;
        clearTimeout(timer);
        forget(setId);
      } else {
        void flush();
      }
      doc.removeEventListener("visibilitychange", onHide);
      win.removeEventListener("pagehide", onPageHide);
    }

    doc.addEventListener("visibilitychange", onHide);
    win.addEventListener("pagehide", onPageHide);

    const hasDraft = (): boolean =>
      Object.keys(drafts).length > 0 ||
      audioTime > 5 ||
      Object.values(crossed).some((entry) => entry.length > 0);

    return {
      drafts,
      crossed,
      write,
      bind,
      answeredItem,
      position,
      audioBar,
      flush,
      stop,
      changed,
      hasDraft,
    };
  }

  function terms({ it, data, list, qCol, state, answered, fire, clear }: PracticeTermsArgs): void {
    const raw = (it.material ? data.materials?.[it.material] : "") || "";
    const examples = getExam()?.parseTermExamples?.(raw) || [];
    const items = data.items.filter(
      (entry) => entry.qkind === "term-match" && entry.material === it.material,
    );
    const key = it.material || it.itemId;
    const sheet = el("section", "pkq-terms");
    const bank = [...list.querySelectorAll<HTMLElement>(".pkq-opt")];
    const crossed = new Set<string>(state.crossed[key] || []);
    const slots = new Map<HTMLButtonElement, PracticeItemLike>();
    let active = it;

    const paint = (): void => {
      for (const [slot, value] of slots) {
        const result = answered[value.itemId];
        slot.textContent = `（${result?.given ?? state.drafts[value.itemId] ?? "  "}）${value.prompt}`;
        slot.setAttribute("aria-pressed", String(active === value));
        slot.disabled = Boolean(result);
      }
      for (const optionBtn of bank) {
        const letter = optionBtn.dataset.key;
        optionBtn.classList.toggle("is-crossed", letter !== undefined && crossed.has(letter));
        optionBtn.classList.toggle("is-on", letter === state.drafts[active.itemId]);
        optionBtn.setAttribute("aria-pressed", String(optionBtn.classList.contains("is-on")));
      }
    };

    const selectSlot = (value: PracticeItemLike): void => {
      active = value;
      fire.setAttribute("aria-disabled", String(value !== it || !state.drafts[it.itemId]));
      paint();
    };

    if (examples.length > 0) {
      const row = el("div", "pkq-term-examples", "Examples: ");
      for (const example of examples) {
        const exampleBtn = btn("pkb-link", `（${example.letter}）${example.text}`);
        exampleBtn.addEventListener("click", () =>
          bank.find((node) => node.dataset.key === example.letter)?.focus(),
        );
        row.append(exampleBtn);
      }
      sheet.append(row);
    }

    let line: HTMLDivElement | undefined;
    let lastNo: string | number | undefined;
    for (const value of items) {
      if (!line || !value.no || value.no !== lastNo || line.children.length >= 3) {
        line = el("div", "pkq-term-row");
        line.append(el("b", "", String(value.no ?? "")));
        sheet.append(line);
      }
      lastNo = value.no;
      const slot = btn("pkb-link", value.prompt);
      slots.set(slot, value);
      slot.addEventListener("click", () => selectSlot(value));
      line.append(slot);
    }

    const reset = btn("pkb-link", "清空本大题草稿");
    reset.addEventListener("click", () => {
      for (const value of items) {
        if (!answered[value.itemId]) {
          state.write(value, "");
        }
      }
      crossed.clear();
      delete state.crossed[key];
      state.changed();
      clear();
      selectSlot(it);
    });

    const mark = btn("pkb-link", "划去候选");
    mark.setAttribute("aria-pressed", "false");
    mark.addEventListener("click", () =>
      mark.setAttribute("aria-pressed", String(mark.getAttribute("aria-pressed") !== "true")),
    );
    sheet.append(mark, reset);
    qCol.insertBefore(sheet, list);

    for (const optionBtn of bank) {
      optionBtn.addEventListener(
        "click",
        (event) => {
          if (mark.getAttribute("aria-pressed") === "true") {
            event.stopImmediatePropagation();
            const letter = optionBtn.dataset.key;
            if (letter !== undefined) {
              if (crossed.has(letter)) {
                crossed.delete(letter);
              } else {
                crossed.add(letter);
              }
              state.crossed[key] = [...crossed];
              state.changed();
              paint();
            }
          } else if (active !== it) {
            event.stopImmediatePropagation();
            state.write(active, optionBtn.dataset.key);
            paint();
          } else {
            queueMicrotask(paint);
          }
        },
        true,
      );
    }

    const arrowStep: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -2,
      ArrowDown: 2,
    };
    sheet.addEventListener("keydown", (event) => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) {
        return;
      }
      const step = arrowStep[event.key];
      if (!step) {
        return;
      }
      const open = items.filter((entry) => !answered[entry.itemId]);
      if (open.length === 0) {
        return;
      }
      event.preventDefault();
      const next = open[(open.indexOf(active) + step + 2 * open.length) % open.length];
      if (next) {
        selectSlot(next);
        [...slots].find(([, item]) => item === active)?.[0].focus();
      }
    });

    fire.setAttribute("aria-label", "检查当前配对");
    paint();
  }

  function history(
    qCol: Element,
    items: PracticeItemLike[],
    answered: Record<string, PracticeAnswerRecord>,
    index: number,
  ): void {
    const previous = items.slice(0, index).filter((entry) => Boolean(answered[entry.itemId]));
    if (previous.length === 0) {
      return;
    }
    const details = el("details", "pkq-previous");
    details.append(el("summary", "", "回看前面的题"));
    for (const entry of previous.toReversed()) {
      const record = answered[entry.itemId];
      const line = el("article");
      const given = record.given;
      const givenLabel =
        (given !== undefined && entry.options && given in entry.options
          ? Array.isArray(entry.options)
            ? entry.options[Number(given)]
            : entry.options[given]
          : given) ?? "—";
      line.append(
        el("b", "", entry.prompt),
        el("p", "", `你的作答：${givenLabel}`),
        el("p", "", `标准答案：${record.key || "—"}`),
        el("p", "", record.why || ""),
      );
      details.append(line);
    }
    qCol.append(details);
  }

  return { home, session, resume, terms, history };
}
