/* 环境面板的图标。画法：24 格、1.7 圆头线、大圆角，每个图标带一颗实心「糖豆」（跟着模式强调色走）。
 * 这里只有写死的字符串，不拼任何外来内容。 */

const bean = (cx: number, cy: number, r = 2.2) =>
  `<circle class="pk-env__bean" cx="${cx}" cy="${cy}" r="${r * 1.15}"/>`;

const SHAPES = {
  // 项目：系着蝴蝶结的盒子
  project: `<rect x="4" y="9" width="16" height="11" rx="3.5"/><path d="M12 9v11M12 9c-2-4-6-4-5.500-1.500C7 9 9.500 9 12 9c2.500 0 5 0 5.500-1.500C18 5 14 5 12 9"/>${bean(12, 9, 1.8)}`,
  folder: `<path d="M3.500 8.500a3 3 0 0 1 3-3h2.700l2.300 2.500h6a3 3 0 0 1 3 3v5.500a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3z"/>${bean(16.5, 15)}`,
  branch: `<path d="M7 7.500v9M7 13c6 0 10-1 10-5"/><circle cx="7" cy="5.500" r="2"/><circle cx="7" cy="18.500" r="2"/>${bean(17, 6, 2.4)}`,
  remote: `<path d="M7.500 18.500a4.500 4.500 0 0 1-.5-9 5.500 5.500 0 0 1 10.600 1.200 4 4 0 0 1-.6 7.800z"/>${bean(12, 14)}`,
  // 指令：折角便签
  instructions: `<path d="M5 7.500a3.500 3.500 0 0 1 3.500-3.500h7A3.500 3.500 0 0 1 19 7.500V14l-6 6H8.500A3.500 3.500 0 0 1 5 16.500zM19 14h-3a3 3 0 0 0-3 3v3M9 9h6"/>${bean(9.8, 13.2, 1.7)}`,
  // 记忆：糖罐
  memory: `<path d="M8 4.500h8M8.500 4.500v2.200C6.500 7.500 5.500 9 5.500 11v5.500a3.500 3.500 0 0 0 3.500 3.500h6a3.500 3.500 0 0 0 3.500-3.500V11c0-2-1-3.500-3-4.300V4.500"/>${bean(9.8, 15.6)}${bean(14.4, 12.4, 1.8)}`,
  phone: `<rect x="6.500" y="3.500" width="11" height="17" rx="3.500"/><path d="M10.500 17h3"/>${bean(17.5, 5, 2.6)}`,
  screen: `<rect x="3.500" y="5" width="17" height="11.500" rx="3.500"/><path d="M9 20h6M12 16.500V20"/>${bean(12, 10.7, 2.4)}`,
  connector: `<path d="M9 3.500v4M15 3.500v4M6.500 7.500h11V11a5.500 5.500 0 0 1-11 0zM12 16.500v4"/>${bean(12, 11.5, 1.9)}`,
  output: `<rect x="4" y="4.500" width="16" height="15" rx="3.500"/><path d="M6.500 17l4-4.500 3 3 2-2 2.500 3.500"/>${bean(15, 9, 2)}`,
  pr: `<path d="M7 7.500v9M17 16.500V11a4 4 0 0 0-4-4h-2M13 4.500L10.500 7l2.500 2.500"/><circle cx="7" cy="5.500" r="2"/><circle cx="7" cy="18.500" r="2"/>${bean(17, 18.5, 2.4)}`,
  // 后台任务：小终端；定时：闹钟
  task: `<rect x="3.500" y="4.500" width="17" height="15" rx="3.500"/><path d="M7.500 9l3 3-3 3"/>${bean(15.5, 15, 1.8)}`,
  clock: `<circle cx="12" cy="13" r="7.500"/><path d="M12 9.500V13l2.500 1.800M4 6.500L6.500 4"/>${bean(18, 5.5, 2.2)}`,
  settings: `<path d="M4 8h9M18 8h2M4 16h2M11 16h9"/><circle cx="15.500" cy="8" r="2.500"/>${bean(8.5, 16, 2.5)}`,
};

export type EnvIcon = keyof typeof SHAPES;

export function envIcon(doc: Document, name: EnvIcon): HTMLElement {
  const holder = doc.createElement("span");
  holder.className = "pk-env__icon";
  holder.dataset["icon"] = name;
  holder.setAttribute("aria-hidden", "true");
  holder.innerHTML = `<svg viewBox="0 0 24 24">${SHAPES[name]}</svg>`;
  return holder;
}
