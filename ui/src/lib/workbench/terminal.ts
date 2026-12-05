// 工作台「每个聊天会话一个终端」的纯逻辑（从 laolao-workbench-term.js 迁移）：
// 会话 ↔ 终端对应表、LRU 停放上限、按 shell 生成 cd、上报前的环境变量打码。
// 人手敲的终端不走审批流程；这里不给模型任何往终端里输入的路径——模型要跑命令走独立的
// shell.run 接口，不直接调 terminal.input。以后要让模型「在终端里打字」，也必须转到那条路。

export const STORE_KEY = "pinkie.terminal.bySession.v1";
export const PANEL_KEY = "openclaw.terminal.sessions.v1";
export const MAX_PER_WINDOW = 8;
// 最近这么久内有输出就算「在跑」，LRU 不关它。
export const BUSY_MS = 5000;

export const TEXT = Object.freeze({
  open: "打开终端",
  title: (folder: string) => `本会话终端 · ${folder}`,
  evicted: (name: string) => `已关闭 ${name} 的终端（最久未用）`,
  full: "终端开太多了，先关一个",
  sandboxed: "当前会话在沙箱里运行，终端不可用",
  manualCd: "路径含特殊字符，请手动 cd",
});

export type ShellKind = "cmd" | "powershell" | "posix";

export interface CdResult {
  kind: ShellKind;
  text: string | null;
  refuse: string | null;
}

// cd 按 terminal.open 返回的 result.shell 判断，不看界面所在平台（远端网关可能是另一台系统）。换行统一 \r。
export function shellKind(shell: unknown): ShellKind {
  const s = String(shell || "")
    .trim()
    .toLowerCase()
    .replace(/^"|"$/g, "");
  if (/(^|[\\/])cmd(\.exe)?$/.test(s)) {
    return "cmd";
  }
  if (/pwsh|powershell/.test(s)) {
    return "powershell";
  }
  return "posix";
}

export function cdCommand(shell: unknown, root: unknown): CdResult {
  const dir = String(root ?? "");
  const kind = shellKind(shell);
  if (!dir) {
    return { kind, text: null, refuse: null };
  }
  if (kind === "cmd") {
    if (/[%"]/.test(dir)) {
      return { kind, text: null, refuse: TEXT.manualCd };
    }
    return { kind, text: `cd /d "${dir}" && cls\r`, refuse: null };
  }
  if (kind === "powershell") {
    return {
      kind,
      text: `Set-Location -LiteralPath '${dir.replace(/'/g, "''")}'; Clear-Host\r`,
      refuse: null,
    };
  }
  return { kind, text: `cd -- '${dir.replace(/'/g, "'\\''")}' && clear\r`, refuse: null };
}

// 上报给模型之前打码：NAME=value 里 NAME 含这些词（不分大小写）就只留名字。内核侧过滤这一版不做。
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i;
export function maskEnv(text: unknown): string {
  return String(text ?? "").replace(
    /^([ \t]*(?:export[ \t]+|set[ \t]+|\$env:)?)([A-Za-z_][A-Za-z0-9_]*)([ \t]*=[ \t]*)(.*)$/gm,
    (line: string, lead: string, name: string, eq: string, value: string) =>
      SECRET_NAME.test(name) && value !== "" ? `${lead}${name}${eq}***` : line,
  );
}

// 去掉控制序列、只记已回车的命令、上报前打码。
export function plainText(value: unknown): string {
  return (
    String(value || "")
      // oxlint-disable-next-line no-control-regex -- ANSI / control-sequence stripping is intentional
      .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, "")
      // oxlint-disable-next-line no-control-regex -- ANSI / control-sequence stripping is intentional
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
      // oxlint-disable-next-line no-control-regex -- ANSI / control-sequence stripping is intentional
      .replace(/\x1b[@-_]/g, "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      // oxlint-disable-next-line no-control-regex -- ANSI / control-sequence stripping is intentional
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
  );
}

// 原生报 terminal session limit reached / 沙箱拒绝时落成面板上的一行提示，不弹框。
export function noticeForError(error: unknown): string | null {
  const msg = String((error as { message?: unknown } | null | undefined)?.message || error || "");
  if (/terminal session limit reached/i.test(msg)) {
    return TEXT.full;
  }
  if (/sandbox/i.test(msg)) {
    return TEXT.sandboxed;
  }
  return null;
}

// --- 对应表：sessionKey → {id, root, name, seenAt, outputAt}，只存 sessionStorage。---
// 原生 terminal.list 是哪些终端还活着的唯一事实来源：恢复时先 reconcile 一遍，不在的删掉。

export interface RegistryItem {
  id: string;
  root: string;
  name: string;
  seenAt: number;
  outputAt: number;
}

export interface RegistryEntry extends RegistryItem {
  key: string;
}

export interface MakeRoomResult {
  ok: boolean;
  evict: { key: string; id: string } | null;
  notice: string | null;
}

export interface RegistryOptions {
  storage?: Storage;
  max?: number;
  now?: () => number;
}

export interface Registry {
  get(key: string): RegistryItem | null;
  keyOf(id: string): string | null;
  size(): number;
  entries(): RegistryEntry[];
  set(key: string, id: string, opts?: { root?: string; name?: string }): void;
  touch(key: string): void;
  noteOutput(id: string): void;
  remove(key: string): string | null;
  removeId(id: string): string | null;
  reconcile(liveIds: readonly string[]): string[];
  makeRoom(key: string): MakeRoomResult;
}

export function createRegistry({
  storage,
  max = MAX_PER_WINDOW,
  now = () => Date.now(),
}: RegistryOptions = {}): Registry {
  const store = storage ?? (typeof window !== "undefined" ? window.sessionStorage : undefined);
  const map = new Map<string, RegistryItem>();
  try {
    const raw = JSON.parse(store?.getItem(STORE_KEY) || "{}");
    for (const [key, item] of Object.entries(raw || {})) {
      const candidate = item as Partial<RegistryItem> | null;
      if (key && candidate && typeof candidate.id === "string" && candidate.id) {
        map.set(key, { ...(candidate as RegistryItem) });
      }
    }
  } catch {
    // 存储里的内容损坏就当没有，不影响启动。
  }
  const save = () => {
    try {
      store?.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(map)));
    } catch {
      // 写入失败（例如隐私模式配额）不影响内存里的状态。
    }
  };
  const keyOfId = (id: string): string | null => {
    for (const [key, item] of map) {
      if (item.id === id) {
        return key;
      }
    }
    return null;
  };
  const idle = (item: RegistryItem): boolean => !(now() - (item.outputAt || 0) < BUSY_MS);
  return {
    get: (key) => (map.has(key) ? { ...map.get(key)! } : null),
    keyOf: keyOfId,
    size: () => map.size,
    entries: () => [...map].map(([key, item]) => Object.assign({ key }, item)),
    set(key, id, { root = "", name = "" } = {}) {
      const old = keyOfId(id);
      if (old && old !== key) {
        map.delete(old);
      }
      map.set(key, { id, root, name, seenAt: now(), outputAt: 0 });
      save();
    },
    touch(key) {
      const item = map.get(key);
      if (item) {
        item.seenAt = now();
        save();
      }
    },
    noteOutput(id) {
      const key = keyOfId(id);
      if (key) {
        map.get(key)!.outputAt = now();
      }
    },
    remove(key) {
      const item = map.get(key);
      if (!item) {
        return null;
      }
      map.delete(key);
      save();
      return item.id;
    },
    removeId(id) {
      const key = keyOfId(id);
      if (key) {
        map.delete(key);
        save();
      }
      return key;
    },
    reconcile(liveIds) {
      const live = new Set((liveIds || []).map(String));
      const dropped: string[] = [];
      for (const [key, item] of map) {
        if (!live.has(item.id)) {
          map.delete(key);
          dropped.push(key);
        }
      }
      if (dropped.length) {
        save();
      }
      return dropped;
    },
    // 给 key 开新终端之前调用：没满 → ok；满了 → 关最久没看的空闲那个；全在跑 → 不关，给提示。
    makeRoom(key) {
      if (map.has(key) || map.size < max) {
        return { ok: true, evict: null, notice: null };
      }
      const victim = [...map]
        .filter(([k, item]) => k !== key && idle(item))
        .toSorted((a, b) => (a[1].seenAt || 0) - (b[1].seenAt || 0))[0];
      if (!victim) {
        return { ok: false, evict: null, notice: TEXT.full };
      }
      const [vKey, vItem] = victim;
      map.delete(vKey);
      save();
      return {
        ok: true,
        evict: { key: vKey, id: vItem.id },
        notice: TEXT.evicted(vItem.name || vKey),
      };
    },
  };
}

// --- 终端现场：去掉控制序列、只记已回车的命令、上报前打码；只报本会话那一个。---

export interface ContextItem {
  sessionId: string;
  key: string;
  root: string;
  initialCwd: string;
  raw: string;
  draft: string;
  command: string;
  exitCode: number | null;
  updatedAt: number;
}

export interface TerminalSnapshot {
  sessionKey: string;
  sessionId: string;
  initialCwd: string;
  command: string;
  output: string;
  exitCode: number | null;
  updatedAt: number;
}

export interface TerminalEventPayload {
  sessionId?: string;
  data?: string;
  exitCode?: number;
}

export interface TerminalContext {
  get(id: string): ContextItem | null;
  adopt(id: string, key: string, root: string, initialCwd: string, buffer?: string): boolean;
  input(id: string, data: string): boolean;
  event(name: string, payload: TerminalEventPayload | undefined): boolean;
  snapshot(key: string, root: string): TerminalSnapshot[];
}

export function createContext({
  max = 12,
  now = () => Date.now(),
}: { max?: number; now?: () => number } = {}): TerminalContext {
  const items = new Map<string, ContextItem>();
  return {
    get: (id) => items.get(id) || null,
    // terminal.open / attach 成功：挂在发起请求那一刻的会话上。切会话不改 key。
    adopt(id, key, root, initialCwd, buffer) {
      if (!id) {
        return false;
      }
      let item = items.get(id);
      if (!item || item.root !== root || item.key !== key) {
        item = {
          sessionId: id,
          key,
          root,
          initialCwd,
          raw: "",
          draft: "",
          command: "",
          exitCode: null,
          updatedAt: 0,
        };
      }
      if (buffer) {
        item.raw = String(buffer).slice(-18000);
        item.updatedAt = now();
      }
      items.set(id, item);
      if (items.size > max) {
        const oldest = items.keys().next().value;
        if (oldest !== undefined) {
          items.delete(oldest);
        }
      }
      return true;
    },
    // 记录已经回车的命令；未提交的输入不发送给模型。
    input(id, data) {
      const item = items.get(id);
      if (!item) {
        return false;
      }
      // oxlint-disable-next-line no-control-regex -- ANSI / control-sequence stripping is intentional
      for (const ch of String(data).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")) {
        if (ch === "\r" || ch === "\n") {
          if (item.draft.trim()) {
            item.command = item.draft.trim().slice(-800);
            item.raw = "";
            item.exitCode = null;
            item.updatedAt = now();
          }
          item.draft = "";
        } else if (ch === "\x7f" || ch === "\b") {
          item.draft = item.draft.slice(0, -1);
        } else if (ch === "\x03" || ch === "\x15") {
          item.draft = "";
        } else if (ch >= " ") {
          item.draft = (item.draft + ch).slice(-2000);
        }
      }
      return true;
    },
    event(name, payload) {
      const item = payload?.sessionId ? items.get(payload.sessionId) : undefined;
      if (!item) {
        return false;
      }
      if (name === "terminal.data" && typeof payload?.data === "string") {
        item.raw = (item.raw + payload.data).slice(-18000);
      } else if (name === "terminal.exit") {
        item.exitCode = Number.isInteger(payload?.exitCode) ? (payload!.exitCode as number) : null;
      } else {
        return false;
      }
      item.updatedAt = now();
      return true;
    },
    snapshot: (key, root) =>
      [...items.values()]
        .filter((t) => t.key === key && t.root === root && t.updatedAt)
        .toSorted((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 1)
        .map((t) => ({
          sessionKey: key,
          sessionId: t.sessionId,
          initialCwd: t.initialCwd,
          command: maskEnv(t.command),
          output: maskEnv(plainText(t.raw)).slice(-6000),
          exitCode: t.exitCode,
          updatedAt: t.updatedAt,
        })),
  };
}

// --- 接线：工作台把网关请求交进来，这里只做「停放 / 接回 / 新开 / 腾位置」的决定。---
// 原生终端面板挂上时读 sessionStorage 的 PANEL_KEY：里面的 id 先 terminal.list 对一遍再 attach，
// 一个都没接上就自己新开一个。所以「挂之前按会话写好 PANEL_KEY」就是「接回本会话那一个 / 给本会话新开」。
// 这里不发按键：cd 只算出文本，由工作台走和人手按键同一条路发出去。

export type RequestFn = (method: string, params: Record<string, unknown>) => Promise<unknown>;

export interface OpenResult {
  ok: boolean;
  notice: string | null;
  ids: string[];
}

export interface PrepareResult {
  plan: "attach" | "none";
  ids: string[];
}

export interface OpenedResult {
  text: string | null;
  refuse: string | null;
}

export interface TerminalOpenedPayload {
  sessionId?: string;
  cwd?: string;
  shell?: string;
}

export interface ControllerOptions {
  request: RequestFn;
  storage?: Storage;
  registry?: Registry;
  nameOf?: (key: string) => string;
}

export interface Controller {
  registry: Registry;
  park(key: string, id: string | null | undefined, root?: string): void;
  prepare(key: string): Promise<PrepareResult>;
  open(key: string): Promise<OpenResult>;
  handoff(ids: string[]): void;
  opened(
    key: string,
    root: string,
    result: TerminalOpenedPayload | null | undefined,
  ): OpenedResult | null;
  noteOutput(id: string): void;
}

export function createController({
  request,
  storage,
  registry,
  nameOf = (key: string) => key,
}: ControllerOptions): Controller {
  const store = storage ?? (typeof window !== "undefined" ? window.sessionStorage : undefined);
  const reg = registry ?? createRegistry({ storage: store });
  const liveIds = async (): Promise<string[]> => {
    const res = (await request("terminal.list", {})) as {
      sessions?: Array<{ sessionId?: unknown }>;
    } | null;
    return (res?.sessions || []).map((s) => String(s?.sessionId || ""));
  };
  return {
    registry: reg,
    // 切走前：记下本会话正在用的那个终端（不关）；没有在线的就从表里拿掉。
    park(key, id, root = "") {
      if (!key) {
        return;
      }
      if (id) {
        reg.set(key, id, { root, name: nameOf(key) });
      } else {
        reg.remove(key);
      }
    },
    // 要显示某会话的终端：表里有且 terminal.list 里还在 → attach；没有 / 已被回收 → none（显示「打开终端」，不自动开）。
    async prepare(key) {
      if (!reg.get(key)) {
        return { plan: "none", ids: [] };
      }
      try {
        reg.reconcile(await liveIds());
      } catch {
        return { plan: "none", ids: [] };
      }
      const item = reg.get(key);
      if (!item) {
        return { plan: "none", ids: [] };
      }
      reg.touch(key);
      return { plan: "attach", ids: [item.id] };
    },
    // 点「打开终端」：满 8 个先关最久没看的空闲那个；全在跑就不开，只给提示。
    async open(key) {
      try {
        reg.reconcile(await liveIds());
      } catch {
        // 列不到现存终端就跳过回收，继续尝试腾位置。
      }
      const room = reg.makeRoom(key);
      if (room.evict) {
        try {
          await request("terminal.close", { sessionId: room.evict.id });
        } catch {
          // 关闭失败不影响腾位置的决定。
        }
      }
      return { ok: room.ok, notice: room.notice, ids: [] };
    },
    // 挂组件前一刻写 PANEL_KEY。
    handoff(ids) {
      try {
        store?.setItem(PANEL_KEY, JSON.stringify(ids || []));
      } catch {
        // 面板交接写入失败不是致命错误。
      }
    },
    // terminal.open 成功：登记在发起时的会话上，并算出进项目文件夹的 cd（cwd 已经是就不发）。
    opened(key, root, result) {
      if (!key || !result?.sessionId) {
        return null;
      }
      reg.set(key, String(result.sessionId), { root, name: nameOf(key) });
      if (!root || result.cwd === root) {
        return { text: null, refuse: null };
      }
      return cdCommand(result.shell, root);
    },
    noteOutput: (id) => reg.noteOutput(id),
  };
}

// --- 面板一侧的状态机：每个会话 checking → mount（接回或新开）/ idle（显示「打开终端」）/ opening。---

export interface SessionOptions {
  request: RequestFn;
  toast?: (msg: string) => void;
  render?: () => void;
  nameOf: (key: string) => string;
  storage?: Storage;
}

export interface SessionViewResult {
  busy: boolean;
  notice: string | null;
}

export interface TerminalSession {
  control: Controller;
  start(key: string): void;
  park(key: string, id: string | null | undefined, root?: string): void;
  want(key: string): void;
  // 返回 null 表示现在就挂组件（PANEL_KEY 已写好）；否则返回 {busy, notice} 给面板画按钮。
  view(key: string): SessionViewResult | null;
}

interface SessionPlan {
  key: string;
  step: "checking" | "opening" | "mount" | "idle";
  ids?: string[];
  notice?: string | null;
}

export function createSession({
  request,
  toast = () => {},
  render = () => {},
  nameOf,
  storage,
}: SessionOptions): TerminalSession {
  const control = createController({ request, storage, nameOf });
  let plan: SessionPlan | null = null;
  let wantKey = "";
  function start(key: string) {
    if (plan?.key === key && plan.step === "opening") {
      return;
    }
    if (wantKey === key) {
      wantKey = "";
    }
    plan = { key, step: "opening" };
    void control.open(key).then((r) => {
      if (plan?.key !== key) {
        return;
      }
      plan = r.ok ? { key, step: "mount", ids: [] } : { key, step: "idle", notice: r.notice };
      if (r.notice) {
        toast(r.notice);
      }
      render();
    });
  }
  return {
    control,
    start,
    park(key, id, root) {
      plan = null;
      control.park(key, id, root);
    },
    // 运行 / 在终端中打开 这类人点出来的动作：本会话还没有终端就当作点了「打开终端」。
    want(key) {
      wantKey = key;
      if (plan?.key === key && plan.step === "idle") {
        start(key);
      }
    },
    view(key) {
      if (plan?.key !== key) {
        plan = { key, step: "checking" };
        void control.prepare(key).then((p) => {
          if (plan?.key !== key) {
            return;
          }
          plan = { key, step: p.plan === "attach" ? "mount" : "idle", ids: p.ids };
          if (wantKey === key && plan.step === "idle") {
            start(key);
          } else {
            render();
          }
        });
      }
      if (plan.step === "mount") {
        control.handoff(plan.ids || []);
        return null;
      }
      return { busy: plan.step !== "idle", notice: plan.notice || null };
    },
  };
}
