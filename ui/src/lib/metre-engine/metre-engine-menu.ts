/**
 * K6 metre-engine (1/3: the engine menu). Native port of the menu half of
 * super-pinkie `ui/injections/laolao-metre-engine.js`: the「引擎」chip under
 * the Metre composer and the menu it opens (engines → models / setup / extra
 * account / save as player / more engines, plus the autonomy levels).
 *
 * The DOM is the injection's, class for class (`pk-eng-*`): metre-fav reads
 * `.pk-eng-menu` / `__sub` / `__item` / `__note`, metre-engine-upstream listens
 * for the bubbling `pk-eng-upstream` event on the model list, and
 * `styles/metre-keys.css` styles `.pk-eng-chip` / `.pk-eng-menu__item`.
 */

import { createSetupCard, makeEl, type SetupCardDeps } from "./metre-engine-setup.ts";
import {
  ENGINE_ORDER,
  LEVEL_SHORT,
  esc,
  ready,
  setUp,
  when,
  type EngineCast,
  type EngineRow,
  type EngineStore,
} from "./metre-engine-store.ts";

export const UPSTREAM_EVENT = "pk-eng-upstream";
const CHIP_TOOLTIP =
  "引擎：这段对话由 Metre 自己做，还是交给 Claude Code、Codex、Cursor、Antigravity 等";

export type MenuStep = "engines" | "models" | "setup" | "account" | "player" | "more";

export interface EngineMenuDeps {
  doc: Document;
  win: Window;
  store: EngineStore;
  /** `html[data-laolao-mode="metre"]`. */
  isMetre: () => boolean;
  /** Redraws everything that shows the engine choice. */
  repaint: () => void;
  writeClipboard?: SetupCardDeps["writeClipboard"];
}

export interface EngineMenu {
  open(anchor: HTMLElement, step?: MenuStep, engineId?: string): Promise<void>;
  openLevels(anchor: HTMLElement): void;
  /** Shows a ready-made `.pk-eng-menu` at `anchor` (the stage's ··· menu), same placement and Esc / outside-click close. */
  place(anchor: HTMLElement, node: HTMLDivElement): void;
  close(): void;
  isOpen(): boolean;
  /** A fresh chip (the composer one; the stage reuses it later). */
  chip(): HTMLButtonElement;
  /** Puts / refreshes / removes the chip in the Metre composer controls. */
  paintComposerChip(): void;
  /** Esc closes the menu (window capture, ahead of drawers and the score). */
  attach(): void;
  detach(): void;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createEngineMenu(deps: EngineMenuDeps): EngineMenu {
  const { doc, win, store } = deps;
  const h = makeEl(doc);
  const setupDeps: SetupCardDeps = {
    doc,
    store,
    repaint: deps.repaint,
    writeClipboard: deps.writeClipboard,
  };
  let menu: HTMLDivElement | null = null;
  let menuAnchor: HTMLElement | null = null;

  const pref = () => store.pref();
  const outside = (event: Event) => {
    const target = event.target as Element | null;
    if (menu && !menu.contains(target as Node) && !target?.closest?.(".pk-eng-chip")) {
      close();
    }
  };
  function close() {
    menu?.remove();
    menu = null;
    menuAnchor = null;
    doc.removeEventListener("pointerdown", outside, true);
  }
  // Above the chip (below only when there is no room); re-placed once the
  // content has loaded. Inside the composer: the bottom edge sits on the
  // composer's top edge; too little room → capped height, the menu scrolls.
  function position(anchor: HTMLElement, node: HTMLElement) {
    const r = anchor.getBoundingClientRect();
    const box = (anchor.closest?.(".agent-chat__input") || anchor).getBoundingClientRect();
    node.style.maxHeight = "";
    const room = box.top - 20;
    const w = node.offsetWidth;
    if (room >= Math.min(node.offsetHeight, 240)) {
      node.style.maxHeight = Math.min(node.offsetHeight, room) + "px";
    }
    const hgt = node.offsetHeight;
    const left = Math.max(12, Math.min(win.innerWidth - w - 12, r.left));
    const top =
      box.top - hgt - 8 >= 12
        ? box.top - hgt - 8
        : Math.max(12, Math.min(win.innerHeight - hgt - 12, r.bottom + 8));
    Object.assign(node.style, { left: left + "px", top: top + "px" });
  }
  function place(anchor: HTMLElement, node: HTMLDivElement) {
    doc.body.append(node);
    position(anchor, node);
    menu = node;
    menuAnchor = anchor;
    setTimeout(() => doc.addEventListener("pointerdown", outside, true), 0);
  }
  const onKeydown = (event: KeyboardEvent) => {
    if (!menu || event.key !== "Escape" || event.isComposing || event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const anchor = menuAnchor;
    close();
    anchor?.focus?.();
  };
  const backButton = (anchor: HTMLElement) => {
    const back = h("button", "pk-eng-menu__back", "‹ 换引擎");
    back.addEventListener("click", () => void open(anchor));
    return back;
  };
  const setSub = (node: HTMLElement, text: string) => {
    const sub = node.querySelector(".pk-eng-menu__sub");
    if (sub) {
      sub.textContent = text;
    }
  };

  // ---------- more engines (E6): search the public ACP registry; 「加上」 downloads ----------
  function paintMore(node: HTMLDivElement, body: Element, anchor: HTMLElement) {
    setSub(node, "更多引擎");
    const box = h("div", "pk-eng-setup");
    const input = h("input", "pk-eng-input");
    Object.assign(input, { type: "search", placeholder: "搜索引擎", maxLength: 120 });
    const list = h("div", "pk-eng-more__list", '<div class="pk-eng-menu__wait">正在搜…</div>');
    box.append(input, list);
    body.append(backButton(anchor), box);
    let seq = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    type Agent = {
      id: string;
      name: string;
      license?: string;
      how?: string;
      link?: string;
      added?: boolean;
      dist?: string;
    };
    const search = async () => {
      const mine = ++seq;
      list.classList.add("pk-eng-more__list--wait"); // old results dim while searching
      let found: { agents?: Agent[] };
      try {
        found = (await store.rpc(
          "pinkie.engines.registry",
          { action: "search", query: input.value },
          70000,
        )) as { agents?: Agent[] };
      } catch (error) {
        if (mine === seq) {
          list.replaceChildren(h("div", "pk-eng-menu__wait", esc(errorText(error))));
        }
        return;
      }
      if (mine !== seq || menu !== node) {
        return;
      }
      list.classList.remove("pk-eng-more__list--wait");
      list.replaceChildren();
      for (const agent of found.agents || []) {
        const meta = [agent.license && "许可证 " + agent.license, agent.how]
          .filter(Boolean)
          .join(" · ");
        const row = h(
          "div",
          "pk-eng-more__row",
          `<div class="pk-eng-more__text"><span class="pk-eng-menu__name">${esc(agent.name)}</span><span class="pk-eng-more__meta">${esc(meta)}</span></div>`,
        );
        if (agent.link) {
          const a = h("a", "pk-eng-setup__link", "来源");
          Object.assign(a, { href: agent.link, target: "_blank", rel: "noopener noreferrer" });
          row.append(a);
        }
        const add = h("button", "pk-eng-btn", agent.added ? "已加" : "加上");
        Object.assign(add, { type: "button", disabled: agent.added === true });
        add.addEventListener("click", async () => {
          add.disabled = true;
          add.textContent = agent.dist === "binary" ? "正在下载…" : "正在准备…";
          store.toast(`正在下载 ${agent.name}…`);
          try {
            const done = (await store.rpc(
              "pinkie.engines.registry",
              { action: "add", agentId: agent.id },
              16 * 60_000,
            )) as { engine?: string };
            store.mergeCatalog(done);
            store.toast(`加好了：${agent.name}，接着登录`);
            void open(anchor, "setup", done.engine);
          } catch (error) {
            store.toast(errorText(error));
            add.disabled = false;
            add.textContent = "加上";
          }
        });
        row.append(add);
        list.append(row);
      }
      if (!list.childElementCount) {
        list.append(h("div", "pk-eng-menu__wait", "没搜到，换个词试试。"));
      }
      position(anchor, node);
    };
    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => void search(), 300);
    });
    void search();
    position(anchor, node);
    input.focus();
  }

  // ---------- players (E5): engine + model + level + optional role card, saved by name ----------
  function paintCast(body: Element, cast: NonNullable<EngineCast["players"]>, anchor: HTMLElement) {
    body.append(h("div", "pk-eng-menu__group", "乐手"));
    for (const player of cast) {
      const row = store.engineRow(player.engine);
      const current =
        pref().engine === player.engine &&
        pref().model === player.model &&
        (pref().level || "full-access") === player.level;
      const item = h(
        "div",
        "pk-eng-menu__item pk-eng-menu__item--player" +
          (ready(row) ? "" : " pk-eng-menu__item--dim"),
      );
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(current));
      item.tabIndex = 0;
      const note = [
        store.nameOf(player.engine),
        store.modelName(player.engine, player.model),
        LEVEL_SHORT[player.level],
        player.role ? "带角色卡" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      item.innerHTML = `<span class="pk-eng-menu__name">${esc(player.name)}</span><span class="pk-eng-menu__note">${esc(note)}${row && !setUp(row) ? " · " + esc(store.engineNote(row)) : ""}</span>`;
      const drop = h("button", "pk-eng-menu__drop", "×");
      drop.type = "button";
      drop.setAttribute("aria-label", "删掉乐手 " + player.name);
      drop.addEventListener("click", async (event) => {
        event.stopPropagation();
        if (!drop.dataset.armed) {
          drop.dataset.armed = "1";
          drop.textContent = "删掉？";
          return;
        }
        try {
          store.cast = (await store.rpc(
            "pinkie.engines.players",
            { action: "remove", id: player.id },
            10000,
          )) as EngineCast;
          store.toast(`删掉了乐手「${player.name}」`);
          void open(anchor);
        } catch (error) {
          store.toast(errorText(error));
        }
      });
      item.append(drop);
      const use = () => {
        if (!row || !setUp(row)) {
          void open(anchor, "setup", player.engine);
          return;
        }
        close();
        const models = row.models || [];
        void store.choose({
          engine: player.engine,
          model: player.model || (models.find((model) => model.isDefault) || models[0])?.slug || "",
          level: player.level,
        });
        store.toast(`交给乐手「${player.name}」`);
      };
      item.addEventListener("click", use);
      item.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          use();
        }
      });
      body.append(item);
    }
  }
  //「把现在这一套记成乐手」: a name + an optional role card.
  function paintKeepPlayer(node: HTMLDivElement, body: Element, anchor: HTMLElement) {
    const p = pref();
    setSub(node, "记成一个乐手");
    const box = h("div", "pk-eng-setup");
    box.append(
      h(
        "p",
        "pk-eng-setup__text",
        `${esc(store.nameOf(p.engine))} · ${esc(store.modelName(p.engine ?? "", p.model) || "默认模型")} · ${esc(LEVEL_SHORT[p.level || "full-access"])}`,
      ),
    );
    const input = h("input", "pk-eng-input");
    input.placeholder = "乐手的名字，比如 小提琴手";
    input.maxLength = 24;
    box.append(input);
    const roles = store.cast?.roles || [];
    let select: HTMLSelectElement | null = null;
    if (roles.length) {
      select = h("select", "pk-eng-input");
      select.innerHTML =
        '<option value="">不带角色卡</option>' +
        roles
          .map((role) => `<option value="${esc(role.id)}">角色：${esc(role.name)}</option>`)
          .join("");
      box.append(select);
    }
    const save = h("button", "pk-eng-btn pk-eng-btn--primary", "存下来");
    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        store.cast = (await store.rpc(
          "pinkie.engines.players",
          {
            action: "save",
            player: {
              name: input.value,
              engine: p.engine,
              model: p.model || "",
              level: p.level || "full-access",
              role: select?.value || "",
            },
          },
          10000,
        )) as EngineCast;
        store.toast(`存好了：乐手「${store.cast?.saved?.name ?? ""}」`);
        void open(anchor);
      } catch (error) {
        store.toast(errorText(error));
        save.disabled = false;
      }
    });
    const acts = h("div", "pk-eng-card__acts");
    acts.append(save);
    box.append(acts);
    body.append(backButton(anchor), box);
    position(anchor, node);
    setTimeout(() => input.focus(), 0);
  }

  function paintModels(node: HTMLDivElement, body: Element, anchor: HTMLElement, engineId: string) {
    const row = store.engineRow(engineId);
    setSub(node, `${store.nameOf(engineId)} 用哪个模型`);
    body.append(backButton(anchor));
    for (const model of row?.models || []) {
      // Only some models out of quota (Antigravity has per-model quota): still
      // selectable, marked and dimmed.
      const label =
        model.name && model.name !== model.slug ? model.name : store.modelLabel(model.slug);
      const out = model.out
        ? " · 额度用完了" + (row?.quota?.resetAt ? `，${esc(when(row.quota.resetAt))} 恢复` : "")
        : "";
      const item = h(
        "button",
        "pk-eng-menu__item" + (model.out ? " pk-eng-menu__item--dim" : ""),
        `<span class="pk-eng-menu__name">${esc(label)}</span><span class="pk-eng-menu__note">${esc(store.modelLabel(model.slug))}${model.isDefault ? " · 默认" : ""}${out}</span>`,
      );
      item.setAttribute("role", "menuitemradio");
      item.setAttribute(
        "aria-checked",
        String(pref().engine === engineId && pref().model === model.slug),
      );
      item.addEventListener("click", () => {
        close();
        void store.choose({ engine: engineId, model: model.slug });
      });
      body.append(item);
    }
    if (!(row?.models || []).length) {
      body.append(h("div", "pk-eng-menu__wait", "暂无可用模型"));
    }
    body.dispatchEvent(
      new CustomEvent(UPSTREAM_EVENT, {
        bubbles: true,
        detail: {
          row,
          rows: store.catalog?.engines || [],
          go: (id: string) => void open(anchor, "models", id),
        },
      }),
    );
    position(anchor, node);
  }

  function paintSetup(node: HTMLDivElement, body: Element, anchor: HTMLElement, engineId: string) {
    setSub(node, `${store.nameOf(engineId)} 还要设置一下`);
    body.append(
      backButton(anchor),
      createSetupCard(setupDeps, engineId, {
        onReady: () => {
          if ((store.engineRow(engineId)?.models || []).length) {
            void open(anchor, "models", engineId);
          } else {
            close();
            void store.choose({ engine: engineId, model: "" });
          }
        },
        relayout: () => {
          if (menu === node) {
            position(anchor, node);
          }
        },
        onRemoved: () => void open(anchor),
      }),
    );
    position(anchor, node);
  }

  // Several accounts per vendor (3.7): one account, one row.
  function paintAccount(node: HTMLDivElement, body: Element, anchor: HTMLElement) {
    setSub(node, "再加一个账号");
    const box = h("div", "pk-eng-setup");
    const input = h("input", "pk-eng-input");
    input.placeholder = "账号名（选填）";
    input.maxLength = 40;
    box.append(input);
    const acts = h("div", "pk-eng-card__acts");
    for (const option of store.catalog?.accountEngines || []) {
      const add = h("button", "pk-eng-btn", esc(option.name));
      add.type = "button";
      add.addEventListener("click", async () => {
        add.disabled = true;
        try {
          const result = (await store.rpc(
            "pinkie.engines.account",
            { action: "add", driver: option.id, name: input.value },
            120000,
          )) as { engine?: string };
          store.mergeCatalog(result);
          store.toast(`加好了：${store.nameOf(result.engine)}，接着登录`);
          void open(anchor, "setup", result.engine);
        } catch (error) {
          store.toast(errorText(error));
          add.disabled = false;
        }
      });
      acts.append(add);
    }
    box.append(acts);
    body.append(backButton(anchor), box);
    position(anchor, node);
  }

  function addRow(label: string, onClick: () => void) {
    const item = h(
      "button",
      "pk-eng-menu__item pk-eng-menu__item--add",
      `<span class="pk-eng-menu__name">${label}</span>`,
    );
    item.addEventListener("click", onClick);
    return item;
  }

  function paintEngines(node: HTMLDivElement, body: Element, anchor: HTMLElement) {
    const catalog = store.catalog ?? {};
    if (!catalog.enabled) {
      const off = h("div", "pk-eng-menu__off", "<span>外部引擎未开启</span>");
      const on = h("button", "pk-eng-btn pk-eng-btn--primary", "打开外部引擎");
      on.addEventListener("click", () => {
        close();
        void store.enableEngines();
      });
      off.append(on);
      body.append(off);
    }
    // Two groups: set up (pick directly) on top, still to open / install /
    // sign in below. One account per row; without a catalog, the ten vendors.
    const rows: Array<Pick<EngineRow, "id">> = (catalog.engines || []).length
      ? (catalog.engines as EngineRow[])
      : ENGINE_ORDER.map((id) => ({ id }));
    const external = rows.map((row) => ({
      id: row.id,
      name: store.nameOf(row.id),
      note: store.engineNote(store.engineRow(row.id)),
      row: store.engineRow(row.id),
    }));
    type Option = { id: string; name: string; note: string; row?: EngineRow | null };
    const groups: Array<{ label: string; options: Option[] }> = [
      { label: "", options: [{ id: "metre", name: "Metre", note: "默认" }] },
      { label: "能用", options: catalog.enabled ? external.filter((o) => setUp(o.row)) : [] },
      {
        label: catalog.enabled ? "还要设置一下" : "打开外部引擎以后能用",
        options: catalog.enabled ? external.filter((o) => !setUp(o.row)) : external,
      },
    ];
    const cast = catalog.enabled ? store.cast?.players || [] : [];
    for (const group of groups) {
      if (group.label === "能用" && cast.length) {
        paintCast(body, cast, anchor);
      }
      if (!group.options.length) {
        continue;
      }
      if (group.label) {
        body.append(h("div", "pk-eng-menu__group", esc(group.label)));
      }
      for (const option of group.options) {
        const current = (pref().engine || "metre") === option.id;
        const compact = option.id !== "metre" && (!catalog.enabled || !setUp(option.row));
        const item = h(
          "button",
          "pk-eng-menu__item" +
            (option.id !== "metre" && !ready(option.row) ? " pk-eng-menu__item--dim" : "") +
            (compact ? " pk-eng-menu__item--row" : ""),
          `<span class="pk-eng-menu__name">${esc(option.name)}</span><span class="pk-eng-menu__note">${esc(option.note)}</span>`,
        );
        item.setAttribute("role", "menuitemradio");
        item.setAttribute("aria-checked", String(current));
        item.addEventListener("click", () => {
          if (option.id === "metre") {
            close();
            void store.choose({ engine: "metre" });
            return;
          }
          if (!catalog.enabled || !setUp(option.row)) {
            void open(anchor, "setup", option.id);
            return;
          }
          if ((option.row?.models || []).length) {
            void open(anchor, "models", option.id);
          } else {
            close();
            void store.choose({ engine: option.id, model: "" });
          }
        });
        body.append(item);
      }
    }
    if (catalog.enabled && pref().engine && pref().engine !== "metre" && pref().model) {
      body.append(addRow("＋ 把现在这一套记成乐手", () => void open(anchor, "player")));
    }
    if (catalog.enabled && (catalog.accountEngines || []).length) {
      body.append(addRow("＋ 再加一个账号", () => void open(anchor, "account")));
    }
    if (catalog.enabled) {
      body.append(addRow("＋ 更多引擎", () => void open(anchor, "more")));
    }
    const levels = h("div", "pk-eng-menu__levels");
    levels.innerHTML = '<div class="pk-eng-menu__label">放手程度</div>';
    for (const level of catalog.levels || []) {
      const seg = h("button", "pk-eng-seg", esc(level.name));
      seg.title = (level.hint || "").slice(0, 20);
      seg.setAttribute("aria-pressed", String((pref().level || "full-access") === level.id));
      seg.addEventListener("click", () => {
        close();
        void store.choose({ level: level.id });
      });
      levels.append(seg);
    }
    // The levels sit under the menu node, outside the scrolling list (user
    // 11-30); a failed catalog falls back to levels: [] and draws nothing.
    if ((catalog.levels || []).length) {
      node.append(levels);
    }
    position(anchor, node);
  }

  async function open(anchor: HTMLElement, step: MenuStep = "engines", engineId = "") {
    close();
    const key = store.key || store.sessionKey();
    if (!key) {
      return;
    }
    const node = h("div", "pk-eng-menu");
    node.setAttribute("role", "menu");
    node.innerHTML = `<div class="pk-eng-menu__head"><span class="pk-eng-menu__title">Engine</span>${step === "engines" ? "" : '<span class="pk-eng-menu__sub"></span>'}</div><div class="pk-eng-menu__body"><div class="pk-eng-menu__wait">正在读引擎状态…</div></div>`;
    place(anchor, node);
    const [, castView] = await Promise.all([
      store.loadCatalog(false),
      store.rpc("pinkie.engines.players", {}, 10000).catch(() => null),
    ]);
    if (castView) {
      store.cast = castView as EngineCast;
    }
    if (menu !== node) {
      return;
    }
    const body = node.querySelector(".pk-eng-menu__body");
    if (!body) {
      return;
    }
    body.replaceChildren();
    if (step === "player") {
      paintKeepPlayer(node, body, anchor);
    } else if (step === "more") {
      paintMore(node, body, anchor);
    } else if (step === "models") {
      paintModels(node, body, anchor, engineId);
    } else if (step === "setup") {
      paintSetup(node, body, anchor, engineId);
    } else if (step === "account") {
      paintAccount(node, body, anchor);
    } else {
      paintEngines(node, body, anchor);
    }
  }

  function openLevels(anchor: HTMLElement) {
    close();
    const node = h("div", "pk-eng-menu");
    node.innerHTML =
      '<div class="pk-eng-menu__head"><span class="pk-eng-menu__title">Permissions</span></div>';
    const body = h("div", "pk-eng-menu__body");
    for (const level of store.catalog?.levels || []) {
      const item = h(
        "button",
        "pk-eng-menu__item",
        `<span class="pk-eng-menu__name">${esc(level.name)}</span>`,
      );
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String((pref().level || "full-access") === level.id));
      item.addEventListener("click", () => {
        close();
        void store.choose({ level: level.id });
      });
      body.append(item);
    }
    node.append(body);
    place(anchor, node);
  }

  function chip() {
    const btn = h("button", "pk-eng-chip");
    btn.type = "button";
    btn.setAttribute("aria-haspopup", "menu");
    btn.dataset.pinkieTooltip = CHIP_TOOLTIP;
    btn.innerHTML = `<span class="pk-eng-chip__name">${esc(store.nameOf(pref().engine || "metre"))}</span><svg class="pk-eng-chip__caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.2 3.8L5 6.5l2.8-2.7"/></svg>`;
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (menu) {
        close();
      } else {
        void open(btn);
      }
    });
    return btn;
  }

  function paintComposerChip() {
    const controls = doc.querySelector(".chat-main .agent-chat__composer-controls");
    const old = controls?.querySelector(":scope > .pk-eng-chip");
    if (!controls || !deps.isMetre() || !store.sessionKey()) {
      old?.remove();
      return;
    }
    const name = store.nameOf(pref().engine || "metre");
    if (old && old.querySelector(".pk-eng-chip__name")?.textContent === name) {
      return;
    }
    const next = chip();
    const baton = controls.querySelector(":scope > .pinkie-baton");
    if (old) {
      old.replaceWith(next);
    } else if (baton) {
      baton.after(next);
    } else {
      controls.append(next);
    }
  }

  return {
    open,
    openLevels,
    place,
    close,
    isOpen: () => menu !== null,
    chip,
    paintComposerChip,
    attach() {
      win.addEventListener("keydown", onKeydown, true);
    },
    detach() {
      win.removeEventListener("keydown", onKeydown, true);
      close();
    },
  };
}
