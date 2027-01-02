/**
 * K6 metre-engine (2/3: engine stage) — one timeline row per summary item.
 * Native port of `rowFor` in super-pinkie `ui/injections/laolao-metre-engine.js`:
 * your message, the reply, thinking (streams in full, then folds itself into
 * 「思考了 N 秒」), commands / edits / searches / tools (click to see more),
 * the plan, the approval and question cards, and errors. Texts, classes and
 * markup are the injection's.
 */

import { makeEl } from "./metre-engine-setup.ts";
import { esc, when } from "./metre-engine-store.ts";
import {
  diffHtml,
  formatFileSize,
  md,
  secondsBetween,
  spanText,
  type StageItem,
  type StageSummary,
} from "./metre-engine-text.ts";

export type ThinkMark = { live?: boolean; folded?: boolean; timer?: unknown };

export interface RowContext {
  doc: Document;
  /** Item ids whose line is clicked open. */
  open: Set<string>;
  think: Map<string, ThinkMark>;
  shortPath(file: string | undefined): string;
  /** Redraws one row in place (a line clicked open / shut). */
  replaceRow(item: StageItem, summary: StageSummary | null | undefined): void;
  /** Redraws the whole stage. */
  paint(): void;
  respond(item: StageItem, params: Record<string, unknown>): void;
  /** 「照这个方案做」: plan mode off, then send the go-ahead. */
  runPlan(): void;
  /** 「去登录」 on a not-signed-in error: the setup card at the top. */
  showSetup(engine: string): void;
  setTimer?: (fn: () => void, ms: number) => unknown;
}

const DECISION_WORD: Record<string, string> = {
  accept: "批准",
  acceptForSession: "这次对话都批准",
  acceptAlways: "以后都批准",
  decline: "不行",
  cancel: "取消这一步",
};

// The stage copies this cache key to data-sig. Keep it bounded and avoid
// embedding the body in markup, especially when the detail is collapsed.
function bodyKey(text = ""): string {
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b, 33) ^ code;
  }
  return `${text.length}:${a >>> 0}:${b >>> 0}`;
}

/** What a row's look depends on: a row is redrawn only when this changes. */
export function sigOf(item: StageItem, ctx: Pick<RowContext, "open" | "think">): string {
  return JSON.stringify([
    item.kind,
    item.status,
    item.open,
    item.streaming,
    bodyKey(item.text),
    item.attachments?.length ?? 0,
    // Search/web result counts may change while their query text stays identical.
    // The row omits zero or absent counts, so share their cache signature.
    item.kind === "search" || item.kind === "web" ? item.count || null : null,
    item.kind === "command" ? [bodyKey(item.command), bodyKey(item.output)] : null,
    item.kind === "edit"
      ? [bodyKey(item.file), bodyKey(item.diff), item.additions, item.deletions]
      : null,
    item.prompt?.length ?? 0,
    item.exitCode,
    ctx.open.has(item.id),
    item.steps?.map((s) => s.status),
    ctx.think.get(item.id)?.folded,
  ]);
}

export function rowFor(
  item: StageItem,
  summary: StageSummary | null | undefined,
  ctx: RowContext,
): HTMLDivElement {
  const h = makeEl(ctx.doc);
  const setTimer = ctx.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const node = h("div", `pk-eng-row pk-eng-row--${item.kind}`);
  node.dataset.id = item.id;
  const open = ctx.open.has(item.id);
  const toggle = (label: string, inner: string, extra = "") => {
    node.innerHTML = `<button type="button" class="pk-eng-line" aria-expanded="${open}">${label}</button>${open ? `<div class="pk-eng-more">${inner}</div>` : ""}${extra}`;
    node.querySelector<HTMLButtonElement>(".pk-eng-line")!.addEventListener("click", () => {
      if (open) {
        ctx.open.delete(item.id);
      } else {
        ctx.open.add(item.id);
      }
      ctx.replaceRow(item, summary);
    });
  };
  const status = String(item.status || "");
  const dot =
    status === "completed" || status === "done"
      ? item.failed
        ? "fail"
        : "ok"
      : /run|progress|pending|stream/.test(status)
        ? "run"
        : item.failed
          ? "fail"
          : "ok";
  const text = String(item.text ?? "");
  switch (item.kind) {
    case "you": {
      const files = item.attachments?.length
        ? `<div class="pk-eng-you__files">${item.attachments
            .map(
              (a) =>
                `<span class="pk-eng-filepill" title="${esc(a.name)}">${a.type === "image" ? "图" : "文"} ${esc(a.name)}${a.sizeBytes ? ` <small>${esc(formatFileSize(a.sizeBytes))}</small>` : ""}</span>`,
            )
            .join("")}</div>`
        : "";
      const body = text ? `<div class="pk-eng-you__text">${esc(text).replace(/\n/g, "<br>")}</div>` : "";
      node.innerHTML = `<div class="pk-eng-you">${files}${body}</div>`;
      break;
    }
    case "reply":
      node.innerHTML = `<div class="pk-eng-reply">${md(text)}${item.streaming ? '<span class="pk-eng-caret"></span>' : ""}</div>`;
      break;
    case "thinking": {
      // Thinking (user 11-05, 11-21): shown in full while it streams; once the
      // block is out, after a short pause it folds itself into「思考了 N 秒」.
      // Already finished when the page opens → folded from the start.
      const mark = ctx.think.get(item.id) || {};
      ctx.think.set(item.id, mark);
      const secs = secondsBetween(item.startedAt, item.completedAt);
      const label = `思考了${secs ? " " + spanText(secs) : ""}`;
      if (item.streaming) {
        mark.live = true;
        node.innerHTML = `<div class="pk-eng-think pk-eng-think--live"><span class="pk-eng-think__label">思考中</span><div class="pk-eng-think__text">${esc(text)}</div></div>`;
      } else if (mark.live && !mark.folded) {
        if (!mark.timer) {
          mark.timer = setTimer(
            () => {
              mark.folded = true;
              ctx.paint();
            },
            Math.min(3600, 1800 + text.length * 3),
          );
        }
        node.innerHTML = `<div class="pk-eng-think"><span class="pk-eng-think__label">${label}</span><div class="pk-eng-think__text pk-eng-think__text--full">${esc(text)}</div></div>`;
      } else {
        toggle(
          `<span class="pk-eng-think__label">${label}</span>`,
          `<div class="pk-eng-think__text">${esc(text)}</div>`,
        );
      }
      break;
    }
    case "command": {
      const command = String(item.command || "");
      toggle(
        `<i class="pk-eng-dot pk-eng-dot--${dot}"></i><span class="pk-eng-verb">跑</span><code class="pk-eng-line__code">${esc(command.split("\n")[0].slice(0, 120))}</code>${item.exitCode != null ? `<span class="pk-eng-line__meta">退出码 ${item.exitCode}</span>` : ""}`,
        `<pre class="pk-eng-out"><span class="pk-eng-out__cmd">$ ${esc(command)}</span>\n${esc(item.output || "（没有输出）")}</pre>`,
      );
      break;
    }
    case "edit":
      toggle(
        `<i class="pk-eng-dot pk-eng-dot--${dot}"></i><span class="pk-eng-verb">改</span><span class="pk-eng-line__file" title="${esc(item.file)}">${esc(ctx.shortPath(item.file))}</span>${item.additions != null ? `<span class="pk-eng-add">+${item.additions}</span>` : ""}${item.deletions != null ? `<span class="pk-eng-del">−${item.deletions}</span>` : ""}`,
        item.diff
          ? `<pre class="pk-eng-diff pk-eng-diff--inline">${diffHtml(item.diff)}</pre>`
          : '<div class="pk-eng-quiet">无改动</div>',
      );
      break;
    case "search":
    case "web":
      node.innerHTML = `<div class="pk-eng-line pk-eng-line--flat"><i class="pk-eng-dot pk-eng-dot--${dot}"></i><span class="pk-eng-verb">${item.kind === "web" ? "查网页" : "找"}</span><span class="pk-eng-line__text">${esc(text)}</span>${item.count ? `<span class="pk-eng-line__meta">${item.count} 条</span>` : ""}</div>`;
      break;
    case "tool":
      toggle(
        `<i class="pk-eng-dot pk-eng-dot--${dot}"></i><span class="pk-eng-verb">用</span><span class="pk-eng-line__text">${esc(item.name)}</span>`,
        `<pre class="pk-eng-out">${esc(text)}</pre>`,
      );
      break;
    case "todo":
      node.innerHTML = `<div class="pk-eng-todo"><div class="pk-eng-todo__head">Plan</div>${item.explanation ? `<p class="pk-eng-quiet">${esc(item.explanation)}</p>` : ""}<ol>${(item.steps || []).map((step) => `<li class="pk-eng-todo__step pk-eng-todo__step--${esc(step.status)}">${esc(step.text)}</li>`).join("")}</ol></div>`;
      break;
    case "plan": {
      node.innerHTML = `<div class="pk-eng-score"><div class="pk-eng-score__head">Score <span>方案</span></div><div class="pk-eng-reply">${md(text)}</div></div>`;
      if (!item.streaming && summary?.thread?.plan && summary.items.at(-1)?.id === item.id) {
        const go = h("button", "pk-eng-btn pk-eng-btn--primary", "照这个方案做");
        go.addEventListener("click", () => ctx.runPlan());
        node.querySelector(".pk-eng-score")!.append(go);
      }
      break;
    }
    case "approval":
      node.append(approvalCard(item, ctx));
      break;
    case "question":
      node.append(questionCard(item, ctx));
      break;
    case "error": {
      const name = summary?.thread?.engineName || "引擎";
      const notSignedIn = text.startsWith("还没登录");
      const said =
        item.failureClass === "usage_limit"
          ? `${name} 的额度用完了` +
            (item.resetAt
              ? `，${when(item.resetAt)} 恢复。这期间可以换一个引擎，或者回到 Metre 自己做。`
              : "。")
          : notSignedIn
            ? `${name} 还没登录（或者登录过期了）。点「去登录」，用你自己的账号登录，登录好了再说一遍。`
            : text;
      const card = h(
        "div",
        "pk-eng-card pk-eng-card--warn",
        `<div class="pk-eng-card__head">没奏成</div><p>${esc(said)}</p>${item.detail && item.detail !== said ? `<details class="pk-eng-detail"><summary>详情</summary><p>${esc(item.detail)}</p></details>` : ""}`,
      );
      const engine = summary?.thread?.engine;
      if (notSignedIn && engine) {
        const login = h("button", "pk-eng-btn pk-eng-btn--primary", "去登录");
        login.addEventListener("click", () => ctx.showSetup(engine));
        card.append(login);
      }
      node.append(card);
      break;
    }
    default:
      node.innerHTML = `<div class="pk-eng-note">${esc(text)}</div>`;
  }
  return node;
}

function approvalCard(item: StageItem, ctx: RowContext): HTMLDivElement {
  const h = makeEl(ctx.doc);
  const card = h("div", "pk-eng-card pk-eng-card--ask" + (item.open ? "" : " pk-eng-card--closed"));
  const what =
    item.requestKind === "file_change" || item.requestKind === "apply_patch"
      ? "改文件"
      : item.requestKind === "command" || item.requestKind === "exec"
        ? "跑命令"
        : item.app || item.requestKind || "";
  card.innerHTML = `<div class="pk-eng-card__head">${item.open ? "等你点头" : "已处理"}<span>${esc(what)}</span></div>
          ${item.prompt ? `<pre class="pk-eng-card__prompt">${esc(item.prompt)}</pre>` : ""}${item.reason ? `<p class="pk-eng-quiet">${esc(item.reason)}</p>` : ""}`;
  if (item.open) {
    const acts = h("div", "pk-eng-card__acts");
    const options = item.options?.length
      ? item.options
      : [
          { decision: "accept", label: "批准" },
          { decision: "acceptForSession", label: "这次对话都批准" },
          { decision: "decline", label: "不行" },
        ];
    const note = h("input", "pk-eng-card__note");
    note.placeholder = "不行的话，可以附一句为什么（可不填）";
    for (const option of options) {
      const word = DECISION_WORD[option.decision] || option.label;
      const btn = h(
        "button",
        "pk-eng-btn" + (option.decision === "accept" ? " pk-eng-btn--primary" : ""),
        esc(word),
      );
      if ("warning" in option && option.warning) {
        btn.title = option.warning;
      }
      btn.addEventListener("click", () => {
        const feedback = note.value.trim();
        ctx.respond(item, {
          decision: option.decision,
          ...(feedback && /decline|cancel/.test(option.decision) ? { feedback } : {}),
        });
      });
      acts.append(btn);
    }
    card.append(acts, note);
  }
  return card;
}

function questionCard(item: StageItem, ctx: RowContext): HTMLDivElement {
  const h = makeEl(ctx.doc);
  const card = h("div", "pk-eng-card pk-eng-card--ask" + (item.open ? "" : " pk-eng-card--closed"));
  card.innerHTML = `<div class="pk-eng-card__head">${item.open ? "它想问你" : "已回答"}</div>`;
  const picks: Record<string, string[]> = {};
  const own = new Map<string, HTMLInputElement>();
  const questions = item.questions || [];
  for (const q of questions) {
    const block = h(
      "div",
      "pk-eng-q",
      `<div class="pk-eng-q__head">${esc(q.header)}</div><p>${esc(q.question)}</p>`,
    );
    if (item.open) {
      const opts = h("div", "pk-eng-q__opts");
      for (const option of q.options) {
        const btn = h(
          "button",
          "pk-eng-btn",
          `${esc(option.label)}${option.description ? `<small>${esc(option.description)}</small>` : ""}`,
        );
        btn.setAttribute("aria-pressed", "false");
        btn.addEventListener("click", () => {
          const list = (picks[q.id] ||= []);
          const at = list.indexOf(option.value);
          if (q.multiSelect) {
            if (at >= 0) {
              list.splice(at, 1);
            } else {
              list.push(option.value);
            }
          } else {
            list.splice(0, list.length, option.value);
            for (const other of opts.children) {
              other.setAttribute("aria-pressed", "false");
            }
          }
          btn.setAttribute("aria-pressed", String(list.includes(option.value)));
        });
        opts.append(btn);
      }
      block.append(opts);
      if (q.allowCustom) {
        const input = h("input", "pk-eng-card__note");
        input.placeholder = "或者自己写";
        input.dataset.q = q.id;
        own.set(q.id, input);
        block.append(input);
      }
    }
    card.append(block);
  }
  if (item.open) {
    const submit = h("button", "pk-eng-btn pk-eng-btn--primary", "回答它");
    submit.addEventListener("click", () => {
      const answers: Record<string, string | string[]> = {};
      for (const q of questions) {
        const written = own.get(q.id)?.value.trim();
        const chosen = picks[q.id] || [];
        answers[q.id] = written
          ? q.multiSelect
            ? [...chosen, written]
            : written
          : q.multiSelect
            ? chosen
            : (chosen[0] ?? "");
      }
      ctx.respond(item, { answers });
    });
    card.append(submit);
  }
  return card;
}
