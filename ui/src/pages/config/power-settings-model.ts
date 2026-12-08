// Pure settings model migrated from super-pinkie's ui/injections/laolao-power-settings.js
// (K6-18 settings family). No DOM, no window globals, no timers.
// The dialog wiring stays in the caller; this module only holds the level /
// group / row descriptions and the summary computation.

export type PowerLevelId = "saver" | "standard" | "max";

export type PowerLevel = {
  id: PowerLevelId;
  title: string;
  line: string;
  art: string;
  badge?: string;
};

export const POWER_LEVELS: readonly PowerLevel[] = Object.freeze([
  {
    id: "saver",
    title: "省着用",
    line: "电脑吃力时用：帧率和粒子减半，记录少载一些。",
    art: "buddy-chat-sleepy",
  },
  {
    id: "standard",
    title: "标准",
    line: "现在的样子。没动过设置就是这一档。",
    art: "buddy-chat-rest",
    badge: "默认",
  },
  {
    id: "max",
    title: "全开",
    line: "电脑性能好就放开：更顺、更清楚、记录载得更多。",
    art: "buddy-unrestricted-happy",
  },
]);

export type PowerRow =
  | { kind: "auto"; title: string; hint: string; cost: string }
  | { kind: "motion"; title: string; hint: string; cost: string }
  | { kind: "ambient"; title: string; hint: string; cost: string }
  | {
      kind: "key";
      key: string;
      title: string;
      hint: string;
      cost: string;
      label: (value: unknown) => string;
    };

export type PowerGroup = {
  id: string;
  icon: string;
  title: string;
  hint: string;
  rows: readonly PowerRow[];
};

/** Compact numbers: 1 万 and above shown in 万. */
export function compactNumber(n: number): string {
  return n >= 10000 ? `${n / 10000} 万` : String(n);
}

export function charsLabel(n: number): string {
  return `${compactNumber(n)} 字`;
}

export const POWER_GROUPS: readonly PowerGroup[] = Object.freeze([
  {
    id: "effects",
    icon: "✨",
    title: "特效",
    hint: "氛围画布、彩带和小动画。",
    rows: [
      {
        kind: "auto",
        title: "卡的时候自动减负",
        hint: "只有页面真的在掉帧时，碧琪才临时把氛围帧率、画布清晰度和粒子数量调低一点，不卡了就自己恢复。画面上的东西一样不少。只在「标准」档、你没手动改过的项目上生效。",
        cost: "关掉后完全按你选的来",
      },
      {
        kind: "motion",
        title: "减少动效",
        hint: "容易晕动或想安静时打开。这是舒适选项，不跟着档位变。",
        cost: "不影响性能档位",
      },
      {
        kind: "ambient",
        title: "聊天背景氛围",
        hint: "聊天卡片后面飘着的气球、光点。和小碧琪菜单里的「氛围」是同一个开关。",
        cost: "关掉最省电",
      },
      {
        kind: "key",
        key: "effects.ambientFps",
        title: "氛围帧率",
        hint: "背景动画每秒画几次。越高越顺滑。",
        cost: "60 帧大约多用一倍显卡",
        label: (v) => `${v} 帧`,
      },
      {
        kind: "key",
        key: "effects.particles",
        title: "粒子数量",
        hint: "背景光点、发送和完成时彩带的数量。",
        cost: "粒子越多越费显卡",
        label: (v) => `${v}×`,
      },
    ],
  },
  {
    id: "render",
    icon: "🖼️",
    title: "渲染",
    hint: "画布画得多清楚。",
    rows: [
      {
        kind: "key",
        key: "render.pixelRatio",
        title: "画布清晰度",
        hint: "背景氛围、小碧琪、激光笔这些画布的分辨率。「原生」按屏幕本身的清晰度画。",
        cost: "原生在高分屏上像素多 1～3 倍",
        label: (v) =>
          (({ low: "低（1×）", standard: "标准", native: "原生" }) as Record<string, string>)[
            String(v)
          ] ?? String(v),
      },
    ],
  },
  {
    id: "history",
    icon: "💬",
    title: "聊天记录与长回复",
    hint: "打开聊天时先载入多少、长回复显示多长。往上翻还能继续读更早的。",
    rows: [
      {
        kind: "key",
        key: "history.liveWindow",
        title: "先载入多少条",
        hint: "打开聊天时先放进页面的消息条数。",
        cost: "条数越多，打开越慢、占内存越多",
        label: (v) => `${v} 条`,
      },
      {
        kind: "key",
        key: "history.pageSize",
        title: "每次读多少条",
        hint: "向碧琪要一页记录时的大小。",
        cost: "大页少跑几趟，但每趟更久",
        label: (v) => `${v} 条`,
      },
      {
        kind: "key",
        key: "history.scanPages",
        title: "最多连读几页",
        hint: "开头一口气最多读几页来凑够上面的条数。",
        cost: "页数多，长对话打开更慢",
        label: (v) => `${v} 页`,
      },
      {
        kind: "key",
        key: "history.maxChars",
        title: "单条回复最多显示",
        hint: "很长的回复超过这个长度会截断。50 万是网关允许的最大值。",
        cost: "越长越占内存",
        label: (v) => charsLabel(v as number),
      },
      {
        kind: "key",
        key: "process.maxCards",
        title: "思考过程保留几轮",
        hint: "每轮的「碧琪在想…」过程卡，最多记住多少轮。",
        cost: "存在本机，多了占一点空间",
        label: (v) => `${v} 轮`,
      },
      {
        kind: "key",
        key: "process.maxText",
        title: "思考过程文字长度",
        hint: "一张过程卡最多留多少字，超出时先丢最早的。",
        cost: "越长越占内存",
        label: (v) => charsLabel(v as number),
      },
    ],
  },
  {
    id: "warmup",
    icon: "🚀",
    title: "预加载",
    hint: "空闲时先把常去的页面备好，点过去更快。",
    rows: [
      {
        kind: "key",
        key: "warmup.idleRoutes",
        title: "空闲时先备几页",
        hint: "启动后空闲时提前准备的侧栏页面数。0 就是不提前备。",
        cost: "多备几页多一点网络和内存",
        label: (v) => (v ? `${v} 页` : "不备"),
      },
      {
        kind: "key",
        key: "warmup.maxRoutes",
        title: "最多备几页",
        hint: "鼠标经过链接时也会提前准备，这是总上限。",
        cost: "同上",
        label: (v) => `${v} 页`,
      },
    ],
  },
  {
    id: "ink",
    icon: "🖊️",
    title: "画笔",
    hint: "激光笔和画笔。",
    rows: [
      {
        kind: "key",
        key: "ink.scale",
        title: "笔迹长度",
        hint: "激光笔拖尾和一笔最多记住的点数。",
        cost: "长笔迹多画几百个点",
        label: (v) => `${v}×`,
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
