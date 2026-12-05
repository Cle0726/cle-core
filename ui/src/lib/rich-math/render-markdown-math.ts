import katex from "katex";
import "katex/contrib/mhchem";
import "katex/dist/katex.min.css";
import { isDisplayMath, katexOptions } from "./rich-math.ts";

/** Only called on markdown-it formula placeholders after Markdown sanitization. */
export function renderMarkdownMath(fragment: DocumentFragment): void {
  for (const node of fragment.querySelectorAll<HTMLElement>(".pk-math")) {
    const tex = node.textContent ?? "";
    const display = isDisplayMath(Array.from(node.classList));
    try {
      katex.render(tex, node, {
        ...katexOptions(display),
        throwOnError: true,
        maxSize: 100,
      });
    } catch {
      // KaTeX may clear the host before detecting an error. Restore the exact input.
      node.textContent = tex;
      node.classList.add("is-error");
    }
    node.setAttribute("data-pk-tex", tex);
    // Packaged Super Pinkie still runs its legacy renderer. It skips these nodes.
    node.setAttribute("data-pk-done", "");
  }
}
