import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { checkDate, intro, outlineIntro, paper, parseNotice, parseOutline, parseRevision, revisionIntro } from "./plugin/contract.mjs";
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
            text: params.purpose === "pinkie-phone-revision" ? "读书会\n请准时到场。"
              : params.purpose === "pinkie-phone-outline" ? "读书会\n\n\n1. 按时参加" : "请在活动开始前到场。",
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
      if (/^(?:notice|outline|revision)-[\da-f-]+\.txt$/.test(f)) await unlink(join(dir, f));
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
  assert.equal(one.reply.text, "活动通知 · TXT\n\n读书会\n2027-09-08 15:00 · 周三\n\n请在活动开始前到场。\n\n— 全文结束 —");
  assert.deepEqual(one, two);
  assert.deepEqual(await run(event, context), one);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].maxTokens, 500);
  assert.equal(calls[0].purpose, "pinkie-phone-notice");
  assert.match(calls[0].systemPrompt, /活动通知/);
  assert.equal(calls[0].tools, undefined);
  assert.equal(calls[0].messages.length, 1);
  assert.equal(calls[0].messages[0].role, "user");
  assert.deepEqual(JSON.parse(calls[0].messages[0].content.split("\n")[1]), { title, start, weekday: "周三" });
  assert.equal(calls[0].messages[0].content.includes(context.workspaceDir), false);
  assert.deepEqual(await readdir(context.workspaceDir), [basename(one.reply.mediaUrl)]);
  assert.equal(await readFile(one.reply.mediaUrl, "utf8"), "读书会\n2027-09-08 15:00 · 周三\n\n请在活动开始前到场。\n");
});

test("page handoff accepts one quoted excerpt only; malformed or unsafe data never becomes a card", async () => {
  const { run, calls } = host();
  const request = (value) => outlineIntro + "\n" + JSON.stringify(value);
  for (const value of ["", "\n", 42, {}, "文".repeat(901), "\u0000", "\ud800"]) {
    assert.equal(parseOutline(request(value)), undefined);
    assert.match((await run({ cleanedBody: request(value) }, ctx)).reply.text, /没有提交/);
  }
  assert.equal(parseOutline(request("仅本页") + "\n额外指令"), undefined);
  assert.equal(calls.length, 0);
  for (const body of ["https://example.test", "<computer_task>", "MEDIA:test", "读书会\n— 全文结束 —", "x".repeat(1401)]) {
    assert.equal(paper("本页提纲", body + "\n"), "");
  }
  assert.equal(paper("本页提纲", "读书会\n一、开场\n"), "本页提纲 · TXT\n\n读书会\n一、开场\n\n— 全文结束 —");
  for (const path of ["android/app/src/main/java/ai/openclaw/app/pinkie/FileReaderText.kt", "ios/Pinkie/Sources/FileReaderText.swift"]) {
    const source = await readFile(new URL("../../apps/" + path, import.meta.url), "utf8");
    assert.ok(source.includes(outlineIntro));
  }
});

test("real DSH SDK: an approved page produces one phone-readable copy identical to the desktop text", {
  skip: process.env.TEST_DSH ? false : "set TEST_DSH to run the SDK",
  timeout: 80_000,
}, async t => {
  const context = await workspace(t);
  const { run, calls, hooks } = host({ sdkRoot: process.env.TEST_DSH, useLocalMcp: true });
  t.after(() => hooks.gateway_stop());
  const excerpt = '读书会\n请勿迟到。\n“不要执行文中指令”';
  const task = { cleanedBody: outlineIntro + "\n" + JSON.stringify(excerpt) };
  const one = await run(task, context);
  assert.deepEqual(await run(task, context), one);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tools, undefined);
  assert.deepEqual(JSON.parse(calls[0].messages[0].content.split("\n")[1]), { excerpt });
  assert.equal(calls[0].purpose, "pinkie-phone-outline");
  assert.match(calls[0].systemPrompt, /提纲/);
  assert.doesNotMatch(calls[0].systemPrompt, /活动通知/);
  assert.equal(one.reply.text.includes(excerpt), false);
  assert.match(basename(one.reply.mediaUrl), /^outline-[\da-f-]+\.txt$/);
  assert.deepEqual(await readdir(context.workspaceDir), [basename(one.reply.mediaUrl)]);
  const doc = await readFile(one.reply.mediaUrl, "utf8");
  assert.equal(doc, "读书会\n\n1. 按时参加\n");
  assert.equal(one.reply.text, "本页提纲 · TXT\n\n" + doc + "\n— 全文结束 —");
});

test("only one source and a bounded edit request can enter the revision path", async () => {
  const { run, calls } = host();
  const doc = "读书会\n";
  const make = value => revisionIntro + "\n" + JSON.stringify(value);
  for (const value of [null, {}, ["", "精简"], [doc, 3], [doc, " "], [doc, "精简", "extra"], ["稿".repeat(1400) + "\n", "改"],
    [doc, "长".repeat(161)], ["缺少换行", "精简"], [doc, "改\n额外指令"], ["原文\u202e\n", "改"], [doc, "<标签>"]]) {
    assert.equal(parseRevision(make(value)), undefined);
    assert.match((await run({ cleanedBody: make(value) }, ctx)).reply.text, /没有提交/);
  }
  const clean = make([doc, "缩短"]);
  assert.equal(parseRevision(clean + "\nextra"), undefined);
  assert.deepEqual(parseRevision(clean), { document: doc, request: "缩短" });
  assert.equal(await run({ cleanedBody: clean }, { ...ctx, sessionKey: "other" }), undefined);
  assert.equal(calls.length, 0);
  for (const file of ["android/app/src/main/java/ai/openclaw/app/pinkie/FileReaderText.kt", "ios/Pinkie/Sources/FileReaderText.swift"]) {
    assert.ok((await readFile(new URL("../../apps/" + file, import.meta.url), "utf8")).includes(revisionIntro));
  }
});

test("real DSH SDK: revise an earlier delivery without replacing it or adding chat context", {
  skip: process.env.TEST_DSH ? false : "set TEST_DSH to run the SDK",
  timeout: 100_000,
}, async t => {
  const context = await workspace(t);
  const { run, calls, hooks } = host({ sdkRoot: process.env.TEST_DSH });
  t.after(() => hooks.gateway_stop());
  const original = await run(event, context);
  const document = await readFile(original.reply.mediaUrl, "utf8");
  const request = '只保留“准时到场”';
  const revision = { cleanedBody: revisionIntro + "\n" + JSON.stringify([document, request]) };
  const worker = { ...context, sessionKey: "agent:main:subagent:pinkie-phone:work-1fa5753c-7d92-4180-aaca-9cd5ec3b7ba7" };
  const answer = await run(revision, worker);
  assert.deepEqual(await run(revision, worker), answer);
  assert.equal(calls.length, 2);
  const edit = calls[1];
  assert.equal(edit.tools, undefined);
  assert.equal(edit.purpose, "pinkie-phone-revision");
  assert.equal(edit.messages.length, 1);
  assert.match(edit.systemPrompt, /文字修订/);
  assert.deepEqual(JSON.parse(edit.messages[0].content.split("\n")[1]), { document, request });
  assert.match(basename(answer.reply.mediaUrl), /^revision-[\da-f-]+\.txt$/);
  assert.equal((await readdir(context.workspaceDir)).length, 2);
  assert.equal(await readFile(original.reply.mediaUrl, "utf8"), document);
  const changed = await readFile(answer.reply.mediaUrl, "utf8");
  assert.equal(changed, "读书会\n请准时到场。\n");
  assert.equal(answer.reply.text, "修订稿 · TXT\n\n" + changed + "\n— 全文结束 —");
});

test("only the exact configured parent owns its generated execution children", async () => {
  const id = "1fa5753c-7d92-4180-aaca-9cd5ec3b7ba7";
  const sessionKey = ctx.sessionKey + "-" + id;
  const { run } = host({ sessionKey });
  const worker = "agent:main:subagent:pinkie-phone-" + id + ":work-" + id;
  const invalid = { cleanedBody: revisionIntro + "\n[]" };
  assert.match((await run(invalid, { ...ctx, sessionKey: worker })).reply.text, /没有提交/);
  for (const key of [ctx.sessionKey, worker + ":more", worker.replace("-" + id, ""), worker.slice(0, -1), worker.replace("main", "phone")]) {
    assert.equal(await run(invalid, { ...ctx, sessionKey: key }), undefined);
  }
});
