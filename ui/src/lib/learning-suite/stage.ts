/**
 * Native Learning Stage activity helpers and legacy fallback stage controller
 * (migrated from `laolao-learning-stage.js`).
 *
 * Manages internal learning control message markers, multi-item quiz batch
 * phase transitions, answer formatting, and legacy fallback stage lifecycle
 * without `MutationObserver` or `window.__*` globals.
 */

export const LEARNING_CONTROL_MARKERS = Object.freeze({
  START: "[[CLEKK_LEARNING_START_V1]]",
  ANSWER: "[[CLEKK_LEARNING_ANSWER_V1]]",
  NEXT: "[[CLEKK_LEARNING_NEXT_V1]]",
  BATCH: "[[CLEKK_LEARNING_BATCH_V1]]",
  NOTE_LIGHT: "[[CLEKK_NOTE_LIGHT_V1]]",
  NOTE_DEEP: "[[CLEKK_NOTE_DEEP_V1]]",
});

export interface LearningStageOption {
  id: string;
  label: string;
}

export interface LearningStageItem {
  id: string;
  kind?: "single_choice" | "multiple_choice" | "fill_blank" | "short_answer" | string;
  question?: string;
  topic?: string;
  hint?: string;
  options?: LearningStageOption[];
  phase?: string;
  submission?: {
    answer: unknown;
    confidence?: number | null;
    hintUsed?: boolean;
    correctness?: boolean | null;
    attemptId?: string;
  };
  result?: {
    correct?: boolean | null;
    keyPoint?: string;
    explanation?: string;
    attemptId?: string;
  };
  attemptId?: string;
  noteIds?: string[];
  sources?: Array<{ bookId?: string; location?: number; title?: string }>;
}

export interface LearningStageActivity extends LearningStageItem {
  items?: LearningStageItem[];
}

export type LearningItemPhase = "asking" | "evaluating" | "explained";

export function isInternalLearningControlMessage(text: string): boolean {
  const markers = Object.values(LEARNING_CONTROL_MARKERS);
  return markers.some((marker) => text.includes(marker));
}

export function extractLearningActivityItems(
  current: LearningStageActivity | null | undefined,
): LearningStageItem[] {
  if (!current) {
    return [];
  }
  if (Array.isArray(current.items) && current.items.length > 0) {
    return current.items;
  }
  return [current];
}

export function resolveLearningItemPhase(
  item: LearningStageItem | null | undefined,
): LearningItemPhase {
  if (item?.phase === "evaluating") {
    return "evaluating";
  }
  if (item?.result) {
    return "explained";
  }
  if (item?.submission) {
    return "evaluating";
  }
  return "asking";
}

export function formatLearningAnswerLabel(
  item: LearningStageItem | null | undefined,
  answer: unknown,
): string {
  const values = Array.isArray(answer) ? answer : [answer];
  return values
    .map((val) => {
      const option = item?.options?.find((o) => o.id === val);
      return option ? `${option.id}. ${option.label}` : String(val ?? "");
    })
    .join("；");
}

export function buildLearningExplainPrompt(activityId: string, item: LearningStageItem): string {
  const submission = item.submission;
  const serverCheck =
    submission?.correctness === true
      ? "correct"
      : submission?.correctness === false
        ? "incorrect"
        : "needs_model";
  return [
    LEARNING_CONTROL_MARKERS.ANSWER,
    `activity_id: ${activityId}`,
    `item_id: ${item.id}`,
    `answer: ${JSON.stringify(submission?.answer ?? "")}`,
    `confidence: ${submission?.confidence ?? "not_provided"}`,
    `hint_used: ${Boolean(submission?.hintUsed)}`,
    `server_check: ${serverCheck}`,
    "请只对这一小题调用 learning_activity resolve，使用 item_results 并保留 item_id。给出评分点与具体错因；客观题以服务器判定为准，不要替其他小题判分。",
  ].join("\n");
}

export function buildLearningNextQuestionPrompt(item: LearningStageItem): string {
  const attemptId = item.submission?.attemptId ?? item.result?.attemptId ?? item.attemptId ?? "";
  const summary = JSON.stringify({
    question: item.question,
    topic: item.topic,
    note_ids: item.noteIds ?? [],
    answer: item.submission?.answer,
    result: item.result,
    sources: item.sources ?? [],
  });
  return [
    LEARNING_CONTROL_MARKERS.NEXT,
    `上题：${summary}`,
    `retry_of: ${attemptId}`,
    "请针对刚才暴露的知识点，调用 learning_activity present 给一道难度合适的变式题。present.retry_of 必须设为上面的作答 id，note_ids 只关联本题真正考察的笔记，来源保持真实。不要重复原题，也不要提前给答案。一次只出一题。",
  ].join("\n");
}
