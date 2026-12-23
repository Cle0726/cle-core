/* Independent party space, mounted only in the chat's right workspace rail. */

export const PARTY_ENTRY_ID = "pinkie-party-entry";
export const PARTY_ENTRY_TITLE = "派对空间（开发中）";
export const PARTY_ENTRY_LABEL_TEXT = "派对空间";
export const PARTY_ENTRY_DEV_TOAST = "这个模式还在开发中，碧琪先陪你在这里聊吧。";

const LEGACY_TOAST_KEY = "__laolaoToast";

// Match super-pinkie's domWatch.placeInRail ordering for the native entry
// mounts. Unknown rail children have rank -1 and are never moved.
const WORKSPACE_RAIL_ORDER = [
  "pinkie-night-rail-entry",
  "pinkie-laser-rail-entry",
  "laolao-browser-workspace-entry",
  PARTY_ENTRY_ID,
  "pinkie-roundtable-entry",
  "pinkie-power-entry",
];

/** Insert a new entry before the first known, higher-ranked rail child. */
export function insertRankedWorkspaceRailEntry(rail: Element, entry: HTMLElement): void {
  const rank = WORKSPACE_RAIL_ORDER.indexOf(entry.id);
  const next = Array.from(rail.children).find(
    (child) => WORKSPACE_RAIL_ORDER.indexOf(child.id) > rank,
  );
  rail.insertBefore(entry, next ?? null);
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

function handlePartyEntryClick(): void {
  const toast = (window as unknown as Record<string, unknown>)[LEGACY_TOAST_KEY];
  if (typeof toast === "function") {
    (toast as (message: string) => void)(PARTY_ENTRY_DEV_TOAST);
  }
}

function createPartyEntryButton(assetURL: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.id = PARTY_ENTRY_ID;
  button.title = PARTY_ENTRY_TITLE;

  const art = document.createElement("img");
  art.src = assetURL;
  art.alt = "";
  art.draggable = false;

  const label = document.createElement("span");
  label.textContent = PARTY_ENTRY_LABEL_TEXT;

  button.append(art, label);
  button.addEventListener("click", handlePartyEntryClick);
  return button;
}

/**
 * Mounts (or reuses) the party entry button inside `rail`. Idempotent: if the
 * entry already lives in `rail`, it is returned unchanged; if it lives
 * elsewhere, it is removed and recreated inside `rail`.
 */
export function mountPartyEntry(rail: Element, assetURL: string): HTMLButtonElement {
  const existing = document.getElementById(PARTY_ENTRY_ID);
  if (existing?.parentElement === rail) {
    return existing as HTMLButtonElement;
  }
  existing?.remove();
  const button = createPartyEntryButton(assetURL);
  insertRankedWorkspaceRailEntry(rail, button);
  return button;
}
