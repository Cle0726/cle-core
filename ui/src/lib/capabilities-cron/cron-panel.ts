// 从 legacy /Users/Admin/pinkie-mac/tmp-src/cap-cron.js 迁移而来的「定时任务」设置面板。
// 纯函数部分（无 DOM、无副作用）与源片段逐字一致。

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

const ZONE_NAME: Record<string, string> = {
  "America/Los_Angeles": "洛杉矶时间",
  "America/New_York": "纽约时间",
  "Asia/Shanghai": "北京时间",
  "Asia/Hong_Kong": "香港时间",
  "Asia/Taipei": "台北时间",
  "Asia/Tokyo": "东京时间",
  "Europe/London": "伦敦时间",
  UTC: "UTC",
};

const CHANNEL: Record<string, string> = {
  "openclaw-weixin": "微信",
  feishu: "飞书",
  qqbot: "QQ",
  last: "最近聊天的地方",
};

const MODES: Array<[string, string]> = [
  ["main", "唠嗑"],
  ["project", "项目"],
  ["thinking", "想法"],
  ["learning", "学习"],
  ["unrestricted", "无限制"],
];

/** 两位补零。 */
export function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** `HH:MM`。 */
export function clock(ms: number): string {
  const d = new Date(ms);
  return pad(d.getHours()) + ":" + pad(d.getMinutes());
}

/** 相对日期文案：今天/明天/昨天/「M月D日」+ 时间。 */
export function when(ms: number): string {
  if (!ms) {
    return "";
  }
  const d = new Date(ms);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - today.getTime()) / 864e5);
  const day =
    days === 0
      ? "今天"
      : days === 1
        ? "明天"
        : days === -1
          ? "昨天"
          : d.getMonth() + 1 + "月" + d.getDate() + "日";
  return day + " " + clock(ms);
}

/** 时区显示名映射，未命中返回原 tz。 */
export function zoneName(tz: string): string {
  return ZONE_NAME[tz] || tz;
}

export type ScheduleKind = "every" | "at" | "cron" | string;

export type JobScheduleEvery = { kind: "every"; everyMs: number };
export type JobScheduleAt = { kind: "at"; at: string };
export type JobScheduleCron = { kind: "cron"; expr: string; tz?: string; staggerMs?: number };
export type JobSchedule =
  | JobScheduleEvery
  | JobScheduleAt
  | JobScheduleCron
  | { kind?: string; expr?: string }
  | undefined;

export type DescribedSchedule = { big: string; small: string; mono?: boolean };

export type CronJobLike = {
  id?: string;
  schedule?: JobSchedule;
};

/** 把 job 的 schedule 描述成人类可读文案，与源片段逐字一致。 */
export function describeSchedule(job: CronJobLike): DescribedSchedule {
  const s: JobSchedule = job.schedule || ({} as JobSchedule);
  if (s && (s as { kind?: string }).kind === "every") {
    const everyMs = (s as JobScheduleEvery).everyMs;
    const min = Math.round(everyMs / 60000);
    return { big: min % 60 === 0 ? min / 60 + " 小时" : min + " 分钟", small: "每隔" };
  }
  if (s && (s as { kind?: string }).kind === "at") {
    const at = Date.parse((s as JobScheduleAt).at);
    return { big: clock(at), small: when(at).split(" ")[0] + " · 一次" };
  }
  const expr = (s as { expr?: string })?.expr;
  const m = String(expr || "").match(/^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6](?:,[0-6])*)$/);
  if (m) {
    const days =
      m[3] === "*"
        ? "每天"
        : "每周" +
          m[3]
            .split(",")
            .map((d) => WEEK[Number(d)])
            .join("、");
    return { big: pad(Number(m[2])) + ":" + pad(Number(m[1])), small: days };
  }
  return { big: "自定义", small: expr || "", mono: true };
}

export type BuildScheduleKind = "daily" | "weekly" | "every" | "once" | "cron";

export type BuildScheduleForm = {
  kind: BuildScheduleKind;
  everyAmount: string;
  everyUnit: "m" | "h";
  onceValue: string;
  tz: string;
  defaultTz: string;
  cronExpr: string;
  time: string;
  days: string[];
};

export type BuiltSchedule = JobScheduleEvery | JobScheduleAt | JobScheduleCron;

/** 原 `schedule()` 的 payload 构造，与源片段行为一致。 */
export function buildSchedule(form: BuildScheduleForm): BuiltSchedule {
  const k = form.kind;
  if (k === "every") {
    const n = Number(form.everyAmount);
    const min = form.everyUnit === "h" ? n * 60 : n;
    if (!Number.isFinite(min) || min < 1 || min > 525600) {
      throw new Error("间隔填 1 分钟到 1 年之间。");
    }
    return { kind: "every", everyMs: Math.round(min * 60000) };
  }
  if (k === "once") {
    const at = new Date(form.onceValue);
    if (!Number.isFinite(at.getTime()) || at.getTime() <= Date.now()) {
      throw new Error("选一个还没到的时间。");
    }
    return { kind: "at", at: at.toISOString() };
  }
  const zoneValue = form.tz.trim() || form.defaultTz;
  try {
    void new Intl.DateTimeFormat("zh-CN", { timeZone: zoneValue });
  } catch {
    throw new Error("这个时区认不出来，例如 Asia/Shanghai。");
  }
  if (k === "cron") {
    if (!/^\S+( \S+){4}$/.test(form.cronExpr.trim())) {
      throw new Error("时间表达式是 5 段：分 时 日 月 周。");
    }
    return { kind: "cron", expr: form.cronExpr.trim(), tz: zoneValue, staggerMs: 0 };
  }
  const [h, m] = form.time.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) {
    throw new Error("选一下几点。");
  }
  const dow = k === "weekly" ? form.days.toSorted().join(",") : "*";
  return { kind: "cron", expr: `${m} ${h} * * ${dow}`, tz: zoneValue, staggerMs: 0 };
}

/* ── 显式 DI 面板 ── */

export type RequestFn = (
  name: string,
  params?: Record<string, unknown>,
  timeout?: number,
) => Promise<unknown>;

export type CronPanelDeps = {
  doc: Document;
  request: RequestFn;
  zone?: string;
  toast?: (msg: string) => void;
};

export type CronPanelHandle = {
  mount(parent: Element): void;
  dispose(): void;
};

type ChoiceEntry = [string, string, string?];

type ChoicesHandle<T> = {
  get(): T;
  set(v: T): void;
  wrap: HTMLElement;
};

const S = "pinkie-user-settings__";
const SVG_NS = "http://www.w3.org/2000/svg";
const PAGE_ICON_PATHS: Record<string, string> = {
  alarm: "M4 13a8 8 0 1 0 16 0 8 8 0 1 0-16 0ZM12 9v4l3 2M3 6l4-3m10 0 4 3",
};

function putPageIcon(doc: Document, host: Element, name: string): void {
  const putIcon = (
    doc.defaultView as {
      Pinkie?: { pageTools?: { putIcon?: (target: Element, icon: string) => void } };
    } | null
  )?.Pinkie?.pageTools?.putIcon;
  if (typeof putIcon === "function") {
    putIcon(host, name);
    return;
  }
  const pathData = PAGE_ICON_PATHS[name];
  if (!pathData) {
    host.textContent = name;
    return;
  }
  const svg = doc.createElementNS(SVG_NS, "svg");
  const path = doc.createElementNS(SVG_NS, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "pinkie-page-mark");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", pathData);
  svg.append(path);
  host.append(svg);
}

type TemplateTuple = [
  string,
  string,
  { text: string; kind: string; time: string; days?: string[] },
];

const TEMPLATES: TemplateTuple[] = [
  [
    "早上的天气",
    "每天早上 8 点",
    { text: "查一下今天的天气，告诉我要不要带伞、穿什么。", kind: "daily", time: "08:00" },
  ],
  [
    "周一的待办",
    "每周一 9 点",
    {
      text: "整理上周没做完的事和这周要注意的安排，列成清单。",
      kind: "weekly",
      time: "09:00",
      days: ["1"],
    },
  ],
  [
    "睡前小结",
    "每晚 10 点",
    { text: "帮我回顾今天聊过的事，挑出值得记住的三件。", kind: "daily", time: "22:00" },
  ],
];

/** 创建「定时任务」设置面板。 */
export function createCronPanel(deps: CronPanelDeps): CronPanelHandle {
  const { doc, request } = deps;
  const zone =
    deps.zone || Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Los_Angeles";
  let disposed = false;

  const node = (tag: string, cls?: string, text?: string): HTMLElement => {
    const n = doc.createElement(tag);
    if (cls) {
      n.className = cls;
    }
    if (text != null) {
      n.textContent = text;
    }
    return n;
  };

  function button(
    label: string,
    fn?: (() => Promise<void> | void) | null,
    kind = "",
  ): HTMLButtonElement {
    const b = node(
      "button",
      S + "button" + (kind ? " " + S + "button--" + kind : ""),
      label,
    ) as HTMLButtonElement;
    b.type = "button";
    if (fn) {
      b.addEventListener("click", async () => {
        if (disposed || b.disabled) {
          return;
        }
        b.disabled = true;
        try {
          await fn();
        } finally {
          b.disabled = false;
        }
      });
    }
    return b;
  }

  function textButton(label: string, fn?: (() => Promise<void> | void) | null): HTMLButtonElement {
    const b = node("button", "pk-cap__link", label) as HTMLButtonElement;
    b.type = "button";
    if (fn) {
      b.addEventListener("click", async () => {
        if (disposed || b.disabled) {
          return;
        }
        b.disabled = true;
        try {
          await fn();
        } finally {
          b.disabled = false;
        }
      });
    }
    return b;
  }

  function choices<T extends string | string[]>(
    parent: Element,
    entries: ChoiceEntry[],
    value: T,
    onPick?: ((v: T) => void) | null,
    multi = false,
  ): ChoicesHandle<T> {
    const wrap = node("div", S + "segments " + S + "segments--wrap pk-cap__choices");
    parent.append(wrap);
    let current: Set<string> | string = multi ? new Set(value as string[]) : (value as string);
    const nodes = entries.map(([id, label, sub]) => {
      const b = node("button", S + "choice") as HTMLButtonElement;
      b.type = "button";
      b.dataset.id = id;
      b.append(node("span", "", label));
      if (sub) {
        b.append(node("small", "pk-cap__choice-sub", sub));
      }
      b.addEventListener("click", () => {
        if (multi) {
          const set = current as Set<string>;
          if (set.has(id)) {
            if (set.size > 1) {
              set.delete(id);
            }
          } else {
            set.add(id);
          }
        } else {
          current = id;
        }
        paint();
        onPick?.((multi ? [...(current as Set<string>)] : current) as T);
      });
      wrap.append(b);
      return b;
    });
    const paint = () =>
      nodes.forEach((b) => {
        const on = multi ? (current as Set<string>).has(b.dataset.id!) : b.dataset.id === current;
        b.classList.toggle("is-selected", on);
        b.setAttribute("aria-pressed", String(on));
      });
    paint();
    return {
      get: () => (multi ? ([...(current as Set<string>)] as T) : (current as T)),
      set(v: T) {
        current = multi ? new Set(v as string[]) : (v as string);
        paint();
      },
      wrap,
    };
  }

  function line(parent: Element, title: string, hint?: string): HTMLElement {
    const rowEl = node("div", "pk-cap__line");
    parent.append(rowEl);
    const label = node("div", "pk-cap__line-label");
    label.append(node("span", "", title));
    if (hint) {
      label.append(node("small", "", hint));
    }
    const body = node("div", "pk-cap__line-body");
    rowEl.append(label, body);
    return body;
  }

  function input(
    parent: Element,
    type = "text",
    value = "",
    placeholder = "",
  ): HTMLInputElement | HTMLTextAreaElement {
    const i = node(type === "textarea" ? "textarea" : "input", "pk-cap__input") as
      | HTMLInputElement
      | HTMLTextAreaElement;
    if (type !== "textarea") {
      (i as HTMLInputElement).type = type;
    } else {
      (i as HTMLTextAreaElement).rows = 3;
    }
    i.value = value;
    if (placeholder) {
      i.placeholder = placeholder;
    }
    parent.append(i);
    return i;
  }

  function card(parent: Element, icon: string, title: string, hint: string): HTMLElement {
    const s = node("section", S + "card pk-cap");
    const h = node("header", S + "card-header");
    const ic = node("span", S + "icon");
    putPageIcon(doc, ic, icon);
    ic.setAttribute("aria-hidden", "true");
    h.append(ic, node("h3", S + "card-title", title));
    s.append(h, node("p", S + "card-hint", hint));
    parent.append(s);
    return s;
  }

  function status(parent: Element): HTMLElement {
    const n = node("p", S + "status pk-cap__status");
    n.setAttribute("aria-live", "polite");
    parent.append(n);
    return n;
  }

  const say = (n: HTMLElement, message?: string | null, kind = "") => {
    n.textContent = message || "";
    n.dataset.state = kind;
  };

  const attempt =
    <A extends unknown[]>(s: HTMLElement, fn: (...args: A) => Promise<void>, busy = "正在处理…") =>
    async (...args: A) => {
      say(s, busy, "busy");
      try {
        await fn(...args);
      } catch (error) {
        say(s, (error instanceof Error && error.message) || "没有完成，再试一次。", "error");
      }
    };

  function confirmInline(
    rowEl: HTMLElement,
    text: string,
    yes: string,
    onYes: () => Promise<void> | void,
  ): void {
    rowEl.querySelector(".pk-cap__confirm")?.remove();
    const box = node("div", "pk-cap__confirm");
    box.append(node("span", "", text));
    const no = textButton("算了", () => box.remove());
    box.append(button(yes, onYes, "small"), no);
    rowEl.append(box);
    no.focus();
  }

  function toggle(
    on: boolean,
    label: string,
    fn: (next: boolean) => Promise<void>,
  ): HTMLButtonElement {
    const t = node("button", "pk-cap__switch") as HTMLButtonElement;
    t.type = "button";
    t.setAttribute("role", "switch");
    t.setAttribute("aria-checked", String(on));
    t.setAttribute("aria-label", label);
    t.append(node("i"));
    t.addEventListener("click", async () => {
      if (disposed || t.disabled) {
        return;
      }
      t.disabled = true;
      try {
        await fn(!on);
      } finally {
        t.disabled = false;
      }
    });
    return t;
  }

  type Target = { channel: string; to: string; tail?: string; at?: number; accountId?: string };
  type DeliveryStatus = { mode: string; channel?: string; to?: string; accountId?: string };
  type JobPayload = { kind?: string; message?: string };
  type JobState = { nextRunAtMs?: number; lastRunAtMs?: number; lastStatus?: string };
  type Job = {
    id: string;
    name?: string;
    displayName?: string;
    description?: string;
    agentId?: string;
    enabled?: boolean;
    schedule?: JobSchedule;
    delivery?: DeliveryStatus;
    payload?: JobPayload;
    state?: JobState;
  };

  type CronRunEntry = {
    status?: string;
    runAtMs?: number;
    ts?: number;
    startedAtMs?: number;
    error?: string;
    summary?: string;
  };
  type CronRunsResult = { entries?: CronRunEntry[] };
  type CronListResult = { jobs?: Job[] };
  type CronStatusResult = { enabled?: boolean };
  type CronTargetsResult = { targets?: Target[] };

  let box!: HTMLElement;
  let list!: HTMLElement, sheet!: HTMLElement, bar!: HTMLElement, out!: HTMLElement;
  let editing: string | null = null;
  let targets: Target[] = [];
  let jobsCache: Job[] = [];
  let loaded = false;

  let what!: HTMLTextAreaElement;
  let kind!: ChoicesHandle<string>;
  let detail!: HTMLElement;
  let daysChoice!: ChoicesHandle<string[]>;
  let timeInput!: HTMLInputElement;
  let everyRow!: HTMLElement;
  let everyInput!: HTMLInputElement;
  let unit!: ChoicesHandle<string>;
  let onceInput!: HTMLInputElement;
  let exprInput!: HTMLInputElement;
  let tzRow!: HTMLElement;
  let tzText!: HTMLElement;
  let tzInput!: HTMLInputElement;
  let tzEdit!: HTMLButtonElement;
  let who!: ChoicesHandle<string>;
  let pushBody!: HTMLElement;
  let push!: ChoicesHandle<string>;
  let manual!: HTMLElement;
  let manualChannel!: ChoicesHandle<string>;
  let manualTo!: HTMLInputElement;
  let nameInput!: HTMLInputElement;
  let actions!: HTMLElement;
  let sheetStatus!: HTMLElement;

  function init(): void {
    box = card(
      doc.createDocumentFragment() as unknown as Element,
      "alarm",
      "定时任务",
      "让碧琪按时去做一件事，做完把结果推给你。也可以直接在聊天里说「每天早上 8 点把天气发我飞书」。",
    );
    box.id = "pinkie-schedules";
    list = node("div", "pk-cap__list");
    sheet = node("div", "pk-cap__sheet");
    bar = node("div", "pk-cap__bar");
    out = status(box);
    sheet.hidden = true;

    what = input(
      line(sheet, "要碧琪做什么"),
      "textarea",
      "",
      "例如：查一下今天的天气，告诉我要不要带伞。",
    ) as HTMLTextAreaElement;
    const whenBody = line(sheet, "什么时候");
    kind = choices(
      whenBody,
      [
        ["daily", "每天"],
        ["weekly", "每周"],
        ["every", "每隔一段时间"],
        ["once", "只一次"],
        ["cron", "自定义"],
      ],
      "daily",
      () => fields(),
    );
    detail = node("div", "pk-cap__when");
    whenBody.append(detail);
    daysChoice = choices(
      detail,
      WEEK.map((d, i) => [String(i), "周" + d] as ChoiceEntry)
        .slice(1)
        .concat([["0", "周日"]]),
      ["1"],
      null,
      true,
    );
    timeInput = input(detail, "time", "08:00") as HTMLInputElement;
    everyRow = node("div", "pk-cap__inline");
    detail.append(everyRow);
    everyInput = input(everyRow, "number", "30") as HTMLInputElement;
    everyInput.min = "1";
    everyInput.max = "1440";
    unit = choices(
      everyRow,
      [
        ["m", "分钟"],
        ["h", "小时"],
      ],
      "m",
    );
    onceInput = input(detail, "datetime-local") as HTMLInputElement;
    exprInput = input(detail, "text", "0 8 * * *", "分 时 日 月 周") as HTMLInputElement;
    exprInput.classList.add("pk-cap__mono");
    tzRow = node("div", "pk-cap__tz");
    detail.append(tzRow);
    tzText = node("span");
    tzInput = input(tzRow, "text", zone) as HTMLInputElement;
    tzInput.hidden = true;
    tzEdit = textButton("换时区", () => {
      tzInput.hidden = false;
      tzEdit.hidden = true;
      tzInput.focus();
    });
    tzRow.prepend(tzText);
    tzRow.append(tzEdit);
    who = choices(
      line(sheet, "交给谁做", "用哪个模式的碧琪"),
      MODES as unknown as ChoiceEntry[],
      "main",
    );
    pushBody = line(sheet, "做完推送到");
    push = choices(pushBody, [["none", "不推送"]], "none", () => fields());
    manual = node("div", "pk-cap__inline pk-cap__manual");
    pushBody.append(manual);
    manualChannel = choices(
      manual,
      [
        ["openclaw-weixin", "微信"],
        ["feishu", "飞书"],
        ["qqbot", "QQ"],
      ],
      "openclaw-weixin",
    );
    manualTo = input(manual, "text", "", "对方的账号 ID") as HTMLInputElement;
    manualTo.classList.add("pk-cap__mono");
    nameInput = input(
      line(sheet, "起个名字", "可以不填"),
      "text",
      "",
      "不填就用要做的事开头几个字",
    ) as HTMLInputElement;
    actions = node("div", "pk-cap__actions");
    sheetStatus = status(sheet);
    sheet.append(actions);

    tzInput.addEventListener("input", fields);
  }

  function pushChoices(selected: string): void {
    const entries: ChoiceEntry[] = [["none", "不推送", "只留在任务记录里"]];
    for (const t of targets) {
      entries.push([
        t.channel + "|" + t.to,
        CHANNEL[t.channel] || t.channel,
        "尾号 " + t.tail + (t.at ? " · " + when(t.at).split(" ")[0] + "聊过" : ""),
      ]);
    }
    entries.push(["last", "最近聊天的地方"], ["manual", "其他…"]);
    push.wrap.remove();
    push = choices(
      pushBody,
      entries,
      entries.some(([id]) => id === selected) ? selected : "none",
      () => fields(),
    );
    pushBody.prepend(push.wrap);
  }

  function fields(): void {
    const k = kind.get();
    daysChoice.wrap.hidden = k !== "weekly";
    timeInput.hidden = !["daily", "weekly"].includes(k);
    everyRow.hidden = k !== "every";
    onceInput.hidden = k !== "once";
    exprInput.hidden = k !== "cron";
    tzRow.hidden = !["daily", "weekly", "cron"].includes(k);
    tzText.textContent = "按" + zoneName(tzInput.value.trim() || zone);
    manual.hidden = push.get() !== "manual";
  }

  function openSheet(job: Job | null, template?: TemplateTuple[2]): void {
    editing = job?.id || null;
    say(sheetStatus, "");
    what.value = job?.payload?.message || template?.text || "";
    nameInput.value = job ? job.displayName || job.name || "" : "";
    who.set(job?.agentId || "main");
    tzInput.value = (job?.schedule as JobScheduleCron | undefined)?.tz || zone;
    tzInput.hidden = true;
    tzEdit.hidden = false;
    const s = job?.schedule;
    const m =
      s?.kind === "cron" &&
      String(s.expr).match(/^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6](?:,[0-6])*)$/);
    if (s?.kind === "every") {
      kind.set("every");
      const min = Math.round((s as unknown as JobScheduleEvery).everyMs / 60000);
      if (min % 60 === 0) {
        everyInput.value = String(min / 60);
        unit.set("h");
      } else {
        everyInput.value = String(min);
        unit.set("m");
      }
    } else if ((s as unknown as { kind?: string })?.kind === "at") {
      kind.set("once");
      const d = new Date((s as unknown as JobScheduleAt).at);
      onceInput.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
    } else if (m) {
      kind.set(m[3] === "*" ? "daily" : "weekly");
      timeInput.value = pad(Number(m[2])) + ":" + pad(Number(m[1]));
      daysChoice.set(m[3] === "*" ? ["1"] : m[3].split(","));
    } else if (s?.kind === "cron") {
      kind.set("cron");
      exprInput.value = s.expr ?? "";
    } else {
      kind.set(template?.kind || "daily");
      timeInput.value = template?.time || "08:00";
      daysChoice.set(template?.days || ["1"]);
    }
    const d = job?.delivery;
    let pick = "none";
    if (d?.mode === "announce") {
      if (!d.to || d.channel === "last") {
        pick = "last";
      } else if (targets.some((t) => t.channel === d.channel && t.to === d.to)) {
        pick = d.channel + "|" + d.to;
      } else {
        pick = "manual";
        manualChannel.set(d.channel!);
        manualTo.value = d.to!;
      }
    } else if (!job && targets.length) {
      pick = targets[0].channel + "|" + targets[0].to;
    }
    pushChoices(pick);
    save.textContent = editing ? "保存修改" : "开始定时";
    sheet.hidden = false;
    addButton.hidden = true;
    fields();
    sheet.scrollIntoView({ block: "nearest", behavior: "smooth" });
    what.focus();
  }

  function closeSheet(): void {
    sheet.hidden = true;
    editing = null;
    addButton.hidden = false;
  }

  function scheduleFromUi(): BuiltSchedule {
    return buildSchedule({
      kind: kind.get() as BuildScheduleKind,
      everyAmount: everyInput.value,
      everyUnit: unit.get() as "m" | "h",
      onceValue: onceInput.value,
      tz: tzInput.value,
      defaultTz: zone,
      cronExpr: exprInput.value,
      time: timeInput.value,
      days: daysChoice.get(),
    });
  }

  function deliveryFromUi(): DeliveryStatus {
    const p = push.get();
    if (p === "none") {
      return { mode: "none" };
    }
    if (p === "last") {
      return { mode: "announce", channel: "last" };
    }
    if (p === "manual") {
      if (!manualTo.value.trim()) {
        throw new Error("填一下对方的账号 ID，或者选上面已有的人。");
      }
      return { mode: "announce", channel: manualChannel.get(), to: manualTo.value.trim() };
    }
    const t = targets.find((x) => x.channel + "|" + x.to === p)!;
    return {
      mode: "announce",
      channel: t.channel,
      to: t.to,
      ...(t.accountId ? { accountId: t.accountId } : {}),
    };
  }

  async function doSave(): Promise<void> {
    const text = what.value.trim();
    if (!text) {
      throw new Error("先写下要碧琪做什么。");
    }
    const label = nameInput.value.trim() || text.replace(/\s+/g, " ").slice(0, 18);
    const job = editing ? jobsCache.find((j) => j.id === editing) : undefined;
    const patch: Record<string, unknown> = {
      agentId: who.get(),
      schedule: scheduleFromUi(),
      delivery: deliveryFromUi(),
      payload: { ...job?.payload, kind: "agentTurn", message: text },
    };
    if (job) {
      // 只改用户动过的名字：有中文显示名的任务改显示名，内部代号保持不变
      if (label !== (job.displayName || job.name)) {
        patch[job.displayName ? "displayName" : "name"] = label;
      }
      await request("cron.update", { id: editing, patch });
    } else {
      await request("cron.add", {
        ...patch,
        name: label,
        enabled: true,
        sessionTarget: "isolated",
        wakeMode: "now",
        deleteAfterRun: kind.get() === "once",
      });
    }
    const edited = Boolean(job);
    closeSheet();
    await load();
    say(out, edited ? "改好了。" : "定好了，到点碧琪会去做。", "ok");
  }

  async function runHistory(job: Job, r: HTMLElement): Promise<void> {
    const result = (await request("cron.runs", {
      id: job.id,
      scope: "job",
      limit: 5,
      offset: 0,
      sortDir: "desc",
    })) as CronRunsResult;
    r.querySelector(".pk-job__history")?.remove();
    const h = node("ol", "pk-job__history");
    if (!result.entries?.length) {
      h.append(node("li", "pk-cap__empty", "还没有做过。"));
    }
    for (const run of result.entries || []) {
      const li = node("li");
      const ok = run.status === "ok";
      li.dataset.ok = String(ok);
      li.append(
        node("b", "", when(run.runAtMs || run.ts || run.startedAtMs || 0)),
        node(
          "span",
          "",
          ok ? "做完了" : run.status === "error" ? "没做成" : run.status || "进行中",
        ),
      );
      if (run.error || run.summary) {
        li.append(
          node(
            "p",
            "",
            String(run.error || run.summary)
              .replace(/\s+/g, " ")
              .slice(0, 280),
          ),
        );
      }
      h.append(li);
    }
    r.append(h);
  }

  function row(job: Job): HTMLElement {
    const r = node("article", "pk-job");
    r.dataset.enabled = String(Boolean(job.enabled));
    const w = describeSchedule(job as CronJobLike);
    const timeEl = node("div", "pk-job__when");
    timeEl.append(node("b", w.mono ? "pk-cap__mono" : "", w.big), node("span", "", w.small));
    const main = node("div", "pk-job__main");
    const title = job.displayName || job.name || "";
    main.append(node("strong", "", title));
    const text = job.description || job.payload?.message || "";
    if (text) {
      main.append(node("p", "pk-job__text", text.replace(/\s+/g, " ")));
    }
    const meta: string[] = [];
    const d = job.delivery;
    meta.push(
      d?.mode === "announce"
        ? "推送到" + (CHANNEL[d.channel!] || d.channel || "最近聊天的地方")
        : "不推送",
    );
    meta.push(
      (MODES.find(([id]) => id === job.agentId) || [undefined, job.agentId || "唠嗑"])[1] + "模式",
    );
    if (job.enabled && job.state?.nextRunAtMs) {
      meta.push("下次 " + when(job.state.nextRunAtMs));
    }
    const last = job.state?.lastRunAtMs;
    const lastState =
      job.state?.lastStatus === "ok" ? "ok" : job.state?.lastStatus ? "error" : "none";
    const metaEl = main.appendChild(node("small", "pk-job__meta", meta.join(" · ")));
    const lastEl = node(
      "b",
      "pk-job__last",
      last
        ? "上次 " +
            when(last) +
            ({ ok: " 做完了", error: " 没做成", none: "" } as Record<string, string>)[lastState]
        : "",
    ); // 不用 span：Metre 皮肤把设置页所有 span 高优先级染成 --metre-text
    if (last) {
      lastEl.dataset.state = lastState;
      metaEl.append(" · ", lastEl);
    }
    const ops = node("div", "pk-job__ops");
    ops.append(
      textButton(
        "现在做一次",
        attempt(
          out,
          async () => {
            await request("cron.run", { id: job.id, mode: "force" });
            say(out, "「" + title + "」已经开始了，做完会出现在记录里。", "ok");
          },
          "正在叫碧琪…",
        ),
      ),
      ...(job.payload?.kind === "agentTurn" ? [textButton("修改", () => openSheet(job))] : []),
      textButton(
        "记录",
        attempt(
          out,
          async () => {
            await runHistory(job, r);
            say(out, "");
          },
          "正在读取记录…",
        ),
      ),
      textButton("删除", () =>
        confirmInline(
          r,
          "删掉「" + title + "」？",
          "删除",
          attempt(out, async () => {
            await request("cron.remove", { id: job.id });
            await load();
            say(out, "删掉了。", "ok");
          }),
        ),
      ),
    );
    main.append(ops);
    const sw = toggle(
      Boolean(job.enabled),
      (job.enabled ? "暂停" : "启用") + "「" + title + "」",
      attempt(out, async (on: boolean) => {
        await request("cron.update", { id: job.id, patch: { enabled: on } });
        await load();
        say(out, on ? "已启用。" : "已暂停。", "ok");
      }),
    );
    r.append(timeEl, main, sw);
    return r;
  }

  async function load(): Promise<void> {
    const [jobs, state, t] = (await Promise.all([
      request("cron.list", { includeDisabled: true, limit: 100, offset: 0 }),
      request("cron.status").catch(() => ({})),
      request("pinkie.cron.targets").catch(() => ({ targets: [] })),
    ])) as [CronListResult, CronStatusResult, CronTargetsResult];
    targets = t.targets || [];
    jobsCache = jobs.jobs || [];
    list.replaceChildren();
    if (state.enabled === false) {
      list.append(node("p", "pk-cap__warn", "调度暂时关着，任务不会自动执行。"));
    }
    if (!jobsCache.length) {
      const empty = node("div", "pk-cap__empty-box");
      empty.append(node("p", "pk-cap__empty", "还没有定时任务。从一个例子开始："));
      const ideas = node("div", "pk-cap__ideas");
      for (const [title, sub, template] of TEMPLATES) {
        const b = node("button", "pk-cap__idea") as HTMLButtonElement;
        b.type = "button";
        b.append(node("b", "", title), node("span", "", sub));
        b.addEventListener("click", () => openSheet(null, template));
        ideas.append(b);
      }
      empty.append(ideas);
      list.append(empty);
    }
    for (const job of jobsCache) {
      list.append(row(job));
    }
  }

  init();
  const save: HTMLButtonElement = button(
    "开始定时",
    attempt(sheetStatus, doSave, "正在保存…"),
    "primary",
  );
  actions.append(save, textButton("取消", closeSheet));
  const addButton: HTMLButtonElement = button("＋ 新的定时任务", () => openSheet(null), "primary");
  bar.append(addButton);
  box.append(list, bar, sheet, out);

  return {
    mount(parent: Element) {
      parent.append(box);
      if (loaded) {
        return;
      }
      loaded = true;
      load().catch((error: unknown) => {
        loaded = false;
        say(out, error instanceof Error ? error.message : String(error), "error");
      });
    },
    dispose() {
      disposed = true;
      box.remove();
    },
  };
}
