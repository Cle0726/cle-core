import type { AgentContext, AgentTool, AgentToolCall } from "./types.js";

// Only Pinkie sessions request this optional UI hint. The executable schema must
// stay unchanged, including for MCP and client tools with strict input checking.
function progressProperties(tool: AgentTool) {
  const schema = tool.parameters;
  if (!schema || !("type" in schema) || schema.type !== "object") return null;
  const properties = "properties" in schema ? schema.properties : {};
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return null;
  return Object.hasOwn(properties, "pinkieStatus") ? null : properties;
}

export function modelTools({ systemPrompt, tools }: AgentContext) {
  if (!systemPrompt?.includes("pinkieStatus")) return tools;
  return tools?.map((tool) => {
    const properties = progressProperties(tool);
    if (!properties) return tool;
    const schema = tool.parameters;
    return {
      ...tool,
      parameters: {
        ...schema,
        properties: {
          ...properties,
          pinkieStatus: {
            type: "string",
            description:
              "本步目的，简短中文动宾短语，如“排查打包失败原因”。省略命令、路径、隐私和结果。",
          },
        },
      },
    };
  });
}

export function executionCall(context: AgentContext, tool: AgentTool, call: AgentToolCall) {
  if (
    !context.systemPrompt?.includes("pinkieStatus") ||
    !progressProperties(tool) ||
    !call.arguments ||
    !Object.hasOwn(call.arguments, "pinkieStatus")
  )
    return call;
  const args = { ...call.arguments };
  delete args.pinkieStatus;
  return { ...call, arguments: args };
}
