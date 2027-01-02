// Integration test only. Actual RPC handlers, SDK processes and TXT files; no desktop login or remote LLM.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { registerDsh } from "../../extensions/pinkie-dsh/src/service.mjs";

const root = process.argv[2];
const token = randomUUID();
const client = { connect: { role: "operator", device: { id: randomUUID() } } };
const rows = new Map();
const methods = new Map();
const submitted = new Set();
const replies = new Map([
  ["outline", "交流会提纲\n一、介绍阅读收获"],
  ["revision", "分享一本好书"],
  ["notice", "欢迎带一本书来交流。"],
  ["draft", "阅读进度 95%，预算 1,200.50 元。"],
]);
const completions = [];
let shutdown;
let cancelled = 0;
let verified = false;

const store = {
  register(key, value) { rows.set(key, structuredClone(value)); },
  registerIfAbsent(key, value) {
    if (rows.has(key)) return false;
    this.register(key, value);
    return true;
  },
  lookup: key => structuredClone(rows.get(key)),
};

registerDsh({
  registerGatewayMethod(name, handler) { methods.set(name, handler); },
  on(name, handler) { if (name === "gateway_stop") shutdown = handler; },
  runtime: {
    state: { resolveStateDir: () => root, openSyncKeyedStore: () => store },
    llm: { async complete({ purpose, messages, signal }) {
      const kind = purpose.replace(/^pinkie-phone-/, "");
      const text = replies.get(kind);
      assert.ok(text);
      const input = JSON.parse(messages[0].content.split("\n").at(-1));
      if (input.request === "停止这次测试") {
        signal.throwIfAborted();
        return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      }
      if (kind === "revision") assert.equal(input.document, replies.get("outline") + "\n");
      if (kind === "outline") assert.equal(input.excerpt, "只发这一页");
      completions.push(kind);
      return { text };
    } },
  },
});

async function verify(contents) {
  assert.deepEqual(completions, [...replies.keys()]);
  assert.equal(submitted.size, 5);
  assert.equal(cancelled, 1);
  assert.equal(rows.size, 5);
  for (const row of rows.values()) {
    assert.equal(row.status, "acknowledged");
    assert.deepEqual(Object.keys(row).sort(), ["fingerprint", "runId", "status"]);
  }
  const folder = join(root, "pinkie-dsh/documents");
  const files = await readdir(folder);
  assert.equal(files.length, 4);
  const saved = await Promise.all(files.map(name => readFile(join(folder, name), "utf8")));
  assert.deepEqual(saved.sort(), contents.sort());
  console.log("PASS iOS -> DSH: 4 SDK completions, 4 matching TXT files, 1 stop, 5 scrubbed receipts, no replay");
  verified = true;
}

const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.headers["x-test-id"] !== token) return res.writeHead(403).end();
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      assert.ok(size <= 32768);
      chunks.push(chunk);
    }
    const params = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const method = req.url.slice(1);
    if (method === "verify") {
      await verify(params);
      return res.writeHead(200).end("{}");
    }
    const handler = methods.get(method);
    assert.ok(handler);
    if (method === "pinkie.dsh.submit") {
      assert.ok(!submitted.has(params.runId));
      submitted.add(params.runId);
    } else {
      assert.deepEqual(Object.keys(params), ["runId"]);
      assert.ok(submitted.has(params.runId));
    }
    await handler({ client, params, respond(ok, body) {
      assert.ok(ok);
      if (body.status === "stopped") cancelled++;
      if (method === "pinkie.dsh.ack") assert.equal(body.status, "acknowledged");
      console.log(method, body.status);
      res.writeHead(200).end(JSON.stringify(body));
    } });
  } catch (error) {
    console.error("DSH integration failed:", error.message);
    res.writeHead(500).end();
  }
});
server.listen(0, "127.0.0.1", async () => {
  await writeFile(join(root, "endpoint"), "http://127.0.0.1:" + server.address().port + "\n" + token + "\n",
    { flag: "wx", mode: 0o600 });
});
process.on("SIGTERM", async () => {
  server.close();
  await shutdown();
  process.exitCode = verified ? 0 : 1;
});
