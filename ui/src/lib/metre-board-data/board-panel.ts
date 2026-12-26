import type { MetreBoardApi } from "../metre-board/metre-board.ts";
import {
  clockTime,
  clockTimeWithSeconds,
  escapeHtml,
  formatDuration,
  formatTokens,
  stripPendingCount,
  staleView,
} from "./board-data.ts";

type Row = Record<string, unknown>;
const record = (value: unknown): Row =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
const list = (value: unknown): Row[] =>
  Array.isArray(value)
    ? value.filter((v): v is Row => Boolean(v) && typeof v === "object" && !Array.isArray(v))
    : [];
const str = (value: unknown) => (typeof value === "string" ? value : "");
const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;
const esc = escapeHtml;
const clock = (value: unknown) => clockTime(number(value));
const categories = {
  overview: "概况",
  structure: "结构",
  commands: "命令",
  conventions: "规矩",
  decisions: "决定",
  preferences: "偏好",
  pitfalls: "踩坑",
  people: "协作",
  open: "待办",
};
const categoryTitles: Record<string, string> = {
  overview: "项目概况",
  structure: "目录和关键文件",
  commands: "怎么跑、测、打包",
  conventions: "规矩",
  decisions: "定下的事",
  preferences: "偏好",
  pitfalls: "踩过的坑",
  people: "协作者",
  open: "没做完的",
};
const categoryColors = ["v1", "v2", "v3", "v4", "v5"];
const categoryColor = (category: string) =>
  categoryColors[Object.keys(categories).indexOf(category) % categoryColors.length] || "v1";
const QUIET_MS = 90_000;
const ruleFiles = ["AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", ".cursorrules", "GEMINI.md"];
export const BOARD_DATA_SLOTS = [
  "plan",
  "sessions",
  "pending",
  "timeline",
  "changes",
  "runtime",
  "raw",
  "memory",
] as const;

export type BoardPanelStaleReason = "lost" | "error" | "timeout";

export interface BoardPanelPorts {
  document: Document;
  host(): MetreBoardApi | undefined;
  request(method: string, params: Row, timeout?: number): Promise<unknown>;
  current(key: string): boolean;
  refresh(): void;
  navigate(key: string): void;
  openFile(path: string): void;
  toast(message: string): void;
  timelineEntries?(key: string): unknown[];
}

export function createBoardPanel(ports: BoardPanelPorts) {
  const doc = ports.document;
  const h = (tag: string, cls = "", html?: string): HTMLElement => {
    const node = doc.createElement(tag);
    node.className = cls;
    if (html !== undefined) {
      node.innerHTML = html;
    }
    return node;
  };
  const rest = [
    "...###...",
    "#########",
    "#...#...#",
    "#.#.#.#.#",
    "#...#...#",
    "#########",
    "....#....",
    "....#....",
    "....#....",
    "...###...",
    "..#.#.#..",
    ".#..#..#.",
  ];
  const restGlyph =
    '<svg class="pk-mb-rest" viewBox="0 0 18 24" shape-rendering="crispEdges" aria-hidden="true">' +
    rest
      .flatMap((row, y) =>
        [...row].map((c, x) =>
          c === "#" ? `<rect x="${x * 2}" y="${y * 2}" width="2" height="2"/>` : "",
        ),
      )
      .join("") +
    "</svg>";
  const empty = (copy: string) =>
    h("div", "pk-mb-empty pk-mb-empty--rest", `${restGlyph}<span>${esc(copy)}</span>`);
  let epoch = 0;
  let stalePanel = false;
  // A slow read still owns the last good board. Its notice is independent of
  // stale/error projection, and remains visible across thread-event repaints.
  let slowReadNotice: string | null = null;
  let slowNoticeNode: HTMLElement | null = null;
  const button = (
    label: string,
    action: (button: HTMLButtonElement) => void,
    cls = "pk-mb-act",
  ) => {
    const node = doc.createElement("button");
    node.type = "button";
    node.className = cls;
    node.textContent = label;
    node.disabled = stalePanel;
    const ticket = epoch;
    node.addEventListener("click", () => {
      if (ticket === epoch && !stalePanel) {
        action(node);
      }
    });
    return node;
  };
  const boxes = new Map<string, HTMLFormElement>();
  // Track the last accepted geometry/events of this board selection. The skin's
  // transition classes only animate transforms/opacity, leaving layout intact.
  let paintedKey: string | null = null;
  let previousGeometry: Map<string, Array<readonly [number, number]>> | null = null;
  let previousNow: number | null = null;
  let previousEvents: Set<string> | null = null;
  function resetMotion() {
    paintedKey = null;
    previousGeometry = null;
    previousNow = null;
    previousEvents = null;
  }
  type HeaderOperation = "pause" | "stop";
  type PendingHeaderAction = { label: string };
  // The identity of each entry also fences an old operation's finally block
  // from a newer operation on the same key after invalidate/reset.
  const pendingActions = new Map<string, PendingHeaderAction>();
  const pendingButton = (btn: HTMLButtonElement, label: string) => {
    btn.disabled = true;
    btn.textContent = label;
    btn.setAttribute("aria-busy", "true");
  };
  const headerButton = (action: HeaderOperation) =>
    doc.querySelector<HTMLButtonElement>(`#pk-metre-board [data-metre-action="${action}"]`);
  function setHeaderButton(action: HeaderOperation, key: string, pressed: boolean, stale: boolean) {
    const btn = headerButton(action);
    if (!btn) {
      return;
    }
    btn.textContent =
      action === "pause" ? (pressed ? "继续分谱" : "暂停分谱") : pressed ? "接着奏" : "全体收住";
    btn.setAttribute("aria-pressed", String(pressed));
    const pending = pendingActions.get(key + ":" + action);
    if (pending) {
      pendingButton(btn, pending.label);
    } else {
      btn.disabled = stale;
      btn.removeAttribute("aria-busy");
    }
  }
  const runHeaderAction = async (
    key: string,
    action: HeaderOperation,
    pressed: boolean,
    btn: HTMLButtonElement,
  ) => {
    const id = key + ":" + action;
    const ticket = epoch;
    const owned = () => ticket === epoch && ports.current(key);
    if (!owned() || stalePanel || btn.disabled || pendingActions.has(id)) {
      return;
    }
    const entry = {
      label:
        action === "pause" ? (pressed ? "继续中…" : "暂停中…") : pressed ? "恢复中…" : "收住中…",
    };
    pendingActions.set(id, entry);
    pendingButton(btn, entry.label);
    try {
      const result = record(
        await ports.request(
          action === "pause"
            ? "pinkie.metre.pause"
            : pressed
              ? "pinkie.metre.resume"
              : "pinkie.metre.stopAll",
          action === "pause" ? { key, paused: !pressed } : pressed ? { sessionKey: key } : { key },
          action === "pause" ? 8000 : pressed ? 12000 : 20000,
        ),
      );
      if (result.ok === false && owned() && !stalePanel) {
        ports.toast(str(result.error) || "没成功，再点一次");
      }
    } catch {
      if (owned() && !stalePanel) {
        ports.toast("没成功，再点一次");
      }
    } finally {
      if (pendingActions.get(id) === entry) {
        pendingActions.delete(id);
        if (owned()) {
          // Even failed operations must refresh: update the reading, label and
          // enabled state from the server rather than leaving a stale busy flag.
          ports.refresh();
        }
      }
    }
  };
  let memoryQuery = "";
  let memoryGeneration = 0;
  const run = async (
    key: string,
    method: string,
    params: Row,
    btn: HTMLButtonElement,
    timeout = 12000,
  ) => {
    const ticket = epoch;
    const owned = () => ticket === epoch && !stalePanel && ports.current(key);
    if (!owned() || btn.disabled) {
      return;
    }
    btn.disabled = true;
    try {
      const result = record(await ports.request(method, params, timeout));
      if (result.ok === false) {
        throw new Error(str(result.error));
      }
      if (owned()) {
        ports.refresh();
      }
    } catch {
      if (owned()) {
        btn.disabled = false;
        ports.toast("没成功，再点一次");
      }
    }
  };
  function badge(count: number) {
    for (const [selector, cls] of [
      [".pk-metre-nav--board", "pk-mb-badge"],
      ["#pk-metre-board-pending .pk-metre-board__card-head h3", "pk-mb-count"],
    ]) {
      const host = doc.querySelector(selector);
      let node = host?.querySelector("." + cls);
      if (!count) {
        node?.remove();
        continue;
      }
      if (!node && host) {
        node = h("span", cls);
        host.append(node);
      }
      if (node) {
        node.textContent = String(count);
        node.setAttribute("aria-label", `${count} 件等你处理`);
      }
    }
  }
  function updateNotice(reason: BoardPanelStaleReason | null) {
    const page = doc.getElementById("pk-metre-board");
    if (!page) {
      return;
    }
    page.classList.toggle("is-stale", reason !== null);
    let notice = page.querySelector<HTMLElement>(".pk-metre-board__notice");
    if (reason) {
      slowReadNotice = null;
    }
    const copy = reason
      ? (
          {
            lost: ["断线", "连接断了，正在重连。下面是断线前的数据，不代表已经做完。"],
            error: ["没读到", "连接是好的，这次没读到总谱的数据，正在重试。下面是之前读到的数据。"],
            timeout: [
              "没回话",
              "后端 45 秒没有回话（卡住或太忙），正在重试。下面是之前读到的数据，不代表还在跑，也不代表已经做完。",
            ],
          } as const
        )[reason]
      : slowReadNotice !== null
        ? ["回得慢", slowReadNotice]
        : null;
    if (!copy) {
      notice?.remove();
      slowNoticeNode = null;
      return;
    }
    if (!notice) {
      notice = h("p", "pk-metre-board__notice");
      page.querySelector(".pk-metre-board__scroll")?.prepend(notice);
    }
    notice.setAttribute("role", "status");
    const label = h("b");
    label.textContent = copy[0];
    notice.replaceChildren(label, doc.createTextNode(copy[1]));
    slowNoticeNode = reason ? null : notice;
  }
  function showSlowRead(key: string, waitedSeconds: number, dataAgeSeconds: number | null) {
    const host = ports.host();
    if (!host?.isOpen || stalePanel || !ports.current(key)) {
      return;
    }
    const age = dataAgeSeconds === null ? "" : `下面是 ${dataAgeSeconds} 秒前读到的数据。`;
    slowReadNotice = `后端还没回（已等 ${waitedSeconds} 秒）。${age}`;
    host.keepPlace(() => updateNotice(null));
  }
  function clearSlowRead() {
    slowReadNotice = null;
    const notice = slowNoticeNode;
    slowNoticeNode = null;
    if (!notice?.isConnected || notice.querySelector("b")?.textContent !== "回得慢") {
      return;
    }
    const host = ports.host();
    if (host?.isOpen) {
      host.keepPlace(() => notice.remove());
    } else {
      notice.remove();
    }
  }
  function reset(copy = "正在读取…", memoryCopy = copy) {
    epoch++;
    stalePanel = false;
    clearSlowRead();
    boxes.clear();
    pendingActions.clear();
    resetMotion();
    memoryQuery = "";
    memoryGeneration++;
    const host = ports.host();
    if (!host) {
      return;
    }
    host.keepPlace(() => {
      updateNotice(null);
      for (const id of BOARD_DATA_SLOTS) {
        host.fill(id, empty(id === "memory" ? memoryCopy : copy));
      }
      host.setStat("state", copy === "正在读取…" ? "正在读取" : "还没起拍");
      host.enableActions({});
      for (const action of ["pause", "stop"] as const) {
        setHeaderButton(action, "", false, true);
      }
    });
    badge(0);
  }
  /** No accepted snapshot yet: keep the placeholders legible, with a truthful status strip. */
  function showUnavailable(reason: BoardPanelStaleReason) {
    const host = ports.host();
    if (!host?.isOpen) {
      return;
    }
    reset();
    stalePanel = true;
    host.keepPlace(() => updateNotice(reason));
  }
  function renderPlan(value: unknown, idle: boolean) {
    const plan = record(value),
      items = list(plan.items);
    if (!items.length) {
      return empty("暂无节目单");
    }
    const wrap = h("div"),
      ol = h("ol", "pk-mb-steps");
    for (const item of items) {
      const rawState = str(item.status),
        state = idle && rawState === "active" ? "idle-active" : rawState,
        li = h(
          "li",
          "",
          `<i aria-hidden="true"></i><span>${esc(item.text)}</span><em>${({ done: "做完", active: "进行中", blocked: "卡住", "stale-active": "断线前在做", "idle-active": "停在这一步" } as Row)[state] || ""}</em>`,
        );
      li.dataset.state =
        (
          { done: "done", active: "run", pending: "wait", blocked: "fail" } as Record<
            string,
            string
          >
        )[state] || "wait";
      ol.append(li);
    }
    if (plan.title) {
      wrap.append(h("p", "pk-mb-sub", esc(plan.title)));
    }
    wrap.append(ol);
    return wrap;
  }
  function renderSessions(key: string, sessions: Row[], now: number, stale: boolean) {
    const live = new Set(sessions.map((s) => str(s.key)));
    for (const id of boxes.keys()) {
      if (!live.has(id)) {
        boxes.delete(id);
      }
    }
    if (!sessions.length) {
      if (!stale) {
        previousGeometry ??= new Map();
      }
      return empty("暂无声部");
    }
    const geometry = new Map<string, Array<readonly [number, number]>>();
    const first = previousGeometry === null;
    const origins = sessions.map(
      (s) => number(list(s.spans)[0]?.from) || number(s.startedAt) || now,
    );
    const from = Math.min(...origins),
      total = Math.max(60000, now - from);
    const pct = (value: number) => Math.max(0, Math.min(100, ((value - from) / total) * 100));
    const score = h("div", "pk-mb-score");
    score.append(
      h(
        "div",
        "pk-mb-score__ruler",
        `<span></span><div>${[0, 0.25, 0.5, 0.75, 1].map((f) => `<b>${f ? formatDuration(total * f) : "0"}</b>`).join("")}</div><span></span>`,
      ),
    );
    for (const s of sessions) {
      const sid = str(s.key),
        row = h(
          "div",
          "pk-mb-score__row" + (!stale && !first && !previousGeometry?.has(sid) ? " is-new" : ""),
        );
      row.dataset.state = str(s.state);
      const role = str(s.roleName) || str(s.role),
        label = [role || str(s.modeName), str(s.model)].filter(Boolean).join(" · ");
      const part = h(
        "div",
        "pk-mb-score__part",
        `<strong title="${esc(s.title)}">${esc(s.title)}</strong><small${role ? ' class="pk-mb-role-label"' : ""}>${esc(label)}${role && s.roleSource === "user" ? '<span class="pk-mb-role-badge">自定义</span>' : ""}</small>`,
      );
      const track = h("div", "pk-mb-score__track");
      const spans: Array<readonly [number, number]> = [];
      for (const [index, sp] of list(s.spans).entries()) {
        const block = h("i");
        block.dataset.state = str(sp.kind);
        const left = pct(number(sp.from));
        const width = Math.max(0.8, pct(number(sp.to)) - left);
        const old = previousGeometry?.get(sid)?.[index] || (first ? null : [left, 0]);
        block.style.left = left + "%";
        block.style.width = width + "%";
        if (!stale && old && (Math.abs(old[0] - left) > 0.05 || Math.abs(old[1] - width) > 0.05)) {
          block.classList.add("is-moving");
          block.style.setProperty("--mb-dx", (((old[0] - left) / width) * 100).toFixed(2) + "%");
          block.style.setProperty("--mb-s", (old[1] / width).toFixed(4));
        }
        spans.push([left, width]);
        track.append(block);
      }
      geometry.set(sid, spans);
      const quiet =
        !stale && s.status === "running" && number(s.lastActiveAt)
          ? now - number(s.lastActiveAt)
          : 0;
      const silent = quiet > QUIET_MS;
      const meta = h(
        "div",
        "pk-mb-score__meta",
        `<span class="pk-mb-chip" data-state="${silent ? "wait" : esc(s.state)}">${silent ? "没动静" : esc(s.statusText)}</span><time>${formatDuration(number(s.startedAt) ? (number(s.endedAt) || now) - number(s.startedAt) : 0)}</time>`,
      );
      const usage = record(s.usage),
        bits = [
          silent
            ? `<b class="pk-mb-fail">${formatDuration(quiet)} 没有动静：可能在重试或卡住，可以打开看看或停掉</b>`
            : s.doing
              ? "在" + esc(s.doing)
              : "",
          usage.input || usage.output
            ? `用量 ${formatTokens(number(usage.input))} 进 / ${formatTokens(number(usage.output))} 出`
            : usage.total
              ? `用量 ${formatTokens(number(usage.total))}`
              : "",
          s.error ? `<b class="pk-mb-fail">失败：${esc(s.error)}</b>` : "",
        ].filter(Boolean);
      const line = h(
        "div",
        "pk-mb-score__line" + (!bits.length ? " is-empty" : ""),
        `<span>${bits.join(" · ") || "&nbsp;"}</span>`,
      );
      const acts = h("div", "pk-mb-score__acts");
      acts.append(
        button("打开", () => {
          if (ports.current(key)) {
            ports.navigate(sid);
          }
        }),
      );
      if (!stale && s.status === "running") {
        acts.append(
          button("停止", (b) => {
            // An external voice can be dispatched before the engine assigns its thread ID.
            // Refresh the board to obtain that ID; never send an invalid stop or abort.
            if (s.external && !str(s.threadId).trim()) {
              if (ports.current(key) && !b.disabled) {
                b.disabled = true;
                ports.refresh();
              }
              return;
            }
            void run(
              key,
              s.external ? "pinkie.engines.stop" : "chat.abort",
              s.external ? { threadId: s.threadId } : { sessionKey: sid, preserveSideRuns: false },
              b,
              30000,
            );
          }),
        );
      }
      const msg = button("发消息", () => {
        if (stale || !ports.current(key) || boxes.has(sid)) {
          return;
        }
        const ticket = epoch;
        const owned = () => ticket === epoch && !stalePanel && ports.current(key);
        const form = doc.createElement("form");
        form.className = "pk-mb-msg";
        const input = doc.createElement("input");
        input.maxLength = 2000;
        input.placeholder = `发给「${str(s.title)}」…`;
        input.setAttribute("aria-label", "发给子会话的消息");
        const submit = doc.createElement("button");
        submit.type = "submit";
        submit.textContent = "发送";
        form.append(input, submit);
        boxes.set(sid, form);
        const close = () => {
          boxes.delete(sid);
          form.remove();
        };
        input.addEventListener("keydown", (e) => {
          if (e.key === "Escape" && !e.isComposing) {
            e.stopPropagation();
            const opener =
              form.parentElement?.querySelector<HTMLButtonElement>("[data-mb-message]") || msg;
            close();
            opener.focus({ preventScroll: true });
          }
        });
        input.addEventListener("input", () => input.setCustomValidity(""));
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          const text = input.value.trim();
          if (!text || submit.disabled || !owned()) {
            return;
          }
          submit.disabled = true;
          try {
            const result = record(
              await ports.request(
                s.external ? "pinkie.engines.say" : "chat.send",
                s.external
                  ? { sessionKey: sid, text }
                  : {
                      sessionKey: sid,
                      message: text,
                      idempotencyKey: "pinkie-board-" + crypto.randomUUID(),
                    },
                60000,
              ),
            );
            if (result.ok === false) {
              throw new Error("send");
            }
            if (owned()) {
              close();
              ports.refresh();
            }
          } catch {
            if (owned()) {
              submit.disabled = false;
              input.setCustomValidity("没发出去，再试一次");
              input.reportValidity();
            }
          }
        });
        row.append(form);
        input.focus();
      });
      msg.dataset.mbMessage = "";
      msg.disabled = stale;
      acts.append(msg);
      line.append(acts);
      row.append(part, track, meta, line);
      score.append(row);
      const box = boxes.get(sid);
      if (box) {
        row.append(box);
      }
    }
    const nowPct = pct(now);
    const nowLine = h("div", "pk-mb-score__now", `<i style="left:${nowPct}%"></i>`);
    nowLine.setAttribute("aria-hidden", "true");
    if (!stale && previousNow !== null && Math.abs(previousNow - nowPct) > 0.05) {
      nowLine.classList.add("is-moving");
      nowLine.style.setProperty("--mb-dx", (previousNow - nowPct).toFixed(2) + "%");
    }
    if (!stale) {
      previousGeometry = geometry;
      previousNow = nowPct;
    }
    score.append(nowLine);
    const scroll = h("div", "pk-mb-scroll-x"),
      out = h("div");
    scroll.append(score);
    out.append(
      scroll,
      h(
        "div",
        "pk-mb-legend",
        '<span><i data-state="done"></i>奏完</span><span><i data-state="run"></i>在奏</span><span><i data-state="fail"></i>出错</span><span><i data-state="wait"></i>候场 / 收住</span><span class="pk-mb-legend__now"><i></i>现在</span>',
      ),
    );
    return out;
  }
  function renderPending(key: string, items: Row[]) {
    if (!items.length) {
      return empty("暂无");
    }
    const wrap = h("div", "pk-mb-cues");
    const now = Date.now();
    for (const item of items) {
      const remaining = number(item.expiresAt) - now;
      const expiry = remaining > 0 ? ` · 还剩 ${formatDuration(remaining)}` : "";
      const cue = h(
          "div",
          "pk-mb-cue",
          `<small>${item.fromChild ? "来自子会话：" : ""}${esc(item.title)} · ${item.kind === "ask_user" ? "等你回答" : "等你确认"} · ${clock(item.askedAt)}${expiry}</small><p>${esc(item.text)}</p>`,
        ),
        opts = h("div", "pk-mb-cue__opts"),
        go = button("去回答", () => {
          if (ports.current(key)) {
            ports.navigate(str(item.sessionKey));
          }
        });
      go.dataset.primary = "";
      opts.append(go);
      cue.append(opts);
      wrap.append(cue);
    }
    return wrap;
  }
  function renderChanges(key: string, items: Row[]) {
    if (!items.length) {
      return empty("暂无改动");
    }
    const wrap = h("div", "pk-mb-files");
    for (const group of items) {
      const files = list(group.files);
      wrap.append(h("h4", "", `${esc(group.title)}<small>${files.length} 个文件</small>`));
      const ul = h("ul");
      for (const file of files) {
        const li = h("li"),
          added = number(file.added),
          removed = number(file.removed),
          on = Math.round((added / Math.max(added + removed, 1)) * 5);
        const open = button(
          str(file.path),
          () => {
            if (ports.current(key)) {
              ports.openFile(str(file.path));
            }
          },
          "pk-mb-file",
        );
        open.title = "在工作台里打开：" + str(file.path);
        const bars = h(
          "u",
          "",
          [0, 1, 2, 3, 4].map((i) => `<i class="${i < on ? "add" : "del"}"></i>`).join(""),
        );
        bars.setAttribute("aria-hidden", "true");
        li.append(open, h("em", "add", "+" + added), h("em", "del", "−" + removed), bars);
        ul.append(li);
      }
      wrap.append(ul);
    }
    return wrap;
  }
  function renderRuntime(rt: Row, overview: Row, disconnected: boolean) {
    const wrap = h("div"),
      health = h("ul", "pk-mb-health");
    const add = (state: string, name: string, copy: string) => {
      const li = h("li", "", `<i></i><span>${esc(name)}</span><em>${esc(copy)}</em>`);
      li.dataset.state = state;
      health.append(li);
    };
    const pts = Array.isArray(rt.series)
      ? rt.series
          .filter((item) => Array.isArray(item) && typeof item[1] === "number")
          .map((item) => number(item[1]))
      : [];
    const peak = Math.max(1, ...pts);
    const points =
      pts.length > 1
        ? pts
            .map(
              (value, i) =>
                `${i ? "L" : "M"}${((i * 200) / (pts.length - 1)).toFixed(1)} ${(46 - (value / peak) * 40).toFixed(1)}`,
            )
            .join(" ")
        : "";
    const chart = points
      ? `<svg class="pk-mb-svg pk-mb-svg--fill" viewBox="0 0 200 52" role="img" preserveAspectRatio="xMidYMid meet"><path class="grid" d="M0 12h200M0 30h200M0 48h200"/><path class="area" d="${points} L200 52 L0 52 Z"/><path class="spark" d="${points}"/></svg>`
      : '<p class="pk-mb-empty">暂无用量</p>';
    const context = record(rt.context),
      usage = record(rt.usage),
      max = number(context.max),
      ratio = max ? Math.min(1, number(context.used) / max) : 0;
    wrap.append(
      h(
        "div",
        "pk-mb-tempo",
        `<div class="pk-mb-gauge"><svg class="pk-mb-svg" viewBox="0 0 92 92" role="img" preserveAspectRatio="xMidYMid meet"><circle class="ring" cx="46" cy="46" r="34"/><circle class="ring-a" cx="46" cy="46" r="34" stroke-dasharray="${(2 * Math.PI * 34 * ratio).toFixed(1)} ${(2 * Math.PI * 34).toFixed(1)}" transform="rotate(-90 46 46)"/></svg><div><strong>${max ? Math.round(ratio * 100) + "%" : "—"}</strong><small>上下文</small></div></div><div class="pk-mb-spark"><div><small>用量</small><strong>${formatTokens(number(usage.input) + number(usage.output))}</strong></div>${chart}</div>`,
      ),
    );
    add(disconnected ? "fail" : "done", "网关", disconnected ? "连接断了，正在重连" : "已连接");
    for (const model of list(rt.models)) {
      add(
        model.health === "fail" ? "fail" : model.health === "ok" ? "done" : "wait",
        str(model.id),
        model.health === "fail"
          ? "出错：" + str(model.lastError)
          : model.health === "ok"
            ? "正常"
            : "还没调用过",
      );
    }
    add(
      "wait",
      "声部上限",
      `在奏 ${overview.running ?? "—"} / ${overview.limit ?? "—"} · 这一轮已开 ${overview.started ?? "—"} / ${overview.cap ?? "—"}`,
    );
    const roles = record(rt.metreRoles);
    add(
      roles.invalid ? "fail" : rt.metreRoles ? "done" : "wait",
      "角色卡",
      rt.metreRoles
        ? `合格 ${roles.valid ?? 0} 张 · 不合格 ${roles.invalid ?? 0} 张`
        : "暂时读不到",
    );
    wrap.append(health);
    const issues = list(roles.issues);
    if (issues.length) {
      const details = doc.createElement("details");
      details.className = "pk-mb-role-issues";
      details.open =
        doc.querySelector<HTMLDetailsElement>("#pk-metre-board .pk-mb-role-issues")?.open ?? false;
      const ul = h("ul", "pk-mb-errors");
      for (const issue of issues) {
        ul.append(
          h(
            "li",
            "",
            `${esc(issue.file || "角色卡")}（${issue.source === "user" ? "自定义" : "官方"}）：${esc(issue.reason)}`,
          ),
        );
      }
      details.append(h("summary", "", "查看不合格原因"), ul);
      wrap.append(details);
    }
    const errors = list(rt.errors);
    if (errors.length) {
      const ul = h("ul", "pk-mb-errors");
      for (const error of errors) {
        ul.append(h("li", "", `<time>${clock(error.at)}</time> ${esc(error.text)}`));
      }
      wrap.append(h("h4", "pk-mb-sub", "最近的出错"), ul);
    }
    return wrap;
  }
  async function fillMemory(key: string, force = false) {
    if (stalePanel || !ports.current(key)) {
      return;
    }
    const active = doc.activeElement;
    if (
      !force &&
      active?.matches(
        "#pk-metre-board-memory input.pk-mb-search, #pk-metre-board-memory input.pk-mb-edit",
      )
    ) {
      return;
    }
    const ticket = ++memoryGeneration;
    const ownerEpoch = epoch;
    const owned = () => ownerEpoch === epoch && !stalePanel && ports.current(key);
    try {
      const [statsRaw, listRaw, rulesRaw] = await Promise.all([
        ports.request("pinkie.metre.memory", { sessionKey: key, action: "stats" }),
        ports.request(
          "pinkie.metre.memory",
          memoryQuery
            ? { sessionKey: key, action: "search", query: memoryQuery }
            : { sessionKey: key, action: "list" },
        ),
        ports.request("pinkie.fs.stat", { sessionKey: key, paths: ruleFiles }).catch(() => null),
      ]);
      if (ticket !== memoryGeneration || !owned()) {
        return;
      }
      const host = ports.host();
      if (!host?.isOpen) {
        return;
      }
      const stats = record(statsRaw),
        items = list(record(listRaw).items),
        values = record(stats.byCategory),
        wrap = h("div", "pk-mb-memory"),
        cats = h("div", "pk-mb-memory__cats");
      if (!statsRaw || stats.ok === false) {
        host.fill("memory", empty(str(stats.error) || "项目记忆暂时读不到。"));
        return;
      }
      const counts = Object.values(values).map((value) => Number(value) || 0);
      const count =
        typeof stats.count === "number" && Number.isFinite(stats.count)
          ? stats.count
          : counts.reduce((sum, value) => sum + value, 0);
      const known =
        typeof stats.known === "number" && Number.isFinite(stats.known)
          ? stats.known
          : counts.filter((value) => value > 0).length;
      cats.append(
        h(
          "div",
          "pk-mb-memory__folder",
          `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.5h5l1.5 2H17v8.5H3z"/></svg>${esc(stats.folder ? "现在用的是：" + str(stats.name || stats.folder) : "现在没绑文件夹")}<small>${count} 条 · 了解 ${known} / 9 类</small>`,
        ),
      );
      const max = Math.max(1, ...Object.values(values).map(number));
      for (const [cat, name] of Object.entries(categories)) {
        const n = number(values[cat]);
        cats.append(
          h(
            "div",
            "pk-mb-bar",
            `<span title="${categoryTitles[cat]}">${name}</span><u><i data-v="${categoryColor(cat)}" style="width:${Math.round((n / max) * 100)}%"></i></u><em>${n}</em>`,
          ),
        );
      }
      const rules = record(rulesRaw);
      if (Array.isArray(rules.stats)) {
        const rule = h("div", "pk-mb-rules", "<h4>项目规矩<small>Metre 动手前先读</small></h4>");
        const found = list(rules.stats).filter((x) => x.exists && x.kind === "file");
        if (!found.length) {
          rule.append(h("p", "pk-mb-rules__none", "暂无规则"));
        } else {
          const ul = h("ul");
          for (const file of found) {
            const li = h("li");
            const path = str(file.path);
            const open = button(
              path,
              () => {
                if (owned()) {
                  ports.openFile(path);
                }
              },
              "pk-mb-file",
            );
            open.title = "在工作台里打开：" + path;
            open.replaceChildren(h("bdi", "", esc(path)));
            li.append(open);
            ul.append(li);
          }
          rule.append(ul);
        }
        cats.append(rule);
      }
      const side = h("div", "pk-mb-memory__side"),
        search = doc.createElement("input");
      search.type = "search";
      search.className = "pk-mb-search";
      search.placeholder = "搜索记忆";
      search.value = memoryQuery;
      search.setAttribute("aria-label", "搜索项目记忆");
      search.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.isComposing) {
          memoryQuery = search.value.trim();
          void fillMemory(key, true);
        }
      });
      side.append(search);
      const clearMemoryNotice = () => side.querySelector(".pk-mb-errors[role=alert]")?.remove();
      const save = async (params: Row, message: string): Promise<boolean> => {
        if (!owned() || !side.isConnected) {
          return false;
        }
        clearMemoryNotice();
        try {
          const value = await ports.request("pinkie.metre.memory", { sessionKey: key, ...params });
          if (!value || record(value).ok === false) {
            throw new Error("save");
          }
          if (owned()) {
            void fillMemory(key, true);
            return true;
          }
        } catch {
          // The failure belongs to this exact rendered memory list. A reply
          // from a previous selection or detached panel must not repaint it.
          if (owned() && side.isConnected) {
            clearMemoryNotice();
            const notice = h("div", "pk-mb-errors");
            notice.setAttribute("role", "alert");
            notice.textContent = message;
            side.append(notice);
          }
        }
        return false;
      };
      const ul = h("ul", "pk-mb-memory__list");
      for (const item of items
        .toSorted(
          (a, b) =>
            Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
            number(b.updatedAt) - number(a.updatedAt),
        )
        .slice(0, 60)) {
        const li = h(
            "li",
            "",
            `<b data-v="${categoryColor(str(item.category))}">${esc(item.categoryName || item.category)}</b><span title="${esc(item.confidenceName || "")}">${esc(item.text)}</span>`,
          ),
          acts = h("span", "pk-mb-memory__acts");
        acts.append(
          button(
            item.pinned ? "取消钉住" : "钉住",
            () =>
              void save(
                { action: "pin", id: item.id, pinned: !item.pinned },
                item.pinned ? "没取消钉住，再试一次" : "没钉住，再试一次",
              ),
          ),
          button("编辑", () => {
            const input = doc.createElement("input");
            input.className = "pk-mb-edit";
            input.maxLength = 400;
            input.value = str(item.text);
            const text = li.querySelector(":scope > span");
            if (!text || text === acts || !owned()) {
              return;
            }
            text.replaceWith(input);
            input.focus();
            input.addEventListener("keydown", async (e) => {
              if (e.isComposing) {
                return;
              }
              if (e.key === "Enter" && input.value.trim()) {
                const saved = await save(
                  { action: "edit", id: item.id, text: input.value.trim() },
                  "没保存，再试一次",
                );
                if (!saved && owned() && input.isConnected) {
                  input.replaceWith(text);
                }
              }
              if (e.key === "Escape") {
                e.stopPropagation();
                void fillMemory(key, true);
              }
            });
          }),
          button("删除", async (btn) => {
            if (btn.dataset.sure === "1") {
              const saved = await save({ action: "delete", id: item.id }, "没删除，再试一次");
              if (!saved && owned() && btn.isConnected) {
                delete btn.dataset.sure;
                btn.textContent = "删除";
              }
            } else {
              btn.dataset.sure = "1";
              btn.textContent = "确定删除";
            }
          }),
        );
        li.append(acts);
        ul.append(li);
      }
      if (!items.length) {
        ul.append(h("li", "pk-mb-empty", memoryQuery ? "没搜到" : "暂无记忆"));
      }
      side.append(ul);
      wrap.append(cats, side);
      host.keepPlace(() => host.fill("memory", wrap));
    } catch {
      /* Keep the last accepted memory view during disconnect. */
    }
  }
  function paint(key: string, raw: Row, reason: BoardPanelStaleReason | null = null) {
    const host = ports.host();
    if (!host?.isOpen) {
      return;
    }
    const stale = reason !== null;
    if (paintedKey !== key) {
      resetMotion();
      paintedKey = key;
    }
    stalePanel = stale;
    if (stale) {
      memoryGeneration++;
      for (const input of doc.querySelectorAll<HTMLInputElement | HTMLButtonElement>(
        "#pk-metre-board-memory input, #pk-metre-board-memory button",
      )) {
        input.disabled = true;
      }
    }
    const view = stale ? staleView(raw) : raw,
      overview = record(view.overview),
      now = number(view.at) || Date.now(),
      active = doc.activeElement as HTMLElement | null;
    // Only restore focus for a summary that this same-session repaint replaces.
    // Selection reset removes the old summaries before a new session paints.
    const summarySelector = [
      "#pk-metre-board .pk-mb-raw > summary",
      "#pk-metre-board .pk-mb-role-issues > summary",
    ].find((selector) => active?.matches(selector));
    host.keepPlace(() => {
      updateNotice(reason);
      const parentQuiet =
        !stale && overview.parentRunning && number(overview.parentLastActiveAt)
          ? now - number(overview.parentLastActiveAt)
          : 0;
      host.setStat(
        "state",
        reason
          ? { lost: "连接断了", error: "没读到", timeout: "没回话" }[reason]
          : parentQuiet > QUIET_MS && overview.state === "Metre 在做"
            ? `Metre ${formatDuration(parentQuiet)}没动静`
            : stripPendingCount(str(overview.state)) || "—",
      );
      host.setStat(
        "elapsed",
        formatDuration(number(overview.startedAt) ? now - number(overview.startedAt) : 0),
      );
      host.setStat("running", `${overview.running ?? "—"}/${overview.limit ?? "—"}`);
      host.setStat("returned", `${overview.returned ?? "—"} · ${overview.failed ?? "—"}`);
      host.enableActions(
        stale
          ? {}
          : {
              pause: (btn) => void runHeaderAction(key, "pause", Boolean(overview.paused), btn),
              stop: (btn) => void runHeaderAction(key, "stop", Boolean(overview.stopped), btn),
            },
      );
      setHeaderButton("pause", key, Boolean(overview.paused), stale);
      setHeaderButton("stop", key, Boolean(overview.stopped), stale);
      const idle = !stale && !overview.parentRunning && !(Number(overview.running) > 0);
      host.fill("plan", renderPlan(view.plan, idle));
      host.fill("sessions", renderSessions(key, list(view.sessions), now, stale));
      host.fill("pending", renderPending(key, list(view.pending)));
      host.fill("changes", renderChanges(key, list(view.changes)));
      host.fill("runtime", renderRuntime(record(view.runtime), overview, reason === "lost"));
      const timeline = [...list(view.timeline), ...list(ports.timelineEntries?.(key))],
        ol = h("ol", "pk-mb-events");
      const kinds: Record<string, [string, string]> = {
        dispatch: ["分谱", "run"],
        report: ["交回", "done"],
        end: ["奏完", "done"],
        error: ["出错", "fail"],
        stop: ["收住", "wait"],
        memory: ["记忆", "done"],
        message: ["消息", "wait"],
        session_replaced: ["换记录", "wait"],
      };
      const events = new Set<string>();
      for (const item of timeline) {
        const [word, state] = kinds[str(item.kind)] || [str(item.kind), "wait"];
        const eventKey = `${item.at}|${item.kind}|${item.sequence || ""}|${item.text}`;
        const li = h(
          "li",
          !stale && previousEvents && !previousEvents.has(eventKey) ? "is-new" : "",
          `<time>${clock(item.at)}</time><i aria-hidden="true"></i><b>${esc(word)}</b><span>${esc(item.text)}</span>`,
        );
        li.dataset.state = state;
        if (item.sequence != null) {
          li.dataset.threadSeq = String(item.sequence);
          li.dataset.eventKind = str(item.kind);
          if (item.reason) {
            li.dataset.replaceReason = str(item.reason);
          }
          if (item.previousSessionKey) {
            li.dataset.prevSession = str(item.previousSessionKey);
          }
          if (item.newSessionKey) {
            li.dataset.newSession = str(item.newSessionKey);
          }
        }
        ol.append(li);
        events.add(eventKey);
      }
      if (!stale) {
        previousEvents = timeline.length ? events : (previousEvents ?? events);
      }
      host.fill("timeline", timeline.length ? ol : empty("暂无记录"));
      const rawItems = list(view.raw),
        details = h(
          "details",
          "pk-mb-raw",
          `<summary>展开 ${rawItems.length} 条事件</summary><pre class="pk-mb-log">${rawItems
            .slice()
            .toReversed()
            .map(
              (item) =>
                `<span><time>${clockTimeWithSeconds(number(item.at))}</time> <b>${esc(item.event)}</b> ${esc(
                  Object.entries(record(item.data))
                    .map(([k, v]) => k + "=" + String(v))
                    .join(" "),
                )}</span>`,
            )
            .join("\n")}</pre>`,
        );
      (details as HTMLDetailsElement).open =
        doc.querySelector<HTMLDetailsElement>("#pk-metre-board-raw .pk-mb-raw")?.open ?? false;
      host.fill("raw", rawItems.length ? details : empty("暂无日志"));
      badge(list(view.pending).length);
      if (doc.activeElement === doc.body && host.isOpen && ports.current(key)) {
        const focus = active?.isConnected
          ? active
          : summarySelector
            ? doc.querySelector<HTMLElement>(summarySelector)
            : null;
        focus?.focus({ preventScroll: true });
      }
    });
  }
  function invalidate() {
    epoch++;
    memoryGeneration++;
    boxes.clear();
    pendingActions.clear();
    resetMotion();
    clearSlowRead();
  }
  return {
    paint,
    fillMemory,
    reset,
    badge,
    invalidate,
    showUnavailable,
    showSlowRead,
    clearSlowRead,
  };
}
