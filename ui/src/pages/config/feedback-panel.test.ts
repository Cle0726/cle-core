// K6-18 settings family: pure helpers ported from laolao-feedback.js.
import { describe, expect, it } from "vitest";
import {
  clearSuccessText,
  feedbackCardText,
  formatFeedbackTime,
  isDocked,
  previewPayload,
  toggleParams,
  toggleSuccessText,
  uploadErrorReason,
} from "./feedback-panel.ts";

describe("formatFeedbackTime", () => {
  it("formats as M月D日 HH:mm and returns empty for bad values", () => {
    expect(formatFeedbackTime(0)).toBe("");
    expect(formatFeedbackTime(Number.NaN)).toBe("");
    expect(formatFeedbackTime(new Date(2026, 0, 2, 3, 4).getTime())).toBe("1月2日 03:04");
  });
});

describe("isDocked", () => {
  it("accepts either the query flag or the workspace attribute", () => {
    expect(isDocked("?laolao-dock=1", null)).toBe(true);
    expect(isDocked("?x=1", "1")).toBe(true);
    expect(isDocked("?laolao-dock=0", "0")).toBe(false);
  });
});

describe("feedbackCardText", () => {
  it("uses release wording and reports upload count", () => {
    const card = feedbackCardText({
      isRelease: true,
      consent: false,
      queueCount: 3,
      uploadedCount: 7,
      lastUploadAt: new Date(2026, 0, 2, 3, 4).getTime(),
    });
    expect(card.toggleTitle).toBe("帮碧琪变好（上传脱敏摘要）");
    expect(card.active).toBe(false);
    expect(card.count).toBe("本机待传记录：3 条");
    expect(card.upload).toContain("累计已上报：7 条");
    expect(card.upload).toContain("最近上报 1月2日 03:04");
    expect(card.clearDisabled).toBe(false);
  });

  it("uses dev wording and never mentions uploading", () => {
    const card = feedbackCardText({ isRelease: false, localDebug: true, queueCount: 0 });
    expect(card.toggleTitle).toBe("只写本机（开发调试，不上传）");
    expect(card.active).toBe(true);
    expect(card.upload).toBe("开发版仅限本机查看，不上报");
    expect(card.clearDisabled).toBe(true);
  });

  it("shows the upload error reason only for an active release build", () => {
    expect(
      feedbackCardText({ isRelease: true, consent: true, lastErrorCode: "offline" }).status,
    ).toContain("网络暂时不通");
    expect(
      feedbackCardText({ isRelease: true, consent: false, lastErrorCode: "offline" }).status,
    ).toBe("");
    expect(
      feedbackCardText({ isRelease: false, localDebug: true, lastErrorCode: "offline" }).status,
    ).toBe("");
  });

  it("disables the clear button while busy", () => {
    expect(feedbackCardText({ queueCount: 2 }, true).clearDisabled).toBe(true);
  });
});

describe("uploadErrorReason", () => {
  it("distinguishes network, delivery and generic failures", () => {
    expect(uploadErrorReason("timeout")).toContain("网络暂时不通");
    expect(uploadErrorReason("auth")).toContain("无法投递");
    expect(uploadErrorReason("not_found")).toContain("无法投递");
    expect(uploadErrorReason("other")).toContain("暂时延后");
  });
});

describe("toggle", () => {
  it("builds the right prefs params for each build", () => {
    expect(toggleParams({ isRelease: true, consent: true })).toEqual({
      consent: false,
      asked: true,
    });
    expect(toggleParams({ isRelease: false, localDebug: false })).toEqual({ localDebug: true });
  });

  it("shows the matching success text", () => {
    expect(toggleSuccessText({ isRelease: true, consent: true })).toBe(
      "已开启改进摘要，感谢帮忙。",
    );
    expect(toggleSuccessText({ isRelease: false, localDebug: true })).toBe(
      "已开启本机调试记录（不会上传）。",
    );
    expect(toggleSuccessText({ isRelease: true, consent: false })).toBe("已关闭。");
  });
});

describe("preview and clear", () => {
  it("previews real pending items or the sample", () => {
    expect(previewPayload({ count: 2, items: [{ a: 1 }] })).toEqual({
      summary: "本机队列里目前有 2 条待传摘要（下面按最新顺序展示）：",
      shown: [{ a: 1 }],
    });
    expect(previewPayload({ sample: { kind: "x" } }).shown).toEqual([{ kind: "x" }]);
    expect(previewPayload(null).shown).toEqual([{}]);
  });

  it("reports how many pending rows were deleted", () => {
    expect(clearSuccessText(0)).toBe("本机没有待传记录。");
    expect(clearSuccessText(4)).toBe("已删除 4 条本机还没上传的记录。");
  });
});
