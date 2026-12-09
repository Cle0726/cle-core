/** Refresh the active pane when the page returns to the foreground. */
export function bindRunStatusVisibility(doc: Document, refresh: () => void): () => void {
  const onVisibilityChange = () => {
    if (!doc.hidden) {
      refresh();
    }
  };
  doc.addEventListener("visibilitychange", onVisibilityChange);
  return () => doc.removeEventListener("visibilitychange", onVisibilityChange);
}
