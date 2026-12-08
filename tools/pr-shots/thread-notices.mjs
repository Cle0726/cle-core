// Thread-event notice styling (ui/src/styles/chat/thread-notices.css).
//
// Nothing is blocked: the notices are drawn by whichever owner is live
// (legacy laolao-thread-events.js on main, the native thread-events boot once
// it lands); both build the same .pk-thread-notices > .pk-thread-notice >
// b + span DOM, and this change only styles it. Pinkie mode, 1440 / 820,
// day / night. One compaction notice comes from the replay snapshot, a
// live thread.event adds the midnight-rollover one. The script fails unless,
// with both notices in the host, the label text starts on the assistant
// reply's text column (within 2px), the label and its text are at least 4px
// apart, and the notices render at 12px in a color other than the reply's.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:main:dashboard:current";
const HOST = "[data-pinkie-compaction]";
const NOTICE = `${HOST} .pk-thread-notices .pk-thread-notice`;
const REPLY = "好的，上下文压缩过一次，已经接到新记录里继续。";

function envelope(sequence, reason, at) {
  return {
    id: `ev-${sequence}`,
    sequence,
    threadId: sessionKey,
    kind: "session_replaced",
    at,
    payload: {
      reason,
      previousSessionKey: `${sessionKey}:prev-${sequence}`,
      newSessionKey: sessionKey,
    },
  };
}

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "接着昨天的整理继续。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: REPLY }],
      stopReason: "stop",
      timestamp: now - 120_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "thread.events.replay": {
      synchronized: true,
      mode: "snapshot",
      snapshotSequence: 2,
      events: [envelope(2, "compaction", now - 110_000)],
    },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "整理笔记",
          displayName: "整理笔记",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "已经接到新记录里继续。",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "thread-notices",
  route: "chat",
  scenario,
  async setup({ page, gateway, width, theme }) {
    await page.getByText(REPLY, { exact: true }).first().waitFor({ timeout: 30_000 });
    await page
      .waitForFunction((sel) => document.querySelectorAll(sel).length >= 1, NOTICE, {
        timeout: 30_000,
      })
      .catch(async () => {
        const state = await page.evaluate((host) => {
          const nodes = [...document.querySelectorAll(host)];
          return nodes.map((node) => ({
            key: node.dataset.pinkieCompaction,
            html: node.innerHTML,
          }));
        }, HOST);
        throw new Error(`replayed compaction notice never drawn: ${JSON.stringify(state)}`);
      });

    await gateway.emitGatewayEvent("thread.event", envelope(3, "midnight_rollover", now - 5_000));
    await page.waitForFunction((sel) => document.querySelectorAll(sel).length === 2, NOTICE, {
      timeout: 10_000,
    });
    await page.locator(NOTICE).last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);

    const m = await page.evaluate(
      ({ notice, reply }) => {
        const textLeft = (el) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
            acceptNode: (n) =>
              n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
          });
          const node = walker.nextNode();
          if (!node) {
            return null;
          }
          const range = document.createRange();
          range.selectNodeContents(node);
          return range.getClientRects()[0]?.left ?? null;
        };
        const rows = [...document.querySelectorAll(notice)];
        const replyText = [...document.querySelectorAll(".chat-group.assistant .chat-text")].find(
          (el) => el.textContent.includes(reply),
        );
        const first = rows[0];
        const label = first?.querySelector("b");
        const text = first?.querySelector("span");
        const box = first?.parentElement;
        return {
          rows: rows.map(
            (row) => `${row.dataset.threadSeq ?? "?"}:${row.dataset.replaceReason ?? "?"}`,
          ),
          noticeLeft: label ? textLeft(label) : null,
          replyLeft: replyText ? textLeft(replyText) : null,
          gap:
            label && text
              ? text.getBoundingClientRect().left - label.getBoundingClientRect().right
              : null,
          fontSize: box ? getComputedStyle(box).fontSize : null,
          color: box ? getComputedStyle(box).color : null,
          replyColor: replyText ? getComputedStyle(replyText).color : null,
        };
      },
      { notice: NOTICE, reply: REPLY },
    );
    console.log(`[thread-notices] ${width}-${theme} ${JSON.stringify(m)}`);

    if (m.noticeLeft === null || m.replyLeft === null) {
      throw new Error(`could not measure notice / reply text: ${JSON.stringify(m)}`);
    }
    if (Math.abs(m.noticeLeft - m.replyLeft) > 2) {
      throw new Error(
        `notice text not on the reply text column: notice ${m.noticeLeft} vs reply ${m.replyLeft}`,
      );
    }
    if (m.gap === null || m.gap < 4) {
      throw new Error(`label and text not separated: gap ${m.gap}`);
    }
    if (m.fontSize !== "12px") {
      throw new Error(`notice font-size ${m.fontSize}, expected 12px`);
    }
    if (m.color === m.replyColor) {
      throw new Error(`notice uses the reply text color ${m.color}, expected secondary text`);
    }
  },
});
