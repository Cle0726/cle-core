/**
 * Metre "PR" status-bar page: lets the user review, follow up on, and merge
 * the current branch's pull request from inside the Metre UI.
 *
 * Zero import-time side effects — nothing touches `document`/`window` until
 * `createMetrePr(deps)` is called, and nothing registers with the host
 * workbench until `start()` runs. `dispose()` undoes exactly what `start()`
 * registered.
 */

export type Severity = "high" | "medium" | "low";

export interface Finding {
  severity: Severity;
  title: string;
  detail?: string;
  file?: string;
  line?: number;
}

export interface CheckRollupItem {
  conclusion?: string;
  state?: string;
}

export interface PullRequestSummary {
  number: number;
  title: string;
  isDraft?: boolean;
}

export interface PullRequest extends PullRequestSummary {
  state: string;
  statusCheckRollup?: CheckRollupItem[];
  headRefName: string;
  baseRefName: string;
  headRefOid: string;
}

export interface ProgressInfo {
  step: string;
  phase: "running" | "done" | "failed" | "stopped" | "queued" | string;
  detail?: string;
}

export interface PrStatusData {
  ready: boolean;
  why?: string;
  recent?: PullRequest[];
  current?: PullRequest;
  progress?: ProgressInfo;
}

export interface ReviewResult {
  number: number;
  findings: Finding[];
}

export interface FollowUpCiResult {
  bucket?: string;
  state?: string;
}

export interface FollowUpResult {
  ci?: FollowUpCiResult[];
  main?: { merged: boolean; conflicts: string[] };
  fix?: unknown;
  push?: { head: string };
  reply?: unknown;
}

export interface MergeResult {
  merged?: boolean;
  number: number;
  head: string;
}

export type StepId = "ci" | "main" | "fix" | "push" | "reply";

export interface MetrePrState {
  data: PrStatusData | null;
  error: string;
  busy: string;
  number: number;
  review: ReviewResult | null;
  picked: Set<number>;
  steps: Set<StepId>;
  body: string;
  confirm: boolean;
  result: string;
}

export interface Workbench {
  rpc: (method: string, params: unknown, timeout?: number) => Promise<unknown>;
  refreshPage?: (id: string) => void;
  open?: (file: string, options?: { line?: number }) => void;
  openPage?: (
    id: string,
    title: string,
    icon: string,
    render: (box: HTMLElement) => void,
  ) => Promise<void> | void;
  extraStatus?: Map<string, () => HTMLElement | null>;
  renderStatus?: () => void;
}

export interface MetrePrDeps {
  doc: Document;
  win: Window;
  now: () => number;
  setTimeout: (handler: () => void, timeout?: number) => number;
  clearTimeout: (handle: number) => void;
  requestAnimationFrame: (callback: () => void) => number;
  cancelAnimationFrame: (handle: number) => void;
  workbench: () => Workbench | undefined;
}

export interface MetrePrApi {
  start: () => void;
  dispose: () => void;
  open: () => Promise<void>;
  mergeBlock: (pr: PullRequest | null) => string;
  render: (box: HTMLElement) => void;
  state: MetrePrState;
}

const SEV: Record<Severity, string> = { high: "高", medium: "中", low: "低" };

const STEPS: Array<[StepId, string]> = [
  ["ci", "看 CI"],
  ["main", "跟上 base 分支（只 merge，不变基）"],
  ["fix", "按选中的意见改（交给引擎，改完提交、不推送）"],
  ["push", "推送到 PR 分支（不强推；引擎改完、在引擎台看过再勾）"],
  ["reply", "回一条评论"],
];

const GREEN = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

export function createMetrePr(deps: MetrePrDeps): MetrePrApi {
  const s: MetrePrState = {
    data: null,
    error: "",
    busy: "",
    number: 0,
    review: null,
    picked: new Set<number>(),
    steps: new Set<StepId>(["ci"]),
    body: "",
    confirm: false,
    result: "",
  };

  const isMetre = (): boolean =>
    deps.doc.documentElement.getAttribute("data-laolao-mode") === "metre";

  function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const n = deps.doc.createElement(tag);
    if (cls) {
      n.className = cls;
    }
    if (text != null) {
      n.textContent = text;
    }
    return n;
  }

  function btn(label: string, run: (event: MouseEvent) => void, cls = ""): HTMLButtonElement {
    const b = el("button", "pk-mpr__btn" + (cls ? " " + cls : ""), label);
    b.type = "button";
    b.addEventListener("click", run);
    return b;
  }

  const wb = (): Workbench | undefined => deps.workbench();
  const refresh = (): void => void wb()?.refreshPage?.("pr");
  const short = (sha: string | undefined | null): string => String(sha || "").slice(0, 8);

  let domReadyHandler: (() => void) | null = null;
  let statusAttached = false;

  function statusItem(): HTMLElement | null {
    if (!isMetre()) {
      return null;
    }
    const b = el("button", "pk-wb-status__item pk-mpr__status");
    b.type = "button";
    b.title = "PR：审查、跟进、合并";
    const i = el("i", "codicon codicon-git-pull-request");
    i.setAttribute("aria-hidden", "true");
    b.append(i, el("span", "", s.data?.current ? `PR #${s.data.current.number}` : "PR"));
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      void open();
    });
    return b;
  }

  function attach(): void {
    const w = wb();
    if (w?.extraStatus && !w.extraStatus.has("pr")) {
      // The injection ran right after laolao-workbench.js, so「PR」was the first
      // extra status item, and later items rely on that DOM order
      // (laolao-metre-outputs.css hides「文件」with
      // `[data-opt="pr"][style*="display: none"] ~ .pk-mout__status`). The boot
      // attaches at DOMContentLoaded, after them, so put「PR」back in front.
      const later = [...w.extraStatus];
      w.extraStatus.clear();
      w.extraStatus.set("pr", statusItem);
      for (const [key, item] of later) {
        w.extraStatus.set(key, item);
      }
      statusAttached = true;
      w.renderStatus?.();
    }
  }

  function start(): void {
    attach();
    if (!wb()?.extraStatus) {
      domReadyHandler = () => attach();
      deps.doc.addEventListener("DOMContentLoaded", domReadyHandler, { once: true });
    }
  }

  function dispose(): void {
    if (domReadyHandler) {
      deps.doc.removeEventListener("DOMContentLoaded", domReadyHandler);
      domReadyHandler = null;
    }
    if (statusAttached) {
      wb()?.extraStatus?.delete("pr");
      statusAttached = false;
      wb()?.renderStatus?.();
    }
  }

  function mergeBlock(pr: PullRequest | null): string {
    if (!pr) {
      return "当前分支无 PR";
    }
    if (pr.state !== "OPEN") {
      return "这个 PR 不是打开的。";
    }
    if (pr.isDraft) {
      return "还是草稿，先改成可以审查。";
    }
    const checks = Array.isArray(pr.statusCheckRollup) ? pr.statusCheckRollup : [];
    if (!checks.length) {
      return "CI 还没有结果。";
    }
    if (!checks.every((c) => GREEN.has(String(c.conclusion || c.state || "").toUpperCase()))) {
      return "CI 还没全绿。";
    }
    return "";
  }

  function ciLine(pr: PullRequest | null | undefined): string {
    const checks = Array.isArray(pr?.statusCheckRollup) ? pr.statusCheckRollup : [];
    if (!checks.length) {
      return "CI：还没有结果";
    }
    const ok = checks.filter((c) =>
      GREEN.has(String(c.conclusion || c.state || "").toUpperCase()),
    ).length;
    return `CI：${ok} / ${checks.length} 通过`;
  }

  async function call<T>(
    method: string,
    params: unknown,
    busy: string,
    timeout = 120000,
  ): Promise<T | null> {
    s.busy = busy;
    s.error = "";
    refresh();
    try {
      return (await wb()?.rpc(method, params, timeout)) as T;
    } catch (error) {
      s.error = String((error as { message?: string })?.message || error);
      return null;
    } finally {
      s.busy = "";
    }
  }

  async function load(): Promise<void> {
    const data = await call<PrStatusData>("pinkie.pr.status", {}, "正在看这个仓库的 PR…", 60000);
    if (data) {
      s.data = data;
      if (!s.number || !(data.recent || []).some((p) => p.number === s.number)) {
        s.number = data.current?.number || data.recent?.[0]?.number || 0;
      }
    }
    refresh();
  }

  async function review(): Promise<void> {
    const r = await call<ReviewResult>(
      "pinkie.pr.review",
      { number: s.number },
      `引擎在审 #${s.number}（只读，不改文件）…`,
      16 * 60000,
    );
    if (r) {
      s.review = r;
      s.picked = new Set(
        r.findings.map((_, i) => i).filter((i) => r.findings[i].severity === "high"),
      );
    }
    refresh();
  }

  async function followUp(): Promise<void> {
    const steps = [...s.steps];
    const params: Record<string, unknown> = { number: s.number, steps };
    if (s.steps.has("fix")) {
      params.findings = (s.review?.findings || []).filter((_, i) => s.picked.has(i));
    }
    if (s.steps.has("reply")) {
      params.body = s.body;
      params.confirm = true;
    }
    const r = await call<FollowUpResult>("pinkie.pr.followUp", params, "正在跟进…", 10 * 60000);
    if (r) {
      const bits: string[] = [];
      if (r.ci) {
        bits.push(
          `CI ${r.ci.filter((c) => /pass|success/i.test(c.bucket || c.state || "")).length} / ${r.ci.length} 通过`,
        );
      }
      if (r.main) {
        bits.push(
          r.main.merged ? "已跟上 base" : `跟 base 有冲突，已撤回：${r.main.conflicts.join("、")}`,
        );
      }
      if (r.fix) {
        bits.push("已交给引擎改，进度在引擎台里看");
      }
      if (r.push) {
        bits.push(`已推到 PR 分支（头 ${short(r.push.head)}），等 CI`);
      }
      if (r.reply) {
        bits.push("评论已发");
      }
      s.result = bits.join("；") || "做完了";
      if (r.reply) {
        s.body = "";
      }
    }
    await load();
  }

  async function merge(pr: PullRequest): Promise<void> {
    s.confirm = false;
    const r = await call<MergeResult>(
      "pinkie.pr.merge",
      { number: pr.number, confirm: `${pr.number}@${pr.headRefOid}` },
      `正在合并 #${pr.number}…`,
      120000,
    );
    if (r?.merged) {
      s.result = `#${r.number} 已合并（头 ${short(r.head)}）`;
    }
    await load();
  }

  async function stop(): Promise<void> {
    await call("pinkie.pr.stop", {}, "正在停…", 20000);
    refresh();
  }

  function section(page: HTMLElement, title: string): HTMLElement {
    const sec = el("section", "pk-mpr__sec");
    sec.append(el("h2", "pk-mpr__h", title));
    page.append(sec);
    return sec;
  }

  function render(box: HTMLElement): void {
    const page = el("div", "pk-wb-page pk-mpr");
    page.append(el("h1", "pk-wb-page__title", "PR"));
    const bar = el("div", "pk-mpr__bar");
    bar.append(btn("刷新", () => void load()));
    if (s.busy) {
      bar.append(
        el("span", "pk-mpr__busy", s.busy),
        btn("停下", () => void stop()),
      );
    }
    page.append(bar);
    if (s.error) {
      page.append(el("p", "pk-mpr__msg pk-mpr__msg--error", s.error));
    }
    if (s.result) {
      page.append(el("p", "pk-mpr__msg", s.result));
    }
    const d = s.data;
    if (!d) {
      page.append(el("p", "pk-mpr__msg", s.busy ? "" : "还没取到状态，点「刷新」。"));
      box.append(page);
      return;
    }
    if (!d.ready) {
      page.append(el("p", "pk-mpr__msg pk-mpr__why", d.why || ""));
      box.append(page);
      return;
    }

    const recent = d.recent || [];
    const pr = d.current && d.current.number === s.number ? d.current : null;
    const head = el("div", "pk-mpr__head");
    if (recent.length) {
      const pick = el("select", "pk-mpr__pick");
      pick.setAttribute("aria-label", "选一个 PR");
      for (const p of recent) {
        const o = el("option", "", `#${p.number} ${p.title}${p.isDraft ? "（草稿）" : ""}`);
        o.value = String(p.number);
        o.selected = p.number === s.number;
        pick.append(o);
      }
      pick.addEventListener("change", () => {
        s.number = Number(pick.value);
        s.review = null;
        s.picked.clear();
        s.confirm = false;
        refresh();
      });
      head.append(pick);
    } else {
      head.append(el("span", "pk-mpr__msg", "暂无打开的 PR"));
    }
    if (pr) {
      head.append(
        el(
          "span",
          "pk-mpr__meta",
          `${pr.headRefName} → ${pr.baseRefName} · 头 ${short(pr.headRefOid)} · ${ciLine(pr)}`,
        ),
      );
    }
    page.append(head);
    if (!s.number) {
      box.append(page);
      return;
    }

    // 审查
    const rev = section(page, "审查");
    rev.append(btn(s.review ? "重新审查" : "让引擎审查", () => void review(), "pk-mpr__btn--main"));
    const findings = s.review?.number === s.number ? s.review.findings : [];
    if (s.review?.number === s.number && !findings.length) {
      rev.append(el("p", "pk-mpr__msg", "引擎没提出问题。"));
    }
    if (findings.length) {
      const list = el("ol", "pk-mpr__findings");
      findings.forEach((f, i) => {
        const li = el("li", "pk-mpr__finding pk-mpr__finding--" + f.severity);
        const box2 = el("input");
        box2.type = "checkbox";
        box2.checked = s.picked.has(i);
        box2.setAttribute("aria-label", `改这一条（第 ${i + 1} 项）${f.title?.trim() ?? ""}`);
        box2.addEventListener("change", () => {
          if (box2.checked) {
            s.picked.add(i);
          } else {
            s.picked.delete(i);
          }
        });
        const where = f.file
          ? btn(
              f.file + (f.line ? ":" + f.line : ""),
              () => void wb()?.open?.(f.file as string, f.line ? { line: f.line } : {}),
              "pk-mpr__file",
            )
          : el("span");
        const text = el("div", "pk-mpr__ftext");
        text.append(el("strong", "", f.title));
        if (f.detail) {
          text.append(el("p", "", f.detail));
        }
        li.append(box2, el("span", "pk-mpr__sev", SEV[f.severity] || f.severity), where, text);
        list.append(li);
      });
      rev.append(list);
    }

    // 跟进
    const fol = section(page, "跟进");
    for (const [id, label] of STEPS) {
      const row = el("label", "pk-mpr__step");
      const c = el("input");
      c.type = "checkbox";
      c.checked = s.steps.has(id);
      c.addEventListener("change", () => {
        if (c.checked) {
          s.steps.add(id);
        } else {
          s.steps.delete(id);
        }
        refresh();
      });
      row.append(c, el("span", "", label));
      if (d.progress?.step === id) {
        const phase = d.progress.phase;
        const phaseLabel: Record<string, string> = {
          running: "在做",
          done: "做完了",
          failed: "没成",
          stopped: "已停",
          queued: "排着",
        };
        row.append(
          el(
            "span",
            "pk-mpr__phase pk-mpr__phase--" + phase,
            `${phaseLabel[phase] || phase}${d.progress.detail ? "：" + d.progress.detail : ""}`,
          ),
        );
      }
      fol.append(row);
    }
    if (s.steps.has("reply")) {
      const ta = el("textarea", "pk-mpr__body");
      ta.value = s.body;
      ta.placeholder = "评论正文";
      ta.rows = 3;
      ta.addEventListener("input", () => {
        s.body = ta.value;
      });
      fol.append(ta);
    }
    fol.append(btn("开始跟进", () => void followUp(), "pk-mpr__btn--main"));

    // 合并
    const mer = section(page, "合并");
    const why = mergeBlock(pr);
    if (why || !s.confirm) {
      const m = btn(
        "合并",
        () => {
          s.confirm = true;
          refresh();
        },
        "pk-mpr__btn--main",
      );
      m.disabled = Boolean(why);
      mer.append(m);
      if (why) {
        mer.append(el("p", "pk-mpr__msg pk-mpr__why", why));
      }
    } else {
      const ask = el("div", "pk-mpr__confirm");
      ask.append(
        el(
          "p",
          "",
          `把 #${pr?.number} 合并进 ${pr?.baseRefName}？头 ${short(pr?.headRefOid)}，用普通合并（不压缩、不变基）。`,
        ),
        btn("确认合并", () => void merge(pr as PullRequest), "pk-mpr__btn--main"),
        btn("取消", () => {
          s.confirm = false;
          refresh();
        }),
      );
      mer.append(ask);
    }
    box.append(page);
  }

  async function open(): Promise<void> {
    if (!isMetre() || !wb()?.openPage) {
      return;
    }
    await wb()?.openPage?.("pr", "PR", "git-pull-request", render);
    await load();
  }

  return { start, dispose, open, mergeBlock, render, state: s };
}
