/** One non-fenced line of the native Study Desk conversation. */
export function appendDeskParagraph(
  host: HTMLElement,
  line: string,
  renderInline: (paragraph: HTMLElement, text: string) => void,
): void {
  if (!line.trim()) {
    return;
  }
  const p = host.ownerDocument.createElement("p");
  if (/^[-*]\s/.test(line)) {
    p.className = "pk-chat-list";
  }
  const heading = /^(#{1,6})\s+/.exec(line);
  const content = heading ? line.slice(heading[0].length) : line;
  renderInline(p, content.replace(/^[-*]\s+/, ""));
  // Keep the existing paragraph layout and derive the name from its rendered children.
  if (heading && p.textContent?.trim()) {
    p.setAttribute("role", "heading");
    p.setAttribute("aria-level", String(heading[1].length));
  }
  host.append(p);
}
