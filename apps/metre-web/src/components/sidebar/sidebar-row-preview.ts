import { css } from "lit";

/** Native mouse tooltip text; never substitute the internal key for an unnamed session. */
export function rowPreviewTitle(label: string | undefined, key: string, status: string | null): string | null {
  const text = label?.trim();
  if (!text || text === key) {
    return null;
  }
  return status ? `${text} · ${status}` : text;
}

// Even when empty, reserve the same footprint outside the scrolling list.
// Hover is native and focus only changes the text in this strip; neither can
// move a row from under the pointer. AT already gets the full option name.
export const sidebarRowPreviewStyles = css`
  .row-preview {
    display: grid;
    flex: 0 0 76px;
    grid-template-rows: minmax(0, 1fr);
    box-sizing: border-box;
    min-width: 0;
    min-height: 0;
    margin: 0 6px 4px;
    padding: 4px 8px;
    border: 1px solid var(--metre-line-strong);
    border-radius: 6px;
    background: var(--metre-card);
    color: var(--metre-text);
    font-size: 12px;
    line-height: 1.3;
    overflow-wrap: anywhere;
    visibility: hidden;
  }
  .row-preview[data-open] {
    visibility: visible;
  }
  .row-preview-copy {
    min-height: 0;
    overflow: auto;
  }
  .row-preview-copy > span {
    display: block;
  }
  .row-preview-copy:focus-visible {
    outline: 2px solid var(--metre-accent);
    outline-offset: -2px;
  }
  .row-preview-status {
    color: var(--metre-sidebar-muted);
  }
`;
