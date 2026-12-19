import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionCapability } from "../../../lib/sessions/index.ts";
import {
  createSessionWorkspaceProps,
  renderSessionWorkspaceRail,
  type SessionWorkspaceHost,
  workspaceBrowserFilePath,
} from "./chat-session-workspace.ts";

describe("workspaceBrowserFilePath", () => {
  it("resolves browser rows from the workspace root", () => {
    expect(workspaceBrowserFilePath("/workspace", "src/readme.md")).toBe(
      "/workspace/src/readme.md",
    );
  });

  it("preserves Windows workspace separators", () => {
    expect(workspaceBrowserFilePath("C:\\workspace", "src/readme.md")).toBe(
      "C:\\workspace\\src\\readme.md",
    );
  });

  it("preserves the POSIX filesystem root", () => {
    expect(workspaceBrowserFilePath("/", "src/readme.md")).toBe("/src/readme.md");
  });
});

describe("workspace rail collapse focus", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  function fixture() {
    vi.useFakeTimers();
    const root = document.body.appendChild(document.createElement("main"));
    const host: SessionWorkspaceHost = {
      client: null,
      connected: false,
      hello: null,
      sessionKey: "agent:main:A",
      sessions: createSessionCapability({
        snapshot: { client: null, connected: false, hello: null },
        subscribe: vi.fn(),
        subscribeEvents: vi.fn(),
      }),
      handleOpenSidebar: vi.fn(),
      requestUpdate: () => renderRail(),
    };
    function renderRail() {
      render(
        html`<div class="chat-workbench">
            ${renderSessionWorkspaceRail(createSessionWorkspaceProps(host))}
            <openclaw-chat-detail-panel
              ><button data-workspace-rail-reveal>Show in Files</button></openclaw-chat-detail-panel
            >
          </div>
          <button id="elsewhere">Outside</button>`,
        root,
      );
    }
    renderRail();
    const toggle = () =>
      root.querySelector<HTMLButtonElement>(".chat-workspace-rail__collapse-toggle")!;
    const reveal = root.querySelector<HTMLButtonElement>("[data-workspace-rail-reveal]")!;
    const outside = root.querySelector<HTMLButtonElement>("#elsewhere")!;
    toggle().click(); // Start expanded.
    const collapse = toggle();
    collapse.focus();
    return { host, toggle, reveal, outside, collapse, renderRail };
  }

  function visible(node: HTMLElement) {
    // jsdom doesn't lay out controls; only mark deliberately visible controls as measurable.
    vi.spyOn(node, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 32, 32));
  }

  it("returns focus to the replacement expand toggle first", async () => {
    const { toggle, reveal, collapse } = fixture();
    collapse.click();
    visible(toggle());
    visible(reveal);
    await vi.runAllTimersAsync();
    expect(document.activeElement).toBe(toggle());
  });

  it("uses this pane's visible reveal action when the skin hides its expand toggle", async () => {
    const { reveal, collapse } = fixture();
    const other = document.body.insertBefore(
      document.createElement("button"),
      document.body.firstChild,
    );
    other.dataset.workspaceRailReveal = "";
    visible(other);
    visible(reveal);
    collapse.click();
    await vi.runAllTimersAsync();
    expect(document.activeElement).toBe(reveal);
  });

  it.each(["before click", "after click"])(
    "does not borrow focus moved outside %s",
    async (when) => {
      const { outside, reveal, collapse } = fixture();
      visible(reveal);
      if (when === "before click") {
        outside.focus();
      }
      collapse.click();
      if (when === "after click") {
        outside.focus();
      }
      await vi.runAllTimersAsync();
      expect(document.activeElement).toBe(outside);
    },
  );

  it("rejects a pending restore after switching sessions and back", async () => {
    const { host, toggle, reveal, collapse, renderRail } = fixture();
    collapse.click();
    host.sessionKey = "agent:main:B";
    renderRail();
    host.sessionKey = "agent:main:A";
    renderRail();
    visible(toggle());
    visible(reveal);
    await vi.runAllTimersAsync();
    expect(document.activeElement).toBe(document.body);
  });
});
