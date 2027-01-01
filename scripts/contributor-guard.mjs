// Reject AI and synthetic automation identities in newly added commits.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const knownEmail =
  /^(?:codex@openai\.com|codex@localhost|no-?reply@openai\.com|cursoragent@cursor\.com|noreply@anthropic\.com|copilot@github\.com|automation@super-pinkie\.invalid|mac-coord@local|lian@(?:localhost|local\.invalid)|lian-private(?:-verification)?@example\.invalid|(?:\d+\+)?(?:codex|cursoragent|cursor|claude|claude-code|copilot|copilot-swe-agent|chatgpt-codex-connector|devin-ai-integration|gemini-code-assist|github-copilot|dot|dot-qa|lian|li-an|mac-coord|win-coord|pinkie-bot|pinkie-android|noreply)(?:\[bot\])?@users\.noreply\.github\.com)$/i;

const machine =
  /^(?:codex(?: cloud(?: linux)?)?|cursor agent|cursor\[bot\]|claude(?: (?:code|opus|sonnet|haiku)(?: [\d.]+)?)?|grok-linux-k8c3|github copilot|copilot coding agent|openai codex|chatgpt-codex-connector\[bot\]|automated changes|mac-coord|win-coord|pinkie-bot|pinkie android|c\.le\. dot)$/i;

const generatedFooter = /(?:generated with \[?claude code\]?|🤖\s*generated with)/i;

export function matches(name, email) {
  return knownEmail.test(email.trim()) || machine.test(name.trim());
}

export function checkRange(base, head, cwd = process.cwd()) {
  if (![base, head].every((s) => /^[0-9a-f]{40}$/i.test(s))) {
    throw new Error("请提供完整的基线和目标提交编号");
  }
  const git = (args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  const range = /^0{40}$/.test(base) ? `${head}^..${head}` : `${base}..${head}`;
  const records = git([
    "log",
    "-z",
    "--no-show-signature",
    "--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B",
    range,
  ]).split("\0");
  const problems = [];
  for (let i = 0; i < records.length - 1; i += 6) {
    const [sha, name, email, committer, sender, body] = records.slice(i, i + 6);
    const report = (kind) => problems.push(`${sha.slice(0, 12)} ${kind}`);
    if (matches(name, email)) {
      report("作者");
    }
    if (matches(committer, sender)) {
      report("提交者");
    }
    for (const m of body.matchAll(
      /^[ \t]*co-authored-by:[ \t]*([^\r\n<>]*)<([^<>\r\n]+)>[ \t]*\r?$/gim,
    )) {
      if (matches(m[1], m[2])) {
        report("共同作者");
        break;
      }
    }
    if (generatedFooter.test(body)) {
      report("生成署名");
    }
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = checkRange(process.argv[2], process.argv[3]);
  if (problems.length) {
    console.error(
      "发现 AI 或自动化账号署名。请核对真实提交身份并去掉 AI Co-Authored-By / 生成署名后重推。",
    );
    console.error(problems.slice(0, 25).join("\n"));
    process.exitCode = 1;
  }
}
