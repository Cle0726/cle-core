// K8-3: 轻量页内提示条（toast/snackbar）纯队列状态机。
// 覆盖「归档撤销 / 复制成功 / 操作回执」等瞬时反馈，与 laolao 系列注入脚本里
// 分散的 showToast 调用点对应，但不依赖任何 DOM、定时器或宿主回调——定时到期、
// 悬停暂停/恢复均由调用方（Lit 视图）在收到真实时间戳后驱动本模块的纯函数。
//
// 设计契约：
//  - 零 DOM、零宿主网关访问、零第三方品牌词。
//  - 同一时刻最多并发展示 MAX_CONCURRENT_TOASTS 条，超出时按 FIFO 丢弃最旧的一条
//    （而不是丢弃刚入队的新提示），避免旧提示悬挂不退场挤占新反馈。
//  - 「撤销」动作本质是一次性：触发后即从队列移除，防止重复撤销同一操作。
//  - 倒计时用绝对到期时间 `expiresAt` 表示；暂停时记录 `pausedAt`，恢复时按
//    暂停前剩余时长重新换算 `expiresAt`，不丢失已经过去的展示时间。
//  - `redactToastQueueForLock` 供锁屏期复用：隐藏提示正文与动作文案，仅保留
//    结构字段，使动画/倒计时继续工作但不泄露会话内容。

export type ToastKind = "info" | "success" | "undo";

export interface ToastAction {
  readonly label: string;
  /** 不透明动作标识，由调用方解释，本模块不持有回调闭包。 */
  readonly actionId: string;
}

export interface ToastItem {
  readonly id: string;
  readonly message: string;
  readonly kind: ToastKind;
  readonly createdAt: number;
  readonly durationMs: number;
  readonly expiresAt: number;
  /** 非空表示当前处于悬停/聚焦暂停态，值为暂停发生时的时间戳。 */
  readonly pausedAt: number | null;
  readonly action?: ToastAction;
}

export interface ToastQueueState {
  readonly items: readonly ToastItem[];
}

export const EMPTY_TOAST_QUEUE_STATE: ToastQueueState = Object.freeze({ items: Object.freeze([]) });

/** 同时在屏展示的提示条上限，超出按最旧先出裁剪。 */
export const MAX_CONCURRENT_TOASTS = 3;

/** 瞬时反馈默认停留时长。 */
export const DEFAULT_TOAST_DURATION_MS = 4000;

export interface EnqueueToastParams {
  readonly id: string;
  readonly message: string;
  readonly kind?: ToastKind;
  readonly durationMs?: number;
  readonly action?: ToastAction;
}

function findIndex(state: ToastQueueState, id: string): number {
  return state.items.findIndex((item) => item.id === id);
}

/**
 * 入队一条提示。若 `id` 已存在则替换原项（视为同一反馈的刷新，而不是重复
 * 入队），否则追加到队尾。超出 `MAX_CONCURRENT_TOASTS` 时丢弃最旧的一条。
 */
export function enqueueToast(state: ToastQueueState, params: EnqueueToastParams, now: number): ToastQueueState {
  const durationMs = params.durationMs ?? DEFAULT_TOAST_DURATION_MS;
  const item: ToastItem = {
    id: params.id,
    message: params.message,
    kind: params.kind ?? "info",
    createdAt: now,
    durationMs,
    expiresAt: now + durationMs,
    pausedAt: null,
    ...(params.action ? { action: params.action } : {}),
  };

  const existingIndex = findIndex(state, params.id);
  const withoutExisting =
    existingIndex === -1 ? state.items : state.items.filter((entry) => entry.id !== params.id);
  const next = [...withoutExisting, item];

  if (next.length <= MAX_CONCURRENT_TOASTS) {
    return { items: next };
  }
  const trimmed = next.toSorted((a, b) => a.createdAt - b.createdAt).slice(next.length - MAX_CONCURRENT_TOASTS);
  return { items: trimmed };
}

/** 移出一条提示（手动关闭、动作已消费、或到期）。缺失时原样返回（同引用）。 */
export function dismissToast(state: ToastQueueState, id: string): ToastQueueState {
  const next = state.items.filter((item) => item.id !== id);
  if (next.length === state.items.length) {
    return state;
  }
  return { items: next };
}

/** 清除所有已到期（非暂停态且 `expiresAt <= now`）的提示。 */
export function expireToasts(state: ToastQueueState, now: number): ToastQueueState {
  const next = state.items.filter((item) => item.pausedAt !== null || item.expiresAt > now);
  if (next.length === state.items.length) {
    return state;
  }
  return { items: next };
}

/** 暂停某条提示的倒计时（如鼠标悬停/键盘聚焦）。已暂停则原样返回。 */
export function pauseToast(state: ToastQueueState, id: string, now: number): ToastQueueState {
  const index = findIndex(state, id);
  if (index === -1 || state.items[index]!.pausedAt !== null) {
    return state;
  }
  const next = state.items.slice();
  next[index] = { ...next[index]!, pausedAt: now };
  return { items: next };
}

/**
 * 恢复某条提示的倒计时，按暂停前剩余时长重新换算到期时间（不丢失已展示时间）。
 * 未暂停则原样返回。
 */
export function resumeToast(state: ToastQueueState, id: string, now: number): ToastQueueState {
  const index = findIndex(state, id);
  if (index === -1) {
    return state;
  }
  const item = state.items[index]!;
  if (item.pausedAt === null) {
    return state;
  }
  const remaining = Math.max(0, item.expiresAt - item.pausedAt);
  const next = state.items.slice();
  next[index] = { ...item, pausedAt: null, expiresAt: now + remaining };
  return { items: next };
}

/** 某条提示当前剩余毫秒数（暂停态下恒定不变，直至恢复）。缺失返回 0。 */
export function remainingMs(state: ToastQueueState, id: string, now: number): number {
  const item = state.items.find((entry) => entry.id === id);
  if (!item) {
    return 0;
  }
  const reference = item.pausedAt ?? now;
  return Math.max(0, item.expiresAt - reference);
}

/**
 * 锁屏期脱敏投影：隐藏正文与动作文案（结构字段保留，使倒计时/动画照常工作），
 * 不改变原状态引用之外的任何定时语义。
 */
export function redactToastQueueForLock(state: ToastQueueState): ToastQueueState {
  if (state.items.length === 0) {
    return state;
  }
  return {
    items: state.items.map((item) => ({
      ...item,
      message: "•••",
      ...(item.action ? { action: { ...item.action, label: "•••" } } : {}),
    })),
  };
}
