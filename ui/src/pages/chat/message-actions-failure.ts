import {
  agentIdFromSessionKey,
  entryIdOf,
  isReadonlySessionKey,
  matchHistoryItem,
} from "./message-actions-helpers.ts";

type PaneState = {
  sessionKey?: unknown;
  chatMessages?: unknown;
  chatRunId?: unknown;
  chatSending?: unknown;
  chatStream?: unknown;
};
type Pane = HTMLElement & { active?: boolean; state?: PaneState };
type Request = (
  method: string,
  params: Record<string, unknown>,
  timeout: number,
) => Promise<unknown>;
type Failure = {
  at?: unknown;
  kind?: string;
  model?: string;
  reason?: string;
  resetText?: string;
  unusable?: boolean;
};
type Info = { failure?: Failure | null; suggestion?: string; names: Map<string, string> };
type Candidate = {
  pane: Pane;
  state: PaneState;
  key: string;
  bubble: HTMLElement;
  userId: string;
  userAt: number;
  assistantAt: number;
  messageId: string;
};

const FAILURE_TEXT = /^\s*这次(?:回复没能完成|没连上模型)/;
const modelName = (ref: string | undefined, names: Map<string, string>) =>
  names.get(ref ?? "") ||
  String(ref || "")
    .split("/")
    .slice(1)
    .join("/") ||
  "这个模型";

export function createMessageFailureController(options: {
  document: Document;
  request: Request;
  modelNames: (key: string) => Promise<Map<string, string>>;
  busy: (pane: Pane, key: string) => boolean;
  say: (failure: Failure, model: string) => string;
  reload: (pane: Pane, key: string, focus: string) => Promise<void>;
  schedule: () => void;
  now?: () => number;
}) {
  const { document: doc } = options;
  const now = options.now ?? Date.now;
  let candidate: Candidate | null = null;
  let generation = 0;
  let info: Info | null = null;
  let fetchedAt = -Infinity;
  let loading = false;
  let pending = false;
  let error = "";
  let signature = "";
  let decorated: HTMLElement | null = null;

  function discover(): Candidate | null {
    const panes = Array.from(doc.querySelectorAll<Pane>("openclaw-chat-pane"));
    const pane = panes.find((item) => item.active === true) ?? panes[0];
    const state = pane?.state;
    const key = state?.sessionKey;
    if (!pane || !state || typeof key !== "string" || !key) {
      return null;
    }
    const thread = pane.querySelector(".chat-thread-inner") ?? pane;
    const groups = Array.from(thread.querySelectorAll(":scope > .chat-group")).filter(
      (group) => !group.closest(".pinkie-session-cards"),
    );
    const last = groups.at(-1);
    const bubble = last?.classList.contains("assistant")
      ? last.querySelector<HTMLElement>(".chat-bubble")
      : null;
    if (!bubble || !FAILURE_TEXT.test(bubble.querySelector(".chat-text")?.textContent ?? "")) {
      return null;
    }
    const userGroup = groups
      .slice(0, -1)
      .toReversed()
      .find((group) => group.classList.contains("user"));
    const user = Array.from(
      userGroup?.querySelectorAll<HTMLElement>(".chat-bubble[data-message-id]") ?? [],
    )
      .toReversed()
      .map((node) => matchHistoryItem(node.dataset.messageId, state.chatMessages))
      .find((item) => entryIdOf(item));
    const assistant = matchHistoryItem(bubble.dataset.messageId, state.chatMessages);
    const timestamp = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) ? value : 0;
    return {
      pane,
      state,
      key,
      bubble,
      userId: entryIdOf(user),
      userAt: timestamp(user?.timestamp),
      assistantAt: timestamp(assistant?.timestamp),
      messageId: bubble.dataset.messageId ?? "",
    };
  }

  function same(a: Candidate | null, b: Candidate | null): boolean {
    return (
      a === b ||
      Boolean(
        a &&
        b &&
        a.pane === b.pane &&
        a.state === b.state &&
        a.key === b.key &&
        a.bubble === b.bubble &&
        a.userId === b.userId &&
        a.messageId === b.messageId &&
        a.userAt === b.userAt &&
        a.assistantAt === b.assistantAt,
      )
    );
  }

  function clearDecoration() {
    decorated?.removeAttribute("data-pinkie-fail");
    decorated?.querySelector(":scope > .pinkie-fail")?.remove();
    decorated = null;
    signature = "";
  }

  function invalidate() {
    generation++;
    candidate = null;
    info = null;
    fetchedAt = -Infinity;
    loading = false;
    pending = false;
    error = "";
    clearDecoration();
  }

  function current(item: Candidate, token: number): boolean {
    return generation === token && same(candidate, item) && same(discover(), item);
  }

  function editable(item: Candidate): boolean {
    const channel = Array.from(doc.querySelectorAll<HTMLElement>(".session-row-host")).some(
      (row) => row.dataset.sessionKey === item.key && row.querySelector(".pinkie-session-channel"),
    );
    return Boolean(item.userId) && !isReadonlySessionKey(item.key) && !channel;
  }

  function canOffer(item: Candidate, model: string): boolean {
    const f = info?.failure;
    return Boolean(
      f &&
      f.kind !== "busy" &&
      typeof f.at === "number" &&
      f.at >= item.userAt &&
      info?.suggestion === model &&
      model &&
      editable(item),
    );
  }

  async function resend(item: Candidate, token: number, model: string) {
    if (
      !current(item, token) ||
      !canOffer(item, model) ||
      pending ||
      options.busy(item.pane, item.key)
    ) {
      return;
    }
    pending = true;
    error = "";
    paint();
    let failedMessage = "没换成模型，请稍后再试";
    try {
      const changed = await options.request(
        "sessions.patch",
        { key: item.key, agentId: agentIdFromSessionKey(item.key), model },
        15000,
      );
      if ((changed as { ok?: boolean } | null)?.ok === false) {
        throw new Error("没换成模型，请稍后再试");
      }
      if (!current(item, token) || options.busy(item.pane, item.key)) {
        return;
      }
      failedMessage = "没改成，请稍后再试";
      const result = await options.request(
        "pinkie.chat.regenerate",
        { key: item.key, entryId: item.userId, model },
        45000,
      );
      if (!(result as { ok?: boolean } | null)?.ok) {
        throw new Error("没改成，请稍后再试");
      }
      if (current(item, token)) {
        // The next history/failure read may differ even if the same DOM is reused.
        await options.reload(item.pane, item.key, item.userId);
        if (current(item, token)) {
          invalidate();
        }
      }
    } catch {
      if (current(item, token)) {
        error = failedMessage;
      }
    } finally {
      if (current(item, token)) {
        pending = false;
      }
      options.schedule();
    }
  }

  function paint() {
    const next = discover();
    if (!same(candidate, next)) {
      invalidate();
      candidate = next;
    }
    if (!candidate) {
      return;
    }
    const item = candidate;
    const token = generation;
    if (!loading && !pending && now() - fetchedAt >= 4000) {
      loading = true;
      void Promise.all([
        options.request("pinkie.model.failure", { sessionKey: item.key }, 10000).catch(() => null),
        options.modelNames(item.key).catch(() => new Map<string, string>()),
      ]).then(([data, names]) => {
        if (!current(item, token)) {
          return;
        }
        info = { ...(data as Omit<Info, "names"> | null), names };
        loading = false;
        fetchedAt = now();
        options.schedule();
      });
    }
    const failure = info?.failure;
    if (
      !failure ||
      !info ||
      (item.assistantAt > 0 && (typeof failure.at !== "number" || failure.at < item.assistantAt))
    ) {
      clearDecoration();
      return;
    }
    const suggestion = typeof info.suggestion === "string" ? info.suggestion : "";
    const offer = canOffer(item, suggestion);
    const busy = options.busy(item.pane, item.key) || pending;
    const say = options.say(failure, modelName(failure.model, info.names));
    const name = modelName(suggestion, info.names);
    const nextSignature = JSON.stringify([
      failure.at,
      say,
      failure.reason,
      failure.unusable,
      offer,
      name,
      busy,
      error,
    ]);
    if (
      decorated === item.bubble &&
      signature === nextSignature &&
      item.bubble.querySelector(":scope > .pinkie-fail")
    ) {
      return;
    }
    clearDecoration();
    decorated = item.bubble;
    signature = nextSignature;
    const el = (tag: string, className: string, text = "") => {
      const node = doc.createElement(tag);
      node.className = className;
      node.textContent = text;
      return node;
    };
    const box = el("div", "pinkie-fail");
    box.append(el("p", "pinkie-fail__why", say));
    if (offer) {
      const button = el(
        "button",
        "pinkie-fail__switch",
        `换成 ${name} 再发一次`,
      ) as HTMLButtonElement;
      button.type = "button";
      button.disabled = busy;
      button.title = `把这个对话的模型换成 ${name}，再把你刚才那句话发一次`;
      button.addEventListener("click", () => {
        if (button.isConnected) {
          void resend(item, token, suggestion);
        }
      });
      box.append(button);
    } else if (failure.unusable) {
      box.append(el("p", "pinkie-fail__hint", "在输入框右下角换一个模型，再发一次就好。"));
    }
    if (failure.reason) {
      const raw = el("details", "pinkie-fail__raw");
      raw.append(el("summary", "", "原文"), el("code", "", failure.reason));
      box.append(raw);
    }
    if (error) {
      const notice = el("p", "pinkie-fail__hint", error);
      notice.setAttribute("role", "status");
      box.append(notice);
    }
    item.bubble.setAttribute("data-pinkie-fail", "1");
    item.bubble.append(box);
  }

  return { paint, invalidate };
}
