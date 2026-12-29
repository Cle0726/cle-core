/* C.le. 对话小节导航条（Metre minimap）—— 时间线缩略条（小节线）的 typed 模块。
 *
 * 对话区右边一条竖着的细谱：每条提问是一根小节线（第 N 小节），按它在整段对话里的位置排开；
 * 一段浅框是此刻屏幕上看得到的那一段，正在读的那一小节是钴蓝。
 * 点一根小节线跳到那一条提问（瞬时滚动），焦点在小节线上时 ↑ / ↓ / Home / End 在小节之间走。
 * 少于 3 条提问、对话不用滚、首页、外部引擎台、窄窗工作台在「代码」页时整条不出。
 * 只读页面上已经画出来的对话：不调网关、不开定时器循环、不开 DOM 观察器、不挂全局命名空间。
 * 所有环境能力（document / window / pane / raf / domWatch / 计时器）都从 deps 注入，
 * 模块加载零副作用。 */

export const MIN = 3;
export const READ_AT = 0.3;
export const GAP = 3;
export const W = 18;
export const NEED = W + 8;
export const EXTRA = 30;
export const CLIP = 40;

export interface LayoutInput {
  tops: readonly number[];
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  length: number;
}

export interface LayoutBand {
  top: number;
  height: number;
}

export interface LayoutResult {
  ticks: number[];
  current: number;
  band: LayoutBand;
}

export interface MetreMinimapDomWatch {
  watch(
    selector: string,
    callback: () => void,
    options: { immediate: boolean; always: boolean },
  ): unknown;
  unwatch?(selector: string, callback: () => void): unknown;
}

export interface MetreMinimapDeps {
  document: Document;
  window: Window;
  pane: () => Element | null;
  raf: (callback: () => void) => number;
  domWatch?: MetreMinimapDomWatch | null;
  setTimeout: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (handle: ReturnType<typeof setTimeout>) => void;
}

export function clip(text: string | null | undefined, n = CLIP): string {
  const chars = [
    ...String(text || "")
      .replace(/\s+/g, " ")
      .trim(),
  ];
  return chars.length > n ? chars.slice(0, n).join("") + "…" : chars.join("");
}

export function label(text: string | null | undefined, index: number): string {
  const clipped = clip(text);
  return `第 ${index + 1} 小节` + (clipped ? ` · ${clipped}` : "");
}

// 纯计算：每条提问在缩略条上的位置、正在读哪一小节、看得到的那一段。
// tops：每条提问在可滚动内容里的位置（px）；length：缩略条可用的高度。
export function layout({
  tops,
  scrollTop,
  clientHeight,
  scrollHeight,
  length,
}: LayoutInput): LayoutResult {
  const total = Math.max(scrollHeight, clientHeight, 1);
  const span = Math.max(0, Math.round(length));
  const y = (v: number): number => Math.round(Math.min(1, Math.max(0, v / total)) * span);
  const ticks: number[] = [];
  for (const top of tops) {
    const floor = ticks.length ? ticks[ticks.length - 1] + GAP : 0;
    ticks.push(Math.min(span, Math.max(y(top), floor)));
  }
  let current = tops.length ? 0 : -1;
  if (tops.length && scrollTop + clientHeight >= total - 2) {
    current = tops.length - 1; // 读到底了：最后一小节
  } else {
    tops.forEach((top, i) => {
      if (top <= scrollTop + clientHeight * READ_AT) {
        current = i;
      }
    });
  }
  const bandTop = y(scrollTop);
  return {
    ticks,
    current,
    band: { top: bandTop, height: Math.max(6, y(scrollTop + clientHeight) - bandTop) },
  };
}

export interface MetreMinimap {
  layout: typeof layout;
  label: typeof label;
  paint: () => void;
  schedule: () => void;
  jump: (index: number) => boolean;
  attach: () => void;
  detach: () => void;
  remove: () => void;
}

export function createMetreMinimap(deps: MetreMinimapDeps): MetreMinimap {
  const root = deps.document.documentElement;
  const isMetre = (): boolean => root.getAttribute("data-laolao-mode") === "metre";
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls: string,
  ): HTMLElementTagNameMap[K] => {
    const node = deps.document.createElement(tag);
    node.className = cls;
    return node;
  };

  // ---------- 画 ----------
  let rail: HTMLElement | null = null;
  let band: HTMLElement | null = null;
  let list: HTMLElement | null = null;
  let groups: HTMLElement[] = [];
  let last = "";
  const hooked = new WeakSet<Element>();
  const flashes = new WeakMap<Element, ReturnType<typeof setTimeout>>();

  function remove(): void {
    rail?.remove();
    rail = band = list = null;
    groups = [];
    last = "";
    if (root.dataset.pkMmap) {
      delete root.dataset.pkMmap;
    }
  }

  function blocked(): boolean {
    const d = root.dataset;
    return (
      d.laolaoStartupHome === "1" ||
      d.pkEngine === "on" ||
      (d.pkWbNarrow === "1" && d.pkWbView === "code")
    );
  }

  const userGroups = (inner: Element): HTMLElement[] =>
    [...inner.querySelectorAll<HTMLElement>(".chat-group.user")].filter(
      (g) => !g.closest(".pinkie-session-cards") && g.getClientRects().length,
    );

  const textOf = (g: Element): string =>
    g.querySelector(".chat-bubble[data-message-text]")?.getAttribute("data-message-text") ||
    g.textContent ||
    "";

  function build(): void {
    rail = el("nav", "pk-mmap");
    rail.setAttribute("aria-label", "对话小节：点一根小节线跳到那一条提问");
    band = el("div", "pk-mmap__band");
    band.setAttribute("aria-hidden", "true");
    list = el("div", "pk-mmap__ticks");
    rail.append(band, list);
    rail.addEventListener("click", onClick);
    rail.addEventListener("keydown", onKey);
    deps.document.body.append(rail);
  }

  // Keep each tick attached to its question, not its position in the rendered
  // history window. A removed question must not leave its button actionable.
  function syncTicks(container: HTMLElement, found: HTMLElement[]): void {
    const previous = new Map(groups.map((group, i) => [group, container.children[i]]));
    const ticks = found.map((group) => {
      const tick = previous.get(group);
      if (tick) {
        previous.delete(group);
        return tick;
      }
      const button = el("button", "pk-mmap__tick");
      button.type = "button";
      return button;
    });
    for (const stale of previous.values()) {
      stale?.remove();
    }
    // Reorder siblings around the focused tick: moving that node with
    // insertBefore would blur it, even if it survives the update.
    const active = deps.document.activeElement;
    let before: Element | null = null;
    for (let i = ticks.length - 1; i >= 0; i--) {
      const tick = ticks[i];
      if (tick !== active && (tick.parentNode !== container || tick.nextSibling !== before)) {
        container.insertBefore(tick, before);
      }
      before = tick;
    }
  }

  function paint(): void {
    if (!isMetre()) {
      if (rail || root.dataset.pkMmap) {
        remove();
      }
      return;
    }
    const p = deps.pane();
    const thread = p?.querySelector(".chat-thread") ?? null;
    const inner = thread?.querySelector(".chat-thread-inner") ?? null;
    if (blocked() || !inner || !thread || !thread.getClientRects().length) {
      if (rail || root.dataset.pkMmap) {
        remove();
      }
      return;
    }
    if (!hooked.has(thread)) {
      hooked.add(thread);
      thread.addEventListener("scroll", schedule, { passive: true });
    }
    const found = userGroups(inner);
    if (found.length < MIN || thread.scrollHeight <= thread.clientHeight + 4) {
      if (rail || root.dataset.pkMmap) {
        remove();
      }
      return;
    }

    const box = thread.getBoundingClientRect();
    const right = box.left + thread.clientLeft + thread.clientWidth; // 滚动条左边
    // 放得下吗：按「没让位时」的空隙算，让过位以后不会来回跳
    const tight = root.dataset.pkMmap === "tight";
    const natural = right - inner.getBoundingClientRect().right - (tight ? EXTRA : 0);
    if (natural < NEED !== tight) {
      if (tight) {
        delete root.dataset.pkMmap;
      } else {
        root.dataset.pkMmap = "tight";
      }
      schedule();
      return;
    }

    let top0 = box.top + thread.clientTop + 12;
    // 右上角的「环境」键浮在对话区上面：从它下面起，别让头几根小节线压在它底下
    const env = deps.document.querySelector(".pk-env-toggle")?.getBoundingClientRect();
    if (env?.height && env.left < right - 4 && env.right > right - 4 - W) {
      top0 = Math.max(top0, env.bottom + 6);
    }
    let bottom = box.top + thread.clientTop + thread.clientHeight - 12;
    const input =
      p?.querySelector(".agent-chat__input") ||
      deps.document.querySelector(".chat-main .agent-chat__input");
    const ir = input?.getClientRects().length ? input.getBoundingClientRect() : null;
    if (ir && ir.top > top0 && ir.top < bottom + 12) {
      bottom = ir.top - 12; // 输入框压在对话区下半截时，缩略条停在它上面
    }
    const length = bottom - top0;
    if (length < 80) {
      if (rail) {
        remove();
      }
      return;
    }

    const offset = thread.scrollTop - box.top - thread.clientTop;
    const tops = found.map((g) => g.getBoundingClientRect().top + offset);
    const view = layout({
      tops,
      scrollTop: thread.scrollTop,
      clientHeight: thread.clientHeight,
      scrollHeight: thread.scrollHeight,
      length,
    });
    const labels = found.map((g, i) => label(textOf(g), i));
    const sameGroups = found.length === groups.length && found.every((g, i) => g === groups[i]);
    const sig = [
      Math.round(right),
      Math.round(top0),
      Math.round(length),
      view.current,
      view.band.top,
      view.band.height,
      view.ticks.join(","),
      labels.join(String.fromCharCode(1)),
    ].join("|");
    if (sameGroups && sig === last && rail?.isConnected) {
      return;
    }
    last = sig;
    if (!rail?.isConnected) {
      build();
    }
    if (!rail || !band || !list) {
      return;
    }

    rail.style.left = Math.round(right - 4 - W) + "px";
    rail.style.top = Math.round(top0) + "px";
    rail.style.height = Math.round(length) + "px";
    band.style.top = view.band.top + "px";
    band.style.height = view.band.height + "px";
    if (!sameGroups || list.children.length !== found.length) {
      syncTicks(list, found);
      groups = found;
    }
    view.ticks.forEach((y, i) => {
      const b = list!.children[i] as HTMLElement;
      b.style.top = y + "px";
      b.dataset.index = String(i);
      b.title = labels[i];
      b.setAttribute("aria-label", labels[i]);
      if (i === view.current) {
        b.setAttribute("aria-current", "location");
      } else {
        b.removeAttribute("aria-current");
      }
    });
  }

  // ---------- 跳 ----------
  function jump(index: number): boolean {
    const g = groups[index];
    if (!g?.isConnected) {
      return false;
    }
    g.scrollIntoView({ block: "start", behavior: "auto" });
    g.setAttribute("data-pk-mmap-hit", "");
    const prev = flashes.get(g);
    if (prev !== undefined) {
      deps.clearTimeout(prev);
    }
    flashes.set(
      g,
      deps.setTimeout(() => {
        g.removeAttribute("data-pk-mmap-hit");
      }, 1400),
    );
    schedule();
    return true;
  }

  function onClick(event: Event): void {
    const target = event.target as Element | null;
    const tick = target?.closest?.(".pk-mmap__tick") ?? null;
    if (!tick) {
      return;
    }
    event.preventDefault();
    jump(Number((tick as HTMLElement).dataset.index));
  }

  function onKey(event: Event): void {
    const key = (event as KeyboardEvent).key;
    const target = event.target as Element | null;
    const tick = target?.closest?.(".pk-mmap__tick") ?? null;
    if (!tick || !list) {
      return;
    }
    const ticks = [...list.children] as HTMLElement[];
    const i = ticks.indexOf(tick as HTMLElement);
    const nextMap: Record<string, number> = {
      ArrowUp: i - 1,
      ArrowDown: i + 1,
      Home: 0,
      End: ticks.length - 1,
    };
    const next = nextMap[key];
    if (next === undefined) {
      return;
    }
    event.preventDefault();
    ticks[Math.max(0, Math.min(ticks.length - 1, next))]?.focus();
  }

  // ---------- 什么时候重画 ----------
  let frame = 0;
  const tick = (): void => {
    frame = 0;
    paint();
  };
  function schedule(): void {
    if (!frame) {
      frame = deps.raf(tick);
    }
  }

  let attached = false;
  const onResize = (): void => {
    schedule();
  };
  const onModeChange = (): void => {
    schedule();
  };

  function attach(): void {
    if (attached) {
      return;
    }
    attached = true;
    deps.domWatch?.watch(".chat-thread", schedule, { immediate: true, always: true });
    deps.window.addEventListener("resize", onResize);
    deps.window.addEventListener("laolao:modechange", onModeChange);
    deps.window.addEventListener("pinkie:session-selected", onModeChange);
  }

  function detach(): void {
    if (!attached) {
      return;
    }
    attached = false;
    deps.domWatch?.unwatch?.(".chat-thread", schedule);
    deps.window.removeEventListener("resize", onResize);
    deps.window.removeEventListener("laolao:modechange", onModeChange);
    deps.window.removeEventListener("pinkie:session-selected", onModeChange);
  }

  return {
    layout,
    label,
    paint,
    schedule,
    jump,
    attach,
    detach,
    remove,
  };
}
