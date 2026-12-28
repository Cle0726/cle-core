/**
 * Mid-run thinking level changes. The request in flight keeps its level; an
 * accepted change is carried by the next model request of the same run.
 */
import { mapThinkingLevel, type ThinkLevel } from "./utils.js";

export type LiveThinking = {
  /** Queue a level for the next model request. False: only a later turn can carry it. */
  request: (level: ThinkLevel, forRunningModel?: boolean) => boolean;
  /** The queued level, handed out once. */
  take: () => ThinkLevel | undefined;
};

export function createLiveThinking(params: {
  initialLevel: ThinkLevel;
  model: { api?: string; id: string };
}): LiveThinking {
  // Claude keeps one thinking setting for a whole turn: a change between tool
  // calls is served with thinking off, so it never switches mid-run.
  const oneSettingPerTurn =
    params.model.api === "anthropic-messages" ||
    params.model.api === "bedrock-converse-stream" ||
    /claude/i.test(params.model.id);
  let applied = params.initialLevel;
  let queued: ThinkLevel | undefined;
  const thinks = (level: ThinkLevel) => mapThinkingLevel(level) !== "off";
  return {
    request: (level, forRunningModel = true) => {
      queued = undefined;
      // Picked for a model the session switched to: it starts with that model.
      if (!forRunningModel) {
        return false;
      }
      if (level === applied) {
        return true;
      }
      // Turning thinking on or off inside a tool loop breaks reasoning replay.
      if (oneSettingPerTurn || thinks(level) !== thinks(applied)) {
        return false;
      }
      queued = level;
      return true;
    },
    take: () => {
      const level = queued;
      queued = undefined;
      applied = level ?? applied;
      return level;
    },
  };
}
