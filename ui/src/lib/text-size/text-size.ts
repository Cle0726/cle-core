/**
 * Text size. Most of the page uses plain pixel sizes, so the desktop shell zooms the whole page:
 * it knows how big the display really is and keeps the chosen percentage itself. Without such a
 * shell only the sizes built on `--control-ui-text-scale` follow the setting, as before.
 */
export interface TextSizeWindowLike {
  pywebview?: { api?: { pinkieNative?: (message: unknown) => unknown } };
  localStorage?: Pick<Storage, "getItem" | "setItem">;
}

/** Remembered because the first paint comes before the shell can be asked. */
export const SHELL_ZOOMS_KEY = "pinkie.textSize.shell";

export function shellZooms(win: TextSizeWindowLike): boolean {
  try {
    return win.localStorage?.getItem(SHELL_ZOOMS_KEY) === "1";
  } catch {
    return false;
  }
}

/** The scale left for CSS: none when the shell already zooms the page. */
export function cssTextScale(win: TextSizeWindowLike, percent: number): number {
  return shellZooms(win) ? 1 : percent / 100;
}

/** Hands the size to the shell. False when there is none, or it is too old to know how. */
export async function sendTextSize(win: TextSizeWindowLike, percent: number): Promise<boolean> {
  const api = win.pywebview?.api;
  if (typeof api?.pinkieNative !== "function") {
    return false;
  }
  try {
    const reply = (await api.pinkieNative({ type: "setTextSize", percent })) as {
      ok?: boolean;
    } | null;
    if (reply?.ok !== true) {
      return false;
    }
    win.localStorage?.setItem(SHELL_ZOOMS_KEY, "1");
    return true;
  } catch {
    return false;
  }
}
