import { describe, expect, it } from "vitest";
import {
  baseName,
  done,
  gitSub,
  ing,
  isImagePath,
  ofCommand,
  refine,
  runKind,
} from "./tool-kind.ts";

describe("K6-19 tool-kind pure engine (verbatim port)", () => {
  it("classifies commands across macOS/Linux and Windows", () => {
    expect(ofCommand("rm -rf /tmp/x")).toBe("delete");
    expect(ofCommand("sudo rm /tmp/x")).toBe("delete");
    expect(ofCommand("DEL C:\\temp\\x")).toBe("delete");
    expect(ofCommand("Remove-Item -Force x")).toBe("delete");
    expect(ofCommand("mv a b")).toBe("move");
    expect(ofCommand("ren old.txt new.txt")).toBe("move");
    expect(ofCommand("git commit -m hi")).toBe("git");
    expect(ofCommand("git status")).toBe("");
    expect(ofCommand("npm install")).toBe("install");
    expect(ofCommand("pnpm build")).toBe("build");
    expect(ofCommand("npm run build:prod")).toBe("build");
    expect(ofCommand("go build ./...")).toBe("build");
    expect(ofCommand("cargo install foo")).toBe("install");
    expect(ofCommand("make -j4")).toBe("build");
    expect(ofCommand("dotnet build")).toBe("build");
    expect(ofCommand("curl -o out.zip https://x")).toBe("download");
    expect(ofCommand("wget https://x")).toBe("download");
    expect(ofCommand("Invoke-WebRequest -OutFile x https://y")).toBe("download");
    expect(ofCommand("cd /tmp && rm x")).toBe("delete");
    expect(ofCommand("FOO=1 npm install")).toBe("install");
    expect(ofCommand("")).toBe("");
  });

  it("resolves git subcommands", () => {
    expect(gitSub("git commit -m hi")).toBe("commit");
    expect(gitSub("git push origin main")).toBe("push");
    expect(gitSub("git fetch --all")).toBe("fetch");
    expect(gitSub("git status")).toBe("");
    expect(gitSub("npm install")).toBe("");
  });

  it("refines a base kind with trace evidence", () => {
    expect(refine("exec", "shell", { command: "rm x" })).toBe("delete");
    expect(refine("exec", "shell", { command: "npm install" })).toBe("install");
    expect(refine("write", "write", { path: "a.txt" }, { created: true })).toBe("create");
    expect(refine("read", "read", { file_path: "a.png" })).toBe("view");
    expect(refine("read", "read", { path: "a.txt" }, { images: ["x"] })).toBe("view");
    expect(refine("browse", "browser", { action: "screenshot" })).toBe("shot");
    expect(refine("exec", "pinkie_session_start", {})).toBe("dispatch");
    expect(refine("exec", "metre_memory", {})).toBe("memory");
    expect(refine("unknown", "something_else", {})).toBe("unknown");
  });

  it("produces the right in-progress words, including git subcommands", () => {
    expect(ing("create")).toBe("正在创建");
    expect(ing("view")).toBe("正在看图片");
    expect(ing("git", { command: "git push" })).toBe("正在推送");
    expect(ing("git", { command: "git pull" })).toBe("正在拉取");
    expect(ing("git", {})).toBe("正在提交");
    expect(ing("unknown")).toBe("");
  });

  it("produces the right done sentences with basenames", () => {
    expect(done("create", "/tmp/a.txt")).toBe("创建了 a.txt");
    expect(done("write", "a.txt")).toBe("写入了 a.txt");
    expect(done("delete", "rm -rf /tmp/a.txt")).toBe("删除了 a.txt");
    expect(done("git", "git commit -m hi")).toBe("已提交");
    expect(done("git", "git push origin main")).toBe("已推送");
    expect(done("install", "npm install")).toBe("安装了 npm install");
    expect(done("shot", "")).toBe("截了一张图");
    expect(done("unknown", "x")).toBe("");
  });

  it("resolves Metre run kind", () => {
    expect(runKind({ metre: true, woken: true })).toBe("review");
    expect(runKind({ metre: true, ended: true, childrenRunning: 2 })).toBe("wait");
    expect(runKind({ metre: true, ended: true, childrenRunning: 0 })).toBe("");
    expect(runKind({ woken: true })).toBe("");
  });

  it("keeps small path helpers", () => {
    expect(baseName("C:\\a\\b.txt")).toBe("b.txt");
    expect(baseName("/a/b/")).toBe("b");
    expect(baseName("")).toBe("");
    expect(isImagePath("a.PNG")).toBe(true);
    expect(isImagePath("a.txt")).toBe(false);
    expect(isImagePath(42)).toBe(false);
  });
});
