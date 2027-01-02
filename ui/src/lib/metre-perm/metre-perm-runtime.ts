import type { ExecApprovalDecision, ExecApprovalRequest } from "../../app/exec-approval.ts";
import type { DomWatchApi } from "../dom-watch/dom-watch-boot.ts";
/** Native owner of the remaining Metre permission/status injection.
 * Uses the existing sidebar gateway and shared domWatch contracts. No gateway
 * changes: approval decisions and plan actions are explicit UI interactions.
 */
import {
  APPROVAL_LEVELS,
  approvalLevelOf,
  clip,
  formatMoney,
  formatTokens,
  formatWhen,
  planCounts,
  quotaStatusTone,
  rankQuotaWindow,
  type ApprovalLevel,
  type PlanSummary,
  type QuotaWindow,
} from "./metre-perm.ts";

type JsonRecord = Record<string, unknown>;
type GwRequest = (method: string, params: JsonRecord, timeout: number) => Promise<unknown>;
type Target = Record<string, unknown> & {
  document?: Document;
  window?: Window;
  location?: Location;
  localStorage?: Storage;
  crypto?: Crypto;
};
type Sidebar = {
  gwRequest?: GwRequest;
  toast?: (text: string) => void;
  navigateSession?: (key: string) => void;
};
type ReadName = "放手程度" | "先出方案" | "计划" | "额度" | "用量" | "工作目录";
type State = {
  key: string;
  level: ApprovalLevel["id"] | "custom" | null;
  planOn: boolean;
  plan: PlanSummary | null;
  quota: QuotaWindow | null;
  usage: JsonRecord | null;
  folder: string;
  resume: Resume | null;
};
type Resume = { key: string; at: number; off: boolean; timer: number | null };
type NotifyPlan = { title?: boolean; attention?: boolean; system?: boolean };
type NotifyDecider = {
  decide?: (args: JsonRecord) => NotifyPlan;
  prefs?: unknown;
  notify?: unknown;
};
type NativeHandler = { postMessage?: (message: unknown) => void };
type Webkit = {
  messageHandlers?: { laolaoWindowControl?: NativeHandler; pinkieNotify?: NativeHandler };
};
type NativeApi = {
  notify?: (message: unknown) => void;
  request_attention?: (kind: string) => void;
};
const METRE = /^agent:metre:/;
const SIDEBAR_KEY = "__laolaoSidebar";
const NOTIFY_KEY = "__pinkieRunNotify";
const RESUME_OFF = "pinkie.metre.autoResume.off";
const ALL_READS: readonly ReadName[] = ["放手程度", "先出方案", "计划", "额度", "用量", "工作目录"];
const CONTROL_SELECTOR = ".chat-main .agent-chat__composer-controls";
const APPROVAL_SELECTOR = "openclaw-exec-approval .exec-approval-card";
const FALLBACK = "网关暂时没有回应，请稍后再试";
const isRecord = (v: unknown): v is JsonRecord =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const rec = (v: unknown): JsonRecord => (isRecord(v) ? v : {});
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const number = (v: unknown): number => (typeof v === "number" ? v : Number.NaN);
const errorText = (err: unknown): string =>
  err instanceof Error ? err.message : String(err ?? "");
function safeError(err: unknown): string {
  const raw = errorText(err);
  return /[㐀-鿿]/.test(raw) &&
    !/[A-Za-z]{3,}\s+[A-Za-z]{3,}|\n\s+at\s|[{}]|undefined|\[object/.test(raw)
    ? raw
    : FALLBACK;
}
function metreApprovalTitle(item: ExecApprovalRequest): string {
  return item.kind === "plugin" ? "一个插件在等你批" : "要跑一条命令，等你批";
}
function metreRowDecisions(item: ExecApprovalRequest): readonly ExecApprovalDecision[] {
  return item.request.allowedDecisions?.length
    ? item.request.allowedDecisions
    : ["allow-once", "deny"];
}
function metreRowFullText(item: ExecApprovalRequest): string {
  return item.kind === "plugin" ? item.pluginTitle || "插件审批" : (item.request.command ?? "");
}
function levelOf(file: unknown) {
  const f = rec(file),
    a = rec(rec(f.agents).metre),
    d = rec(f.defaults);
  // Nullish fields inherit defaults; explicit invalid values (including empty
  // strings) must never masquerade as the permissive automatic level.
  const setting = (value: unknown) => (value == null ? undefined : str(value));
  return approvalLevelOf({
    agentsMetreSecurity: setting(a.security),
    agentsMetreAsk: setting(a.ask),
    defaultSecurity: setting(d.security),
    defaultAsk: setting(d.ask),
  });
}
// usage.status returns epoch milliseconds; older gateways may return ISO text.
// Keep the controller's string/null snapshot contract while rejecting invalid dates.
function quotaResetAt(value: unknown): string | null {
  const date = new Date(typeof value === "number" ? value : Date.parse(str(value)));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
function quotaOf(result: unknown): QuotaWindow | null {
  let best: QuotaWindow | null = null;
  for (const p of array(rec(result).providers).map(rec)) {
    for (const w of array(p.windows).map(rec)) {
      const used = number(w.usedPercent);
      if (!Number.isFinite(used)) {
        continue;
      }
      best = rankQuotaWindow(best, {
        provider: str(p.displayName) || str(p.provider),
        label: str(w.label),
        remaining: Math.max(0, Math.round(100 - used)),
        resetAt: quotaResetAt(w.resetAt),
      });
    }
  }
  return best;
}
function planOf(result: unknown): PlanSummary | null {
  const plan = rec(result).plan;
  if (!isRecord(plan)) {
    return null;
  }
  return {
    items: array(plan.items)
      .map(rec)
      .map(({ status, text }) => ({ status: str(status), text: str(text) })),
  };
}
function usageOf(result: unknown, key: string): JsonRecord | null {
  // Never show another session's data when the server returns a list.
  const s = array(rec(result).sessions)
    .map(rec)
    .find((x) => x.key === key);
  return s
    ? {
        model: str(s.model) || str(s.modelOverride),
        provider: str(s.modelProvider) || str(s.providerOverride),
        ...rec(s.usage),
      }
    : null;
}
export function installMetrePerm(target: Target = globalThis as unknown as Target) {
  if (!target.document || target.PinkieMetrePerm) {
    return null;
  }
  const doc: Document = target.document;
  const win = target.window ?? (target as unknown as Window);
  const root = doc.documentElement;
  const isMetre = () => root.getAttribute("data-laolao-mode") === "metre";
  const currentKey = () => {
    const pane = doc.querySelector("openclaw-chat-pane") as
      | (Element & { state?: { sessionKey?: string } })
      | null;
    if (pane?.state?.sessionKey) {
      return pane.state.sessionKey;
    }
    try {
      return new URL((target.location ?? win.location).href).searchParams.get("session") ?? "";
    } catch {
      return "";
    }
  };
  const active = (key: string) => isMetre() && METRE.test(key) && currentKey() === key;
  function sessionName(key: string): string {
    const row = [...doc.querySelectorAll<HTMLElement>("[data-session-key]")].find(
      (n) => n.dataset.sessionKey === key,
    );
    return (
      clip(row?.querySelector(".sidebar-recent-session__name")?.textContent || "", 30) || "Metre"
    );
  }
  const sidebar = () => target[SIDEBAR_KEY] as Sidebar | undefined;
  const request: GwRequest = (method, params, timeout) => {
    const host = sidebar();
    return typeof host?.gwRequest === "function"
      ? host.gwRequest(method, params, timeout)
      : Promise.reject(new Error("还没连上网关"));
  };
  const toast = (message: string) => sidebar()?.toast?.(message);
  const uid = () =>
    (target.crypto ?? win.crypto).randomUUID?.() ?? Date.now() + "-" + Math.random();
  const state: State = {
    key: "",
    level: null,
    planOn: false,
    plan: null,
    quota: null,
    usage: null,
    folder: "",
    resume: null,
  };
  const fails = new Set<ReadName>();
  let disposed = false,
    generation = 0,
    levelBusy = false,
    planBusy = false;
  let menu: HTMLElement | null = null,
    anchor: HTMLButtonElement | null = null;
  const timeouts = new Set<number>();
  const abort = new AbortController();
  const eventOptions = { signal: abort.signal };
  const later = (fn: () => void, ms: number) => {
    const id = win.setTimeout(() => {
      timeouts.delete(id);
      if (!disposed) {
        fn();
      }
    }, ms);
    timeouts.add(id);
    return id;
  };
  const clearLater = (id: number | null) => {
    if (id !== null) {
      win.clearTimeout(id);
      timeouts.delete(id);
    }
  };
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text?: string) => {
    const n = doc.createElement(tag);
    if (cls) {
      n.className = cls;
    }
    if (text !== undefined) {
      n.textContent = text;
    }
    return n;
  };
  const button = (cls: string, text: string, click: () => void) => {
    const b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", click);
    return b;
  };
  function closeMenu(restore = false) {
    const old = anchor;
    menu?.remove();
    menu = null;
    anchor = null;
    old?.setAttribute("aria-expanded", "false");
    if (restore && old?.isConnected) {
      old.focus();
    }
  }
  function place(pop: HTMLElement, btn: HTMLButtonElement) {
    anchor = btn;
    menu = pop;
    doc.body.append(pop);
    btn.setAttribute("aria-expanded", "true");
    const a = btn.getBoundingClientRect();
    // Like the engine menu: open clear of the whole draft frame, so the list
    // never sits on the text being typed.
    const frame = (
      btn.closest(".pk-eng-dock")?.querySelector(":scope > .pk-eng-input") ??
      btn.closest(".agent-chat__input")
    )?.getBoundingClientRect();
    const upper = frame?.height ? Math.min(frame.top, a.top) : a.top;
    const lower = frame?.height ? Math.max(frame.bottom, a.bottom) : a.bottom;
    const above = upper - 16,
      below = win.innerHeight - lower - 16;
    const up = above >= pop.getBoundingClientRect().height || above >= below;
    pop.style.maxHeight = Math.round(Math.max(120, Math.min(520, up ? above : below))) + "px";
    const r = pop.getBoundingClientRect();
    pop.style.left = Math.round(Math.max(8, Math.min(a.left, win.innerWidth - r.width - 8))) + "px";
    pop.style.top =
      Math.round(
        up
          ? Math.max(8, upper - r.height - 8)
          : Math.max(8, Math.min(lower + 8, win.innerHeight - r.height - 8)),
      ) + "px";
  }
  function popup(kind: string, label: string, role: string) {
    closeMenu();
    const p = el("div", "pk-perm-pop pk-perm-pop--" + kind);
    p.setAttribute("role", role);
    p.setAttribute("aria-label", label);
    return p;
  }
  function resumeOff() {
    try {
      return (target.localStorage ?? win.localStorage).getItem(RESUME_OFF) === "1";
    } catch {
      return false;
    }
  }
  function setResumeOff(on: boolean) {
    try {
      const s = target.localStorage ?? win.localStorage;
      if (on) {
        s.setItem(RESUME_OFF, "1");
      } else {
        s.removeItem(RESUME_OFF);
      }
    } catch {
      /* unavailable storage */
    }
  }
  function resetSession(key: string) {
    state.key = key;
    state.planOn = false;
    state.plan = null;
    state.usage = null;
    state.folder = "";
    fails.clear();
    closeMenu();
  }
  // Session epoch plus per-field read versions keep a delayed response from
  // overwriting newer data while preserving the legacy narrow refresh events.
  const fieldVersions = new Map<ReadName, number>();
  let readSequence = 0;
  async function refresh(fields: readonly ReadName[] = ALL_READS) {
    const key = currentKey();
    const selected = key !== state.key ? ALL_READS : fields;
    if (key !== state.key) {
      ++generation;
      resetSession(key);
    }
    if (!active(key)) {
      ++generation;
      paint();
      return;
    }
    const rev = generation;
    const read = async (name: ReadName, method: string, params: JsonRecord, timeout: number) => {
      const version = ++readSequence;
      fieldVersions.set(name, version);
      try {
        return { name, version, ok: true, value: await request(method, params, timeout) };
      } catch {
        return { name, version, ok: false, value: null };
      }
    };
    const specs: [ReadName, string, JsonRecord, number][] = [
      ["放手程度", "exec.approvals.get", {}, 10000],
      ["先出方案", "pinkie.metre.planMode.get", { sessionKey: key }, 8000],
      ["计划", "pinkie.plan.get", { sessionKey: key }, 8000],
      ["额度", "usage.status", {}, 10000],
      ["用量", "sessions.usage", { key }, 15000],
      ["工作目录", "pinkie.project.bind", { key }, 8000],
    ];
    const results = await Promise.all(
      specs.filter(([name]) => selected.includes(name)).map((spec) => read(...spec)),
    );
    if (disposed || generation !== rev || !active(key)) {
      return;
    }
    for (const { name, version, ok, value } of results) {
      if (
        fieldVersions.get(name) !== version ||
        (name === "放手程度" && levelBusy) ||
        (name === "先出方案" && planBusy)
      ) {
        continue;
      }
      if (ok) {
        fails.delete(name);
      } else {
        fails.add(name);
      }
      switch (name) {
        case "放手程度":
          if (!levelBusy) {
            state.level = ok ? levelOf(rec(value).file) : null;
          }
          break;
        case "先出方案":
          if (!planBusy) {
            state.planOn = ok && rec(value).on === true;
          }
          break;
        case "计划":
          state.plan = ok ? planOf(value) : null;
          break;
        case "额度":
          state.quota = ok ? quotaOf(value) : null;
          break;
        case "用量":
          state.usage = ok ? usageOf(value, key) : null;
          break;
        case "工作目录":
          state.folder = ok ? str(rec(rec(value).binding).root) : "";
          break;
      }
    }
    paint();
  }
  async function setLevel(id: ApprovalLevel["id"]) {
    const lv = APPROVAL_LEVELS.find((l) => l.id === id);
    if (!lv || !active(currentKey()) || levelBusy) {
      throw new Error("当前不能更改放手程度");
    }
    levelBusy = true;
    let last: unknown;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const snap = rec(await request("exec.approvals.get", {}, 10000));
        // A missing snapshot/hash must not replace the approvals file or
        // silently relax concurrent changes. Only the two explicit fields change.
        if (!isRecord(snap.file) || !str(snap.hash)) {
          throw new Error("审批配置没读到，请重试");
        }
        if (disposed || !isMetre()) {
          throw new Error("已离开 Metre");
        }
        const file = structuredClone(snap.file);
        if (file.agents !== undefined && !isRecord(file.agents)) {
          throw new Error("审批配置格式异常");
        }
        const agents = rec(file.agents);
        if (agents.metre !== undefined && !isRecord(agents.metre)) {
          throw new Error("审批配置格式异常");
        }
        file.agents = {
          ...agents,
          metre: { ...rec(agents.metre), security: lv.security, ask: lv.ask },
        };
        try {
          await request("exec.approvals.set", { file, baseHash: snap.hash }, 10000);
          fieldVersions.set("放手程度", ++readSequence);
          state.level = lv.id;
          fails.delete("放手程度");
          paint();
          return lv.id;
        } catch (err) {
          last = err;
          if (!/changed since last load|base hash/i.test(errorText(err))) {
            break;
          }
        }
      }
      throw last ?? new Error("没写进去");
    } finally {
      levelBusy = false;
    }
  }
  async function togglePlan() {
    const key = state.key;
    if (!active(key) || planBusy || fails.has("先出方案")) {
      return;
    }
    planBusy = true;
    try {
      const next = rec(
        await request("pinkie.metre.planMode.set", { sessionKey: key, on: !state.planOn }, 8000),
      );
      if (active(key) && !disposed) {
        fieldVersions.set("先出方案", ++readSequence);
        state.planOn = next.on === true;
        paint();
      }
    } catch (err) {
      toast("没改成：" + clip(safeError(err), 50));
    } finally {
      planBusy = false;
    }
  }
  async function approvePlan() {
    const key = state.key;
    if (!active(key) || planBusy || !state.planOn || !planCounts(state.plan).total) {
      return;
    }
    planBusy = true;
    try {
      const next = rec(
        await request("pinkie.metre.planMode.set", { sessionKey: key, on: false }, 8000),
      );
      if (next.on !== false || disposed || !active(key)) {
        return;
      }
      fieldVersions.set("先出方案", ++readSequence);
      state.planOn = false;
      paint();
      if (state.resume?.key === key) {
        cancelResume();
      }
      await request(
        "chat.send",
        { sessionKey: key, message: "照这个方案做。", idempotencyKey: uid() },
        30000,
      );
    } catch (err) {
      toast("没发出去：" + clip(safeError(err), 50));
    } finally {
      planBusy = false;
    }
  }
  let failureRev = 0;
  let pendingFailureKey = "";
  function cancelResume(off = false) {
    if (!state.resume) {
      return;
    }
    clearLater(state.resume.timer);
    state.resume = off ? { ...state.resume, timer: null, off: true } : null;
    paint();
  }
  function scheduleResume(key: string, at: number) {
    if (!METRE.test(key) || !Number.isFinite(at) || disposed) {
      return;
    }
    if (state.resume) {
      clearLater(state.resume.timer);
    }
    const resume: Resume = { key, at, off: resumeOff(), timer: null };
    state.resume = resume;
    if (!resume.off) {
      resume.timer = later(
        () => {
          if (state.resume !== resume || resume.off || resumeOff()) {
            return;
          }
          state.resume = null;
          paint();
          // The captured Metre session is the target even if the user has
          // since navigated elsewhere; a newer run or opt-out cancels it.
          void request(
            "chat.send",
            { sessionKey: key, message: "额度恢复了，接着做刚才没做完的。", idempotencyKey: uid() },
            30000,
          ).catch(() => toast("没接着做，请稍后手动重试"));
        },
        Math.max(0, at - Date.now()) + 20000,
      );
    }
    paint();
  }
  async function checkFailure(key: string) {
    const ticket = ++failureRev;
    pendingFailureKey = key;
    try {
      const f = rec(rec(await request("pinkie.model.failure", { sessionKey: key }, 10000)).failure);
      const at = Date.parse(str(f.resetAt));
      if (
        !disposed &&
        ticket === failureRev &&
        f.kind === "account" &&
        Number.isFinite(at) &&
        at > Date.now()
      ) {
        scheduleResume(key, at);
      }
    } catch {
      /* not eligible without a verified recovery time */
    }
  }
  function openLevel(btn: HTMLButtonElement) {
    const p = popup("menu", "放手程度", "menu");
    p.append(el("div", "pk-perm-pop__title", "放手程度"));
    for (const lv of APPROVAL_LEVELS) {
      const b = button("pk-perm-pop__item", "", () => {
        b.disabled = true;
        void setLevel(lv.id).then(
          () => {
            closeMenu(true);
            toast("放手程度：" + lv.name);
          },
          (err) => {
            b.disabled = false;
            toast("没改成：" + clip(safeError(err), 50));
          },
        );
      });
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(state.level === lv.id));
      b.append(el("span", "pk-perm-pop__name", lv.name));
      p.append(b);
    }
    place(p, btn);
    p.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }
  function detailRow(label: string, value: string) {
    const r = el("div", "pk-perm-pop__row");
    r.append(el("span", "pk-perm-pop__k", label), el("span", "pk-perm-pop__v", value || "—"));
    return r;
  }
  function openDetail(btn: HTMLButtonElement) {
    const p = popup("detail", "会话详情", "dialog");
    p.append(el("div", "pk-perm-pop__title", "会话详情"));
    const pc = planCounts(state.plan),
      u = state.usage ?? {},
      q = state.quota;
    const acts = el("div", "pk-perm-pop__acts");
    const name =
      APPROVAL_LEVELS.find((l) => l.id === state.level)?.name ??
      (state.level === "custom" ? "自定义" : "未知");
    const lv = button("pk-perm-pop__btn", "放手程度：" + name, () => openLevel(btn));
    lv.setAttribute("aria-haspopup", "menu");
    const plan = button("pk-perm-pop__btn", "先出方案：" + (state.planOn ? "开" : "关"), () => {
      plan.disabled = true;
      void togglePlan().then(() => {
        if (btn.isConnected && menu === p) {
          openDetail(btn);
        }
      });
    });
    plan.setAttribute("aria-pressed", String(state.planOn));
    plan.disabled = fails.has("先出方案");
    acts.append(lv, plan);
    if (state.planOn && pc.total) {
      acts.append(
        button("pk-perm-pop__btn pk-perm-pop__btn--go", "照这个方案做", () => {
          closeMenu(true);
          void approvePlan();
        }),
      );
    }
    p.append(acts);
    if (fails.size) {
      const b = el("div", "pk-perm-pop__fail");
      b.append(
        el(
          "span",
          "",
          [...fails]
            .map((k) => (k === "用量" ? "会话信息（模型、开始、令牌、花费）" : k))
            .join("、") + "没读到（网关没回）",
        ),
      );
      const retry = button("pk-perm-pop__btn", "重试", () => {
        retry.disabled = true;
        void refresh().then(() => {
          if (btn.isConnected && menu === p) {
            openDetail(btn);
          }
        });
      });
      b.append(retry);
      p.append(b);
    }
    if (pc.total) {
      const box = el("div", "pk-perm-pop__plan");
      box.append(
        el(
          "div",
          "pk-perm-pop__k",
          `计划 ${pc.done} / ${pc.total}` + (pc.now ? " · " + clip(pc.now, 28) : ""),
        ),
      );
      const bar = el("div", "pk-perm-bar");
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-label", "计划进度");
      bar.setAttribute("aria-valuemin", "0");
      bar.setAttribute("aria-valuemax", String(pc.total));
      bar.setAttribute("aria-valuenow", String(pc.done));
      const fill = el("i");
      fill.style.width = Math.round((pc.done / pc.total) * 100) + "%";
      bar.append(fill);
      box.append(bar);
      p.append(box);
    }
    const miss = (field: ReadName) => (fails.has(field) ? "没读到" : "");
    p.append(
      detailRow(
        "模型",
        miss("用量") || [str(u.provider), str(u.model)].filter(Boolean).join(" / "),
      ),
      detailRow(
        "开始",
        miss("用量") ||
          (Number.isFinite(number(u.firstActivity)) ? formatWhen(number(u.firstActivity)) : ""),
      ),
      detailRow("工作目录", miss("工作目录") || state.folder || "没绑文件夹"),
      detailRow(
        "本会话令牌",
        miss("用量") ||
          formatTokens(number(u.totalTokens)) +
            (Number.isFinite(number(u.input))
              ? `（读 ${formatTokens(number(u.input))} · 写 ${formatTokens(number(u.output))}）`
              : ""),
      ),
      detailRow(
        "本会话花费",
        miss("用量") ||
          formatMoney(number(u.totalCost)) +
            (Number.isFinite(number(u.totalCost)) ? "（估算）" : ""),
      ),
      detailRow(
        "额度",
        miss("额度") ||
          (q
            ? `${q.provider} ${q.label} 还剩 ${q.remaining}%` +
              (q.resetAt ? ` · ${formatWhen(Date.parse(q.resetAt))} 重置` : "")
            : "这个账号没给额度数据"),
      ),
    );
    const r = state.resume;
    if (r && r.key === state.key) {
      const box = el("div", "pk-perm-pop__resume");
      box.append(
        el(
          "span",
          "",
          `额度用完了，${formatWhen(r.at)} 恢复` + (r.off ? "（不自动接着做）" : "后自动接着做"),
        ),
      );
      box.append(
        button("pk-perm-pop__btn", r.off ? "到点自动接着做" : "不自动接着做", () => {
          if (state.resume !== r) {
            openDetail(btn);
            return;
          }
          if (r.off) {
            setResumeOff(false);
            scheduleResume(r.key, r.at);
          } else {
            setResumeOff(true);
            cancelResume(true);
          }
          openDetail(btn);
        }),
      );
      p.append(box);
    }
    place(p, btn);
    p.querySelector<HTMLElement>("button")?.focus();
  }
  function openMore(btn: HTMLButtonElement) {
    if (menu?.classList.contains("pk-perm-pop--more")) {
      closeMenu(true);
      return;
    }
    const p = popup("more", "更多", "menu");
    const detail = button("pk-perm-pop__item", "会话详情 / 权限与额度", () => openDetail(btn));
    detail.setAttribute("role", "menuitem");
    const star = button("pk-perm-pop__item", "✦ 极致思考", () => {
      // Metre intentionally hides the legacy button in favour of this menu.
      // Do not confuse the native collaboration compatibility marker with it.
      const legacy = doc.querySelector<HTMLButtonElement>(
        ".agent-chat__composer-actions button.laolao-deep-think-btn:not([data-native-deep-think]):not(:disabled)",
      );
      const t =
        legacy ??
        doc.querySelector<HTMLButtonElement>(
          ".agent-chat__composer-actions button.pinkie-deep-think__btn:not(:disabled)",
        );
      closeMenu();
      t?.click();
      const pop = t
        ? doc.querySelector<HTMLElement>(
            legacy ? ".laolao-deep-think-menu" : "#pinkie-deep-think-menu",
          )
        : null;
      if (pop) {
        const a = btn.getBoundingClientRect(),
          r = pop.getBoundingClientRect(),
          width = legacy ? win.innerWidth : doc.documentElement.clientWidth;
        pop.style.left = Math.max(10, Math.min(a.right - r.width, width - r.width - 10)) + "px";
        pop.style.top = Math.max(10, a.top - r.height - 8) + "px";
      }
    });
    star.setAttribute("role", "menuitem");
    p.append(detail, star);
    place(p, btn);
    detail.focus();
  }
  let hasChips = false;
  function paint() {
    if (disposed) {
      return;
    }
    const metre = isMetre();
    if (!metre && !hasChips && !anchor) {
      return;
    }
    const controls = doc.querySelector(CONTROL_SELECTOR);
    if (anchor && !anchor.isConnected) {
      closeMenu();
    }
    const old = controls?.querySelector<HTMLElement>(":scope > .pk-perm-chips");
    if (!controls || !metre) {
      if (hasChips) {
        hasChips = false;
        doc.querySelectorAll(".pk-perm-chips[data-native-metre-perm]").forEach((n) => n.remove());
      }
      closeMenu();
      return;
    }
    if (old && !old.hasAttribute("data-native-metre-perm")) {
      return;
    }
    hasChips = true;
    const model = controls.querySelector<HTMLElement>(":scope > .chat-composer-model-control");
    const name =
      model
        ?.querySelector(".pinkie-trigger-label, .chat-controls__inline-select-label")
        ?.textContent?.trim() ?? "";
    if (model && model.title !== name) {
      model.title = name;
    }
    let b = old?.querySelector<HTMLButtonElement>(".pk-perm-chip--stat");
    if (!b) {
      const box = el("span", "pk-perm-chips");
      box.dataset.nativeMetrePerm = "";
      b = button("pk-eng-chip pk-perm-chip pk-perm-chip--stat", "", () => openMore(b!));
      b.append(el("span", "pk-eng-chip__name", "⋯"));
      b.setAttribute("aria-haspopup", "menu");
      b.setAttribute("aria-expanded", "false");
      box.append(b);
      controls.append(box);
    }
    const pc = planCounts(state.plan),
      q = state.quota,
      r = state.resume;
    const status =
      r?.key === state.key
        ? `${formatWhen(r.at)} 恢复`
        : fails.size
          ? "没读到"
          : [pc.total ? `计划 ${pc.done} / ${pc.total}` : "", q ? `额度 ${q.remaining}%` : ""]
              .filter(Boolean)
              .join(" · ");
    const label = "更多操作" + (status ? "：" + status : "");
    if (b.getAttribute("aria-label") !== label) {
      b.setAttribute("aria-label", label);
    }
    if (b.dataset.pinkieTooltip !== label) {
      b.dataset.pinkieTooltip = label;
    }
    const tone =
      quotaStatusTone(q?.remaining) || (r?.key === state.key || fails.size ? "warn" : "");
    if (tone && b.dataset.tone !== tone) {
      b.dataset.tone = tone;
    } else if (!tone && b.hasAttribute("data-tone")) {
      delete b.dataset.tone;
    }
  }
  let titled = false;
  const toldIds = new Set<string>();
  function clearTitle() {
    if (titled && doc.title.startsWith("? ")) {
      doc.title = doc.title.slice(2);
    }
    titled = false;
  }
  function notifyAsk(id: string, key: string, command: string) {
    if (!METRE.test(key) || disposed) {
      return;
    }
    const rn = target[NOTIFY_KEY] as NotifyDecider | undefined;
    if (!rn?.decide || (id && toldIds.has(id))) {
      return;
    }
    if (id) {
      toldIds.add(id);
      if (toldIds.size > 200) {
        const first = toldIds.values().next().value;
        if (first) {
          toldIds.delete(first);
        }
      }
    }
    const plan = rn.decide({
      outcome: "ask",
      isVisible: !doc.hidden,
      isCurrent: key === currentKey(),
      durationMs: 0,
      prefs: rn.prefs,
      notify: rn.notify,
    });
    if (plan.title && !doc.title.startsWith("? ")) {
      doc.title = "? " + doc.title.replace(/^[✓!?] /, "");
      titled = true;
    }
    const webkit = target.webkit as Webkit | undefined,
      native = (target.pywebview as { api?: NativeApi } | undefined)?.api;
    if (plan.attention) {
      try {
        webkit?.messageHandlers?.laolaoWindowControl?.postMessage?.({
          action: "attention",
          kind: "ask",
        });
      } catch {
        /* native bridge unavailable */
      }
      try {
        native?.request_attention?.("ask");
      } catch {
        /* native bridge unavailable */
      }
    }
    if (plan.system) {
      const title = sessionName(key);
      const body = command ? "要跑一条命令，等你批：" + clip(command, 40) : "Metre 在等你批一下";
      try {
        const handler = webkit?.messageHandlers?.pinkieNotify;
        if (handler?.postMessage) {
          // Native WebKit message handler, not window.postMessage.
          const post = handler.postMessage.bind(handler);
          post({ title, body, sessionKey: key });
        } else if (native?.notify) {
          native.notify({ title, body, sessionKey: key });
        } else {
          const Notify = target.Notification as typeof Notification | undefined;
          if (typeof Notify === "function" && Notify.permission === "granted") {
            const n = new Notify(title, { body, tag: "pinkie-approval-" + key });
            n.addEventListener("click", () => {
              win.focus();
              sidebar()?.navigateSession?.(key);
            });
          }
        }
      } catch {
        /* notification failures cannot change approvals */
      }
    }
  }
  // The native approval component's existing legacy-ownership check sees
  // PinkieMetrePerm, so keep the P1/P4 presentation via its own explicit
  // callback. Do not send an approval RPC independently of that component.
  let snapSheet: CSSStyleSheet | null = null;
  function snapModal(card: HTMLElement) {
    const modal = card.closest("openclaw-modal-dialog");
    const shadow = modal?.shadowRoot;
    if (!modal || !shadow) {
      return;
    }
    if (!isMetre()) {
      modal.removeAttribute("data-pk-snap");
      return;
    }
    try {
      if (!snapSheet) {
        snapSheet = new CSSStyleSheet();
        snapSheet.replaceSync(
          ":host([data-pk-snap]) dialog { inset: 0; height: fit-content; margin: auto; transform: none; }",
        );
      }
      if (!shadow.adoptedStyleSheets.includes(snapSheet)) {
        shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, snapSheet];
      }
      if (!modal.hasAttribute("data-pk-snap")) {
        modal.setAttribute("data-pk-snap", "");
      }
    } catch {
      // Browsers without constructable stylesheets preserve the native dialog.
    }
  }
  function paintApproval() {
    const card = doc.querySelector<HTMLElement>(APPROVAL_SELECTOR);
    if (!card) {
      return;
    }
    snapModal(card);
    const host = card.closest("openclaw-exec-approval") as
      | (Element & {
          props?: {
            queue?: readonly ExecApprovalRequest[];
            onDecideFor?: (id: string, decision: ExecApprovalDecision) => void | Promise<void>;
          };
        })
      | null;
    // The native dialog already localizes its expiry text. A legacy alias left
    // on a reused subtitle would mask that live text with a stale pseudo-element.
    const subtitle = card.querySelector<HTMLElement>(".exec-approval-sub");
    if (subtitle?.hasAttribute("data-pk-zh")) {
      delete subtitle.dataset.pkZh;
    }
    const title = card.querySelector<HTMLElement>(".exec-approval-title"),
      own = card.querySelector<HTMLElement>(":scope > .pk-perm-q[data-native-metre-perm]");
    if (!isMetre()) {
      own?.remove();
      if (title?.hasAttribute("data-pk-title")) {
        delete title.dataset.pkTitle;
      }
      return;
    }
    const queue = host?.props?.queue ?? [];
    if (title && queue[0]) {
      const t = metreApprovalTitle(queue[0]);
      if (title.dataset.pkTitle !== t) {
        title.dataset.pkTitle = t;
      }
    }
    if (!host?.props?.onDecideFor || queue.length < 2) {
      own?.remove();
      return;
    }
    const rest = queue.slice(1),
      sig = rest.map((x) => x.id + ":" + metreRowDecisions(x).join(",")).join("|");
    if (
      own?.dataset.sig === sig ||
      card.querySelector(":scope > .pk-perm-q:not([data-native-metre-perm])")
    ) {
      return;
    }
    const box = el("section", "pk-perm-q");
    box.dataset.nativeMetrePerm = "";
    box.dataset.sig = sig;
    box.setAttribute("aria-label", "其余在等你批的");
    box.append(el("div", "pk-perm-q__head", `还有 ${rest.length} 处在等你批`));
    for (const item of rest) {
      const row = el("div", "pk-perm-q__row"),
        info = el("div", "pk-perm-q__info"),
        acts = el("div", "pk-perm-q__acts");
      const cmd = el("code", "pk-perm-q__cmd", clip(metreRowFullText(item), 80));
      cmd.title = metreRowFullText(item);
      info.append(cmd);
      if (item.request.sessionKey) {
        info.append(el("span", "pk-perm-q__who", sessionName(item.request.sessionKey)));
      }
      for (const d of metreRowDecisions(item)) {
        if (d !== "allow-once" && d !== "deny") {
          continue;
        }
        acts.append(
          button(
            "pk-perm-q__btn" + (d === "allow-once" ? " pk-perm-q__btn--yes" : ""),
            d === "allow-once" ? "允许一次" : "拒绝",
            () => {
              const decide = host.props?.onDecideFor;
              if (!decide) {
                return;
              }
              for (const b of acts.querySelectorAll("button")) {
                b.disabled = true;
              }
              void Promise.resolve()
                .then(() => decide(item.id, d))
                .then(
                  () =>
                    acts.replaceChildren(
                      el("span", "pk-perm-q__done", d === "deny" ? "已拒绝" : "已允许"),
                    ),
                  (err) => {
                    for (const b of acts.querySelectorAll("button")) {
                      b.disabled = false;
                    }
                    // Keep a diagnostic for the failed decision without logging
                    // the gateway error, command, approval ID or session details.
                    console.warn("[pinkie-metre-perm] approval decision failed");
                    row.dataset.error = "没批成：" + clip(safeError(err), 40);
                  },
                );
            },
          ),
        );
      }
      row.append(info, acts);
      box.append(row);
    }
    if (own) {
      own.replaceWith(box);
    } else {
      card.querySelector(".exec-approval-actions")?.before(box);
    }
  }
  function handleGateway(e: Event) {
    const detail = rec((e as CustomEvent).detail),
      name = str(detail.event),
      p = rec(detail.payload),
      data = rec(p.data);
    if (/^(?:exec|plugin)\.approval\.(?:requested|resolved)$/.test(name)) {
      later(paintApproval, 30);
      const r = rec(p.request);
      const key = str(r.sessionKey) || str(p.sessionKey);
      if (name.endsWith("requested")) {
        notifyAsk(str(p.id), key, str(r.command));
      }
      return;
    }
    const key = str(p.sessionKey);
    if (!METRE.test(key)) {
      return;
    }
    if (
      (name === "agent" || name === "session.tool") &&
      p.stream === "tool" &&
      /plan_update|update_plan/.test(str(data.name) || str(data.toolName)) &&
      key === currentKey()
    ) {
      later(() => void refresh(["计划"]), 300);
    }
    if (name === "agent" && p.stream === "lifecycle" && data.phase === "start") {
      if (pendingFailureKey === key) {
        ++failureRev;
      }
      if (state.resume?.key === key) {
        cancelResume();
      }
    }
    if (name === "chat" && p.state === "error") {
      void checkFailure(key);
    }
    if (name === "chat" && p.state === "final" && key === currentKey()) {
      later(() => void refresh(["用量", "工作目录"]), 600);
    }
  }
  const domWatch = rec(target.Pinkie).domWatch as Partial<DomWatchApi> | undefined;
  const api = Object.freeze({
    refresh,
    paint,
    fit: () => {},
    paintApproval,
    setLevel,
    levelOf,
    LEVELS: APPROVAL_LEVELS,
    scheduleResume,
    notifyAsk,
    snapshot: () => ({
      ...structuredClone({ ...state, resume: null }),
      resume: state.resume
        ? {
            key: state.resume.key,
            at: state.resume.at,
            off: state.resume.off,
            armed: state.resume.timer !== null,
          }
        : null,
    }),
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      ++generation;
      ++failureRev;
      abort.abort();
      watch?.disconnect();
      poll?.stop();
      for (const t of timeouts) {
        win.clearTimeout(t);
      }
      timeouts.clear();
      state.resume = null;
      closeMenu();
      clearTitle();
      doc.querySelectorAll("[data-native-metre-perm]").forEach((n) => n.remove());
      doc.querySelectorAll("[data-pk-snap]").forEach((n) => n.removeAttribute("data-pk-snap"));
      doc
        .querySelectorAll(".exec-approval-title[data-pk-title]")
        .forEach((n) => n.removeAttribute("data-pk-title"));
      if (target.PinkieMetrePerm === api) {
        delete target.PinkieMetrePerm;
      }
    },
  });
  target.PinkieMetrePerm = api;
  doc.addEventListener(
    "visibilitychange",
    () => {
      if (!doc.hidden) {
        clearTitle();
      }
    },
    eventOptions,
  );
  doc.addEventListener(
    "pointerdown",
    (e) => {
      const t = e.target;
      if (menu && t instanceof Element && !menu.contains(t) && !t.closest(".pk-perm-chip")) {
        closeMenu();
      }
    },
    { ...eventOptions, capture: true },
  );
  doc.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && menu) {
        closeMenu(true);
        e.stopPropagation();
        e.preventDefault();
      }
    },
    { ...eventOptions, capture: true },
  );
  win.addEventListener("pinkie:gateway-event", handleGateway, eventOptions);
  for (const name of ["pinkie:run-view", "pinkie:composer-chips"]) {
    win.addEventListener(name, paint, eventOptions);
  }
  for (const name of [
    "pinkie:session-selected",
    "laolao:modechange",
    "pinkie:sidebar-gateway-ready",
  ]) {
    win.addEventListener(
      name,
      () => {
        closeMenu();
        void refresh();
        paintApproval();
      },
      eventOptions,
    );
  }
  win.addEventListener("resize", () => closeMenu(), eventOptions);
  const watch = domWatch?.watch?.(
    null,
    () => {
      paint();
      paintApproval();
    },
    { always: true, immediate: true },
  );
  const poll = domWatch?.poll?.(() => {
    if (isMetre()) {
      void refresh(["额度"]);
    }
  }, 5 * 60_000);
  paint();
  paintApproval();
  later(() => void refresh(), 600);
  return api;
}

/**
 * The existing metre-perm barrel is already on the app entry chain. The
 * shared boot registry's exact filename order is protected by another owner;
 * no extra registry entry is required. Defer until the app and shared
 * observer are available (and the head injection has had a chance to claim
 * the legacy slot). Pure helper imports outside the app remain inert.
 */
export function bootMetrePerm(target: Target = globalThis as unknown as Target): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  const run = () => {
    const watch = rec(rec(target.Pinkie).domWatch).watch;
    if (doc.querySelector("openclaw-app") && typeof watch === "function") {
      installMetrePerm(target);
    }
  };
  if (doc.readyState !== "complete") {
    doc.addEventListener("DOMContentLoaded", run, { once: true });
  }
  if (doc.readyState !== "loading") {
    queueMicrotask(run);
  }
}
