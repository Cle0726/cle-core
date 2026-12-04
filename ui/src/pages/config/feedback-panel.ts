// Pure presentation helpers migrated from super-pinkie's
// ui/injections/laolao-feedback.js (K6-18 settings family).
// No DOM, no window globals, no timers. The caller passes observed values.

export type FeedbackStatus = {
  isRelease?: boolean;
  consent?: boolean;
  localDebug?: boolean;
  queueCount?: number;
  uploadedCount?: number;
  lastUploadAt?: number;
  lastErrorCode?: string;
};

export type FeedbackCardText = {
  hint: string;
  toggleTitle: string;
  toggleHint: string;
  active: boolean;
  count: string;
  upload: string;
  clearDisabled: boolean;
  status: string;
};

const RELEASE_HINT =
  "默认关闭。开启后，只会在本地脱敏并加密后上报使用模式、任务类型、工具和纠错分类摘要，绝不上传聊天原文、文件内容、用户名或密钥。";
const DEBUG_HINT =
  "当前是开发版，绝不会联网上传任何内容；可以开启「只写本机」，把脱敏摘要留在本机队列里方便调试。";

/** `M月D日 HH:mm` in the caller's locale clock, or "" for missing/invalid values. */
export function formatFeedbackTime(ms: number | null | undefined): string {
  if (!ms) {
    return "";
  }
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** True when the settings page was opened from the docked workspace rail. */
export function isDocked(query: string, workspaceDock: string | null | undefined): boolean {
  try {
    return new URLSearchParams(query).get("laolao-dock") === "1" || workspaceDock === "1";
  } catch {
    return false;
  }
}

/** All the text / flags the card needs, computed from one status response. */
export function feedbackCardText(data: FeedbackStatus, busy = false): FeedbackCardText {
  const isRelease = data.isRelease === true;
  const active = isRelease ? data.consent === true : data.localDebug === true;
  const count = Number(data.queueCount) || 0;
  let status = "";
  if (data.lastErrorCode && isRelease && active) {
    status = uploadErrorReason(data.lastErrorCode);
  }
  return {
    hint: isRelease ? RELEASE_HINT : DEBUG_HINT,
    toggleTitle: isRelease ? "帮碧琪变好（上传脱敏摘要）" : "只写本机（开发调试，不上传）",
    toggleHint: isRelease
      ? active
        ? "已开启：定期将脱敏加密摘要上传给作者。"
        : "已关闭：不记录、不上传任何反馈。"
      : active
        ? "已开启：摘要只写进本机队列，不会联网发送。"
        : "已关闭：不写本机队列，也不会上传。",
    active,
    count: `本机待传记录：${count} 条`,
    upload: isRelease
      ? `累计已上报：${Number(data.uploadedCount) || 0} 条${data.lastUploadAt ? ` · 最近上报 ${formatFeedbackTime(data.lastUploadAt)}` : ""}`
      : "开发版仅限本机查看，不上报",
    clearDisabled: busy || count === 0,
    status,
  };
}

export function uploadErrorReason(code: string): string {
  if (code === "offline" || code === "timeout") {
    return "网络暂时不通，记录已先留在本机，下次联网会再试。";
  }
  if (code === "auth" || code === "not_found") {
    return "当前版本暂时无法投递到反馈仓库，记录已安全留在本机，不影响正常使用。";
  }
  return "本次上报暂时延后，记录已留在本机。";
}

/** Parameters for `pinkie.feedback.setPrefs` when toggling the switch. */
export function toggleParams(current: FeedbackStatus): Record<string, boolean> {
  return current.isRelease
    ? { consent: !(current.consent === true), asked: true }
    : { localDebug: !(current.localDebug === true) };
}

/** Status shown right after a successful toggle. */
export function toggleSuccessText(updated: FeedbackStatus): string {
  const on = updated.isRelease ? updated.consent : updated.localDebug;
  if (!on) {
    return "已关闭。";
  }
  return updated.isRelease ? "已开启改进摘要，感谢帮忙。" : "已开启本机调试记录（不会上传）。";
}

/** Preview dialog summary + the rows actually rendered. */
export function previewPayload(
  payload: { count?: number; items?: unknown[]; sample?: unknown } | null | undefined,
): {
  summary: string;
  shown: unknown[];
} {
  const hasItems = Array.isArray(payload?.items) && payload.items.length > 0;
  return {
    summary: hasItems
      ? `本机队列里目前有 ${payload?.count} 条待传摘要（下面按最新顺序展示）：`
      : "本机目前还没有待传记录。下面是开启后每条记录的真实格式示例：",
    shown: hasItems ? payload!.items! : [payload?.sample ?? {}],
  };
}

export function clearSuccessText(cleared: number | null | undefined): string {
  return (Number(cleared) || 0) > 0
    ? `已删除 ${cleared} 条本机还没上传的记录。`
    : "本机没有待传记录。";
}
