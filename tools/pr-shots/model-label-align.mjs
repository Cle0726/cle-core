#!/usr/bin/env node
// K6 model-label alignment: the model chip under an assistant reply ("GPT-5.5")
// must share the reply body's left edge (<= 2px), with the hover-only timestamp
// and action row coming after it so they cannot push it right.
//
// The coordinator's 12-08 report pointed at #624 run 48157440099 (1440-light:
// body x~380, label x~482). That run captured commit bdb4bee5, which predates
// the fix merged in #593 (c1ba1bb4): the footer's hover-only action row was
// still ordered first, and the label sat after a transparent timestamp.
//
// This script is the strict, product-mode regression: it asserts that the
// label's visible text starts within 2px of the reply body's text across
// 1440/820 x light/dark in Pinkie mode with the real session, so a regression
// -- e.g. a reintroduced `order` on the action row or on the timestamp --
// fails the screenshot job rather than only being visible in a picture.
// (The chip's padding box naturally starts a few px further left; the ink is
// the alignment the eye sees and the number the coordinator reported.)
//
// Usage: node tools/pr-shots/model-label-align.mjs --out <dir>

import { captureShots } from "./lib.mjs";

const REPLY = "项目说明已查看：这是一个示例项目，结构清楚。";
const now = Date.now();

await captureShots({
  name: "model-label-align",
  route: "chat",
  scenario: {
    assistantName: "Pinkie",
    sessionKey: "agent:project:dashboard:current",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "请查看项目文件，并给我一个简短总结。" }],
        timestamp: now - 5000,
        __openclaw: { id: "user-1" },
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: [{ type: "text", text: REPLY }],
        stopReason: "stop",
        timestamp: now - 2000,
        __openclaw: { id: "answer-1" },
      },
    ],
    methodResponses: {
      "pinkie.session.lineage": { children: {}, states: {}, away: {} },
      "pinkie.session.title.metadata": { rows: {} },
      "sessions.list": {
        count: 2,
        defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
        path: "",
        ts: now,
        sessions: [
          {
            key: "agent:project:dashboard:current",
            agentId: "project",
            kind: "direct",
            label: "当前对话",
            displayName: "当前对话",
            model: "gpt-5.5",
            modelProvider: "openai",
            lastMessagePreview: "项目说明已查看",
            updatedAt: now,
          },
          {
            key: "agent:project:dashboard:notes",
            agentId: "project",
            kind: "direct",
            label: "日常笔记",
            displayName: "日常笔记",
            lastMessagePreview: "日常笔记记录",
            updatedAt: now - 10000,
          },
        ],
      },
    },
  },
  async setup({ page }) {
    await page.getByText(REPLY, { exact: false }).first().waitFor();
    const modelLabel = page.locator(".chat-group.assistant .msg-meta__model").last();
    await modelLabel.waitFor();
    // Wait for the hover-only action row; it is the element that used to push
    // the tag ~90px to the right while being transparent.
    await page
      .locator(
        ".chat-group.assistant .chat-group-footer .pinkie-msg-row, .chat-group.assistant .chat-group-footer .chat-group-footer-actions",
      )
      .last()
      .waitFor({ state: "attached" });

    const g = await page.evaluate(
      (probe) => {
        const group = [...document.querySelectorAll(".chat-group.assistant")].at(-1);
        if (!group) {
          return null;
        }
        // Use the reply text's own text-node range, not the bubble box: the
        // Pinkie skin pads the bubble (10-22px), so the bubble's left edge is
        // NOT the body's left edge.
        const walker = document.createTreeWalker(group, NodeFilter.SHOW_TEXT);
        let node = null;
        for (let cur = walker.nextNode(); cur; cur = walker.nextNode()) {
          if (cur.textContent?.includes(probe)) {
            node = cur;
            break;
          }
        }
        if (!node) {
          return null;
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        const textLeft = range.getBoundingClientRect().left;
        const tag = group
          .querySelector(".chat-group-footer .msg-meta__model")
          ?.getBoundingClientRect();
        const styles = tag
          ? getComputedStyle(group.querySelector(".chat-group-footer .msg-meta__model"))
          : null;
        // The goal is the chip's own box lining up with the reply body's text
        // left edge. The Pinkie skin pads the chip by 5px, so the ink starts a
        // few px inside; assert on the box and report the ink for diagnostics.
        const tagLeft = tag?.left ?? null;
        const labelTextNode = [
          ...(group.querySelector(".chat-group-footer .msg-meta__model")?.childNodes || []),
        ].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
        let inkLeft = null;
        if (labelTextNode) {
          const r = document.createRange();
          r.selectNodeContents(labelTextNode);
          inkLeft = r.getBoundingClientRect().left;
        }
        const time = group
          .querySelector(".chat-group-footer .chat-group-timestamp")
          ?.getBoundingClientRect();
        const actions = group
          .querySelector(
            ".chat-group-footer .pinkie-msg-row, .chat-group-footer .chat-group-footer-actions",
          )
          ?.getBoundingClientRect();
        const sender = group.querySelector(".chat-group-footer .chat-sender-name");
        return {
          textLeft,
          tagLeft,
          inkLeft,
          tagRight: tag?.right ?? null,
          timeLeft: time?.left ?? null,
          actionsLeft: actions?.left ?? null,
          senderDisplay: sender ? getComputedStyle(sender).display : null,
          opacity: styles?.opacity ?? null,
        };
      },
      REPLY.slice(0, 6),
    );

    if (!g || g.tagLeft == null || g.inkLeft == null) {
      throw new Error("model-label-align: reply text or model chip not found");
    }
    // In Pinkie mode the sender name is hidden; the label's visible text must
    // start at the reply body's text left edge (<= 2px). Bare mode keeps the
    // sender name, so only the ordering invariants apply there.
    const pinkie = (process.env.SHOTS_MODE || "pinkie") === "pinkie";
    const offset = Math.round(g.tagLeft - g.textLeft);
    const inkOffset = Math.round(g.inkLeft - g.textLeft);
    console.log(
      `model-label-align: chip ${offset}px / ink ${inkOffset}px vs reply text; time ${Math.round(g.timeLeft ?? 0)}, actions ${Math.round(g.actionsLeft ?? 0)}`,
    );
    if (pinkie && Math.abs(inkOffset) > 2) {
      throw new Error(
        `model-label-align: label text is ${inkOffset}px from the reply text (need <= 2px)`,
      );
    }
    // The hover-only timestamp and actions must come after the chip; if they
    // are ordered ahead, they push it right even while invisible.
    if (g.timeLeft != null && g.tagRight != null && g.tagRight > g.timeLeft + 0.5) {
      throw new Error("model-label-align: chip is behind the timestamp");
    }
    if (g.actionsLeft != null && g.tagRight != null && g.tagRight > g.actionsLeft + 0.5) {
      throw new Error("model-label-align: chip is behind the hover-only actions row");
    }
  },
});
