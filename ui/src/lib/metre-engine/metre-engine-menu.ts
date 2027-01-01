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
  planZh,
  ready,
  reasoningLabel,
  setUp,
  when,
  type EngineCast,
  type EngineRow,
  type EngineStore,
} from "./metre-engine-store.ts";

export const UPSTREAM_EVENT = "pk-eng-upstream";
const CHIP_TOOLTIP =
  "引擎：这段对话由 Metre 自己做，还是交给 Claude Code、Codex、Cursor、Antigravity 等";

export type MenuStep = "engines" | "models" | "setup" | "account" | "player" | "more" | "quotas";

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
  openReasoning(anchor: HTMLElement): void;
  openQuotas(anchor: HTMLElement): Promise<void>;
  /** Shows a ready-made `.pk-eng-menu` at `anchor` (the stage's ··· menu), same placement and Esc / outside-click close. */
  place(anchor: HTMLElement, node: HTMLDivElement): void;
  close(): void;
  /** Dismisses a menu whose owning session/mode/anchor has gone away. */
  closeIfStale(): void;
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
  let outsideTimer: ReturnType<typeof setTimeout> | undefined;
  let focusGuard: AbortController | null = null;

  const pref = () => store.pref();
  const defaultSelfNote = () =>
    pref().engine && pref().engine !== "metre" && pref().threadId
      ? "切回 Metre 继续这段对话"
      : "默认";
  const outside = (event: Event) => {
    const target = event.target as Element | null;
    // Only the chip this menu hangs from keeps it open (its click toggles it).
    // Every other chip, the permission and 更多 keys included, closes it, so two
    // menus never stack.
    if (menu && !menu.contains(target as Node) && !menuAnchor?.contains(target as Node)) {
      close();
    }
  };
  function close() {
    focusGuard?.abort();
    focusGuard = null;
    clearTimeout(outsideTimer);
    outsideTimer = undefined;
    menu?.remove();
    menu = null;
    menuAnchor = null;
    doc.removeEventListener("pointerdown", outside, true);
  }

  function anchorIsCurrent(anchor: HTMLElement, key = store.sessionKey()): boolean {
    return Boolean(
      key && anchor.isConnected && deps.isMetre() && (!store.key || store.key === key),
    );
  }

  function menuIsCurrent(): boolean {
    return Boolean(
      menu &&
      menuAnchor &&
      anchorIsCurrent(menuAnchor) &&
      menu.dataset.sessionKey === store.sessionKey(),
    );
  }

  function closeIfStale(): void {
    if (menu && !menuIsCurrent()) {
      close();
    }
  }
  // Protect the complete draft frame (including the stage's four-line
  // external-engine input). Use whichever side has room and scroll only the
  // menu body when it is capped; never cover the draft to fit the full list.
  function position(anchor: HTMLElement, node: HTMLElement) {
    const r = anchor.getBoundingClientRect();
    const frame =
      anchor.closest(".pk-eng-dock")?.querySelector(":scope > .pk-eng-input") ??
      anchor.closest(".agent-chat__input") ??
      anchor;
    const box = frame.getBoundingClientRect();
    const upper = Math.min(box.top, r.top);
    const lower = Math.max(box.bottom, r.bottom);
    node.style.maxHeight = "";
    const wanted = node.offsetHeight;
    const above = Math.max(0, upper - 20);
    const below = Math.max(0, win.innerHeight - lower - 20);
    const up = above >= wanted || above >= below;
    node.style.maxHeight = Math.min(wanted, up ? above : below) + "px";
    const left = Math.max(12, Math.min(win.innerWidth - node.offsetWidth - 12, r.left));
    const top = up ? Math.max(12, upper - node.offsetHeight - 8) : lower + 8;
    Object.assign(node.style, { left: left + "px", top: top + "px" });
  }
  function place(anchor: HTMLElement, node: HTMLDivElement) {
    const key = store.sessionKey();
    if (!anchorIsCurrent(anchor, key)) {
      return;
    }
    doc.body.append(node);
    position(anchor, node);
    menu = node;
    menuAnchor = anchor;
    node.dataset.sessionKey = key;
    // A menu may still be visible for a moment after the owning session
    // changes. Its actions must never affect the newly selected session.
    node.addEventListener(
      "click",
      (event) => {
        if (menu !== node || !menuIsCurrent()) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (menu === node) {
            close();
          }
        }
      },
      true,
    );
    outsideTimer = setTimeout(() => {
      if (menu === node) {
        doc.addEventListener("pointerdown", outside, true);
      }
    }, 0);
  }
  const onKeydown = (event: KeyboardEvent) => {
    if (!menu || event.key !== "Escape" || event.isComposing || event.defaultPrevented) {
      return;
    }
    const anchor = menuAnchor;
    const restore =
      menuIsCurrent() && (doc.activeElement === anchor || menu.contains(doc.activeElement));
    close();
    if (restore) {
      event.preventDefault();
      event.stopImmediatePropagation();
      anchor?.focus();
    }
  };
  const onResize = () => {
    if (menu && menuAnchor && menuIsCurrent()) {
      position(menuAnchor, menu);
    } else {
      closeIfStale();
    }
  };
  const backButton = (anchor: HTMLElement, engineId = "") => {
    const back = h("button", "pk-eng-menu__back", "‹ 换引擎");
    back.addEventListener("click", () => void open(anchor, "engines", engineId));
    return back;
  };

  function activateChooser(node: HTMLDivElement, follow: boolean, engineId = "") {
    const choices = () =>
      Array.from(
        node.querySelectorAll<HTMLElement>(".pk-eng-menu__item, .pk-eng-menu__back"),
      ).filter(
        (item) =>
          item.tabIndex >= 0 &&
          !item.matches(":disabled") &&
          item.getAttribute("aria-disabled") !== "true" &&
          item.getClientRects().length > 0,
      );
    node.addEventListener("keydown", (event) => {
      if (menu !== node || !menuIsCurrent()) {
        closeIfStale();
        return;
      }
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.isComposing ||
        event.defaultPrevented ||
        !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
      ) {
        return;
      }
      const items = choices();
      const index = items.findIndex((item) => item === doc.activeElement);
      if (index < 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : (index + items.length + (event.key === "ArrowDown" ? 1 : -1)) % items.length;
      items[next]?.focus();
    });
    if (follow && menu === node && menuIsCurrent()) {
      const items = choices();
      (
        items.find((item) => engineId && item.dataset.engineChoice === engineId) ??
        items.find((item) => item.getAttribute("aria-checked") === "true") ??
        items.find((item) => item.matches('[role="menuitemradio"]')) ??
        items[0]
      )?.focus();
    }
  }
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
        if (
          event.target === item &&
          !event.defaultPrevented &&
          !event.isComposing &&
          menuIsCurrent() &&
          (event.key === "Enter" || event.key === " ")
        ) {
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
    body.before(backButton(anchor, engineId));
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
    const models = row?.models || [];
    const activeModel =
      (pref().engine === engineId && models.find((m) => m.slug === pref().model)) ||
      models.find((m) => m.isDefault) ||
      models[0] ||
      null;
    const reasoning = activeModel?.reasoning;
    if (activeModel && reasoning?.options?.length) {
      const currentVal = store.currentReasoningValue(engineId, activeModel.slug);
      const bar = h("div", "pk-eng-menu__levels pk-eng-menu__levels--effort");
      bar.innerHTML = `<div class="pk-eng-menu__label">思考等级 · ${esc(store.modelName(engineId, activeModel.slug))}</div>`;
      for (const opt of reasoning.options) {
        const seg = h("button", "pk-eng-seg", esc(reasoningLabel(opt.id, opt.label)));
        seg.type = "button";
        seg.setAttribute("aria-pressed", String(currentVal === opt.id));
        seg.addEventListener("click", () => {
          close();
          void store.choose({
            engine: engineId,
            model: activeModel.slug,
            modelOptions: { [reasoning.id]: opt.id },
          });
        });
        bar.append(seg);
      }
      node.append(bar);
    }
    position(anchor, node);
  }

  function paintQuotas(node: HTMLDivElement, body: Element, anchor: HTMLElement) {
    setSub(node, "所有账号额度");
    const head = node.querySelector(".pk-eng-menu__head");
    if (head && !head.querySelector(".pk-eng-menu__head-act")) {
      const refreshBtn = h("button", "pk-eng-menu__head-act", "刷新");
      refreshBtn.type = "button";
      refreshBtn.addEventListener("click", async () => {
        refreshBtn.disabled = true;
        refreshBtn.textContent = "刷新中…";
        await store.loadCatalog(true);
        if (menu === node) {
          void open(anchor, "quotas");
        }
      });
      head.append(refreshBtn);
    }
    body.before(backButton(anchor));
    const accounts = (store.catalog?.engines || []).filter(
      (row) => setUp(row) || row.signedIn || (row.quotaWindows?.length ?? 0) > 0,
    );
    if (!accounts.length) {
      body.append(h("div", "pk-eng-menu__wait", "还没有已登录的外部引擎账号"));
      position(anchor, node);
      return;
    }
    for (const row of accounts) {
      const isCurrent = pref().engine === row.id;
      const card = h(
        "div",
        "pk-eng-quota-card" + (isCurrent ? " pk-eng-quota-card--active" : ""),
      );
      const top = h("div", "pk-eng-quota-card__top");
      const meta = [row.plan ? planZh(row.plan) : "", row.version ? "v" + row.version : ""]
        .filter(Boolean)
        .join(" · ");
      top.innerHTML = `<div class="pk-eng-quota-card__id"><span class="pk-eng-menu__name">${esc(store.nameOf(row.id))}</span>${meta ? `<span class="pk-eng-quota-card__meta">${esc(meta)}</span>` : ""}</div>`;
      const action = h(
        "button",
        "pk-eng-btn" + (isCurrent ? "" : " pk-eng-btn--primary"),
        isCurrent ? "当前" : "切换",
      );
      action.type = "button";
      action.disabled = isCurrent;
      action.addEventListener("click", () => {
        if (!setUp(row)) {
          void open(anchor, "setup", row.id);
          return;
        }
        const models = row.models || [];
        const pick =
          models.find((m) => m.slug === pref().model && !m.out) ||
          models.find((m) => m.isDefault && !m.out) ||
          models.find((m) => !m.out) ||
          models[0];
        close();
        void store.choose({ engine: row.id, model: pick?.slug || "" });
      });
      top.append(action);
      card.append(top);

      const windows = row.quotaWindows || [];
      if (windows.length) {
        const list = h("div", "pk-eng-quota-list");
        for (const w of windows) {
          const used = Math.max(0, Math.min(100, Number(w.usedPercent) || 0));
          const rem = Math.max(0, Math.min(100, Math.round(Number(w.remainingPercent ?? 100 - used))));
          const tone = used >= 100 ? "out" : used >= 80 ? "warn" : "";
          const reset = w.resetAt ? when(w.resetAt) : "";
          const rowEl = h(
            "div",
            "pk-eng-quota-row",
            `<div class="pk-eng-quota-row__head"><span class="pk-eng-quota-row__label">${esc(w.label)}</span><span class="pk-eng-quota-row__val">${rem <= 0 ? "已用完" : `剩 ${rem}%`}${reset ? ` · ${esc(reset)} 恢复` : ""}</span></div>` +
              `<div class="pk-eng-quota-bar"><span class="pk-eng-quota-bar__fill${tone ? " pk-eng-quota-bar__fill--" + tone : ""}" style="width:${rem}%"></span></div>`,
          );
          list.append(rowEl);
        }
        card.append(list);
      } else {
        const msg =
          row.quota?.text ||
          row.quotaUnavailable?.message ||
          (row.state && row.state !== "ready" ? row.text : "") ||
          "已登录（当前引擎接口未返回剩余比例）";
        card.append(h("div", "pk-eng-quota-empty", esc(msg)));
      }
      body.append(card);
    }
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
    const quotaBrief = (row: EngineRow | null): string => {
      const windows = row?.quotaWindows || [];
      if (!windows.length) {
        return "";
      }
      return windows
        .slice(0, 2)
        .map((w) => {
          const short = (w.scope || w.label || "额度").replace(/\s*·\s*Weekly/i, "").slice(0, 14);
          const rem = Math.max(0, Math.round(Number(w.remainingPercent ?? 100 - w.usedPercent)));
          return `${short} 剩 ${rem}%`;
        })
        .join(" · ");
    };
    const external = rows.map((row) => {
      const full = store.engineRow(row.id);
      const baseNote = store.engineNote(full);
      const brief = full && setUp(full) ? quotaBrief(full) : "";
      const note =
        brief && full?.quota?.state !== "out"
          ? [full.plan ? planZh(full.plan) : "", brief, full.version ? "v" + full.version : ""]
              .filter(Boolean)
              .join(" · ")
          : baseNote;
      return { id: row.id, name: store.nameOf(row.id), note, row: full };
    });
    if (catalog.enabled) {
      const head = node.querySelector(".pk-eng-menu__head");
      if (head && !head.querySelector(".pk-eng-menu__head-act")) {
        const quotaBtn = h("button", "pk-eng-menu__head-act", "所有额度");
        quotaBtn.type = "button";
        quotaBtn.addEventListener("click", () => void open(anchor, "quotas"));
        head.append(quotaBtn);
      }
    }
    type Option = { id: string; name: string; note: string; row?: EngineRow | null };
    const groups: Array<{ label: string; options: Option[] }> = [
      { label: "", options: [{ id: "metre", name: "Metre", note: defaultSelfNote() }] },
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
        item.dataset.engineChoice = option.id;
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
      body.append(addRow("＋ 查看所有账号额度", () => void open(anchor, "quotas")));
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
    const follow = doc.activeElement === anchor || Boolean(menu?.contains(doc.activeElement));
    close();
    const key = store.sessionKey();
    if (!anchorIsCurrent(anchor, key)) {
      return;
    }
    const node = h("div", "pk-eng-menu");
    node.setAttribute("role", "menu");
    node.innerHTML = `<div class="pk-eng-menu__head"><span class="pk-eng-menu__title">Engine</span>${step === "engines" ? "" : '<span class="pk-eng-menu__sub"></span>'}</div><div class="pk-eng-menu__body"><div class="pk-eng-menu__wait">正在读引擎状态…</div></div>`;
    place(anchor, node);
    // Respect a user who transfers focus or clicks elsewhere during a slow
    // catalog read. Abort listeners on close as well as after completion.
    const guard = new AbortController();
    focusGuard = guard;
    if (follow) {
      for (const type of ["focusin", "pointerdown"]) {
        doc.addEventListener(type, () => guard.abort(), {
          capture: true,
          once: true,
          signal: guard.signal,
        });
      }
    }
    const [, castView] = await Promise.all([
      store.loadCatalog(false),
      store.rpc("pinkie.engines.players", {}, 10000).catch(() => null),
    ]);
    const focusOptions = follow && !guard.signal.aborted;
    guard.abort();
    if (focusGuard === guard) {
      focusGuard = null;
    }
    if (menu !== node) {
      return;
    }
    if (!menuIsCurrent()) {
      close();
      return;
    }
    if (castView) {
      store.cast = castView as EngineCast;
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
      activateChooser(node, focusOptions);
    } else if (step === "setup") {
      paintSetup(node, body, anchor, engineId);
    } else if (step === "quotas") {
      paintQuotas(node, body, anchor);
    } else if (step === "account") {
      paintAccount(node, body, anchor);
    } else {
      paintEngines(node, body, anchor);
      activateChooser(node, focusOptions, engineId);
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

  function openReasoning(anchor: HTMLElement) {
    close();
    const p = pref();
    const reasoning = store.reasoningFor(p.engine, p.model);
    if (!reasoning || !p.engine || !p.model) {
      return;
    }
    const current = store.currentReasoningValue(p.engine, p.model);
    const node = h("div", "pk-eng-menu");
    node.setAttribute("role", "menu");
    node.innerHTML = `<div class="pk-eng-menu__head"><span class="pk-eng-menu__title">Thinking</span><span class="pk-eng-menu__sub">${esc(store.modelName(p.engine, p.model))}</span></div>`;
    const body = h("div", "pk-eng-menu__body");
    for (const opt of reasoning.options) {
      const item = h(
        "button",
        "pk-eng-menu__item",
        `<span class="pk-eng-menu__name">${esc(reasoningLabel(opt.id, opt.label))}</span><span class="pk-eng-menu__note">${esc(opt.label && opt.label !== opt.id ? opt.label : opt.id)}${reasoning.defaultValue === opt.id ? " · 默认" : ""}</span>`,
      );
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(current === opt.id));
      item.addEventListener("click", () => {
        close();
        void store.choose({ modelOptions: { [reasoning.id]: opt.id } });
      });
      body.append(item);
    }
    node.append(body);
    place(anchor, node);
  }

  function openQuotas(anchor: HTMLElement) {
    return open(anchor, "quotas");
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
    closeIfStale();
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
    closeIfStale();
  }

  return {
    open,
    openLevels,
    openReasoning,
    openQuotas,
    place,
    close,
    closeIfStale,
    isOpen: () => menu !== null,
    chip,
    paintComposerChip,
    attach() {
      win.addEventListener("keydown", onKeydown, true);
      win.addEventListener("resize", onResize);
    },
    detach() {
      win.removeEventListener("keydown", onKeydown, true);
      win.removeEventListener("resize", onResize);
      close();
    },
  };
}
