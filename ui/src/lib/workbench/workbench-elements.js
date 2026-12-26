// The shell is built detached, once per owner. Events call the live actions;
// moving a pane reuses the same nodes rather than re-creating focused tabs.
import {
  updateTabsOverflow as updateOverflow,
  WORKBENCH_VIEWS,
  WORKBENCH_VIEW_LABEL,
} from "./workbench.ts";
export function createWorkbenchElements({
  state,
  el,
  icon,
  button,
  keyLabel,
  activate,
  showMenu,
  togglePanel,
  askPinkie,
  setEnabled,
  toggleView,
  resize,
  selectWorkspaceView,
}) {
  /* ───────── 骨架 ───────── */
  const root = el("div", "pk-wb");
  root.setAttribute("role", "application");
  root.setAttribute("aria-label", "碧琪工作台");
  root.hidden = true;
  const activity = el("nav", "pk-wb-views");
  activity.setAttribute("aria-label", "视图");
  activity.setAttribute("role", "tablist");
  const side = el("aside", "pk-wb-side");
  const sideSash = el("div", "pk-wb-sash pk-wb-sash--side");
  const center = el("section", "pk-wb-center");
  const chatSash = el("div", "pk-wb-sash pk-wb-sash--chat");
  chatSash.title = "拖动调整对话宽度";
  const status = el("footer", "pk-wb-status");
  root.append(side, sideSash, center, chatSash);
  const views = WORKBENCH_VIEWS;
  const activityButtons = {};
  const VIEW_LABEL = WORKBENCH_VIEW_LABEL;
  for (const [id, view] of Object.entries(views)) {
    const b = button(
      view.icon,
      view.title + "（" + keyLabel(view.key) + "）",
      () => toggleView(id),
      "pk-wb-act",
    );
    b.dataset.view = id;
    b.setAttribute("role", "tab");
    b.append(el("span", "pk-wb-act__label", VIEW_LABEL[id] || view.title));
    if (id === "scm") {
      const badge = el("span", "pk-wb-badge");
      badge.hidden = true;
      b.append(badge);
    }
    activityButtons[id] = b;
    activity.append(b);
  }
  // 终端、问碧琪、收起工作台：放在编辑卡片标题栏的最右边（常驻）
  const benchTools = el("div", "pk-wb-tabs__bench");
  const actTerminal = button("terminal", "终端（" + keyLabel("⌃`") + "）", () =>
    togglePanel("terminal"),
  );
  const actChat = button("comment-discussion", "问碧琪（选中代码后 " + keyLabel("⌘L") + "）", () =>
    askPinkie(),
  );
  const actClose = button(
    "screen-normal",
    "收起工作台，回到普通聊天（" + keyLabel("⌥⌘B") + "）",
    () => setEnabled(false),
  );
  benchTools.append(actTerminal, actChat, actClose);

  // 侧栏
  const sideHead = el("header", "pk-wb-side__head");
  const sideTitle = el("h2", "pk-wb-side__title");
  const sideActions = el("div", "pk-wb-side__actions");
  sideTitle.classList.add("pk-wb-sr");
  sideHead.append(activity, sideTitle, sideActions);
  const sideBody = el("div", "pk-wb-side__body");
  side.append(sideHead, sideBody);

  // 编辑区
  const editorArea = el("div", "pk-wb-editor");
  const tabsBar = el("div", "pk-wb-tabs");
  tabsBar.setAttribute("role", "tablist");
  const tabsList = el("div", "pk-wb-tabs__list");
  const tabsActions = el("div", "pk-wb-tabs__actions");
  // B30：标签挤出视野时，被挤出的一头淡出（is-clip-start / is-clip-end），右边露出「全部标签」键列出所有标签。
  const tabsMore = button(
    "chevron-down",
    "全部标签",
    (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      showMenu(
        state.tabs.map((t) => ({
          label: t.title || t.name,
          icon: t.path === state.active ? "check" : undefined,
          run: () => activate(t.path),
        })),
        r.left,
        r.bottom + 4,
      );
    },
    "pk-wb-icon pk-wb-tabs__more",
  );
  tabsMore.hidden = true;
  tabsBar.append(tabsList, tabsMore, tabsActions, benchTools);
  const updateTabsOverflow = () => {
    const registered = window.Pinkie?.workbench?.tabLifecycle?.updateTabsOverflow;
    const update = typeof registered === "function" ? registered : updateOverflow;
    return update(tabsList, tabsMore);
  };
  tabsList.addEventListener("scroll", updateTabsOverflow, { passive: true });
  resize(updateTabsOverflow).observe(tabsList);
  const crumbs = el("div", "pk-wb-crumbs");
  const notice = el("div", "pk-wb-notice");
  notice.hidden = true;
  const host = el("div", "pk-wb-host");
  const monacoHost = el("div", "pk-wb-monaco");
  const diffHost = el("div", "pk-wb-monaco pk-wb-monaco--diff");
  diffHost.hidden = true;
  const preview = el("div", "pk-wb-preview");
  preview.hidden = true;
  const welcome = el("div", "pk-wb-welcome");
  host.append(monacoHost, diffHost, preview, welcome);
  editorArea.append(tabsBar, crumbs, notice, host);
  const panelSash = el("div", "pk-wb-sash pk-wb-sash--panel");
  const panel = el("section", "pk-wb-panel");
  const panelHead = el("header", "pk-wb-panel__head");
  const panelBody = el("div", "pk-wb-panel__body");
  panel.append(panelHead, panelBody);
  editorArea.append(status);
  center.append(editorArea, panelSash, panel);
  const toggleButton = el("button", "pk-wb-reopen");
  toggleButton.type = "button";
  toggleButton.hidden = true;
  toggleButton.append(icon("layout-sidebar-left"), el("span", "", "工作台"));
  toggleButton.title = "打开工作台（" + keyLabel("⌥⌘B") + "）";
  toggleButton.setAttribute("aria-label", "打开工作台");
  toggleButton.addEventListener("click", () => setEnabled(true));
  const quick = el("div", "pk-wb-quick");
  quick.hidden = true;
  const menu = el("div", "pk-wb-menu");
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  const workspaceHeader = el("header", "pk-workspace-header");
  workspaceHeader.hidden = true;
  const historyButton = button("history", "显示聊天记录", () => {
    const edge = document.querySelector(".pinkie-sidebar-edge");
    if (document.documentElement.dataset.pinkieSidebarAuto === "1" && edge) {
      edge.click();
    } else if (innerWidth > 850) {
      document.querySelector(".sidebar [data-pinkie-sidebar-toggle]")?.click();
    } else {
      document.querySelector(".topbar-nav-toggle")?.click();
    }
  });
  const workspaceIdentity = el("div", "pk-workspace-header__identity");
  const workspaceViews = el("div", "pk-workspace-header__views");
  workspaceViews.setAttribute("role", "tablist");
  workspaceViews.setAttribute("aria-label", "工作区页面");

  const codeView = el("button", "", "代码"),
    chatView = el("button", "", "对话");
  for (const [node, value] of [
    [codeView, "code"],
    [chatView, "chat"],
  ]) {
    node.type = "button";
    node.setAttribute("role", "tab");
    node.addEventListener("click", () => {
      selectWorkspaceView(value);
    });
    workspaceViews.append(node);
  }
  workspaceHeader.append(historyButton, workspaceIdentity);
  return {
    root,
    activity,
    side,
    sideSash,
    chatSash,
    status,
    activityButtons,
    benchTools,
    actTerminal,
    sideTitle,
    sideActions,
    sideBody,
    editorArea,
    tabsBar,
    tabsList,
    tabsActions,
    updateTabsOverflow,
    crumbs,
    notice,
    host,
    monacoHost,
    diffHost,
    preview,
    welcome,
    panelSash,
    panel,
    panelHead,
    panelBody,
    toggleButton,
    quick,
    menu,
    workspaceHeader,
    workspaceViews,
    codeView,
    chatView,
  };
}
