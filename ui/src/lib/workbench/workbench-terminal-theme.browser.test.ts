import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { install } from "../../boot/562-workbench-shell.ts";
import "../../components/terminal/terminal-panel.ts";
import type { OpenClawTerminalPanel } from "../../components/terminal/terminal-panel.ts";
import workbenchCss from "../../styles/workbench.css?inline";

type WorkbenchApi = {
  show(): Promise<boolean>;
  state: { root: string };
  togglePanel(tab: string, open: boolean): void;
};
type LiveTab = {
  gatewaySessionId: string;
  controller: { terminal: { options: { theme: Record<string, string> } } };
};

it.each([
  {
    mode: "light",
    elevated: "#e0e0e0",
    background: "#f1f1f1",
    rgb: [241, 241, 241, 255],
    black: "#3b3340",
    green: "#0f9f72",
  },
  {
    mode: "dark",
    elevated: "#2a2030",
    background: "#1f1723",
    rgb: [31, 23, 35, 255],
    black: "#2a2130",
    green: "#5fd3a8",
  },
])(
  "renders the actual workbench Ghostty terminal with the $mode skin palette",
  async ({ mode, elevated, background, rgb, black, green }) => {
    const url = location.href;
    const html = document.documentElement;
    const priorMode = html.dataset.laolaoMode;
    const priorStyle = html.getAttribute("style");
    const main = document.createElement("main");
    main.className = "content content--chat";
    main.style.cssText = "width: 900px; height: 700px";
    main.innerHTML = '<div class="chat-workspace-rail"></div>';
    const style = document.createElement("style");
    style.textContent = workbenchCss;
    const gwRequest = vi.fn(async (method: string) => {
      switch (method) {
        case "pinkie.fs.status":
          return {
            root: "/synthetic",
            agentId: "project",
            name: "Synthetic",
            terminal: { enabled: true },
          };
        case "pinkie.fs.list":
          return { entries: [] };
        case "pinkie.fs.git":
          return { repo: false, changes: [] };
        case "pinkie.fs.find":
          return { files: [] };
        case "pinkie.ext.list":
          return { items: [] };
        case "terminal.open":
          return {
            sessionId: `fake-${mode}`,
            shell: "/bin/synthetic",
            agentId: "project",
            cwd: "/synthetic",
          };
        default:
          return {};
      }
    });
    let dispose: ReturnType<typeof install>;
    try {
      await page.viewport(1440, 900);
      history.replaceState(null, "", `/chat?session=agent:project:theme-${mode}`);
      html.dataset.laolaoMode = "project";
      html.style.setProperty("--bg-elevated", elevated);
      html.style.setProperty("--text", "#352739");
      html.style.setProperty("--accent", "#d9508d");
      html.style.setProperty("--cle-accent", "#4a90e2");
      document.head.append(style);
      document.body.append(main);
      vi.stubGlobal("Pinkie", {});
      vi.stubGlobal("__laolaoSidebar", { gwRequest });
      dispose = install();
      const api = (window as unknown as { __pinkieWorkbench: WorkbenchApi })["__pinkieWorkbench"];
      await api.show();
      await vi.waitFor(() => expect(api.state.root).toBe("/synthetic"));
      api.togglePanel("terminal", true);
      await vi.waitFor(() =>
        expect(document.querySelector(".pk-wb-empty--terminal button")?.textContent).toBe(
          "打开终端",
        ),
      );
      document.querySelector<HTMLButtonElement>(".pk-wb-empty--terminal button")!.click();
      let panel: OpenClawTerminalPanel;
      let tab: LiveTab;
      await vi.waitFor(
        () => {
          panel = document.querySelector<OpenClawTerminalPanel>(
            ".pk-wb-term openclaw-terminal-panel",
          )!;
          expect(panel).not.toBeNull();
          tab = (panel as unknown as { tabs: LiveTab[] }).tabs.find(
            (item) => item.gatewaySessionId === `fake-${mode}`,
          )!;
          expect(tab).toBeDefined();
        },
        { timeout: 15000 },
      );
      expect(tab!.controller.terminal.options.theme).toMatchObject({
        background,
        foreground: "#352739",
        cursor: "#d9508d",
        cursorAccent: background,
        selectionBackground: "#d9508d4d",
        black,
        red: "#ff6b81",
        green,
        blue: "#4a90e2",
        magenta: "#d9508d",
      });
      const canvas = panel!.shadowRoot!.querySelector("canvas")!;
      await vi.waitFor(() => {
        expect(canvas.width).toBeGreaterThan(10);
        expect(canvas.height).toBeGreaterThan(10);
        expect([
          ...canvas.getContext("2d")!.getImageData(canvas.width - 5, canvas.height - 5, 1, 1).data,
        ]).toEqual(rgb);
      });
      expect(gwRequest.mock.calls.filter(([method]) => method === "terminal.open")).toHaveLength(1);
    } finally {
      dispose?.();
      vi.unstubAllGlobals();
      main.remove();
      style.remove();
      history.replaceState(null, "", url);
      if (priorMode === undefined) {
        delete html.dataset.laolaoMode;
      } else {
        html.dataset.laolaoMode = priorMode;
      }
      if (priorStyle === null) {
        html.removeAttribute("style");
      } else {
        html.setAttribute("style", priorStyle);
      }
      localStorage.removeItem("pinkie.terminal.bySession.v1");
      sessionStorage.removeItem("openclaw.terminal.sessions.v1");
    }
  },
  30000,
);
