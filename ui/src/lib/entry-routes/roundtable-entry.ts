/* Independent relay-model roundtable, next to Party Space in the workspace rail. */

export const ROUNDTABLE_ENTRY_ID = "pinkie-roundtable-entry";
export const ROUNDTABLE_ENTRY_HREF = "http://127.0.0.1:18891/";
export const ROUNDTABLE_ENTRY_TITLE = "进入灵感圆桌";
export const ROUNDTABLE_ENTRY_ARIA_LABEL = "进入灵感圆桌";
export const ROUNDTABLE_ENTRY_LABEL_TEXT = "灵感圆桌";

interface RoundtableNativeMessageHandlerWindow extends Window {
  webkit?: {
    messageHandlers?: {
      laolaoRoundtable?: { postMessage: (message: unknown) => void };
    };
  };
}

export function createRoundtableEntryStyleText(): string {
  return `
    #${ROUNDTABLE_ENTRY_ID}{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;min-height:100px;margin:5px 2px 20px;padding:8px 0;flex-shrink:0;border:0;border-radius:18px;color:#8d546b;background:linear-gradient(180deg,#fffafc12,#fff8fbb8 48%,#f0d9e16b);text-decoration:none;user-select:none;-webkit-user-select:none;transition:background .24s,transform .24s,box-shadow .24s}
    #${ROUNDTABLE_ENTRY_ID} img{width:48px;height:48px;object-fit:contain;pointer-events:none;-webkit-user-drag:none;filter:drop-shadow(0 5px 7px #58263825);transition:transform .32s}
    #${ROUNDTABLE_ENTRY_ID} span{writing-mode:vertical-rl;font-size:11px;font-weight:550;letter-spacing:3px;line-height:1}
    #${ROUNDTABLE_ENTRY_ID}:hover{background:#fff9fbd9;box-shadow:inset 0 0 0 1px #c88aa126}#${ROUNDTABLE_ENTRY_ID}:hover img{transform:translateY(-2px) rotate(2deg) scale(1.04)}
    #${ROUNDTABLE_ENTRY_ID}:focus-visible{outline:2px solid #c6819e;outline-offset:-2px}
    .chat-workspace-rail:not(.chat-workspace-rail--collapsed) #${ROUNDTABLE_ENTRY_ID}{flex-direction:row;min-height:58px;margin:7px 12px 12px;padding:7px 10px}
    .chat-workspace-rail:not(.chat-workspace-rail--collapsed) #${ROUNDTABLE_ENTRY_ID} img{width:42px;height:42px}.chat-workspace-rail:not(.chat-workspace-rail--collapsed) #${ROUNDTABLE_ENTRY_ID} span{writing-mode:horizontal-tb;letter-spacing:2px}
    @media(prefers-reduced-motion:reduce){#${ROUNDTABLE_ENTRY_ID},#${ROUNDTABLE_ENTRY_ID} img{transition:none}}
  `;
}

function handleRoundtableEntryClick(event: MouseEvent): void {
  const native = (window as RoundtableNativeMessageHandlerWindow).webkit?.messageHandlers
    ?.laolaoRoundtable;
  if (native) {
    event.preventDefault();
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- WKWebView message handler, not window.postMessage: no targetOrigin.
    native.postMessage({ action: "open" });
  }
}

function createRoundtableEntryLink(assetURL: string): HTMLAnchorElement {
  const link = document.createElement("a");
  link.id = ROUNDTABLE_ENTRY_ID;
  link.href = ROUNDTABLE_ENTRY_HREF;
  link.title = ROUNDTABLE_ENTRY_TITLE;
  link.setAttribute("aria-label", ROUNDTABLE_ENTRY_ARIA_LABEL);

  const art = document.createElement("img");
  art.src = assetURL;
  art.alt = "";
  art.draggable = false;

  const label = document.createElement("span");
  label.textContent = ROUNDTABLE_ENTRY_LABEL_TEXT;

  link.append(art, label);
  link.addEventListener("click", handleRoundtableEntryClick);
  return link;
}

/**
 * Mounts (or reuses) the roundtable entry link inside `rail`. Idempotent: if
 * the link already lives in `rail`, it is returned unchanged; if it lives
 * elsewhere, it is removed and recreated inside `rail`.
 */
export function mountRoundtableEntry(rail: Element, assetURL: string): HTMLAnchorElement {
  const existing = document.getElementById(ROUNDTABLE_ENTRY_ID);
  if (existing?.parentElement === rail) {
    return existing as HTMLAnchorElement;
  }
  existing?.remove();
  const link = createRoundtableEntryLink(assetURL);
  rail.append(link);
  return link;
}
