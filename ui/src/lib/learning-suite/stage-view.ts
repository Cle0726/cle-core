/**
 * K6: the learning stage controller, ported from super-pinkie
 * `ui/injections/laolao-learning-stage.js`.
 *
 * - fallback quiz stage above the composer for a legacy activity that no inline card owns
 *   (asking → evaluating → explained, item tabs, hint, confidence, grade correction, sources);
 * - hides internal learning control turns in the transcript;
 * - the composer 「笔记」 button that opens the study desk notebook;
 * - the 「记笔记」 selection action and the learning toast;
 * - the notebook entry points (`open` / `close` / `quiz` / `retry` / `correction`).
 *
 * Everything the injection read from the page (gateway, study desk, reward, library, study
 * conversation, desk chat, inline cards, selection registry, DOM observer, timers) is
 * injected, so the module has no globals. Prompts and markers come from `stage.ts`.
 */
import { bindDocumentReadLifecycle } from "../document-read-lifecycle.ts";
import {
  LEARNING_CONTROL_MARKERS as MARK,
  buildLearningExplainPrompt,
  buildLearningNextQuestionPrompt,
  extractLearningActivityItems as activityItems,
  formatLearningAnswerLabel as answerLabel,
  isInternalLearningControlMessage,
  resolveLearningItemPhase as itemPhase,
  type LearningStageActivity,
  type LearningStageItem,
} from "./stage.ts";

export type StageRequest = (
  method: string,
  params?: unknown,
  timeoutMs?: number,
) => Promise<unknown>;

type Source = {
  bookId?: string;
  location?: number;
  title?: string;
  label?: string;
  quote?: string;
};
type Criterion = { id?: string; label?: string; met?: boolean | null; feedback?: string };
type StageResult = {
  correct?: boolean | null;
  keyPoint?: string;
  explanation?: string;
  feedback?: string;
  attemptId?: string;
  criteria?: Criterion[];
  gradingConflict?: boolean;
  gradeSource?: string;
  correctionReason?: string;
  errorType?: string;
  error_type?: string;
  reviewMessage?: string;
  reviewedNotes?: Array<{ nextReviewAt?: number | string }>;
};
type Item = LearningStageItem & { result?: StageResult; sources?: Source[] };
type Activity = LearningStageActivity & { items?: Item[]; sources?: Source[] };
export type StageRemote = {
  sessionKey?: string;
  enabled?: boolean;
  revision?: number | string;
  current?: Activity | null;
};
type Note = Record<string, unknown> & { id?: string };
type Step = {
  kind?: string;
  sessionKey?: string;
  attemptId?: string;
  bookId?: string;
  location?: number;
  topic?: string;
  label?: string;
};
type Selected = { text: string; assistant?: Element | null; library?: unknown; desk?: boolean };
type Draft = {
  answer: unknown;
  confidence: number | null;
  hintUsed: boolean;
  submissionId?: string;
};
type WatchHandle = {
  watch: (target: Node, options: MutationObserverInit) => void;
  disconnect: () => void;
};

export type LearningStageDeps = {
  document: Document;
  window: Pick<Window, "addEventListener" | "removeEventListener"> & {
    location?: Location;
    dispatchEvent?: (event: Event) => boolean;
  };
  request: () => StageRequest | undefined;
  uid: () => string;
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  createDomObserver: (callback: MutationCallback) => WatchHandle | null;
  studyDesk: () =>
    | {
        icon?: (name: string, opts: unknown) => Node | null;
        sticker?: (name: string) => string;
        go?: (view: string, opts?: unknown) => void;
      }
    | undefined;
  deskReward: () =>
    | { sound?: (kind: string) => void; sticker?: (host: Element, kind: string) => void }
    | undefined;
  studyConversation: () =>
    | {
        active?: () => boolean;
        sessionKey?: () => string;
        send?: (message: string) => Promise<unknown>;
        retry?: (attemptId: string) => Promise<unknown>;
      }
    | undefined;
  deskChat: () =>
    | {
        active?: () => boolean;
        collectSelection?: (sel: Selected, kind: string) => Promise<unknown>;
      }
    | undefined;
  library: () =>
    | {
        open?: (bookId: string, at: unknown) => Promise<unknown>;
        saveSelection?: (sel: Selected) => Promise<unknown>;
      }
    | undefined;
  inline: () => { hasActivity?: (sessionKey: string, id: string) => boolean } | undefined;
  selectionActions: () =>
    | { register?: (id: string, action: unknown) => void; unregister?: (id: string) => unknown }
    | undefined;
};

export type LearningNotesApi = {
  open: (options?: unknown) => void;
  close: () => void;
  quiz: (notes: unknown) => Promise<unknown>;
  retry: (step?: Step, button?: HTMLButtonElement | null) => Promise<unknown>;
  correction: (root: Element, attemptId: string | undefined, correct: unknown) => void;
};

export type LearningStageController = {
  start: () => void;
  stop: () => void;
  notes: LearningNotesApi;
  render: (remote: StageRemote | null) => void;
  current: () => StageRemote | null;
};

const ASSET = "/laolao-learning-question.png";
const NOTEBOOK_SESSION = "agent:learning:notes-library";
const ERROR_LABELS: Record<string, string> = {
  concept: "概念理解",
  method: "解题方法",
  reading: "审题",
  careless: "疏漏",
  memory: "记忆",
};
const message = (error: unknown, fallback: string): string =>
  (error instanceof Error && error.message) || fallback;

export function createLearningStage(deps: LearningStageDeps): LearningStageController {
  const doc = deps.document;
  const win = deps.window;
  const state = {
    sessionKey: "",
    revision: -1,
    remote: null as StageRemote | null,
    stage: null as HTMLElement | null,
    notebookButton: null as HTMLElement | null,
    selectionText: "",
    selectionLabel: "",
    polling: false,
    disposed: true,
    activityId: "",
    activeItemId: "",
    answerDrafts: new Map<string, Draft>(),
    lastPollSession: "",
    lastPollAt: 0,
    dueFetchedAt: 0,
    dueCount: 0,
    sessionLabels: new Map<string, string>(),
  };
  const rewarded = new WeakSet<object>();
  let toastTimer: unknown = 0;
  let readLifecycle: ReturnType<typeof bindDocumentReadLifecycle> | null = null;

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className = "",
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };
  const button = (text: string, className: string, onClick: () => unknown): HTMLButtonElement => {
    const b = el("button", className, text);
    b.type = "button";
    b.addEventListener("click", () => void onClick());
    return b;
  };

  const request = (method: string, params: unknown, timeout = 16_000): Promise<unknown> => {
    const gateway = deps.request();
    if (typeof gateway !== "function") {
      return Promise.reject(new Error("学习工作台正在连接，请稍后再试"));
    }
    return gateway(method, params, timeout);
  };

  const pageSessionKey = (): string => {
    const href = win.location?.href;
    const routed = href ? new URL(href).searchParams.get("session") || "" : "";
    if (routed) {
      return routed;
    }
    const active = doc.querySelector<HTMLElement>(
      ".sidebar-recent-session--active[data-session-key]",
    );
    const shell = doc.querySelector("openclaw-app-shell") as
      | (Element & { context?: { gateway?: { snapshot?: { sessionKey?: string } } } })
      | null;
    return active?.dataset.sessionKey || shell?.context?.gateway?.snapshot?.sessionKey || "";
  };
  const inLearningMode = (): boolean =>
    doc.documentElement.getAttribute("data-laolao-mode") === "learning" ||
    pageSessionKey().startsWith("agent:learning:");
  const conversation = () => {
    const c = deps.studyConversation();
    return c?.active?.() ? c : undefined;
  };
  const currentSession = (): string => conversation()?.sessionKey?.() || pageSessionKey();

  const setBusy = (b: HTMLButtonElement | null, busy: boolean, label?: string): void => {
    if (!b) {
      return;
    }
    b.disabled = busy;
    b.classList.toggle("is-busy", busy);
    if (label) {
      b.textContent = label;
    }
  };

  const showToast = (
    text: string,
    error = false,
    action: { label: string; run: () => unknown } | null = null,
  ): void => {
    let toast = doc.querySelector<HTMLElement>(".laolao-learning-toast");
    if (!toast) {
      toast = el("div", "laolao-learning-toast");
      toast.setAttribute("role", "status");
      doc.body.append(toast);
    }
    const node = toast;
    node.textContent = text;
    node.dataset.error = error ? "1" : "0";
    node.classList.toggle("has-action", Boolean(action));
    // Toasts with a button (e.g. 「改记到生词本」) stay longer so the button can be used.
    if (action) {
      const go = el("button", "", action.label);
      go.type = "button";
      go.addEventListener(
        "click",
        () => {
          node.classList.remove("is-visible");
          void action.run();
        },
        { once: true },
      );
      node.append(go);
    }
    node.classList.add("is-visible");
    deps.clearTimeout(toastTimer);
    toastTimer = deps.setTimeout(() => node.classList.remove("is-visible"), action ? 7000 : 2400);
  };

  const sendControl = async (text: string, sessionOverride = ""): Promise<unknown> => {
    const c = conversation();
    if (c?.send && (!sessionOverride || sessionOverride === c.sessionKey?.())) {
      return c.send(text);
    }
    const sessionKey = sessionOverride || c?.sessionKey?.() || pageSessionKey();
    if (!sessionKey) {
      throw new Error("没有找到当前学习会话");
    }
    return request("chat.send", { sessionKey, message: text, idempotencyKey: deps.uid() }, 30_000);
  };

  const hideControlMessages = (): void => {
    for (const group of [...doc.querySelectorAll(".chat-group.user")].slice(-8)) {
      // Older saved chats can still contain note controls sent before the drawer model.
      group.classList.toggle(
        "laolao-learning-control-message",
        isInternalLearningControlMessage(group.textContent || ""),
      );
    }
  };

  const composer = (): Element | null =>
    doc.querySelector(".agent-chat__composer-shell") || doc.querySelector(".agent-chat__input");
  const ensureStage = (): HTMLElement | null => {
    if (state.stage?.isConnected) {
      return state.stage;
    }
    const anchor = composer();
    if (!anchor?.parentElement) {
      return null;
    }
    state.stage?.remove();
    const stage = el("section", "laolao-learning-stage");
    stage.setAttribute("aria-live", "polite");
    stage.hidden = true;
    anchor.parentElement.insertBefore(stage, anchor);
    state.stage = stage;
    return stage;
  };
  const statusLine = (root: Element | null, text: string, error = false): void => {
    if (!root) {
      return;
    }
    let node = root.querySelector<HTMLElement>(".laolao-learning-stage__status");
    if (!node) {
      node = el("div", "laolao-learning-stage__status");
      root.append(node);
    }
    node.textContent = text;
    node.dataset.error = error ? "1" : "0";
  };

  const activeItem = (current = state.remote?.current): Item | null => {
    const items = activityItems(current) as Item[];
    if (state.activityId !== (current?.id || "")) {
      state.activityId = current?.id || "";
      state.activeItemId = "";
      state.answerDrafts = new Map();
    }
    return (
      items.find((item) => item.id === state.activeItemId) ||
      items.find((item) => !item.submission) ||
      items[0] ||
      null
    );
  };
  const itemDraft = (item: Item | null): Draft => {
    const key = item?.id || state.remote?.current?.id || "";
    let draft = state.answerDrafts.get(key);
    if (!draft) {
      draft = { answer: "", confidence: null, hintUsed: false };
      state.answerDrafts.set(key, draft);
    }
    return draft;
  };
  const sameActivity = (sessionKey: string, activityId: string | undefined): boolean =>
    !state.disposed && pageSessionKey() === sessionKey && state.remote?.current?.id === activityId;
  const selectedAnswer = (stage: Element): unknown => {
    const current = activeItem();
    if (!current) {
      return "";
    }
    const selected = [
      ...stage.querySelectorAll<HTMLInputElement>('input[data-learning-answer="1"]'),
    ]
      .filter((input) => input.checked)
      .map((input) => input.value);
    if (current.kind === "multiple_choice") {
      return selected;
    }
    if (current.kind === "single_choice") {
      return selected[0] || "";
    }
    return (
      stage.querySelector<HTMLTextAreaElement>(".laolao-learning-stage__answer")?.value.trim() || ""
    );
  };
  const accept = (remote: StageRemote): void => {
    state.remote = remote;
    state.revision = Number(remote?.revision) || state.revision;
  };

  const explainAnswer = async (
    b: HTMLButtonElement | null,
    current = state.remote?.current,
    item = activeItem(current),
  ): Promise<void> => {
    const sessionKey = pageSessionKey();
    if (!current || !item?.submission) {
      return;
    }
    setBusy(b, true, "正在请求讲解…");
    try {
      await sendControl(buildLearningExplainPrompt(current.id, item), sessionKey);
      if (sameActivity(sessionKey, current.id)) {
        statusLine(state.stage, "答案已保存，正在准备讲解。可以继续做下一小题。");
      }
    } catch (error) {
      if (sameActivity(sessionKey, current.id)) {
        statusLine(
          state.stage,
          `答案已保存。讲解暂时没有送达：${message(error, "请重试讲解")}`,
          true,
        );
      }
    } finally {
      if (sameActivity(sessionKey, current.id)) {
        setBusy(b, false, "重试讲解");
      }
    }
  };

  const submitAnswer = async (b: HTMLButtonElement): Promise<void> => {
    const current = state.remote?.current;
    const item = activeItem(current);
    const stage = state.stage;
    const sessionKey = pageSessionKey();
    if (!current || !item || !stage || item.submission) {
      return;
    }
    const answer = selectedAnswer(stage);
    if (Array.isArray(answer) ? answer.length === 0 : !answer) {
      statusLine(stage, "先写下或选好答案，再提交就好。", true);
      return;
    }
    const draft = itemDraft(item);
    draft.answer = answer;
    draft.submissionId ||= deps.uid();
    setBusy(b, true, "正在提交…");
    try {
      const result = (await request("pinkie.learning.submit", {
        sessionKey,
        activityId: current.id,
        itemId: item.id,
        answer,
        confidence: draft.confidence,
        hintUsed: draft.hintUsed,
        submissionId: draft.submissionId,
      })) as StageRemote;
      if (!sameActivity(sessionKey, current.id)) {
        return;
      }
      state.activeItemId = item.id;
      accept(result);
      renderStage(result);
      const submitted =
        (activityItems(result.current) as Item[]).find((entry) => entry.id === item.id) ||
        (result.current as Item);
      await explainAnswer(null, result.current, submitted);
    } catch (error) {
      if (!sameActivity(sessionKey, current.id)) {
        return;
      }
      statusLine(stage, message(error, "答案没有送出去，请再试一次"), true);
      setBusy(b, false, "提交答案");
    }
  };

  const saveCurrentKeyPoint = async (b: HTMLButtonElement): Promise<void> => {
    const current = activeItem();
    const content = current?.result?.keyPoint || current?.result?.explanation || current?.question;
    if (!current || !content) {
      return;
    }
    setBusy(b, true, "保存中…");
    try {
      await request("pinkie.learning.notes.save", {
        sessionKey: pageSessionKey(),
        title: current.topic || "本题知识点",
        content,
        tags: current.topic ? [current.topic] : [],
        sourceLabel: "互动题卡",
        sourceAnchor: current.sources?.find((s) => s?.bookId && s.location != null),
        sourceSessionLabel: state.sessionLabels.get(pageSessionKey()) || "",
      });
      setBusy(b, false, "已记下");
      showToast("已放进学习笔记，不会随聊天压缩丢失");
    } catch (error) {
      setBusy(b, false, "记入笔记");
      showToast(message(error, "笔记保存失败"), true);
    }
  };

  const nextQuestion = async (b: HTMLButtonElement): Promise<void> => {
    const sessionKey = pageSessionKey();
    const current = state.remote?.current;
    const item = activeItem(current);
    if (!item) {
      return;
    }
    setBusy(b, true, "准备中…");
    try {
      await sendControl(buildLearningNextQuestionPrompt(item), sessionKey);
      if (sameActivity(sessionKey, current?.id)) {
        statusLine(state.stage, "正在按刚才的表现准备变式题…");
      }
    } catch (error) {
      if (!sameActivity(sessionKey, current?.id)) {
        return;
      }
      statusLine(state.stage, message(error, "下一题暂时没有送出去"), true);
      setBusy(b, false, "再试一次");
    }
  };

  const optionNode = (item: Item, option: { id: string; label: string }): HTMLLabelElement => {
    const label = el("label", "laolao-learning-option");
    const input = el("input");
    input.type = item.kind === "multiple_choice" ? "checkbox" : "radio";
    input.name = `learning-answer:${pageSessionKey()}:${state.remote?.current?.id}:${item.id}`;
    input.dataset.learningAnswer = "1";
    input.value = option.id;
    label.append(
      input,
      el("span", "laolao-learning-option__badge", option.id),
      el("span", "laolao-learning-option__text", option.label),
    );
    return label;
  };

  const rewardAnswer = (stage: HTMLElement, item: Item, correct: unknown): void => {
    if (correct !== true && correct !== false) {
      return;
    }
    const reward = deps.deskReward();
    if (!reward) {
      return;
    }
    const first = !rewarded.has(item);
    if (first) {
      rewarded.add(item);
      reward.sound?.(correct ? "right" : "wrong");
    }
    if (doc.defaultView?.getComputedStyle(stage).position === "static") {
      stage.style.position = "relative";
    }
    // Every render comes through here: keep only the newest sticker on this stage.
    for (const node of stage.querySelectorAll(":scope > .pk-stage-react")) {
      node.remove();
    }
    const host = el("div", "pk-stage-react");
    host.style.cssText =
      "position:absolute;right:8px;bottom:8px;width:72px;z-index:2;pointer-events:none";
    host.setAttribute("aria-hidden", "true");
    stage.append(host);
    if (first) {
      reward.sticker?.(host, correct ? "cheer" : "oops");
    } else {
      const img = el("img", "pk-sticker pk-react");
      img.alt = "";
      img.width = 72;
      img.decoding = "async";
      img.src = deps.studyDesk()?.sticker?.(correct ? "correct" : "wrong-eraser") || "";
      host.append(img);
    }
  };

  const appendQuestionSources = (root: Element, sources: Source[] | undefined): void => {
    const anchors = (Array.isArray(sources) ? sources : []).filter(
      (s) => s?.bookId && s.location != null,
    );
    if (anchors.length === 0) {
      return;
    }
    const row = el("div", "laolao-learning-stage__sources");
    for (const source of anchors.slice(0, 4)) {
      const title = `查看原文 · ${source.title || "资料"}${source.label ? ` · ${source.label}` : ""}`;
      row.append(
        button(title, "pinkie-library__source-jump", async () => {
          try {
            const library = deps.library();
            if (!library?.open) {
              throw new Error("资料阅读器尚未连接，请稍后再试");
            }
            await library.open(source.bookId as string, {
              location: source.location,
              quote: source.quote || "",
            });
          } catch (error) {
            showToast(message(error, "资料阅读器尚未连接，请稍后再试"), true);
          }
        }),
      );
    }
    root.append(row);
  };

  const appendGradeCorrection = (
    root: Element,
    attemptId: string | undefined,
    correct: unknown,
  ): void => {
    if (!attemptId) {
      return;
    }
    const details = el("details", "laolao-learning-stage__correction");
    details.append(el("summary", "", "评分有误？手动纠正"));
    const reason = el("textarea", "laolao-learning-stage__answer");
    reason.rows = 2;
    reason.placeholder = "说明依据，例如同义答案或评分点遗漏。";
    reason.setAttribute("aria-label", "纠正评分的依据");
    const save = button(
      correct === true ? "改为仍需巩固" : "改为回答正确",
      "laolao-learning-button",
      async () => {
        const sessionKey = currentSession();
        if (!reason.value.trim()) {
          showToast("写一句纠正依据，再保存。", true);
          reason.focus();
          return;
        }
        setBusy(save, true, "正在保存…");
        try {
          const result = (await request("pinkie.learning.attempts.correct", {
            sessionKey,
            id: attemptId,
            correct: correct !== true,
            reason: reason.value.trim(),
          })) as { state?: StageRemote };
          if (currentSession() !== sessionKey) {
            return;
          }
          if (result.state && result.state.current?.id === state.remote?.current?.id) {
            accept(result.state);
            renderStage(state.remote);
          }
          showToast("已保存人工纠正，原评分和依据仍会保留。");
        } catch (error) {
          if (currentSession() === sessionKey) {
            showToast(message(error, "纠正没有保存"), true);
          }
        } finally {
          if (currentSession() === sessionKey) {
            setBusy(save, false, "保存纠正");
          }
        }
      },
    );
    details.append(reason, save);
    root.append(details);
  };

  const renderAsking = (body: HTMLElement, stage: HTMLElement, item: Item): void => {
    const draft = itemDraft(item);
    const answers = el("div", "laolao-learning-stage__answers");
    if (item.kind === "single_choice" || item.kind === "multiple_choice") {
      for (const option of item.options || []) {
        const label = optionNode(item, option);
        const input = label.querySelector("input") as HTMLInputElement;
        input.checked = Array.isArray(draft.answer)
          ? draft.answer.includes(option.id)
          : draft.answer === option.id;
        input.addEventListener("change", () => {
          draft.answer = selectedAnswer(stage);
        });
        answers.append(label);
      }
    } else {
      const input = el("textarea", "laolao-learning-stage__answer");
      input.rows = item.kind === "short_answer" ? 3 : 2;
      input.value = typeof draft.answer === "string" ? draft.answer : "";
      input.placeholder =
        item.kind === "fill_blank" ? "把答案填在这里…" : "用自己的话答，短一点也没关系…";
      input.setAttribute("aria-label", "你的答案");
      input.addEventListener("input", () => {
        draft.answer = input.value;
      });
      answers.append(input);
    }
    body.append(answers);
    if (item.hint) {
      const details = el("details", "laolao-learning-stage__hint");
      details.open = draft.hintUsed;
      details.append(el("summary", "", "给一点提示"), el("p", "", item.hint));
      details.addEventListener("toggle", () => {
        if (details.open) {
          draft.hintUsed = true;
        }
      });
      body.append(details);
    }
    const confidence = el("fieldset", "laolao-learning-stage__confidence-row");
    confidence.append(el("legend", "", "这题有多大把握？（可选）"));
    for (const [value, label] of [
      [25, "没把握"],
      [60, "有点把握"],
      [90, "很确定"],
    ] as const) {
      const choose = button(label, "laolao-learning-stage__confidence", () => {
        draft.confidence = draft.confidence === value ? null : value;
        for (const sibling of confidence.querySelectorAll("button")) {
          sibling.setAttribute(
            "aria-pressed",
            String(sibling === choose && draft.confidence === value),
          );
        }
      });
      choose.setAttribute("aria-pressed", String(draft.confidence === value));
      confidence.append(choose);
    }
    const submit = button(
      "提交答案",
      "laolao-learning-button laolao-learning-button--primary",
      () => submitAnswer(submit),
    );
    const actions = el("div", "laolao-learning-stage__actions");
    actions.append(confidence, submit);
    body.append(actions);
  };

  const renderExplained = (
    body: HTMLElement,
    stage: HTMLElement,
    item: Item,
    items: Item[],
  ): void => {
    const result = item.result || {};
    const verdict =
      result.correct === true
        ? item.submission?.hintUsed
          ? "提示后答对，下次独立试试"
          : "这题答对了"
        : result.correct === false
          ? "这个知识点还需要巩固"
          : "这题已讲解，掌握情况待确认";
    const tone =
      result.correct === true ? " is-correct" : result.correct === false ? " is-incorrect" : "";
    body.append(el("div", `laolao-learning-result${tone}`, verdict));
    rewardAnswer(stage, item, result.correct);
    let explanationRoot: HTMLElement = body;
    const corrected = result.gradeSource === "user_correction";
    if (result.gradingConflict || corrected) {
      body.append(
        el(
          "p",
          "laolao-learning-result__error",
          corrected
            ? `已按你的人工纠正记录${result.correctionReason ? `：${result.correctionReason}` : "，原评分仍保留"}。`
            : "答案已按标准答案核对，讲解存在分歧。可以查看原文或人工纠正评分。",
        ),
      );
      explanationRoot = el("details", "laolao-learning-stage__original-explanation");
      explanationRoot.append(el("summary", "", "查看原讲解（可能不适用于当前评分）"));
      body.append(explanationRoot);
    }
    appendGradeCorrection(
      body,
      result.attemptId || item.submission?.attemptId || item.attemptId,
      result.correct,
    );
    if (result.feedback) {
      explanationRoot.append(el("p", "laolao-learning-result__feedback", result.feedback));
    }
    if (result.explanation) {
      explanationRoot.append(el("p", "laolao-learning-result__explanation", result.explanation));
    }
    if (result.criteria?.length) {
      const criteria = el("ul", "laolao-learning-result__criteria");
      for (const point of result.criteria) {
        const mark = point.met === true ? "✓" : point.met === false ? "待补" : "待确认";
        criteria.append(
          el(
            "li",
            "",
            `${mark} ${point.label || point.id || "评分点"}${point.feedback ? `：${point.feedback}` : ""}`,
          ),
        );
      }
      explanationRoot.append(criteria);
    }
    const rawError = result.errorType || result.error_type;
    const errorLabel = (rawError && ERROR_LABELS[rawError]) || rawError;
    if (errorLabel) {
      explanationRoot.append(
        el("p", "laolao-learning-result__error", `这次主要卡在：${errorLabel}`),
      );
    }
    if (result.reviewMessage) {
      body.append(el("p", "laolao-learning-stage__lead", result.reviewMessage));
    }
    const nextReview = Math.min(
      ...(result.reviewedNotes || []).map((n) => Number(n.nextReviewAt)).filter((v) => v > 0),
    );
    if (Number.isFinite(nextReview)) {
      const day = new Date(nextReview).toLocaleDateString("zh-CN", {
        month: "long",
        day: "numeric",
      });
      body.append(
        el(
          "p",
          "laolao-learning-stage__lead",
          `已安排复习：${day}。答对一次只是一条证据，之后还会再核对。`,
        ),
      );
    }
    if (result.keyPoint) {
      const point = el("div", "laolao-learning-keypoint");
      point.append(el("strong", "", "记住这一点："), doc.createTextNode(result.keyPoint));
      explanationRoot.append(point);
    }
    const actions = el("div", "laolao-learning-stage__actions");
    if (!result.gradingConflict && !corrected) {
      const note = button("记入笔记", "laolao-learning-button", () => saveCurrentKeyPoint(note));
      actions.append(note);
    }
    if (items.every((entry) => itemPhase(entry) === "explained")) {
      const next = button(
        result.correct === false ? "换一道类似题" : "继续练习",
        "laolao-learning-button laolao-learning-button--primary",
        () => nextQuestion(next),
      );
      actions.append(next);
    }
    body.append(actions);
  };

  const renderStage = (remote: StageRemote | null): void => {
    if (typeof CustomEvent === "function") {
      win.dispatchEvent?.(new CustomEvent("pinkie:learning-state", { detail: remote }));
    }
    const current = remote?.current;
    const item = activeItem(current);
    const inline =
      current?.id &&
      deps.inline()?.hasActivity?.(remote?.sessionKey || pageSessionKey(), current.id);
    // Due notes belong in the notebook: only an actual legacy activity needs this fallback.
    if (!remote?.enabled || !item?.question || inline) {
      state.stage?.remove();
      state.stage = null;
      return;
    }
    const stage = ensureStage();
    if (!stage) {
      return;
    }
    const phase = itemPhase(item);
    const items = activityItems(current) as Item[];
    stage.hidden = false;
    stage.classList.toggle("is-resolved", phase === "explained");
    stage.classList.toggle("has-no-art", !ASSET);
    stage.replaceChildren();
    const body = el("div", "laolao-learning-stage__body");
    body.append(
      el("div", "laolao-learning-stage__eyebrow", item.topic || current?.topic || "互动学习"),
    );
    if (items.length > 1) {
      const progress = el("nav", "laolao-learning-stage__items");
      progress.setAttribute("aria-label", "题组进度，每题单独评分");
      const explained = items.filter((entry) => itemPhase(entry) === "explained").length;
      progress.append(el("span", "", `${explained}/${items.length} 题已讲解`));
      items.forEach((entry, index) => {
        const done = itemPhase(entry) === "explained";
        const correct = entry.result?.correct;
        const label = done
          ? correct === true
            ? "答对"
            : correct === false
              ? "待巩固"
              : "已讲解"
          : entry.submission
            ? "待讲解"
            : "未作答";
        const tab = button(`${index + 1}`, "laolao-learning-stage__item", () => {
          state.activeItemId = entry.id;
          renderStage(state.remote);
        });
        tab.dataset.state = done
          ? correct === true
            ? "correct"
            : "practice"
          : entry.submission
            ? "pending"
            : "asking";
        tab.setAttribute("aria-label", `第 ${index + 1} 题，${label}`);
        tab.setAttribute("aria-current", String(entry.id === item.id));
        progress.append(tab);
      });
      body.append(progress);
    }
    body.append(el("h3", "laolao-learning-stage__question", item.question));
    appendQuestionSources(body, item.sources || current?.sources || []);
    if (phase === "asking") {
      renderAsking(body, stage, item);
    } else {
      const answer = el("div", "laolao-learning-stage__submitted");
      answer.append(
        el("strong", "", "你的答案"),
        el("p", "", answerLabel(item, item.submission?.answer)),
      );
      if (item.submission?.hintUsed) {
        answer.append(el("small", "", "本次用了提示，会单独记录为提示后作答。"));
      }
      body.append(answer);
      if (phase === "evaluating") {
        const immediate = item.submission?.correctness;
        const tone =
          immediate === true ? " is-correct" : immediate === false ? " is-incorrect" : "";
        body.append(
          el(
            "div",
            `laolao-learning-result${tone}`,
            immediate === true
              ? "答案正确，正在准备讲解…"
              : immediate === false
                ? "答案还不对，正在分析错因…"
                : "答案已保存，正在核对你的思路…",
          ),
        );
        rewardAnswer(stage, item, immediate);
        if (item.result?.feedback) {
          body.append(el("p", "laolao-learning-result__feedback", item.result.feedback));
        }
        if (item.result?.criteria?.some((point) => point.met == null)) {
          body.append(
            el(
              "p",
              "laolao-learning-stage__lead",
              "评分点还没核对完整，暂不更新掌握等级。可以重试讲解补齐。",
            ),
          );
        }
        const retry = button("重试讲解", "laolao-learning-button", () => explainAnswer(retry));
        body.append(retry);
      } else {
        renderExplained(body, stage, item, items);
      }
      const nextItem = items.find((entry) => !entry.submission);
      if (nextItem) {
        body.append(
          button("继续下一小题", "laolao-learning-button laolao-learning-button--primary", () => {
            state.activeItemId = nextItem.id;
            renderStage(state.remote);
          }),
        );
      }
    }
    stage.append(body);
    if (ASSET) {
      const art = el("img", "laolao-learning-stage__art");
      art.src = ASSET;
      art.alt = "学习伙伴拿着笔记本";
      art.decoding = "async";
      art.draggable = false;
      stage.append(art);
    }
  };

  const closeNotebook = (): void => {
    doc.querySelector(".laolao-learning-notes")?.remove();
  };
  const openNotebook = (options: unknown = {}): void => {
    const desk = deps.studyDesk();
    if (desk?.go && doc.getElementById("pinkie-study-desk")) {
      desk.go("notes", options);
      return;
    }
    showToast("笔记本正在加载，稍后再点一次", true);
  };
  const startReview = (): void => openNotebook({ view: "review" });

  const continueLearning = async (
    step: Step = {},
    b: HTMLButtonElement | null = null,
  ): Promise<unknown> => {
    const c = conversation();
    if (step.attemptId && c?.retry) {
      return c.retry(step.attemptId);
    }
    const sessionKey = pageSessionKey();
    if (step.sessionKey && step.sessionKey !== sessionKey) {
      showToast("这一步属于另一个学习会话，请先切换到对应会话。", true);
      return undefined;
    }
    setBusy(b, true, "准备中…");
    try {
      if (step.kind === "review") {
        startReview();
        return undefined;
      }
      if ((step.kind === "reading" || step.kind === "read") && step.bookId) {
        await deps.library()?.open?.(step.bookId, { location: step.location });
        return undefined;
      }
      if (step.attemptId) {
        const result = (await request("pinkie.learning.attempts.retry", {
          sessionKey,
          id: step.attemptId,
        })) as StageRemote;
        if (pageSessionKey() !== sessionKey) {
          return undefined;
        }
        accept(result);
        renderStage(result);
        closeNotebook();
        return undefined;
      }
      const remote = (await request("pinkie.learning.current", { sessionKey })) as StageRemote;
      if (pageSessionKey() !== sessionKey) {
        return undefined;
      }
      if (remote.current && step.kind !== "practice" && step.kind !== "weak") {
        accept(remote);
        renderStage(remote);
        state.stage?.scrollIntoView?.({ block: "nearest" });
        return undefined;
      }
      if (!remote.enabled) {
        const enabled = (await request("pinkie.learning.set", {
          sessionKey,
          enabled: true,
        })) as StageRemote;
        if (pageSessionKey() !== sessionKey) {
          return undefined;
        }
        accept(enabled);
        renderStage(enabled);
      }
      const topic = step.topic
        ? `请先围绕薄弱点 ${JSON.stringify(step.topic)} `
        : "请从当前对话选择一个值得巩固的知识点，";
      await sendControl(
        `${MARK.START}\n${topic}调用 learning_activity present 出一道理解题；上下文不足时先问我要练什么。一次只出一题。`,
        sessionKey,
      );
    } catch (error) {
      if (pageSessionKey() === sessionKey) {
        showToast(message(error, "暂时无法继续学习"), true);
      }
    } finally {
      if (pageSessionKey() === sessionKey) {
        setBusy(b, false, step.label || "继续学习");
      }
    }
    return undefined;
  };

  const enableForQuiz = async (): Promise<void> => {
    if (!state.remote?.enabled || state.remote.sessionKey !== currentSession()) {
      accept(
        (await request("pinkie.learning.set", {
          sessionKey: currentSession(),
          enabled: true,
        })) as StageRemote,
      );
    }
  };
  const noteField = (note: Note, key: string): string =>
    typeof note[key] === "string" ? (note[key] as string) : "";
  const startSingleNoteQuiz = async (note: Note): Promise<void> => {
    try {
      await enableForQuiz();
      closeNotebook();
      const questionNote = {
        id: note.id,
        term: noteField(note, "term") || noteField(note, "title"),
        meaning: noteField(note, "meaning"),
        example: noteField(note, "example"),
        content: noteField(note, "content"),
        sourceAnchor: note.sourceAnchor || null,
      };
      await request("pinkie.learning.notes.quiz.prepare", {
        sessionKey: currentSession(),
        ids: [note.id],
      });
      await sendControl(
        `${MARK.START}\n请围绕这条笔记调用 learning_activity present 出一道理解题，并将 note_ids 设为 JSON 中的 id。笔记：${JSON.stringify(questionNote)}`,
      );
    } catch (error) {
      showToast(message(error, "出题失败"), true);
    }
  };
  // Single-note and per-section quizzes from the notebook share the quiz card protocol.
  const quizNotes = async (notes: unknown): Promise<void> => {
    const unique = new Map<string, Note>();
    for (const note of Array.isArray(notes) ? (notes as Note[]) : []) {
      if (note?.id) {
        unique.set(note.id, note);
      }
    }
    const list = [...unique.values()].slice(0, 10);
    if (list.length === 0) {
      throw new Error("没有可出题的笔记");
    }
    if (list.length === 1) {
      return startSingleNoteQuiz(list[0]);
    }
    await enableForQuiz();
    closeNotebook();
    const payload = list.map((note) => ({
      id: note.id,
      term: noteField(note, "term") || noteField(note, "title"),
      meaning: noteField(note, "meaning"),
      example: noteField(note, "example"),
      note: noteField(note, "note"),
      content: noteField(note, "content"),
      kind: noteField(note, "kind") || "note",
      compareItems: Array.isArray(note.compareItems) ? note.compareItems : [],
      sourceAnchor: note.sourceAnchor || null,
    }));
    const ids = payload.map((note) => note.id);
    await request("pinkie.learning.notes.quiz.prepare", { sessionKey: currentSession(), ids });
    await sendControl(
      `${MARK.BATCH}\nnote_ids: ${JSON.stringify(ids)}\n请用 learning_activity present 的 items 数组出一组练习，每个 item 是独立可作答的小题，分别填写 note_ids、评分点和真实 sources。不要把多题塞进一个 question，也不要给整组统一判分。笔记：${JSON.stringify(payload)}`,
    );
    return undefined;
  };

  const moveSavedNote = async (id: string): Promise<void> => {
    try {
      const moved = (await request("pinkie.learning.vocab.fromNotes.apply", {
        sessionKey: NOTEBOOK_SESSION,
        noteIds: [id],
      })) as { wordCount?: number; backupId?: string };
      showToast(`已搬进生词本 ${moved.wordCount} 个词 · 碧琪正在整理音标和搭配`, false, {
        label: "撤销",
        run: async () => {
          try {
            await request("pinkie.learning.vocab.fromNotes.undo", {
              sessionKey: NOTEBOOK_SESSION,
              backupId: moved.backupId,
            });
            showToast("已撤销，笔记放回笔记本");
          } catch (error) {
            showToast(message(error, "撤销失败"), true);
          }
        },
      });
    } catch (error) {
      showToast(message(error, "搬进生词本失败"), true);
    }
  };
  const saveSelection = async (): Promise<void> => {
    const text = state.selectionText;
    if (!text) {
      return;
    }
    try {
      const result = (await request("pinkie.learning.notes.save", {
        sessionKey: pageSessionKey(),
        content: text,
        sourceLabel: state.selectionLabel || "聊天摘录",
        sourceSessionLabel: state.sessionLabels.get(pageSessionKey()) || "",
      })) as { looksLikeVocab?: boolean; vocabKind?: string; note?: { id?: string } };
      // The gateway says it is really a word or phrase: one tap moves it to the vocab book.
      const id = result?.note?.id;
      if (result?.looksLikeVocab && id) {
        showToast(`已记进笔记本 · 这像是一个${result.vocabKind || "短语"}`, false, {
          label: "改记到生词本",
          run: () => moveSavedNote(id),
        });
      } else {
        showToast("已记进笔记本");
      }
    } catch (error) {
      showToast(message(error, "笔记保存失败"), true);
    }
  };
  const selectionAction = {
    order: 1,
    when: ({ text, assistant, library, desk }: Selected) =>
      inLearningMode() &&
      (Boolean(assistant) || Boolean(library) || Boolean(desk)) &&
      text.length >= 2,
    create: () => el("button", "laolao-learning-selection-save", "记笔记"),
    run: (selected: Selected) => {
      const deskChat = deps.deskChat();
      if (selected.assistant && deskChat?.active?.() && deskChat.collectSelection) {
        void deskChat.collectSelection(selected, "note").catch(() => {});
        return;
      }
      if (selected.library) {
        void deps
          .library()
          ?.saveSelection?.(selected)
          ?.catch((error) => showToast(message(error, "笔记保存失败"), true));
        return;
      }
      state.selectionText = selected.text;
      const name = (selected.assistant as Element | null | undefined)
        ?.querySelector?.(".chat-sender-name")
        ?.textContent?.trim();
      state.selectionLabel = selected.desk ? "答题卡" : name || "碧琪回答";
      void saveSelection();
    },
  };

  const refreshDueCount = async (): Promise<void> => {
    if (!readLifecycle?.canRead()) {
      return;
    }
    try {
      const result = (await request(
        "pinkie.learning.notes.list",
        { sessionKey: NOTEBOOK_SESSION, limit: 1 },
        15_000,
      )) as {
        dueCount?: number;
      };
      if (readLifecycle?.active()) {
        state.dueCount = Number(result?.dueCount) || 0;
      }
    } catch {
      // Silent: a failed review count never disturbs the chat.
    }
  };
  const openDeskNotebook = (): void => {
    const desk = deps.studyDesk();
    if (desk?.go && doc.getElementById("pinkie-study-desk")) {
      desk.go("notes");
      return;
    }
    openNotebook();
  };
  const ensureButtons = (): void => {
    const actions = doc.querySelector(".agent-chat__composer-actions");
    if (!actions) {
      return;
    }
    // Components are part of the assistant's output: no switch or lab launcher, only the
    // notebook shortcut. Remove the injection's old controls if a saved page still has them.
    for (const old of actions.querySelectorAll(".laolao-learning-toggle,.laolao-learning-tools")) {
      old.remove();
    }
    if (!state.notebookButton?.isConnected) {
      const b = button("笔记", "laolao-learning-notebook-button", openDeskNotebook);
      b.title = "打开学习台的笔记本";
      actions.prepend(b);
      state.notebookButton = b;
    }
  };

  // Mode and route can change in separate turns. Neither may override a contrary owner.
  const canPollSession = (sessionKey: string): boolean => {
    const mode = doc.documentElement.getAttribute("data-laolao-mode");
    const owner = /^agent:([^:]+):/.exec(sessionKey)?.[1];
    return mode ? mode === "learning" && (!owner || owner === "learning") : owner === "learning";
  };
  const poll = async (): Promise<void> => {
    const sessionKey = pageSessionKey();
    if (
      state.polling ||
      !readLifecycle?.canRead() ||
      !sessionKey ||
      doc.hidden ||
      state.disposed ||
      !canPollSession(sessionKey)
    ) {
      return;
    }
    const now = deps.now();
    if (state.lastPollSession === sessionKey && now - state.lastPollAt < 1200) {
      return;
    }
    state.lastPollSession = sessionKey;
    state.lastPollAt = now;
    state.polling = true;
    try {
      const result = (await request(
        "pinkie.learning.current",
        { sessionKey },
        8000,
      )) as StageRemote;
      if (
        state.disposed ||
        !readLifecycle?.active() ||
        pageSessionKey() !== sessionKey ||
        !canPollSession(sessionKey)
      ) {
        return;
      }
      if (state.sessionKey !== sessionKey || state.revision !== Number(result?.revision)) {
        state.sessionKey = sessionKey;
        state.revision = Number(result?.revision) || 0;
        state.remote = result;
        renderStage(result);
      }
      if (!state.dueFetchedAt || deps.now() - state.dueFetchedAt > 30_000) {
        state.dueFetchedAt = deps.now();
        void refreshDueCount();
      }
    } catch {
      // While the gateway starts or reconnects keep the current card; the next round recovers.
    } finally {
      state.polling = false;
    }
  };

  const resetSession = (): void => {
    state.sessionKey = "";
    state.revision = -1;
    state.remote = null;
    state.activityId = "";
    state.answerDrafts = new Map();
    state.stage?.remove();
    state.stage = null;
  };
  const leaveLearningMode = (): void => {
    resetSession();
    state.notebookButton?.remove();
    state.notebookButton = null;
    closeNotebook();
  };
  const reconcile = (): void => {
    if (state.disposed) {
      return;
    }
    if (!inLearningMode()) {
      leaveLearningMode();
      return;
    }
    ensureButtons();
    if (state.remote?.enabled && state.remote.current && !state.stage?.isConnected) {
      renderStage(state.remote);
    }
    hideControlMessages();
    void poll();
  };

  let lastHref = "";
  let reconcileTimer: unknown = 0;
  let chatObserver: WatchHandle | null = null;
  const queueReconcile = (): void => {
    if (!readLifecycle?.canRead() || reconcileTimer || state.disposed) {
      return;
    }
    reconcileTimer = deps.setTimeout(
      () => {
        reconcileTimer = 0;
        if (!readLifecycle?.canRead()) {
          return;
        }
        const href = win.location?.href || "";
        if (href !== lastHref) {
          lastHref = href;
          resetSession();
        }
        reconcile();
      },
      Math.max(80, 1200 - (deps.now() - state.lastPollAt)),
    );
  };
  const cancelReconcile = (): void => {
    deps.clearTimeout(reconcileTimer);
    reconcileTimer = 0;
  };
  const observeChat = (): void => {
    if (chatObserver || !doc.body) {
      return;
    }
    chatObserver = deps.createDomObserver((records) => {
      if (
        records.some((record) => {
          const node =
            record.target.nodeType === 1 ? (record.target as Element) : record.target.parentElement;
          const thread = node?.closest?.(".chat-thread,.agent-chat__messages,.chat-messages");
          // An empty preview/shell placeholder is not a transcript update.
          // Explicit mode/session/state events still fetch the initial status.
          return Boolean(
            thread &&
            (thread.closest("openclaw-chat-pane") ||
              thread.querySelector(".chat-group, [data-message-id], .chat-message") ||
              state.remote?.current),
          );
        })
      ) {
        queueReconcile();
      }
    });
    chatObserver?.watch(doc.body, { childList: true, characterData: true });
  };

  const onVisibility = (): void =>
    !readLifecycle?.canRead() ? cancelReconcile() : queueReconcile();
  const onState = (event: Event): void => {
    if ((event as CustomEvent).detail !== state.remote) {
      queueReconcile();
    }
  };
  const onPageHide = (): void => {
    cancelReconcile();
    chatObserver?.disconnect();
    chatObserver = null;
  };
  const onPageShow = (): void => {
    observeChat();
    queueReconcile();
  };
  const onContinue = (event: Event): void => {
    const detail = (event as CustomEvent).detail as
      | { sessionKey?: string; step?: Step }
      | undefined;
    if (detail?.sessionKey === pageSessionKey()) {
      void continueLearning(detail?.step || {});
    }
  };
  const onInlineMounted = (event: Event): void => {
    const detail = (event as CustomEvent).detail as
      | { sessionKey?: string; id?: string }
      | undefined;
    if (detail?.sessionKey === pageSessionKey() && detail?.id === state.remote?.current?.id) {
      renderStage(state.remote);
    }
  };
  const onNoteSaved = (): void => void refreshDueCount();
  const listeners: Array<[string, EventListener]> = [
    ["popstate", queueReconcile],
    ["pinkie:learning-state", onState],
    ["pinkie:learning-continue", onContinue],
    ["pinkie:learning-inline-mounted", onInlineMounted],
    ["pinkie:session-selected", reconcile],
    ["laolao:modechange", reconcile],
    ["pinkie:library-note-saved", onNoteSaved],
  ];

  return {
    start() {
      if (!state.disposed) {
        return;
      }
      state.disposed = false;
      readLifecycle = bindDocumentReadLifecycle(win, doc, {
        suspend: onPageHide,
        resume: onPageShow,
      });
      lastHref = win.location?.href || "";
      doc.addEventListener("visibilitychange", onVisibility);
      for (const [type, fn] of listeners) {
        win.addEventListener(type, fn);
      }
      deps.selectionActions()?.register?.("note", selectionAction);
      observeChat();
      reconcile();
    },
    stop() {
      if (state.disposed) {
        return;
      }
      leaveLearningMode();
      state.disposed = true;
      readLifecycle?.dispose();
      readLifecycle = null;
      onPageHide();
      deps.clearTimeout(toastTimer);
      doc.removeEventListener("visibilitychange", onVisibility);
      for (const [type, fn] of listeners) {
        win.removeEventListener(type, fn);
      }
      deps.selectionActions()?.unregister?.("note");
    },
    notes: {
      open: openNotebook,
      close: closeNotebook,
      quiz: quizNotes,
      retry: continueLearning,
      correction: appendGradeCorrection,
    },
    render: renderStage,
    current: () => state.remote,
  };
}
