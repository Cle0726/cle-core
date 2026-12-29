// Pure settings model migrated from super-pinkie's ui/injections/laolao-power-settings.js
// (K6-18 settings family). No DOM, no window globals, no timers.
// The dialog wiring stays in the caller; this module only holds the level /
// group / row descriptions and the summary computation.

export type PowerLevelId = "saver" | "standard" | "max";

export type PowerLevel = {
  id: PowerLevelId;
  title: string;
  line: string;
  badge?: string;
};

export const POWER_LEVELS: readonly PowerLevel[] = Object.freeze([
  {
    id: "saver",
    title: "省着用",
    line: "帧率和粒子减半，记录少载一些。",
  },
  {
    id: "standard",
    title: "标准",
    line: "默认的画质和记录量。",
    badge: "默认",
  },
  {
    id: "max",
    title: "全开",
    line: "更顺、更清楚，记录载得更多。",
  },
]);

export type PowerRow =
  | { kind: "auto"; title: string; hint: string }
  | { kind: "motion"; title: string; hint: string }
  | { kind: "ambient"; title: string; hint: string }
  | {
      kind: "key";
      key: string;
      title: string;
      hint: string;
      label: (value: unknown) => string;
    };

export type PowerGroup = {
  id: string;
  title: string;
  rows: readonly PowerRow[];
};

/** The group that is always visible; the others fold under 「更多设置」. */
export const POWER_BASIC_GROUP = "effects";

/** Compact numbers: 1 万 and above shown in 万. */
export function compactNumber(n: number): string {
  return n >= 10000 ? `${n / 10000} 万` : String(n);
}

export function charsLabel(n: number): string {
  return `${compactNumber(n)} 字`;
}

export const POWER_GROUPS: readonly PowerGroup[] = Object.freeze([
  {
    id: POWER_BASIC_GROUP,
    title: "常用",
    rows: [
      {
        kind: "auto",
        title: "卡的时候自动减负",
        hint: "真的掉帧时临时降低画质，缓过来就恢复。只在「标准」档生效。",
      },
      {
        kind: "motion",
        title: "减少动效",
        hint: "容易晕动或想安静时打开，不跟着档位变。",
      },
      {
        kind: "ambient",
        title: "聊天背景氛围",
        hint: "聊天后面飘的气球和光点，关掉更省电。",
      },
    ],
  },
  {
    id: "render",
    title: "画面",
    rows: [
      {
        kind: "key",
        key: "effects.ambientFps",
        title: "氛围帧率",
        hint: "60 帧大约多用一倍显卡。",
        label: (v) => `${v} 帧`,
      },
      {
        kind: "key",
        key: "effects.particles",
        title: "粒子数量",
        hint: "光点和彩带的多少，越多越费显卡。",
        label: (v) => `${v}×`,
      },
      {
        kind: "key",
        key: "render.pixelRatio",
        title: "画布清晰度",
        hint: "原生在高分屏上要多画 1～3 倍像素。",
        label: (v) =>
          (({ low: "低（1×）", standard: "标准", native: "原生" }) as Record<string, string>)[
            String(v)
          ] ?? String(v),
      },
      {
        kind: "key",
        key: "ink.scale",
        title: "笔迹长度",
        hint: "激光笔拖尾和一笔记住的长度。",
        label: (v) => `${v}×`,
      },
    ],
  },
  {
    id: "history",
    title: "聊天记录与长回复",
    rows: [
      {
        kind: "key",
        key: "history.liveWindow",
        title: "先载入多少条",
        hint: "条数越多，打开越慢、占内存越多。",
        label: (v) => `${v} 条`,
      },
      {
        kind: "key",
        key: "history.pageSize",
        title: "每次读多少条",
        hint: "大页少跑几趟，但每趟更久。",
        label: (v) => `${v} 条`,
      },
      {
        kind: "key",
        key: "history.scanPages",
        title: "最多连读几页",
        hint: "页数多，长对话打开更慢。",
        label: (v) => `${v} 页`,
      },
      {
        kind: "key",
        key: "history.maxChars",
        title: "单条回复最多显示",
        hint: "超过会截断，越长越占内存。50 万是上限。",
        label: (v) => charsLabel(v as number),
      },
      {
        kind: "key",
        key: "process.maxCards",
        title: "思考过程保留几轮",
        hint: "存在本机，多了占一点空间。",
        label: (v) => `${v} 轮`,
      },
      {
        kind: "key",
        key: "process.maxText",
        title: "思考过程文字长度",
        hint: "超出时先丢最早的，越长越占内存。",
        label: (v) => charsLabel(v as number),
      },
    ],
  },
  {
    id: "warmup",
    title: "预加载",
    rows: [
      {
        kind: "key",
        key: "warmup.idleRoutes",
        title: "空闲时先备几页",
        hint: "提前备好常去的页面，多用一点网络和内存。",
        label: (v) => (v ? `${v} 页` : "不备"),
      },
      {
        kind: "key",
        key: "warmup.maxRoutes",
        title: "最多备几页",
        hint: "鼠标经过链接时也会提前备，这是总上限。",
        label: (v) => `${v} 页`,
      },
    ],
  },
]);

export type PowerSummary = { level: string; title: string; changed: number };

/** Two-line summary used by the status area and the `pinkie:power-summary`
 *  event. Falls back to the standard level when tuning is unavailable. */
export function powerSummary(
  tuning: { level: string; overrides: Record<string, unknown> } | null | undefined,
): PowerSummary {
  if (!tuning) {
    return { level: "standard", title: "标准", changed: 0 };
  }
  return {
    level: tuning.level,
    title: POWER_LEVELS.find((level) => level.id === tuning.level)?.title ?? "标准",
    changed: Object.keys(tuning.overrides).length,
  };
}

/** The "在「标准」的基础上，你单独改了 N 项。" line, or "" when nothing changed. */
export function customLine(level: string, overrideCount: number): string {
  if (!overrideCount) {
    return "";
  }
  const title = POWER_LEVELS.find((row) => row.id === level)?.title ?? "标准";
  return `在「${title}」的基础上，你单独改了 ${overrideCount} 项。`;
}

export function levelTitle(level: string): string {
  return POWER_LEVELS.find((row) => row.id === level)?.title ?? "标准";
}
