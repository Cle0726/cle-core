import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile, mkdtemp, mkdir, rm, symlink, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { registerDsh } from "./src/service.mjs";
import { intro, outlineIntro, paper, revisionIntro } from "./src/contract.mjs";
import { decodeJob } from "./src/document.mjs";

const device = "paired-test";
function job(message = "写一封活动邀请函", kind = "draft") {
  const runId = randomUUID();
  return { runId, message, kind, sessionKey: "agent:main:subagent:pinkie-phone-" + randomUUID() + ":work-" + runId };
}
function fixture({ execute, data = new Map(), dir = "", complete } = {}) {
  const methods = {}, scopes = {}, hooks = {};
  const store = {
    register(k, v) { data.set(k, structuredClone(v)); },
    registerIfAbsent(k, v) { if (data.has(k)) return false; this.register(k, v); return true; },
    lookup: k => structuredClone(data.get(k)),
  };
  registerDsh({
    registerGatewayMethod(name, cb, {scope}) { methods[name] = cb; scopes[name] = scope; },
    on(name, fn) { hooks[name] = fn; },
    runtime: { state: { openSyncKeyedStore: () => store, resolveStateDir: () => dir }, llm: { complete } },
  }, execute);
  const rpc = async (name, params, owner = device) => {
    const client = { connect: { role: "operator", device: { id: owner } } };
    let result;
    await methods["pinkie.dsh." + name]({client, params, respond(ok, body, error) { result = ok ? body : error; }});
    return result;
  };
  const wait = async ({runId}) => {
    for (let i = 0; i < 65; i++) {
      const result = await rpc("status", {runId});
      if (result.status !== "running") return result;
    }
    assert.fail("job did not settle");
  };
  return { rpc, wait, data, hooks, scopes };
}
test("typed documents and free drafts are distinct; blank, malformed or injected fields are not jobs", () => {
  assert.equal(decodeJob("document", outlineIntro + '\n"标题"').type, "outline");
  assert.equal(decodeJob("document", revisionIntro + '\n["原稿\\n","缩短"]').type, "revision");
  assert.equal(decodeJob("document", intro + "\n开始时间：2027-09-08 15:00\n活动名称：读书会").type, "notice");
  assert.equal(decodeJob("draft", "写一份公告").type, "draft");
  for (const [kind, text] of [["draft"," "],["shell","ls"],["draft","x".repeat(1801)],["document","写公告"]]) {
    assert.equal(decodeJob(kind, text), undefined);
  }
});
test("phone receipts keep numeric punctuation verbatim, never turn paths or links into papers", () => {
  const text = "1. 完成率 95%，平均分 92.5。\n2. 预算 1,200.50 元，已用 63.5％。\n";
  for (const kind of ["文稿", "活动通知", "本页提纲", "修订稿"]) {
    assert.equal(paper(kind, text), kind + " · TXT\n\n" + text + "\n— 全文结束 —");
  }
  for (const bad of ["x.example", "https://example.org/", "127.0.0.1", "MEDIA: local",
    "../1.2", "稿件.txt", "<task>", "1.2.exe", "— 全文结束 —", "x\u202e", "%2F"]) {
    assert.equal(paper("文稿", text + bad + "\n"), "", bad);
  }
  assert.equal(paper("文稿", "95%"), "");
  assert.equal(paper("文稿", "1.5%".repeat(350) + "\n"), "");
});
test("one durable reservation, owner-only receipt, no prompt persistence or replay, ack scrubs body", async () => {
  let calls = 0;
  const gate = Promise.withResolvers();
  const { rpc, data, wait, scopes } = fixture({ execute: async ({ stage }) => {
    calls++;
    stage("writing");
    await gate.promise;
    return { text: "测试回执" };
  } });
  const send = job(), ref = {runId: send.runId};
  assert.deepEqual(Object.values(scopes), ["operator.write","operator.read","operator.write","operator.write"]);
  for (const p of [{...send, sessionKey:"agent:main:pinkie-phone"}, {...send, path:"../x"}, {...send, sessionKey:job().sessionKey}]) {
    assert.equal((await rpc("submit", p)).code,"INVALID_REQUEST");
  }
  assert.equal((await rpc("submit", send, "")).code,"INVALID_REQUEST");
  assert.equal((await rpc("submit", send)).status,"running");
  assert.equal((await rpc("submit", send)).stage,"writing");
  assert.equal((await rpc("submit", {...send, message:"不同内容"})).code,"INVALID_REQUEST");
  assert.equal((await rpc("submit", job())).code,"INVALID_REQUEST");
  assert.equal((await rpc("ack", ref)).status,"running");
  assert.equal(JSON.stringify([...data]).includes(send.message),false);
  for (const name of ["status","cancel","ack"]) assert.equal((await rpc(name,ref,"other")).status,"unknown");
  gate.resolve();
  assert.equal((await wait(ref)).text,"测试回执");
  const reopened = fixture({ data });
  assert.equal((await reopened.rpc("submit",send)).status,"done");
  assert.equal((await reopened.rpc("ack",ref)).status,"acknowledged");
  assert.equal(JSON.stringify([...data]).includes("测试回执"),false);
  assert.equal((await reopened.rpc("submit",send)).status,"acknowledged");
  assert.equal(calls,1);
});
test("cancel and shutdown release only their workers, reboot does not rerun interrupted jobs", async () => {
  const {rpc, wait, data, hooks} = fixture({execute: ({signal}) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(new Error("stop")), {once:true});
  })});
  const send = job(), ref = {runId:send.runId};
  await rpc("submit",send);
  assert.equal((await fixture({data}).rpc("submit",send)).status,"interrupted");
  await rpc("cancel",ref);
  assert.equal((await wait(ref)).status,"stopped");
  const next = job();
  await rpc("submit",next);
  await hooks.gateway_stop();
  assert.equal((await wait(next)).status,"stopped");
  assert.equal((await rpc("submit",job())).code,"INVALID_REQUEST");
});
test("SDK missing is a terminal failure, never a plain chat or a second model call", async () => {
  const dir = await mkdtemp(join(tmpdir(),"dsh-missing-"));
  try {
    const {rpc,wait} = fixture({dir,complete:()=>assert.fail("unexpected call")});
    const send=job();
    await rpc("submit",send);
    const row=await wait(send);
    assert.equal(row.status,"failed");
    assert.equal(row.text,undefined);
    assert.equal((await rpc("submit",send)).status,"failed");
  } finally { await rm(dir,{recursive:true,force:true}); }
});
test("production RPC to real SDK: four new jobs, four text artifacts, original survives edit", {
  skip: !process.env.TEST_DSH, timeout: 240000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(),"dsh-runtime-"));
  const root = join(dir,"pinkie-dsh");
  await mkdir(root);
  const runtime = join(root,"runtime");
  await symlink(resolve(process.env.TEST_DSH,"../../.."),runtime,process.platform==="win32"?"junction":"dir");
  try {
    const seen=[];
    const {rpc,wait,hooks}=fixture({dir,complete: async request => {
      seen.push(request);
      return {text:"测试文章\n一、读书交流 95%，预算 1,200.50 元",usage:{totalTokens:50}};
    }});
    const requests = [job(),job(outlineIntro+'\n"童话故事"',"document"),
      job(revisionIntro+'\n["测试文章\\n一、读书交流\\n","精简"]',"document"),
      job(intro+"\n开始时间：2027-09-08 15:00\n活动名称：读书会","document")];
    for (const send of requests) {
      const response=await rpc("submit",send);
      assert.equal(response.engine,"dsh");
      const row=await wait(send);
      assert.equal(row.status,"done");
      assert.equal(row.tokens,50);
      assert.match(row.text,/— 全文结束 —$/);
      assert.equal(row.runId,send.runId);
      await rpc("ack",{runId:send.runId});
    }
    await hooks.gateway_stop();
    assert.equal(seen.length,4);
    assert.equal(seen.every(x=>x.messages.length===1&&!x.tools),true);
    assert.equal(seen[2].messages[0].content.includes("童话故事"),false);
    const names=await readdir(join(root,"documents"));
    assert.equal(names.length,4);
    const original=names.find(x=>x.startsWith("outline-"));
    assert.equal(await readFile(join(root,"documents",original),"utf8"),"测试文章\n一、读书交流 95%，预算 1,200.50 元\n");
  } finally {
    await unlink(runtime);
    await rm(dir,{recursive:true,force:true});
  }
});
