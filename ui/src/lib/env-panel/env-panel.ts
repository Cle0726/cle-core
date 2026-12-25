/* 环境面板：右侧抽屉。当前项目在哪个文件夹、哪条分支、改了哪些文件、这个会话做出了什么，
 * 以及项目的「指令」和「记忆」入口。面板自己只读：数据来自 pinkie.fs.git、pinkie.artifacts.list 和
 * pinkie.project.bind（不带路径就是查绑定），点一行交给工作台、作品库、项目设置和记忆抽屉打开。 */

const MODES = new Set(["project", "learning", "unrestricted"]);
const OPEN_KEY = "pinkie.env-panel.open";
const LIMIT = 30;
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
  const available = () => MODES.has(doc.documentElement.dataset["laolaoMode"] || "");
  const wanted = () => win.localStorage.getItem(OPEN_KEY) === "1";

  const row = (label: string, value: string, onClick?: () => void) => {
    const element = node(onClick ? "button" : "div", "pk-env__row");
    if (onClick) {
      (element as HTMLButtonElement).type = "button";
      element.addEventListener("click", onClick);
    }
    element.title = value;
    if (label) {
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

  // 指令按项目文件夹存，没绑定文件夹的会话不给这一行；记忆按模式和项目分开，抽屉自己认。
  function projectRows(): HTMLElement[] {
    const rows: HTMLElement[] = [];
    const bound = binding;
    if (bound && host.PinkieArtifacts?.openProjectSettings) {
      const name = bound.name || bound.root.split(/[\\/]/).findLast(Boolean) || bound.root;
      rows.push(
        row("", "指令", () => void host.PinkieArtifacts?.openProjectSettings?.(name, bound.root)),
      );
    }
    if (host["__clekkMemoryUI"]?.open) {
      rows.push(row("", "记忆", () => void host["__clekkMemoryUI"]?.open?.()));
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
            row("项目", name),
            row("目录", top),
            row("分支", [git.branch || "HEAD", drift].filter(Boolean).join(" ")),
            row("远端", git.upstream || "没有远端"),
            ...projectRows(),
          ],
          "",
        ),
      );
      const changes = (git.changes ?? []).filter(
        (change) =>
          !AGENT_STATE.test(change.path) &&
          !(change.status === "U" && AGENT_FILES.test(change.path)),
      );
      const changed = section(
        changes.length ? `改动 ${changes.length}` : "改动",
        changes.map((change) =>
          row(change.status, change.path, () => void openChange(change.path)),
        ),
        "没有改动",
      );
      if (failed) {
        const error = node("div", "pk-env__empty", "打不开这个改动");
        error.setAttribute("role", "alert");
        changed.querySelector("h3")?.after(error);
      }
      sections.push(changed);
    } else {
      const environment = section("环境", [], git ? "不是 git 仓库" : "读不到项目");
      environment.append(...projectRows());
      sections.push(environment);
    }
    sections.push(
      section(
        outputs.length ? `输出 ${outputs.length}` : "输出",
        outputs.map((output) =>
          row(
            "",
            output.title,
            () => void host.PinkieArtifacts?.openViewer?.(output.id, { v: output.version }),
          ),
        ),
        "还没有",
      ),
    );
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
    git = status && status["ok"] !== false ? (status as GitState) : null;
    outputs = Array.isArray(list?.["items"]) ? (list["items"] as Output[]) : [];
    const found = bound?.["binding"] as Binding | null | undefined;
    binding = found?.root ? found : null;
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
