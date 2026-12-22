// K6-15 skill-install runtime-controller tests.
import { describe, expect, it, vi } from "vitest";
import { createSkillInstallController } from "./skill-install-controller.ts";

const previewResult = {
  token: "t1",
  files: [
    { path: "demo/SKILL.md", isScript: false },
    { path: "demo/run.sh", isScript: true },
  ],
  skills: [{ name: "demo", description: "示例" }, { name: "second" }],
};

function harness(options: { disconnected?: boolean } = {}) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const snapshots: ReturnType<ReturnType<typeof createSkillInstallController>["getSnapshot"]>[] =
    [];
  const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    if (method === "pinkie.skills.installPreview") {
      return previewResult;
    }
    if (method === "pinkie.skills.installConfirm") {
      return { ok: true, installed: ["demo", "second"] };
    }
    return { ok: true };
  });
  const controller = createSkillInstallController({
    request,
    disconnected: () => options.disconnected === true,
    onChange: (snapshot) => snapshots.push(snapshot),
  });
  return { controller, calls, snapshots, request };
}

describe("createSkillInstallController", () => {
  it("previews a repo with script highlighting and default-checked skills", async () => {
    const h = harness();
    h.controller.setUrl(" https://github.com/owner/repo ");
    await h.controller.preview();
    expect(h.calls).toEqual([
      {
        method: "pinkie.skills.installPreview",
        params: { url: "https://github.com/owner/repo" },
      },
    ]);
    const snapshot = h.controller.getSnapshot();
    expect(snapshot.token).toBe("t1");
    expect(snapshot.files).toEqual(previewResult.files);
    expect(snapshot.skills).toHaveLength(2);
    expect(snapshot.checked).toEqual({ demo: true, second: true });
    expect(snapshot.canConfirm).toBe(true);
    expect(snapshot.canCancel).toBe(true);
    expect(snapshot.busy).toBe(false);
  });

  it("reports no skills or MCP services as an error and hides the install button", async () => {
    const h = harness();
    h.request.mockResolvedValueOnce({ token: "t2", files: [], skills: [] });
    await h.controller.preview();
    expect(h.controller.getSnapshot().status).toEqual({
      text: "这个仓库里没有找到技能或 MCP 服务。",
      state: "error",
    });
    expect(h.controller.getSnapshot().canConfirm).toBe(false);
  });

  it("confirms only checked skills and reports the installed names", async () => {
    const h = harness();
    await h.controller.preview();
    h.controller.setChecked("second", false);
    await h.controller.confirm();
    expect(h.calls[1]).toEqual({
      method: "pinkie.skills.installConfirm",
      params: { token: "t1", skills: ["demo"] },
    });
    expect(h.controller.getSnapshot().status).toEqual({
      text: "已安装：demo、second",
      state: "ok",
    });
    expect(h.controller.getSnapshot().token).toBe("");
    expect(h.controller.getSnapshot().canConfirm).toBe(false);
  });

  it("refuses install without a selection or token", async () => {
    const h = harness();
    await h.controller.confirm();
    expect(h.calls).toEqual([]);
    expect(h.controller.getSnapshot().status.text).toBe("");

    await h.controller.preview();
    h.controller.setChecked("demo", false);
    h.controller.setChecked("second", false);
    await h.controller.confirm();
    expect(h.controller.getSnapshot().status.text).toBe("请选择要安装的技能。");
    expect(h.calls).toHaveLength(1);
  });

  it("cancel clears the token and calls installCancel best-effort", async () => {
    const h = harness();
    await h.controller.preview();
    await h.controller.cancel();
    expect(h.calls[1]).toEqual({
      method: "pinkie.skills.installCancel",
      params: { token: "t1" },
    });
    expect(h.controller.getSnapshot().token).toBe("");
    expect(h.controller.getSnapshot().canCancel).toBe(false);
    expect(h.controller.getSnapshot().status.text).toBe("");
  });

  it.each(["resolve", "reject"])(
    "retires only its replaced preview without waiting for cleanup to %s",
    async (outcome) => {
      const retired: string[] = [];
      let finishCleanup!: () => void;
      const request = async (method: string, params: Record<string, unknown>) => {
        if (method === "pinkie.skills.installPreview") {
          return { ...previewResult, token: params.url };
        }
        expect(method).toBe("pinkie.skills.installCancel");
        retired.push(String(params.token));
        if (params.token === "A") {
          return new Promise<void>((resolve, reject) => {
            finishCleanup = outcome === "resolve" ? resolve : () => reject(new Error("expired"));
          });
        }
      };
      const page = createSkillInstallController({ request });
      const other = createSkillInstallController({ request });
      other.setUrl("other");
      await other.preview();
      page.setUrl("A");
      await page.preview();
      page.setUrl("B");
      expect(retired).toEqual(["A"]);
      await page.preview();
      expect(retired).toEqual(["A"]);
      expect(page.getSnapshot()).toMatchObject({ token: "B", busy: false, canCancel: true });
      finishCleanup();
      await Promise.resolve();
      expect(page.getSnapshot()).toMatchObject({ token: "B", status: { state: "idle" } });
      await page.cancel();
      expect(retired).toEqual(["A", "B"]);
      expect(other.getSnapshot().token).toBe("other");
    },
  );

  it("keeps slow preview requests single-flight across a URL edit", async () => {
    let release!: () => void;
    const h = harness();
    const late = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.request.mockImplementationOnce(async () => {
      await late;
      return { ...previewResult, token: "A" };
    });
    h.controller.setUrl("A");
    const first = h.controller.preview();
    h.controller.setUrl("B");
    await h.controller.preview();
    expect(h.request).toHaveBeenCalledTimes(1);
    release();
    await first;
    h.request.mockResolvedValueOnce({ ...previewResult, token: "B" });
    await h.controller.preview();
    expect(h.controller.getSnapshot().token).toBe("B");
    expect(h.request).toHaveBeenCalledWith("pinkie.skills.installCancel", { token: "A" });
  });

  it("does not retire the current token if a replacement still refers to it", async () => {
    const h = harness();
    await h.controller.preview();
    await h.controller.preview();
    expect(h.calls.map((call) => call.method)).toEqual([
      "pinkie.skills.installPreview",
      "pinkie.skills.installPreview",
    ]);
    expect(h.controller.getSnapshot().token).toBe("t1");
  });

  it("cancel without a token makes no gateway call", async () => {
    const h = harness();
    await h.controller.cancel();
    expect(h.calls).toEqual([]);
  });

  it("surfaces gateway errors as Chinese status messages", async () => {
    const h = harness();
    h.request.mockRejectedValueOnce(new Error("仓库太大"));
    await h.controller.preview();
    expect(h.controller.getSnapshot().status).toEqual({ text: "仓库太大", state: "error" });
    expect(h.controller.getSnapshot().busy).toBe(false);
  });

  it("does not call the gateway while disconnected", async () => {
    const h = harness({ disconnected: true });
    await h.controller.preview();
    expect(h.calls).toEqual([]);
    expect(h.controller.getSnapshot().status.text).toBe("还没连上碧琪，稍等一下再试。");
  });

  it("ignores double-clicks while busy and disposes cleanly", async () => {
    const h = harness();
    const first = h.controller.preview();
    const second = h.controller.preview();
    await Promise.all([first, second]);
    expect(h.calls).toHaveLength(1);
    h.controller.dispose();
    const afterDispose = h.snapshots.length;
    h.controller.setUrl("x");
    expect(h.snapshots).toHaveLength(afterDispose);
  });
});

describe("K7-bound preview lifecycle and selections", () => {
  it("retires a painted preview on URL edit, but not whitespace-only edits", async () => {
    const h = harness();
    h.controller.setUrl("old");
    await h.controller.preview();
    h.controller.setUrl(" old ");
    expect(h.controller.getSnapshot().token).toBe("t1");
    expect(h.request).toHaveBeenCalledTimes(1);
    h.controller.setUrl("new");
    expect(h.controller.getSnapshot()).toMatchObject({ token: "", files: [], skills: [] });
    await h.controller.confirm();
    expect(h.request).toHaveBeenLastCalledWith("pinkie.skills.installCancel", { token: "t1" });
  });

  it("cancels delayed tokens from an edited URL or disposed card", async () => {
    for (const dispose of [false, true]) {
      const h = harness();
      const late = Promise.withResolvers<typeof previewResult>();
      h.request.mockImplementationOnce(() => late.promise);
      h.controller.setUrl("old");
      const p = h.controller.preview();
      if (dispose) {
        h.controller.dispose();
      } else {
        h.controller.setUrl("new");
      }
      late.resolve(previewResult);
      await p;
      expect(h.controller.getSnapshot().token).toBe("");
      expect(h.request).toHaveBeenLastCalledWith("pinkie.skills.installCancel", { token: "t1" });
    }
  });

  it("submits only the selected directory for duplicate names", async () => {
    const h = harness();
    const skills = [
      { name: "demo", dir: "." },
      { name: "demo", dir: "second" },
    ];
    h.request.mockResolvedValueOnce({ ...previewResult, skills });
    await h.controller.preview();
    h.controller.setChecked('["demo","second"]', false);
    await h.controller.confirm();
    expect(h.request).toHaveBeenLastCalledWith("pinkie.skills.installConfirm", {
      token: "t1",
      skills: [{ name: "demo", dir: "." }],
    });
  });

  it("does not select MCP implicitly and supports pure MCP with a real receipt", async () => {
    const h = harness();
    h.request.mockResolvedValueOnce({
      ...previewResult,
      skills: [],
      mcp: [{ name: "one" }, { name: "two" }],
      mcpWarnings: ["无效配置已跳过"],
    });
    await h.controller.preview();
    expect(h.controller.getSnapshot()).toMatchObject({
      canConfirm: true,
      mcpWarnings: ["无效配置已跳过"],
    });
    await h.controller.confirm();
    expect(h.request).toHaveBeenCalledTimes(1);
    h.controller.setChecked("mcp:two", true);
    h.request.mockResolvedValueOnce({ ok: true, installed: [], mcpInstalled: ["two"] });
    await h.controller.confirm();
    expect(h.request).toHaveBeenLastCalledWith("pinkie.skills.installConfirm", {
      token: "t1",
      skills: [],
      mcp: ["two"],
    });
    expect(h.controller.getSnapshot().status).toMatchObject({
      state: "ok",
      text: "已安装 MCP：two",
    });
  });
});
