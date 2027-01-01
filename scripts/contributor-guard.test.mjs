import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkRange, matches } from "./contributor-guard.mjs";

test("rejects AI and synthetic automation identities while allowing humans and dependabot", () => {
  for (const email of [
    "codex@openai.com",
    "codex@users.noreply.github.com",
    "noreply@anthropic.com",
    "no-reply@openai.com",
    "CursorAgent@Cursor.com",
    "206951365+cursor[bot]@users.noreply.github.com",
    "dot@users.noreply.github.com",
    "pinkie-bot@users.noreply.github.com",
  ]) {
    assert.ok(matches("test", email), `expected reject for ${email}`);
  }
  for (const [name, email] of [
    ["Cle0726", "kk07266417@gmail.com"],
    ["Cle0726", "286580916+Cle0726@users.noreply.github.com"],
    ["dependabot[bot]", "49699333+dependabot[bot]@users.noreply.github.com"],
  ]) {
    assert.ok(!matches(name, email), `expected allow for ${name} <${email}>`);
  }
});

test("flags new AI authors, committers, co-authors, and generated footers", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cle-contributor-guard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clean = { ...process.env };
  for (const key of Object.keys(clean)) {
    if (/^GIT_/i.test(key)) {
      delete clean[key];
    }
  }
  const human = {
    GIT_AUTHOR_NAME: "Cle0726",
    GIT_AUTHOR_EMAIL: "kk07266417@gmail.com",
    GIT_COMMITTER_NAME: "Cle0726",
    GIT_COMMITTER_EMAIL: "kk07266417@gmail.com",
  };
  const git = (args, env = {}) =>
    execFileSync("git", args, { cwd: dir, env: { ...clean, ...human, ...env }, encoding: "utf8" }).trim();
  git(["init", "--quiet"]);
  const commit = (message, env = {}) => {
    git(["-c", "commit.gpgSign=false", "commit", "--no-verify", "--allow-empty", "--quiet", "-m", message], env);
    return git(["rev-parse", "HEAD"]);
  };

  const base = commit("base");
  const okTip = commit("docs: mention Claude Code adapter");
  assert.deepEqual(checkRange(base, okTip, dir), []);

  commit("bad author", { GIT_AUTHOR_NAME: "Codex", GIT_AUTHOR_EMAIL: "codex@users.noreply.github.com" });
  commit("bad committer", { GIT_COMMITTER_EMAIL: "noreply@anthropic.com" });
  const head = commit("summary\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n\nCo-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>");
  assert.deepEqual(
    checkRange(base, head, dir)
      .map((s) => s.split(" ")[1])
      .sort(),
    ["作者", "提交者", "共同作者", "生成署名"].sort(),
  );
});
