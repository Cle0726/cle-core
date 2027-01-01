import { html } from "lit";
import { guard } from "lit/directives/guard.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import {
  streamingMarkdownChunks,
  type MarkdownRenderOptions,
} from "../../../components/markdown.ts";
import { i18n } from "../../../i18n/index.ts";
import { detectTextDirection } from "../../../lib/text-direction.ts";

/** A tool/status repaint must not walk all the completed blocks of an unchanged reply. */
export function renderStreamingText(markdown: string, options: MarkdownRenderOptions = {}) {
  const render = () => html`
    <div class="chat-text" dir="${detectTextDirection(markdown)}">
      ${streamingMarkdownChunks(markdown, options).map((part) =>
        "text" in part
          ? html`<div class="markdown-plain-text-fallback">${part.text}</div>`
          : unsafeHTML(part.html),
      )}
    </div>
  `;
  // KaTeX can finish loading without any new text. Keep that path live.
  if (markdown.includes("$") || markdown.includes("\\(") || markdown.includes("\\[")) {
    return render();
  }
  return guard(
    [
      markdown,
      i18n.getLocale(),
      options.codeBlockChrome,
      options.fileLinks,
      options.shortFileLinks,
      options.mentions,
    ],
    render,
  );
}
