import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { checkDate, intro, parseNotice } from "./plugin/contract.mjs";
import { preview, register } from "./plugin/index.mjs";
import { composeWithDsh } from "./plugin/sdk.mjs";

const start = "2027-09-08 15:00";
const title = "读书会";
const event = { cleanedBody: intro + "\n开始时间：" + start + "\n活动名称：" + title };
const ctx = {
  trigger: "user",
  sessionKey: "agent:main:pinkie-phone",
  sessionId: "synthetic-session",
  messageProvider: "webchat",
  workspaceDir: tmpdir(),
};

function host(overrides = {}) {
  const hooks = {};
  const calls = [];
  register({
    pluginConfig: { sessionKey: ctx.sessionKey, enabled: true, sdkRoot: tmpdir(), ...overrides },
    runtime: {
      llm: {
        async complete(params) {
          calls.push(params);
          return {
            text: "请在活动开始前到场。",
            usage: { inputTokens: 51, outputTokens: 9, totalTokens: 60 },
          };
        },
      },
    },
    on(name, fn) { hooks[name] = fn; },
  });
  return { hooks, run: hooks.before_agent_reply, calls };
}

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), "pinkie-notice-test-"));
  t.after(async () => {
    for (const f of await readdir(dir)) {
      if (/^notice-[\da-f-]+\.txt$/.test(f)) await unlink(join(dir, f));
    }
    await rmdir(dir);
  });
  return { ...ctx, workspaceDir: dir };
}

test("both native clients preview exactly the accepted three-line brief", async () => {
  for (const [path, time, name] of [
    ["android/app/src/main/java/ai/openclaw/app/pinkie/LocalNotice.kt", "$time", "$title"],
    ["ios/Pinkie/Sources/LocalNotice.swift", "\\(time)", "\\(title)"],
  ]) {
    const source = await readFile(new URL("../../apps/" + path, import.meta.url), "utf8");
    assert.ok(source.includes('"' + intro + "\\n开始时间：" + time + "\\n活动名称：" + name + '"'));
  }
  assert.deepEqual(parseNotice(event.cleanedBody.replaceAll("\n", "\r\n")), { title, start });
  assert.equal(checkDate(start).content[0].text, "周三");
  assert.equal(checkDate("2028-02-29 08:00").content[0].text, "周二");
});

test("rejects impossible dates, trailing instructions, controls and missing titles", () => {
  for (const invalid of ["2027-02-29 08:00", "2027-09-08 24:00", "2027-9-8 15:00", "明天"]) {
    assert.throws(() => checkDate(invalid));
  }
  for (const invalid of ["", " ", "x\nmore", "x\u2028y", "<a>", "x\u0000", "x".repeat(81)]) {
    assert.equal(parseNotice(event.cleanedBody.replace(title, invalid)), undefined);
  }
});

test("opt-in only, exact session and channel, unrelated conversations are not intercepted", async () => {
  for (const cfg of [{ enabled: false }, { sessionKey: "agent:main:main" }, { sdkRoot: "relative" }, { sdkRoot: 1 }]) {
    assert.equal(host(cfg).run, undefined);
  }
  const { run, calls } = host();
  for (const extra of [{ sessionKey: "agent:other:pinkie-phone" }, { messageProvider: "other" }, { trigger: "heartbeat" }]) {
    assert.equal(await run(event, { ...ctx, ...extra }), undefined);
  }
  assert.equal(await run({ cleanedBody: "今天有课吗？" }, ctx), undefined);
  assert.match((await run({ cleanedBody: event.cleanedBody + "\nmore" }, ctx)).reply.text, /没有提交/);
  assert.match((await run(event, { ...ctx, workspaceDir: "" })).reply.text, /没有提交/);
  assert.equal(calls.length, 0);
});

test("phone receives plain text only, never a model-directed attachment or link", () => {
  assert.equal(preview("到场。\n谢谢！"), "\n正文：到场。 谢谢！");
  for (const text of ["MEDIA:/tmp/a", "https://example.test", "[[reply_to_current]]", "NO_REPLY", "文".repeat(301)]) {
    assert.equal(preview(text), "");
  }
});

test("missing SDK and shutdown never report a document, run a model or retry", async (t) => {
  const context = await workspace(t);
  const { run, calls, hooks } = host({ sdkRoot: context.workspaceDir });
  const failure = await run(event, context);
  assert.equal(failure.handled, true);
  assert.ok(failure.reply.text.startsWith("文档未确认："));
  assert.match(failure.reply.text, /没有自动重试/);
  assert.equal(failure.reply.mediaUrl, undefined);
  const pending = run(event, context);
  hooks.gateway_stop();
  assert.match((await pending).reply.text, /没有自动重试/);
  assert.equal(await run(event, context), undefined);
  assert.equal(calls.length, 0);
  assert.deepEqual(await readdir(context.workspaceDir), []);
  await assert.rejects(composeWithDsh({ signal: AbortSignal.abort() }), { name: "AbortError" });
});

test("real DSH SDK + local stdio MCP, synthetic host only, single file on duplicate requests", {
  skip: process.env.TEST_DSH ? false : "set TEST_DSH to a trusted @deepseek-ai/dsh 0.3.0-rc.2 directory",
  timeout: 80_000,
}, async (t) => {
  const context = await workspace(t);
  const { run, calls, hooks } = host({ sdkRoot: process.env.TEST_DSH, useLocalMcp: true });
  t.after(() => hooks.gateway_stop());
  const a = run(event, context);
  const b = run(event, context);
  const busy = await run({ cleanedBody: event.cleanedBody + "第二场" }, context);
  assert.match(busy.reply.text, /没有提交/);
  const [one, two] = await Promise.all([a, b]);
  assert.match(one.reply.text, /周三 · 60 tokens/);
  assert.match(one.reply.text, /正文：请在活动开始前到场。/);
  assert.deepEqual(one, two);
  assert.deepEqual(await run(event, context), one);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].maxTokens, 500);
  assert.equal(calls[0].tools, undefined);
  assert.equal(calls[0].messages.length, 1);
  assert.equal(calls[0].messages[0].role, "user");
  assert.deepEqual(JSON.parse(calls[0].messages[0].content.split("\n")[1]), { title, start, weekday: "周三" });
  assert.equal(calls[0].messages[0].content.includes(context.workspaceDir), false);
  assert.deepEqual(await readdir(context.workspaceDir), [basename(one.reply.mediaUrl)]);
  assert.equal(await readFile(one.reply.mediaUrl, "utf8"), "读书会\n2027-09-08 15:00 · 周三\n\n请在活动开始前到场。\n");
});
