// K6: view model for the native update dialog (laolao-update-dialog.js `paint()`).
import { describe, expect, it } from "vitest";
import {
  UPDATE_MANUAL_URL,
  UPDATE_NOTES_LESS,
  UPDATE_NOTES_MORE,
  updateDialogView,
  type UpdateDialogState,
} from "./update-dialog-view.ts";

function state(patch: Partial<UpdateDialogState> = {}): UpdateDialogState {
  return {
    stage: "check",
    info: null,
    progress: null,
    busy: false,
    route: "official",
    notesOpen: false,
    errorAt: 0,
    errorMessage: "",
    ...patch,
  };
}

const marks = (view: ReturnType<typeof updateDialogView>) =>
  view.steps.map((s) => (s.failed ? "x" : s.current ? ">" : s.done ? "+" : ".")).join("");

describe("updateDialogView", () => {
  it("check: indeterminate bar, route-specific intro, primary is 稍后再说", () => {
    const official = updateDialogView(state({ busy: true }));
    expect(official.title).toBe("正在看看有没有新版本");
    expect(official.intro).toBe("稍等一下，碧琪正在连接更新服务。");
    expect(official.trackIndeterminate).toBe(true);
    expect(official.routeHidden).toBe(true);
    expect(official.primaryLabel).toBe("稍后再说");
    expect(official.laterHidden).toBe(true);
    expect(official.sticker).toBe("/laolao-pinkie-status-thinking.png");
    expect(marks(official)).toBe(">....");
    expect(updateDialogView(state({ route: "mirror" })).intro).toBe(
      "正在通过国内线路连接更新服务。",
    );
  });

  it.each(["check", "error"] as const)(
    "%s: omits previous release text until this check confirms an update",
    (stage) => {
      const info = {
        version: "2.5.48",
        summary: "上次安装的说明",
        details: ["一", "二", "三"],
        manualUrl: "https://mirror.example/pinkie.exe",
      };
      const view = updateDialogView(
        state({
          stage,
          info,
          route: "mirror",
          busy: stage === "check",
          errorAt: 0,
          notesOpen: true,
        }),
      );
      expect(view.version).toBe("");
      expect(view.notesHidden).toBe(true);
      expect(view.summary).toBe("");
      expect(view.details).toEqual([]);
      expect(view.manualHref).toBe(info.manualUrl);
      expect(view.manualHidden).toBe(stage !== "error");
      expect(info.version).toBe("2.5.48");
    },
  );

  it.each([1, 3])("keeps confirmed release text after a failure at step %i", (errorAt) => {
    const info = { version: "3.0.0", notes: "本次更新\n修复了问题" };
    const view = updateDialogView(state({ stage: "error", errorAt, info }));
    expect(view.version).toBe("新版本 3.0.0");
    expect(view.notesHidden).toBe(false);
    expect(view.summary).toBe("本次更新");
    expect(view.details).toEqual(["修复了问题"]);
    expect(view.primaryLabel).toBe("重新试试");
  });

  it("available: version eyebrow, route picker, unchanged-checkout wording", () => {
    const view = updateDialogView(state({ stage: "available", info: { version: "3.0.0" } }));
    expect(view.version).toBe("新版本 3.0.0");
    expect(view.routeHidden).toBe(false);
    expect(view.primaryLabel).toBe("开始下载");
    expect(view.laterHidden).toBe(false);
    expect(view.sticker).toBe("/laolao-pinkie-status-done.png");
    const unchanged = updateDialogView(
      state({ stage: "available", info: { unchangedCheckout: true } }),
    );
    expect(unchanged.title).toBe("源码没有新提交");
    expect(unchanged.intro).toBe("当前应用的构建版本无法确认。你仍然可以重新准备并安装。");
  });

  it("current and ready: complete bar, step 1 / step 3 shown done", () => {
    const current = updateDialogView(state({ stage: "current" }));
    expect(current.trackComplete).toBe(true);
    expect(marks(current)).toBe("+....");
    expect(current.primaryLabel).toBe("知道了");
    const ready = updateDialogView(state({ stage: "ready" }));
    expect(ready.trackComplete).toBe(true);
    expect(marks(ready)).toBe("+++..");
    expect(ready.primaryLabel).toBe("安装并重启");
  });

  it("download: determinate progress with speed and ETA, mirror suffix", () => {
    const view = updateDialogView(
      state({
        stage: "download",
        busy: true,
        route: "mirror",
        progress: { downloaded: 1048576, total: 4194304, bytesPerSecond: 1048576, etaSeconds: 3 },
      }),
    );
    expect(view.amount).toBe("1.0 MB / 4.0 MB");
    expect(view.percent).toBe("25%");
    expect(view.value).toBe(25);
    expect(view.barWidth).toBe("25%");
    expect(view.trackIndeterminate).toBe(false);
    expect(view.left).toBe("下载速度 1.0 MB/s · 国内线路");
    expect(view.right).toBe("预计还要 3 秒");
    expect(marks(view)).toBe("+>...");
  });

  it("download without a total stays indeterminate and clears the inline width", () => {
    const view = updateDialogView(
      state({
        stage: "download",
        busy: true,
        progress: { downloaded: 2097152, total: null, bytesPerSecond: 524288, etaSeconds: null },
      }),
    );
    expect(view.amount).toBe("已下载 2.0 MB");
    expect(view.value).toBeNull();
    expect(view.barWidth).toBe("");
    expect(view.trackIndeterminate).toBe(true);
    expect(view.right).toBe("暂时拿不到文件总大小");
  });

  it("error: failed mark at errorAt, bridge message, manual link and switch", () => {
    const view = updateDialogView(
      state({ stage: "error", errorAt: 1, errorMessage: "磁盘空间不够" }),
    );
    expect(view.intro).toBe("磁盘空间不够");
    expect(marks(view)).toBe("+x...");
    expect(view.barWidth).toBe("0%");
    expect(view.manualHidden).toBe(false);
    expect(view.manualHref).toBe(UPDATE_MANUAL_URL);
    expect(view.switchHidden).toBe(false);
    expect(view.primaryLabel).toBe("重新试试");
    expect(view.sticker).toBe("/laolao-pinkie-status-oops.png");
    const mirror = updateDialogView(
      state({
        stage: "error",
        route: "mirror",
        info: { manualUrl: "https://mirror.example/pinkie.exe" },
      }),
    );
    expect(mirror.switchHidden).toBe(true);
    expect(mirror.manualHref).toBe("https://mirror.example/pinkie.exe");
    const unsafe = updateDialogView(
      state({ stage: "error", route: "mirror", info: { manualUrl: "javascript:alert(1)" } }),
    );
    expect(unsafe.manualHref).toBe(UPDATE_MANUAL_URL);
  });

  it("install disables close and primary", () => {
    const view = updateDialogView(state({ stage: "install", busy: true }));
    expect(view.primaryDisabled).toBe(true);
    expect(view.closeDisabled).toBe(true);
    expect(view.primaryLabel).toBe("正在安装");
  });

  it("installed hides panel and reassurance and says 现在是", () => {
    const view = updateDialogView(
      state({ stage: "installed", info: { version: "2.5.48", summary: "碧琪变快了。" } }),
    );
    expect(view.version).toBe("现在是 2.5.48");
    expect(view.panelHidden).toBe(true);
    expect(view.reassureHidden).toBe(true);
    expect(view.notesHidden).toBe(false);
    expect(view.steps.some((s) => s.current || s.done || s.failed)).toBe(false);
  });

  it("short notes show directly; long notes collapse behind 听碧琪一件件说", () => {
    const short = updateDialogView(
      state({
        stage: "available",
        info: { summary: "碧琪修好了一个小毛病。", details: ["图标更清楚了"] },
      }),
    );
    expect(short.notesOpen).toBe(true);
    expect(short.moreHidden).toBe(true);
    expect(short.detailsHidden).toBe(false);
    const long = { stage: "available" as const, info: { notes: "一\n二\n三\n四" } };
    const closed = updateDialogView(state(long));
    expect(closed.summary).toBe("一");
    expect(closed.details).toEqual(["二", "三", "四"]);
    expect(closed.moreHidden).toBe(false);
    expect(closed.moreLabel).toBe(UPDATE_NOTES_MORE);
    expect(closed.detailsHidden).toBe(true);
    const opened = updateDialogView(state({ ...long, notesOpen: true }));
    expect(opened.moreLabel).toBe(UPDATE_NOTES_LESS);
    expect(opened.detailsHidden).toBe(false);
  });
});
