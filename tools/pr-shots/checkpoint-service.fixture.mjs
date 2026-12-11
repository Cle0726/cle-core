// Integration fixture for the PR screenshot CI job only. The browser still uses
// its test socket; only these isolated checkpoint calls reach the real service.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const LIST = "pinkie.checkpoint.list";
const PREVIEW = "pinkie.checkpoint.preview";
const RESTORE = "pinkie.checkpoint.restore";

function canonicalChild(parent, ...parts) {
  const name = path.join(parent, ...parts);
  const actual = realpathSync(name);
  assert.equal(actual, name, "unexpected symlink in CI fixture dependency path");
  assert.ok(actual.startsWith(parent + path.sep), "CI dependency outside runner directory");
  return actual;
}

export async function withCheckpointService(historyMessages, run) {
  // A missing dependency in the official Pinkie job must fail, never fall back.
  if (process.env.GITHUB_ACTIONS !== "true" || (process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
    console.log("checkpoint service fixture: not Pinkie CI; restore response is simulated");
    return run(null);
  }
  const supplied = process.env.RUNNER_TEMP;
  assert.ok(supplied && path.isAbsolute(supplied), "RUNNER_TEMP required");
  const tmp = realpathSync(supplied);
  const tree = canonicalChild(tmp, "super-pinkie");
  const sdkRoot = canonicalChild(tmp, "cle-prefix", "node_modules", "openclaw");
  assert.equal(realpathSync(process.env.PINKIE_CONTROL_UI), canonicalChild(sdkRoot, "dist", "control-ui"));
  const serviceFile = canonicalChild(tree, "services", "mode-architecture", "turn-checkpoints.mjs");
  const { registerTurnCheckpoints } = await import(pathToFileURL(serviceFile).href);
  const loadSdk = async (id) => import(pathToFileURL(canonicalChild(sdkRoot, "dist", "plugin-sdk", id + ".js")).href);
  const { SessionManager, CURRENT_SESSION_VERSION } = await loadSdk("agent-sessions");
  assert.ok(Number.isInteger(CURRENT_SESSION_VERSION));
  const { acquireSessionWriteLock } = await loadSdk("agent-harness-runtime");
  assert.equal(typeof SessionManager?.open, "function");
  assert.equal(typeof acquireSessionWriteLock, "function");
  const pinkieHead = execFileSync("git", ["-C", tree, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert.match(pinkieHead, /^[0-9a-f]{40}$/);
  const root = mkdtempSync(path.join(tmp, "k6-checkpoint-fixture-"));
  const identity = lstatSync(root);
  try {
    const key = "agent:main:k6-checkpoint-ci";
    const sessionId = "control-ui-e2e-session"; // matches the mock startup fixture
    const project = path.join(root, "work");
    const transcript = path.join(root, "fixture.jsonl");
    mkdirSync(project, { mode: 0o700 });
    assert.deepEqual(historyMessages.map((m) => m.__openclaw.id), ["u1", "a1", "u2", "b1"]);
    const header = { type: "session", version: CURRENT_SESSION_VERSION, id: sessionId, timestamp: new Date().toISOString(), cwd: project };
    writeFileSync(transcript, JSON.stringify(header) + "\n", { flag: "wx", mode: 0o600 });
    const rows = () => readFileSync(transcript, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
    const access = { entry: async (k) => { assert.equal(k, key); return { key, sessionId, transcript }; } };
    const sdk = async (id) => {
      if (id === "agent-sessions") return { SessionManager: { open(file) {
        assert.equal(file, transcript);
        return SessionManager.open(file, root, project);
      } } };
      assert.equal(id, "agent-harness-runtime");
      return { acquireSessionWriteLock(opts) {
        assert.equal(opts.sessionFile, transcript);
        return acquireSessionWriteLock(opts);
      } };
    };
    const methods = new Map();
    const cp = registerTurnCheckpoints({ registerGatewayMethod(name, fn, opts) {
      assert.ok([LIST, PREVIEW, RESTORE].includes(name));
      assert.equal(opts.scope, "operator.admin");
      methods.set(name, fn);
    } }, { access, sdk, stateRoot: path.join(root, "state"), projectRoot: () => project, workspaceFor: () => project });
    async function invoke(name, params) {
      assert.equal(params.sessionKey, key);
      const fn = methods.get(name);
      assert.ok(fn);
      let seen = 0, result;
      await fn({ params, context: {}, respond(ok, payload, error) {
        seen++;
        assert.equal(ok, true, error?.message || "checkpoint handler rejected request");
        assert.equal(payload?.ok, true, payload?.error || "checkpoint operation failed");
        result = payload;
      } });
      assert.equal(seen, 1);
      return result;
    }
    let parentId = null;
    const append = ({ role, content, timestamp, __openclaw: { id } }) => {
      const entry = { type: "message", id, parentId, timestamp: new Date(timestamp).toISOString(),
        message: { role, content: role === "assistant" ? [{ type: "text", text: content }] : content, timestamp } };
      appendFileSync(transcript, JSON.stringify(entry) + "\n");
      parentId = id;
    };
    const paths = [path.join(project, "first.txt"), path.join(project, "second.txt")];
    const original = Buffer.from([0, 7, 13, 10, 0xfe, 0xff]);
    for (let i = 0; i < 2; i++) {
      writeFileSync(paths[i], original, { flag: "wx" });
      append(historyMessages[2*i]);
      const runId = "fixture-" + i;
      const ctx = { runId, sessionKey: key, sessionId };
      const event = { toolName: "write", params: { path: paths[i] }, toolCallId: "write-" + i, runId };
      cp.beforeTool(event, ctx);
      writeFileSync(paths[i], "edited " + i);
      await cp.afterTool(event, ctx);
      append(historyMessages[2*i+1]);
      await cp.agentEnd({ runId }, ctx);
    }
    // Create one genuine conflict, requiring an explicit choice in the UI.
    writeFileSync(paths[1], "subsequent edit");
    const list = await invoke(LIST, { sessionKey: key });
    const params = { sessionKey: key, assistantEntryId: "b1" };
    const preview = await invoke(PREVIEW, params);
    assert.deepEqual(list.turns.map((t) => t.assistantEntryIds), [["a1"], ["b1"]]);
    assert.deepEqual(preview.conflicts.map((f) => f.path), [paths[1]]);
    assert.equal(preview.text, historyMessages[2].content);
    let calls = 0;
    await run({ key, conflictPath: paths[1], list, preview, async restore(request) {
      assert.equal(++calls, 1, "only one click may restore");
      assert.deepEqual(request, { ...params, overwrite: [paths[1]] });
      assert.equal(readFileSync(paths[1], "utf8"), "subsequent edit");
      const reply = await invoke(RESTORE, request);
      assert.equal(reply.turn, 2);
      assert.equal(reply.restored, 1);
      assert.equal(reply.text, preview.text);
      assert.deepEqual(readFileSync(paths[1]), original);
      assert.equal(readFileSync(paths[0], "utf8"), "edited 0");
      const [afterHeader, ...after] = rows();
      assert.equal(afterHeader.id, sessionId);
      assert.deepEqual(after.map((e) => e.id), ["u1", "a1"]);
      assert.deepEqual((await invoke(LIST, { sessionKey: key })).turns.map((t) => t.turn), [1]);
      const remaining = after.map(({ id, message }) => ({ ...message, __openclaw: { id } }));
      console.log("checkpoint isolated real handler ACK; bytes and transcript verified; Pinkie " + pinkieHead);
      return { reply, remaining };
    } });
    assert.equal(calls, 1);
  } finally {
    assert.equal(path.dirname(root), tmp);
    assert.match(path.basename(root), /^k6-checkpoint-fixture-[a-zA-Z0-9]+$/);
    assert.equal(realpathSync(root), root);
    const now = lstatSync(root);
    assert.ok(now.isDirectory() && now.dev === identity.dev && now.ino === identity.ino);
    rmSync(root, { recursive: true });
  }
}
