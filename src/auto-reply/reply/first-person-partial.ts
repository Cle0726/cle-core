/**
 * 碧琪的「我 → 碧琪」在频道流式输出里的那一段。
 * 整条回复发出时由超级碧琪的渲染插件换，打字过程中的片段不经过插件，在这里换，和插件同开同关。
 * 只做飞书：它收尾时用最终消息整张替换卡片。QQ 的流式直接拿片段当结果，扣住末尾的字会丢字。
 */
import type { OpenClawConfig } from "../../config/types.openclaw.js";
import { createFirstPersonStream } from "../../shared/pinkie-first-person.js";

const RENDERER_PLUGIN_ID = "pinkie-first-person-renderer";
const CHANNELS = new Set(["feishu", "lark"]);

export function withFirstPersonPartials<T extends { text?: string }>(
  callback: ((payload: T) => Promise<void> | void) | undefined,
  params: { cfg: OpenClawConfig; channel: string; sessionKey?: string },
): ((payload: T) => Promise<void> | void) | undefined {
  if (
    !callback ||
    !CHANNELS.has(params.channel) ||
    params.sessionKey?.startsWith("agent:metre:") ||
    params.cfg.plugins?.entries?.[RENDERER_PLUGIN_ID]?.enabled !== true
  ) {
    return callback;
  }
  const render = createFirstPersonStream();
  return (payload) =>
    callback(
      typeof payload.text === "string" ? { ...payload, text: render(payload.text) } : payload,
    );
}
