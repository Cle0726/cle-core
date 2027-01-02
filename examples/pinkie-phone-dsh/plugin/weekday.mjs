// Private stdio only. No remote endpoints, files, shell, or model. Receives a single timestamp.
import { createRequire } from "node:module";
import { join } from "node:path";
import { checkDate } from "./contract.mjs";

const load = createRequire(join(process.argv[2], "package.json"));
const { McpServer } = load("@modelcontextprotocol/server");
const { StdioServerTransport } = load("@modelcontextprotocol/server/stdio");
const server = new McpServer({ name: "pinkie-local-calendar", version: "1.0.0" }, {
  capabilities: { tools: {} },
});
const name = "pinkie_weekday";
server.server.setRequestHandler("tools/list", () => ({
  tools: [{
    name, description: "核对本地日期对应的星期，不访问课表或设备。",
    inputSchema: {
      type: "object", properties: { start: { type: "string", maxLength: 16 } },
      required: ["start"], additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
  }],
}));
server.server.setRequestHandler("tools/call", (req) => {
  const params = req.params;
  try {
    if (params.name !== name || Object.keys(params.arguments ?? {}).join() !== "start") throw new Error();
    return checkDate(params.arguments.start);
  } catch {
    return { isError: true, content: [{ type: "text", text: "只能核对一个有效日期。" }] };
  }
});
await server.connect(new StdioServerTransport());
