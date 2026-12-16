import {
  baseName,
  filesTouchedThisTurn,
  type MetreHistoryItem,
  type TouchedFile,
} from "./index.ts";

type Pane = HTMLElement & { state?: { chatMessages?: MetreHistoryItem[]; sessionKey?: string } };
type Host = {
  document?: Document;
  Pinkie?: { metreFileRows?: unknown };
  __pinkieMessageActions?: {
    historyItem?(id: string, history: MetreHistoryItem[]): MetreHistoryItem | null;
  };
  __pinkieWorkbench?: {
    state?: { root?: string };
    show?(): unknown;
    rel?(path: string): string;
    open?(path: string, options: { pinned: true }): unknown;
    diff?(path: string): unknown;
  };
};
type Outcome = "diff" | "open" | "unavailable" | "stale";
const actionsKey = "__pinkieMessageActions";
const workbenchKey = "__pinkieWorkbench";
const limit = 6;

function buildRow(doc: Document, files: TouchedFile[]) {
  function span(cls: string, text: string) {
    const node = doc.createElement("span");
    node.className = cls;
    node.textContent = text;
    return node;
  }
  const row = doc.createElement("div");
  row.className = "pk-mfile-row";
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "这一轮的文件");
  row.append(span("pk-mfile-row__label", "文件"));
  for (const { path, changed } of files.slice(0, limit)) {
    const chip = doc.createElement("button");
    chip.type = "button";
    chip.className = "pk-mfile-chip";
    chip.dataset.path = path;
    chip.dataset.action = changed ? "diff" : "open";
    chip.title = (changed ? "在工作台看改动：" : "在工作台打开：") + path;
    chip.setAttribute("aria-label", (changed ? "看改动 " : "打开 ") + path);
    chip.append(span("pk-mfile-chip__text", baseName(path)));
    if (changed) {
      chip.append(span("pk-mfile-chip__tag", "改动"));
    }
    row.append(chip);
  }
  if (files.length > limit) {
    row.append(span("pk-mfile-row__more", `还有 ${files.length - limit} 个`));
  }
  return row;
}

// The existing injection schedules paints, delegates clicks and owns R5②.
// Resolve all three late-bound dependencies when used, in either boot order.
export function installMetreFileRows(host: Host = globalThis as unknown as Host) {
  if (!host.document || (!host.Pinkie && !Object.isExtensible(host))) {
    return;
  }
  const doc = host.document;
  const ns = (host.Pinkie ??= {});
  if (ns.metreFileRows || !Object.isExtensible(ns)) {
    return;
  }
  const pane = () =>
    doc.querySelector<Pane>("openclaw-chat-pane[active]") ??
    doc.querySelector<Pane>("openclaw-chat-pane");
  // A click can arrive after the pane has changed but before the next paint.
  // Remember who rendered the row, not just the session at click time.
  const owners = new WeakMap<Element, { pane: Pane; session: string | undefined; id: string }>();
  function turn(current: Pane, group: Element) {
    const history = current.state?.chatMessages;
    const id = Array.from(group.querySelectorAll<HTMLElement>(".chat-bubble[data-message-id]")).at(
      -1,
    )?.dataset.messageId;
    if (!id || !Array.isArray(history) || !history.length) {
      return undefined;
    }
    const item = host[actionsKey]?.historyItem?.(id, history);
    const index = item ? history.indexOf(item) : -1;
    return index < 0 ? undefined : { id, files: filesTouchedThisTurn(history, index) };
  }
  function owns(row: Element, current: Pane, id: string) {
    const owner = owners.get(row);
    return (
      owner?.pane === current && owner.session === current.state?.sessionKey && owner.id === id
    );
  }
  function paint() {
    const current = pane();
    if (!current) {
      return;
    }
    for (const group of current.querySelectorAll(".chat-group.assistant")) {
      const old = group.querySelector<HTMLElement>(".pk-mfile-row");
      const data = turn(current, group);
      if (!data?.files.length) {
        old?.remove();
        continue;
      }
      const { id, files } = data;
      // Paths can contain both "|" and "*", so use an unambiguous identity.
      const signature = JSON.stringify(files);
      if (old?.dataset.pkFiles === signature && owns(old, current, id)) {
        continue;
      }
      const row = buildRow(doc, files);
      owners.set(row, { pane: current, session: current.state?.sessionKey, id });
      row.dataset.pkFiles = signature;
      const footer = group.querySelector(".chat-group-footer");
      if (old) {
        old.replaceWith(row);
      } else if (footer) {
        footer.before(row);
      } else {
        (group.querySelector(".chat-group-messages") ?? group).append(row);
      }
    }
  }

  const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
  function unavailable(chip: HTMLElement): Outcome {
    const row = chip.closest(".pk-mfile-row");
    if (row) {
      const note = row.querySelector(".pk-mfile-row__note") ?? doc.createElement("span");
      note.className = "pk-mfile-row__note";
      note.setAttribute("role", "status");
      note.textContent = "工作台现在打不开：放宽窗口，或回到聊天页再点";
      if (!note.parentNode) {
        row.append(note);
      }
      clearTimeout(timers.get(note));
      timers.set(
        note,
        setTimeout(() => note.remove(), 4000),
      );
    }
    return "unavailable";
  }

  async function dispatch(chip: HTMLElement): Promise<Outcome> {
    const current = pane();
    const session = current?.state?.sessionKey;
    const bench = host[workbenchKey];
    const root = bench?.state?.root;
    const { path, action } = chip.dataset;
    function stillListed(activePane: Pane) {
      const row = chip.closest(".pk-mfile-row");
      const group = row?.closest(".chat-group.assistant");
      if (!row || !group || chip.dataset.path !== path || chip.dataset.action !== action) {
        return false;
      }
      // Streaming may append to history while show() is pending. Recheck this
      // particular visible action instead of comparing entire history arrays.
      try {
        const data = turn(activePane, group);
        return (
          data &&
          owns(row, activePane, data.id) &&
          data.files
            .slice(0, limit)
            .some((file) => file.path === path && (file.changed ? "diff" : "open") === action)
        );
      } catch {
        // The late-bound history reader can disappear while the workbench opens.
        return false;
      }
    }
    const stale = () =>
      !current ||
      !current.contains(chip) ||
      current !== pane() ||
      current.state?.sessionKey !== session ||
      host[workbenchKey] !== bench ||
      (root && root !== bench?.state?.root) ||
      doc.documentElement.getAttribute("data-laolao-mode") !== "metre" ||
      !stillListed(current);
    if (!path || stale()) {
      return "stale";
    }
    try {
      const shown = await bench?.show?.();
      if (stale()) {
        return "stale";
      }
      if (!bench || !shown) {
        return unavailable(chip);
      }
      const file = bench.rel ? bench.rel(path) : path;
      if (!file) {
        return unavailable(chip);
      }
      if (action === "diff" && bench.diff) {
        await bench.diff(file);
        return "diff";
      }
      if (!bench.open) {
        return unavailable(chip);
      }
      await bench.open(file, { pinned: true });
      return "open";
    } catch {
      return stale() ? "stale" : unavailable(chip);
    }
  }
  const pending = new WeakMap<HTMLElement, Promise<Outcome>>();
  function openChip(chip: HTMLElement) {
    const running = pending.get(chip);
    if (running) {
      return running;
    }
    const task = dispatch(chip).finally(() => pending.delete(chip));
    pending.set(chip, task);
    return task;
  }
  const api = Object.freeze({ filesFor: filesTouchedThisTurn, paint, openChip });
  ns.metreFileRows = api;
  return api;
}
