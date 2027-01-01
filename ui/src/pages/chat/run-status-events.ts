import type { GatewayEventFrame } from "../../api/gateway.ts";
import { commandKind } from "./run-status-command-kind.ts";
import type { Entry } from "./run-status-runtime.ts";

const SESSION = /^agent:(?:main|project|thinking|learning|unrestricted|metre):/;
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
/** Match the legacy gateway shorthand without merging unrelated sessions. */
export function normalizeRunStatusSessionKey(key: string): string {
  return key === "main" ? "agent:main:main" : key;
}

export function createRunStatusEventHandler({
  getKey,
  entry,
  refresh,
  onChange,
  metre,
}: {
  getKey: () => string;
  entry: (key: string) => Entry;
  refresh: () => unknown;
  onChange: () => void;
  metre?: () => boolean;
}) {
  function begin(value: Entry, runId: unknown, now: number) {
    if (!value.live.active) {
      value.live = { ...value.live, startedAt: now, ask: null };
    }
    value.live.active = true;
    value.live.runId = typeof runId === "string" ? runId : value.live.runId;
    value.live.state = value.live.state === "asking" ? "asking" : "thinking";
    value.ended = null;
    value.overruled = null;
    value.skipped = false;
  }
  function end(value: Entry, outcome: string, now: number) {
    if (!value.live.active && !value.live.startedAt) {
      return;
    }
    value.ended = { outcome, at: now, ms: value.live.startedAt ? now - value.live.startedAt : 0 };
    value.live = {
      ...value.live,
      active: false,
      startedAt: 0,
      state: "",
      ask: null,
      tool: "",
      bg: null,
    };
    void refresh();
  }
  function event(frame: Pick<GatewayEventFrame, "event" | "payload">, now = Date.now()) {
    const payload = object(frame.payload);
    const eventKey = normalizeRunStatusSessionKey(
      typeof payload.sessionKey === "string" && payload.sessionKey ? payload.sessionKey : getKey(),
    );
    if (!SESSION.test(eventKey) || eventKey.includes(":subagent:")) {
      return;
    }
    const value = entry(eventKey);
    const data = object(payload.data);
    if (frame.event === "agent" || frame.event === "session.tool") {
      value.live.lastEventAt = now;
      // Raw assistant/thinking tokens are a heartbeat, not a change of
      // status. The chat stream owns painting the actual text.
      if (
        value.live.active &&
        (payload.stream === "assistant" || payload.stream === "thinking") &&
        (value.live.state === "asking" ||
          value.live.state === (payload.stream === "assistant" ? "writing" : "thinking"))
      ) {
        return;
      }
      // Progress still proves the command is alive. Its output is painted by
      // the tool snapshot owner; the status itself did not change.
      if (
        value.live.active &&
        payload.stream === "tool" &&
        data.phase === "update" &&
        (data.name || data.toolName) !== "plan_update"
      ) {
        return;
      }
      if (payload.stream === "lifecycle") {
        if (data.phase === "start") {
          begin(value, payload.runId, now);
        } else if (data.phase === "end" || data.phase === "error") {
          end(
            value,
            data.phase === "error" && data.aborted !== true
              ? "error"
              : data.aborted === true || /abort|error/i.test(String(data.stopReason || ""))
                ? "stopped"
                : "done",
            now,
          );
        }
      } else if (["thinking", "assistant", "tool"].includes(String(payload.stream))) {
        if (!value.live.active) {
          begin(value, payload.runId, now);
        }
        if (payload.stream === "thinking" && value.live.state !== "asking") {
          value.live.state = "thinking";
        }
        if (payload.stream === "assistant" && value.live.state !== "asking") {
          value.live.state = "writing";
        }
        if (payload.stream === "tool") {
          const name = String(data.name || data.toolName || "");
          if (data.phase === "start") {
            if (name === "ask_user") {
              const args = object(data.args);
              value.live.state = "asking";
              value.live.ask = { text: String(args.question || args.prompt || "").slice(0, 80) };
            } else {
              value.live.state = "working";
              value.live.toolName = name;
              const args = object(data.args);
              const n = name
                .trim()
                .toLowerCase()
                .replace(/[\s.-]+/g, "_");
              const kinds: Record<string, string> = {
                pinkie_session_start: "dispatch",
                pinkie_sessions: "manage",
                pinkie_models: "models",
                pinkie_model_capability: "models",
                metre_memory: "memory",
                image: "view",
                write: "write",
              };
              value.live.tool = kinds[n] || "";
              if (["exec", "bash"].includes(n)) {
                value.live.tool = commandKind(args.command || args.cmd);
              }
              if (
                ["browser", "computer", "computer_flow", "app_browser"].includes(n) &&
                /screenshot|snapshot_image|capture/i.test(String(args.action || args.kind || ""))
              ) {
                value.live.tool = "shot";
              }
              if (
                ["read", "workbench_read"].includes(n) &&
                /\.(?:png|jpe?g|gif|webp|bmp|heic|avif|tiff?)$/i.test(
                  String(args.path || args.file_path || args.filePath || args.file || "").trim(),
                )
              ) {
                value.live.tool = "view";
              }
            }
          } else if (data.phase === "result") {
            if (data.isError === true) {
              value.toolError = now;
            }
            if (name === "ask_user") {
              value.live.ask = null;
            }
            if (value.live.state === "working" || name === "ask_user") {
              value.live.state = "thinking";
            }
            let output = "";
            try {
              output =
                typeof data.result === "string"
                  ? data.result
                  : JSON.stringify(data.result ?? data.partialResult ?? data.output ?? "");
            } catch {
              /* non-serializable output */
            }
            if (/Command still running \(session ([\w.-]+), pid (\d+|n\/a)\)/.test(output)) {
              value.live.bg = { startedAt: value.live.bg?.startedAt || now };
            } else if (/Process exited with (?:code|signal)/.test(output)) {
              value.live.bg = null;
            }
          }
          if (name === "plan_update") {
            void refresh();
          }
        }
      }
    } else if (/^(?:exec|plugin)\.approval\.requested$/.test(frame.event)) {
      value.live.state = "asking";
      value.live.ask = {
        text: metre?.() === true ? "要跑一条命令，等你确认" : "碧琪想跑一条命令，可以吗？",
      };
    } else if (/^(?:exec|plugin)\.approval\.resolved$/.test(frame.event)) {
      value.live.ask = null;
      if (value.live.state === "asking") {
        value.live.state = "working";
      }
    } else if (frame.event === "chat") {
      if (payload.state === "delta") {
        return;
      }
      if (payload.state === "final") {
        end(value, "done", now);
      } else if (payload.state === "error") {
        end(value, "error", now);
      } else if (payload.state === "aborted") {
        end(value, "stopped", now);
      }
    } else {
      // This handler receives every gateway frame, including unrelated
      // presence, tick and session notifications.
      return;
    }
    // Keep background run state, but only the selected status is on screen.
    if (eventKey === normalizeRunStatusSessionKey(getKey())) {
      onChange();
    }
  }
  return event;
}
