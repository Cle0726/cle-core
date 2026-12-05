/* Independent party space, mounted only in the chat's right workspace rail. */

export const PARTY_ENTRY_ID = "pinkie-party-entry";
export const PARTY_ENTRY_HREF = "http://127.0.0.1:18889/";
export const PARTY_ENTRY_TITLE = "进入碧琪的派对空间";
export const PARTY_ENTRY_ARIA_LABEL = "进入派对空间";
export const PARTY_ENTRY_LABEL_TEXT = "派对空间";

interface PartyNativeMessageHandlerWindow extends Window {
  webkit?: {
    messageHandlers?: {
      laolaoParty?: { postMessage: (message: unknown) => void };
    };
  };
}

export function createPartyEntryStyleText(): string {
  return `
    #${PARTY_ENTRY_ID}{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;margin:auto 2px 0;padding:9px 0;min-height:96px;flex-shrink:0;border:0;border-radius:18px;color:#b04e81;background:linear-gradient(180deg,#fff5fb00,#fff5fb99 40%,#fbdcf155);text-decoration:none;user-select:none;-webkit-user-select:none;transition:background .2s,transform .2s}
    #${PARTY_ENTRY_ID} img{width:32px;height:32px;object-fit:cover;border-radius:50%;pointer-events:none;-webkit-user-drag:none;box-shadow:0 2px 9px #c06a9930;transition:transform .25s}
    #${PARTY_ENTRY_ID} span{writing-mode:vertical-rl;font-size:11px;font-weight:500;letter-spacing:4px;line-height:1}
    #${PARTY_ENTRY_ID}:hover{background:#fff5fbc9}#${PARTY_ENTRY_ID}:hover img{transform:translateY(-2px) rotate(-5deg)}
    #${PARTY_ENTRY_ID}:focus-visible{outline:2px solid #df8db6;outline-offset:-2px}
    .chat-workspace-rail:not(.chat-workspace-rail--collapsed) #${PARTY_ENTRY_ID}{flex-direction:row;min-height:54px;margin:auto 12px 0;padding:8px}
    .chat-workspace-rail:not(.chat-workspace-rail--collapsed) #${PARTY_ENTRY_ID} span{writing-mode:horizontal-tb;letter-spacing:2px}
    @media(prefers-reduced-motion:reduce){#${PARTY_ENTRY_ID},#${PARTY_ENTRY_ID} img{transition:none}}
  `;
}

function handlePartyEntryClick(event: MouseEvent): void {
  const native = (window as PartyNativeMessageHandlerWindow).webkit?.messageHandlers?.laolaoParty;
  if (native) {
    event.preventDefault();
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- WKWebView message handler, not window.postMessage: no targetOrigin.
    native.postMessage({ action: "open" });
  }
}

function createPartyEntryLink(assetURL: string): HTMLAnchorElement {
  const link = document.createElement("a");
  link.id = PARTY_ENTRY_ID;
  link.href = PARTY_ENTRY_HREF;
  link.title = PARTY_ENTRY_TITLE;
  link.setAttribute("aria-label", PARTY_ENTRY_ARIA_LABEL);

  const art = document.createElement("img");
  art.src = assetURL;
  art.alt = "";
  art.draggable = false;

  const label = document.createElement("span");
  label.textContent = PARTY_ENTRY_LABEL_TEXT;

  link.append(art, label);
  link.addEventListener("click", handlePartyEntryClick);
  return link;
}

/**
 * Mounts (or reuses) the party entry link inside `rail`. Idempotent: if the
 * link already lives in `rail`, it is returned unchanged; if it lives
 * elsewhere, it is removed and recreated inside `rail`.
 */
export function mountPartyEntry(rail: Element, assetURL: string): HTMLAnchorElement {
  const existing = document.getElementById(PARTY_ENTRY_ID);
  if (existing?.parentElement === rail) {
    return existing as HTMLAnchorElement;
  }
  existing?.remove();
  const link = createPartyEntryLink(assetURL);
  rail.append(link);
  return link;
}
