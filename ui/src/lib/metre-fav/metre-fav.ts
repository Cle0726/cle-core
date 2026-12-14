/**
 * Metre 收藏模型 (migrated from `laolao-metre-fav.js`).
 *
 * 原生版：引擎菜单「<引擎名> 用哪个模型」那一步（laolao-metre-engine.js 画的
 * `.pk-eng-menu`；那个文件已到行数例外上限，所以另起这个文件，不改它）：
 *   每个模型行右边加一个星标键（aria-pressed，aria-label「收藏 / 取消收藏 <模型名>」），
 *   键盘 Tab 能到，空格 / 回车切换。
 *   菜单每次画出这一步时，收藏的模型排到「‹ 换引擎」后面最前；收藏之间、非收藏之间
 *   保持引擎报上来的原顺序。
 *   点星标只改星标和存储，不当场重排（行不跳位），下次打开菜单才按新收藏排。
 *   星标是行旁边的兄弟按键，不在行按键里面，点它不会选中模型，也不会关菜单
 *  （菜单的「点外面关掉」只看点没点在菜单里）。
 * 存储：localStorage `pinkie:metre:fav-models:v1`，值是「引擎名/模型 slug」的数组
 * （菜单里只看得到引擎名，没有引擎 id）。
 * 发现菜单：原生版走 `window.Pinkie.domWatch.watch`（共用观察器，不新增观察器、定时器）；
 * 这里换成显式注入的 `deps.domWatch`（同 `metre-preview`/`metre-suggest` 的约定），模块加载
 * 零副作用——不调用 `createMetreFav().attach()` 不会挂任何监听器。
 * 样式仍在 `laolao-metre-fav.css`（`.pk-fav-*`），这次迁移不碰 `styles.css`。
 *
 * 第二个画法：原生模型选择器（输入框下面那个，laolao-model-picker.js 画的
 * `[data-pinkie-picker-surface]`）：它的行是宿主 Lit 画的按键，不能往里塞星标，也不能包一层。
 * 所以只在菜单底部放一个「收藏当前模型」切换键（Pinkie 自己的按键），收藏的是当前选中的那个；
 * 「常用模型」标签里收藏的排在当前模型后面、最近用过的前面（laolao-model-picker.js 调
 * `pickerFavs` 取顺序）。存储同一个键，值「picker:<路由>」。
 */

export interface MetreFavStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type MetreFavWatchHandle = { disconnect: () => void };

export interface MetreFavDomWatch {
  watch: (
    selector: string,
    callback: (nodes: Element[]) => void,
    options?: { immediate?: boolean },
  ) => MetreFavWatchHandle | void;
}

export interface MetreFavDeps {
  doc: Document;
  win: Window;
  storage?: MetreFavStorage;
  isMetre: () => boolean;
  /** 可选：宿主的 DOM 变化监听桥（未注入时 attach() 什么都不挂）。 */
  domWatch?: MetreFavDomWatch;
}

export interface MetreFavApi {
  read: () => string[];
  toggle: (key: string) => boolean;
  decorate: (menu: Element) => void;
  pickerFavs: (values: string[]) => string[];
  decoratePicker: (menu: Element) => void;
  attach: () => void;
  detach: () => void;
}

/** localStorage 键，值是「引擎名/模型 slug」或 `picker:<路由>` 的数组。 */
export const KEY = "pinkie:metre:fav-models:v1";
const MAX = 200;
const PICKER = "picker:";

/**
 * 取选模型这一步的引擎名：先看菜单上的 `data-engine`（协调者 12-08 06:22 删掉副标题后，
 * laolao-metre-engine.js 改把引擎名写在这里），没有再从旧副标题「<引擎名> 用哪个模型」取，
 * 两样都没有就不是选模型这一步。
 * 行里 `.pk-eng-menu__note` 是「slug · 默认 · 额度用完了…」，slug 在第一个「 · 」前面。
 * 纯函数，不依赖全局状态。
 */
export function engineOf(menu: Element): string {
  const own = menu.getAttribute("data-engine")?.trim();
  if (own) {
    return own;
  }
  const sub = menu.querySelector(".pk-eng-menu__sub")?.textContent || "";
  return /^(.+) 用哪个模型$/.exec(sub)?.[1] || "";
}

/** 取菜单行 note 里最前面的 slug 段。 */
export function slugOf(item: Element): string {
  const note = item.querySelector(".pk-eng-menu__note")?.textContent || "";
  return note.split(" · ")[0]?.trim() ?? "";
}

/** 取行的展示名；没有展示名时回退到 slug。 */
export function nameOf(item: Element): string {
  const name = item.querySelector(".pk-eng-menu__name")?.textContent?.trim();
  return name || slugOf(item);
}

/** 按收藏状态刷新星标按钮的 aria-pressed / aria-label / title / 文本。纯 DOM 写入，无返回值。 */
export function paint(star: HTMLElement, on: boolean, name: string): void {
  star.setAttribute("aria-pressed", String(on));
  star.setAttribute("aria-label", (on ? "取消收藏 " : "收藏 ") + name);
  star.title = on ? "取消收藏" : "收藏：下次打开排在最前";
  star.textContent = on ? "★" : "☆";
}

function readList(storage: MetreFavStorage | undefined): string[] {
  try {
    const list = JSON.parse(storage?.getItem(KEY) || "[]");
    return Array.isArray(list)
      ? list.filter((key): key is string => typeof key === "string" && key.length > 0)
      : [];
  } catch {
    return [];
  }
}

function writeList(storage: MetreFavStorage | undefined, list: string[]): void {
  try {
    storage?.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    // 存不了（无痕窗口等）：星标照样能点，只是不记，和原生版行为一致。
  }
}

function toggleKey(storage: MetreFavStorage | undefined, key: string): boolean {
  const list = readList(storage);
  const on = !list.includes(key);
  writeList(storage, on ? [key, ...list] : list.filter((item) => item !== key));
  return on;
}

/** 工厂：创建一套挂/摘监听器的收藏实例，所有全局依赖走 `deps` 显式注入，模块加载零副作用。 */
export function createMetreFav(deps: MetreFavDeps): MetreFavApi {
  const { doc, storage, isMetre } = deps;
  // 两种菜单共用一次订阅。旧桥不一定返回 handle，换代后它的回调也必须失效。
  type Subscription = { handle?: MetreFavWatchHandle | void };
  let active: Subscription | undefined;

  function read(): string[] {
    return readList(storage);
  }

  function toggle(key: string): boolean {
    return toggleKey(storage, key);
  }

  function decorate(menu: Element): void {
    decorateEngineMenu(menu);
  }

  function decorateEngineMenu(menu: Element, owner?: Subscription): void {
    if (!isMetre() || !menu.isConnected) {
      return;
    }
    const engine = engineOf(menu);
    const body = menu.querySelector(".pk-eng-menu__body");
    if (!engine || !body) {
      return;
    }
    const items = Array.from(
      body.querySelectorAll<HTMLElement>(':scope > .pk-eng-menu__item[role="menuitemradio"]'),
    );
    if (items.length === 0) {
      return;
    }
    const favs = readList(storage);
    const first: Element[] = [];
    const rest: Element[] = [];
    let focused: HTMLElement | undefined;
    for (const item of items) {
      const slug = slugOf(item);
      if (!slug) {
        continue;
      }
      const key = `${engine}/${slug}`;
      const name = nameOf(item);
      const row = doc.createElement("div");
      row.className = "pk-fav-row";
      row.setAttribute("role", "none");
      const star = doc.createElement("button");
      star.type = "button";
      star.className = "pk-fav-star";
      paint(star, favs.includes(key), name);
      star.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        paint(star, toggle(key), name);
      });
      if (doc.activeElement === item) {
        focused = item;
      }
      item.replaceWith(row);
      row.append(item, star);
      (favs.includes(key) ? first : rest).push(row);
    }
    // 行原来紧跟在「‹ 换引擎」后面、后面没有别的东西，所以按顺序重新接到末尾就是排好的样子。
    if (first.length > 0) {
      for (const row of [...first, ...rest]) {
        body.append(row);
      }
    }
    // 观察回调可能晚于 Tab。等包行和排序都结束再回到原按键，不抢已移开的焦点。
    // replaceWith 触发的 blur 可能已摘掉本次订阅；直接调用的 decorate 不依赖订阅。
    if (
      focused?.isConnected &&
      body.contains(focused) &&
      doc.activeElement === doc.body &&
      isMetre() &&
      (!owner || active === owner)
    ) {
      focused.focus();
    }
  }

  function pickerFavs(values: string[]): string[] {
    if (!isMetre()) {
      return [];
    }
    return readList(storage)
      .filter((key) => key.startsWith(PICKER))
      .map((key) => key.slice(PICKER.length))
      .filter((v) => values.includes(v));
  }

  function decoratePicker(menu: Element): void {
    let button = menu.querySelector<HTMLButtonElement>(":scope > .pk-fav-current");
    const catalog = menu.querySelector(".pinkie-fallback-catalog") || menu;
    const row = isMetre()
      ? Array.from(
          catalog.querySelectorAll<HTMLElement>('[data-chat-model-option][aria-selected="true"]'),
        ).find((r) => r.dataset.pinkieHiddenModel !== "1")
      : undefined;
    if (!row) {
      button?.remove();
      return;
    }
    const value = row.getAttribute("data-chat-model-option") || "";
    const name = (
      row.querySelector(".chat-controls__model-option-title, .chat-controls__model-option-name")
        ?.textContent ||
      row.dataset.chatModelName ||
      row.textContent ||
      value
    ).trim();
    if (!button) {
      button = doc.createElement("button");
      button.type = "button";
      button.className = "pk-fav-current";
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggle(PICKER + (button as HTMLButtonElement).dataset.value);
        decoratePicker(menu);
      });
    }
    // 这里的改动会再触发共用观察器：只在值变了时才写，避免来回触发。
    const on = readList(storage).includes(PICKER + value);
    const text = (on ? "★ 已收藏 " : "☆ 收藏当前模型 ") + name;
    if (button.dataset.value !== value) {
      button.dataset.value = value;
    }
    if (button.getAttribute("aria-pressed") !== String(on)) {
      button.setAttribute("aria-pressed", String(on));
    }
    if (button.textContent !== text) {
      button.textContent = text;
    }
    const title = on ? `取消收藏 ${name}` : `收藏 ${name}：在「常用模型」里排在最前`;
    if (button.title !== title) {
      button.title = title;
    }
    if (button.parentElement !== menu) {
      menu.append(button);
    }
  }

  function attach(): void {
    if (active || !deps.domWatch) {
      return;
    }
    const subscription: Subscription = {};
    active = subscription;
    subscription.handle = deps.domWatch.watch(
      ".pk-eng-menu, [data-pinkie-picker-surface]",
      (nodes) => {
        for (const menu of nodes) {
          if (active !== subscription) {
            return;
          }
          if (menu.matches(".pk-eng-menu")) {
            decorateEngineMenu(menu, subscription);
          } else {
            decoratePicker(menu);
          }
        }
      },
      { immediate: true },
    );
    // 同步首批回调中也可能已被摘掉。
    if (active !== subscription) {
      subscription.handle?.disconnect();
    }
  }

  function detach(): void {
    const subscription = active;
    active = undefined;
    subscription?.handle?.disconnect();
  }

  return { read, toggle, decorate, pickerFavs, decoratePicker, attach, detach };
}
