import { captureShots } from "./lib.mjs";

const sessionKey = "agent:main:main";
await captureShots({
  name: "cxk6wire-message-actions",
  route: "chat",
  scenario: {
    sessionKey,
    historyMessages: [
      {
        role: "user",
        content: "\u8bf7\u603b\u7ed3\u8fd9\u6bb5\u5185\u5bb9",
        timestamp: 1700000000000,
        __openclaw: { id: "user-1" },
      },
      {
        role: "assistant",
        content: "\u8fd9\u662f\u4e00\u4e2a\u7b80\u77ed\u603b\u7ed3\u3002",
        timestamp: 1700000001000,
        __openclaw: { id: "answer-1" },
      },
    ],
  },
  async setup({ page }) {
    await page
      .getByText("\u8bf7\u603b\u7ed3\u8fd9\u6bb5\u5185\u5bb9", { exact: true })
      .first()
      .waitFor();
    await page.locator(".chat-group.user").last().hover();
  },
});
