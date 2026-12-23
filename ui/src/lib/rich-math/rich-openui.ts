// Native OpenUI card renderer. The product supplies only the pinned local parser.
import { CONTROL_UI_BASE_PATH_ATTRIBUTE } from "../../../../src/gateway/control-ui-contract.js";
import { inferBasePathFromPathname, normalizeBasePath } from "../../app-route-paths.ts";
import { makeTableSortable } from "./rich-ui-card.ts";

type Catalog = Map<string, { params: { name: string; required: boolean }[] }>;
type AstElement = {
  type: string;
  typeName: string;
  partial?: boolean;
  hasDynamicProps?: boolean;
  props: Record<string, unknown>;
};
export type OpenUIParser = (
  source: string,
  catalog: Catalog,
) => {
  root: AstElement | null;
  meta: { statementCount: number; incomplete: boolean; errors: unknown[]; unresolved: unknown[] };
};

/** Resolve the pinned Product parser relative to the UI mount, not a chat route. */
export function resolveOpenUIParserUrl(win: Window & Record<string, unknown>, doc: Document): URL {
  const path = "./vendor/openui/lang-core.js";
  const explicit = win["__OPENCLAW_CONTROL_UI_BASE_PATH__"];
  const configured =
    typeof explicit === "string"
      ? explicit
      : doc.documentElement.getAttribute(CONTROL_UI_BASE_PATH_ATTRIBUTE);
  const basePath =
    configured === null
      ? inferBasePathFromPathname(win.location.pathname)
      : normalizeBasePath(configured);
  const base = new URL(`${basePath}/`, win.location.origin);
  const expected = new URL(path, base);
  const resolve = win["__pinkieAsset"];
  const url = new URL(typeof resolve === "function" ? resolve(path) : path, base);
  if (
    url.origin !== win.location.origin ||
    url.protocol !== win.location.protocol ||
    url.pathname !== expected.pathname ||
    url.username ||
    url.password
  ) {
    throw new Error("OpenUI parser must be a local asset");
  }
  return url;
}

export async function loadOpenUIParser(
  win: Window & Record<string, unknown>,
  doc: Document,
): Promise<OpenUIParser> {
  const url = resolveOpenUIParserUrl(win, doc);
  const core = (await import(/* @vite-ignore */ url.href)) as { parse?: OpenUIParser };
  if (typeof core.parse !== "function") {
    throw new Error("OpenUI parser unavailable");
  }
  return core.parse;
}

// The official OpenUI parser resolves positional props. Only inert, literal data
// is allowed across the boundary; no action, expression, network or HTML runtime.
const catalog = new Map(
  Object.entries({
    Card: ["title", "body"],
    Text: ["value"],
    Choices: ["label", "items"],
    Checklist: ["label", "items"],
    Table: ["label", "columns", "rows"],
    Bars: ["label", "unit", "labels", "values"],
  }).map(([type, keys]) => [type, { params: keys.map((name) => ({ name, required: true })) }]),
);

function check(valid: unknown): asserts valid {
  if (!valid) {
    throw new Error("Invalid OpenUI card");
  }
}
function label(value: unknown, limit = 120) {
  check(
    typeof value === "string" &&
      value.trim() &&
      value.length <= limit &&
      !/[\u202a-\u202e\u2066-\u2069]/.test(value) &&
      !Array.from(value).some((ch) => {
        const n = ch.charCodeAt(0);
        return n < 9 || (n > 10 && n < 32);
      }),
  );
  return value.trim();
}
function list(items: unknown, max: number): unknown[] {
  check(Array.isArray(items) && items.length && items.length <= max);
  return items;
}

function readCard(source: string, parse: OpenUIParser) {
  check(source.length <= 16000);
  // Bound nesting and reject references before parsing, including cycles and
  // amplification via repeated nested references. Quoted data is never evaluated.
  const syntax = source.replace(/"(?:[^"\\\r\n]|\\.)*"/g, '""');
  check(/^root\s*=\s*Card\s*\(/.test(syntax));
  const rest = syntax
    .replace(/^root\s*=\s*Card/, "")
    .replace(/\b(?:Text|Choices|Checklist|Table|Bars)(?=\s*\()/g, "");
  check(!/[^\s"()[\],.0-9]/.test(rest));
  let depth = 0;
  for (const char of syntax) {
    if ("[(".includes(char)) {
      check(++depth <= 6);
    }
    if ("])".includes(char)) {
      check(--depth >= 0);
    }
  }
  check(!depth && (syntax.match(/\(/g) || []).length <= 9);
  const { root, meta } = parse(source, catalog);
  check(
    meta.statementCount === 1 && !meta.incomplete && !meta.errors.length && !meta.unresolved.length,
  );
  check(root?.typeName === "Card" && !root.partial && !root.hasDynamicProps);
  const body = list(root.props.body, 8);
  check(
    body.every((n): n is AstElement => {
      if (!n || typeof n !== "object") {
        return false;
      }
      const el = n as Partial<AstElement>;
      return (
        el.type === "element" &&
        typeof el.typeName === "string" &&
        catalog.has(el.typeName) &&
        el.typeName !== "Card" &&
        !el.partial &&
        !el.hasDynamicProps &&
        el.props !== null &&
        typeof el.props === "object"
      );
    }),
  );
  return { title: label(root.props.title), body };
}

function draft(pane: Element | null, text: string, previous: string) {
  const box = pane?.querySelector<HTMLTextAreaElement>(
    ".agent-chat__composer-combobox textarea, .agent-chat__input textarea, textarea.chat-input",
  );
  if (!box || box.disabled || box.readOnly || !box.isConnected) {
    return false;
  }
  if (box.value.split("\n").at(-1) === text) {
    return true;
  }
  // Switching choices replaces only the untouched line this card just inserted.
  const replace = previous && (box.value === previous || box.value.endsWith("\n" + previous));
  const next =
    (replace ? box.value.slice(0, -previous.length) : box.value + (box.value ? "\n" : "")) + text;
  if (box.maxLength >= 0 && next.length > box.maxLength) {
    return false;
  }
  const view = box.ownerDocument.defaultView;
  if (!view) {
    return false;
  }
  const set = Object.getOwnPropertyDescriptor(view.HTMLTextAreaElement.prototype, "value")?.set;
  if (!set) {
    return false;
  }
  set.call(box, next);
  box.dispatchEvent(new view.Event("input", { bubbles: true }));
  box.focus();
  box.setSelectionRange(next.length, next.length);
  return true;
}

export function renderOpenUI(
  box: HTMLElement,
  source: string,
  parse: OpenUIParser,
  pane: () => Element | null,
) {
  function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const node = box.ownerDocument.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }
  const { title, body } = readCard(source, parse);
  const card = el("section", "pk-oui");
  card.setAttribute("aria-label", title);
  card.append(el("strong", "pk-oui__title", title));
  const button = (text: string) => {
    const b = el("button", "pk-oui__button", text);
    b.type = "button";
    return b;
  };
  const views = new Map<string, HTMLElement>();
  const paired = ["Table", "Bars"].every(
    (type) => body.filter((n) => n.typeName === type).length === 1,
  );
  for (const { typeName: type, props: p } of body) {
    if (type === "Text") {
      card.append(el("p", "pk-oui__text", label(p.value, 600)));
      continue;
    }
    const fold =
      type === "Checklist" && body.some((n) => !["Text", "Checklist"].includes(n.typeName));
    const section = el(fold ? "details" : "section", "pk-oui__section");
    section.dataset.component = type;
    const sectionLabel = label(p.label);
    section.setAttribute("aria-label", sectionLabel);
    const heading = el(fold ? "summary" : "strong", "pk-oui__heading", sectionLabel);
    if (paired && (type === "Table" || type === "Bars")) {
      views.set(type, section);
      const switcher = button(type === "Table" ? "看图表" : "看表格");
      const controls = el("span", "pk-oui__tabs");
      controls.append(switcher);
      heading.append(controls);
      section.hidden = type === "Table";
      switcher.addEventListener("click", () => {
        const next = views.get(type === "Table" ? "Bars" : "Table");
        if (!next) {
          return;
        }
        section.hidden = true;
        next.hidden = false;
        next
          .querySelector<HTMLButtonElement>(".pk-oui__tabs button")
          ?.focus({ preventScroll: true });
      });
    }
    section.append(heading);
    card.append(section);
    if (type === "Table") {
      const columns = list(p.columns, 8).map((c) => label(c));
      const wrap = el("div", "pk-oui__scroll");
      const table = el("table", "pk-oui__table");
      table.setAttribute("aria-label", sectionLabel);
      const head = table.createTHead().insertRow();
      for (const column of columns) {
        const th = el("th", "", column);
        th.scope = "col";
        th.title = "按此列排序";
        head.append(th);
      }
      const tbody = table.createTBody();
      for (const row of list(p.rows, 30)) {
        check(Array.isArray(row) && row.length === columns.length);
        const tr = tbody.insertRow();
        for (const value of row) {
          tr.insertCell().textContent = Number.isFinite(value) ? String(value) : label(value, 240);
        }
      }
      makeTableSortable(table);
      wrap.append(table);
      section.append(wrap);
    } else if (type === "Bars") {
      const labels = list(p.labels, 12).map((x) => label(x));
      const values = list(p.values, 12);
      check(
        values.length === labels.length &&
          values.every((n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0),
      );
      check(typeof p.unit === "string" && p.unit.length <= 16);
      const unit = p.unit;
      const total = values.reduce((a, b) => a + b, 0);
      check(Number.isFinite(total));
      const toggle = button("看占比");
      toggle.disabled = total === 0;
      (heading.querySelector(".pk-oui__tabs") || heading).append(toggle);
      const rows = labels.map((name, i) => {
        const row = el("div", "pk-oui__bar");
        const track = el("div", "pk-oui__track");
        const fill = el("span", "pk-oui__fill");
        const value = el("span", "pk-oui__value");
        track.append(fill);
        row.append(el("span", "", name), track, value);
        section.append(row);
        const amount = values[i]!;
        return (percent: boolean) => {
          fill.style.width = (amount / (percent ? total : Math.max(...values) || 1)) * 100 + "%";
          value.textContent = percent
            ? ((amount / total) * 100).toFixed(1) + "%"
            : String(amount) + unit;
        };
      });
      const draw = (percent: boolean) => {
        toggle.setAttribute("aria-pressed", String(percent));
        toggle.textContent = percent ? "看原值" : "看占比";
        rows.forEach((update) => update(percent));
      };
      toggle.addEventListener("click", () => draw(toggle.getAttribute("aria-pressed") !== "true"));
      draw(false);
    } else {
      const items = list(p.items, 16).map((x) => label(x));
      const status = el("span", "pk-oui__status");
      status.setAttribute("role", "status");
      if (type === "Choices") {
        const toolbar = el("div", "pk-oui__choices");
        let previous = "";
        status.textContent = "点选填入草稿，不会自动发送";
        for (const item of items) {
          const select = button(item);
          select.setAttribute("aria-pressed", "false");
          select.addEventListener("click", () => {
            const text = sectionLabel.replace(/[？?：:]$/, "") + "：" + item;
            const ok = draft(pane(), text, previous);
            if (ok) {
              previous = text;
              for (const b of toolbar.querySelectorAll("button")) {
                b.setAttribute("aria-pressed", String(b === select));
              }
            }
            status.textContent = ok ? "已填入草稿，请检查后发送" : "请在原对话中打开输入框再试";
          });
          toolbar.append(select);
        }
        toolbar.append(status);
        section.append(toolbar);
      } else if (type === "Checklist") {
        const progress = el("progress", "pk-oui__progress");
        progress.max = items.length;
        progress.setAttribute("aria-label", sectionLabel);
        const inputs = items.map((item) => {
          const row = el("label", "pk-oui__check");
          const input = el("input");
          input.type = "checkbox";
          row.append(input, el("span", "", item));
          section.append(row);
          return input;
        });
        const update = () => {
          progress.value = inputs.filter((x) => x.checked).length;
          status.textContent = progress.value + " / " + items.length;
        };
        heading.append(status);
        section.append(progress);
        inputs.forEach((input) => input.addEventListener("change", update));
        update();
      }
    }
  }
  box.append(card);
}
