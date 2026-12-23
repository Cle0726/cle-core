/// <reference types="vite/client" />

import { expect, it } from "vitest";
import { createMetreList } from "../../lib/metre-list/metre-list.ts";
import base from "../base.css?raw";
import components from "../components.css?raw";
import layout from "../layout.css?raw";
import sidebar from "../sidebar-surface.css?raw";
import metreSkin from "../skin-metre.css?raw";
import sidebarSkin from "../skin-sidebar-surface.css?raw";
import worktree from "./805-metre-worktree.css?raw";

function fixture(theme: "light" | "dark", width = 280) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1280px;height:700px;border:0";
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const win = frame.contentWindow!;
  const root = doc.documentElement;
  root.dataset.laolaoMode = "metre";
  root.dataset.themeMode = theme;
  root.toggleAttribute("data-pinkie-night", theme === "dark");
  const sheet = doc.createElement("style");
  sheet.textContent = [base, layout, sidebar, components, worktree, sidebarSkin, metreSkin].join(
    "\n",
  );
  doc.head.append(sheet);
  const aside = doc.createElement("aside");
  aside.className = "sidebar";
  aside.style.cssText = `position:fixed;top:0;left:0;width:${width}px`;
  aside.innerHTML =
    '<div id="laolao-session-manager"><div class="laolao-managed-groups"></div></div>';
  doc.body.append(aside);
  return {
    frame,
    doc,
    win,
    aside,
    groups: aside.querySelector<HTMLElement>(".laolao-managed-groups")!,
  };
}

function row(doc: Document, key: string, name: string, fold = false) {
  const host = doc.createElement("div");
  host.className = "sidebar-recent-session session-row-host";
  host.dataset.sessionKey = key;
  host.innerHTML =
    '<a href="#" class="sidebar-recent-session__link"><span class="sidebar-recent-session__name"></span></a>' +
    '<span class="session-row-aside">' +
    (fold
      ? '<button class="pinkie-session-fold" type="button" aria-label="Fold children">2</button>'
      : "") +
    '<span class="laolao-row-actions"><button type="button" aria-label="Manage">⋯</button></span></span>';
  host.querySelector(".sidebar-recent-session__name")!.textContent = name;
  return host;
}

function rgba(text: string) {
  return text
    .match(/[\d.]+/g)!
    .map(Number)
    .slice(0, 3);
}
function lum(rgb: number[]) {
  return rgb
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
}
function contrast(a: number[], b: number[]) {
  const x = lum(a),
    y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

it.each(["light", "dark"] as const)(
  "preserves title width and readable worktree ink (%s)",
  (theme) => {
    const { frame, doc, win, aside, groups } = fixture(theme);
    try {
      const short = row(doc, "a", "会话 a");
      const long = row(doc, "d", "一个很长的会话标题".repeat(12));
      const plain = row(doc, "f", "一个很长的会话标题".repeat(12));
      // Use the same plain timestamp fixture as the existing Product test;
      // no requests or session changes are needed for the visual contract.
      for (const host of [short, long, plain]) {
        host.querySelector(".session-row-aside")!.textContent = "2 分钟前";
        groups.append(host);
      }
      for (const host of [short, long]) {
        const tag = doc.createElement("span");
        tag.className = "pk-ml-wt";
        tag.innerHTML = '<span class="pk-ml-wt__text">login-blue</span>';
        host.querySelector(".sidebar-recent-session__link")!.append(tag);
      }
      const title = (host: HTMLElement) =>
        host.querySelector<HTMLElement>(".sidebar-recent-session__name")!;
      for (let width = 120; width <= 420; width += 6) {
        aside.style.width = `${width}px`;
        expect(title(short).scrollWidth, `short title at ${width}px`).toBeLessThanOrEqual(
          title(short).clientWidth + 1,
        );
        expect(
          Math.abs(
            title(long).getBoundingClientRect().width - title(plain).getBoundingClientRect().width,
          ),
          `same long title at ${width}px`,
        ).toBeLessThan(0.5);
      }
      const tag = short.querySelector<HTMLElement>(".pk-ml-wt")!;
      const ink = win.getComputedStyle(tag).color;
      expect(ink).toBe(theme === "light" ? "rgb(102, 98, 90)" : "rgb(145, 141, 132)");
      expect(
        contrast(rgba(ink), rgba(win.getComputedStyle(aside).backgroundColor)),
      ).toBeGreaterThanOrEqual(4.5);
    } finally {
      frame.remove();
    }
  },
);

it("the title gives way to hover/focus actions, and the dispatched fold has its own hit target", () => {
  const { frame, doc, win, groups } = fixture("light");
  try {
    const host = row(doc, "parent", "把登录页和注册页的主按钮统一改成钴蓝色并补测试");
    const parent = row(doc, "parent-with-child", "收尾检查", true);
    groups.append(host, parent);
    const calls: string[] = [];
    const api = createMetreList({ doc, win, beginRename: (key) => calls.push(`rename:${key}`) });
    api.decorate(
      groups,
      [
        { key: "parent", updatedAt: Date.now() },
        { key: "parent-with-child", updatedAt: Date.now() },
      ],
      {
        togglePin: (key) => calls.push(`pin:${key}`),
        archiveWithUndo: (key) => calls.push(`archive:${key}`),
      },
    );
    const actions = host.querySelectorAll<HTMLButtonElement>(".pk-ml-act");
    actions[0].focus();
    const title = host.querySelector<HTMLElement>(".sidebar-recent-session__name")!;
    const first = actions[0].getBoundingClientRect();
    expect(title.getBoundingClientRect().right).toBeLessThanOrEqual(first.left + 0.5);
    expect(title.scrollWidth).toBeGreaterThan(title.clientWidth + 1);
    expect([...actions].map((b) => b.dataset.pinkieTooltip)).toEqual(["置顶", "重命名", "归档"]);
    expect([...actions].map((b) => b.getAttribute("aria-label"))).toEqual(
      ["置顶", "重命名", "归档"].map((label) => `${label}会话：${title.textContent}`),
    );
    actions.forEach((button) => button.click());
    expect(calls).toEqual(["pin:parent", "rename:parent", "archive:parent"]);
    const fold = parent.querySelector<HTMLButtonElement>(".pinkie-session-fold")!;
    fold.focus();
    const bounds = fold.getBoundingClientRect();
    expect(
      doc.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2),
    ).toBe(fold);
    const manage = parent.querySelector<HTMLButtonElement>('[aria-label="Manage"]')!;
    const manageBounds = manage.getBoundingClientRect();
    expect(
      doc.elementFromPoint(
        manageBounds.left + manageBounds.width / 2,
        manageBounds.top + manageBounds.height / 2,
      ),
    ).toBe(manage);
  } finally {
    frame.remove();
  }
});
