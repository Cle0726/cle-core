// Control UI module for the K6-26 sidebar command-palette helpers.
// Migrated from laolao-sidebar.js (lines 1927, 1933-1944): the
// "does this query look like a project/folder request" test, and the
// filter+map that turns pinkie.session.search results into palette
// items inside palette.searchSessions(). This module keeps only the
// pure query/result shaping -- no gwRequest, no palette object
// mutation, no request-id staleness check, no onNavigate wrapping.
// The caller still owns the async search call, the stale-request
// guard (`requestId !== this.sessionSearchId`), and assigning
// `palette.sessionItems`/`palette.activeIndex`.

/** Whether `query` looks like a request to create/find a project or folder (triggers the "打开文件夹建项目…" palette item). Mirrors paletteProjectMatch(). */
export function paletteProjectMatch(query: unknown): boolean {
  return /项目|文件夹|project|folder/i.test(String(query || ""));
}

/** The shape of one entry in `pinkie.session.search`'s `results` array, as read by the mapping below. */
export interface SessionSearchResultItem {
  key?: string;
  title?: string;
}

/** The shape of one command-palette item, as assigned into `palette.sessionItems`. */
export interface PaletteSessionItem {
  id: string;
  label: string;
  icon: string;
  category: string;
  action: string;
}

/**
 * The session search results belonging to `agentId`, mapped to palette
 * items. Mirrors the `.filter(item => String(item?.key||'').startsWith('agent:'+agentId+':'))`
 * `.map(...)` chain in palette.searchSessions() exactly, including the
 * '新会话' fallback label and the fixed 'messageSquare' icon / 'chats'
 * category.
 */
export function mapSessionSearchResults(
  results: readonly SessionSearchResultItem[],
  agentId: string,
): PaletteSessionItem[] {
  const prefix = `agent:${agentId}:`;
  return results
    .filter((item) => String(item?.key || "").startsWith(prefix))
    .map((item) => ({
      id: `session-${item.key}`,
      label: item.title || "新会话",
      icon: "messageSquare",
      category: "chats",
      action: `session:${item.key}`,
    }));
}

/** The extra "打开文件夹建项目…" palette item appended when the query matches paletteProjectMatch(), or undefined otherwise. Mirrors the `items.push({...})` call in palette.searchSessions(). */
export function projectCommandPaletteItem(query: unknown): PaletteSessionItem | undefined {
  if (!paletteProjectMatch(query)) {
    return undefined;
  }
  return {
    id: "pinkie-new-project",
    label: "打开文件夹建项目…",
    icon: "folder",
    category: "navigation",
    action: "nav:pinkie-new-project",
  };
}
