/* 环境面板：右侧抽屉。当前项目在哪个文件夹、哪条分支、改了哪些文件、这个会话做出了什么，
 * 项目的「指令」「记忆」、手机连接开关、已启用的连接器和当前分支的 PR。
 * 后台任务和定时任务也在这里（这几个模式里输入框上的胶囊由样式藏掉）。
 * 会改东西的只有四处，都要用户点：手机开关（pinkie.phone.set）、「标记为就绪」（pinkie.pr.markReady）、
 * 「检查挂了自动修」开关（pinkie.pr.autofix）和停掉正在进行的复核（pinkie.reasoning.cancel）。
 * 其余只读，点一行交给工作台、作品库、项目设置、记忆抽屉和设置页打开。 */

import {
  DEEP_THINK_ACTIVE_REVIEW_PHASES,
  deepThinkWorkHeadline,
  deepThinkWorkRows,
  type DeepThinkWorkRow,
  type DeepThinkWorkStatus,
} from "../../pages/chat/deep-think-helpers.ts";
import { envIcon, type EnvIcon } from "./env-icons.ts";

const OPEN_KEY = "pinkie.env-panel.open";
const LIMIT = 30;
// PR 要跑 gh、连接器和手机状态很少变：一分钟问一次就够，别跟着面板的 8 秒走。
const SLOW_MS = 60_000;
// 智能体自己放在工作目录里的文件不算用户的改动。仓库里已跟踪的同名文件照常列。
const AGENT_FILES =
  /^(?:(?:AGENTS|BOOTSTRAP|HEARTBEAT|IDENTITY|MEMORY|SOUL|TOOLS|USER)\.md$|memory\/)/;
const AGENT_STATE = /(?:^|\/)(?:\.openclaw\/|openclaw-workspace-state\.json$)/;

type Request = (method: string, params: Record<string, unknown>, timeout?: number) => unknown;

export interface GitState {
  repo?: boolean;
  top?: string;
  branch?: string;
  upstream?: string;
  ahead?: number;
  behind?: number;
  changes?: { path: string; status: string; staged?: boolean }[];
}

interface Output {
  id: string;
  title: string;
  version?: number | string;
}

interface Binding {
  root: string;
  name?: string;
}

interface Phone {
  available?: boolean;
  enabled?: boolean;
  screen?: boolean;
}

interface Pr {
  number: number;
  title: string;
  url?: string;
  state?: string;
  isDraft?: boolean;
  additions?: number;
  deletions?: number;
  statusCheckRollup?: { conclusion?: string; state?: string }[];
}

// 后端给了这一项才画开关；老版本的后端没有。
interface AutoFix {
  on?: boolean;
  max?: number;
  note?: string;
}

interface Host {
  __laolaoSidebar?: { gwRequest?: Request };
  __pinkieWorkbench?: { show?: () => unknown; diff?: (path: string) => unknown };
  PinkieArtifacts?: {
    openViewer?: (id: string, options: { v?: number | string }) => unknown;
    openProjectSettings?: (name: string, folder?: string) => unknown;
  };
  __clekkMemoryUI?: { open?: () => unknown };
}

export function installEnvPanel(win: Window = window): {
  refresh: () => Promise<void>;
  dispose: () => void;
} {
  const doc = win.document;
  const host = win as unknown as Host;
  let git: GitState | null = null;
  let outputs: Output[] = [];
  let binding: Binding | null = null;
  let connectors: string[] = [];
  let phone: Phone | null = null;
  let pr: Pr | null = null;
  let autoFix: AutoFix | null = null;
  let slowAt = 0;
  let work: DeepThinkWorkStatus | null = null;
  let crons: { name: string; next: number }[] = [];
  let actionError = "";
  let shownKey = "";
  let failed = false;
  let timer = 0;

  const node = (tag: string, className: string, text?: string) => {
    const element = doc.createElement(tag);
    element.className = className;
    if (text !== undefined) {
      element.textContent = text;
    }
    return element;
  };

  const toggle = node("button", "pk-env-toggle", "环境") as HTMLButtonElement;
  toggle.type = "button";
  const panel = node("aside", "pk-env");
  panel.setAttribute("aria-label", "环境");
  panel.hidden = true;

  const sessionKey = () => new URL(win.location.href).searchParams.get("session") || "";
  const inProject = () => doc.documentElement.dataset["laolaoMode"] === "project";
  // 所有模式都有；页面还没认出是什么模式时先不放。
  const available = () => Boolean(doc.documentElement.dataset["laolaoMode"]);
  const wanted = () => win.localStorage.getItem(OPEN_KEY) === "1";

  const row = (label: string, value: string, onClick?: () => void, icon?: EnvIcon) => {
    const element = node(onClick ? "button" : "div", "pk-env__row");
    if (onClick) {
      (element as HTMLButtonElement).type = "button";
      element.addEventListener("click", onClick);
    }
    element.title = value;
    if (icon) {
      // 有图标的行不再写字段名：图标认得出，字段名留给读屏和悬停。
      if (label) {
        element.title = `${label}：${value}`;
      }
      element.append(envIcon(doc, icon));
    } else if (label) {
      element.append(node("span", "pk-env__label", label));
    }
    element.append(node("span", "pk-env__value", value));
    return element;
  };

  // 工作台关着时差异会开在看不见的地方：先让它显示出来。看到了才收起面板，打不开就留着说一声。
  async function openChange(path: string): Promise<void> {
    const workbench = host["__pinkieWorkbench"];
    failed = false;
    try {
      if (!workbench?.diff || !(await workbench.show?.())) {
        throw new Error("workbench unavailable");
      }
      await workbench.diff(path);
      if (!panel.hidden) {
        onToggle();
      }
    } catch {
      failed = true;
      render();
    }
  }

  const projectName = (bound: Binding) =>
    bound.name || bound.root.split(/[\\/]/).findLast(Boolean) || bound.root;

  const openSettings = () => {
    if (binding) {
      void host.PinkieArtifacts?.openProjectSettings?.(projectName(binding), binding.root);
    }
  };

  // 绑了项目文件夹的，项目那一行带齿轮，点开项目设置。
  function projectRow(name: string): HTMLElement {
    if (!binding || !host.PinkieArtifacts?.openProjectSettings) {
      return row("项目", name, undefined, "project");
    }
    const element = row("项目", name, openSettings, "project");
    const gear = envIcon(doc, "settings");
    gear.classList.add("pk-env__gear");
    element.append(gear);
    return element;
  }

  const toggleRow = (
    label: string,
    icon: EnvIcon,
    on: boolean,
    change: Record<string, boolean>,
  ) => {
    const element = row("", label, () => void act("pinkie.phone.set", change), icon);
    element.setAttribute("role", "switch");
    element.setAttribute("aria-checked", String(on));
    element.append(node("span", "pk-env__switch"));
    return element;
  };

  async function act(method: string, params: Record<string, unknown>): Promise<void> {
    actionError = "";
    try {
      await host["__laolaoSidebar"]?.gwRequest?.(method, params, 60_000);
    } catch (error) {
      actionError = error instanceof Error ? error.message : "操作没有完成";
    }
    slowAt = 0;
    await refresh();
  }

  function prCard(current: Pr): HTMLElement {
    const card = node("div", "pk-env__pr");
    const url = current.url || "";
    const repo = url.match(/github\.com\/[^/]+\/([^/]+)\/pull\//)?.[1] ?? "";
    const checks = current.statusCheckRollup ?? [];
    const passed = checks.filter((check) =>
      ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(
        (check.conclusion || check.state || "").toUpperCase(),
      ),
    ).length;
    const title = row(
      "",
      current.title,
      url ? () => void win.open(url, "_blank", "noopener") : undefined,
      "pr",
    );
    const meta = node("div", "pk-env__meta");
    meta.append(
      node("span", "", `${repo} #${current.number}`),
      node("span", "pk-env__add", `+${current.additions ?? 0}`),
      node("span", "pk-env__del", `−${current.deletions ?? 0}`),
    );
    if (checks.length) {
      meta.append(node("span", "pk-env__checks", `检查 ${passed}/${checks.length}`));
    }
    card.append(title, meta);
    if (current.isDraft && current.state === "OPEN") {
      const ready = node("button", "pk-env__ready", "标记为就绪") as HTMLButtonElement;
      ready.type = "button";
      ready.addEventListener("click", () => {
        ready.disabled = true;
        void act("pinkie.pr.markReady", { sessionKey: sessionKey(), number: current.number });
      });
      card.append(ready);
    }
    if (autoFix && current.state === "OPEN") {
      card.append(...autoFixRows(current, autoFix));
    }
    return card;
  }

  function autoFixRows(current: Pr, state: AutoFix): HTMLElement[] {
    const on = state.on === true;
    const toggle = row(
      "",
      "检查挂了自动修",
      () => {
        (toggle as HTMLButtonElement).disabled = true;
        void act("pinkie.pr.autofix", {
          sessionKey: sessionKey(),
          number: current.number,
          on: !on,
        });
      },
      "task",
    );
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-checked", String(on));
    toggle.append(node("span", "pk-env__switch"));
    const hint =
      state.note ||
      (on ? `检查没过时让碧琪修好再推到这个分支，最多 ${state.max ?? 3} 次。` : "");
    return hint ? [toggle, node("div", "pk-env__hint", hint)] : [toggle];
  }

  // 指令按项目文件夹存，没绑定文件夹的会话不给这一行；记忆按模式和项目分开，抽屉自己认。
  function projectRows(): HTMLElement[] {
    const rows: HTMLElement[] = [];
    if (binding && host.PinkieArtifacts?.openProjectSettings) {
      rows.push(row("", "指令", openSettings, "instructions"));
    }
    if (host["__clekkMemoryUI"]?.open) {
      rows.push(row("", "记忆", () => void host["__clekkMemoryUI"]?.open?.(), "memory"));
    }
    if (phone?.available) {
      rows.push(
        toggleRow("手机连接", "phone", phone.enabled === true, { enabled: !phone.enabled }),
      );
      if (phone.enabled) {
        rows.push(
          toggleRow("手机看屏幕", "screen", phone.screen === true, { screen: !phone.screen }),
        );
      }
    }
    return rows;
  }

  const section = (title: string, rows: HTMLElement[], empty: string) => {
    const element = node("section", "pk-env__section");
    element.append(node("h3", "pk-env__title", title));
    element.append(...(rows.length ? rows.slice(0, LIMIT) : [node("div", "pk-env__empty", empty)]));
    if (rows.length > LIMIT) {
      element.append(node("div", "pk-env__empty", `还有 ${rows.length - LIMIT} 个`));
    }
    return element;
  };

  function changeSection(): HTMLElement {
    const changes = (git?.changes ?? []).filter(
      (change) =>
        !AGENT_STATE.test(change.path) && !(change.status === "U" && AGENT_FILES.test(change.path)),
    );
    const changed = section(
      changes.length ? `改动 ${changes.length}` : "改动",
      changes.map((change) => row(change.status, change.path, () => void openChange(change.path))),
      "没有改动",
    );
    if (failed) {
      const error = node("div", "pk-env__empty", "打不开这个改动");
      error.setAttribute("role", "alert");
      changed.querySelector("h3")?.after(error);
    }
    if (pr) {
      changed.querySelector("h3")?.after(prCard(pr));
    }
    return changed;
  }

  const span = (ms: number) => {
    const minutes = Math.max(0, Math.round(ms / 60_000));
    if (minutes < 1) {
      return "不到 1 分钟";
    }
    return minutes < 60
      ? `${minutes} 分钟`
      : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`;
  };

  const running = (rows: DeepThinkWorkRow[]) => rows.filter((item) => item.state === "running");

  const activeReview = () => {
    const review = work?.reasoning as { phase?: string; requestId?: string } | null | undefined;
    return review && DEEP_THINK_ACTIVE_REVIEW_PHASES.has(String(review.phase)) ? review : null;
  };

  // 在跑的逐条列出，跑完的只报个数；定时任务写还有多久运行。
  function taskSection(): HTMLElement | null {
    const all = deepThinkWorkRows(work);
    const live = running(all);
    const rows = live.map((item) => {
      const label = String(item.summary || item.title);
      const element = row("", label, undefined, "task");
      const started = Number(item.startedAt);
      if (started > 0) {
        element.append(node("span", "pk-env__time", span(Date.now() - started)));
      }
      return element;
    });
    const review = activeReview();
    if (review) {
      // 复核有时一条任务行都没有（正在分派、汇总）：照样写出进行到哪，并且能停。
      if (!live.length) {
        rows.push(row("", deepThinkWorkHeadline(work, all), undefined, "task"));
      }
      rows.push(
        row("", "停止复核", () => {
          const params = { sessionKey: sessionKey(), requestId: review.requestId ?? "" };
          doc.dispatchEvent(new CustomEvent("pinkie:reasoning-cancel", { detail: params }));
          void act("pinkie.reasoning.cancel", params);
        }),
      );
    }
    for (const job of crons) {
      const element = row("", job.name, undefined, "clock");
      element.append(node("span", "pk-env__time", `${span(job.next - Date.now())}后`));
      rows.push(element);
    }
    const ended = all.length - live.length;
    if (ended) {
      const broken = all.filter((item) => /fail|error/i.test(String(item.state))).length;
      const element = node("div", "pk-env__empty", `${ended} 个已结束`);
      if (broken) {
        element.append(node("span", "pk-env__del", ` · ${broken} 个失败`));
      }
      rows.push(element);
    }
    return rows.length ? section("后台任务", rows, "") : null;
  }

  function badge(): void {
    const count = running(deepThinkWorkRows(work)).length || (activeReview() ? 1 : 0);
    toggle.textContent = count ? `环境 · ${count} 个在跑` : "环境";
  }

  async function refreshWork(): Promise<void> {
    const key = sessionKey();
    const request = host["__laolaoSidebar"]?.gwRequest;
    if (!key || !request || doc.hidden || !available()) {
      return;
    }
    const status = await Promise.resolve()
      .then(() => request("pinkie.work.status", { sessionKey: key }, 8000))
      .then(
        (value) => value as DeepThinkWorkStatus,
        () => null,
      );
    if (key !== sessionKey()) {
      return;
    }
    work = status;
    badge();
    if (!panel.hidden && key === shownKey) {
      render();
    }
  }

  function render(): void {
    const sections: HTMLElement[] = [];
    if (git?.repo) {
      const top = git.top || "";
      const name = top.split(/[\\/]/).findLast(Boolean) || top;
      const drift = [git.ahead ? `↑${git.ahead}` : "", git.behind ? `↓${git.behind}` : ""]
        .filter(Boolean)
        .join(" ");
      sections.push(
        section(
          "环境",
          [
            projectRow(name),
            row("目录", top, undefined, "folder"),
            row(
              "分支",
              [git.branch || "HEAD", drift].filter(Boolean).join(" "),
              undefined,
              "branch",
            ),
            ...(git.upstream ? [row("远端", git.upstream, undefined, "remote")] : []),
            ...projectRows(),
          ],
          "",
        ),
      );
    } else {
      // 唠嗑、想法这类没有项目文件夹的会话：有什么列什么，不写占位的话。只有项目模式要说清楚为什么没有。
      const rows = projectRows();
      if (inProject()) {
        sections.push(section("环境", rows, git ? "不是 git 仓库" : "读不到项目"));
      } else if (rows.length) {
        sections.push(section("环境", rows, ""));
      }
    }
    if (connectors.length) {
      sections.push(
        section(
          "连接器",
          connectors.map((name) =>
            row(
              "",
              name,
              () =>
                doc.querySelector<HTMLElement>('a.sidebar-footer-icon[href$="config"]')?.click(),
              "connector",
            ),
          ),
          "",
        ),
      );
    }
    const tasks = taskSection();
    if (tasks) {
      sections.push(tasks);
    }
    if (outputs.length || git?.repo || inProject()) {
      sections.push(
        section(
          outputs.length ? `输出 ${outputs.length}` : "输出",
          outputs.map((output) =>
            row(
              "",
              output.title,
              () => void host.PinkieArtifacts?.openViewer?.(output.id, { v: output.version }),
              "output",
            ),
          ),
          "还没有",
        ),
      );
    }
    if (git?.repo) {
      sections.push(changeSection());
    }
    if (actionError) {
      const error = node("div", "pk-env__empty", actionError);
      error.setAttribute("role", "alert");
      sections.unshift(error);
    }
    panel.replaceChildren(...sections);
  }

  async function refresh(): Promise<void> {
    const key = sessionKey();
    const request = host["__laolaoSidebar"]?.gwRequest;
    // 窗口在后台时不跑 git，回到前台再补一次。
    if (panel.hidden || doc.hidden || !key || !request) {
      return;
    }
    if (key !== shownKey) {
      shownKey = key;
      git = null;
      outputs = [];
      binding = null;
      pr = null;
      autoFix = null;
      connectors = [];
      phone = null;
      slowAt = 0;
      work = null;
      crons = [];
      actionError = "";
      failed = false;
      panel.replaceChildren();
    }
    const ask = async (method: string, params: Record<string, unknown>) => {
      try {
        return (await request(method, params, 15_000)) as Record<string, unknown>;
      } catch {
        return null;
      }
    };
    const [status, list, bound] = await Promise.all([
      ask("pinkie.fs.git", { sessionKey: key }),
      ask("pinkie.artifacts.list", { sessionKey: key, mode: "all", limit: 200 }),
      ask("pinkie.project.bind", { key }),
    ]);
    // 等回来时已经换了会话或收起了：这份结果不画。
    if (key !== sessionKey() || panel.hidden) {
      return;
    }
    if (Date.now() - slowAt >= SLOW_MS) {
      slowAt = Date.now();
      void refreshSlow(key, ask);
    }
    git = status && status["ok"] !== false ? (status as GitState) : null;
    outputs = Array.isArray(list?.["items"]) ? (list["items"] as Output[]) : [];
    const found = bound?.["binding"] as Binding | null | undefined;
    binding = found?.root ? found : null;
    render();
    await refreshWork();
  }

  // 慢的单独问：gh 可能要好几秒，别让面板其它内容跟着等。
  async function refreshSlow(
    key: string,
    ask: (
      method: string,
      params: Record<string, unknown>,
    ) => Promise<Record<string, unknown> | null>,
  ): Promise<void> {
    const [status, list, link] = await Promise.all([
      ask("pinkie.pr.status", { sessionKey: key }),
      ask("pinkie.connectors.list", {}),
      ask("pinkie.phone.status", {}),
    ]);
    const cron = await ask("cron.list", {});
    if (key !== sessionKey() || panel.hidden) {
      return;
    }
    const current = status?.["current"] as Pr | null | undefined;
    pr = current?.number ? current : null;
    autoFix = (status?.["autofix"] as AutoFix | undefined) ?? null;
    const servers = Array.isArray(list?.["servers"])
      ? (list["servers"] as { name?: string; enabled?: boolean }[])
      : [];
    connectors = servers.flatMap((server) => (server.name && server.enabled ? [server.name] : []));
    phone = link as Phone | null;
    const jobs = Array.isArray(cron?.["jobs"])
      ? (cron["jobs"] as { name?: string; enabled?: boolean; state?: { nextRunAtMs?: number } }[])
      : [];
    crons = jobs
      .flatMap((job) =>
        job.name && job.enabled !== false && job.state?.nextRunAtMs
          ? [{ name: job.name, next: job.state.nextRunAtMs }]
          : [],
      )
      .toSorted((a, b) => a.next - b.next)
      .slice(0, 3);
    render();
  }

  function sync(): void {
    const on = available();
    toggle.hidden = !on;
    panel.hidden = !on || !wanted();
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    win.clearInterval(timer);
    if (!panel.hidden) {
      timer = win.setInterval(() => void refresh(), 8000);
      void refresh();
    }
  }

  const onToggle = () => {
    win.localStorage.setItem(OPEN_KEY, wanted() ? "0" : "1");
    failed = false;
    sync();
  };
  const onEvent = (event: Event) => {
    const detail = (event as CustomEvent<{ event?: string; payload?: { state?: string } }>).detail;
    if (detail?.event === "chat" && detail.payload?.state === "final") {
      void refresh();
    }
  };
  const onVisible = () => void refresh();
  // 面板收着时也看一眼在跑几个，按钮上写出来。
  const idle = win.setInterval(() => {
    if (panel.hidden) {
      void refreshWork();
    }
  }, 8000);
  // 窄窗口或工作台开着时面板盖着内容：点别处就收起。宽窗口对话已经让开，留着。
  const onOutside = (event: Event) => {
    const target = event.target as Element;
    if (
      !panel.hidden &&
      (win.innerWidth < 1200 || doc.documentElement.dataset["pinkieWb"] === "on") &&
      !target.closest?.(".pinkie-art-viewer") &&
      !panel.contains(target) &&
      !toggle.contains(target)
    ) {
      onToggle();
    }
  };
  doc.addEventListener("pointerdown", onOutside);
  doc.addEventListener("visibilitychange", onVisible);
  toggle.addEventListener("click", onToggle);
  win.addEventListener("laolao:modechange", sync);
  win.addEventListener("pinkie:session-selected", sync);
  win.addEventListener("pinkie:gateway-event", onEvent);
  doc.body.append(toggle, panel);
  sync();

  return {
    refresh,
    dispose() {
      win.clearInterval(timer);
      win.clearInterval(idle);
      win.removeEventListener("laolao:modechange", sync);
      win.removeEventListener("pinkie:session-selected", sync);
      win.removeEventListener("pinkie:gateway-event", onEvent);
      doc.removeEventListener("visibilitychange", onVisible);
      doc.removeEventListener("pointerdown", onOutside);
      toggle.remove();
      panel.remove();
    },
  };
}
