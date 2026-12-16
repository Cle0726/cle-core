/**
 * K6 metre-cmdout boot: native replacement for super-pinkie's
 * `ui/injections/laolao-metre-cmdout.js` -- the command header Metre adds above
 * an exec / bash / shell step's output in the work process:
 *   $ npm test                         退出码 1        复制命令  复制输出
 *
 * The per-call decision (command text, 还在后台跑 / 退出码 N / 没成功 / 跑完了)
 * is the pure `model()` in `metre-cmdout.ts` (#214, never mounted until now).
 * This boot owns the DOM side the injection had:
 * - find the call: first through this turn's history by call id (the id comes
 *   from `window.__pinkieToolKind.rowCallId`, the tool-kind injection's DOM
 *   resolver, read lazily and never written), else from the tool card's own
 *   argument / output blocks once both are drawn;
 * - paint / update / remove `.pk-mcmd` at the top of `.pinkie-process
 *   .chat-tool-msg-body`, only in `data-laolao-mode="metre"`; leaving Metre
 *   removes every header;
 * - 复制命令 / 复制输出 (output with terminal control codes stripped by the
 *   same rule as the R2 terminal, `lib/workbench/terminal.ts` plainText).
 *
 * One `Pinkie.domWatch.watch` registration plus the injection's two window
 * events; no observers of its own, no polling, no new `window.__*` name.
 * Publishes `Pinkie.metreCmdout` with the injection's shape
 * (`model, statusOf, commandOf, plainText, paint`). Inert when the legacy
 * injection already owns it; when this boot runs first, the injection sees the
 * slot taken (`if (ns.metreCmdout) return;`) and stays inert itself.
 * Styles: `styles/metre-cmdout.css`.
 *
 * Source: ui/injections/laolao-metre-cmdout.js
 */
import { plainText } from "../workbench/terminal.ts";
import {
  commandOf,
  model as buildModel,
  statusOf as buildStatus,
  type CommandModel,
  type ModelInput,
} from "./metre-cmdout.ts";

const TEXT = Object.freeze({
  copyCommand: "复制命令",
  copyOutput: "复制输出",
  copied: "已复制",
  failedCopy: "没复制上",
});
// The fromCard fallback only reads a card whose summary says it ran a command.
const COMMAND_LABEL = /执行命令|\bexec\b|\bbash\b|\bshell\b/i;
const BODY = ".pinkie-process .chat-tool-msg-body";
const TOOL_KIND_KEY = "__pinkieToolKind";

type DomWatch = {
  watch?: (selector: string, handler: () => void, options?: { immediate?: boolean }) => unknown;
};
type ToolKind = { rowCallId?: (row: Element) => string };
type Pane = Element & { state?: { chatMessages?: unknown } };
type Part = Record<string, unknown>;

export type MetreCmdoutApi = Readonly<{
  model: (input?: ModelInput) => CommandModel | null;
  statusOf: (output: unknown, isError: boolean | undefined) => ReturnType<typeof buildStatus>;
  commandOf: typeof commandOf;
  plainText: typeof plainText;
  paint: () => void;
}>;

export type MetreCmdoutTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (type: string, listener: EventListener) => void;
  removeEventListener?: (type: string, listener: EventListener) => void;
  navigator?: { clipboard?: { writeText?: (text: string) => Promise<void> } };
  requestAnimationFrame?: (callback: () => void) => number;
};

export interface MetreCmdoutBoot {
  api: MetreCmdoutApi;
  dispose(): void;
}

const model = (input: ModelInput = {}) => buildModel(input, plainText);

function textOf(item: Part | null | undefined): string {
  const content = item?.content;
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return typeof item?.text === "string" ? item.text : "";
  }
  return content
    .filter((part: Part | null) => part && typeof part.text === "string")
    .map((part: Part) => part.text as string)
    .join("\n");
}

function isErrorOf(item: Part | null | undefined): boolean | undefined {
  if (typeof item?.isError === "boolean") {
    return item.isError;
  }
  return typeof item?.is_error === "boolean" ? item.is_error : undefined;
}

/** Finds this call's arguments and result in the pane's history (survives reloads). */
export function fromHistory(
  summary: Element | null | undefined,
  rowCallId: ((row: Element) => string) | undefined,
  doc: Document,
): ModelInput | null {
  const callId = (summary && rowCallId?.(summary)) || "";
  if (!summary || !callId) {
    return null;
  }
  const pane = (summary.closest("openclaw-chat-pane") ||
    doc.querySelector("openclaw-chat-pane[active]") ||
    doc.querySelector("openclaw-chat-pane")) as Pane | null;
  const list = Array.isArray(pane?.state?.chatMessages) ? (pane.state.chatMessages as Part[]) : [];
  let call: Part | null = null;
  let result: { output: string; isError: boolean | undefined } | null = null;
  for (const item of list) {
    for (const part of Array.isArray(item?.content) ? (item.content as Part[]) : []) {
      const id = part?.id || part?.callId || part?.toolCallId;
      if (
        !call &&
        id === callId &&
        typeof part.name === "string" &&
        (part.arguments != null || part.args != null || part.input != null)
      ) {
        call = part;
      }
      if (!result && id === callId && /tool_?result/i.test(String(part?.type || ""))) {
        result = { output: textOf(part), isError: isErrorOf(part) };
      }
    }
    if (
      !result &&
      item?.toolCallId === callId &&
      /toolresult|tool/i.test(String(item.role || ""))
    ) {
      result = { output: textOf(item), isError: isErrorOf(item) };
    }
  }
  if (!call) {
    return null;
  }
  return {
    name: call.name as string,
    args: call.arguments ?? call.args ?? call.input,
    output: result?.output || "",
    isError: result?.isError,
  };
}

/** Still streaming (no history yet): read the card once both blocks are drawn. */
export function fromCard(body: Element, summary: Element | null | undefined): ModelInput | null {
  const label = summary?.querySelector(".chat-tool-msg-summary__label")?.textContent || "";
  if (!COMMAND_LABEL.test(label)) {
    return null;
  }
  const blocks = body.querySelectorAll(
    ".chat-tool-card > .chat-tool-card__block .chat-tool-card__block-content",
  );
  if (blocks.length < 2) {
    return null;
  }
  const error = Boolean(body.querySelector(".chat-tool-card--error"));
  return {
    name: "",
    args: blocks[0].textContent,
    output: blocks[blocks.length - 1].textContent,
    isError: error ? true : undefined,
  };
}

function makeButton(doc: Document, label: string, action: string): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "pk-mcmd__btn";
  button.dataset.action = action;
  button.dataset.label = label;
  button.textContent = label;
  return button;
}

/** Fills a `.pk-mcmd` header, identical markup to the injection. */
export function renderHeader(head: HTMLElement, m: CommandModel): void {
  const doc = head.ownerDocument;
  let line = head.querySelector<HTMLElement>(".pk-mcmd__line");
  if (!line) {
    line = doc.createElement("span");
    line.className = "pk-mcmd__line";
    head.prepend(line);
  }
  line.textContent = "$ " + m.command.split("\n")[0];
  line.title = m.command;
  let status = head.querySelector<HTMLElement>(".pk-mcmd__status");
  if (m.status.text) {
    if (!status) {
      status = doc.createElement("span");
      status.className = "pk-mcmd__status";
      line.after(status);
    }
    status.dataset.kind = m.status.kind;
    status.textContent = m.status.text;
  } else {
    status?.remove();
  }
  // Keep existing actions attached: replacing a focused button drops focus to the page.
  let actions = head.querySelector<HTMLElement>(".pk-mcmd__actions");
  if (!actions) {
    actions = doc.createElement("span");
    actions.className = "pk-mcmd__actions";
    actions.append(makeButton(doc, TEXT.copyCommand, "command"));
    head.append(actions);
  }
  const output = actions.querySelector('[data-action="output"]');
  if (m.output && !output) {
    actions.append(makeButton(doc, TEXT.copyOutput, "output"));
  } else if (!m.output) {
    output?.remove();
  }
}

function claimPinkie(target: MetreCmdoutTarget): Record<string, unknown> | null {
  const existing = target.Pinkie;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  const pinkie = (existing as Record<string, unknown> | null | undefined) ?? {};
  if (Object.hasOwn(pinkie, "metreCmdout")) {
    return null;
  }
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  return pinkie;
}

/**
 * Installs the command header. Returns null when there is no document or the
 * legacy injection already owns `Pinkie.metreCmdout`.
 */
export function installMetreCmdout(
  target: MetreCmdoutTarget = globalThis as unknown as MetreCmdoutTarget,
): MetreCmdoutBoot | null {
  const maybeDoc = target.document;
  if (!maybeDoc) {
    return null;
  }
  // Bound after the check: the hoisted helpers below do not see the narrowing.
  const doc: Document = maybeDoc;
  const pinkie = claimPinkie(target);
  if (!pinkie) {
    return null;
  }
  const root = doc.documentElement;
  const isMetre = () => root.getAttribute("data-laolao-mode") === "metre";
  const rowCallId = (row: Element): string =>
    (target[TOOL_KIND_KEY] as ToolKind | undefined)?.rowCallId?.(row) || "";
  const models = new WeakMap<Element, CommandModel>();
  type Feedback = { reset?: ReturnType<typeof setTimeout> };
  const feedback = new WeakMap<HTMLElement, Feedback>();
  let disposed = false;

  function ensure(body: Element): void {
    const summary = body
      .closest(".chat-tool-msg-collapse")
      ?.querySelector(".chat-tool-msg-summary");
    const m = model(fromHistory(summary || body, rowCallId, doc) || fromCard(body, summary) || {});
    let head = body.querySelector<HTMLElement>(":scope > .pk-mcmd");
    if (!m) {
      head?.remove();
      return;
    }
    // Output text lives in the model; only its presence affects the header.
    const key = JSON.stringify([m.command, m.status.kind, m.status.text, Boolean(m.output)]);
    if (head && head.dataset.key === key) {
      models.set(head, m);
      return;
    }
    if (!head) {
      head = doc.createElement("div");
      head.className = "pk-mcmd";
      head.setAttribute("role", "group");
      head.setAttribute("aria-label", "命令");
      body.prepend(head);
    }
    head.dataset.key = key;
    models.set(head, m);
    renderHeader(head, m);
  }

  function cleanup(): void {
    for (const head of doc.querySelectorAll(".pk-mcmd")) {
      head.remove();
    }
  }

  function paintNow(): void {
    if (disposed) {
      return;
    }
    if (!isMetre()) {
      cleanup();
      return;
    }
    for (const body of doc.querySelectorAll(BODY)) {
      ensure(body);
    }
  }

  let frame = 0;
  const raf =
    target.requestAnimationFrame?.bind(target) ??
    ((callback: () => void) => setTimeout(callback, 16) as unknown as number);
  const schedule = (): void => {
    if (!frame && !disposed) {
      frame = raf(() => {
        frame = 0;
        paintNow();
      });
    }
  };

  async function copy(button: HTMLElement, text: string): Promise<void> {
    // A streamed row keeps its buttons. Only its latest gesture may change this button's label.
    clearTimeout(feedback.get(button)?.reset);
    const current: Feedback = {};
    feedback.set(button, current);
    const label = button.dataset.label || "";
    if (button.textContent !== label) {
      button.textContent = label;
    }
    const ownsFeedback = () =>
      feedback.get(button) === current && button.isConnected && !disposed && isMetre();
    const clipboard = target.navigator?.clipboard;
    let ok = false;
    try {
      if (clipboard?.writeText) {
        await clipboard.writeText(text);
        ok = true;
      }
    } catch {
      // Refused or unavailable: say so instead of claiming it was copied.
    }
    if (!ownsFeedback()) {
      return;
    }
    button.textContent = ok ? TEXT.copied : TEXT.failedCopy;
    current.reset = setTimeout(() => {
      if (ownsFeedback()) {
        button.textContent = label;
      }
    }, 1200);
  }

  const onClick = (event: Event): void => {
    const button = (event.target as Element | null)?.closest?.(".pk-mcmd__btn") as
      | HTMLElement
      | null
      | undefined;
    if (!button || !isMetre()) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const m = models.get(button.closest(".pk-mcmd") as Element);
    if (m) {
      void copy(button, button.dataset.action === "output" ? m.output : m.command);
    }
  };

  doc.addEventListener("click", onClick, true);
  target.addEventListener?.("laolao:modechange", schedule);
  target.addEventListener?.("pinkie:session-selected", schedule);
  (pinkie.domWatch as DomWatch | undefined)?.watch?.(`${BODY}, .pk-mcmd`, schedule, {
    immediate: true,
  });

  const api: MetreCmdoutApi = Object.freeze({
    model,
    statusOf: (output: unknown, isError: boolean | undefined) =>
      buildStatus(output, isError, plainText),
    commandOf,
    plainText,
    paint: schedule,
  });
  Object.defineProperty(pinkie, "metreCmdout", {
    value: api,
    enumerable: true,
    configurable: true,
  });

  return {
    api,
    dispose() {
      // dom-watch's watch() hands back no cancel handle (same limit as
      // metre-fav / metre-preview); the disposed flag makes it a no-op instead.
      disposed = true;
      doc.removeEventListener("click", onClick, true);
      target.removeEventListener?.("laolao:modechange", schedule);
      target.removeEventListener?.("pinkie:session-selected", schedule);
      if (pinkie.metreCmdout === api) {
        delete pinkie.metreCmdout;
      }
    },
  };
}
