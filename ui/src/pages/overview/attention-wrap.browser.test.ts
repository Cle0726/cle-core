/// <reference types="vite/client" />

import { render } from "lit";
import { expect, it } from "vitest";
import { renderOverview } from "./view.ts";
import baseCss from "../../styles/base.css?raw";
import componentsCss from "../../styles/components.css?raw";

type OverviewProps = Parameters<typeof renderOverview>[0];

function createOverviewProps(attentionItems: OverviewProps["attentionItems"]): OverviewProps {
  return {
    connected: false,
    hello: null,
    settings: {
      gatewayUrl: "",
      token: "",
      sessionKey: "main",
      lastActiveSessionKey: "main",
      theme: "claw",
      themeMode: "system",
      chatShowThinking: true,
      chatShowToolCalls: true,
      splitRatio: 0.6,
      navCollapsed: false,
      navWidth: 220,
      sidebarPinnedRoutes: ["overview"],
      sidebarMoreExpanded: false,
      borderRadius: 50,
      locale: "en",
    },
    password: "",
    lastError: null,
    lastChannelsRefresh: null,
    modelAuthStatus: null,
    usageResult: null,
    sessionsResult: null,
    skillsReport: null,
    cronJobs: [],
    cronStatus: null,
    attentionItems,
    eventLog: [],
    overviewLogLines: [],
    showGatewayToken: false,
    showGatewayPassword: false,
    onConnectionChange: () => undefined,
    onLocaleChange: () => undefined,
    onPasswordChange: () => undefined,
    onSessionKeyChange: () => undefined,
    onToggleGatewayTokenVisibility: () => undefined,
    onToggleGatewayPasswordVisibility: () => undefined,
    onConnect: () => undefined,
    onRefresh: () => undefined,
    onNavigate: () => undefined,
    canNavigate: () => true,
    onRefreshLogs: () => undefined,
  };
}

it.each([
  [320, "light"],
  [390, "dark"],
  [820, "light"],
  [820, "dark"],
])("keeps attention text and its docs link separate at %dpx in %s", (width, colorScheme) => {
  const frame = document.createElement("iframe");
  frame.style.cssText = `display:block;width:${width}px;height:400px;border:0`;
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    doc.documentElement.dataset.themeMode = colorScheme;
    const style = doc.createElement("style");
    style.textContent = [baseCss, componentsCss].join("\n");
    doc.head.append(style);
    const title = "SyntheticProviderIdentifier".repeat(6);
    const description = "SyntheticSkillIdentifier".repeat(8);
    render(
      renderOverview(
        createOverviewProps([
          { severity: "warning", icon: "radio", title, description, href: "#docs" },
        ]),
      ),
      doc.body,
    );

    const row = doc.querySelector<HTMLElement>(".ov-attention-item")!;
    const body = row.querySelector<HTMLElement>(".ov-attention-body")!;
    const titleNode = row.querySelector<HTMLElement>(".ov-attention-title")!;
    const descriptionNode = row.querySelector<HTMLElement>(".ov-attention-body .muted")!;
    expect(titleNode.textContent).toBe(title);
    expect(descriptionNode.textContent).toBe(description);
    const link = row.querySelector<HTMLAnchorElement>("a")!;
    row.scrollIntoView({ block: "center", inline: "nearest" });
    const box = link.getBoundingClientRect();
    const textRight = Math.min(body.getBoundingClientRect().right, box.left);
    for (const node of [titleNode, descriptionNode]) {
      const range = doc.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        expect(rect.right, node.className).toBeLessThanOrEqual(textRight + 1);
      }
    }
    expect(row.scrollWidth).toBe(row.clientWidth);
    link.focus();
    expect(doc.activeElement).toBe(link);
    expect(link.contains(doc.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))).toBe(
      true,
    );
  } finally {
    frame.remove();
  }
});
