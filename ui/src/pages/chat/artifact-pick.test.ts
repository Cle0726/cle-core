import { describe, expect, it } from "vitest";
import { describeElement, describePick, prefillComposer } from "./artifact-pick.ts";

describe("artifact pick privacy", () => {
  it("keeps visible link text without copying its target, secrets or hidden markup", () => {
    const host = document.createElement("div");
    document.body.append(host);
    try {
      host.innerHTML = '<a class="cta" href="/?token=secret">详情<span hidden>hidden-text</span></a><textarea>private</textarea>';
      const link = host.querySelector("a")!;
      // Non-layout DOM runners do not provide rendered text or client rects.
      if (!link.getClientRects().length) {
        Object.defineProperty(link, "getClientRects", { value: () => [{}] });
        Object.defineProperty(link, "innerText", { value: "详情" });
      }
      const picked = describeElement(link);
      const draft = describePick(picked, "预览", "index.html");
      expect(draft).toContain("a.cta");
      expect(draft).toContain("详情");
      expect(draft).not.toContain("secret");
      expect(draft).not.toContain("hidden-text");
      expect(describeElement(host).text).toBe("");
      expect(describeElement(host.querySelector("textarea")!).text).toBe("");
    } finally {
      host.remove();
    }
  });

  it("leaves a locked composer alone", () => {
    const host = document.createElement("div");
    host.className = "chat-main";
    host.innerHTML = '<div class="agent-chat__composer-combobox"><textarea readonly>draft</textarea></div>';
    document.body.append(host);
    try {
      expect(prefillComposer(document, "new")).toBe(false);
      expect(host.querySelector("textarea")!.value).toBe("draft");
    } finally {
      host.remove();
    }
  });
});
