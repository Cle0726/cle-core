/**
 * Super Pinkie plan-list reminder. When a turn keeps calling tools without touching
 * the `plan_update` list, one short note is appended to that tool result in the
 * model context only: nothing is persisted or shown in the UI, and the note asks
 * for nothing but the list the system prompt already asks for.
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
    // No list yet: remind early. A list that exists: only when it has gone stale.
    const since = calls - (planned ? AGAIN_AFTER : FIRST_AFTER);
    if (since < 0 || since % AGAIN_AFTER !== 0) {
      continue;
    }
    next ??= [...messages];
    next[index] = {
      ...message,
      content: [...message.content, { type: "text", text: PLAN_REMINDER_TEXT }],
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
