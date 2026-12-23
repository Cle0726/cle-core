/* Independent relay-model roundtable, next to Party Space in the workspace rail. */

import { insertRankedWorkspaceRailEntry } from "./party-entry.ts";

export const ROUNDTABLE_ENTRY_ID = "pinkie-roundtable-entry";
export const ROUNDTABLE_ENTRY_TITLE = "灵感圆桌（开发中）";
export const ROUNDTABLE_ENTRY_LABEL_TEXT = "灵感圆桌";
export const ROUNDTABLE_ENTRY_DEV_TOAST = "这个模式还在开发中，碧琪先陪你在这里聊吧。";

const LEGACY_TOAST_KEY = "__laolaoToast";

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

function handleRoundtableEntryClick(): void {
  const toast = (window as unknown as Record<string, unknown>)[LEGACY_TOAST_KEY];
  if (typeof toast === "function") {
    (toast as (message: string) => void)(ROUNDTABLE_ENTRY_DEV_TOAST);
  }
}

function createRoundtableEntryButton(assetURL: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.id = ROUNDTABLE_ENTRY_ID;
  button.title = ROUNDTABLE_ENTRY_TITLE;

  const art = document.createElement("img");
  art.src = assetURL;
  art.alt = "";
  art.draggable = false;

  const label = document.createElement("span");
  label.textContent = ROUNDTABLE_ENTRY_LABEL_TEXT;

  button.append(art, label);
  button.addEventListener("click", handleRoundtableEntryClick);
  return button;
}

/**
 * Mounts (or reuses) the roundtable entry button inside `rail`. Idempotent: if
 * the entry already lives in `rail`, it is returned unchanged; if it lives
 * elsewhere, it is removed and recreated inside `rail`.
 */
export function mountRoundtableEntry(rail: Element, assetURL: string): HTMLButtonElement {
  const existing = document.getElementById(ROUNDTABLE_ENTRY_ID);
  if (existing?.parentElement === rail) {
    return existing as HTMLButtonElement;
  }
  existing?.remove();
  const button = createRoundtableEntryButton(assetURL);
  insertRankedWorkspaceRailEntry(rail, button);
  return button;
}
