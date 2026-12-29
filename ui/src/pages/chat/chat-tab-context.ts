/** 会话删掉后，让标签栏忘掉它打开过的作品。 */
export function forgetWorkTabs(key: string) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("pinkie:forget-work-tabs", { detail: key }));
  }
}
