/** Whether the page runs in the Windows desktop shell. WebView2 exposes its
 * bridge before any page script; the shell stamps the platform a moment later. */
export function inWindowsShell(win: Window, doc: Document = win.document): boolean {
  const { chrome } = win as Window & { chrome?: { webview?: unknown } };
  return doc.documentElement.dataset.pinkiePlatform === "windows" || Boolean(chrome?.webview);
}
