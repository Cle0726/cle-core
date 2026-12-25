/**
 * 违规词脱敏弹层逻辑（纯函数 + 可注入依赖的控制器），从 laolao-desensitize.js 移植。
 * 本文件不访问全局 document，所有宿主环境交互都通过 DesensitizeControllerDeps
 * 注入，方便在 jsdom 环境下做单元测试；导入本模块本身不产生任何副作用。
 */

export interface DesensitizeModel {
  id: string;
  label: string;
}

export const BTN_CLASS = "laolao-desensitize-btn";
export const POP_ID = "laolao-desensitize-pop";
export const STYLE_ID = "laolao-desensitize-css";
export const DRAFT_SRC_KEY = "laolao:ds-src";
export const DRAFT_TGT_KEY = "laolao:ds-tgt";

export const MODELS: readonly DesensitizeModel[] = [
  { id: "mm/gemini-2.5-flash", label: "Gemini 2.5 Flash · 极速推荐" },
  { id: "mm/gemini-3.5-flash-low", label: "Gemini 3.5 Flash" },
  { id: "mm/gemini-3.7-flash-tiered", label: "Gemini 3.7 Flash" },
  { id: "mm/gemini-3.8-flash-tiered", label: "Gemini 3.8 Flash" },
  { id: "mm/gemini-4-argon-high", label: "Gemini 4 Argon" },
  { id: "mm/gemini-2.5-flash-thinking", label: "Gemini 2.5 Flash Thinking" },
  { id: "mm/gemini-3.1-pro-preview", label: "Gemini 3.1 Pro" },
  { id: "mm/gemini-3-pro-preview", label: "Gemini 3 Pro" },
  { id: "mm/claude-sonnet-4-6", label: "Claude Sonnet 4.6 · 深度" },
  { id: "mm/gpt-oss-120b-medium", label: "GPT-OSS 120B" },
];

const DEFAULT_MODEL_ID = MODELS[0]?.id ?? "";

/* ── 模式检测 ── */

export function computeIsUnrestricted(modeAttr: string | null, sessionKey: string): boolean {
  if (modeAttr) {
    return modeAttr === "unrestricted";
  }
  return sessionKey.startsWith("agent:unrestricted:");
}

/* ── 报错文案 ── */

const ERROR_ZH_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/timeout|timed out|超时/i, "网关没有及时回应，请稍后再试"],
  [
    /socket unavailable|disconnect|ECONNREFUSED|ECONNRESET|fetch failed|network|closed/i,
    "还没连上网关，请稍后再试",
  ],
];

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  return "";
}

/** Log only a closed category, never the exception or its provider/user contents. */
function diagnosticCategory(error: unknown): "timeout" | "network" | "upstream" | "redacted" {
  const message = extractErrorMessage(error);
  if (/^上游模型响应异常\s*\(\d+\)/.test(message)) {
    return "upstream";
  }
  if (ERROR_ZH_PATTERNS[0]?.[0].test(message)) {
    return "timeout";
  }
  if (ERROR_ZH_PATTERNS[1]?.[0].test(message)) {
    return "network";
  }
  return "redacted";
}

export function friendlyError(error: unknown): string {
  const original = extractErrorMessage(error);
  const upstreamMatch = original.match(/^上游模型响应异常\s*\((\d+)\)/);
  if (upstreamMatch) {
    const code = upstreamMatch[1] ?? "";
    return `上游模型出错了（${code}），可以换个模型或稍后再试`;
  }
  const hit = ERROR_ZH_PATTERNS.find(([pattern]) => pattern.test(original));
  if (hit) {
    return hit[1];
  }
  // A provider can return an arbitrary Chinese string containing the private
  // input (or credentials). Only our known fixed local errors may pass through.
  if (original === "模型无输出" || original === "网关未连接" || original === "网关未就绪") {
    return original;
  }
  return "改写没有完成，请稍后再试";
}

/* ── 草稿持久化 ── */

export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readDraft(storage: DraftStorage, key: string): string {
  return storage.getItem(key) ?? "";
}

export function writeDraft(storage: DraftStorage, key: string, value: string): void {
  storage.setItem(key, value);
}

/* ── 改写请求 ── */

export interface RewritePayload {
  prompt: string;
  model: string;
}

export function buildRewritePayload(prompt: string, model: string): RewritePayload {
  return { prompt, model };
}

export function extractRewrittenText(response: unknown): string {
  const record =
    response !== null && typeof response === "object"
      ? (response as Record<string, unknown>)
      : null;
  const rewritten = record?.rewritten;
  if (typeof rewritten === "string" && rewritten.length > 0) {
    return rewritten;
  }
  const message = record?.message;
  if (typeof message === "string" && message.length > 0) {
    throw new Error(message);
  }
  throw new Error("模型无输出");
}

/* ── 样式（常规选择器优先级与主题属性配色） ── */

export const DESENSITIZE_CSS = `
.${BTN_CLASS} {
  display:inline-flex;align-items:center;justify-content:center;gap:3px;
  height:28px;min-width:28px;padding:0 8px;
  border:1px solid rgba(255,255,255,.56);border-radius:999px;
  background:linear-gradient(135deg,rgba(255,252,253,.72),rgba(250,224,238,.58));
  -webkit-backdrop-filter:blur(14px) saturate(1.1);backdrop-filter:blur(14px) saturate(1.1);
  color:#8c4a6a;cursor:pointer;
  font:600 10.5px/1 ui-sans-serif,system-ui,sans-serif;
  white-space:nowrap;
  box-shadow:0 1px 3px rgba(84,42,65,.08),inset 0 1px rgba(255,255,255,.7);
  transition:all .18s ease;order:7;
}
.${BTN_CLASS}:hover,.${BTN_CLASS}.is-open {
  background:linear-gradient(135deg,rgba(255,252,253,.88),rgba(246,212,232,.76));
  border-color:rgba(255,255,255,.78);color:#6d3650;
  box-shadow:0 3px 10px rgba(84,42,65,.13),inset 0 1px rgba(255,255,255,.82);
}
.ds-btn-icon{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.45;stroke-linejoin:round;stroke-linecap:round}
.ds-btn-shield{fill:currentColor;fill-opacity:.12}
.ds-btn-bolt{fill:currentColor;stroke:none}
.ds-btn-text{pointer-events:none}

#${POP_ID} {
  position:fixed;z-index:2147483000;
  width:min(310px,calc(100vw - 20px));
  padding:10px;
  color:#57364a;
  background:linear-gradient(145deg,rgba(255,252,253,.82),rgba(251,228,241,.68));
  border:1px solid rgba(255,255,255,.76);
  -webkit-backdrop-filter:blur(28px) saturate(1.16);backdrop-filter:blur(28px) saturate(1.16);
  border-radius:18px;
  box-shadow:0 16px 40px rgba(84,42,65,.16),inset 0 1px rgba(255,255,255,.78);
  display:flex;flex-direction:column;gap:7px;
  animation:ds-pop-in .2s cubic-bezier(.2,.78,.28,1) both;
}
#${POP_ID}::before{content:"";position:absolute;inset:0 12px auto;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.92),transparent);pointer-events:none}

.ds-head{display:flex;align-items:center;gap:6px}
.ds-head__title{display:flex;align-items:center;gap:4px;font-size:11.5px;font-weight:680;color:#6a4359;letter-spacing:.04em;white-space:nowrap}
.ds-head__title svg{width:14px;height:14px;stroke:#ca4e84;fill:none;stroke-width:1.4;stroke-linejoin:round}
.ds-head__title svg path:first-child{fill:#ca4e84;fill-opacity:.14}
.ds-bolt{fill:#ca4e84;stroke:none}

.ds-select{
  flex:1;min-width:0;height:24px;padding:0 6px;
  border-radius:8px;border:1px solid #9e5f80;
  background:linear-gradient(135deg,rgba(255,255,255,.48),rgba(255,240,248,.4));
  color:#57364a;font-size:10.5px;font-weight:500;outline:none;
  transition:border-color .16s;
}
.ds-select:focus{border-color:#a83e70}

.ds-input{
  width:100%;box-sizing:border-box;
  padding:7px 9px;border-radius:10px;
  border:1px solid #9e5f80;
  background:linear-gradient(145deg,rgba(255,255,255,.42),rgba(255,240,248,.32));
  color:#57364a;font:12px/1.45 ui-sans-serif,system-ui,sans-serif;
  resize:vertical;outline:none;
  transition:border-color .16s,background .16s;
}
.ds-input:focus{
  border-color:#a83e70;
  background:linear-gradient(145deg,rgba(255,255,255,.68),rgba(255,240,248,.52));
}
.ds-input::placeholder{color:#86596f}

.ds-output{
  background:linear-gradient(145deg,rgba(255,248,252,.52),rgba(251,228,241,.38));
  border-color:#9e5f80;
  font-size:11.5px;
}

.ds-bar{display:flex;align-items:center;justify-content:space-between}

.ds-status{font-size:10px;font-weight:500;color:#7a5068}

.ds-run{
  display:inline-flex;align-items:center;gap:4px;
  height:26px;padding:0 10px;
  border:1px solid #8f2f5b;border-radius:999px;
  background:linear-gradient(135deg,#b23a6f,#a3325f);
  color:#fff;font-size:11px;font-weight:680;cursor:pointer;
  box-shadow:0 2px 8px rgba(202,78,132,.22);
  transition:all .16s ease;
}
.ds-run:hover:not(:disabled){
  background:linear-gradient(135deg,#b8427a,#a8356a);
  box-shadow:0 4px 14px rgba(202,78,132,.3);
}
.ds-run:disabled{opacity:.6;cursor:wait}

.ds-spin{width:12px;height:12px;display:none;animation:ds-spin .8s linear infinite}

.ds-result{display:flex;flex-direction:column;gap:6px;animation:ds-fade-in .2s ease}

.ds-apply{
  align-self:flex-end;
  height:24px;padding:0 10px;
  border:1px solid #22634a;border-radius:999px;
  background:linear-gradient(135deg,#2e7a5b,#286f53);
  color:#fff;font-size:10.5px;font-weight:680;cursor:pointer;
  box-shadow:0 2px 6px rgba(74,162,128,.18);
  transition:all .14s ease;
}
.ds-apply:hover{
  background:linear-gradient(135deg,#348363,#2b7558);
  box-shadow:0 3px 10px rgba(74,162,128,.26);
}

:is(html[data-theme-mode="dark"],html[data-pinkie-night]) #${POP_ID}{color:#f1e4ec;color-scheme:dark;background:linear-gradient(145deg,rgba(46,30,42,.96),rgba(34,22,34,.95));border-color:rgba(255,255,255,.14);box-shadow:0 16px 40px rgba(0,0,0,.42),inset 0 1px rgba(255,255,255,.06)}
:is(html[data-theme-mode="dark"],html[data-pinkie-night]) #${POP_ID}::before{background:linear-gradient(90deg,transparent,rgba(255,255,255,.16),transparent)}
:is(html[data-theme-mode="dark"],html[data-pinkie-night]) .ds-head__title{color:#e3cbd9}
:is(html[data-theme-mode="dark"],html[data-pinkie-night]) .ds-head__title svg{stroke:#f08cba}
:is(html[data-theme-mode="dark"],html[data-pinkie-night]) .ds-head__title svg path:first-child,:is(html[data-theme-mode="dark"],html[data-pinkie-night]) .ds-bolt{fill:#f08cba}
:is(html[data-theme-mode="dark"],html[data-pinkie-night]) :is(.ds-select,.ds-input){background:rgba(255,255,255,.06);border-color:#a77a93;color:#f1e4ec}
:is(html[data-theme-mode="dark"],html[data-pinkie-night]) :is(.ds-select,.ds-input):focus{background:rgba(255,255,255,.09);border-color:#f08cba}
:is(html[data-theme-mode="dark"],html[data-pinkie-night]) .ds-output{background:rgba(255,255,255,.04)}
:is(html[data-theme-mode="dark"],html[data-pinkie-night]) .ds-input::placeholder{color:#c0a3b5}
:is(html[data-theme-mode="dark"],html[data-pinkie-night]) .ds-status{color:#c4a8b9}
:is(html[data-theme-mode="dark"],html[data-pinkie-night]) .ds-run{border-color:#e283ad}
:is(html[data-theme-mode="dark"],html[data-pinkie-night]) .ds-apply{border-color:#6cc59f}
html[data-theme-mode="dark"] .${BTN_CLASS}{
  background:linear-gradient(135deg,rgba(255,249,252,.68),rgba(248,220,236,.55));
  border-color:rgba(255,255,255,.48);color:#8c4a6a;
}
/* B11: the resting trigger sits on the pink fog in daytime; --fog-muted is too faint there, so it reads --muted-strong. Night, Metre and the pressed state keep their colours. */
html:not([data-laolao-plain-composer]):not([data-pinkie-night]):not([data-theme-mode="dark"]):not([data-laolao-mode="metre"]) .agent-chat__input .${BTN_CLASS}:not([aria-pressed="true"]):not(.is-active){--fog-muted:var(--muted-strong)}

@keyframes ds-pop-in{from{opacity:0;transform:translateY(6px) scale(.975)}to{opacity:1;transform:translateY(0) scale(1)}}
@keyframes ds-spin{to{transform:rotate(360deg)}}
@keyframes ds-fade-in{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:translateY(0)}}
@media(prefers-reduced-motion:reduce){#${POP_ID},.ds-spin,.ds-result{animation:none;transition:none}}
`;

/* ── 弹层 DOM 构建 ── */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildModelOptionsMarkup(): string {
  return MODELS.map(
    (model) => `<option value="${model.id}">${escapeHtml(model.label)}</option>`,
  ).join("");
}

function buildPopoverMarkup(targetValue: string): string {
  return `
<div class="ds-head">
  <div class="ds-head__title">
    <svg viewBox="0 0 24 24"><path d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3Z"/><path d="M11 14h2l1-4h-1.5L13.5 7h-3L9 12h2z" class="ds-bolt"/></svg>
    <span>违规词脱敏</span>
  </div>
  <select class="ds-select" id="ds-model">${buildModelOptionsMarkup()}</select>
</div>
<textarea class="ds-input" id="ds-src" rows="2" placeholder="输入敏感目标 / 违规词提问..."></textarea>
<div class="ds-bar">
  <span class="ds-status" id="ds-status">就绪</span>
  <button type="button" class="ds-run" id="ds-run">
    <svg class="ds-spin" id="ds-spin" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" fill="none" opacity=".3"/><path d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" fill="currentColor"/></svg>
    <span id="ds-run-label">⚡ 改写</span>
  </button>
</div>
<div class="ds-result" id="ds-result" style="display:${targetValue ? "flex" : "none"}">
  <textarea class="ds-input ds-output" id="ds-tgt" rows="3" placeholder="改写结果..."></textarea>
  <button type="button" class="ds-apply" id="ds-apply">✓ 填入输入框</button>
</div>`;
}

const TRIGGER_BUTTON_MARKUP =
  '<svg class="ds-btn-icon" viewBox="0 0 24 24"><path class="ds-btn-shield" d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3Z"/><path class="ds-btn-bolt" d="M11 14h2l1-4h-1.5L13.5 7h-3L9 12h2z"/></svg><span class="ds-btn-text">脱敏</span>';

/* ── 控制器 ── */

export interface DesensitizeControllerDeps {
  document: Document;
  storage: DraftStorage;
  isUnrestricted: () => boolean;
  getTextArea: () => HTMLTextAreaElement | null;
  setTextAreaValue: (textarea: HTMLTextAreaElement, value: string) => void;
  toast: (message: string) => void;
  setInterval: (handler: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearInterval: (handle: ReturnType<typeof setTimeout>) => void;
  gwRequest?: (method: string, payload: unknown, timeoutMs: number) => Promise<unknown>;
}

export interface DesensitizeController {
  syncButton: (actions: Element) => void;
  openPopover: (anchor: HTMLElement) => HTMLElement;
  closePopover: () => void;
  isPopoverOpen: () => boolean;
  ensureStyleMounted: () => void;
}

interface RunRewriteRefs {
  srcEl: HTMLTextAreaElement | null;
  tgtEl: HTMLTextAreaElement | null;
  runBtn: HTMLButtonElement | null;
  runLabel: HTMLElement | null;
  spinEl: HTMLElement | null;
  statusEl: HTMLElement | null;
  resultEl: HTMLElement | null;
  selectEl: HTMLSelectElement | null;
}

export function createDesensitizeController(
  deps: DesensitizeControllerDeps,
): DesensitizeController {
  const doc = deps.document;
  let popEl: HTMLDivElement | null = null;
  let timerHandle: ReturnType<typeof setTimeout> | null = null;
  let outsidePointerHandler: ((event: Event) => void) | null = null;
  let escapeHandler: ((event: KeyboardEvent) => void) | null = null;

  const isPopoverOpen = (): boolean => popEl !== null;

  const closePopover = (): void => {
    if (timerHandle !== null) {
      deps.clearInterval(timerHandle);
      timerHandle = null;
    }
    if (popEl) {
      popEl.remove();
      popEl = null;
    }
    doc.querySelectorAll(`.${BTN_CLASS}`).forEach((node) => node.classList.remove("is-open"));
    if (outsidePointerHandler) {
      doc.removeEventListener("pointerdown", outsidePointerHandler, true);
      outsidePointerHandler = null;
    }
    if (escapeHandler) {
      doc.removeEventListener("keydown", escapeHandler);
      escapeHandler = null;
    }
  };

  const ensureStyleMounted = (): void => {
    if (doc.getElementById(STYLE_ID)) {
      return;
    }
    const styleEl = doc.createElement("style");
    styleEl.id = STYLE_ID;
    styleEl.textContent = DESENSITIZE_CSS;
    doc.head.appendChild(styleEl);
  };

  const runRewrite = async (pop: HTMLElement, refs: RunRewriteRefs): Promise<void> => {
    const ownsPopover = () => popEl === pop && deps.isUnrestricted();
    if (!ownsPopover() || refs.runBtn?.disabled) {
      return;
    }
    const prompt = refs.srcEl?.value.trim() ?? "";
    if (!prompt) {
      if (refs.statusEl) {
        refs.statusEl.textContent = "请先输入";
      }
      refs.srcEl?.focus();
      return;
    }

    if (refs.runBtn) {
      refs.runBtn.disabled = true;
    }
    if (refs.spinEl) {
      refs.spinEl.style.display = "block";
    }
    if (refs.runLabel) {
      refs.runLabel.textContent = "改写中";
    }

    let elapsedMs = 0;
    if (refs.statusEl) {
      refs.statusEl.textContent = "请求中 0s";
    }
    const ownTimer = deps.setInterval(() => {
      if (!ownsPopover()) {
        return;
      }
      elapsedMs += 100;
      if (refs.statusEl) {
        refs.statusEl.textContent = `生成中 ${(elapsedMs / 1000).toFixed(1)}s`;
      }
    }, 100);
    timerHandle = ownTimer;

    try {
      const rpc = deps.gwRequest;
      if (typeof rpc !== "function") {
        throw new Error("网关未就绪");
      }
      const model = refs.selectEl?.value ?? DEFAULT_MODEL_ID;
      const response = await rpc(
        "pinkie.desensitize.rewrite",
        buildRewritePayload(prompt, model),
        50000,
      );
      // Closing the dialog or changing mode invalidates the in-flight
      // request. A delayed response must never overwrite another draft.
      if (!ownsPopover()) {
        return;
      }
      const rewritten = extractRewrittenText(response);

      if (refs.tgtEl) {
        refs.tgtEl.value = rewritten;
      }
      writeDraft(deps.storage, DRAFT_TGT_KEY, rewritten);
      if (refs.resultEl) {
        refs.resultEl.style.display = "flex";
      }
      if (refs.statusEl) {
        refs.statusEl.textContent = `完成 ${(elapsedMs / 1000).toFixed(1)}s ✓`;
      }
    } catch (error) {
      console.warn("[pinkie-desensitize] 改写失败", diagnosticCategory(error));
      if (ownsPopover() && refs.statusEl) {
        refs.statusEl.textContent = `失败：${friendlyError(error)}`;
      }
    } finally {
      // A previous response must not clear the next dialog's progress clock.
      if (popEl === pop && timerHandle === ownTimer) {
        deps.clearInterval(ownTimer);
        timerHandle = null;
      }
      if (ownsPopover()) {
        if (refs.runBtn) {
          refs.runBtn.disabled = false;
        }
        if (refs.spinEl) {
          refs.spinEl.style.display = "none";
        }
        if (refs.runLabel) {
          refs.runLabel.textContent = "⚡ 改写";
        }
      }
    }
  };

  const openPopover = (anchor: HTMLElement): HTMLElement => {
    ensureStyleMounted();
    if (popEl) {
      return popEl;
    }
    anchor.classList.add("is-open");

    const liveTextArea = deps.getTextArea();
    const liveValue = liveTextArea?.value.trim() ?? "";
    const sourceValue = liveValue || readDraft(deps.storage, DRAFT_SRC_KEY);
    const targetValue = readDraft(deps.storage, DRAFT_TGT_KEY);

    const pop = doc.createElement("div");
    pop.id = POP_ID;
    pop.innerHTML = buildPopoverMarkup(targetValue);
    doc.body.appendChild(pop);
    popEl = pop;
    const view = doc.defaultView;
    if (view) {
      // Match the legacy trigger-relative positioning, including the 8px
      // margin on narrow windows and its bottom gap above the composer.
      const rect = anchor.getBoundingClientRect();
      pop.style.left = `${Math.max(8, Math.min(rect.right - 310, view.innerWidth - 318))}px`;
      pop.style.bottom = `${Math.max(8, view.innerHeight - rect.top + 6)}px`;
    }

    const refs: RunRewriteRefs = {
      srcEl: pop.querySelector<HTMLTextAreaElement>("#ds-src"),
      tgtEl: pop.querySelector<HTMLTextAreaElement>("#ds-tgt"),
      runBtn: pop.querySelector<HTMLButtonElement>("#ds-run"),
      runLabel: pop.querySelector<HTMLElement>("#ds-run-label"),
      spinEl: pop.querySelector<HTMLElement>("#ds-spin"),
      statusEl: pop.querySelector<HTMLElement>("#ds-status"),
      resultEl: pop.querySelector<HTMLElement>("#ds-result"),
      selectEl: pop.querySelector<HTMLSelectElement>("#ds-model"),
    };

    if (refs.srcEl) {
      refs.srcEl.value = sourceValue;
    }
    if (refs.tgtEl) {
      refs.tgtEl.value = targetValue;
    }

    const srcEl = refs.srcEl;
    const tgtEl = refs.tgtEl;
    srcEl?.addEventListener("input", () => writeDraft(deps.storage, DRAFT_SRC_KEY, srcEl.value));
    tgtEl?.addEventListener("input", () => writeDraft(deps.storage, DRAFT_TGT_KEY, tgtEl.value));

    refs.runBtn?.addEventListener("click", () => {
      void runRewrite(pop, refs);
    });

    const applyBtn = pop.querySelector<HTMLButtonElement>("#ds-apply");
    applyBtn?.addEventListener("click", () => {
      if (popEl !== pop || !deps.isUnrestricted()) {
        return;
      }
      const value = tgtEl?.value.trim() ?? "";
      if (!value) {
        return;
      }
      const textarea = deps.getTextArea();
      if (textarea) {
        deps.setTextAreaValue(textarea, value);
      }
      deps.toast("✅ 已填入输入框");
      closePopover();
    });

    outsidePointerHandler = (event: Event) => {
      const target = event.target as Node | null;
      if (target && !pop.contains(target) && !anchor.contains(target)) {
        closePopover();
      }
    };
    doc.addEventListener("pointerdown", outsidePointerHandler, true);

    escapeHandler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closePopover();
      }
    };
    doc.addEventListener("keydown", escapeHandler);

    return pop;
  };

  const createButton = (): HTMLButtonElement => {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = BTN_CLASS;
    btn.title = "违规词脱敏";
    btn.innerHTML = TRIGGER_BUTTON_MARKUP;
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (isPopoverOpen()) {
        closePopover();
      } else {
        openPopover(btn);
      }
    });
    return btn;
  };

  const syncButton = (actions: Element): void => {
    ensureStyleMounted();
    if (!deps.isUnrestricted()) {
      doc.querySelectorAll(`.${BTN_CLASS}`).forEach((node) => node.remove());
      closePopover();
      return;
    }
    if (actions.querySelector(`.${BTN_CLASS}`)) {
      return;
    }
    actions.appendChild(createButton());
  };

  return { syncButton, openPopover, closePopover, isPopoverOpen, ensureStyleMounted };
}
