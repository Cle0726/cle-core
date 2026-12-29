import type { ArtifactHostContext } from "./artifact-dialogs.ts";
import { openChatWebsite } from "./link-viewer-boot.ts";

export function openTabMenu(
  ctx: ArtifactHostContext,
  anchor: HTMLElement,
  sessionKey: string,
  open: (id: string) => Promise<void>,
) {
  const menu = ctx.el("div", "pinkie-tab-menu");
  menu.popover = "auto";
  menu.setAttribute("aria-label", "打开作品或网页");
  const form = ctx.el("form");
  const input = ctx.el("input");
  input.placeholder = "输入网址";
  input.setAttribute("aria-label", input.placeholder);
  input.inputMode = "url";
  const go = ctx.el("button", "pinkie-art-btn", "打开");
  go.type = "submit";
  form.append(input, go);
  menu.append(form);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = input.value.trim();
    try {
      const url = new URL(/^[a-z][\w+.-]*:/i.test(value) ? value : "https://" + value);
      if (
        !/^https?:$/.test(url.protocol) ||
        url.username ||
        url.password ||
        !openChatWebsite(url.href, go)
      ) {
        throw new Error();
      }
      menu.remove();
    } catch {
      input.setCustomValidity("请输入有效的 http 或 https 网址");
      input.reportValidity();
    }
  });
  input.addEventListener("input", () => input.setCustomValidity(""));
  menu.addEventListener("toggle", () => {
    if (!menu.matches(":popover-open")) {
      menu.remove();
    }
  });
  const rect = anchor.getBoundingClientRect();
  menu.style.left = Math.max(6, Math.min(rect.left, ctx.win.innerWidth - 320)) + "px";
  menu.style.top = rect.bottom + 4 + "px";
  ctx.doc.body.append(menu);
  menu.showPopover();
  input.focus();
  void (async () => {
    const seen = new Set<string>();
    for (const current of [true, false]) {
      if (!menu.isConnected) {
        return;
      }
      const heading = ctx.el("strong", "", current ? "本会话作品" : "最近作品");
      menu.append(heading);
      try {
        const response = await ctx.rpcOk("pinkie.artifacts.list", {
          mode: "all",
          limit: current ? 200 : 40,
          ...(current ? { sessionKey } : {}),
        });
        if (!menu.isConnected) {
          return;
        }
        const list = Array.isArray(response.items) ? response.items : [];
        const start = seen.size;
        for (const item of list) {
          if (typeof item?.id !== "string" || seen.has(item.id)) {
            continue;
          }
          seen.add(item.id);
          const name = String(item.title || item.path || "未命名作品");
          const button = ctx.button(
            name,
            "pinkie-tab-choice",
            () => {
              menu.remove();
              void open(item.id);
            },
            name,
          );
          menu.append(button);
        }
        if (start === seen.size) {
          menu.append(ctx.el("small", "", "暂无作品"));
        }
      } catch {
        menu.append(ctx.el("small", "", "作品列表暂时不可用"));
      }
    }
  })();
  return menu;
}
