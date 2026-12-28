// C.le.: the added/removed lines of a file change, inside the chat's tool step.
import { html, nothing } from "lit";
import type { ToolCard } from "../../../lib/chat/chat-types.ts";
import { isToolCardError } from "../../../lib/chat/tool-cards.ts";
import {
  buildToolDiff,
  type ToolDiff,
  type ToolDiffFile,
  type ToolDiffLine,
} from "../../../lib/chat/tool-diff.ts";
import { localizedChromeLabel } from "../phrases.ts";

// Rows re-render on every stream tick; the arguments object of a call is stable.
const diffByArgs = new WeakMap<object, ToolDiff | null>();

/** The change to show for a tool step; a failed call changed nothing. */
export function toolCardDiff(card: ToolCard): ToolDiff | null {
  const args = card.args;
  if (!args || typeof args !== "object" || isToolCardError(card)) {
    return null;
  }
  let diff = diffByArgs.get(args);
  if (diff === undefined) {
    diff = buildToolDiff(card.name, args);
    diffByArgs.set(args, diff);
  }
  return diff;
}

function statPart(kind: "add" | "del", text: string) {
  return html`<span class="chat-tool-diffstat__${kind}">${text}</span>`;
}

/** `+3 −1` after the step's line, so the size of a change shows without opening it. */
export function renderToolDiffStat(diff: ToolDiff | null) {
  if (!diff || !(diff.added || diff.removed || diff.written)) {
    return nothing;
  }
  return html`<span class="chat-tool-diffstat">
    ${diff.added ? statPart("add", `+${diff.added}`) : nothing}
    ${diff.removed ? statPart("del", `−${diff.removed}`) : nothing}
    ${diff.written
      ? html`<span>${localizedChromeLabel(`${diff.written} written lines`)}</span>`
      : nothing}
  </span>`;
}

function fileNote(action: ToolDiffFile["action"]): string {
  if (action === "create") {
    return localizedChromeLabel("New file");
  }
  if (action === "delete") {
    return localizedChromeLabel("Deleted file");
  }
  return action === "write" ? localizedChromeLabel("Whole file written") : "";
}

const SIGNS = { add: "+", del: "−", ctx: "", gap: "" } as const;

function renderLine(line: ToolDiffLine) {
  const text = line.kind === "gap" ? `⋯ ${line.text}` : line.text;
  return html`<div class="chat-tool-diff__line" data-kind=${line.kind}>
    <span class="chat-tool-diff__sign" aria-hidden="true">${SIGNS[line.kind]}</span>
    <span class="chat-tool-diff__text">${text}</span>
  </div>`;
}

function renderFile(file: ToolDiffFile) {
  const heading = [file.path, fileNote(file.action)].filter(Boolean).join(" · ");
  return html`<div class="chat-tool-diff__file" data-action=${file.action}>
    ${heading ? html`<div class="chat-tool-diff__heading">${heading}</div>` : nothing}
    ${file.lines.map(renderLine)}
  </div>`;
}

export function renderToolDiffBlock(diff: ToolDiff) {
  return html`<div class="chat-tool-diff">
    ${diff.everyMatch
      ? html`<div class="chat-tool-diff__heading">
          ${localizedChromeLabel("Applied to every match")}
        </div>`
      : nothing}
    ${diff.files.map(renderFile)}
    ${diff.hidden
      ? html`<div class="chat-tool-diff__heading">
          ${localizedChromeLabel(`${diff.hidden} more lines not shown`)}
        </div>`
      : nothing}
  </div>`;
}
