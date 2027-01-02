// Compact buttons keep their visible text as an accessible name at icon-only widths.
const paths: Record<string, string> = {
  select: "M5 3l14 10-7 1-3 7z",
  marquee:
    "M8 4H5a1 1 0 0 0-1 1v3m7-4h2m3 0h3a1 1 0 0 1 1 1v3m0 3v2m0 3v3a1 1 0 0 1-1 1h-3m-3 0h-2m-3 0H5a1 1 0 0 1-1-1v-3m0-3v-2",
  note: "M5 4h14a1 1 0 0 1 1 1v9l-6 6H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM14 20v-5a1 1 0 0 1 1-1h5M8 9h8",
  ink: "M4 16 16 4q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4m-5 10h7",
  box: "M6 5h12q3 0 3 3v8q0 3-3 3H6q-3 0-3-3V8q0-3 3-3Z",
  link: "M3 19h4q4 0 4-4V9q0-4 4-4h6m-4-4 4 4-4 4",
  undo: "M9 5 4 10l5 5m-5-5h10q6 0 6 6v2",
  redo: "M15 5l5 5-5 5m5-5H10q-6 0-6 6v2",
  search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15.5 15.5 21 21",
  archive: "M3 4h18v5H3zM5 9v11h14V9m-9 4h4",
  more: "M5 12h.8m5.8 0h.8m5.8 0h.8",
  detach: "M10 5H5v14h14v-5M13 3h8v8m0-8-10 10",
  dock: "M10 5H5v14h14v-5m-7-9v7h7m-7 0 9-9",
  shrink: "M4 10h6V4m0 6L3 3m17 11h-6v6m0-6 7 7",
  expand: "M4 10V4h6M4 4l6 6m10 4v6h-6m6 0-6-6",
  close: "M6 6l12 12M18 6 6 18",
  copy: "M8 8h12v12H8zM4 16V4h12",
  format: "M4 6h12M4 12h16M4 18h10M19 4l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z",
  delete: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7",
};

export function decorateWhiteboardButton(button: HTMLButtonElement, kind: string, text = false) {
  const doc = button.ownerDocument;
  const ns = "http://www.w3.org/2000/svg";
  const icon = doc.createElementNS(ns, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(ns, "path");
  path.setAttribute("d", paths[kind]);
  if (kind === "more") {
    path.setAttribute("stroke-width", "3");
  }
  icon.append(path);
  const label = doc.createElement("span");
  label.textContent = button.textContent;
  button.setAttribute("aria-label", label.textContent || button.title);
  button.classList.toggle("has-label", text);
  button.replaceChildren(icon, label);
}

export function setupWhiteboardMenus(
  bar: HTMLElement,
  search: HTMLButtonElement,
  find: HTMLElement,
  input: HTMLInputElement,
  more: HTMLButtonElement,
  files: HTMLElement,
) {
  const menus = new Map([
    [search, find],
    [more, files],
  ]);
  let active: HTMLButtonElement | undefined;
  function show(next?: HTMLButtonElement) {
    active = next;
    for (const [button, panel] of menus) {
      panel.hidden = next !== button;
      button.setAttribute("aria-expanded", String(!panel.hidden));
    }
    if (next === search) {
      input.focus({ preventScroll: true });
      input.select();
    } else if (next === more) {
      files.querySelector("button")?.focus({ preventScroll: true });
    }
  }
  for (const button of menus.keys()) {
    button.addEventListener("click", () => show(button === active ? undefined : button));
  }
  files.addEventListener("click", () => show());
  const dialog = bar.parentElement!;
  dialog.addEventListener("pointerdown", (event) => {
    if (
      active &&
      !event.composedPath().includes(active) &&
      !event.composedPath().includes(menus.get(active)!)
    ) {
      show();
    }
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.isComposing) {
      return;
    }
    if (event.key === "Escape" && active) {
      event.stopImmediatePropagation();
      event.preventDefault();
      const previous = active;
      show();
      previous.focus({ preventScroll: true });
    } else if (
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      event.key.toLowerCase() === "f" &&
      !(event.target as HTMLElement).closest("textarea, input:not([type=search])")
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      show(search);
    }
  });
  show();
  return () => show();
}
