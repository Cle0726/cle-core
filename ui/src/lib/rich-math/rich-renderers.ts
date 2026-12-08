import {
  createEl,
  createRichShell,
  hashRichKey,
  makeTableSortable,
  markRichFailure,
  renderRichUI,
} from "./rich-ui-card.ts";

export interface RichRenderersDeps {
  win: Window & Record<string, unknown>;
  doc: Document;
  send: (text: string, origin?: Element | null) => Promise<void>;
  request: (method: string, params?: Record<string, unknown>, timeout?: number) => Promise<unknown>;
}

export interface RichRenderers {
  hash: (s: string) => string;
  shell: (kind: string, src: string, wrapper: HTMLElement) => HTMLElement;
  fail: (box: HTMLElement, msg: string) => void;
  renderUI: (box: HTMLElement, spec: Record<string, unknown>, key: string) => void;
  renderChart: (box: HTMLElement, src: string) => Promise<void>;
  renderMermaid: (box: HTMLElement, src: string) => Promise<void>;
  renderApp: (box: HTMLElement, src: string, wrapper: HTMLElement) => Promise<void>;
  renderMath: (nodes: HTMLElement[]) => Promise<void>;
  sortable: (table: HTMLTableElement) => void;
  resetMermaidTheme: () => void;
  retheme: () => void;
  dispose: () => void;
}

interface AppEntry {
  box: HTMLElement;
  frame: HTMLIFrameElement;
  id: string;
  token: string;
  lastHeight?: string;
}
interface ChartHelpers {
  el: (tag: string, cls?: string, text?: string | null) => HTMLElement;
  script: (src: string) => Promise<void>;
  css: (href: string) => void;
  toast: (m: string) => void;
  chartSrc: string;
  cssHref: string;
}
interface ChartModule {
  renderChart: (box: HTMLElement, src: string, helpers: ChartHelpers) => Promise<void>;
}
interface MermaidApi {
  initialize: (config: Record<string, unknown>) => void;
  parse: (src: string) => Promise<unknown>;
  render: (id: string, src: string) => Promise<{ svg: string }>;
}
interface KatexApi {
  render: (tex: string, el: HTMLElement, options: Record<string, unknown>) => void;
}

const PALETTE = {
  day: ["#2f7bff", "#e94f91", "#c9821a", "#16956f", "#7a5cff", "#1aa3a3"],
  night: ["#8ec0ff", "#ff8fbf", "#ffc56b", "#6fdcb5", "#b8a4ff", "#6ad8d8"],
} as const;

const ICON = {
  app: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6.4 5.2v5.6L11 8z" fill="currentColor"/></svg>',
  restart:
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M3.2 2.4v2.8H6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  full: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  shrink:
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  code: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
} as const;
type IconName = keyof typeof ICON;

const MERMAID_VARS = {
  night: {
    darkMode: true,
    background: "transparent",
    primaryColor: "#1f2540",
    primaryBorderColor: "#8ec0ff",
    primaryTextColor: "#ece3e8",
    secondaryColor: "#2a1f31",
    tertiaryColor: "#1d1a26",
    lineColor: "#7d7894",
    textColor: "#ece3e8",
    edgeLabelBackground: "#1b1622",
    clusterBkg: "#1d1a26",
    clusterBorder: "#3a3450",
  },
  day: {
    darkMode: false,
    background: "transparent",
    primaryColor: "#eef4ff",
    primaryBorderColor: "#2f7bff",
    primaryTextColor: "#2a2233",
    secondaryColor: "#fdeef5",
    tertiaryColor: "#f7f4f9",
    lineColor: "#9a93ad",
    textColor: "#2a2233",
    edgeLabelBackground: "#fbf8fc",
    clusterBkg: "#f7f4f9",
    clusterBorder: "#ddd6e6",
  },
} as const;

export function createRichRenderers(deps: RichRenderersDeps): RichRenderers {
  const { win, doc, request } = deps;
  const el = (tag: string, cls?: string, text?: string | null): HTMLElement =>
    createEl(doc, tag, cls, text);
  const asset = (p: string): string => {
    const fn = win["__pinkieAsset"];
    return typeof fn === "function" ? String((fn as (p: string) => unknown)(p)) : p;
  };
  const night = (): boolean => doc.documentElement.hasAttribute("data-pinkie-night");
  const themeOf = (): "day" | "night" => (night() ? "night" : "day");
  const toast = (m: string): void => {
    const fn = win["__laolaoToast"];
    try {
      if (typeof fn === "function") {
        (fn as (m: string) => void)(m);
      }
    } catch {
      /* 提示失败不影响渲染 */
    }
  };
  const VENDOR = {
    chart: asset("./laolao-vendor-chart.js"),
    mermaid: asset("./laolao-vendor-mermaid.js"),
    katex: asset("./laolao-katex/katex.min.js"),
    katexCss: asset("./laolao-katex/katex.min.css"),
    mhchem: asset("./laolao-katex/mhchem.min.js"),
  };

  /* ── 按需加载 ── */
  const loading = new Map<string, Promise<void>>();
  const script = (src: string): Promise<void> => {
    const hit = loading.get(src);
    if (hit) {
      return hit;
    }
    const pending = new Promise<void>((ok, fail) => {
      const s = doc.createElement("script");
      s.src = src;
      s.async = true;
      s.addEventListener("load", () => {
        ok();
      });
      s.addEventListener("error", () => {
        loading.delete(src);
        fail(new Error(`加载失败：${src}`));
      });
      doc.head.append(s);
    });
    loading.set(src, pending);
    return pending;
  };
  const css = (href: string): void => {
    for (const l of doc.querySelectorAll<HTMLLinkElement>("link[data-pk-css]")) {
      if (l.dataset["pkCss"] === href) {
        return;
      }
    }
    const l = doc.createElement("link");
    l.rel = "stylesheet";
    l.href = href;
    l.dataset["pkCss"] = href;
    doc.head.append(l);
  };

  /* ── ```chart ── */
  let chartMod: Promise<ChartModule> | null = null;
  const renderChart = async (box: HTMLElement, src: string): Promise<void> => {
    chartMod ??= (
      import(
        /* @vite-ignore */ new URL(asset("./laolao-rich-chart.js"), doc.baseURI).href
      ) as Promise<ChartModule>
    ).catch((e: unknown) => {
      chartMod = null;
      throw e;
    });
    const mod = await chartMod;
    await mod.renderChart(box, src, {
      el,
      script,
      css,
      toast,
      chartSrc: VENDOR.chart,
      cssHref: asset("./laolao-rich-chart.css"),
    });
  };

  /* ── ```mermaid ── */
  let mermaidSeq = 0;
  let mermaidTheme = "";
  const renderMermaid = async (box: HTMLElement, src: string): Promise<void> => {
    await script(VENDOR.mermaid);
    if (!box.isConnected) {
      return;
    }
    const m = win["mermaid"] as MermaidApi;
    const theme = themeOf();
    if (mermaidTheme !== theme) {
      // C.le. 配色：蓝框浅底的节点、柔和的连线；思维导图各分支依次用调色板里的颜色
      const vars: Record<string, string | boolean> = { ...MERMAID_VARS[theme] };
      const label = theme === "night" ? "#0f1424" : "#ffffff";
      PALETTE[theme].forEach((c, i) => {
        vars[`cScale${i}`] = c;
        vars[`cScaleLabel${i}`] = label;
        vars[`cScale${i + 6}`] = c;
        vars[`cScaleLabel${i + 6}`] = label;
      });
      m.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "base",
        themeVariables: {
          ...vars,
          fontFamily: '-apple-system, "PingFang SC", sans-serif',
          fontSize: "14px",
        },
        flowchart: { curve: "basis", padding: 12 },
        mindmap: { padding: 14 },
      });
      mermaidTheme = theme;
    }
    await m.parse(src); // 先校验：写错了直接抛错，不在页面上留下错误图
    mermaidSeq += 1;
    const id = `pk-mermaid-${mermaidSeq}`;
    let svg: string;
    try {
      ({ svg } = await m.render(id, src));
    } finally {
      doc.getElementById(`d${id}`)?.remove();
    }
    if (!box.isConnected) {
      return;
    }
    const wrap = el("div", "pk-mermaid");
    wrap.innerHTML = svg;
    box.append(wrap);
    // 横着很长的图别硬缩到气泡宽度——按可读的大小放，左右滑动看
    const svgEl = wrap.querySelector("svg");
    const vb = svgEl?.viewBox?.baseVal;
    win.requestAnimationFrame(() => {
      const avail = wrap.clientWidth;
      if (svgEl && vb && avail && vb.width > avail * 1.25) {
        svgEl.style.maxWidth = "none";
        svgEl.style.width = `${Math.round(Math.min(vb.width, avail * 2.2))}px`;
        wrap.classList.add("is-wide");
      }
    });
  };

  /* ── ```app：聊天里能直接玩的小应用 ── */
  const appFrames = new Set<HTMLElement>();
  const apps = new WeakMap<HTMLElement, AppEntry>();
  let fullBox: HTMLElement | null = null;
  const iconButton = (icon: IconName, label: string, onClick: () => void): HTMLButtonElement => {
    const b = doc.createElement("button");
    b.className = "pk-app__tool";
    b.type = "button";
    b.innerHTML = ICON[icon];
    b.title = label;
    b.setAttribute("aria-label", label);
    b.addEventListener("click", onClick);
    return b;
  };
  const setFull = (box: HTMLElement, on: boolean): void => {
    if (on && fullBox && fullBox !== box) {
      setFull(fullBox, false);
    }
    const app = apps.get(box);
    if (app) {
      if (on) {
        app.lastHeight = app.lastHeight ?? (app.frame.style.height || undefined);
        app.frame.style.removeProperty("height");
      } else if (app.lastHeight) {
        app.frame.style.height = app.lastHeight;
      }
    }
    box.classList.toggle("is-full", on);
    doc.documentElement.classList.toggle("pk-app-full", on);
    const btn = box.querySelector<HTMLElement>("[data-pk-full]");
    if (btn) {
      btn.innerHTML = ICON[on ? "shrink" : "full"];
      btn.title = on ? "还原" : "全屏";
      btn.setAttribute("aria-label", btn.title);
    }
    fullBox = on ? box : null;
    doc.querySelector(".pk-app__scrim")?.remove();
    if (on) {
      const scrim = el("div", "pk-app__scrim");
      scrim.addEventListener("click", () => {
        setFull(box, false);
      });
      box.before(scrim);
      box.querySelector<HTMLElement>(".pk-app__frame")?.focus();
    }
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && fullBox) {
      e.stopPropagation();
      setFull(fullBox, false);
    }
  };
  doc.addEventListener("keydown", onKey, true);
  const sessionFor = (box: HTMLElement): string =>
    box.closest<HTMLElement>("[data-session-key]")?.dataset["sessionKey"] ?? "";

  const renderApp = async (box: HTMLElement, src: string, wrapper: HTMLElement): Promise<void> => {
    const parsed = new DOMParser().parseFromString(src, "text/html");
    const named = (parsed.querySelector("title")?.textContent ?? "").trim().slice(0, 60);
    const title = named || "小应用";
    box.querySelector(".pk-rich__tools")?.remove();
    const bar = el("div", "pk-app__bar");
    const name = el("div", "pk-app__name");
    const glyph = el("span", "pk-app__glyph");
    glyph.innerHTML = ICON.app;
    name.append(glyph, el("b", "", title));
    if (named) {
      name.append(el("span", "pk-app__kind", "小应用"));
    }
    const tools = el("div", "pk-app__tools");
    bar.append(name, tools);
    const stage = el("div", "pk-app__stage");
    const loader = el("div", "pk-app__loading");
    loader.append(el("i"), el("span", "", "正在搭起来…"));
    stage.append(loader);
    box.append(bar, stage);

    const result = (await request("pinkie.rich.app.put", {
      sessionKey: sessionFor(box),
      html: src,
    })) as Record<string, unknown> | null;
    if (!box.isConnected) {
      return;
    }
    const base = result?.["url"];
    if (typeof base !== "string") {
      throw new Error("小应用没有拿到地址");
    }
    const url = (): string => `${base}&theme=${themeOf()}`;
    const frame = doc.createElement("iframe");
    frame.className = "pk-app__frame";
    frame.title = title;
    frame.setAttribute("sandbox", "allow-scripts");
    frame.referrerPolicy = "no-referrer";
    frame.style.colorScheme = night() ? "dark" : "light";
    frame.src = url();
    frame.addEventListener("load", () => {
      loader.remove();
      box.classList.add("is-ready");
    });
    const source = iconButton("code", "源码", () => {
      const show = wrapper.hasAttribute("data-pk-hidden");
      wrapper.toggleAttribute("data-pk-hidden", !show);
      source.setAttribute("aria-pressed", String(show));
    });
    const full = iconButton("full", "全屏", () => {
      setFull(box, !box.classList.contains("is-full"));
    });
    full.dataset["pkFull"] = "";
    const restart = iconButton("restart", "重新开始", () => {
      box.classList.remove("is-ready");
      frame.src = `${url()}&r=${Date.now()}`;
    });
    tools.append(restart, full, source);
    apps.set(box, {
      box,
      frame,
      id: String(result?.["id"] ?? ""),
      token: String(result?.["token"] ?? ""),
    });
    appFrames.add(box);
    stage.append(frame);
  };
  const liveApps = function* (): Generator<AppEntry> {
    for (const box of appFrames) {
      const app = apps.get(box);
      if (!box.isConnected || !app) {
        appFrames.delete(box);
        continue;
      }
      yield app;
    }
  };
  const onMessage = (event: MessageEvent<unknown>): void => {
    const data = event.data;
    if (!data || typeof data !== "object") {
      return;
    }
    const d = data as Record<string, unknown>;
    const height = d["height"];
    if (d["type"] !== "pinkie-app-size" || typeof height !== "number" || !Number.isFinite(height)) {
      return;
    }
    for (const app of liveApps()) {
      if (
        event.source === app.frame.contentWindow &&
        d["id"] === app.id &&
        d["token"] === app.token
      ) {
        const nextHeight = `${Math.round(Math.max(96, Math.min(720, height)))}px`;
        app.lastHeight = nextHeight;
        if (!app.box.classList.contains("is-full")) {
          app.frame.style.height = nextHeight;
        }
      }
    }
  };
  win.addEventListener("message", onMessage);
  const retheme = (): void => {
    for (const { frame } of liveApps()) {
      frame.style.colorScheme = night() ? "dark" : "light";
      frame.contentWindow?.postMessage({ type: "pinkie-app-theme", night: night() }, "*");
    }
  };

  /* ── 公式 ── */
  const renderMath = async (nodes: HTMLElement[]): Promise<void> => {
    try {
      css(VENDOR.katexCss);
      await script(VENDOR.katex);
      await script(VENDOR.mhchem).catch(() => undefined);
    } catch (e) {
      console.warn("[laolao-rich] katex", e);
      return;
    }
    const katex = win["katex"] as KatexApi;
    for (const n of nodes) {
      if (n.hasAttribute("data-pk-done")) {
        continue;
      }
      const tex = n.getAttribute("data-pk-tex") ?? n.textContent ?? "";
      n.setAttribute("data-pk-tex", tex);
      try {
        const displayMode =
          n.classList.contains("pk-math--block") || n.classList.contains("pk-math--display");
        katex.render(tex, n, {
          displayMode,
          throwOnError: false,
          strict: "ignore",
          trust: false,
          output: "htmlAndMathml",
        });
        n.setAttribute("data-pk-done", "");
      } catch {
        n.classList.add("is-error");
      }
    }
  };

  return {
    hash: (s) => hashRichKey(s),
    shell: (kind, _src, wrapper) => createRichShell(doc, kind, wrapper),
    fail: (box, msg) => {
      markRichFailure(doc, box, msg);
    },
    renderUI: (box, spec, key) => {
      renderRichUI({ win, doc, send: deps.send }, box, spec, key);
    },
    renderChart,
    renderMermaid,
    renderApp,
    renderMath,
    sortable: (table) => {
      makeTableSortable(table);
    },
    resetMermaidTheme: () => {
      mermaidTheme = "";
    },
    retheme,
    dispose: () => {
      win.removeEventListener("message", onMessage);
      doc.removeEventListener("keydown", onKey, true);
      if (fullBox) {
        setFull(fullBox, false);
      }
      appFrames.clear();
    },
  };
}
