// K6: view model for the native update dialog (migrated from super-pinkie's
// ui/injections/laolao-update-dialog.js `paint()`). Pure: the boot module owns
// the DOM, the updater bridge and the timers; this file only turns dialog state
// into the texts and flags the card shows.
import { processStickerPath, type ProcessState } from "../chat/process-card-helpers.ts";
import {
  downloadProgress,
  isLongNotes,
  isValidNumber,
  notesOf,
  stageIndex,
} from "./update-dialog.ts";

export type UpdateDialogStage =
  | "check"
  | "available"
  | "current"
  | "download"
  | "verify"
  | "ready"
  | "install"
  | "installed"
  | "error";

export type UpdateRoute = "mirror" | "official";

export type UpdateInfo = {
  available?: boolean;
  ready?: boolean;
  currentVersion?: string;
  version?: string;
  notes?: string;
  summary?: string;
  details?: unknown[];
  manualUrl?: string;
  unchangedCheckout?: boolean;
  [key: string]: unknown;
};

export type UpdateDialogState = {
  stage: UpdateDialogStage;
  info: UpdateInfo | null;
  progress: Record<string, unknown> | null;
  busy: boolean;
  route: UpdateRoute;
  notesOpen: boolean;
  /** Step that failed: 0 check, 1 download, 3 install. */
  errorAt: number;
  errorMessage: string;
};

export const UPDATE_STEP_LABELS = ["检查", "下载", "校验", "安装", "重启"] as const;
export const UPDATE_MANUAL_URL = "https://github.com/Cle0726/super-pinkie/releases/latest";
export const UPDATE_NOTES_MORE = "听碧琪一件件说";
export const UPDATE_NOTES_LESS = "先说到这儿";

// 碧琪的表情贴纸跟着更新阶段换（和过程卡同一套图）。
const STICKERS: Record<UpdateDialogStage, ProcessState> = {
  check: "thinking",
  available: "done",
  current: "writing",
  download: "working",
  verify: "thinking",
  ready: "done",
  install: "working",
  error: "oops",
  installed: "done",
};

const PRIMARY_LABELS: Record<UpdateDialogStage, string> = {
  installed: "知道了",
  available: "开始下载",
  ready: "安装并重启",
  error: "重新试试",
  current: "知道了",
  download: "后台下载",
  verify: "后台处理",
  check: "稍后再说",
  install: "正在安装",
};

/** [title, intro, measure label, detail-left] per stage. */
function stageTexts(stage: UpdateDialogStage, mirror: boolean): string[] {
  switch (stage) {
    case "check":
      return [
        "正在看看有没有新版本",
        mirror ? "正在通过国内线路连接更新服务。" : "稍等一下，碧琪正在连接更新服务。",
        "正在检查",
        "连接更新服务…",
      ];
    case "available":
      return [
        "有新版本啦",
        "下载时可以继续聊天；安装时需要短暂退出，完成后会自动回来。",
        "准备下载",
        "下载时间取决于网络",
      ];
    case "current":
      return ["已经是最新版本啦", "暂时不用更新，可以继续使用碧琪。", "检查完成", ""];
    case "download":
      return [
        "更新包正在路上",
        "下载时可以继续聊天，安装时需要短暂退出，完成后会自动回来。",
        "正在下载",
        "",
      ];
    case "verify":
      return [
        "下载好了，正在检查",
        "正在核对更新包是否完整，请稍等片刻。",
        "正在校验",
        "确认文件完整后就可以安装",
      ];
    case "ready":
      return ["准备好了", "下载和校验已经完成，可以开始安装。", "校验完成", "安装时碧琪会暂时退出"];
    case "install":
      return [
        "正在准备安装",
        "碧琪要暂时离开一会儿，安装结束后会自动回来。",
        "正在启动安装",
        "请保持电脑开机",
      ];
    case "installed":
      return ["碧琪换上新版本啦", "记忆和设置都还在，可以接着用。", "", ""];
    case "error":
      return [
        "这次没更新成功",
        mirror
          ? "国内线路暂时没连上，可以重试、换回官方线路，或手动下载安装包。"
          : "网络或更新服务可能开了个小差。在国内的话，换成国内线路通常会快很多。",
        "更新没有完成",
        "已经下载的内容会尽量保留",
      ];
  }
  return [];
}

export type UpdateStepView = { done: boolean; current: boolean; failed: boolean };

export type UpdateDialogView = {
  stage: UpdateDialogStage;
  title: string;
  intro: string;
  version: string;
  panelHidden: boolean;
  reassureHidden: boolean;
  sticker: string;
  steps: UpdateStepView[];
  amount: string;
  percent: string;
  left: string;
  right: string;
  /** Determinate percentage, or null for an indeterminate / idle bar. */
  value: number | null;
  /** Inline width for the bar fill; empty lets the stylesheet decide. */
  barWidth: string;
  trackIndeterminate: boolean;
  trackComplete: boolean;
  notesHidden: boolean;
  notesOpen: boolean;
  summary: string;
  summaryHidden: boolean;
  moreHidden: boolean;
  moreLabel: string;
  details: string[];
  detailsHidden: boolean;
  routeHidden: boolean;
  route: UpdateRoute;
  manualHref: string;
  manualHidden: boolean;
  switchHidden: boolean;
  primaryLabel: string;
  primaryDisabled: boolean;
  laterHidden: boolean;
  closeDisabled: boolean;
};

export function updateDialogView(state: UpdateDialogState): UpdateDialogView {
  const s = state.stage;
  const progress = state.progress ?? {};
  const mirror = state.route === "mirror";
  const texts = stageTexts(s, mirror);
  if (s === "available" && state.info?.unchangedCheckout) {
    texts[0] = "源码没有新提交";
    texts[1] = "当前应用的构建版本无法确认。你仍然可以重新准备并安装。";
  }
  if (s === "error" && state.errorMessage) {
    texts[1] = state.errorMessage;
  }

  // `installed` is not one of the five steps: no mark is current (the panel is hidden anyway).
  const index = s === "installed" ? -1 : stageIndex(s, state.errorAt || 0);
  const steps = UPDATE_STEP_LABELS.map((_, i) => ({
    done: i < index || (s === "current" && i === 0) || (s === "ready" && i === 2),
    current: i === index && !(s === "current" || s === "ready"),
    failed: s === "error" && i === index,
  }));

  let amount = texts[2] || "";
  let percent = "";
  let left = texts[3] || "";
  let right = "";
  let value: number | null = null;
  if (s === "download" && isValidNumber(progress.downloaded)) {
    ({ amount, percent, left, right, value } = downloadProgress(progress));
  }
  if (s === "download" && mirror) {
    left = `${left} · 国内线路`;
  }

  // A fresh check may still carry the last release. Keep the manual link but only
  // show release text once the check has identified a version.
  const release = s === "check" || (s === "error" && state.errorAt === 0) ? null : state.info;
  const notes = notesOf(release);
  // 两三句短话就直接摆出来；多了只给摘要，旁边放碧琪的展开入口。
  const long = isLongNotes(notes);
  const open = !long || state.notesOpen;
  const manualUrl = String(state.info?.manualUrl ?? "");
  const mirrorManual = manualUrl.startsWith("https://") ? manualUrl : "";

  return {
    stage: s,
    title: texts[0] || "",
    intro: texts[1] || "",
    version: release?.version
      ? `${s === "installed" ? "现在是" : "新版本"} ${release.version}`
      : "",
    panelHidden: s === "installed",
    reassureHidden: s === "installed",
    sticker: processStickerPath(STICKERS[s] ?? "thinking"),
    steps,
    amount,
    percent,
    left,
    right,
    value,
    barWidth: value === null ? (s === "error" ? "0%" : "") : `${value}%`,
    trackIndeterminate: ["check", "download", "verify", "install"].includes(s) && value === null,
    trackComplete: s === "ready" || s === "current",
    notesHidden: !notes.summary && !notes.details.length,
    notesOpen: open,
    summary: notes.summary,
    summaryHidden: !notes.summary && !long,
    moreHidden: !long || !notes.details.length,
    moreLabel: open ? UPDATE_NOTES_LESS : UPDATE_NOTES_MORE,
    details: notes.details,
    detailsHidden: !open || !notes.details.length,
    // 线路切换只在还没开始下载、或者失败时出现；下载中途换线路没有意义。
    routeHidden: !["available", "error", "current"].includes(s) || state.busy,
    route: state.route,
    manualHref: mirror && mirrorManual ? mirrorManual : UPDATE_MANUAL_URL,
    manualHidden: s !== "error",
    switchHidden: !(s === "error" && !mirror),
    primaryLabel: PRIMARY_LABELS[s] ?? "知道了",
    primaryDisabled: s === "install",
    laterHidden: ["check", "current", "download", "verify", "error", "installed"].includes(s),
    closeDisabled: s === "install",
  };
}
