/**
 * Super Pinkie plan-list reminder. When a turn keeps calling tools without touching
 * the `plan_update` list, or the user speaks while a list is still unfinished, one
 * short note is appended to that tool result in the model context only: nothing is
 * persisted or shown in the UI, and the note asks for nothing but the list the
 * system prompt already asks for.
 */
import { isCronSessionKey, isSubagentSessionKey } from "../../routing/session-key.js";
import type { AgentMessage } from "../runtime/index.js";
import type { ContextEvent, ExtensionAPI } from "../sessions/index.js";

const PLAN_TOOL = "plan_update";
const PLAN_TOOLS: ReadonlySet<string> = new Set([PLAN_TOOL, "update_plan"]);
/** Looking something up in memory or asking the user is not work that needs a list. */
const NOT_WORK: ReadonlySet<string> = new Set([
  "ask_user",
  "clekk_memory",
  "memory_get",
  "memory_search",
  "metre_memory",
  "session_status",
]);
const FIRST_AFTER = 3;
const AGAIN_AFTER = 10;

export const PLAN_REMINDER_TEXT =
  "（碧琪 App 附注：这一轮动了几次工具，计划清单还没跟上。剩下的活还要两步以上，就用 plan_update 列出清单或把做完的勾上；马上能交差就不用管。回复里不用提这条。）";
export const PLAN_UNFINISHED_REMINDER_TEXT =
  "（碧琪 App 附注：用户又说了话，之前的计划清单还有没做完的项。要是追加了或改了要求、或让你接着做，先用 plan_update 把清单改好（做完的保留，新要求加成新步骤，不做了的删掉）再往下做；是另一件事就不用管。回复里不用提这条。）";

/** The steps a plan_update result left behind; undefined for a rejected update. */
function planItems(message: Extract<AgentMessage, { role: "toolResult" }>): unknown[] | undefined {
  // Replayed history has `details` stripped, so fall back to the JSON the tool returned.
  let value: unknown = message.details;
  if (!value) {
    const first = message.content[0];
    try {
      value = first?.type === "text" ? JSON.parse(first.text) : undefined;
    } catch {
      return undefined;
    }
  }
  const items = (value as { items?: unknown } | null | undefined)?.items;
  return Array.isArray(items) ? items : undefined;
}

/** True when the latest list in `messages` still has open steps. */
function leavesStepsOpen(messages: AgentMessage[]): boolean {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "toolResult" || message.toolName !== PLAN_TOOL) {
      continue;
    }
    // A rejected update carries no list; keep looking for the one on screen.
    const items = planItems(message);
    if (items) {
      return items.some((item) => (item as { status?: unknown } | null)?.status !== "completed");
    }
  }
  return false;
}

/** Conversation sessions whose plan card the user can see. */
export function wantsPlanReminder(params: {
  toolNames: readonly string[];
  sessionKey?: string;
}): boolean {
  const key = String(params.sessionKey ?? "");
  return (
    params.toolNames.includes(PLAN_TOOL) &&
    /^agent:(?:main|project|thinking|learning|metre):/.test(key) &&
    !key.includes(":pinkie-child:") &&
    !isSubagentSessionKey(key) &&
    !isCronSessionKey(key)
  );
}

/**
 * Returns a copy of `messages` with the reminders added, or undefined when none is
 * due. Derived from the messages alone, so every model call of a turn repeats the
 * same text at the same place.
 */
export function addPlanReminders(messages: AgentMessage[]): AgentMessage[] | undefined {
  const turnStart = messages.findLastIndex((message) => message.role === "user");
  // The user spoke (a new turn, or steered into the run) over an unfinished list.
  const unfinished = turnStart > 0 && leavesStepsOpen(messages.slice(0, turnStart));
  let planned = false;
  let calls = 0;
  let next: AgentMessage[] | undefined;
  for (let index = turnStart + 1; index < messages.length; index++) {
    const message = messages[index];
    if (message?.role !== "toolResult") {
      continue;
    }
    if (PLAN_TOOLS.has(message.toolName)) {
      planned = true;
      calls = 0;
      continue;
    }
    if (NOT_WORK.has(message.toolName)) {
      continue;
    }
    calls++;
    // No list yet: remind early, at once if an older one is left unfinished.
    // A list that exists: only when it has gone stale.
    const first = unfinished ? 1 : FIRST_AFTER;
    const since = calls - (planned ? AGAIN_AFTER : first);
    if (since < 0 || since % AGAIN_AFTER !== 0) {
      continue;
    }
    next ??= [...messages];
    next[index] = {
      ...message,
      content: [
        ...message.content,
        {
          type: "text",
          text:
            unfinished && !planned && since === 0
              ? PLAN_UNFINISHED_REMINDER_TEXT
              : PLAN_REMINDER_TEXT,
        },
      ],
    };
  }
  return next;
}

export default function planReminderExtension(api: ExtensionAPI): void {
  api.on("context", (event: ContextEvent) => {
    const messages = addPlanReminders(event.messages);
    return messages ? { messages } : undefined;
  });
}
