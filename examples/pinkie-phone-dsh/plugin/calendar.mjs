import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkDate } from "./contract.mjs";

export async function calendar(sdkRoot, start, signal) {
  const load = createRequire(join(sdkRoot, "package.json"));
  const { Client } = load("@modelcontextprotocol/client");
  const { StdioClientTransport } = load("@modelcontextprotocol/client/stdio");
  const client = new Client({ name: "pinkie-phone", version: "1.0.0" }, { capabilities: {} });
  const transport = new StdioClientTransport({
    command: process.execPath, stderr: "ignore",
    args: [fileURLToPath(new URL("./weekday.mjs", import.meta.url)), sdkRoot],
  });
  try {
    signal.throwIfAborted();
    await client.connect(transport, { signal });
    const { tools } = await client.listTools(undefined, { signal });
    if (tools.length !== 1 || tools[0].name !== "pinkie_weekday" || !tools[0].annotations?.readOnlyHint) {
      throw new Error("unexpected tools");
    }
    const result = await client.callTool({ name: tools[0].name, arguments: { start } }, undefined, { signal });
    const expected = checkDate(start);
    if (result.isError || result.content?.[0]?.text !== expected.content[0].text) throw new Error("date mismatch");
    return expected;
  } finally {
    await client.close();
  }
}
