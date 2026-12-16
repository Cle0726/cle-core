/**
 * Metre ship 面板：在 metre 模式的 engine drawer 里显示 git 提交 / 开 PR 的操作条。
 * 由历史全局脚本迁移为显式依赖注入的工厂函数，详见本文件底部的 createMetreShip。
 * 不在 import 时访问任何全局对象。
 * createMetreShip。不在 import 时访问任何全局对象。
 */

export interface ShipFile {
  status: string;
  file: string;
}

export interface ShipStatus {
  ready: boolean;
  why?: string;
  branch?: string;
  files?: ShipFile[];
  canCommit?: boolean;
  commitWhy?: string;
  commitToken?: string;
  canPr?: boolean;
  prWhy?: string;
  prToken?: string;
}

export interface ShipCommitResult {
  head?: string;
  files?: number;
}

export interface ShipOpenPrResult {
  draft?: boolean;
  url?: string;
}

export type ShipAsk = "" | "commit" | "pr";

export interface ShipState {
  bar: HTMLElement;
  key: string;
  sig: string | null;
  open: boolean;
  data: ShipStatus | null;
  error: string;
  busy: string;
  loading: boolean;
  ask: ShipAsk;
  message: string;
  title: string;
  body: string;
  draft: boolean;
  result: string;
  link: string;
}

export interface ObserveOptions {
  childList?: boolean;
  subtree?: boolean;
}

export interface ObserveHandle {
  disconnect(): void;
}

export interface MetreShipDeps {
  doc: Document;
  win: Window;
  now: () => number;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  requestAnimationFrame: typeof requestAnimationFrame;
  cancelAnimationFrame: typeof cancelAnimationFrame;
  gwRequest?: (method: string, params: unknown, timeout?: number) => Promise<unknown>;
  observe: (target: Node, options: ObserveOptions, callback: () => void) => ObserveHandle;
}

export interface MetreShip {
  start(): void;
  dispose(): void;
  decorate(drawer: HTMLElement | null | undefined): void;
  stateOf(drawer: HTMLElement): ShipState | null;
}

const LOOKING = "正在看 git…";

function isMetre(doc: Document): boolean {
  return doc.documentElement.getAttribute("data-laolao-mode") === "metre";
}

function sessionKey(win: Window): string {
  try {
    const key = new URL(win.location.href).searchParams.get("session") || "";
    return key.startsWith("agent:metre:") ? key : "";
  } catch {
    return "";
  }
}

function short(sha: unknown): string {
  return String(sha || "").slice(0, 8);
}

function errText(error: unknown): string {
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return String(message || error || "没成功").slice(0, 300);
}

function el(doc: Document, tag: string, cls?: string, text?: string | null): HTMLElement {
  const n = doc.createElement(tag);
  if (cls) {
    n.className = cls;
  }
  if (text != null) {
    n.textContent = text;
  }
  return n;
}

function btn(doc: Document, label: string, run: () => void, cls?: string): HTMLButtonElement {
  const b = el(doc, "button", cls || "pk-ship__btn", label) as HTMLButtonElement;
  b.type = "button";
  b.addEventListener("click", (event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    if (!b.disabled) {
      run();
    }
  });
  return b;
}

function fresh(doc: Document): ShipState {
  const bar = el(doc, "div", "pk-ship");
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "提交和开 PR");
  return {
    bar,
    key: "",
    sig: null,
    open: false,
    data: null,
    error: "",
    busy: "",
    loading: false,
    ask: "",
    message: "",
    title: "",
    body: "",
    draft: true,
    result: "",
    link: "",
  };
}

function fileList(doc: Document, files: ShipFile[]): HTMLElement {
  const list = el(doc, "ul", "pk-ship__files");
  for (const f of files.slice(0, 8)) {
    list.append(el(doc, "li", "", `${f.status} ${f.file}`));
  }
  if (files.length > 8) {
    list.append(el(doc, "li", "pk-ship__more", `…还有 ${files.length - 8} 个`));
  }
  return list;
}

function commitAsk(
  doc: Document,
  s: ShipState,
  d: ShipStatus,
  rerender: (s: ShipState) => void,
  commit: (s: ShipState) => Promise<void>,
): HTMLElement {
  const box = el(doc, "div", "pk-ship__ask");
  const files = d.files || [];
  box.append(
    el(
      doc,
      "p",
      "pk-ship__q",
      `把这 ${files.length} 个文件提交到 ${d.branch || "当前分支"}？（git add -A 再 git commit，不推送）`,
    ),
    fileList(doc, files),
  );
  const msg = el(doc, "textarea", "pk-ship__input") as HTMLTextAreaElement;
  msg.rows = 2;
  msg.value = s.message;
  msg.placeholder = "提交说明（必填）";
  msg.setAttribute("aria-label", "提交说明");
  const ok = btn(doc, "确认提交", () => void commit(s), "pk-ship__btn pk-ship__btn--main");
  ok.disabled = !s.message.trim();
  msg.addEventListener("input", () => {
    s.message = msg.value;
    ok.disabled = !s.message.trim();
  });
  const acts = el(doc, "div", "pk-ship__acts");
  acts.append(
    ok,
    btn(doc, "取消", () => {
      s.ask = "";
      rerender(s);
    }),
  );
  box.append(msg, acts);
  return box;
}

function prAsk(
  doc: Document,
  s: ShipState,
  d: ShipStatus,
  rerender: (s: ShipState) => void,
  openPr: (s: ShipState) => Promise<void>,
): HTMLElement {
  const box = el(doc, "div", "pk-ship__ask");
  box.append(
    el(
      doc,
      "p",
      "pk-ship__q",
      `把 ${d.branch} 推到 origin（普通推送，不强推），再开一个 PR？不会合并。`,
    ),
  );
  const title = el(doc, "input", "pk-ship__input") as HTMLInputElement;
  title.type = "text";
  title.value = s.title;
  title.placeholder = "PR 标题（必填）";
  title.setAttribute("aria-label", "PR 标题");
  const body = el(doc, "textarea", "pk-ship__input") as HTMLTextAreaElement;
  body.rows = 3;
  body.value = s.body;
  body.placeholder = "说明（可以不写）";
  body.setAttribute("aria-label", "PR 说明");
  const draftRow = el(doc, "label", "pk-ship__check");
  const draft = el(doc, "input") as HTMLInputElement;
  draft.type = "checkbox";
  draft.checked = s.draft;
  draft.addEventListener("change", () => {
    s.draft = draft.checked;
  });
  draftRow.append(draft, el(doc, "span", "", "开成草稿"));
  const ok = btn(doc, "确认开 PR", () => void openPr(s), "pk-ship__btn pk-ship__btn--main");
  ok.disabled = !s.title.trim();
  title.addEventListener("input", () => {
    s.title = title.value;
    ok.disabled = !s.title.trim();
  });
  body.addEventListener("input", () => {
    s.body = body.value;
  });
  const acts = el(doc, "div", "pk-ship__acts");
  acts.append(
    ok,
    btn(doc, "取消", () => {
      s.ask = "";
      rerender(s);
    }),
  );
  box.append(title, body, draftRow, acts);
  return box;
}

function render(
  doc: Document,
  s: ShipState,
  commit: (s: ShipState) => Promise<void>,
  openPr: (s: ShipState) => Promise<void>,
  load: (s: ShipState) => Promise<void>,
): void {
  const d = s.data;
  // Ship 用不了（ready=false，比如不是 git 仓库）时整块不显示，也不留「这里用不了。」
  // 一类的灰字；数据还在，重新加载期间也保持隐藏，不会先闪出来再消失。
  const unusable = Boolean(d && !d.ready);
  s.bar.hidden = unusable;
  if (unusable) {
    s.ask = "";
    s.bar.replaceChildren();
    return;
  }
  const kids: HTMLElement[] = [];
  const head = el(doc, "div", "pk-ship__head");
  const where = d?.ready
    ? `${d.branch || "（没有分支）"} · ${d.files?.length ? d.files.length + " 个文件没提交" : "都提交了"}`
    : "";
  head.append(
    el(doc, "span", "pk-ship__title", "Ship"),
    el(doc, "span", "pk-ship__where", where),
    btn(doc, "刷新", () => void load(s), "pk-ship__link"),
  );
  kids.push(head);
  if (s.busy) {
    kids.push(el(doc, "p", "pk-ship__note", s.busy));
  } else if (s.error) {
    kids.push(el(doc, "p", "pk-ship__note pk-ship__note--warn", "读不到 git 状态：" + s.error));
  }
  if (d?.ready && !s.busy) {
    if (s.ask === "commit" && d.canCommit) {
      kids.push(commitAsk(doc, s, d, (st) => render(doc, st, commit, openPr, load), commit));
    } else if (s.ask === "pr" && d.canPr) {
      kids.push(prAsk(doc, s, d, (st) => render(doc, st, commit, openPr, load), openPr));
    } else {
      s.ask = "";
      const acts = el(doc, "div", "pk-ship__acts");
      const c = btn(doc, "提交…", () => {
        Object.assign(s, { ask: "commit", result: "", link: "" });
        render(doc, s, commit, openPr, load);
      }) as HTMLButtonElement;
      c.disabled = !d.canCommit;
      const p = btn(doc, "开 PR…", () => {
        Object.assign(s, { ask: "pr", result: "", link: "" });
        render(doc, s, commit, openPr, load);
      }) as HTMLButtonElement;
      p.disabled = !d.canPr;
      acts.append(c, p);
      kids.push(acts);
      if (!d.canCommit && d.commitWhy) {
        kids.push(el(doc, "p", "pk-ship__note", "提交：" + d.commitWhy));
      }
      if (!d.canPr && d.prWhy) {
        kids.push(el(doc, "p", "pk-ship__note", "开 PR：" + d.prWhy));
      }
    }
  }
  if (s.result) {
    const done = el(doc, "p", "pk-ship__done", s.result);
    if (s.link) {
      const a = el(doc, "a", "", s.link) as HTMLAnchorElement;
      a.href = s.link;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      done.append(a);
    }
    kids.push(done);
  }
  s.bar.replaceChildren(...kids);
}

/**
 * 创建一个 metre ship 面板实例。零全局读写：所有外部能力都通过 deps 注入；
 * import 本模块不会访问 window/document，也不会注册任何监听或观察器。
 */
export function createMetreShip(deps: MetreShipDeps): MetreShip {
  const bars = new WeakMap<HTMLElement, ShipState>();
  let observer: ObserveHandle | null = null;
  let started = false;

  function rpc(method: string, params: unknown, timeout?: number): Promise<unknown> {
    if (typeof deps.gwRequest === "function") {
      return deps.gwRequest(method, params, timeout);
    }
    return Promise.reject(new Error("还没连上本机服务"));
  }

  function doRender(s: ShipState): void {
    render(deps.doc, s, commit, openPr, load);
  }

  async function load(s: ShipState): Promise<void> {
    if (s.loading) {
      return;
    }
    s.loading = true;
    if (!s.data && !s.busy) {
      s.busy = LOOKING;
    }
    doRender(s);
    try {
      s.data = (await rpc(
        "pinkie.engines.ship.status",
        { sessionKey: s.key },
        60000,
      )) as ShipStatus;
      s.error = "";
    } catch (error) {
      s.data = null;
      s.error = errText(error);
    } finally {
      s.loading = false;
      if (s.busy === LOOKING) {
        s.busy = "";
      }
    }
    doRender(s);
  }

  async function commit(s: ShipState): Promise<void> {
    const token = s.data?.commitToken;
    const message = s.message.trim();
    if (!token || !message) {
      return;
    }
    Object.assign(s, { ask: "", busy: "正在提交…", result: "", link: "" });
    doRender(s);
    try {
      const r = (await rpc(
        "pinkie.engines.ship.commit",
        { sessionKey: s.key, message, confirm: token },
        120000,
      )) as ShipCommitResult;
      s.result = `已提交 ${short(r?.head)}（${Number(r?.files) || 0} 个文件）。`;
      s.message = "";
    } catch (error) {
      s.result = "没提交：" + errText(error);
    }
    s.busy = "";
    await load(s);
  }

  async function openPr(s: ShipState): Promise<void> {
    const token = s.data?.prToken;
    const title = s.title.trim();
    if (!token || !title) {
      return;
    }
    Object.assign(s, { ask: "", busy: "正在推送并开 PR…", result: "", link: "" });
    doRender(s);
    try {
      const r = (await rpc(
        "pinkie.engines.ship.openPr",
        { sessionKey: s.key, title, body: s.body, draft: s.draft, confirm: token },
        180000,
      )) as ShipOpenPrResult;
      s.result = r?.draft === false ? "已开 PR：" : "已开草稿 PR：";
      s.link = String(r?.url || "").startsWith("https://") ? String(r.url) : "";
      if (!s.link) {
        s.result += String(r?.url || "");
      }
      s.title = "";
      s.body = "";
    } catch (error) {
      s.result = "没开成：" + errText(error);
    }
    s.busy = "";
    await load(s);
  }

  function decorate(drawer: HTMLElement | null | undefined): void {
    if (!drawer) {
      return;
    }
    let s = bars.get(drawer);
    const key = isMetre(deps.doc) ? sessionKey(deps.win) : "";
    if (!key) {
      if (s) {
        s.bar.remove();
        bars.delete(drawer);
      }
      return;
    }
    if (!s) {
      s = fresh(deps.doc);
      bars.set(drawer, s);
    }
    if (s.bar.parentElement !== drawer) {
      drawer.append(s.bar);
    }
    if (drawer.hidden) {
      s.open = false;
      return;
    }
    const sig = drawer.querySelector(".pk-eng-drawer__sum")?.textContent ?? "";
    if (s.open && s.key === key && s.sig === sig) {
      return;
    }
    if (s.key !== key) {
      Object.assign(s, {
        ask: "",
        message: "",
        title: "",
        body: "",
        draft: true,
        result: "",
        link: "",
        data: null,
        error: "",
      });
    }
    Object.assign(s, { open: true, key, sig });
    void load(s);
  }

  function scan(): void {
    const drawers = Array.from(deps.doc.querySelectorAll<HTMLElement>(".pk-eng-drawer"));
    drawers.forEach(decorate);
  }

  function start(): void {
    if (started) {
      return;
    }
    started = true;
    scan();
    const target: Node = deps.doc.body ?? deps.doc.documentElement;
    observer = deps.observe(target, { childList: true, subtree: true }, scan);
  }

  function dispose(): void {
    started = false;
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  return {
    start,
    dispose,
    decorate,
    stateOf: (drawer: HTMLElement) => bars.get(drawer) || null,
  };
}
