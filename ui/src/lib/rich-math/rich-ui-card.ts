// ```ui 交互卡片与表格排序，移植自 laolao-rich.js（renderUI / shell / fail / sortable）。

type Rec = Record<string, unknown>;

export type RichUIDeps = {
  win: Window;
  doc: Document;
  send: (text: string, origin?: Element | null) => Promise<void>;
};

const STORE_PREFIX = "laolao:rich:";

const rec = (v: unknown): Rec | null => (typeof v === "object" && v !== null ? (v as Rec) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function storeGet(win: Window, k: string): unknown {
  try {
    return JSON.parse(win.localStorage.getItem(STORE_PREFIX + k) || "null");
  } catch {
    return null;
  }
}

function storeSet(win: Window, k: string, v: unknown): void {
  try {
    win.localStorage.setItem(STORE_PREFIX + k, JSON.stringify(v));
  } catch {
    // 存储不可用（隐私模式 / 配额满）时静默放弃
  }
}

export function hashRichKey(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function createEl(
  doc: Document,
  tag: string,
  cls?: string,
  text?: string | null,
): HTMLElement {
  const n = doc.createElement(tag);
  if (cls) {
    n.className = cls;
  }
  if (text != null) {
    n.textContent = text;
  }
  return n;
}

function createButton(doc: Document, cls: string, text: string): HTMLButtonElement {
  const b = doc.createElement("button");
  b.className = cls;
  b.textContent = text;
  b.type = "button";
  return b;
}

function createInput(doc: Document, cls: string, type: string): HTMLInputElement {
  const n = doc.createElement("input");
  if (cls) {
    n.className = cls;
  }
  n.type = type;
  return n;
}

function inlineError(doc: Document, root: HTMLElement, message: string): void {
  let node = root.querySelector(":scope > .pk-ui__error");
  if (!node) {
    node = createEl(doc, "div", "pk-ui__error");
    node.setAttribute("role", "alert");
    root.append(node);
  }
  node.textContent = message || "发送没有完成，请重试。";
}

/* ── 外壳：标题栏右上角「源码」 ── */
export function createRichShell(doc: Document, kind: string, wrapper: HTMLElement): HTMLElement {
  const box = createEl(doc, "div", "pk-rich pk-rich--" + kind);
  const tools = createEl(doc, "div", "pk-rich__tools");
  const btn = createButton(doc, "pk-rich__src", "源码");
  btn.addEventListener("click", () => {
    const show = wrapper.hasAttribute("data-pk-hidden");
    wrapper.toggleAttribute("data-pk-hidden", !show);
    btn.setAttribute("aria-pressed", String(show));
  });
  tools.append(btn);
  box.append(tools);
  return box;
}

export function markRichFailure(doc: Document, box: HTMLElement, msg: string): void {
  box.classList.add("is-error");
  box.append(createEl(doc, "div", "pk-rich__error", msg));
}

/* ── ```ui：buttons 点了直接发 / cards 方案卡片 / fields 填完一起发 / checklist 自己勾，不发 ── */
export function renderRichUI(deps: RichUIDeps, box: HTMLElement, spec: Rec, key: string): void {
  const { win, doc, send } = deps;
  const done = rec(storeGet(win, "ui:" + key));
  const root = createEl(doc, "div", "pk-ui");
  if (spec.title) {
    root.append(createEl(doc, "div", "pk-ui__title", String(spec.title)));
  }
  if (spec.text) {
    root.append(createEl(doc, "div", "pk-ui__text", String(spec.text)));
  }

  const lock = (summary: string): void => {
    root.classList.add("is-sent");
    root
      .querySelectorAll<
        HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >("button, input, textarea, select")
      .forEach((n) => {
        if (!n.classList.contains("pk-todo__box")) {
          n.disabled = true;
        }
      });
    if (summary) {
      const s = createEl(doc, "div", "pk-ui__sent");
      s.append(createEl(doc, "b", "", "已提交"), createEl(doc, "span", "", summary));
      root.append(s);
    }
  };

  let sending = false;
  const fire = async (text: string, summary: string, mark?: HTMLElement): Promise<void> => {
    if (sending || done || root.classList.contains("is-sent")) {
      return;
    }
    sending = true;
    root.setAttribute("aria-busy", "true");
    root.querySelector(":scope > .pk-ui__error")?.remove();
    try {
      await send(text, box);
      storeSet(win, "ui:" + key, {
        summary,
        mark: mark ? (mark.dataset.i ?? null) : null,
        at: Date.now(),
      });
      if (mark) {
        mark.classList.add("is-chosen");
      }
      lock(summary);
    } catch (error) {
      inlineError(doc, root, error instanceof Error ? error.message : "");
    } finally {
      sending = false;
      root.removeAttribute("aria-busy");
    }
  };

  const buttons = list(spec.buttons);
  if (buttons.length) {
    const row = createEl(doc, "div", "pk-ui__buttons");
    buttons.forEach((b, i) => {
      const o = rec(b);
      const label = typeof b === "string" ? b : String(o?.label ?? "");
      const msg = typeof b === "string" ? b : String(o?.send ?? o?.label ?? "");
      if (!label) {
        return;
      }
      const btn = createButton(doc, "pk-chip", label);
      btn.dataset.i = String(i);
      btn.addEventListener("click", () => void fire(msg, label, btn));
      row.append(btn);
    });
    root.append(row);
  }

  const cards = list(spec.cards);
  if (cards.length) {
    const grid = createEl(doc, "div", "pk-ui__cards");
    cards.forEach((raw, i) => {
      const c = rec(raw) ?? {};
      const card = createEl(doc, "div", "pk-card");
      card.dataset.i = String(i);
      if (c.tag) {
        card.append(createEl(doc, "span", "pk-card__tag", String(c.tag)));
      }
      if (c.title) {
        card.append(createEl(doc, "div", "pk-card__title", String(c.title)));
      }
      if (c.text) {
        card.append(createEl(doc, "div", "pk-card__text", String(c.text)));
      }
      if (c.button !== false) {
        const label = typeof c.button === "string" ? c.button : "选这个";
        const title = c.title ? String(c.title) : label;
        const btn = createButton(doc, "pk-btn pk-btn--ghost", label);
        btn.addEventListener(
          "click",
          () => void fire(c.send ? String(c.send) : `我选「${title}」`, title, card),
        );
        card.append(btn);
      }
      grid.append(card);
    });
    root.append(grid);
  }

  const values: Rec = {};
  const fields = list(spec.fields).map((f) => rec(f) ?? {});
  const fid = (f: Rec, i: number): string => String(f.id || "f" + i);
  if (fields.length) {
    const form = createEl(doc, "div", "pk-ui__fields");
    fields.forEach((f, i) => {
      const id = fid(f, i);
      const type = String(f.type || "text");
      const label = String(f.label || "");
      const row = createEl(doc, "div", "pk-field pk-field--" + type);
      if (type !== "check") {
        row.append(createEl(doc, "div", "pk-field__label", label));
      }
      if (type === "choice" || type === "multi") {
        const opts = createEl(doc, "div", "pk-field__options");
        values[id] =
          type === "multi" ? (Array.isArray(f.value) ? [...f.value] : []) : (f.value ?? null);
        list(f.options).forEach((o) => {
          const or = rec(o);
          const text = String(or ? (or.label ?? or.value) : o);
          const chip = createButton(doc, "pk-chip", text);
          const cur = values[id];
          if (cur === text || (Array.isArray(cur) && cur.includes(text))) {
            chip.classList.add("is-on");
          }
          chip.addEventListener("click", () => {
            if (type === "multi") {
              chip.classList.toggle("is-on");
              values[id] = Array.from(opts.querySelectorAll(".is-on"), (n) => n.textContent ?? "");
            } else {
              opts.querySelectorAll(".is-on").forEach((n) => n.classList.remove("is-on"));
              chip.classList.add("is-on");
              values[id] = text;
            }
          });
          opts.append(chip);
        });
        row.append(opts);
      } else if (type === "slider") {
        const min = Number(f.min ?? 0);
        const max = Number(f.max ?? 100);
        const step = Number(f.step ?? 1);
        const v = Number(f.value ?? Math.round((min + max) / 2));
        const wrap = createEl(doc, "div", "pk-slider");
        const input = createInput(doc, "", "range");
        input.min = String(min);
        input.max = String(max);
        input.step = String(step);
        input.value = String(v);
        input.setAttribute("aria-label", label);
        const out = createEl(doc, "output", "pk-slider__val");
        const sync = (): void => {
          values[id] = Number(input.value);
          out.textContent = input.value + (f.unit ? " " + String(f.unit) : "");
          input.style.setProperty(
            "--p",
            ((Number(input.value) - min) / (max - min || 1)) * 100 + "%",
          );
        };
        input.addEventListener("input", sync);
        sync();
        wrap.append(input, out);
        row.append(wrap);
      } else if (type === "check") {
        const lab = createEl(doc, "label", "pk-check");
        const cb = createInput(doc, "pk-check__box", "checkbox");
        cb.checked = Boolean(f.value);
        values[id] = cb.checked;
        cb.addEventListener("change", () => {
          values[id] = cb.checked;
        });
        lab.append(cb, createEl(doc, "span", "", label));
        row.append(lab);
      } else {
        let input: HTMLInputElement | HTMLTextAreaElement;
        if (type === "text" && f.long) {
          const ta = doc.createElement("textarea");
          ta.className = "pk-input";
          ta.rows = 3;
          input = ta;
        } else {
          const inp = createInput(
            doc,
            "pk-input",
            ["number", "date", "time"].includes(type) ? type : "text",
          );
          for (const name of ["min", "max", "step"] as const) {
            if (f[name] != null) {
              inp[name] = String(f[name]);
            }
          }
          input = inp;
        }
        input.setAttribute("aria-label", label);
        input.required = Boolean(f.required);
        if (f.placeholder) {
          input.placeholder = String(f.placeholder);
        }
        if (f.value != null) {
          input.value = String(f.value);
        }
        values[id] = input.value;
        input.addEventListener("input", () => {
          values[id] = input.value;
        });
        row.append(input);
        if (f.unit) {
          row.append(createEl(doc, "span", "pk-field__unit", String(f.unit)));
        }
      }
      form.append(row);
    });
    root.append(form);
    const submit = createButton(doc, "pk-btn pk-btn--primary", String(spec.submit || "发给碧琪"));
    submit.addEventListener("click", () => {
      const invalid = fields.find((f, i) => {
        const v = values[fid(f, i)];
        return Boolean(f.required) && (v == null || v === "" || (Array.isArray(v) && !v.length));
      });
      if (invalid) {
        inlineError(doc, root, "请先填写「" + String(invalid.label || invalid.id) + "」。");
        return;
      }
      for (const input of Array.from(
        root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea"),
      )) {
        if (!input.checkValidity()) {
          input.reportValidity();
          return;
        }
      }
      const lines: string[] = [];
      const parts: string[] = [];
      fields.forEach((f, i) => {
        const id = fid(f, i);
        const v = values[id];
        let shown = Array.isArray(v)
          ? v.join("、")
          : typeof v === "boolean"
            ? v
              ? "是"
              : "否"
            : String(v ?? "");
        if (f.type === "slider" && f.unit) {
          shown += " " + String(f.unit);
        }
        if (!shown.trim()) {
          shown = "（没填）";
        }
        lines.push(`${String(f.label || id)}：${shown}`);
        parts.push(shown);
      });
      void fire(
        `${spec.title ? `「${String(spec.title)}」` : "我填好了"}\n${lines.join("\n")}`,
        parts.join(" · "),
      );
    });
    const bar = createEl(doc, "div", "pk-ui__submit");
    bar.append(submit);
    root.append(bar);
  }

  const checklist = list(spec.checklist);
  if (checklist.length) {
    const saved = rec(storeGet(win, "check:" + key)) ?? {};
    const wrap = createEl(doc, "div", "pk-ui__checklist");
    const count = createEl(doc, "div", "pk-ui__count");
    const refresh = (): void => {
      const all = wrap.querySelectorAll("input").length;
      const on = wrap.querySelectorAll("input:checked").length;
      count.textContent = `${on} / ${all}`;
      root.classList.toggle("is-complete", all > 0 && on === all);
    };
    checklist.forEach((item, i) => {
      const ir = rec(item);
      const text = String(ir ? (ir.text ?? "") : item);
      const lab = createEl(doc, "label", "pk-check");
      const cb = createInput(doc, "pk-check__box pk-todo__box", "checkbox");
      cb.checked = String(i) in saved ? Boolean(saved[String(i)]) : Boolean(ir?.done);
      cb.addEventListener("change", () => {
        saved[String(i)] = cb.checked;
        storeSet(win, "check:" + key, saved);
        refresh();
      });
      lab.append(cb, createEl(doc, "span", "", text));
      wrap.append(lab);
    });
    root.append(wrap, count);
    refresh();
  }

  box.append(root);
  if (done) {
    const mark = done.mark;
    if (mark != null) {
      root.querySelectorAll<HTMLElement>(".pk-ui__buttons > .pk-chip, .pk-card").forEach((n) => {
        if (n.dataset.i === String(mark)) {
          n.classList.add("is-chosen");
        }
      });
    }
    lock(done.summary ? String(done.summary) : "");
  }
}

/* ── 表格排序 ── */
const toNum = (s: string): number | null => {
  const t = s.replace(/[,，\s¥￥$%元]/g, "");
  return t !== "" && !Number.isNaN(Number(t)) ? Number(t) : null;
};

export function makeTableSortable(table: HTMLTableElement): void {
  if (table.hasAttribute("data-pk-sort")) {
    return;
  }
  const head = table.querySelector<HTMLTableRowElement>("thead tr");
  const body = table.querySelector<HTMLTableSectionElement>("tbody");
  if (!head || !body || body.rows.length < 2) {
    table.setAttribute("data-pk-nosort", "");
    return;
  }
  table.setAttribute("data-pk-sort", "");
  const nestedControl =
    "a[href],button,input,select,textarea,label,summary,[tabindex],audio[controls],video[controls]," +
    '[contenteditable]:not([contenteditable="false" i]),[role=button],[role=link],[role=checkbox],' +
    "[role=radio],[role=switch],[role=menuitem],[role=option],[role=tab]";
  const heads = Array.from(head.cells);
  heads.forEach((th, col) => {
    th.tabIndex = 0;
    const go = (): void => {
      const dir = th.getAttribute("aria-sort") === "ascending" ? -1 : 1;
      for (const c of heads) {
        c.removeAttribute("aria-sort");
      }
      th.setAttribute("aria-sort", dir === 1 ? "ascending" : "descending");
      const rows = Array.from(body.rows);
      const cellText = (r: HTMLTableRowElement): string =>
        r.cells.item(col)?.textContent?.trim() ?? "";
      const nums = rows.every((r) => toNum(cellText(r)) !== null);
      rows.sort((a, b) => {
        const x = cellText(a);
        const y = cellText(b);
        return (
          dir *
          (nums
            ? (toNum(x) ?? 0) - (toNum(y) ?? 0)
            : x.localeCompare(y, "zh-Hans-CN", { numeric: true }))
        );
      });
      for (const r of rows) {
        body.append(r);
      }
    };
    th.addEventListener("click", (e) => {
      if (e.defaultPrevented) {
        return;
      }
      // 只看命中点到表头之间的原始路径，子控件处理点击时可能已经移除了图标。
      for (const node of e.composedPath()) {
        if (node === th) {
          go();
          return;
        }
        if ((node as Element).matches?.(nestedControl)) {
          return;
        }
      }
    });
    th.addEventListener("keydown", (e: KeyboardEvent) => {
      // 部分输入法只在组字期间报告 229。
      // oxlint-disable-next-line unicorn/prefer-keyboard-event-key
      if (e.target !== th || e.defaultPrevented || e.isComposing || e.keyCode === 229) {
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        go();
      }
    });
  });
}
