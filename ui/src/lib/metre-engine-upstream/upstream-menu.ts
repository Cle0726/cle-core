/**
 * DOM half of the Metre engine menu's "whose model" row, migrated 1:1 from
 * the legacy laolao-metre-engine-upstream.js injection: its `item()` menu-item
 * builder and the `pk-eng-upstream` listener. The branching and escaping it
 * already had here (`decideUpstreamAction`, `esc` in ./metre-engine-upstream.ts)
 * are reused, not copied.
 *
 * The engine menu (laolao-metre-engine.js) dispatches `pk-eng-upstream` on the
 * models list after painting it, with `{row, rows, go}`; this appends one row:
 * - the gateway-served row (`upstream === "pinkie"`): 改回我自己的账号 -> go(own);
 * - a switchable row: 改用本机网关 -> go(to), with a "not ready" note when the
 *   target row is missing;
 * - a row that cannot switch but says why: a dimmed, aria-disabled row;
 * - nothing otherwise (older catalogs without `switchable`): never guess.
 */
import { decideUpstreamAction, esc, type UpstreamRow } from "./metre-engine-upstream.ts";

export const LABEL = "本机网关";

/** Builds one upstream menu item, as the injection's `item()`. */
export function upstreamItem(
  doc: Document,
  name: string,
  note: string,
  off = false,
): HTMLButtonElement {
  const node = doc.createElement("button");
  node.type = "button";
  node.className = `pk-eng-menu__item pk-eng-menu__item--upstream${off ? " pk-eng-menu__item--dim" : ""}`;
  node.setAttribute("role", "menuitem");
  const noteHtml = note
    ? `<span class="pk-eng-menu__note">${esc(note).replace(
        /(?:API )?密钥/g,
        '<span style="white-space:nowrap">$&</span>',
      )}</span>`
    : "";
  node.innerHTML = `<span class="pk-eng-menu__name">${esc(name)}</span>${noteHtml}`;
  if (off) {
    // Still a <button>: WebKit's Option+Tab stops on the dimmed row (#127).
    node.setAttribute("aria-disabled", "true");
    node.tabIndex = -1;
  }
  return node;
}

interface UpstreamDetail {
  row?: UpstreamRow;
  rows?: readonly UpstreamRow[];
  go?: (id: string) => void;
}

/**
 * Appends the upstream row for one `pk-eng-upstream` event, as the
 * injection's listener did. Returns the appended item, or `null`.
 */
export function handleUpstreamEvent(doc: Document, event: Event): HTMLButtonElement | null {
  const { row, rows = [], go } = ((event as CustomEvent).detail || {}) as UpstreamDetail;
  const menu = event.target as Element | null;
  // The injection's `menu instanceof Element`, without depending on a window.
  if (!row || typeof go !== "function" || !menu || (menu as Node).nodeType !== 1) {
    return null;
  }
  const action = decideUpstreamAction(row, rows);
  let node: HTMLButtonElement;
  switch (action.kind) {
    case "back-to-own":
      node = upstreamItem(doc, "改回我自己的账号", "");
      node.addEventListener("click", () => go(action.targetId));
      break;
    case "switch":
      node = upstreamItem(
        doc,
        `改用${LABEL}`,
        action.targetReady ? "" : `${LABEL}那一行还没准备好`,
      );
      node.addEventListener("click", () => go(action.targetId));
      break;
    case "disabled":
      node = upstreamItem(doc, `改用${LABEL}`, `用不了：${action.why}`, true);
      break;
    default:
      return null;
  }
  menu.append(node);
  return node;
}
