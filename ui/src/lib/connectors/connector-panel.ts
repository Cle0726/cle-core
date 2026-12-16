/**
 * 连接器面板：把用户自己的账号和资料接给碧琪。
 *
 * 由 laolao-capabilities.js 的 connectorPanel 移植而来。文档、请求和原生文件夹选择
 * 全部从 deps 注入，模块内部不读写任何 window 全局。
 */

export type ConnectorRequestFn = (
  name: string,
  params?: Record<string, unknown>,
  timeout?: number,
) => Promise<unknown>;

/** 打开原生文件夹选择；返回选中的绝对路径，取消时返回空。 */
export type ConnectorFolderPicker = (currentPath: string) => Promise<string | null | undefined>;

export interface ConnectorPanelDeps {
  doc: Document;
  request: ConnectorRequestFn;
  /** 不提供时「选择…」只把光标放回路径输入框。 */
  pickFolder?: ConnectorFolderPicker;
  /** 设置页公共样式的类名前缀，默认 SETTINGS_CLASS_PREFIX。 */
  classPrefix?: string;
}

export interface ConnectorPanelHandle {
  mount(parent: Element): void;
  dispose(): void;
}

export const SETTINGS_CLASS_PREFIX = "pk-settings__";

const PANEL_ID = "pinkie-connectors";
const SLOW_REQUEST_MS = 70_000;
const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

type RecipeKind = "token" | "oauth" | "folder" | "custom";

interface Recipe {
  id: string;
  title: string;
  text: string;
  kind: RecipeKind;
  mark?: string;
  svg?: string;
}

const FOLDER_SVG =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 5.5a2 2 0 0 1 2-2h3.3l1.8 2h5.9a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
const PLUG_SVG =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 2.5v4M13 2.5v4M5 6.5h10v3a5 5 0 0 1-10 0zM10 14.5v3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const CUSTOM_RECIPE: Recipe = {
  id: "custom",
  title: "其他服务",
  svg: PLUG_SVG,
  text: "填服务地址接入",
  kind: "custom",
};

export const RECIPES: readonly Recipe[] = [
  { id: "github", title: "GitHub", mark: "GH", text: "查仓库、议题和代码", kind: "token" },
  { id: "notion", title: "Notion", mark: "N", text: "读写你授权的页面", kind: "oauth" },
  { id: "files", title: "本地资料夹", svg: FOLDER_SVG, text: "只读打开一个文件夹", kind: "folder" },
  CUSTOM_RECIPE,
];

const CUSTOM_MODES: ReadonlyArray<readonly [string, string]> = [
  ["remote", "远程服务"],
  ["local", "本地命令"],
];

/* ── 网关返回值：一律当 unknown 收进来，逐字段收窄 ── */

type JsonRecord = Record<string, unknown>;

interface CatalogItem {
  id: string;
  source: string | undefined;
  config: JsonRecord;
}

interface ServerEntry {
  name: string;
  enabled: boolean;
  auth: string | undefined;
  url: string | undefined;
  command: string | undefined;
}

type ProbeState = { ok: true; tools: number } | { ok: false };

interface ProbeOutcome {
  tools: number | null;
  diagnosticCount: number;
  messages: string[];
}

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

function parseCatalog(value: unknown): CatalogItem[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const items: CatalogItem[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue;
    }
    const id = asString(entry.id);
    if (!id || !isRecord(entry.config)) {
      continue;
    }
    items.push({
      id,
      source: asString(entry.source),
      config: entry.config,
    });
  }
  return items;
}

function parseServers(value: unknown): ServerEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const entries: ServerEntry[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue;
    }
    const name = asString(entry.name);
    if (!name) {
      continue;
    }
    entries.push({
      name,
      enabled: Boolean(entry.enabled),
      auth: asString(entry.auth),
      url: asString(entry.url),
      command: asString(entry.command),
    });
  }
  return entries;
}

function parseProbe(value: unknown, name: string): ProbeOutcome {
  const result = isRecord(value) ? value : {};
  const states = isRecord(result.servers) ? result.servers : {};
  const state = states[name];
  const diagnostics = Array.isArray(result.diagnostics) ? result.diagnostics : [];
  const messages = diagnostics
    .map((d) => (isRecord(d) ? asString(d.message) : undefined))
    .filter((m): m is string => Boolean(m));
  let tools: number | null = null;
  if (state) {
    tools = isRecord(state) && typeof state.tools === "number" ? state.tools : 0;
  }
  return { tools, diagnosticCount: diagnostics.length, messages };
}

function parseLogin(value: unknown): { authorized: boolean; url: string | undefined } {
  const result = isRecord(value) ? value : {};
  return { authorized: Boolean(result.authorized), url: asString(result.url) };
}

/* ── 名称 ── */

const recipeOf = (server: ServerEntry): Recipe =>
  RECIPES.find((r) => r.id === server.name.replace(/-\d+$/, "")) ?? CUSTOM_RECIPE;

function nameStem(config: JsonRecord): string {
  const url = asString(config.url);
  if (url) {
    try {
      const host = new URL(url).hostname.split(".").slice(-2, -1)[0];
      if (host) {
        return host;
      }
    } catch {
      // 地址解析不了就退回按命令起名。
    }
  }
  const command = asString(config.command);
  if (!command) {
    return "";
  }
  return (
    command
      .replace(/\.(cmd|exe|bat)$/i, "")
      .split(/[\\/]/)
      .pop() ?? ""
  );
}

function connectorName(recipe: Recipe, config: JsonRecord, typed: string): string {
  if (typed) {
    if (!NAME_PATTERN.test(typed)) {
      throw new Error("名称请用 1–64 个字母、数字、短横线或下划线。");
    }
    return typed;
  }
  if (recipe.kind !== "custom") {
    return recipe.id;
  }
  const base = (nameStem(config) || "service")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 40);
  return base || "service";
}

/* ── 状态行 ── */

type StatusKind = "" | "busy" | "ok" | "error";

function say(target: HTMLElement, message: string, kind: StatusKind = ""): void {
  target.textContent = message;
  target.dataset.state = kind;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function attempt<A extends unknown[]>(
  target: HTMLElement,
  fn: (...args: A) => Promise<void>,
  busy = "正在处理…",
): (...args: A) => Promise<void> {
  return async (...args) => {
    say(target, busy, "busy");
    try {
      await fn(...args);
    } catch (error) {
      say(target, errorMessage(error, "没有完成，再试一次。"), "error");
    }
  };
}

/* ── 和设置页一致的小零件 ── */

type ButtonKind = "" | "small" | "primary";

function createKit(doc: Document, prefix: string, signal: AbortSignal) {
  function node<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls = "",
    text = "",
  ): HTMLElementTagNameMap[K] {
    const el = doc.createElement(tag);
    if (cls) {
      el.className = cls;
    }
    if (text) {
      el.textContent = text;
    }
    return el;
  }

  function guardClick(b: HTMLButtonElement, fn: () => unknown): void {
    b.addEventListener(
      "click",
      async () => {
        if (b.disabled) {
          return;
        }
        b.disabled = true;
        try {
          await fn();
        } finally {
          b.disabled = false;
        }
      },
      { signal },
    );
  }

  function button(label: string, fn: () => unknown, kind: ButtonKind = ""): HTMLButtonElement {
    const cls = `${prefix}button${kind ? ` ${prefix}button--${kind}` : ""}`;
    const b = node("button", cls, label);
    b.type = "button";
    guardClick(b, fn);
    return b;
  }

  function textButton(label: string, fn: () => unknown): HTMLButtonElement {
    const b = node("button", "pk-cap__link", label);
    b.type = "button";
    guardClick(b, fn);
    return b;
  }

  function choices(
    parent: Element,
    entries: ReadonlyArray<readonly [string, string]>,
    value: string,
    onPick: (id: string) => void,
  ): void {
    const wrap = node("div", `${prefix}segments ${prefix}segments--wrap pk-cap__choices`);
    parent.append(wrap);
    let current = value;
    const buttons: HTMLButtonElement[] = [];
    const paint = (): void => {
      for (const b of buttons) {
        const on = b.dataset.id === current;
        b.classList.toggle("is-selected", on);
        b.setAttribute("aria-pressed", String(on));
      }
    };
    for (const [id, label] of entries) {
      const b = node("button", `${prefix}choice`);
      b.type = "button";
      b.dataset.id = id;
      b.append(node("span", "", label));
      b.addEventListener(
        "click",
        () => {
          current = id;
          paint();
          onPick(id);
        },
        { signal },
      );
      wrap.append(b);
      buttons.push(b);
    }
    paint();
  }

  function line(parent: Element, title: string, hint = ""): HTMLDivElement {
    const row = node("div", "pk-cap__line");
    parent.append(row);
    const label = node("div", "pk-cap__line-label");
    label.append(node("span", "", title));
    if (hint) {
      label.append(node("small", "", hint));
    }
    const body = node("div", "pk-cap__line-body");
    row.append(label, body);
    return body;
  }

  function textInput(
    parent: Element,
    type: "text" | "password" | "url",
    placeholder = "",
  ): HTMLInputElement {
    const i = node("input", "pk-cap__input pk-cap__mono");
    i.type = type;
    i.value = "";
    if (placeholder) {
      i.placeholder = placeholder;
    }
    parent.append(i);
    return i;
  }

  function textArea(parent: Element, placeholder: string, rows: number): HTMLTextAreaElement {
    const i = node("textarea", "pk-cap__input pk-cap__mono");
    i.rows = rows;
    i.value = "";
    if (placeholder) {
      i.placeholder = placeholder;
    }
    parent.append(i);
    return i;
  }

  function card(parent: Element, icon: string, title: string, hint: string): HTMLElement {
    const s = node("section", `${prefix}card pk-cap`);
    const h = node("header", `${prefix}card-header`);
    const ic = node("span", `${prefix}icon`, icon);
    ic.setAttribute("aria-hidden", "true");
    h.append(ic, node("h3", `${prefix}card-title`, title));
    s.append(h, node("p", `${prefix}card-hint`, hint));
    parent.append(s);
    return s;
  }

  function status(parent: Element): HTMLParagraphElement {
    const n = node("p", `${prefix}status pk-cap__status`);
    n.setAttribute("aria-live", "polite");
    parent.append(n);
    return n;
  }

  function confirmInline(row: Element, text: string, yes: string, onYes: () => unknown): void {
    row.querySelector(".pk-cap__confirm")?.remove();
    const box = node("div", "pk-cap__confirm");
    box.append(node("span", "", text));
    const no = textButton("算了", () => box.remove());
    box.append(button(yes, onYes, "small"), no);
    row.append(box);
    no.focus();
  }

  function toggle(
    on: boolean,
    label: string,
    fn: (next: boolean) => Promise<void>,
  ): HTMLButtonElement {
    const t = node("button", "pk-cap__switch");
    t.type = "button";
    t.setAttribute("role", "switch");
    t.setAttribute("aria-checked", String(on));
    t.setAttribute("aria-label", label);
    t.append(node("i"));
    guardClick(t, () => fn(!on));
    return t;
  }

  function tile(recipe: Recipe): HTMLSpanElement {
    const t = node("span", `pk-tile pk-tile--${recipe.id}`);
    t.setAttribute("aria-hidden", "true");
    // svg 只来自本模块里的常量，不是外部输入。
    if (recipe.svg) {
      t.innerHTML = recipe.svg;
    } else {
      t.textContent = recipe.mark ?? "";
    }
    return t;
  }

  return {
    node,
    button,
    textButton,
    choices,
    line,
    textInput,
    textArea,
    card,
    status,
    confirmInline,
    toggle,
    tile,
  };
}

/* ── 面板 ── */

interface SheetForm {
  focusTarget(): HTMLElement | null;
  readConfig(item: CatalogItem | undefined): JsonRecord;
  typedName(): string;
  clearSecrets(): void;
}

export function createConnectorPanel(deps: ConnectorPanelDeps): ConnectorPanelHandle {
  const { doc, request } = deps;
  const prefix = deps.classPrefix ?? SETTINGS_CLASS_PREFIX;
  let mounted: { root: HTMLElement; controller: AbortController } | null = null;

  function build(parent: Element, signal: AbortSignal): HTMLElement {
    const kit = createKit(doc, prefix, signal);
    const { node, button, textButton, choices, line, textInput, textArea, card, status } = kit;
    const { confirmInline, toggle, tile } = kit;

    const box = card(
      parent,
      "🔌",
      "连接器",
      "把你自己的账号和资料接给碧琪，她就能直接去查、去读。密钥只存在这台电脑上。",
    );
    box.id = PANEL_ID;
    const list = node("div", "pk-cap__list");
    const grid = node("div", "pk-cap__grid");
    const sheet = node("div", "pk-cap__sheet");
    const out = status(box);
    sheet.hidden = true;

    let catalog: CatalogItem[] = [];
    let loadId = 0;
    let servers: ServerEntry[] = [];
    const probed = new Map<string, ProbeState>();
    const recipeButtons = new Map<string, HTMLButtonElement>();
    const rows = new Map<string, HTMLElement>();

    function uniqueName(base: string): string {
      let name = base;
      let i = 2;
      while (servers.some((s) => s.name === name)) {
        name = `${base}-${i++}`;
      }
      return name;
    }

    function markSelected(id: string | null): void {
      for (const [recipeId, b] of recipeButtons) {
        b.classList.toggle("is-selected", recipeId === id);
      }
    }

    function closeSheet(): void {
      sheet.hidden = true;
      markSelected(null);
    }

    async function chooseFolder(field: HTMLInputElement): Promise<void> {
      const picker = deps.pickFolder;
      if (!picker) {
        field.focus();
        return;
      }
      let path: string | null | undefined;
      try {
        path = await picker(field.value.trim());
      } catch {
        path = null;
      }
      if (path && path.startsWith("/")) {
        field.value = path;
      } else {
        field.focus();
      }
    }

    function catalogConfig(item: CatalogItem | undefined): JsonRecord {
      if (!item) {
        throw new Error("列表还没读到，稍等再试。");
      }
      return structuredClone(item.config);
    }

    function tokenForm(source: string | undefined): SheetForm {
      const body = line(sheet, "访问令牌", "在 GitHub 设置里生成");
      const token = textInput(body, "password", "ghp_… 或 github_pat_…");
      token.autocomplete = "new-password";
      if (source) {
        const a = node("a", "pk-cap__source", "怎么生成令牌 ↗");
        a.href = source;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        body.append(a);
      }
      return {
        focusTarget: () => token,
        readConfig: (item) => {
          const config = catalogConfig(item);
          const value = token.value.trim();
          if (!value) {
            throw new Error("贴一下你的 GitHub 令牌。");
          }
          config.headers = { Authorization: `Bearer ${value}` };
          return config;
        },
        typedName: () => "",
        clearSecrets: () => {
          token.value = "";
        },
      };
    }

    function oauthForm(): SheetForm {
      sheet.append(
        node(
          "p",
          "pk-cap__note",
          "点「接入」后会打开 Notion 的登录页，你选好要给碧琪看的页面，再把页面给的授权码贴回来就行。",
        ),
      );
      return {
        focusTarget: () => null,
        readConfig: (item) => catalogConfig(item),
        typedName: () => "",
        clearSecrets: () => {},
      };
    }

    function folderForm(): SheetForm {
      const body = line(sheet, "哪个文件夹", "碧琪只能读，不会改");
      const row = node("div", "pk-cap__inline");
      body.append(row);
      const folder = textInput(row, "text", "/Users/…/Documents/资料");
      folder.classList.remove("pk-cap__mono");
      row.append(button("选择…", () => chooseFolder(folder), "small"));
      return {
        focusTarget: () => folder,
        readConfig: (item) => {
          const config = catalogConfig(item);
          const path = folder.value.trim();
          if (!path.startsWith("/")) {
            throw new Error("选一个文件夹，或者贴完整路径。");
          }
          config.args = [...asStrings(config.args), path];
          return config;
        },
        typedName: () => "",
        clearSecrets: () => {},
      };
    }

    function customForm(): SheetForm {
      const fields = node("div", "pk-cap__fields");
      sheet.append(fields);
      let mode = "remote";
      let serverName: HTMLInputElement | null = null;
      let local: {
        command: HTMLInputElement;
        args: HTMLInputElement;
        env: HTMLTextAreaElement;
      } | null = null;
      let remote: { url: HTMLInputElement; auth: HTMLInputElement } | null = null;

      const paintFields = (): void => {
        fields.replaceChildren();
        serverName = textInput(line(fields, "名称", "不填就按命令或域名起名"), "text", "my-tools");
        if (mode === "local") {
          remote = null;
          local = {
            command: textInput(line(fields, "启动命令"), "text", "npx"),
            args: textInput(line(fields, "参数", "按空格分开"), "text"),
            env: textArea(line(fields, "环境变量", "一行一个 KEY=VALUE"), "", 3),
          };
        } else {
          local = null;
          const url = textInput(
            line(fields, "服务地址", "以 https:// 开头"),
            "url",
            "https://example.com/…",
          );
          const auth = textInput(line(fields, "访问令牌", "没有就不填"), "password");
          auth.autocomplete = "new-password";
          remote = { url, auth };
        }
      };

      choices(line(sheet, "接入方式"), CUSTOM_MODES, mode, (id) => {
        mode = id;
        paintFields();
      });
      paintFields();

      const more = node("details", "pk-cap__more");
      more.append(node("summary", "", "用一段配置接入（高级）"));
      const json = textArea(more, '{"command":"npx","args":["-y","…"]}', 4);
      sheet.append(more);

      function readLocal(fieldsNow: NonNullable<typeof local>): JsonRecord {
        const command = fieldsNow.command.value.trim();
        if (!command) {
          throw new Error("填一下启动命令。");
        }
        const argText = fieldsNow.args.value.trim();
        const config: JsonRecord = { command, args: argText ? argText.split(/\s+/) : [] };
        const pairs = fieldsNow.env.value
          .split("\n")
          .map((row) => row.trim())
          .filter(Boolean)
          .map((row): [string, string] => {
            const i = row.indexOf("=");
            if (i < 1) {
              throw new Error("环境变量一行一个，写成 KEY=VALUE。");
            }
            return [row.slice(0, i).trim(), row.slice(i + 1).trim()];
          });
        if (pairs.length) {
          config.env = Object.fromEntries(pairs);
        }
        return config;
      }

      function readRemote(fieldsNow: NonNullable<typeof remote>): JsonRecord {
        const url = fieldsNow.url.value.trim();
        if (!/^https?:\/\//.test(url)) {
          throw new Error("填一下服务地址。");
        }
        const config: JsonRecord = { url, transport: "streamable-http" };
        const auth = fieldsNow.auth.value.trim();
        if (auth) {
          config.headers = { Authorization: `Bearer ${auth}` };
        }
        return config;
      }

      return {
        focusTarget: () => remote?.url ?? local?.command ?? null,
        readConfig: () => {
          const raw = json.value.trim();
          if (raw) {
            let parsed: unknown;
            try {
              parsed = JSON.parse(raw);
            } catch {
              throw new Error("这段配置不是有效的 JSON。");
            }
            if (!isRecord(parsed)) {
              throw new Error("这段配置不是有效的 JSON。");
            }
            return parsed;
          }
          if (local) {
            return readLocal(local);
          }
          if (remote) {
            return readRemote(remote);
          }
          throw new Error("填一下服务地址。");
        },
        typedName: () => serverName?.value.trim() ?? "",
        clearSecrets: () => {
          if (remote) {
            remote.auth.value = "";
          }
        },
      };
    }

    function openSheet(recipe: Recipe): void {
      markSelected(recipe.id);
      sheet.replaceChildren();
      const head = node("div", "pk-cap__sheet-head");
      head.append(tile(recipe), node("b", "", `接入 ${recipe.title}`));
      sheet.append(head);
      const s = status(sheet);
      const actions = node("div", "pk-cap__actions");
      const currentItem = () => catalog.find((c) => c.id === recipe.id);
      const form =
        recipe.kind === "token"
          ? tokenForm(currentItem()?.source)
          : recipe.kind === "oauth"
            ? oauthForm()
            : recipe.kind === "folder"
              ? folderForm()
              : customForm();

      const connect = button(
        "接入",
        attempt(
          s,
          async () => {
            const config = form.readConfig(currentItem());
            const name = uniqueName(connectorName(recipe, config, form.typedName()));
            await request("pinkie.connectors.add", { name, config });
            form.clearSecrets();
            await load();
            closeSheet();
            say(out, `接好了「${recipe.title}」，新开的对话里碧琪就能用。`, "ok");
            const server = servers.find((x) => x.name === name);
            if (server?.auth === "oauth") {
              rows.get(name)?.querySelector<HTMLButtonElement>("[data-login]")?.click();
            }
          },
          "正在接入…",
        ),
        "primary",
      );
      actions.append(connect, textButton("取消", closeSheet));
      sheet.append(actions);
      sheet.hidden = false;
      (form.focusTarget() ?? connect).focus();
    }

    function serverState(server: ServerEntry): [string, string] {
      if (!server.enabled) {
        return ["off", "已暂停"];
      }
      const probe = probed.get(server.name);
      if (!probe) {
        return ["idle", "还没测试"];
      }
      return probe.ok ? ["on", `能用 · ${probe.tools} 个功能`] : ["bad", "连不上"];
    }

    function loginButton(server: ServerEntry, row: HTMLElement): HTMLButtonElement {
      const login = textButton(
        "登录授权",
        attempt(
          out,
          async () => {
            const result = parseLogin(
              await request("pinkie.connectors.login", { name: server.name }, SLOW_REQUEST_MS),
            );
            row.querySelector(".pk-conn__oauth")?.remove();
            if (result.authorized) {
              say(out, "已经授权过了，点「测试」看看。", "ok");
              return;
            }
            if (!result.url || !result.url.startsWith("https://")) {
              throw new Error("没拿到登录页面，稍后再试。");
            }
            const o = node("div", "pk-conn__oauth");
            const a = node("a", `${prefix}button ${prefix}button--primary`, "打开登录页 ↗");
            a.href = result.url;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            const code = textInput(o, "text", "登录后页面给的授权码");
            o.prepend(a);
            o.append(
              button(
                "完成",
                attempt(
                  out,
                  async () => {
                    const verified = parseLogin(
                      await request(
                        "pinkie.connectors.login",
                        { name: server.name, code: code.value.trim() },
                        SLOW_REQUEST_MS,
                      ),
                    );
                    if (!verified.authorized) {
                      throw new Error("授权还没完成，检查一下授权码。");
                    }
                    o.remove();
                    say(out, "授权好了，点「测试」看看。", "ok");
                  },
                  "正在确认…",
                ),
                "small",
              ),
            );
            row.append(o);
            say(out, "在打开的页面里登录，再把授权码贴回来。");
          },
          "正在打开登录…",
        ),
      );
      login.dataset.login = "";
      return login;
    }

    function serverRow(server: ServerEntry): HTMLElement {
      const recipe = recipeOf(server);
      const r = node("article", "pk-conn");
      r.dataset.name = server.name;
      const main = node("div", "pk-conn__main");
      const [stateId, stateText] = serverState(server);
      const head = node("div", "pk-conn__head");
      head.append(node("strong", "", server.name === recipe.id ? recipe.title : server.name));
      const dot = node("span", "pk-conn__state", stateText);
      dot.dataset.state = stateId;
      head.append(dot);
      main.append(head, node("small", "pk-conn__meta", server.url || server.command || ""));

      const ops = node("div", "pk-job__ops");
      const test = textButton(
        "测试",
        attempt(
          out,
          async () => {
            const outcome = parseProbe(
              await request("pinkie.connectors.test", { name: server.name }, SLOW_REQUEST_MS),
              server.name,
            );
            if (outcome.tools === null || outcome.diagnosticCount > 0) {
              probed.set(server.name, { ok: false });
              renderList();
              throw new Error(outcome.messages.join("；") || "连不上，检查一下地址和授权。");
            }
            probed.set(server.name, { ok: true, tools: outcome.tools });
            renderList();
            say(out, `「${server.name}」能用，有 ${outcome.tools} 个功能。`, "ok");
          },
          "正在连接…",
        ),
      );
      ops.append(test);
      if (server.auth === "oauth") {
        ops.append(loginButton(server, r));
      }
      ops.append(
        textButton("移除", () =>
          confirmInline(
            r,
            `移除「${server.name}」？碧琪以后就用不了它了。`,
            "移除",
            attempt(out, async () => {
              await request("pinkie.connectors.remove", { name: server.name });
              await load();
              say(out, "移除了。", "ok");
            }),
          ),
        ),
      );
      main.append(ops);

      const sw = toggle(
        server.enabled,
        `${server.enabled ? "暂停" : "启用"}「${server.name}」`,
        attempt(out, async (on: boolean) => {
          await request("pinkie.connectors.setEnabled", { name: server.name, enabled: on });
          await load();
          say(out, on ? "已启用，新开的对话里生效。" : "已暂停。", "ok");
        }),
      );
      r.append(tile(recipe), main, sw);
      return r;
    }

    function renderList(): void {
      if (signal.aborted) {
        return;
      }
      rows.clear();
      list.replaceChildren(
        ...servers.map((server) => {
          const row = serverRow(server);
          rows.set(server.name, row);
          return row;
        }),
      );
      for (const [id, b] of recipeButtons) {
        b.querySelector(".pk-cap__recipe-tag")?.remove();
        const has = id !== CUSTOM_RECIPE.id && servers.some((s) => recipeOf(s).id === id);
        if (has) {
          b.append(node("span", "pk-cap__recipe-tag", "已接入"));
        }
      }
    }

    async function load(): Promise<void> {
      // Do not submit an old recipe during/after a failed refresh, or revive it
      // if an earlier list request completes after the latest one.
      const id = ++loadId;
      catalog = [];
      const result = await request("pinkie.connectors.list");
      if (signal.aborted || id !== loadId) {
        return;
      }
      const data = isRecord(result) ? result : {};
      catalog = parseCatalog(data.catalog);
      servers = parseServers(data.servers);
      renderList();
    }

    const label = node("p", "pk-cap__sub", "可以接入");
    for (const recipe of RECIPES) {
      const b = node("button", "pk-cap__recipe");
      b.type = "button";
      b.dataset.id = recipe.id;
      const copy = node("span", "pk-cap__recipe-copy");
      copy.append(node("b", "", recipe.title), node("small", "", recipe.text));
      b.append(tile(recipe), copy);
      b.addEventListener("click", () => openSheet(recipe), { signal });
      recipeButtons.set(recipe.id, b);
      grid.append(b);
    }
    box.append(list, label, grid, sheet, out);

    load().catch((error: unknown) => {
      if (!signal.aborted) {
        say(out, errorMessage(error, "没有完成，再试一次。"), "error");
      }
    });
    return box;
  }

  function dispose(): void {
    if (!mounted) {
      return;
    }
    mounted.controller.abort();
    mounted.root.remove();
    mounted = null;
  }

  function mount(parent: Element): void {
    if (parent.querySelector(`#${PANEL_ID}`)) {
      return;
    }
    dispose();
    const controller = new AbortController();
    mounted = { root: build(parent, controller.signal), controller };
  }

  return { mount, dispose };
}
